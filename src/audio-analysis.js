export const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

export function detectBitDepth(file, bytes) {
  const view = new DataView(bytes);
  const ext = file.name.split(".").pop()?.toLowerCase();
  const fourCC = (offset) => offset + 4 <= view.byteLength
    ? String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3)) : "";

  if (fourCC(0) === "RIFF" && fourCC(8) === "WAVE") {
    let offset = 12;
    while (offset + 8 < view.byteLength) {
      const size = view.getUint32(offset + 4, true);
      if (fourCC(offset) === "fmt " && offset + 24 <= view.byteLength) return `${view.getUint16(offset + 22, true)} bit`;
      offset += 8 + size + (size % 2);
    }
  }
  if (fourCC(0) === "FORM") {
    let offset = 12;
    while (offset + 8 < view.byteLength) {
      const size = view.getUint32(offset + 4, false);
      if (fourCC(offset) === "COMM" && offset + 16 <= view.byteLength) return `${view.getUint16(offset + 14, false)} bit`;
      offset += 8 + size + (size % 2);
    }
  }
  if (fourCC(0) === "fLaC" && view.byteLength >= 22) {
    const packed = view.getUint32(18, false);
    return `${((packed >>> 4) & 31) + 1} bit`;
  }
  if (["mp3", "m4a", "aac", "ogg", "oga", "opus", "wma"].includes(ext)) return "Lossy";
  return "—";
}

// Reads the file's own sample rate. The browser resamples to the device rate when
// it decodes, so the decoded audio can't tell us. Returns null when unsure.
export function detectSampleRate(bytes) {
  const view = new DataView(bytes);
  const length = view.byteLength;
  const text = (offset, size = 4) => offset + size <= length
    ? String.fromCharCode(...new Uint8Array(bytes, offset, size)) : "";
  const valid = (rate) => (rate >= 8000 && rate <= 384000 ? rate : null);

  if (text(0) === "RIFF" || text(0) === "FORM") {
    const little = text(0) === "RIFF";
    for (let offset = 12; offset + 8 <= length;) {
      const size = view.getUint32(offset + 4, little);
      if (text(offset) === "fmt " && offset + 16 <= length) return valid(view.getUint32(offset + 12, true));
      if (text(offset) === "COMM" && offset + 26 <= length) {
        // 80-bit float: exponent, then the top 32 bits of the mantissa
        return valid(Math.round(view.getUint32(offset + 18) * 2 ** ((view.getUint16(offset + 16) & 0x7fff) - 16383 - 31)));
      }
      offset += 8 + size + (size % 2);
    }
    return null;
  }

  if (text(0) === "OggS") {
    const start = 27 + view.getUint8(26);
    if (text(start, 8) === "OpusHead") return 48000;
    if (text(start + 1, 6) === "vorbis" && start + 16 <= length) return valid(view.getUint32(start + 12, true));
    return null;
  }

  if (text(4) === "ftyp") {
    for (let offset = 0; offset + 8 <= length;) {
      let size = view.getUint32(offset);
      if (size === 1 && offset + 16 <= length) size = view.getUint32(offset + 8) * 2 ** 32 + view.getUint32(offset + 12);
      if (size < 8) return null;
      if (text(offset + 4) === "moov") {
        const end = Math.min(length, offset + size) - 32;
        for (let at = offset + 8; at < end; at += 1) {
          if (view.getUint32(at) === 0x6d703461) {
            const rate = view.getUint16(at + 28);
            // HE-AAC lists half its real rate, so low values can't be trusted.
            return rate >= 32000 ? rate : null;
          }
        }
        return null;
      }
      offset += size;
    }
    return null;
  }

  let start = 0;
  if (text(0, 3) === "ID3" && length > 10) {
    start = 10 + (view.getUint8(6) << 21 | view.getUint8(7) << 14 | view.getUint8(8) << 7 | view.getUint8(9));
  }
  if (text(start) === "fLaC" && start + 22 <= length) return valid(view.getUint32(start + 18) >>> 12);

  for (let at = start; at + 4 <= Math.min(length, start + 65536); at += 1) {
    if (view.getUint8(at) !== 0xff || (view.getUint8(at + 1) & 0xe0) !== 0xe0) continue;
    const second = view.getUint8(at + 1);
    const third = view.getUint8(at + 2);
    if ((second & 0xf6) === 0xf0) {
      const rate = [96000, 88200, 64000, 48000, 44100, 32000][(third >> 2) & 15];
      return rate || null;
    }
    const version = (second >> 3) & 3;
    const rateIndex = (third >> 2) & 3;
    if (version === 1 || ((second >> 1) & 3) === 0 || rateIndex === 3 || (third >> 4) === 15 || (third >> 4) === 0) continue;
    return [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  }
  return null;
}

export function makeMono(buffer) {
  const length = Math.min(buffer.length, Math.round(buffer.sampleRate * 180));
  const mono = new Float32Array(length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) mono[i] += data[i] / buffer.numberOfChannels;
  }
  return mono;
}

