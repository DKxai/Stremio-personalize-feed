import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

test('standalone Studio protects the owner, saves a config and keeps the new feed across restarts', async (t) => {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const dir = await mkdtemp(join(tmpdir(), 'studio-test-'));
  const old = join(dir, 'legacy.db');
  await writeFile(old, 'untouched');
  const password = randomBytes(16).toString('hex');
  const env = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    SERVER_PORT: '',
    PUBLIC_BASE_URL: base,
    NODE_USE_ENV_PROXY: '0',
    STUDIO_ENABLED: 'true',
    STUDIO_SECRET_KEY: randomBytes(32).toString('hex'),
    STUDIO_ADMIN_AUTH: 'admin:' + password,
    DATABASE_URL: 'file:' + old,
    STUDIO_FEED_DATABASE_URL: 'file:' + join(dir, 'fresh.db'),
    DEMO_MODE: 'true',
    TMDB_API_KEY: '',
    TMDB_READ_ACCESS_TOKEN: '',
    TMDB_ACCESS_TOKEN: '',
    LOG_LEVEL: 'error',
    ID_MAPPINGS_ENABLED: 'false',
    SCENE_MAPPINGS_ENABLED: 'false',
    ANIME_DB_LEVEL_OF_DETAIL: 'none',
    REGISTRATION_KEY: '',
    SPORTS_MANIFEST_URL: '',
    STREAM_SOURCES_JSON: '[]',
    AIOSTREAMS_MANIFEST_URL: 'https://unused.invalid/manifest.json',
  };
  let child;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exit;
    clearTimeout(timer);
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  async function start() {
    child = spawn(process.execPath, ['scripts/start.mjs'], {
      env,
      stdio: 'ignore',
    });
    for (let i = 0; i < 150; i++) {
      if (child.exitCode !== null)
        throw Error('Studio exited with code ' + child.exitCode);
      const r = await fetch(base + '/health').catch(() => null);
      if (r?.ok && (await r.json()).studio) return;
      await wait(200);
    }
    assert.fail('Studio startup timeout');
  }
  let cookie = '',
    token = '';
  const call = (path, method = 'GET', body, headers = {}) =>
    fetch(base + path, {
      method,
      redirect: 'manual',
      headers: {
        origin: base,
        accept: 'application/json',
        cookie,
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const session = (origin = base) =>
    call('/personal/session', 'POST', null, { 'x-personal-hub': '1', origin });
  async function login() {
    cookie = '';
    token = '';
    const res = await call('/api/v1/auth/login', 'POST', {
      username: 'admin',
      password,
    });
    assert.ok(res.ok, 'login ' + res.status);
    cookie = res.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; ');
    assert.equal((await session('https://other.invalid')).status, 403);
    const r = await session();
    assert.ok(r.ok);
    assert.match(r.headers.get('cache-control'), /no-store/);
    token = (await r.json()).token;
    assert.equal(token.length, 43);
  }
  await start();
  assert.equal((await call('/')).headers.get('location'), '/stremio/configure');
  assert.ok(!(await session()).ok);
  assert.equal(
    (await call('/api/profiles', 'POST', { genres: ['Drama'], favorites: [] }))
      .status,
    403,
  );
  await login();
  const hub = async () => (await call('/api/hub')).json();
  const profile = async () =>
    (await (await call('/api/profile')).json()).profile;
  assert.equal((await hub()).owner, true);
  assert.equal((await hub()).streamEnabled, false);
  assert.equal((await profile()).region, 'VN');
  assert.ok(
    (
      await call('/api/profile', 'PUT', {
        genres: ['Drama'],
        favorites: [],
        region: 'VN',
      })
    ).ok,
  );
  const films = (
    await (
      await call('/' + token + '/catalog/movie/pf-recommended.json')
    ).json()
  ).metas;
  assert.ok(films.length);
  assert.ok(
    (
      await call('/api/interactions', 'POST', {
        kind: 'save',
        mediaId: films[0].id,
      })
    ).ok,
  );
  const linked = (manifest) =>
    call('/api/hub/connection', 'PUT', { kind: 'studio', manifest });
  assert.equal(
    (await linked('https://other.invalid/stremio/u/user/manifest.json')).status,
    400,
  );
  const ownerToken = token;
  token = '';
  const { formatter, sortCriteria } = JSON.parse(
    await readFile('studio/resources/templates/debrid-starter.json', 'utf8'),
  ).config;
  const created = await call('/api/v1/user', 'POST', {
    config: { formatter, sortCriteria, presets: [], services: [] },
    password: 'Test-1!' + password,
  });
  const data = await created.json();
  assert.ok(
    created.ok,
    'create ' + created.status + ' ' + (data.error?.message ?? ''),
  );
  const { uuid, encryptedPassword } = data.data;
  assert.ok(uuid && encryptedPassword);
  const root = '/stremio/' + uuid + '/' + encryptedPassword;
  const manifest = await call(root + '/manifest.json');
  assert.ok(manifest.ok, 'manifest ' + manifest.status);
  assert.ok((await manifest.json()).id);
  token = ownerToken;
  assert.equal((await linked(base + root + '/manifest.json')).status, 200);
  assert.equal((await hub()).streamEnabled, true);
  assert.ok(!JSON.stringify(await hub()).includes(encryptedPassword));
  const streams = await call('/' + token + '/stream/series/tt1234567:1:2.json');
  assert.ok(Array.isArray((await streams.json()).streams));
  const stats = await (await call('/api/performance')).json();
  assert.equal(stats.latency['stream.series'].errors, 0);
  await stop();
  await start();
  await login();
  assert.ok(token === ownerToken);
  assert.deepEqual((await profile()).genres, ['Drama']);
  assert.ok((await profile()).saved.includes(films[0].id));
  assert.ok((await hub()).connections.includes('studio'));
  assert.equal(await readFile(old, 'utf8'), 'untouched');
});
