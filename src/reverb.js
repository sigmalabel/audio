// One reverb for both the preview and the export, built from the same generated room.
export const REVERB_TAIL = 2.8;

export function reverbMix(percent) {
  const amount = percent / 100;
  return { dry: 1 - amount * .5, wet: amount };
}

// Decaying noise with the sub bass removed, so kicks stay clean, and highs that fade
// first, like a real room. The seed is fixed so every render sounds the same.
export function reverbImpulse(sampleRate, channelCount) {
  const length = Math.round(REVERB_TAIL * sampleRate);
  const delay = Math.round(.018 * sampleRate);
  const lowCut = 1 - Math.exp(-2 * Math.PI * 220 / sampleRate);
  return Array.from({ length: channelCount }, (_, channel) => {
    const data = new Float32Array(length);
    let seed = 7919 + channel * 104729;
    let low = 0;
    let dull = 0;
    let energy = 0;
    for (let i = delay; i < length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const time = (i - delay) / sampleRate;
      const cutoff = 900 + 7000 * Math.exp(-time * 2.2);
      dull += (seed / 2 ** 31 - dull) * (1 - Math.exp(-2 * Math.PI * cutoff / sampleRate));
      low += (dull - low) * lowCut;
      const value = (dull - low) * Math.min(1, time / .008) * 10 ** (-3 * time / REVERB_TAIL);
      data[i] = value;
      energy += value * value;
    }
    const scale = 1 / Math.sqrt(energy);
    for (let i = 0; i < length; i += 1) data[i] *= scale;
    return data;
  });
}

// Web Audio version. The room is only built once reverb is actually used.
export function createReverb(context, channelCount) {
  const input = context.createGain();
  const output = context.createGain();
  const dry = context.createGain();
  const wet = context.createGain();
  wet.gain.value = 0;
  input.connect(dry).connect(output);
  let room = null;
  return {
    input, output,
    set(percent, now = false) {
      const mix = reverbMix(percent);
      if (percent > 0 && !room) {
        const channels = reverbImpulse(context.sampleRate, channelCount);
        const buffer = context.createBuffer(channelCount, channels[0].length, context.sampleRate);
        channels.forEach((data, i) => buffer.copyToChannel(data, i));
        room = context.createConvolver();
        room.normalize = false;
        room.buffer = buffer;
        input.connect(room).connect(wet).connect(output);
      }
      if (now) { dry.gain.value = mix.dry; wet.gain.value = mix.wet; return; }
      dry.gain.setTargetAtTime(mix.dry, context.currentTime, .02);
      wet.gain.setTargetAtTime(mix.wet, context.currentTime, .02);
    },
    disconnect() { output.disconnect(); },
  };
}

// The same room as a 32-bit float WAV, for FFmpeg.
export function reverbWav(sampleRate, channelCount) {
  const channels = reverbImpulse(sampleRate, channelCount);
  const frames = channels[0].length;
  const bytes = frames * channelCount * 4;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + bytes, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 3, true); view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channelCount * 4, true);
  view.setUint16(32, channelCount * 4, true); view.setUint16(34, 32, true);
  text(36, "data"); view.setUint32(40, bytes, true);
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < channelCount; c += 1) view.setFloat32(44 + (i * channelCount + c) * 4, channels[c][i], true);
  }
  return new Uint8Array(view.buffer);
}
