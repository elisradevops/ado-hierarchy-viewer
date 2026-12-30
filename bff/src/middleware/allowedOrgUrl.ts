import type { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

/**
 * The Azure DevOps collections this backend may call, from ADO_ALLOWED_ORG_URLS (comma separated, e.g.
 * "https://tfs.example/tfs/Collection"). The caller names the server in a header, so without this list the backend
 * would send requests wherever it is told. An empty list allows nothing.
 */
const canonical = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return null;
  }
};

export const isAllowedOrgUrl = (value: unknown): boolean => {
  const wanted = canonical(value);
  if (!wanted) return false;
  return String(process.env.ADO_ALLOWED_ORG_URLS || '')
    .split(',')
    .some((entry) => canonical(entry) === wanted);
};

export function enforceAllowedOrgUrl(req: Request, res: Response, next: NextFunction): void {
  const orgUrl = String(req.headers['x-ado-org-url'] ?? '').trim();
  if (!orgUrl || isAllowedOrgUrl(orgUrl)) {
    next();
    return;
  }
  logger.warn('Refused a server address that is not listed in ADO_ALLOWED_ORG_URLS', { path: req.path });
  res.status(403).json({ error: 'This Azure DevOps server address is not allowed by the configuration.' });
}
