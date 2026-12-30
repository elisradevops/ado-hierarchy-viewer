// Creates the Azure DevOps extension (.vsix). One script for both routes, so they give the same package:
//   without Docker:  npm run vsix -- --version 1.2.3
//   builder image:   docker run --rm -e VERSION=1.2.3 -v "$PWD/out:/out" <builder image>
// Options: --version x.y.z (or VERSION; default is date based, YYYY.MMDD.HHMM in UTC), --out <folder> (or
// VSIX_OUT_DIR), --skip-build (package the web build that is already there). App settings come from the environment.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));

// What differs per app.
const APP = {
  root: path.resolve(here, '../..'),
  build: [['run', 'build', '--workspace=packages/query-match-core'], ['run', 'build', '--workspace=frontend']],
  extension: path.resolve(here, '../ado-extension'),
  packageFile: path.resolve(here, '../../package.json'),
  settings: ['BFF_URL'],
  required: [],
  notes: { BFF_URL: 'The extension will have no backend address.' },
  alwaysWriteConfig: false,
};

const fail = (message) => {
  console.error(`VSIX not created: ${message}`);
  process.exit(1);
};

const { values: args } = parseArgs({
  options: { version: { type: 'string' }, out: { type: 'string' }, 'skip-build': { type: 'boolean' } },
});

const now = new Date();
const two = (n) => String(n).padStart(2, '0');
const dateVersion = [
  now.getUTCFullYear(),
  Number(two(now.getUTCMonth() + 1) + two(now.getUTCDate())),
  Number(two(now.getUTCHours()) + two(now.getUTCMinutes())),
].join('.');
const given = (args.version ?? process.env.VERSION ?? '').trim();
if (given && !/^\d+\.\d+\.\d+$/.test(given)) fail(`the version must look like 1.2.3, got "${given}"`);
const version = given || dateVersion;

const settings = Object.fromEntries(APP.settings.map((key) => [key, (process.env[key] ?? '').trim()]));
for (const key of APP.required) if (!settings[key]) fail(`set ${key}`);
for (const [key, note] of Object.entries(APP.notes)) if (!settings[key]) console.warn(`Note: ${key} is not set. ${note}`);

if (!args['skip-build']) {
  // Run npm through node, which works the same on Windows.
  if (!process.env.npm_execpath) fail('run this with "npm run vsix", or pass --skip-build');
  for (const command of APP.build) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...command], { cwd: APP.root, stdio: 'inherit' });
  }
}

const source = path.resolve(process.env.VSIX_ROOT_DIR || APP.extension);
const outDir = path.resolve(args.out || process.env.VSIX_OUT_DIR || path.join(source, 'out'));
if (!existsSync(path.join(source, 'vss-extension.json'))) fail(`no vss-extension.json in ${source}`);
if (!existsSync(path.join(source, 'dist', 'index.html'))) fail(`no web build in ${path.join(source, 'dist')}`);

// Work on a copy, so the committed manifest and the build folder stay as they are.
const stage = mkdtempSync(path.join(tmpdir(), 'vsix-'));
process.on('exit', () => rmSync(stage, { recursive: true, force: true }));
cpSync(path.join(source, 'vss-extension.json'), path.join(stage, 'vss-extension.json'));
cpSync(path.join(source, 'dist'), path.join(stage, 'dist'), { recursive: true });

const manifest = JSON.parse(readFileSync(path.join(stage, 'vss-extension.json'), 'utf8'));
manifest.version = version;
writeFileSync(path.join(stage, 'vss-extension.json'), `${JSON.stringify(manifest, null, 2)}\n`);

if (APP.alwaysWriteConfig || Object.values(settings).some(Boolean)) {
  const config = JSON.stringify(settings, null, 2);
  writeFileSync(path.join(stage, 'dist', 'config.js'), `window.APP_CONFIG = ${config};\n`);
  const indexFile = path.join(stage, 'dist', 'index.html');
  const html = readFileSync(indexFile, 'utf8');
  if (!html.includes('config.js')) {
    if (!html.includes('<head>')) fail('index.html has no <head> to load config.js from');
    writeFileSync(indexFile, html.replace('<head>', '<head><script src="./config.js"></script>'));
  }
}

const tfx = process.env.TFX_CLI_JS || createRequire(import.meta.url).resolve('tfx-cli/_build/tfx-cli.js');
mkdirSync(outDir, { recursive: true });
const vsix = path.join(outDir, `${manifest.publisher}.${manifest.id}-${version}.vsix`);
rmSync(vsix, { force: true });
execFileSync(
  process.execPath,
  [tfx, 'extension', 'create', '--root', stage, '--manifest-globs', 'vss-extension.json', '--output-path', outDir, '--no-prompt'],
  { cwd: stage, stdio: 'inherit' },
);
if (!existsSync(vsix)) fail(`tfx did not write ${vsix}`);

const fromGit = () => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: here, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return '';
  }
};
const packageFile = [path.join(here, 'app-package.json'), APP.packageFile].find((file) => existsSync(file));
writeFileSync(
  path.join(outDir, 'vsix-build-info.txt'),
  [
    `Built (UTC): ${now.toISOString()}`,
    `Extension version: ${version}`,
    `App version: ${packageFile ? JSON.parse(readFileSync(packageFile, 'utf8')).version : 'unknown'}`,
    `Commit: ${process.env.APP_COMMIT || fromGit() || 'unknown'}`,
    ...Object.entries(settings).map(([key, value]) => `${key}: ${value || '<not set>'}`),
    '',
  ].join('\n'),
);
console.log(`VSIX written: ${vsix}`);