export function analyzeEqSpectrum(buffer, frequencies) {
  const mono = makeMono(buffer);
  const size = Math.min(4096, 2 ** Math.floor(Math.log2(Math.max(256, mono.length))));
  const windowCount = Math.min(32, Math.max(6, Math.floor(mono.length / size)));
  const window = Float32Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / Math.max(1, size - 1)));
  const levels = frequencies.map((center) => {
    if (center >= buffer.sampleRate * .46) return null;
    const probes = [center / 1.32, center, center * 1.32].filter((frequency) => frequency > 20 && frequency < buffer.sampleRate * .46);
    let totalPower = 0;
    let readings = 0;
    for (let w = 0; w < windowCount; w += 1) {
      const start = Math.max(0, Math.floor((mono.length - size) * (w + .5) / windowCount));
      for (const frequency of probes) {
        const coefficient = 2 * Math.cos(2 * Math.PI * frequency / buffer.sampleRate);
        let s1 = 0;
        let s2 = 0;
        for (let i = 0; i < size; i += 1) {
          const s0 = (mono[start + i] || 0) * window[i] + coefficient * s1 - s2;
          s2 = s1;
          s1 = s0;
        }
        totalPower += Math.max(0, s1 * s1 + s2 * s2 - coefficient * s1 * s2) / (size * size);
        readings += 1;
      }
    }
    return 10 * Math.log10(totalPower / Math.max(1, readings) + 1e-12);
  });
  return { levels, sampleRate: buffer.sampleRate };
}

export function createEqMatchCurve(sourceSpectrum, referenceSpectrum, strength = 1) {
  const pairs = sourceSpectrum.levels.map((source, index) => ({ source, reference: referenceSpectrum.levels[index] }));
  const usable = pairs.filter(({ source, reference }) => Number.isFinite(source) && Number.isFinite(reference));
  if (!usable.length) return pairs.map(() => 0);
  const sourceMean = usable.reduce((sum, pair) => sum + pair.source, 0) / usable.length;
  const referenceMean = usable.reduce((sum, pair) => sum + pair.reference, 0) / usable.length;
  const raw = pairs.map(({ source, reference }) => Number.isFinite(source) && Number.isFinite(reference)
    ? (reference - referenceMean) - (source - sourceMean) : null);
  const smoothed = raw.map((value, index) => {
    if (!Number.isFinite(value)) return null;
    const values = [raw[index - 1], value, value, raw[index + 1]].filter(Number.isFinite);
    return values.reduce((sum, item) => sum + item, 0) / values.length;
  });
  const finite = smoothed.filter(Number.isFinite);
  const offset = finite.reduce((sum, value) => sum + value, 0) / finite.length;
  return smoothed.map((value) => Number.isFinite(value)
    ? Math.max(-10.5, Math.min(10.5, (value - offset) * Math.max(0, Math.min(1, strength))))
    : 0);
}

