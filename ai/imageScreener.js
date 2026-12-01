'use strict';
/**
 * ai/imageScreener.js
 * Strict data-URL, magic-byte, dimension, and quality screener for JPEG, PNG, and WebP.
 */

const MAX_BYTES = 2 * 1024 * 1024;
const PROVENANCE = {
  mode: 'local_model',
  engine: 'ImageMagicAndQualityScreener/v2',
  disclaimer: 'Image format and quality pre-screen only — not a visual veterinary diagnosis.',
};

function failResult(error, extra = {}) {
  return {
    valid: false,
    passed: false,
    qualityOk: false,
    quality: 'rejected',
    mime: extra.mime || null,
    width: extra.width ?? null,
    height: extra.height ?? null,
    bytes: extra.bytes ?? 0,
    confidence: 0,
    issues: [error],
    note: error,
    error,
    provenance: PROVENANCE,
  };
}

function verifyMagic(mime, buf) {
  if (!Buffer.isBuffer(buf)) return false;
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf.length >= 24 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.length >= 16 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function parseDimensions(mime, buf) {
  if (mime === 'image/png' && buf.length >= 24 && buf.subarray(12, 16).toString('ascii') === 'IHDR') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (mime === 'image/jpeg') {
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (offset + 4 > buf.length) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 9 <= buf.length) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + segLen;
    }
    return null;
  }
  if (mime === 'image/webp' && buf.length >= 20) {
    const chunkId = buf.subarray(12, 16).toString('ascii');
    if (chunkId === 'VP8X' && buf.length >= 30) {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h };
    }
    if (chunkId === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const w = 1 + (((b1 & 0x3f) << 8) | b0);
      const h = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { width: w, height: h };
    }
    if (chunkId === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      return { width: w, height: h };
    }
  }
  return null;
}

function screenImage(input) {
  let mime = null;
  let buffer = null;

  if (typeof input === 'string') {
    const lowerPrefix = input.slice(0, 40).toLowerCase();
    if (!lowerPrefix.startsWith('data:image/') || lowerPrefix.startsWith('data:image/svg')) {
      return failResult('Only base64-encoded JPEG, PNG, or WebP data URLs are allowed');
    }
    const match = input.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\r\n\s]+)$/i);
    if (!match) {
      return failResult('Invalid image data URL format');
    }
    mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const b64 = match[2].replace(/\s+/g, '');
    if (!b64 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
      return failResult('Malformed base64 image payload', { mime });
    }
    if (b64.length > Math.ceil((MAX_BYTES * 4) / 3) + 64) {
      return failResult('Image exceeds 2MB limit', { mime });
    }
    buffer = Buffer.from(b64, 'base64');
  } else if (input && typeof input === 'object' && Buffer.isBuffer(input.buffer)) {
    mime = String(input.mime || '').toLowerCase() === 'image/jpg' ? 'image/jpeg' : String(input.mime || '').toLowerCase();
    buffer = input.buffer;
  } else {
    return failResult('Image payload is required');
  }

  if (!buffer || buffer.length === 0) {
    return failResult('Empty image payload', { mime });
  }
  if (buffer.length > MAX_BYTES) {
    return failResult('Image exceeds 2MB limit', { mime, bytes: buffer.length });
  }
  if (!verifyMagic(mime, buffer)) {
    return failResult('Image bytes do not match declared MIME type', { mime, bytes: buffer.length });
  }

  const dims = parseDimensions(mime, buffer);
  if (dims && (dims.width < 8 || dims.height < 8)) {
    return failResult(`Image dimensions (${dims.width}x${dims.height}) are too small; minimum 8x8 required`, {
      mime,
      width: dims.width,
      height: dims.height,
      bytes: buffer.length,
    });
  }

  const width = dims ? dims.width : null;
  const height = dims ? dims.height : null;
  const confidence = width && height ? (width >= 64 && height >= 64 ? 0.9 : 0.8) : 0.75;

  return {
    valid: true,
    passed: true,
    qualityOk: true,
    quality: 'format_checked',
    issues: [],
    mime,
    width,
    height,
    bytes: buffer.length,
    confidence,
    note: 'Image format and dimensions accepted. Ensure affected area is well-lit and in focus.',
    provenance: PROVENANCE,
  };
}

module.exports = { screenImage };
