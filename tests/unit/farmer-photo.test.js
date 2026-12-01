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

test('supports convnext classifier backend with allowlisted observations', async () => {
  const result = await reviewPhoto(photo, {
    provider: 'convnext',
    classifierURL: 'http://127.0.0.1:8081',
    request: async (url, options) => {
      assert.equal(url.pathname, '/predict');
      assert.equal(JSON.parse(options.body).image, photo.buffer.toString('base64'));
      return { ok: true, json: async () => ({ observation: 'visible_wound', confidence: 0.94 }) };
    },
  });
  assert.equal(result.status, 'reviewed');
  assert.equal(result.model, 'convnext_tiny');
  assert.equal(result.observationCode, 'visible_wound');
  assert.equal(result.confidence, 0.94);
  assert.match(result.care, /Contact a veterinarian/);

  const bad = await reviewPhoto(photo, {
    provider: 'convnext',
    classifierURL: 'http://127.0.0.1:8081',
    request: async () => ({ ok: true, json: async () => ({ observation: 'not_allowed' }) }),
  });
  assert.equal(bad.status, 'unavailable');

  const unclear = await reviewPhoto(photo, {
    provider: 'convnext',
    classifierURL: 'http://127.0.0.1:8081',
    request: async () => ({ ok: true, json: async () => ({ observation: 'unclear', rawObservation: 'no_clear_finding', confidence: 0.42 }) }),
  });
  assert.equal(unclear.status, 'reviewed');
  assert.equal(unclear.observationCode, 'unclear');
  assert.match(unclear.observation, /unclear/i);
  assert.match(unclear.care, /well-lit photo/i);
});
