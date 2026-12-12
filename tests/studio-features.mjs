import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  NODE_ENV: 'test',
  BASE_URL: 'http://localhost:7000',
  SECRET_KEY: '0'.repeat(64),
  LOG_LEVEL: 'error',
  STUDIO_AI_SUBTITLE_KEY: 'dummy-test-key',
  STUDIO_AI_SUBTITLE_HOSTS: 'subs.example',
});
const { offerTranslation, translationHandler } =
  await import('../studio/packages/server/dist/routes/stremio/translation.js');
const { planStremioCollection } =
  await import('../studio/packages/core/dist/linked-accounts/platforms/stremio.js');

test('Stremio preserves unrelated add-ons and only undoes companions on explicit opt-out', () => {
  const url = 'https://test.example/stremio/u/my/manifest.json';
  const manifest = {
    id: 'own',
    name: 'Studio',
    version: '1.0.0',
    resources: ['stream', 'catalog', 'subtitles'],
    types: ['movie'],
    catalogs: [],
  };
  const targets = [{ url, manifest }];
  const other = {
    transportUrl: 'https://another.example/manifest.json',
    manifest: { id: 'other' },
    flags: { protected: true },
  };
  const rows = [{ transportUrl: url, manifest }, other];
  const installed = planStremioCollection(rows, targets, true).next;
  assert.deepEqual(
    installed.map((r) => r.manifest.id),
    [
      'own',
      'own.batch.uhd2',
      'own.batch.fhd',
      'own.batch.fhd2',
      'own.batch.hd',
      'own.batch.more',
      'other',
    ]
  );
  assert.deepEqual(
    planStremioCollection(installed, targets, true).next,
    installed
  );
  assert.equal(planStremioCollection(installed, targets).next.length, 7);
  assert.deepEqual(
    planStremioCollection(installed, targets, false, true).next,
    rows
  );
  const copy = structuredClone(installed);
  copy[2].flags = { protected: true };
  copy[3].transportUrl = 'https://other.example/manifest.json';
  assert.deepEqual(planStremioCollection(copy, targets, false, true).next, [
    rows[0],
    copy[2],
    copy[3],
    other,
  ]);
});

test('AI is lazy, coalesces requests, preserves timestamps and fails closed on malformed output', async (t) => {
  const vi = { id: 'vi', lang: 'vi-VN', url: 'https://subs.example/v.srt' };
  const en = {
    id: 'en',
    lang: 'eng',
    url: 'https://subs.example/source.srt?token=private',
  };
  function list(...subtitles) {
    const data = { subtitles };
    offerTranslation(data, 'owner', 'https://test.example');
    return data.subtitles;
  }
  assert.equal(list().length, 0);
  assert.equal(list(en, vi).length, 2);
  assert.equal(list({ ...en, url: 'https://evil.example/s.srt' }).length, 1);
  let calls = 0,
    bad = false;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++;
    assert.equal(opts.redirect, 'error');
    if (url.startsWith('https://subs.example/'))
      return new Response('1\n00:00:01,020 --> 00:00:03,040\nHello!\n');
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert(!opts.body.includes('private'));
    assert.equal(JSON.parse(opts.body).store, false);
    const content = JSON.stringify({
      lines: [{ id: bad ? 5 : 0, text: 'Xin chào!' }],
    });
    return Response.json({ choices: [{ message: { content } }] });
  });
  const [ai] = list(en);
  assert.equal(calls, 0);
  assert.equal(ai.lang, 'vie');
  assert(!ai.url.includes('private'));
  async function read(track, authorised = true) {
    const res = {
      code: 200,
      set() {
        return this;
      },
      status(c) {
        this.code = c;
        return this;
      },
      send(v) {
        this.value = v;
      },
      end() {},
    };
    await translationHandler(
      {
        app: { locals: { hasTranslation: () => authorised } },
        params: { ticket: track.url.split('/').at(-1).split('.')[0] },
      },
      res
    );
    return res;
  }
  assert.equal((await read(ai, false)).code, 404);
  const [r1, r2] = await Promise.all([read(ai), read(ai)]);
  assert.equal(calls, 2);
  assert.equal(r1.value, r2.value);
  assert.match(r1.value, /00:00:01,020 --> 00:00:03,040\nXin chào!/);
  bad = true;
  assert.equal((await read(list({ ...en, url: en.url + '2' })[0])).code, 502);
});
