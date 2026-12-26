import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'public/audio');
const SAMPLE_RATE = 44_100;

const ONLY_NEW = process.argv.includes('--only-new');

mkdirSync(OUT_DIR, { recursive: true });

function envelope(time, duration, attack = 0.01, release = 0.12) {
  const attackGain = Math.min(1, time / attack);
  const releaseGain = Math.min(1, Math.max(0, (duration - time) / release));
  return Math.min(attackGain, releaseGain);
}

function osc(type, phase) {
  if (type === 'triangle') return (2 / Math.PI) * Math.asin(Math.sin(phase));
  return Math.sin(phase);
}

function addTone(buffer, start, duration, frequency, gain, type = 'sine', glide = 0) {
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  let phase = 0;
  for (let sample = startSample; sample < endSample; sample += 1) {
    const time = (sample - startSample) / SAMPLE_RATE;
    const currentFrequency = frequency * (1 + glide * (time / duration));
    phase += (Math.PI * 2 * currentFrequency) / SAMPLE_RATE;
    buffer[sample] += osc(type, phase) * gain * envelope(time, duration);
  }
}

function svfFilter(samples, cutoffStart, cutoffEnd, q = 0.85, mode = 'bandpass') {
  const out = new Float64Array(samples.length);
  const damp = 1 / Math.max(0.55, q);
  let low = 0;
  let band = 0;
  const maxFc = SAMPLE_RATE * 0.22;
  const ratio = samples.length > 1 ? Math.max(1e-4, cutoffEnd / Math.max(1, cutoffStart)) : 1;
  for (let i = 0; i < samples.length; i += 1) {
    const progress = samples.length > 1 ? i / (samples.length - 1) : 0;
    const fc = Math.max(20, Math.min(maxFc, cutoffStart * Math.pow(ratio, progress)));
    const f = Math.min(0.85, 2 * Math.sin((Math.PI * fc) / SAMPLE_RATE));
    low += f * band;
    const high = samples[i] - low - damp * band;
    band += f * high;
    if (mode === 'lowpass') out[i] = low;
    else if (mode === 'highpass') out[i] = high;
    else out[i] = band;
  }
  return out;
}

function makeNoiseArray(length, seedOffset = 0) {
  const noise = new Float64Array(length);
  let seed = (0x68bc21eb + seedOffset) >>> 0;
  for (let i = 0; i < length; i += 1) {
    seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
    noise[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return noise;
}

function addBandNoiseBurst(buffer, start, duration, cutoffStart, cutoffEnd, q, gain, seedOffset, decay = 48, mode = 'bandpass') {
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  const length = Math.max(0, endSample - startSample);
  if (length === 0) return;
  const raw = makeNoiseArray(length, seedOffset);
  const filtered = svfFilter(raw, cutoffStart, cutoffEnd, q, mode);
  for (let i = 0; i < length; i += 1) {
    const time = i / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.0008);
    const release = Math.min(1, Math.max(0, (duration - time) / Math.min(0.018, duration * 0.35)));
    buffer[startSample + i] += filtered[i] * gain * attack * release * Math.exp(-time * decay);
  }
}

function addGlideTone(
  buffer,
  start,
  duration,
  startFrequency,
  endFrequency,
  gain,
  type = 'sine',
  decay = 12,
  attackSec = 0.002,
) {
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  let phase = 0;
  for (let sample = startSample; sample < endSample; sample += 1) {
    const time = (sample - startSample) / SAMPLE_RATE;
    const progress = Math.min(1, time / duration);
    const frequency = startFrequency * Math.pow(endFrequency / startFrequency, progress);
    phase += (Math.PI * 2 * frequency) / SAMPLE_RATE;
    const attack = Math.min(1, time / attackSec);
    const release = Math.min(1, Math.max(0, (duration - time) / Math.min(0.02, duration * 0.25)));
    buffer[sample] += osc(type, phase) * gain * attack * release * Math.exp(-time * decay);
  }
}

function addMinnaertPop(buffer, start, duration, startFreq, endFreq, gain, curve = 1.35, airThumpGain = 0.14) {
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  let phase = 0;
  const decay = 4.2 / Math.max(0.012, duration);
  for (let sample = startSample; sample < endSample; sample += 1) {
    const time = (sample - startSample) / SAMPLE_RATE;
    const progress = Math.min(1, time / duration);
    const frequency = startFreq * Math.pow(endFreq / startFreq, Math.pow(progress, curve));
    phase += (Math.PI * 2 * frequency) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.0009);
    const release = Math.min(1, Math.max(0, (duration - time) / 0.004));
    const core = Math.sin(phase) + 0.14 * Math.sin(phase * 2.02) * Math.exp(-time * 95);
    buffer[sample] += Math.tanh(core * 1.15) * gain * attack * release * Math.exp(-time * decay);
  }
  if (airThumpGain > 0) {
    addGlideTone(buffer, start, 0.015, 118, 62, gain * airThumpGain, 'sine', 110, 0.0008);
  }
}

