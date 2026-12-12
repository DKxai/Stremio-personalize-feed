// Build our local fork. A normal build needs no remote AIOStreams instance.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

if (Number(process.versions.node.split('.')[0]) < 24)
  throw Error('Install Node 24 for the Studio build');
const cwd = fileURLToPath(new URL('../studio/', import.meta.url));
function run(program, args, dir = cwd) {
  const result = spawnSync(program, args, {
    stdio: 'inherit',
    cwd: dir,
    env: { ...process.env, CI: 'true' },
  });
  if (result.error || result.status !== 0)
    throw result.error || Error(program + ' failed');
}
const pnpm = (...args) => run('pnpm', args);
const studio = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
const revision = spawnSync('git', ['rev-parse', '--short=8', 'HEAD'], {
  cwd,
  encoding: 'utf8',
}).stdout?.trim();
const built = new Date().toISOString();
writeFileSync(
  join(cwd, 'resources/metadata.json'),
  JSON.stringify({
    version: studio.version,
    description:
      'Personalized recommendations, live sports and playback on your own server.',
    channel: 'stable',
    tag: 'Studio ' + studio.version,
    commitHash: revision || 'local',
    buildTime: built,
    commitTime: built,
  }),
);
if (!process.argv.includes('--skip-install'))
  pnpm('install', '--frozen-lockfile');
for (const target of ['core', 'server', 'frontend', 'web'])
  pnpm('-F', target, 'run', 'build');
// Render short player messages locally. No bundled third-party video files.
const assets = join(cwd, 'packages/server/dist/static');
mkdirSync(assets, { recursive: true });
const messages = {
  200: 'Request completed',
  401: 'Sign in to continue',
  403: 'Access denied',
  429: 'Too many requests. Try again later',
  500: 'Source temporarily unavailable',
  content_proxy_limit_reached: 'Proxy limit reached',
  download_failed: 'Download failed',
  downloading: 'Download in progress',
  no_matching_file: 'No matching file',
  payment_required: 'Check your subscription',
  store_limit_exceeded: 'Storage limit reached',
  unavailable_for_legal_reasons: 'Unavailable for legal reasons',
};
if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
  console.warn('No ffmpeg. Player status videos will be unavailable.');
} else
  for (const [name, text] of Object.entries(messages)) {
    const filter =
      "drawtext=text='Personal Hub':fontsize=24:fontcolor=0xbca8ff:x=(w-tw)/2:y=110," +
      "drawtext=text='" +
      text +
      "':fontsize=26:fontcolor=white:x=(w-tw)/2:y=175";
    run('ffmpeg', [
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x101014:s=640x360:r=8:d=4',
      '-vf',
      filter,
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      join(assets, name + '.mp4'),
    ]);
  }
if (process.argv.includes('--native')) {
  const bin = join(cwd, 'bin');
  mkdirSync(bin, { recursive: true });
  run(
    'cargo',
    ['build', '--release', '--locked', '--bin', 'aiostreams-engine'],
    join(cwd, 'native/engine'),
  );
  cpSync(
    join(cwd, 'native/engine/target/release/aiostreams-engine'),
    join(bin, 'aiostreams-engine'),
  );
  run(
    'go',
    ['build', '-trimpath', '-o', join(bin, 'impersonate'), './cmd/impersonate'],
    join(cwd, 'native/http'),
  );
}
