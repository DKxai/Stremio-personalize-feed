import { test } from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, {
  NODE_ENV: 'test',
  BASE_URL: 'http://localhost:7000',
  SECRET_KEY: 'b'.repeat(64),
  LOG_LEVEL: 'error',
});
delete process.env.STUDIO_AI_SUBTITLE_HOSTS;
const { offerTranslation, translationHandler, testAccount, aiStatus } =
  await import('../studio/packages/server/dist/routes/stremio/translation.js');

const selected = {
  model: 'gemini-3.6-flash',
  provider: 'Gemini',
  key: 'model-specific-test',
};
const fixture = 'https://opensubtitles-v3.strem.io/a.srt';
function ticket(url = fixture) {
  const data = {
    subtitles: [{ provider: 'OpenSubtitles', id: 'en', lang: 'eng', url }],
  };
  offerTranslation(data, 'viewer', 'https://test.example', selected);
  assert.equal(data.subtitles[0].source, 'ai');
  assert.match(data.subtitles[0].name, /gemini-3.6-flash.*OpenSubtitles/);
  return data.subtitles[0].url.split('/').at(-1).split('.')[0];
}
async function read(id, account = selected) {
  const res = {
    code: 200,
    set() {
      return this;
    },
    status(code) {
      this.code = code;
      return this;
    },
    send(value) {
      this.value = value;
    },
    end() {},
  };
  await translationHandler(
    {
      params: { ticket: id },
      app: {
        locals: {
          translationAccount: () => account,
          hasTranslation: () => true,
        },
      },
    },
    res
  );
  return res;
}
test('Translation resumes validated batches only for the same release, owner and model credentials', async (t) => {
  const vtt =
    'WEBVTT\n\n' +
    Array.from({ length: 121 }, (_, i) => {
      const ts = new Date(1000 * i).toISOString().slice(11, 19);
      return ts + '.002 --> ' + ts + '.902\nLine ' + i;
    }).join('\n\n');
  const ids = [];
  let downloads = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url === fixture) {
      downloads++;
      return new Response(vtt);
    }
    assert.match(url, /models\/gemini-3\.6-flash:generateContent$/);
    assert.equal(opts.headers['x-goog-api-key'], selected.key);
    assert.doesNotMatch(opts.body, /opensubtitles|-->|model-specific-test/);
    const { lines } = JSON.parse(
      JSON.parse(opts.body).contents[0].parts[0].text
    );
    ids.push(lines[0].id);
    if (lines[0].id === 120 && ids.length === 2) {
      await new Promise((r) => setTimeout(r, 20));
      return new Response(null, { status: 429 });
    }
    const text = JSON.stringify({
      lines: lines.map(({ id }) => ({ id, text: 'Câu ' + id })),
    });
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  });
  const id = ticket();
  assert.equal(
    (await read(id, { ...selected, key: 'replacement-key' })).code,
    404
  );
  assert.equal(
    (await read(id, { ...selected, model: 'gemini-3.1-flash-lite' })).code,
    404
  );
  assert.equal(downloads, 0);
  assert.equal((await read(id)).code, 429);
  assert.match(aiStatus('viewer').message, /hạn mức/);
  const result = await read(id);
  assert.equal(result.code, 200);
  assert.match(result.value, /00:00:00,002 --> 00:00:00,902\nCâu 0/);
  assert.match(result.value, /00:02:00,002 --> 00:02:00,902\nCâu 120/);
  assert.deepEqual(ids, [0, 120, 120]);
  assert.equal((await read(id)).value, result.value);
  assert.equal(downloads, 2);
});
test('Only redirects to explicit HTTPS subtitle hosts are followed', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return new Response(null, {
      status: 302,
      headers: { location: 'https://untrusted.example/video.srt' },
    });
  });
  assert.equal((await read(ticket(fixture + '?v=2'))).code, 502);
  assert.deepEqual(urls, [fixture + '?v=2']);
  assert.match(aiStatus('viewer').message, /tệp|phụ đề hợp lệ/);
});
test('The model check uses exactly the chosen key, classifies failure and never leaks a credential', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push(url);
    assert.equal(opts.headers.Authorization, 'Bearer second-model-test');
    assert.equal(JSON.parse(opts.body).model, 'gpt-4.1-nano');
    return new Response('second-model-test', { status: 401 });
  });
  const result = await testAccount({
    provider: 'OpenAI',
    key: 'second-model-test',
    model: 'gpt-4.1-nano',
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /Khóa bị từ chối/);
  assert.doesNotMatch(result.message, /second-model-test/);
  assert.deepEqual(calls, ['https://api.openai.com/v1/chat/completions']);
});