function addWetDroplet(buffer, start, duration, startFreq, endFreq, gain) {
  addMinnaertPop(buffer, start, duration, startFreq, endFreq, gain, 1.45, 0);
}

function addModalResonator(buffer, start, duration, freqs, decays, gains, attackSec = 0.0018) {
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  const phases = new Float64Array(freqs.length);
  for (let sample = startSample; sample < endSample; sample += 1) {
    const time = (sample - startSample) / SAMPLE_RATE;
    const attack = Math.min(1, time / attackSec);
    const release = Math.min(1, Math.max(0, (duration - time) / Math.min(0.024, duration * 0.2)));
    let value = 0;
    for (let k = 0; k < freqs.length; k += 1) {
      phases[k] += (Math.PI * 2 * freqs[k]) / SAMPLE_RATE;
      value += Math.sin(phases[k]) * gains[k] * Math.exp(-time * decays[k]);
    }
    buffer[sample] += value * attack * release;
  }
}

function addKick(buffer, start, gain = 0.52) {
  const duration = 0.2;
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  let phase = 0;
  for (let sample = startSample; sample < endSample; sample += 1) {
    const time = (sample - startSample) / SAMPLE_RATE;
    const frequency = 148 * Math.pow(44 / 148, time / duration);
    phase += (Math.PI * 2 * frequency) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.003);
    buffer[sample] += Math.sin(phase) * gain * attack * Math.exp(-time * 22);
  }
}

function addPercussionNoise(buffer, start, duration, gain, seedOffset, decay) {
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  let seed = (0x7f4a7c15 + seedOffset) >>> 0;
  let previous = 0;
  for (let sample = startSample; sample < endSample; sample += 1) {
    seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
    const noise = (seed / 0xffffffff) * 2 - 1;
    const highPassed = noise - previous * 0.82;
    previous = noise;
    const time = (sample - startSample) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.002);
    buffer[sample] += highPassed * gain * attack * Math.exp(-time * decay);
  }
}

function addPluck(buffer, start, duration, frequency, gain) {
  const startSample = Math.floor(start * SAMPLE_RATE);
  const endSample = Math.min(buffer.length, Math.ceil((start + duration) * SAMPLE_RATE));
  let phase = 0;
  for (let sample = startSample; sample < endSample; sample += 1) {
    const time = (sample - startSample) / SAMPLE_RATE;
    phase += (Math.PI * 2 * frequency) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.006);
    const release = Math.min(1, Math.max(0, (duration - time) / 0.045));
    const body = Math.sin(phase) * 0.72 + osc('triangle', phase * 2) * 0.28;
    buffer[sample] += body * gain * attack * release * Math.exp(-time * 5.5);
  }
}

function normalize(buffer, peak = 0.9) {
  let max = 0;
  for (const value of buffer) max = Math.max(max, Math.abs(value));
  if (max === 0) return buffer;
  const scale = peak / max;
  for (let index = 0; index < buffer.length; index += 1) buffer[index] *= scale;
  return buffer;
}

function writeWav(name, buffer, peak = 0.9) {
  normalize(buffer, peak);
  const bytesPerSample = 2;
  const dataSize = buffer.length * bytesPerSample;
  const output = Buffer.alloc(44 + dataSize);
  output.write('RIFF', 0);
  output.writeUInt32LE(36 + dataSize, 4);
  output.write('WAVE', 8);
  output.write('fmt ', 12);
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(1, 22);
  output.writeUInt32LE(SAMPLE_RATE, 24);
  output.writeUInt32LE(SAMPLE_RATE * bytesPerSample, 28);
  output.writeUInt16LE(bytesPerSample, 32);
  output.writeUInt16LE(16, 34);
  output.write('data', 36);
  output.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < buffer.length; index += 1) {
    const value = Math.max(-1, Math.min(1, buffer[index]));
    output.writeInt16LE(Math.round(value * 32767), 44 + index * bytesPerSample);
  }
  writeFileSync(resolve(OUT_DIR, name), output);
}

function makeSfx(name, duration, compose) {
  const buffer = new Float64Array(Math.ceil(duration * SAMPLE_RATE));
  compose(buffer);
  const fadeSamples = Math.min(buffer.length, Math.floor(0.008 * SAMPLE_RATE));
  for (let i = 0; i < fadeSamples; i += 1) {
    const idx = buffer.length - fadeSamples + i;
    const t = i / Math.max(1, fadeSamples - 1);
    buffer[idx] *= 0.5 * (1 + Math.cos(Math.PI * t));
  }
  writeWav(name, buffer);
}