export function detectBpm(mono, sampleRate) {
  const targetRate = 11025;
  const stride = Math.max(1, Math.round(sampleRate / targetRate));
  const maxSamples = Math.min(mono.length, Math.round(sampleRate * 120));
  const frameSize = 256;
  const envelope = [];
  let previous = 0;
  for (let source = 0; source + frameSize * stride < maxSamples; source += frameSize * stride) {
    let energy = 0;
    for (let i = 0; i < frameSize; i += 1) {
      const value = mono[source + i * stride];
      energy += value * value;
    }
    energy = Math.sqrt(energy / frameSize);
    envelope.push(Math.max(0, energy - previous));
    previous = energy;
  }
  if (envelope.length < 30) return { bpm: null, confidence: 0 };
  const mean = envelope.reduce((sum, value) => sum + value, 0) / envelope.length;
  for (let i = 0; i < envelope.length; i += 1) envelope[i] = Math.max(0, envelope[i] - mean * .45);
  const frameRate = sampleRate / stride / frameSize;
  const minLag = Math.max(2, Math.floor(frameRate * 60 / 200));
  const maxLag = Math.min(envelope.length - 2, Math.ceil(frameRate * 60 / 55));
  let bestLag = minLag;
  let bestScore = -Infinity;
  let totalScore = 0;
  const scores = [];
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let cross = 0;
    let left = 0;
    let right = 0;
    for (let i = lag; i < envelope.length; i += 1) {
      cross += envelope[i] * envelope[i - lag];
      left += envelope[i] * envelope[i];
      right += envelope[i - lag] * envelope[i - lag];
    }
    const score = cross / Math.sqrt(left * right + 1e-12);
    scores[lag] = score;
    totalScore += Math.max(0, score);
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }
  let refinedLag = bestLag;
  if (scores[bestLag - 1] !== undefined && scores[bestLag + 1] !== undefined) {
    const left = scores[bestLag - 1];
    const middle = scores[bestLag];
    const right = scores[bestLag + 1];
    const denominator = left - 2 * middle + right;
    if (Math.abs(denominator) > 1e-8) refinedLag += .5 * (left - right) / denominator;
  }
  let bpm = 60 * frameRate / refinedLag;
  while (bpm < 78) bpm *= 2;
  while (bpm > 190) bpm /= 2;
  const average = totalScore / Math.max(1, maxLag - minLag + 1);
  return { bpm: Math.round(bpm), confidence: Math.min(1, Math.max(0, bestScore / (average + 1e-6) / 2)) };
}

export function detectKey(mono, sampleRate) {
  const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minor = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const size = 4096;
  const count = Math.min(36, Math.max(8, Math.floor(mono.length / size)));
  const chroma = Array(12).fill(0);
  const hann = Float32Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (size - 1)));
  for (let w = 0; w < count; w += 1) {
    const start = Math.floor((mono.length - size) * (w + .5) / count);
    for (let midi = 36; midi <= 95; midi += 1) {
      const frequency = 440 * (2 ** ((midi - 69) / 12));
      if (frequency >= sampleRate * .47) continue;
      const coefficient = 2 * Math.cos(2 * Math.PI * frequency / sampleRate);
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < size; i += 1) {
        const s0 = mono[start + i] * hann[i] + coefficient * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = Math.max(0, s1 * s1 + s2 * s2 - coefficient * s1 * s2);
      chroma[midi % 12] += Math.log1p(power);
    }
  }
  const scores = [];
  for (let root = 0; root < 12; root += 1) {
    for (const [scale, profile] of [["Major", major], ["Minor", minor]]) {
      let score = 0;
      for (let i = 0; i < 12; i += 1) score += chroma[(root + i) % 12] * profile[i];
      score += chroma[root] * 4 + chroma[(root + 7) % 12] * 3;
      scores.push({ root, scale, score });
    }
  }
  scores.sort((a, b) => b.score - a.score);
  const confidence = scores[0].score ? Math.min(1, Math.max(0, (scores[0].score - scores[1].score) / scores[0].score * 9)) : 0;
  return { keyIndex: scores[0].root, scale: scores[0].scale, confidence };
}

