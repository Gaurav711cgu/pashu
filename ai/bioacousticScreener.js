'use strict';

function readPcm16(wav) {
  if (!Buffer.isBuffer(wav) || wav.length < 44 || wav.length > 2 * 1024 * 1024 ||
      wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE' ||
      wav.readUInt32LE(4) + 8 !== wav.length) return null;

  let format;
  let data;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > wav.length) return null;
    if (id === 'fmt ' && size >= 16) format = wav.subarray(start, end);
    if (id === 'data') data = wav.subarray(start, end);
    offset = end + size % 2;
  }
  if (!format || !data?.length || format.readUInt16LE(0) !== 1 || format.readUInt16LE(14) !== 16) return null;
  const channels = format.readUInt16LE(2);
  const sampleRate = format.readUInt32LE(4);
  if (![1, 2].includes(channels) || sampleRate < 8000 || sampleRate > 96000 ||
      format.readUInt16LE(12) !== channels * 2 || data.length % (channels * 2) !== 0) return null;
  const samples = new Float32Array(data.length / (channels * 2));
  if (samples.length < sampleRate * 0.02) return null;
  for (let i = 0; i < samples.length; i++) {
    const first = data.readInt16LE(i * channels * 2);
    samples[i] = channels === 1 ? first / 32768 : (first + data.readInt16LE(i * 4 + 2)) / 65536;
  }
  return { channels, sampleRate, samples };
}

function spectralFeatures(samples, offset, sampleRate) {
  const size = 256;
  const windowed = Array.from({ length: size }, (_, i) =>
    (samples[offset + i] ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1))));
  let total = 0;
  let weightedHz = 0;
  let logPower = 0;
  // Measure the spectrum of the loudest frame rather than labeling a disease.
  for (let bin = 1; bin <= size / 2; bin++) {
    let real = 0;
    let imaginary = 0;
    for (let i = 0; i < size; i++) {
      const angle = 2 * Math.PI * bin * i / size;
      real += windowed[i] * Math.cos(angle);
      imaginary += windowed[i] * Math.sin(angle);
    }
    const power = real ** 2 + imaginary ** 2;
    total += power;
    weightedHz += power * bin * sampleRate / size;
    logPower += Math.log(Math.max(power, 1e-12));
  }
  return {
    spectralCentroidHz: total ? weightedHz / total : 0,
    spectralFlatness: total ? Math.min(1, Math.exp(logPower / (size / 2)) / (total / (size / 2))) : 0,
  };
}

function screenAudio(wav) {
  const pcm = readPcm16(wav);
  if (!pcm) return { qualityOk: false, error: 'Provide a non-empty 16-bit PCM WAV recording.' };
  const { samples, channels, sampleRate } = pcm;
  const frameSize = Math.round(sampleRate * 0.02);
  const frames = [];
  let loudestFrame = 0;
  let totalPower = 0;
  let peak = 0;
  let crossings = 0;
  for (let start = 0; start < samples.length; start += frameSize) {
    const end = Math.min(start + frameSize, samples.length);
    let power = 0;
    for (let i = start; i < end; i++) {
      power += samples[i] ** 2;
      peak = Math.max(peak, Math.abs(samples[i]));
      if (i > 0 && (samples[i] >= 0) !== (samples[i - 1] >= 0)) crossings++;
    }
    totalPower += power;
    const rms = Math.sqrt(power / (end - start));
    if (rms > (frames[loudestFrame] ?? 0)) loudestFrame = frames.length;
    frames.push(rms);
  }
  const noiseFloor = frames.slice().sort((a, b) => a - b)[Math.floor(frames.length / 2)];
  const threshold = Math.max(0.03, 3 * noiseFloor);
  const burstCount = frames.filter((rms, i) => rms >= threshold && (frames[i - 1] ?? 0) < threshold).length;
  const rms = Math.sqrt(totalPower / samples.length);
  const detected = burstCount > 0;
  const type = detected ? 'impulsive' : rms < 0.01 ? 'silent' : 'steady';
  return {
    qualityOk: true, detected, type, sampleRate, channels, burstCount,
    screeningFlag: detected ? 'impulsive_sound' : 'no_impulsive_sound',
    confidence: frames[loudestFrame] ? Math.min(1, noiseFloor / frames[loudestFrame]) : 0,
    features: {
      rmsDb: 20 * Math.log10(Math.max(rms, 1e-6)),
      crestFactor: rms ? peak / rms : 0,
      zcr: crossings / samples.length,
      ...spectralFeatures(samples, loudestFrame * frameSize, sampleRate),
    },
    note: 'The recording was checked for short sound bursts. Background noise can affect this check.',
    provenance: { mode: 'local_model', engine: 'Acoustic signal check', disclaimer: 'Signal measurement only. A veterinarian should review respiratory symptoms.' },
  };
}

module.exports = { screenAudio };