function makeCleanSfx(name, duration, compose, peak = 0.86, fadeInSec = 0.003, fadeOutSec = 0.012) {
  const buffer = new Float64Array(Math.ceil(duration * SAMPLE_RATE));
  compose(buffer);
  const fadeInSamples = Math.min(buffer.length, Math.floor(fadeInSec * SAMPLE_RATE));
  for (let i = 0; i < fadeInSamples; i += 1) {
    const t = i / Math.max(1, fadeInSamples - 1);
    buffer[i] *= 0.5 * (1 - Math.cos(Math.PI * t));
  }
  const fadeOutSamples = Math.min(buffer.length, Math.floor(fadeOutSec * SAMPLE_RATE));
  for (let i = 0; i < fadeOutSamples; i += 1) {
    const idx = buffer.length - fadeOutSamples + i;
    const t = i / Math.max(1, fadeOutSamples - 1);
    buffer[idx] *= 0.5 * (1 + Math.cos(Math.PI * t));
  }
  writeWav(name, buffer, peak);
}

if (!ONLY_NEW) {
makeSfx('tap.wav', 0.085, (buffer) => {
  addGlideTone(buffer, 0, 0.018, 172, 88, 0.34, 'sine', 95, 0.0012);
  addBandNoiseBurst(buffer, 0, 0.008, 2200, 3100, 2.2, 0.24, 17, 260);
  addWetDroplet(buffer, 0.006, 0.024, 320, 540, 0.22);
});

const correctPops = [
  { start: 390, end: 980, dew: [659.25, 783.99], seed: 31 },
  { start: 430, end: 1075, dew: [783.99, 880.0], seed: 47 },
  { start: 475, end: 1180, dew: [880.0, 1046.5], seed: 61 },
];

correctPops.forEach((spec, idx) => {
  makeSfx(`correct-pop-${idx + 1}.wav`, 0.22, (buffer) => {
    addBandNoiseBurst(buffer, 0, 0.01, 2400, 4100, 1.5, 0.34, spec.seed, 240);
    addMinnaertPop(buffer, 0, 0.032, spec.start, spec.end, 0.62, 1.38, 0.2);
    addWetDroplet(buffer, 0.018, 0.028, 1320 + idx * 80, 1880 + idx * 90, 0.16);
    addWetDroplet(buffer, 0.034, 0.026, 1640 + idx * 95, 2280 + idx * 110, 0.11);
    addModalResonator(buffer, 0.008, 0.175, [spec.dew[0], spec.dew[0] * 2, spec.dew[1]], [14, 24, 16], [0.16, 0.04, 0.13], 0.003);
  });
});

makeSfx('board-refill.wav', 0.33, (buffer) => {
  addBandNoiseBurst(buffer, 0, 0.11, 300, 980, 1.6, 0.16, 109, 14);
  const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
  scale.forEach((freq, i) => {
    const start = i * 0.026;
    addMinnaertPop(buffer, start, 0.036, freq * 0.56, freq * 1.12, 0.26 + i * 0.018, 1.4, 0.08);
    addModalResonator(buffer, start + 0.004, 0.14, [freq, freq * 2.01], [15, 28], [0.06, 0.018], 0.002);
  });
});

makeSfx('frenzy-start.wav', 0.46, (buffer) => {
  const cascade = [523.25, 587.33, 659.25, 739.99, 783.99, 880.0, 987.77, 1046.5, 1174.66, 1318.51];
  cascade.forEach((freq, i) => {
    const start = i * 0.024;
    addMinnaertPop(buffer, start, 0.034, freq * 0.52, freq * 1.16, 0.23 + i * 0.012, 1.4, 0.05);
  });
  addModalResonator(
    buffer,
    0.04,
    0.39,
    [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98],
    [5.5, 6.2, 6.8, 7.6, 8.2, 9.5],
    [0.14, 0.12, 0.11, 0.1, 0.09, 0.07],
    0.008,
  );
  addBandNoiseBurst(buffer, 0.02, 0.14, 2400, 5200, 1.4, 0.09, 131, 18);
});

makeSfx('wrong-wobble.wav', 0.27, (buffer) => {
  const startSample = 0;
  const endSample = Math.ceil(0.24 * SAMPLE_RATE);
  const raw = new Float64Array(endSample);
  let phase = 0;
  for (let i = startSample; i < endSample; i += 1) {
    const time = i / SAMPLE_RATE;
    const bounce = Math.exp(-time * 8.5) * Math.cos(2 * Math.PI * 10.5 * time);
    const freq = 174 + 38 * bounce - 18 * (time / 0.24);
    phase += (Math.PI * 2 * Math.max(95, freq)) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.006);
    const release = Math.min(1, Math.max(0, (0.24 - time) / 0.04));
    raw[i] = (Math.sin(phase) * 0.78 + 0.22 * osc('triangle', phase)) * attack * release * Math.exp(-time * 7.2);
  }
  const warm = svfFilter(raw, 620, 310, 0.9, 'lowpass');
  for (let i = 0; i < warm.length; i += 1) buffer[i] += warm[i] * 0.75;
  addWetDroplet(buffer, 0.015, 0.045, 290, 175, 0.14);
});

