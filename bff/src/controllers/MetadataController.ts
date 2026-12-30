import type { Request, Response, NextFunction } from 'express';
import { AdoClient } from '../services/AdoClient';
import { extractCreds } from '../middleware/creds';
import { cacheGet, cacheSet } from '../services/cache';
import { cacheKey, sha256 } from '../utils/hash';
import { logger } from '../utils/logger';

interface RelationTypeEntry {
  referenceName: string;
  name: string;
  attributes?: Record<string, unknown>;
}

interface WitTypeEntry {
  name: string;
  color: string;           // 6-char hex without '#'
  icon?: { id: string; url: string };
  fields?: Array<{ referenceName: string; name: string }>;
}

interface WitStateEntry {
  name: string;
  color: string;           // 6-char hex without '#'
  category: string;
}

export interface WorkItemTypeMeta {
  types: Array<{ name: string; color: string; iconUrl: string }>;
  stateColors: Record<string, string>;        // stateName.toLowerCase() → '#hexcolor'
  fieldsByType: Record<string, string[]>;     // typeName → array of field reference names
}

interface ProjectEntry {
  id: string;
  name: string;
}

interface AzureQueryEntry {
  id: string;
  name: string;
  path: string;
  isFolder?: boolean;
  hasChildren?: boolean;
  queryType?: string;
  children?: AzureQueryEntry[];
  url?: string;
}

export interface QueryTreeNode {
  id: string;
  name: string;
  path: string;
  isFolder: boolean;
  queryType?: 'flat' | 'tree' | 'oneHop';
  hasChildren: boolean;
  children?: QueryTreeNode[];
}

export async function validateConnection(req: Request, res: Response, next: NextFunction): Promise<void> {
  const creds = extractCreds(req);
  if (!creds) {
    res.status(400).json({ error: 'Missing X-Ado-Org-Url or X-Ado-PAT headers' });
    return;
  }
  try {
    const client = new AdoClient(creds.token);
    const normalizedUrl = creds.orgUrl.endsWith('/') ? creds.orgUrl : `${creds.orgUrl}/`;
    const data = await client.get<{ authenticatedUser?: { subjectDescriptor?: string; providerDisplayName?: string } }>(
      `${normalizedUrl}_apis/connectionData?api-version=1.0`
    );
    res.json({
      valid: true,
      user: data.authenticatedUser?.providerDisplayName ?? data.authenticatedUser?.subjectDescriptor ?? 'authenticated',
    });
  } catch (err) {
    next(err);
  }
}

