// Restore compiled outputs only. Database files, credentials and source are outside these roots.
import { createHash, randomUUID } from 'node:crypto';
import { brotliDecompressSync } from 'node:zlib';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const read = (file) => readFileSync(file, 'utf8');
const fail = (detail) => {
  throw Error('Botkeep release: ' + detail);
};

export function decode(bundle, bytes) {
  if (sha256(bytes) !== bundle.sha256)
    fail('checksum mismatch for ' + bundle.name);
  const decoded = brotliDecompressSync(bytes, { maxOutputLength: 40_000_000 });
  const end = decoded.indexOf(10);
  if (
    end < 1 ||
    end > 512000 ||
    !['feed', 'core', 'server', 'frontend', 'web'].includes(bundle.name)
  )
    fail('invalid archive');
  const root =
    bundle.name === 'feed'
      ? 'dist/'
      : 'studio/packages/' + bundle.name + '/dist/';
  let offset = end + 1;
  const result = new Map();
  for (const [path, length] of JSON.parse(decoded.toString('utf8', 0, end))) {
    if (
      typeof path !== 'string' ||
      !(
        path.startsWith(root) ||
        (bundle.name === 'core' && path === 'studio/resources/metadata.json')
      ) ||
      path
        .split('/')
        .some(
          (part) =>
            !part ||
            part.startsWith('.') ||
            part === 'node_modules' ||
            part.includes('\\') ||
            part.includes('\0'),
        ) ||
      result.has(path) ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      offset + length > decoded.length
    )
      fail('invalid output entry');
    result.set(path, decoded.subarray(offset, offset + length));
    offset += length;
  }
  if (offset !== decoded.length || !result.size) fail('invalid output length');
  return result;
}

function checkPath(file) {
  let current = '.';
  for (const part of file.split('/')) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (
      stat &&
      (stat.isSymbolicLink() ||
        (current === file ? !stat.isFile() : !stat.isDirectory()))
    )
      fail('unsafe output ' + file);
  }
}

export function unpack(studio, verifyOnly = false) {
  const manifest = JSON.parse(read('runtime/manifest.json'));
  const files = new Map();
  if (studio) {
    for (const [path, digest] of Object.entries(manifest.dependencies)) {
      if (
        !path.startsWith('studio/') ||
        path.includes('..') ||
        sha256(readFileSync(path)) !== digest
      )
        fail('dependency mismatch ' + path);
    }
  }
  for (const bundle of manifest.bundles) {
    if (!studio && bundle.studio) continue;
    const bytes = Buffer.concat(
      bundle.parts.map((part, index) => {
        if (part !== 'runtime/' + bundle.name + '-' + index + '.br')
          fail('invalid bundle name');
        return readFileSync(part);
      }),
    );
    for (const [path, data] of decode(bundle, bytes)) {
      checkPath(path);
      files.set(path, data);
    }
  }
  for (const file of [
    'dist/apps/api/main.js',
    ...(studio
      ? [
          'studio/packages/frontend/dist/index.html',
          'studio/packages/core/dist/index.js',
          'studio/packages/server/dist/server.js',
          'studio/packages/web/dist/index.html',
        ]
      : []),
  ]) {
    if (!files.has(file)) fail('missing ' + file);
  }
  if (!verifyOnly) {
    for (const [path, data] of files) {
      if (existsSync(path) && readFileSync(path).equals(data)) continue;
      mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
      const tmp = path + '.' + randomUUID() + '.tmp';
      writeFileSync(tmp, data, { flag: 'wx' });
      renameSync(tmp, path);
    }
  }
  return manifest;
}

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (r.status !== 0) fail(command + ' failed before database startup');
}

function installStudio(manifest) {
  const marker = 'studio/node_modules/.personal-hub-installed';
  const stamp = sha256(
    JSON.stringify([
      manifest.dependencies,
      process.versions.modules,
      process.platform,
      process.arch,
    ]),
  );
  const ready = () =>
    [
      'studio/packages/core/node_modules/better-sqlite3',
      'studio/packages/server/node_modules/express',
      'studio/packages/server/node_modules/@aiostreams/core',
    ].every(existsSync);
  if (ready() && existsSync(marker) && read(marker) === stamp) return;
  const env = { CI: 'true', NODE_ENV: 'production' };
  for (const k of [
    'HOME',
    'PATH',
    'TMPDIR',
    'LANG',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'NODE_EXTRA_CA_CERTS',
    'SSL_CERT_FILE',
    'XDG_CACHE_HOME',
    'XDG_DATA_HOME',
    'PNPM_HOME',
  ]) {
    if (process.env[k]) env[k] = process.env[k];
  }
  const args = [
    'install',
    '--prod',
    '--frozen-lockfile',
    '--child-concurrency=1',
    '--network-concurrency=6',
  ];
  const pnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8', env });
  if (pnpm.stdout?.trim() === '11.25.0')
    run('pnpm', args, { cwd: 'studio', env });
  else
    run(
      'npm',
      ['exec', '--yes', '--package=pnpm@11.25.0', '--', 'pnpm', ...args],
      { cwd: 'studio', env },
    );
  if (!ready()) fail('Studio dependencies incomplete');
  writeFileSync(marker, stamp);
}

export function prepare(studio) {
  if (studio && Number(process.versions.node.split('.')[0]) !== 24)
    fail('Studio needs Node.js 24. Set STUDIO_ENABLED=false for Node.js 22.');
  const manifest = unpack(studio);
  if (studio) installStudio(manifest);
  const client = 'node_modules/.prisma/client/schema.prisma';
  const marker = 'node_modules/.prisma/client/.botkeep-schema';
  const signature = sha256(
    read('prisma/schema.prisma') +
      process.platform +
      process.arch +
      process.versions.modules +
      read('node_modules/@prisma/client/package.json'),
  );
  if (
    !existsSync(marker) ||
    read(marker) !== signature ||
    !existsSync(client) ||
    !existsSync('node_modules/.prisma/client/index.js')
  ) {
    run(process.execPath, ['node_modules/prisma/build/index.js', 'generate']);
    writeFileSync(marker, signature);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.includes('--verify'))
    console.log('Verified Botkeep release', unpack(true, true).source);
  else
    prepare(
      process.argv.includes('--studio') ||
        process.env.STUDIO_ENABLED === 'true',
    );
}