makeSfx('enemy-hit.wav', 0.22, (buffer) => {
  addGlideTone(buffer, 0, 0.11, 162, 66, 0.52, 'sine', 24, 0.0015);
  addMinnaertPop(buffer, 0.006, 0.036, 280, 620, 0.3, 1.3, 0.1);
  addBandNoiseBurst(buffer, 0, 0.025, 900, 1900, 1.1, 0.18, 251, 90);
});

makeSfx('hit-jelly.wav', 0.25, (buffer) => {
  const endSample = Math.ceil(0.22 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < endSample; i += 1) {
    const time = i / SAMPLE_RATE;
    const wobble = Math.sin(2 * Math.PI * 26 * time) * Math.exp(-time * 10);
    const freq = 220 * (1 + 0.36 * wobble) - 55 * (time / 0.22);
    phase += (Math.PI * 2 * Math.max(90, freq)) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.003);
    const release = Math.min(1, Math.max(0, (0.22 - time) / 0.035));
    buffer[i] += Math.sin(phase) * 0.56 * attack * release * Math.exp(-time * 9.5);
  }
  addWetDroplet(buffer, 0.018, 0.032, 740, 1320, 0.22);
  addBandNoiseBurst(buffer, 0, 0.018, 1200, 2400, 1.3, 0.12, 271, 110);
});

makeSfx('hit-angler.wav', 0.26, (buffer) => {
  addGlideTone(buffer, 0, 0.1, 175, 78, 0.44, 'sine', 26, 0.0015);
  addModalResonator(buffer, 0.004, 0.24, [1760, 2637.02, 3520], [11, 15, 20], [0.16, 0.12, 0.08], 0.002);
  addWetDroplet(buffer, 0.012, 0.03, 980, 1560, 0.12);
});

makeSfx('hit-hermit.wav', 0.22, (buffer) => {
  addModalResonator(buffer, 0, 0.14, [455, 742, 1210], [26, 34, 48], [0.38, 0.28, 0.18], 0.001);
  addBandNoiseBurst(buffer, 0, 0.018, 1500, 2600, 2.2, 0.26, 311, 150);
  addGlideTone(buffer, 0, 0.06, 220, 118, 0.2, 'triangle', 40, 0.001);
});

makeSfx('hit-manta.wav', 0.27, (buffer) => {
  addBandNoiseBurst(buffer, 0, 0.18, 700, 2800, 0.9, 0.24, 337, 13);
  addGlideTone(buffer, 0.008, 0.2, 392, 587.33, 0.28, 'sine', 10.5, 0.006);
  addGlideTone(buffer, 0, 0.12, 180, 96, 0.24, 'sine', 18, 0.002);
});

makeSfx('hit-puffer.wav', 0.26, (buffer) => {
  const endSample = Math.ceil(0.22 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < endSample; i += 1) {
    const time = i / SAMPLE_RATE;
    const p = time / 0.22;
    const freq = p < 0.38
      ? 185 * Math.pow(430 / 185, p / 0.38)
      : 430 * Math.pow(205 / 430, (p - 0.38) / 0.62);
    phase += (Math.PI * 2 * freq) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.003);
    const release = Math.min(1, Math.max(0, (0.22 - time) / 0.03));
    buffer[i] += (Math.sin(phase) * 0.72 + osc('triangle', phase) * 0.28) * 0.5 * attack * release * Math.exp(-time * 8.2);
  }
  addBandNoiseBurst(buffer, 0.008, 0.09, 1400, 3200, 1.1, 0.18, 367, 24);
});

makeSfx('level-up.wav', 0.68, (buffer) => {
  for (let i = 0; i < 4; i += 1) {
    addMinnaertPop(buffer, i * 0.022, 0.032, 420 + i * 95, 1020 + i * 165, 0.24, 1.38, 0.1);
  }
  const fanfare = [523.25, 659.25, 783.99, 987.77, 1046.5];
  fanfare.forEach((freq, i) => {
    const start = 0.045 + i * 0.055;
    addModalResonator(buffer, start, 0.32, [freq, freq * 2.0, freq * 3.0], [7.5, 14, 24], [0.22, 0.075, 0.025], 0.003);
  });
  addBandNoiseBurst(buffer, 0.16, 0.24, 3400, 6200, 1.3, 0.075, 401, 10);
});

