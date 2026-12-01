'use strict';
/**
 * ai/providerGateway.js
 * Multi-provider LLM gateway with prompt injection stripping and 10s timeout.
 */

const https = require('https');

// Strips prompt injection patterns from user input
function stripInjection(prompt) {
  return prompt
    .replace(/\x00/g, '')
    .replace(/\[INST\]/gi, '')
    .replace(/<\|im_/gi, '')
    .replace(/system\s*:/gi, 'system ');
}

function httpsPost(url, headers, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const options = {
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
    };
    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
        }
        resolve(text);
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms`)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

async function tryOpenAI(prompt) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const body = JSON.stringify({
    model: 'gpt-3.5-turbo',
    messages: [{ role: 'user', content: prompt }],
    max_tokens: 512,
  });
  const text = await withTimeout(
    httpsPost('https://api.openai.com/v1/chat/completions', {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    }, body),
    10000
  );
  const data = JSON.parse(text);
  return data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : null;
}

async function tryAnthropic(prompt) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const body = JSON.stringify({
    model: 'claude-3-haiku-20240307',
    max_tokens: 512,
    messages: [{ role: 'user', content: prompt }],
  });
  const text = await withTimeout(
    httpsPost('https://api.anthropic.com/v1/messages', {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    }, body),
    10000
  );
  const data = JSON.parse(text);
  return data.content && data.content[0] ? data.content[0].text : null;
}

async function tryGemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });
  const text = await withTimeout(
    httpsPost(url, { 'Content-Type': 'application/json' }, body),
    10000
  );
  const data = JSON.parse(text);
  return data.candidates && data.candidates[0] && data.candidates[0].content
    ? data.candidates[0].content.parts.map((p) => p.text).join('')
    : null;
}

async function callLLM(prompt, opts = {}) {
  const clean = stripInjection(String(prompt || ''));
  const providers = [tryOpenAI, tryAnthropic, tryGemini];
  for (const fn of providers) {
    try {
      const result = await fn(clean);
      if (result != null) return result;
    } catch (e) {
      // try next provider
    }
  }
  return null;
}

function getConfiguredProviders() {
  const names = [];
  if (process.env.OPENAI_API_KEY) names.push('openai');
  if (process.env.ANTHROPIC_API_KEY) names.push('anthropic');
  if (process.env.GEMINI_API_KEY) names.push('gemini');
  return names;
}

module.exports = { callLLM, getConfiguredProviders };