export async function getRelationTypes(req: Request, res: Response, next: NextFunction): Promise<void> {
  const creds = extractCreds(req);
  if (!creds) {
    res.status(400).json({ error: 'Missing X-Ado-Org-Url or X-Ado-PAT headers' });
    return;
  }

  const key = cacheKey(sha256(creds.token), creds.orgUrl, 'relation-types');
  const cached = cacheGet<{ value: RelationTypeEntry[] }>(key);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const client = new AdoClient(creds.token);
    const normalizedUrl = creds.orgUrl.endsWith('/') ? creds.orgUrl : `${creds.orgUrl}/`;
    const url = `${normalizedUrl}_apis/wit/workitemrelationtypes`;
    const raw = await client.get<{ value: RelationTypeEntry[] }>(url);
    // Only expose work-item link types — artifact/resource links (Hyperlink, GitHub, etc.)
    // are not valid in WIQL WorkItemLinks queries and would cause ADO 400 errors.
    // Some on-prem ADO Server versions serialize `usage` as its raw numeric enum (0)
    // instead of the Cloud API's string form ('workItemLink') — accept either.
    const workItemOnly = (raw.value ?? []).filter(
      rt => rt.attributes?.['usage'] === 'workItemLink' || rt.attributes?.['usage'] === 0
    );
    const result = { value: workItemOnly };
    cacheSet(key, result);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function getWorkItemTypeMeta(req: Request, res: Response, next: NextFunction): Promise<void> {
  const creds = extractCreds(req);
  if (!creds) {
    res.status(400).json({ error: 'Missing X-Ado-Org-Url or X-Ado-PAT headers' });
    return;
  }

  const project = String(req.query['project'] ?? '').trim();
  if (!project) {
    res.status(400).json({ error: 'Missing project query param' });
    return;
  }

  const key = cacheKey(sha256(creds.token), creds.orgUrl, project, 'work-item-type-meta');
  const cached = cacheGet<WorkItemTypeMeta>(key);
  if (cached) { res.json(cached); return; }

  try {
    const client = new AdoClient(creds.token);
    const normalizedUrl = creds.orgUrl.endsWith('/') ? creds.orgUrl : `${creds.orgUrl}/`;
    const baseUrl = `${normalizedUrl}${encodeURIComponent(project)}/_apis/wit`;

    // Try $expand=fields first; fall back to non-expanded if server rejects it
    let types: WitTypeEntry[] = [];
    let fieldsInline = false;
    try {
      const typesResult = await client.get<{ value: WitTypeEntry[] }>(`${baseUrl}/workitemtypes?$expand=fields`);
      types = typesResult.value ?? [];
      fieldsInline = types.length > 0 && Array.isArray(types[0].fields);
    } catch {
      try {
        const typesResult = await client.get<{ value: WitTypeEntry[] }>(`${baseUrl}/workitemtypes`);
        types = typesResult.value ?? [];
      } catch (fallbackErr) {
        logger.warn('getWorkItemTypeMeta: both workitemtypes calls failed, returning empty metadata', { fallbackErr });
        // types remains [] — caller receives degraded but valid response instead of 5xx
      }
    }

    // Fetch states + (if needed) per-type fields in parallel, capped at 6 concurrent
    const stateColors: Record<string, string> = {};
    const fieldsByType: Record<string, string[]> = {};
    const CHUNK = 6;
    for (let i = 0; i < types.length; i += CHUNK) {
      await Promise.all(types.slice(i, i + CHUNK).map(async (t) => {
        try {
          const statesResult = await client.get<{ value: WitStateEntry[] }>(
            `${baseUrl}/workitemtypes/${encodeURIComponent(t.name)}/states`
          );
          for (const s of statesResult.value ?? []) {
            const k = s.name.toLowerCase();
            if (!stateColors[k] && s.color) stateColors[k] = `#${s.color}`;
          }
        } catch (stateErr) { logger.warn(`getWorkItemTypeMeta: state fetch failed for ${t.name}`, { stateErr }); }

        if (fieldsInline) {
          fieldsByType[t.name] = (t.fields ?? []).map(f => f.referenceName);
        } else {
          try {
            const fieldsResult = await client.get<{ value: Array<{ referenceName: string }> }>(
              `${baseUrl}/workitemtypes/${encodeURIComponent(t.name)}/fields`
            );
            fieldsByType[t.name] = (fieldsResult.value ?? []).map(f => f.referenceName);
          } catch (fieldsErr) { logger.warn(`getWorkItemTypeMeta: fields fetch failed for ${t.name}`, { fieldsErr }); }
        }
      }));
    }

    const result: WorkItemTypeMeta = {
      types: types.map(t => ({
        name: t.name,
        color: `#${t.color}`,
        iconUrl: t.icon?.url ?? '',
      })),
      stateColors,
      fieldsByType,
    };

    cacheSet(key, result);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// ADO's queries API can return a folder at the requested $depth boundary
// without its own `isFolder` flag populated (only its own metadata, not its
// children, gets fully hydrated at the cutoff level) — defaulting straight to
// `?? false` then misclassifies that folder as a selectable query. A real
// query always has a queryType; a folder never does — use that as a fallback
// signal when isFolder itself is missing.
function isFolderEntry(entry: AzureQueryEntry): boolean {
  return entry.isFolder ?? entry.queryType == null;
}

// ADO caps $depth at 2 server-side (see comment on QUERY_TREE_DEPTH below), so a
// folder that sits exactly at the cutoff arrives with hasChildren=true but no
// children populated. Rather than requesting a bigger depth (which 400s on
// on-prem ADO Server), re-fetch that specific folder's own resource at $depth=2
// and splice its children in — recursing as deep as needed. Mirrors the
// ensureQueryChildren/collectHistoricalQueries pattern already proven in
// docgen-data-provider-package's TicketsDataProvider.ts for this exact constraint.
async function fillTruncatedFolders(
  client: AdoClient,
  entry: AzureQueryEntry,
  queriesUrl: string,
  visited: Set<string> = new Set()
): Promise<void> {
  if (!isFolderEntry(entry) || visited.has(entry.id)) return;
  visited.add(entry.id);

  if (entry.hasChildren && (!entry.children || entry.children.length === 0)) {
    try {
      const refreshed = await client.get<AzureQueryEntry>(`${queriesUrl}/${encodeURIComponent(entry.id)}?$depth=2&$expand=all&api-version=7.1`);
      entry.children = refreshed.children;
    } catch (err) {
      logger.warn(`fillTruncatedFolders: re-fetch failed for folder ${entry.id}, leaving childless`, { err });
      return;
    }
  }

  if (entry.children && entry.children.length > 0) {
    await Promise.all(entry.children.map(child => fillTruncatedFolders(client, child, queriesUrl, visited)));
  }
}

function mapQueryEntry(entry: AzureQueryEntry): QueryTreeNode {
  const isFolder = isFolderEntry(entry);
  return {
    id: entry.id,
    name: entry.name,
    path: entry.path,
    isFolder,
    hasChildren: entry.hasChildren ?? false,
    queryType: isFolder ? undefined : (entry.queryType as QueryTreeNode['queryType']),
    children: entry.children ? entry.children.map(mapQueryEntry) : undefined,
  };
}

export async function getQueries(req: Request, res: Response, next: NextFunction): Promise<void> {
  const creds = extractCreds(req);
  if (!creds) {
    res.status(400).json({ error: 'Missing X-Ado-Org-Url or X-Ado-PAT headers' });
    return;
  }

  const project = String(req.query['project'] ?? '').trim();
  if (!project) {
    res.status(400).json({ error: 'Missing project query param' });
    return;
  }

  const key = cacheKey(sha256(creds.token), creds.orgUrl, project, 'queries');
  const cached = cacheGet<QueryTreeNode[]>(key);
  if (cached) { res.json(cached); return; }

  try {
    const client = new AdoClient(creds.token);
    const normalizedUrl = creds.orgUrl.endsWith('/') ? creds.orgUrl : `${creds.orgUrl}/`;
    const baseUrl = `${normalizedUrl}${encodeURIComponent(project)}/_apis/wit/queries`;

    // ADO's queries API hard-caps $depth at 2 server-side — confirmed against a
    // real on-prem ADO Server 2022.1 instance, which 400s with "Acceptable range
    // of depth of query tree is between 0 to 2" for anything higher. A previous
    // fix here bumped this to 10 to reach queries nested deeper than 2 folders,
    // which works against ADO Services/newer Server versions but breaks on-prem
    // 2022.1 entirely. Capped back at the documented-safe maximum; queries nested
    // deeper than 2 folder levels are reached instead via fillTruncatedFolders
    // below, which re-fetches each truncated folder individually. See
    // isFolderEntry below for the still-valid fix to the misclassification bug
    // (a folder at the depth boundary missing its own isFolder flag).
    const QUERY_TREE_DEPTH = 2;
    const [myQueriesResult, sharedQueriesResult] = await Promise.allSettled([
      client.get<AzureQueryEntry>(`${baseUrl}/My Queries?$depth=${QUERY_TREE_DEPTH}&$expand=all&api-version=7.1`),
      client.get<AzureQueryEntry>(`${baseUrl}/Shared Queries?$depth=${QUERY_TREE_DEPTH}&$expand=all&api-version=7.1`),
    ]);

    const roots: QueryTreeNode[] = [];
    if (myQueriesResult.status === 'fulfilled') {
      await fillTruncatedFolders(client, myQueriesResult.value, baseUrl);
      roots.push(mapQueryEntry(myQueriesResult.value));
    }
    if (sharedQueriesResult.status === 'fulfilled') {
      await fillTruncatedFolders(client, sharedQueriesResult.value, baseUrl);
      roots.push(mapQueryEntry(sharedQueriesResult.value));
    }

    cacheSet(key, roots);
    res.json(roots);
  } catch (err) {
    next(err);
  }
}

export async function getProjects(req: Request, res: Response, next: NextFunction): Promise<void> {
  const creds = extractCreds(req);
  if (!creds) {
    res.status(400).json({ error: 'Missing X-Ado-Org-Url or X-Ado-PAT headers' });
    return;
  }

  const key = cacheKey(sha256(creds.token), creds.orgUrl, 'projects');
  const cached = cacheGet<{ value: ProjectEntry[] }>(key);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const client = new AdoClient(creds.token);
    const normalizedUrl = creds.orgUrl.endsWith('/') ? creds.orgUrl : `${creds.orgUrl}/`;
    const url = `${normalizedUrl}_apis/projects`;
    const result = await client.get<{ value: ProjectEntry[] }>(url);
    cacheSet(key, result);
    res.json(result);
  } catch (err) {
    next(err);
  }
}