makeSfx('hit-octo.wav', 0.19, (buffer) => {
  const endSample = Math.ceil(0.145 * SAMPLE_RATE);
  const raw = new Float64Array(endSample);
  let phase = 0;
  for (let i = 0; i < endSample; i += 1) {
    const time = i / SAMPLE_RATE;
    const p = time / 0.145;
    const base = p < 0.24
      ? 255 * Math.pow(155 / 255, p / 0.24)
      : 155 * Math.pow(560 / 155, Math.pow((p - 0.24) / 0.76, 1.25));
    const wobble = 1 + 0.12 * Math.sin(2 * Math.PI * 22 * time) * Math.exp(-time * 14);
    phase += (Math.PI * 2 * base * wobble) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.0025);
    const release = Math.min(1, Math.max(0, (0.145 - time) / 0.025));
    raw[i] = (Math.sin(phase) * 0.74 + osc('triangle', phase) * 0.26) * attack * release * Math.exp(-time * 10.5);
  }
  const squelch = svfFilter(raw, 420, 1480, 1.5, 'lowpass');
  for (let i = 0; i < squelch.length; i += 1) buffer[i] += squelch[i] * 0.54;
  addMinnaertPop(buffer, 0.022, 0.044, 270, 880, 0.5, 1.48, 0.14);
  addWetDroplet(buffer, 0.056, 0.028, 760, 1480, 0.22);
  addWetDroplet(buffer, 0.084, 0.024, 1120, 1780, 0.13);
  addBandNoiseBurst(buffer, 0, 0.034, 850, 2350, 1.9, 0.16, 419, 68);
});

makeSfx('hit-clam.wav', 0.19, (buffer) => {
  addBandNoiseBurst(buffer, 0, 0.015, 1800, 3900, 2.5, 0.28, 433, 185);
  addModalResonator(buffer, 0, 0.125, [587.33, 1118, 1795], [29, 42, 58], [0.4, 0.28, 0.16], 0.001);
  addGlideTone(buffer, 0, 0.045, 245, 142, 0.22, 'sine', 52, 0.001);
  addModalResonator(buffer, 0.008, 0.175, [1567.98, 2093.0, 3135.96], [13.5, 17.5, 24], [0.19, 0.15, 0.09], 0.002);
});

makeSfx('hit-shark.wav', 0.18, (buffer) => {
  addGlideTone(buffer, 0, 0.075, 235, 72, 0.56, 'sine', 34, 0.001);
  addModalResonator(buffer, 0, 0.058, [345, 695, 1190], [46, 62, 82], [0.3, 0.22, 0.14], 0.0009);
  addBandNoiseBurst(buffer, 0, 0.018, 980, 3400, 1.4, 0.34, 449, 145);
  addBandNoiseBurst(buffer, 0.016, 0.135, 1400, 4400, 0.95, 0.26, 461, 24);
  addWetDroplet(buffer, 0.024, 0.032, 650, 1340, 0.22);
  addWetDroplet(buffer, 0.052, 0.026, 1120, 1980, 0.14);
});

makeSfx('hit-star.wav', 0.2, (buffer) => {
  const endSample = Math.ceil(0.12 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < endSample; i += 1) {
    const time = i / SAMPLE_RATE;
    const p = time / 0.12;
    const lift = 392 * Math.pow(783.99 / 392, Math.pow(p, 0.72));
    const boing = 1 + 0.14 * Math.sin(2 * Math.PI * 19 * time) * Math.exp(-time * 16);
    phase += (Math.PI * 2 * lift * boing) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.002);
    const release = Math.min(1, Math.max(0, (0.12 - time) / 0.024));
    const body = Math.sin(phase) * 0.8 + Math.sin(phase * 3.98) * 0.2 * Math.exp(-time * 42);
    buffer[i] += body * 0.42 * attack * release * Math.exp(-time * 12);
  }
  addModalResonator(buffer, 0.005, 0.188, [783.99, 1046.5, 1318.51, 2093.0], [12.5, 14.5, 18, 24], [0.22, 0.2, 0.16, 0.1], 0.0018);
  addWetDroplet(buffer, 0.032, 0.026, 1650, 2480, 0.12);
  addWetDroplet(buffer, 0.062, 0.024, 2093, 2960, 0.09);
});

makeSfx('hit-narwhal.wav', 0.21, (buffer) => {
  addMinnaertPop(buffer, 0, 0.042, 360, 880, 0.36, 1.32, 0.1);
  addModalResonator(buffer, 0.004, 0.198, [1046.5, 1567.98, 2637.02, 3520.0], [10.5, 13, 17, 22], [0.24, 0.2, 0.14, 0.09], 0.0015);
  addGlideTone(buffer, 0.015, 0.168, 1318.51, 2637.02, 0.14, 'sine', 12, 0.008);
  addBandNoiseBurst(buffer, 0.004, 0.085, 3600, 6400, 1.8, 0.08, 479, 28);
});

