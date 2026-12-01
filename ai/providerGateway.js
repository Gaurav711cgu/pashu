'use strict';
/**
 * ai/providerGateway.js
 * Multi-provider LLM gateway with prompt-injection stripping, secret-leakage
 * redaction, real socket timeouts, and optional env-key configuration.
 */

const https = require('https');

const INJECTION_PATTERNS = [
  /\x00/g,
  /<\/?(?:farmer_input|system|assistant|user|instructions|tool_call|prompt)[^>]*>/gi,
  /\[INST\]|\[\/INST\]|<<SYS>>|<<\/SYS>>|<\|im_(?:start|end)\|>/gi,
  /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\s+instructions?/gi,
  /disregard\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\s+instructions?/gi,
  /(?:^|\n)\s*system\s*:/gi,
  /\bprocess\.env\b/gi,
];

const SECRET_PATTERNS = [
  /\b(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|DATA_DIR|DB_PATH|DB_FILE|UPLOADS_DIR|UPLOAD_DIR|mfaSecret|totpSecret|passwordHash)\b/gi,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
];

function stripInjection(prompt) {
  let clean = String(prompt || '');
  for (const re of INJECTION_PATTERNS) {
    clean = clean.replace(re, ' ');
  }
  for (const re of SECRET_PATTERNS) {
    clean = clean.replace(re, '[REDACTED]');
  }
  return clean.replace(/\s{2,}/g, ' ').trim();
}

function sanitizeOutput(text) {
  if (typeof text !== 'string') return '';
  let out = text;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  out = out.replace(/\bprocess\.env\b/gi, '[REDACTED]');
  out = out.replace(/<\/?(?:farmer_input|system|assistant|user|instructions|prompt)[^>]*>/gi, '');

  const envValues = [
    process.env.OPENAI_API_KEY,
    process.env.ANTHROPIC_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.DATA_DIR,
  ].filter((v) => typeof v === 'string' && v.length >= 4);
  for (const secret of envValues) {
    if (out.includes(secret)) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out.trim();
}

function httpsPost(url, headers, body, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const bodyBuf = Buffer.from(body, 'utf8');
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };

    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || undefined,
        path: u.pathname + u.search,
        method: 'POST',
        headers: { ...headers, 'Content-Length': bodyBuf.length },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return finish(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
          }
          finish(null, text);
        });
        res.on('error', (err) => finish(err));
      }
    );

    const timer = setTimeout(() => {
      req.destroy(new Error(`Upstream LLM request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream LLM socket timed out after ${timeoutMs}ms`));
    });
    req.on('error', (err) => finish(err));
    req.write(bodyBuf);
    req.end();
  });
}

async function tryOpenAI(prompt, opts = {}) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const model = opts.model || process.env.AI_MODEL || 'gpt-4o-mini';
  const maxTokens = Number.isFinite(opts.maxTokens) ? opts.maxTokens : 400;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 8000;
  const messages = [];
  if (opts.system) messages.push({ role: 'system', content: String(opts.system) });
  messages.push({ role: 'user', content: prompt });

  const body = JSON.stringify({ model, messages, max_tokens: maxTokens });
  const text = await httpsPost(
    'https://api.openai.com/v1/chat/completions',
    { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body,
    timeoutMs
  );
  const data = JSON.parse(text);
  const content = data?.choices?.[0]?.message?.content;
  return content ? { text: sanitizeOutput(content), provider: 'openai', model } : null;
}

async function tryAnthropic(prompt, opts = {}) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const model = opts.model || process.env.AI_MODEL || 'claude-3-5-haiku-20241022';
  const maxTokens = Number.isFinite(opts.maxTokens) ? opts.maxTokens : 400;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 8000;
  const payload = {
    model,
    max_tokens: maxTokens,
    messages: [{ role: 'user', content: prompt }],
  };
  if (opts.system) payload.system = String(opts.system);

  const text = await httpsPost(
    'https://api.anthropic.com/v1/messages',
    {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    JSON.stringify(payload),
    timeoutMs
  );
  const data = JSON.parse(text);
  const content = data?.content?.[0]?.text;
  return content ? { text: sanitizeOutput(content), provider: 'anthropic', model } : null;
}

async function tryGemini(prompt, opts = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const model = opts.model || process.env.AI_MODEL || 'gemini-2.5-flash';
  const maxTokens = Number.isFinite(opts.maxTokens) ? opts.maxTokens : 400;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 8000;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      maxOutputTokens: Math.max(maxTokens, 512),
      ...(model.includes('2.5') || model.includes('3') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  };
  if (opts.system) {
    payload.systemInstruction = { parts: [{ text: String(opts.system) }] };
  }
  const text = await httpsPost(url, { 'Content-Type': 'application/json' }, JSON.stringify(payload), timeoutMs);
  const data = JSON.parse(text);
  const parts = data?.candidates?.[0]?.content?.parts;
  const content = Array.isArray(parts) ? parts.map((p) => p.text || '').join('') : '';
  return content ? { text: sanitizeOutput(content), provider: 'gemini', model } : null;
}

async function callLLMWithMeta(prompt, opts = {}) {
  const clean = stripInjection(prompt);
  if (!clean) return null;
  const providers = [tryOpenAI, tryAnthropic, tryGemini];
  for (const fn of providers) {
    try {
      const result = await fn(clean, opts);
      if (result && result.text) return result;
    } catch {
      // try next configured provider
    }
  }
  return null;
}

async function callLLM(prompt, opts = {}) {
  const res = await callLLMWithMeta(prompt, opts);
  return res ? res.text : null;
}

function getConfiguredProviders() {
  const names = [];
  if (process.env.OPENAI_API_KEY) names.push('openai');
  if (process.env.ANTHROPIC_API_KEY) names.push('anthropic');
  if (process.env.GEMINI_API_KEY) names.push('gemini');
  return names;
}

module.exports = {
  callLLM,
  callLLMWithMeta,
  getConfiguredProviders,
  stripInjection,
  sanitizeOutput,
};