// K-weighting filters from BS.1770: a high shelf, then a high pass
export function kWeighting(sampleRate) {
  const stage = (frequency, q) => {
    const k = Math.tan(Math.PI * frequency / sampleRate);
    const a0 = 1 + k / q + k * k;
    return { k, q, a0, a: [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0] };
  };
  const shelf = stage(1681.974450955533, 0.7071752369554196);
  const vh = 10 ** (3.999843853973347 / 20);
  const vb = vh ** 0.4996667741545416;
  const { k, q, a0 } = shelf;
  return {
    shelf: { b: [(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0], a: shelf.a },
    pass: { b: [1, -2, 1], a: stage(38.13547087602444, 0.5003270373238773).a },
  };
}

// Integrated loudness (ITU-R BS.1770) and true peak.
export function measureLoudness(channels, sampleRate) {
  const silent = { lufs: -70, peakDb: -70 };
  const length = channels[0]?.length || 0;
  if (!length) return silent;

  const { shelf: { b: [s0, s1, s2], a: [, t1, t2] }, pass: { a: [, h1, h2] } } = kWeighting(sampleRate);

  const step = Math.max(1, Math.round(sampleRate * 0.1));
  const steps = new Float64Array(Math.ceil(length / step));
  // Mono plays from both speakers, so it counts twice.
  const weight = channels.length === 1 ? 2 : 1;
  let peak = 0;
  for (const data of channels) {
    let z1 = 0, z2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < length; i += 1) {
      const x = data[i];
      const level = x < 0 ? -x : x;
      if (level > peak) peak = level;
      const a = s0 * x + z1;
      z1 = s1 * x - t1 * a + z2;
      z2 = s2 * x - t2 * a;
      const y = a + y1;
      y1 = -2 * a - h1 * y + y2;
      y2 = a - h2 * y;
      steps[(i / step) | 0] += y * y * weight;
    }
  }
  if (peak < 1e-7) return silent;

  // 400 ms blocks, 75% overlap, gated at -70 LUFS and then 10 LU below the average
  const blocks = [];
  if (steps.length < 4) blocks.push(steps.reduce((sum, value) => sum + value, 0) / length);
  for (let i = 0; i + 4 <= Math.floor(length / step); i += 1) {
    blocks.push((steps[i] + steps[i + 1] + steps[i + 2] + steps[i + 3]) / (4 * step));
  }
  const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const toLufs = (power) => -0.691 + 10 * Math.log10(power);
  const audible = blocks.filter((power) => toLufs(power) > -70);
  if (!audible.length) return silent;
  const gate = average(audible) * 0.1;
  const lufs = toLufs(average(audible.filter((power) => power >= gate)));

  // True peak: 4x oversampling, only around samples that could beat the peak
  const taps = 12;
  const phases = [0.25, 0.5, 0.75].map((phase) => Float64Array.from({ length: taps * 2 }, (_, i) => {
    const x = i - taps + 1 - phase;
    return Math.sin(Math.PI * x) / (Math.PI * x) * (0.5 + 0.5 * Math.cos(Math.PI * x / (taps + 1)));
  }));
  const near = peak * 0.7;
  let truePeak = peak;
  for (const data of channels) {
    for (let i = taps; i < length - taps - 1; i += 1) {
      if (Math.abs(data[i]) < near && Math.abs(data[i + 1]) < near) continue;
      for (const kernel of phases) {
        let value = 0;
        for (let t = 0; t < kernel.length; t += 1) value += data[i - taps + 1 + t] * kernel[t];
        truePeak = Math.max(truePeak, Math.abs(value));
      }
    }
  }
  return { lufs, peakDb: 20 * Math.log10(truePeak) };
}

// Gain Spotify applies on its Normal setting: loud tracks come down to -14 LUFS,
// quiet ones go up but stop once the true peak reaches -1 dB.
export function spotifyGain({ lufs, peakDb }) {
  if (lufs <= -70) return 0;
  const gain = -14 - lufs;
  return gain <= 0 ? gain : Math.max(0, Math.min(gain, -1 - peakDb));
}