makeSfx('monster-cast.wav', 0.25, (buffer) => {
  const endSample = Math.ceil(0.215 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < endSample; i += 1) {
    const time = i / SAMPLE_RATE;
    const p = time / 0.215;
    const base = 310 * Math.pow(1180 / 310, Math.pow(p, 1.15));
    const trill = 1 + 0.085 * Math.sin(2 * Math.PI * 30 * time);
    phase += (Math.PI * 2 * base * trill) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.006);
    const release = Math.min(1, Math.max(0, (0.215 - time) / 0.035));
    const tone = Math.sin(phase) * 0.74 + osc('triangle', phase * 2) * 0.26;
    buffer[i] += tone * 0.44 * attack * release * Math.exp(-time * 4.5);
  }
  addGlideTone(buffer, 0.028, 0.185, 620, 1960, 0.18, 'triangle', 8.5, 0.012);
  addModalResonator(buffer, 0.145, 0.098, [1174.66, 1567.98, 2349.32], [18, 22, 28], [0.22, 0.16, 0.08], 0.002);
  addBandNoiseBurst(buffer, 0.018, 0.17, 1800, 4800, 1.9, 0.1, 503, 12);
});

makeSfx('counter-parry.wav', 0.36, (buffer) => {
  addGlideTone(buffer, 0, 0.13, 155, 48, 0.56, 'sine', 21, 0.001);
  addBandNoiseBurst(buffer, 0, 0.022, 3200, 6800, 1.6, 0.3, 521, 115);
  addMinnaertPop(buffer, 0, 0.034, 460, 1320, 0.34, 1.32, 0.14);
  addModalResonator(buffer, 0, 0.28, [1046.5, 1567.98, 2093.0, 3135.96], [9.5, 12, 15, 21], [0.28, 0.22, 0.18, 0.11], 0.0009);
  const burst = [783.99, 1046.5, 1318.51, 1567.98, 2093.0];
  burst.forEach((freq, i) => {
    addModalResonator(buffer, 0.042 + i * 0.032, 0.18, [freq, freq * 2.0], [11, 20], [0.16, 0.055], 0.002);
  });
  addWetDroplet(buffer, 0.085, 0.026, 1560, 2380, 0.09);
  addWetDroplet(buffer, 0.145, 0.024, 1980, 2860, 0.075);
});

makeSfx('monster-attack.wav', 0.3, (buffer) => {
  addGlideTone(buffer, 0, 0.09, 380, 185, 0.3, 'triangle', 16, 0.004);
  addBandNoiseBurst(buffer, 0, 0.095, 750, 2100, 1.1, 0.16, 541, 22);
  addGlideTone(buffer, 0.068, 0.095, 290, 125, 0.48, 'sine', 22, 0.0015);
  addModalResonator(buffer, 0.068, 0.065, [410, 820], [36, 48], [0.24, 0.14], 0.001);
  const tailStart = Math.floor(0.105 * SAMPLE_RATE);
  const tailLength = Math.min(buffer.length - tailStart, Math.ceil(0.17 * SAMPLE_RATE));
  const tailRaw = new Float64Array(tailLength);
  let phase = 0;
  for (let i = 0; i < tailLength; i += 1) {
    const time = i / SAMPLE_RATE;
    const p = time / 0.17;
    const bounce = Math.exp(-time * 9.5) * Math.sin(2 * Math.PI * 14 * time);
    const freq = Math.max(120, 330 * Math.pow(196 / 330, p) + 28 * bounce);
    phase += (Math.PI * 2 * freq) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.004);
    const release = Math.min(1, Math.max(0, (0.17 - time) / 0.032));
    tailRaw[i] = (Math.sin(phase) * 0.78 + osc('triangle', phase) * 0.22) * attack * release * Math.exp(-time * 8.5);
  }
  const warmTail = svfFilter(tailRaw, 960, 420, 0.9, 'lowpass');
  for (let i = 0; i < warmTail.length; i += 1) buffer[tailStart + i] += warmTail[i] * 0.36;
  addBandNoiseBurst(buffer, 0.085, 0.14, 1200, 2800, 1.1, 0.18, 557, 20);
  addWetDroplet(buffer, 0.095, 0.036, 980, 520, 0.2);
  addWetDroplet(buffer, 0.145, 0.038, 740, 390, 0.16);
});

makeSfx('shield-crack.wav', 0.22, (buffer) => {
  addBandNoiseBurst(buffer, 0, 0.018, 2600, 5800, 2.1, 0.36, 571, 165);
  addModalResonator(buffer, 0, 0.08, [1318.51, 2240, 3420], [34, 44, 58], [0.28, 0.22, 0.14], 0.0008);
  addGlideTone(buffer, 0.024, 0.065, 210, 98, 0.22, 'sine', 36, 0.002);
  addMinnaertPop(buffer, 0.034, 0.046, 520, 1480, 0.36, 1.4, 0.12);
  addBandNoiseBurst(buffer, 0.036, 0.075, 1800, 5200, 1.7, 0.28, 587, 38);
  addWetDroplet(buffer, 0.072, 0.03, 1480, 2380, 0.18);
  addWetDroplet(buffer, 0.105, 0.028, 1860, 2760, 0.14);
  addWetDroplet(buffer, 0.138, 0.026, 2180, 3120, 0.1);
});

