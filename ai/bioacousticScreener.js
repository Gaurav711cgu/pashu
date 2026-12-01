'use strict';
/**
 * ai/bioacousticScreener.js
 * Pure Node.js RIFF/WAVE parser (8/16/24/32-bit PCM) and acoustic DSP screener:
 * RMS dB, crest factor, ZCR, adaptive hysteresis impulsive burst detector, and
 * Hann-windowed Cooley-Tukey Radix-2 FFT spectral centroid & flatness.
 */

const PROVENANCE = {
  mode: 'local_model',
  engine: 'PureJsBioacousticDSP/v2',
  disclaimer: 'Acoustic signal measurement only — confirm respiratory illness via veterinary auscultation.',
};

const MAX_BYTES = 2 * 1024 * 1024;

function failAudio(error) {
  return {
    valid: false,
    qualityOk: false,
    detected: false,
    type: 'invalid',
    burstCount: 0,
    error,
    provenance: PROVENANCE,
  };
}

function decodeWavBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (typeof input !== 'string') return null;
  const stripped = input.trim().replace(/^data:audio\/(?:wav|wave|x-wav);base64,/i, '');
  if (!stripped || stripped.length > 2_800_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)) {
    return null;
  }
  return Buffer.from(stripped, 'base64');
}

function parseWav(wav) {
  if (!Buffer.isBuffer(wav) || wav.length < 44 || wav.length > MAX_BYTES) return null;
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') return null;

  let formatChunk = null;
  let dataChunk = null;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > wav.length) break;
    if (id === 'fmt ' && size >= 16) formatChunk = wav.subarray(start, end);
    if (id === 'data') {
      dataChunk = wav.subarray(start, end);
      break;
    }
    offset = end + (size % 2);
  }

  if (!formatChunk || !dataChunk || dataChunk.length === 0) return null;

  const audioFormat = formatChunk.readUInt16LE(0);
  const channels = formatChunk.readUInt16LE(2);
  const sampleRate = formatChunk.readUInt32LE(4);
  const bitsPerSample = formatChunk.readUInt16LE(14);

  if (![1, 3].includes(audioFormat)) return null;
  if (channels < 1 || channels > 2 || sampleRate < 4000 || sampleRate > 96000) return null;
  if (![8, 16, 24, 32].includes(bitsPerSample)) return null;
  if (audioFormat === 3 && bitsPerSample !== 32) return null;

  const bytesPerSample = bitsPerSample / 8;
  const frameStride = channels * bytesPerSample;
  if (dataChunk.length < frameStride) return null;

  const totalFrames = Math.floor(dataChunk.length / frameStride);
  if (totalFrames < Math.max(32, Math.floor(sampleRate * 0.02))) return null;

  const samples = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) {
    let chSum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const bytePos = i * frameStride + ch * bytesPerSample;
      let val = 0;
      if (bitsPerSample === 8) {
        val = (dataChunk.readUInt8(bytePos) - 128) / 128;
      } else if (bitsPerSample === 16) {
        val = dataChunk.readInt16LE(bytePos) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = dataChunk[bytePos];
        const b1 = dataChunk[bytePos + 1];
        const b2 = dataChunk[bytePos + 2];
        let signed = (b2 << 16) | (b1 << 8) | b0;
        if (signed & 0x800000) signed |= ~0xffffff;
        val = signed / 8388608;
      } else if (bitsPerSample === 32) {
        val = audioFormat === 3
          ? dataChunk.readFloatLE(bytePos)
          : dataChunk.readInt32LE(bytePos) / 2147483648;
      }
      chSum += val;
    }
    samples[i] = chSum / channels;
  }

  return { channels, sampleRate, bitsPerSample, samples };
}

// Cooley-Tukey iterative in-place Radix-2 FFT (size N must be power of 2)
function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

