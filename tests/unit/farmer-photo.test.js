'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { reviewPhoto } = require('../../ai/farmerPhoto');

const photo = { mime: 'image/jpeg', buffer: Buffer.from('example') };
function reply(value) {
  return { ok: true, json: async () => ({ done: true, done_reason: 'stop', message: { content: JSON.stringify({ observation: value }) } }) };
}

test('sends photo bytes to vision and maps observations to fixed care guidance', async () => {
  const result = await reviewPhoto(photo, { baseURL: 'http://127.0.0.1:11434', request: async (url, options) => {
    assert.equal(url.pathname, '/api/chat');
    assert.deepEqual(JSON.parse(options.body).messages[0].images, [photo.buffer.toString('base64')]);
    return reply('visible_swelling');
  } });
  assert.equal(result.status, 'reviewed');
  assert.match(result.care, /Contact a veterinarian/);
});

test('rejects arbitrary model output, blocked responses and provider failures', async () => {
  for (const response of [reply('__proto__'), reply(['visible_wound']), reply('give a medication'), { ok: false }, { ok: true, json: async () => ({ candidates: [] }) }]) {
    const result = await reviewPhoto(photo, { baseURL: 'http://127.0.0.1:11434', request: async () => response });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.care, undefined);
  }
  let called = false;
  assert.equal((await reviewPhoto(photo, { baseURL: '', request: () => { called = true; } })).status, 'unavailable');
  assert.equal(called, false);
});