const bpm = 120;
const beat = 60 / bpm;
const bars = 8;
const bgm = new Float64Array(bars * beat * 4 * SAMPLE_RATE);
const chords = [
  [261.63, 329.63, 392.0, 493.88],
  [220.0, 261.63, 329.63, 392.0],
  [174.61, 220.0, 261.63, 329.63],
  [196.0, 246.94, 293.66, 440.0],
];
const bassPattern = [0, 2, 0, 3, 0, 2, 1, 3];
const hookPattern = [4, 7, 9, 7, 4, 2, 0, 2];
const cMajorPentatonic = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0];

for (let bar = 0; bar < bars; bar += 1) {
  const chord = chords[bar % chords.length];
  const barStart = bar * beat * 4;

  addTone(bgm, barStart, beat * 3.86, chord[0] / 2, 0.045, 'sine');

  for (let pulse = 0; pulse < 4; pulse += 1) {
    const start = barStart + pulse * beat;
    addKick(bgm, start, pulse === 0 ? 0.58 : 0.48);
    if (pulse % 2 === 1) {
      addPercussionNoise(bgm, start, 0.13, 0.075, bar * 31 + pulse, 24);
      addPercussionNoise(bgm, start + 0.018, 0.1, 0.045, bar * 43 + pulse, 29);
    }
  }

  for (let step = 0; step < 8; step += 1) {
    const start = barStart + step * (beat / 2);
    const note = chord[(step + bar) % chord.length] * (step % 4 === 3 ? 2 : 1);
    addPluck(bgm, start, beat * 0.42, note, step % 2 === 1 ? 0.115 : 0.09);
    addPercussionNoise(bgm, start, step % 2 === 1 ? 0.07 : 0.045, step % 2 === 1 ? 0.038 : 0.022, bar * 101 + step, 48);

    const bassNote = chord[bassPattern[step] % chord.length] / 2;
    addTone(bgm, start, beat * 0.34, bassNote, step % 2 === 0 ? 0.14 : 0.095, 'triangle');
  }

  if (bar % 2 === 1) {
    for (let fill = 0; fill < 4; fill += 1) {
      addPercussionNoise(bgm, barStart + beat * (3.25 + fill * 0.1875), 0.04, 0.026 + fill * 0.006, bar * 211 + fill, 55);
    }
  }

  for (let hook = 0; hook < 4; hook += 1) {
    const patternIndex = (bar * 2 + hook) % hookPattern.length;
    const note = cMajorPentatonic[hookPattern[patternIndex]];
    addPluck(bgm, barStart + beat * (0.5 + hook), beat * 0.42, note, hook === 0 ? 0.1 : 0.075);
  }
}

writeWav('bubble-garden-groove-v2.wav', bgm);
}

function addMarimbaBell(buffer, start, duration, freq, gain) {
  addModalResonator(
    buffer,
    start,
    duration,
    [freq, freq * 2.0, freq * 3.98],
    [12, 20, 42],
    [gain * 0.72, gain * 0.22, gain * 0.14],
    0.0018,
  );
}

// 1. item-vortex.wav: swirling rising-to-popping water spiral whoosh + bubbly pops (~0.26s)
makeCleanSfx('item-vortex.wav', 0.26, (buffer) => {
  // Swirling water spiral whoosh (two slightly offset resonant sweeps)
  addBandNoiseBurst(buffer, 0, 0.22, 420, 2650, 2.3, 0.22, 601, 7.5);
  addBandNoiseBurst(buffer, 0.015, 0.21, 290, 1850, 1.8, 0.16, 613, 8.5);
  // Spiraling tonal swirl with accelerating modulation
  const swirlLen = Math.ceil(0.215 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < swirlLen; i += 1) {
    const time = i / SAMPLE_RATE;
    const p = time / 0.215;
    const rise = 240 * Math.pow(980 / 240, Math.pow(p, 1.18));
    const swirlRate = 16 + 16 * p;
    const mod = 1 + 0.11 * Math.sin(2 * Math.PI * swirlRate * time);
    phase += (Math.PI * 2 * rise * mod) / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.008);
    const release = Math.min(1, Math.max(0, (0.215 - time) / 0.028));
    buffer[i] += (Math.sin(phase) * 0.78 + osc('triangle', phase * 2) * 0.22) * 0.24 * attack * release * Math.exp(-time * 3.8);
  }
  // Rising cluster of bubbly pops culminating in a bright climax pop
  const pops = [
    { start: 0.024, dur: 0.032, f0: 380, f1: 780, g: 0.26 },
    { start: 0.062, dur: 0.032, f0: 470, f1: 980, g: 0.30 },
    { start: 0.098, dur: 0.032, f0: 590, f1: 1210, g: 0.34 },
    { start: 0.136, dur: 0.034, f0: 740, f1: 1490, g: 0.38 },
    { start: 0.176, dur: 0.044, f0: 520, f1: 1680, g: 0.50 },
  ];
  pops.forEach((pop) => {
    addMinnaertPop(buffer, pop.start, pop.dur, pop.f0, pop.f1, pop.g, 1.38, 0.09);
  });
  addWetDroplet(buffer, 0.198, 0.03, 1480, 2360, 0.22);
  addModalResonator(buffer, 0.176, 0.078, [1046.5, 1567.98], [22, 28], [0.16, 0.1], 0.002);
}, 0.86);