function computeSpectralFeatures(samples, centerOffset, sampleRate) {
  const N = 512;
  const start = Math.max(0, Math.min(samples.length - N, centerOffset));
  const re = new Float64Array(N);
  const im = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const s = start + i < samples.length ? samples[start + i] : 0;
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    re[i] = s * hann;
  }

  fftRadix2(re, im);

  const half = N / 2;
  let totalPower = 0;
  let weightedHz = 0;
  let logSum = 0;

  for (let bin = 1; bin <= half; bin++) {
    const power = re[bin] * re[bin] + im[bin] * im[bin];
    const freqHz = (bin * sampleRate) / N;
    totalPower += power;
    weightedHz += power * freqHz;
    logSum += Math.log(Math.max(power, 1e-12));
  }

  const spectralCentroidHz = totalPower > 0 ? Number((weightedHz / totalPower).toFixed(2)) : 0;
  const arithMean = totalPower / half;
  const geomMean = Math.exp(logSum / half);
  const spectralFlatness = arithMean > 0 ? Number(Math.min(1, geomMean / arithMean).toFixed(4)) : 0;

  return { spectralCentroidHz, spectralFlatness };
}

function screenAudio(input) {
  const wav = decodeWavBuffer(input);
  if (!wav) return failAudio('Provide a valid base64 or Buffer RIFF/WAVE PCM recording (max 2MB).');

  const pcm = parseWav(wav);
  if (!pcm) return failAudio('Provide a non-empty 8/16/24/32-bit PCM WAV recording.');

  const { samples, channels, sampleRate } = pcm;
  const frameSize = Math.max(32, Math.round(sampleRate * 0.02));
  const hopSize = Math.max(16, Math.round(sampleRate * 0.01));

  let totalPower = 0;
  let peak = 0;
  let crossings = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    totalPower += v * v;
    const absV = Math.abs(v);
    if (absV > peak) peak = absV;
    if (i > 0 && (samples[i] >= 0) !== (samples[i - 1] >= 0)) crossings++;
  }

  const frames = [];
  let loudestFrame = 0;
  let loudestRms = 0;
  for (let start = 0; start < samples.length; start += hopSize) {
    const end = Math.min(start + frameSize, samples.length);
    let p = 0;
    for (let i = start; i < end; i++) p += samples[i] * samples[i];
    const fRms = Math.sqrt(p / (end - start));
    if (fRms > loudestRms) {
      loudestRms = fRms;
      loudestFrame = frames.length;
    }
    frames.push(fRms);
  }

  const sortedFrames = frames.slice().sort((a, b) => a - b);
  const noiseFloor = sortedFrames[Math.floor(sortedFrames.length / 2)] || 0;
  const highThreshold = Math.max(0.035, 3.5 * noiseFloor);
  const lowThreshold = highThreshold * 0.5;

  // Hysteresis onset burst detector
  let burstCount = 0;
  let inBurst = false;
  for (const fRms of frames) {
    if (!inBurst && fRms >= highThreshold) {
      burstCount++;
      inBurst = true;
    } else if (inBurst && fRms < lowThreshold) {
      inBurst = false;
    }
  }

  const rms = Math.sqrt(totalPower / samples.length);
  const rmsDb = Number((20 * Math.log10(Math.max(rms, 1e-6))).toFixed(2));
  const crestFactor = Number((rms > 0 ? peak / rms : 0).toFixed(2));
  const zcr = Number((crossings / samples.length).toFixed(4));

  const loudestOffset = Math.max(0, loudestFrame * hopSize - 128);
  const { spectralCentroidHz, spectralFlatness } = computeSpectralFeatures(samples, loudestOffset, sampleRate);

  const detected = burstCount > 0;
  const type = detected ? 'impulsive' : rms < 0.01 ? 'silent' : 'steady';
  const screeningFlag =
    burstCount >= 2 || (detected && rms > 0.25)
      ? 'impulsive_cough_distress'
      : burstCount === 1
        ? 'impulsive_sound'
        : 'quiet_baseline';

  const snrRatio = noiseFloor > 0 ? loudestRms / noiseFloor : loudestRms > 0.03 ? 10 : 1;
  const confidence = Number(Math.min(0.95, Math.max(0.55, 0.5 + 0.1 * Math.log10(Math.max(snrRatio, 1)) + burstCount * 0.05)).toFixed(2));

  const features = {
    rmsDb,
    crestFactor,
    zcr,
    spectralCentroidHz,
    spectralFlatness,
  };

  return {
    valid: true,
    qualityOk: true,
    detected,
    type,
    sampleRate,
    channels,
    burstCount,
    screeningFlag,
    confidence,
    rmsDb,
    crestFactor,
    zcr,
    spectralCentroidHz,
    spectralFlatness,
    features,
    note: 'Audio pre-screened for impulsive respiratory bursts and spectral energy.',
    provenance: PROVENANCE,
  };
}

module.exports = { screenAudio };
