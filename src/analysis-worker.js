import { detectTuning, measureLoudness } from "./audio-analysis.js";

self.onmessage = ({ data: { id, task, channels, sampleRate } }) => {
  self.postMessage({ id, result: task === "tuning" ? detectTuning(channels[0], sampleRate) : measureLoudness(channels, sampleRate) });
};