// 2. item-freeze.wav: sparkling high crystalline ice chime cascade + soft frosty shimmer (~0.24s)
makeCleanSfx('item-freeze.wav', 0.24, (buffer) => {
  // Soft frosty shimmer bed
  addBandNoiseBurst(buffer, 0, 0.20, 3800, 7200, 1.4, 0.12, 631, 9.5);
  addBandNoiseBurst(buffer, 0.03, 0.19, 4900, 8400, 1.7, 0.085, 643, 11.5);
  // Subtle crisp ice-set transient
  addWetDroplet(buffer, 0.0, 0.022, 1680, 2640, 0.16);
  // Ascending crystalline chime cascade (bright major/lydian sparkle)
  const notes = [1046.5, 1318.51, 1567.98, 1975.53, 2349.32, 2637.02];
  notes.forEach((freq, i) => {
    const start = i * 0.024;
    const dur = Math.max(0.085, 0.23 - start);
    addModalResonator(
      buffer,
      start,
      dur,
      [freq, freq * 2.0, freq * 3.01],
      [11.5 + i * 1.1, 18 + i * 1.5, 28 + i * 2],
      [0.19 + i * 0.012, 0.085, 0.038],
      0.0014,
    );
  });
  // Delicate icy glint harmonics
  addWetDroplet(buffer, 0.082, 0.024, 2240, 3260, 0.1);
  addWetDroplet(buffer, 0.126, 0.024, 2680, 3780, 0.08);
}, 0.84);

// 3. item-rainbow.wav: bright ascending pastel marimba/bell rainbow arpeggio burst (~0.25s)
makeCleanSfx('item-rainbow.wav', 0.25, (buffer) => {
  const arpeggio = [523.25, 587.33, 659.25, 783.99, 987.77, 1046.5, 1318.51];
  arpeggio.forEach((freq, i) => {
    const start = i * 0.022;
    const dur = Math.max(0.095, 0.24 - start);
    addMarimbaBell(buffer, start, dur, freq, 0.22 + i * 0.014);
  });
  // Soft joyous airy burst at the apex
  addBandNoiseBurst(buffer, 0.095, 0.12, 2600, 6200, 1.3, 0.09, 659, 14);
  // Uplifting playful bubble sparkle
  addMinnaertPop(buffer, 0.018, 0.03, 520, 1140, 0.18, 1.4, 0.06);
  addMinnaertPop(buffer, 0.128, 0.036, 780, 1620, 0.22, 1.4, 0.05);
  addWetDroplet(buffer, 0.158, 0.026, 1720, 2620, 0.12);
}, 0.88);

// 4. gimmick-crit.wav: punchy joyful double-chime crit ding for monster trait breakthroughs (~0.19s)
makeCleanSfx('gimmick-crit.wav', 0.19, (buffer) => {
  // Punchy joyful impact pop + crisp transient
  addGlideTone(buffer, 0, 0.065, 245, 92, 0.42, 'sine', 34, 0.001);
  addBandNoiseBurst(buffer, 0, 0.014, 2800, 6400, 1.8, 0.22, 677, 160);
  addMinnaertPop(buffer, 0, 0.03, 520, 1380, 0.34, 1.35, 0.1);
  // First bright chime (G5)
  addModalResonator(
    buffer,
    0.002,
    0.11,
    [783.99, 1567.98, 2349.32],
    [16, 22, 30],
    [0.30, 0.18, 0.09],
    0.001,
  );
  // Second higher accent chime (C6 major triad sparkle)
  addModalResonator(
    buffer,
    0.054,
    0.132,
    [1046.5, 1318.51, 1567.98, 2093.0],
    [11, 14, 16, 22],
    [0.28, 0.21, 0.19, 0.12],
    0.001,
  );
  addWetDroplet(buffer, 0.056, 0.024, 1520, 2460, 0.14);
  addBandNoiseBurst(buffer, 0.054, 0.065, 3600, 7400, 1.6, 0.085, 691, 26);
}, 0.90);

console.log(`Generated original audio in ${OUT_DIR}`);