// Gain in dB of one EQ band at a frequency, same math as the browser and FFmpeg filters
function bandResponse({ frequency, type }, gain, at, sampleRate) {
  const A = 10 ** (gain / 40);
  const w0 = 2 * Math.PI * frequency / sampleRate;
  const cos = Math.cos(w0);
  let b, a;
  if (type === "peaking") {
    const alpha = Math.sin(w0) / (2 * 1.05);
    b = [1 + alpha * A, -2 * cos, 1 - alpha * A];
    a = [1 + alpha / A, -2 * cos, 1 - alpha / A];
  } else {
    const side = type === "lowshelf" ? 1 : -1;
    const slope = Math.sin(w0) * Math.SQRT2 * Math.sqrt(A);
    b = [A * (A + 1 - side * (A - 1) * cos + slope), side * 2 * A * (A - 1 - side * (A + 1) * cos), A * (A + 1 - side * (A - 1) * cos - slope)];
    a = [A + 1 + side * (A - 1) * cos + slope, -side * 2 * (A - 1 + side * (A + 1) * cos), A + 1 + side * (A - 1) * cos - slope];
  }
  const w = 2 * Math.PI * at / sampleRate;
  const power = (c) => (c[0] + c[1] * Math.cos(w) + c[2] * Math.cos(2 * w)) ** 2 + (c[1] * Math.sin(w) + c[2] * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(power(b) / power(a));
}

// Hann-windowed FFT
function spectrum(mono, start, size) {
  const bits = Math.log2(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    let to = 0;
    for (let bit = 0; bit < bits; bit += 1) to |= ((i >> bit) & 1) << (bits - 1 - bit);
    re[to] = (mono[start + i] || 0) * (.5 - .5 * Math.cos(2 * Math.PI * i / (size - 1)));
  }
  for (let span = 1; span < size; span *= 2) {
    for (let k = 0; k < span; k += 1) {
      const cos = Math.cos(Math.PI * k / span);
      const sin = -Math.sin(Math.PI * k / span);
      for (let i = k; i < size; i += span * 2) {
        const j = i + span;
        const x = re[j] * cos - im[j] * sin;
        const y = re[j] * sin + im[j] * cos;
        re[j] = re[i] - x; im[j] = im[i] - y;
        re[i] += x; im[i] += y;
      }
    }
  }
  return { re, im };
}

// How many cents the track sits above or below standard A440 tuning.
// Returns null when there isn't enough clear pitch to tell.
export function detectTuning(mono, sampleRate) {
  const size = sampleRate > 50000 ? 32768 : 16384;
  const windows = Math.min(24, Math.floor(mono.length / size));
  const from = Math.ceil(180 * size / sampleRate);
  const to = Math.floor(1800 * size / sampleRate);
  let x = 0, y = 0, total = 0;
  for (let w = 0; w < windows; w += 1) {
    const { re, im } = spectrum(mono, Math.floor((mono.length - size) * (w + .5) / windows), size);
    const level = (i) => Math.log(re[i] ** 2 + im[i] ** 2 + 1e-12);
    const peaks = [];
    for (let i = from; i < to; i += 1) {
      const middle = level(i);
      const left = level(i - 1);
      const right = level(i + 1);
      if (middle > left && middle >= right) peaks.push({ power: middle, bin: i + .5 * (left - right) / (left - 2 * middle + right) });
    }
    // Only the strongest peaks are notes. The rest is mostly drums and noise.
    peaks.sort((a, b) => b.power - a.power).slice(0, 8).forEach(({ power, bin }) => {
      const angle = 2 * Math.PI * 12 * Math.log2(bin * sampleRate / size / 440);
      const weight = Math.exp(power / 4);
      x += Math.cos(angle) * weight; y += Math.sin(angle) * weight; total += weight;
    });
  }
  if (!total || Math.hypot(x, y) / total < .45) return null;
  return Math.atan2(y, x) / (2 * Math.PI) * 100;
}

// Changing speed changes pitch, and a round number like 0.90x lands between two notes.
// If a speed within 0.03 lands closer to a real note, use that instead.
export function tuneSpeed(speed, tuning) {
  if (tuning === null) return speed;
  const centsOff = (value) => {
    const cents = tuning + 1200 * Math.log2(value);
    return Math.abs(cents - Math.round(cents / 100) * 100);
  };
  if (centsOff(speed) <= 10) return speed;
  let best = speed;
  for (let step = -3; step <= 3; step += 1) {
    const value = Math.round((speed + step / 100) * 100) / 100;
    const cost = (candidate) => centsOff(candidate) + Math.abs(candidate - speed) * 100;
    if (cost(value) < cost(best)) best = value;
  }
  return best;
}

// Average energy around each EQ band, in dB
export function bandLevels(mono, sampleRate, frequencies) {
  const size = sampleRate > 50000 ? 8192 : 4096;
  const windows = Math.max(1, Math.min(120, Math.floor(mono.length / size)));
  const power = new Float64Array(size / 2);
  for (let w = 0; w < windows; w += 1) {
    const { re, im } = spectrum(mono, Math.max(0, Math.floor((mono.length - size) * (w + .5) / windows)), size);
    for (let i = 0; i < power.length; i += 1) power[i] += re[i] ** 2 + im[i] ** 2;
  }
  return frequencies.map((center, index) => {
    const low = index ? Math.sqrt(center * frequencies[index - 1]) : center / 1.6;
    const high = index < frequencies.length - 1 ? Math.sqrt(center * frequencies[index + 1]) : center * 1.1;
    if (high >= sampleRate / 2) return null;
    const from = Math.max(1, Math.round(low * size / sampleRate));
    const to = Math.max(from + 1, Math.round(high * size / sampleRate));
    let total = 0;
    for (let i = from; i < to; i += 1) total += power[i];
    return 10 * Math.log10(total / (to - from) + 1e-12);
  });
}

// Typical tonal balance of a finished, bass-heavy electronic master, in dB per band
const MIX_TARGET = [2, -5, -10, -15, -19, -27, -34, -41, -43, -46];

// Moves the track part of the way to the target. Bands with nothing in them stay put,
// since boosting them would only add noise.
export function autoMixCurve(mono, sampleRate, bands) {
  const levels = bandLevels(mono, sampleRate, bands.map((band) => band.frequency));
  const gaps = levels.map((level, i) => (level === null ? null : MIX_TARGET[i] - level));
  const finite = gaps.filter((gap) => gap !== null).sort((x, y) => x - y);
  if (!finite.length) return bands.map(() => 0);
  const middle = finite[Math.floor(finite.length / 2)];
  const wanted = gaps.map((gap) => (gap === null || gap - middle > 20 ? 0 : Math.max(-5, Math.min(4, (gap - middle) * .5))));
  // Neighbouring bands overlap, so solve for knob values whose combined curve fits.
  const gains = bands.map(() => 0);
  for (let pass = 0; pass < 60; pass += 1) {
    const actual = bands.map((band) => (band.frequency < sampleRate * .48
      ? bands.reduce((sum, other, j) => sum + (other.frequency < sampleRate * .48 ? bandResponse(other, gains[j], band.frequency, sampleRate) : 0), 0) : 0));
    gains.forEach((gain, i) => {
      gains[i] = wanted[i] === 0 ? 0 : Math.max(-4, Math.min(4, gain + (wanted[i] - actual[i]) * .3));
    });
  }
  return gains.map((gain) => Math.round(gain * 2) / 2);
}

export function calculateVolumeMatch(sourceLoudness, referenceLoudness) {
  if (!sourceLoudness || !referenceLoudness || !Number.isFinite(sourceLoudness.lufs) || !Number.isFinite(referenceLoudness.lufs)) {
    return { gainDb: 0, sourceLufs: -70, referenceLufs: -70, gainLinear: 1 };
  }
  const delta = referenceLoudness.lufs - sourceLoudness.lufs;
  const clampedDb = Math.max(-16, Math.min(12, Math.round(delta * 10) / 10));
  const gainLinear = 10 ** (clampedDb / 20);
  return {
    gainDb: clampedDb,
    sourceLufs: sourceLoudness.lufs,
    referenceLufs: referenceLoudness.lufs,
    gainLinear,
  };
}
