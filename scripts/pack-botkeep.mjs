// Run from the botkeep checkout. Pass a clean main checkout built with npm run build:studio.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  lstatSync,
  unlinkSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const source = resolve(process.argv[2] || '.');
if (source === process.cwd()) throw Error('Supply a separate source checkout');
const git = (...args) =>
  execFileSync('git', args, { cwd: source, encoding: 'utf8' }).trim();
if (git('status', '--porcelain', '--untracked-files=no'))
  throw Error('Source checkout has tracked changes');
const sha = git('rev-parse', 'HEAD');
const meta = JSON.parse(
  readFileSync(join(source, 'studio/resources/metadata.json'), 'utf8'),
);
if (meta.commitHash !== sha.slice(0, 8))
  throw Error('Rebuild Studio at ' + sha);
const hash = (data) => createHash('sha256').update(data).digest('hex');
const deps = [
  'studio/package.json',
  'studio/pnpm-lock.yaml',
  'studio/pnpm-workspace.yaml',
  ...['core', 'server', 'frontend', 'web', 'ui'].map(
    (p) => 'studio/packages/' + p + '/package.json',
  ),
  ...readdirSync(join(source, 'studio/patches'))
    .sort()
    .map((p) => 'studio/patches/' + p),
];
for (const file of [
  ...deps,
  'studio/LICENSE',
  'studio/NOTICE.md',
  'studio/resources/templates/debrid-starter.json',
]) {
  mkdirSync(dirname(file), { recursive: true });
  copyFileSync(join(source, file), file);
}
const pkg = JSON.parse(readFileSync('studio/package.json', 'utf8'));
pkg.packageManager = 'pnpm@11.25.0';
writeFileSync('studio/package.json', JSON.stringify(pkg, null, 2) + '\n');
mkdirSync('runtime', { recursive: true });
const manifest = {
  source: sha,
  dependencies: Object.fromEntries(deps.map((p) => [p, hash(readFileSync(p))])),
  bundles: [],
};
function pack(name, root, studio) {
  const buffer = [];
  const entries = [];
  for (const path of readdirSync(join(source, root), {
    recursive: true,
  }).sort()) {
    const input = join(source, root, path);
    if (lstatSync(input).isDirectory() || /\.(map|ts|tsbuildinfo)$/.test(path))
      continue;
    if (!lstatSync(input).isFile() || /(^|\/)\.|\.(db|sqlite|log)$/.test(path))
      throw Error('Unexpected file ' + path);
    const data = readFileSync(input);
    entries.push([root + '/' + path, data.length]);
    buffer.push(data);
  }
  if (!entries.length) throw Error('No build outputs in ' + root);
  if (name === 'core') {
    const metadata = Buffer.from(JSON.stringify({ ...meta, commitHash: sha }));
    entries.push(['studio/resources/metadata.json', metadata.length]);
    buffer.push(metadata);
  }
  const archive = brotliCompressSync(
    Buffer.concat([Buffer.from(JSON.stringify(entries) + '\n'), ...buffer]),
    {
      params: { [constants.BROTLI_PARAM_QUALITY]: 6 },
    },
  );
  const parts = [];
  for (let i = 0; i < archive.length; i += 2900000) {
    const path = 'runtime/' + name + '-' + parts.length + '.br';
    writeFileSync(path, archive.subarray(i, i + 2900000));
    parts.push(path);
  }
  console.log(name, entries.length, 'files', archive.length, 'bytes');
  manifest.bundles.push({ name, studio, parts, sha256: hash(archive) });
}
pack('feed', 'dist', false);
for (const name of ['core', 'server', 'frontend', 'web'])
  pack(name, 'studio/packages/' + name + '/dist', true);
const current = new Set(manifest.bundles.flatMap((b) => b.parts));
for (const f of readdirSync('runtime'))
  if (
    /^(feed|core|server|frontend|web)-\d+\.br$/.test(f) &&
    !current.has('runtime/' + f)
  )
    unlinkSync('runtime/' + f);
writeFileSync(
  'runtime/manifest.json',
  JSON.stringify(manifest, null, 2) + '\n',
);
