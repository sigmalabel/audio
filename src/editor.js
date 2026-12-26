import "./styles.css";
import "./cursor.js";
import { PitchShifter } from "soundtouchjs";
import { createReverb, reverbMix, reverbWav, REVERB_TAIL } from "./reverb.js";
import limiterUrl from "./limiter-worklet.js?url&no-inline";
import {
  NOTE_NAMES,
  detectBitDepth,
  makeMono,
  detectBpm,
  detectKey,
  analyzeEqSpectrum,
  createEqMatchCurve,
  detectSampleRate,
  tuneSpeed,
  kWeighting,
  autoMixCurve,
  spotifyGain,
  calculateVolumeMatch
} from "./audio-analysis.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const elements = {
  uploadZone: $("#uploadZone"), fileInput: $("#fileInput"), sheet: $("#converter"),
  filePanel: $("#filePanel"), editorWorkspace: $("#editorWorkspace"), processingPanel: $("#processingPanel"), fileName: $("#fileName"), fileMeta: $("#fileMeta"),
  outputName: $("#outputName"), format: $("#formatSelect"), rate: $("#rateSelect"), depth: $("#depthSelect"),
  bitrate: $("#bitrateSelect"), channels: $("#channelSelect"), depthField: $("#depthField"),
  bitrateField: $("#bitrateField"), extension: $("#extensionLabel"), convert: $("#convertButton"),
  remove: $("#removeButton"), play: $("#playButton"), waveform: $("#waveform"),
  timeCurrent: $("#timeCurrent"), timeTotal: $("#timeTotal"), progressWrap: $("#progressWrap"),
  progressText: $("#progressText"), progressPercent: $("#progressPercent"), progressBar: $("#progressBar"),
  message: $("#toolMessage"), engineStatus: $("#engineStatus"), bpm: $("#analysisBpm"),
  bpmConfidence: $("#bpmConfidence"), key: $("#analysisKey"), scale: $("#analysisScale"),
  analysisRate: $("#analysisRate"), analysisDepth: $("#analysisDepth"), speed: $("#speedRange"),
  speedValue: $("#speedValue"), targetKey: $("#targetKeySelect"),
  pitch: $("#pitchRange"), pitchValue: $("#pitchValue"), volume: $("#volumeRange"), volumeValue: $("#volumeValue"), outputKey: $("#outputKey"),
  outputKeyDetail: $("#outputKeyDetail"), resetMotion: $("#resetMotion"), eqKnobs: $("#eqKnobs"),
  referenceInput: $("#referenceInput"), referenceDrop: $("#referenceDrop"), referencePrompt: $("#referencePrompt"),
  referenceStatus: $("#referenceStatus"), referenceControls: $("#referenceControls"), referenceName: $("#referenceName"),
  referenceRemove: $("#referenceRemove"), matchStrength: $("#matchStrength"), matchStrengthValue: $("#matchStrengthValue"),
  matchVolumeToggle: $("#matchVolumeToggle"), matchVolumeBadge: $("#matchVolumeBadge"), matchVolumeDetail: $("#matchVolumeDetail"),
  waveToolBtns: $$(".wave-tool-btn"), toolContextPanes: $$(".tool-context-pane"),
  trimRangeLabel: $("#trimRangeLabel"), trimDurationLabel: $("#trimDurationLabel"),
  resetTrimBtn: $("#resetTrimBtn"), fadeInToggle: $("#fadeInToggle"),
  fadeInValueLabel: $("#fadeInValueLabel"), fadeOutToggle: $("#fadeOutToggle"),
  fadeOutValueLabel: $("#fadeOutValueLabel"), timelineStatus: $("#timelineStatus"),
  spotify: $("#spotifyToggle"), loudnessNote: $("#loudnessNote"),
  before: $("#beforeButton"), after: $("#afterButton"), beforeLevel: $("#beforeLevel"), afterLevel: $("#afterLevel"),
  meterBar: $("#meterBar"), meterValue: $("#meterValue"), reverb: $("#reverbKnob"),
  shortcuts: $("#shortcuts"), shortcutsButton: $("#shortcutsButton"),
  autoMix: $("#autoMixButton"), autoMixNote: $("#autoMixNote"), autoMixUndo: $("#autoMixUndo"),
};

const EQ_BANDS = [
  [60, "60", "lowshelf"], [170, "170", "peaking"], [310, "310", "peaking"],
  [600, "600", "peaking"], [1000, "1k", "peaking"], [3000, "3k", "peaking"],
  [6000, "6k", "peaking"], [12000, "12k", "peaking"], [14000, "14k", "peaking"],
  [16000, "16k", "highshelf"],
].map(([frequency, label, type]) => ({ frequency, label, type }));
const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 3, 1, 0, -1, -1, 0, 1, 1],
  club: [5, 4, 1, -2, -1, 2, 4, 3, 2, 1],
  vocals: [-3, -2, -1, 0, 1, 4, 5, 3, 1, 0],
  warm: [3, 3, 2, 2, 1, 0, -1, -2, -2, -3],
  bright: [-2, -1, 0, 0, 1, 2, 4, 5, 5, 4],
};
const MIME = { wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac", aiff: "audio/aiff" };
const LIMIT = 0.98;
const LOSSLESS = new Set(["wav", "flac", "aiff"]);
const LOSSY = new Set(["mp3", "ogg", "m4a", "aac"]);

let sourceFile = null;
let decodedBuffer = null;
let audioContext = null;
let shifter = null;
let nativeSource = null;
let nativePlayStartTime = 0;
let nativePlayStartOffset = 0;
let nativePlaySpeed = 1;
let playbackAnimFrame = null;
let matchGainNode = null;
let masterLimiterNode = null;
let spotifyNode = null;
let loudness = null;
let loudnessTimer = 0;
let loudnessCache = new Map();
let fileVersion = "";
let eqPreset = "flat";
let lastEqPreset = null;
let reverbNode = null;
let reverbPercent = 0;
let comparing = false;
let meterNodes = null;
let meterFrame = 0;
let meterTextAt = 0;
let autoMixUndo = null;
let eqNodes = [];
let eqGains = Array(10).fill(0);
let isPlaying = false;
let previewPercent = 0;
let waveformPeaks = [];
let waveformBars = null;
let waveformSize = { width: 0, height: 0 };
let detected = { bpm: null, keyIndex: null, scale: null };
let resultBlob = null;
let resultUrl = null;
let ffmpeg = null;
let engineLoaded = false;
let sourceEqSpectrum = null;
let referenceEqSpectrum = null;
let referenceFile = null;
let sourceLoudness = null;
let referenceLoudness = null;
let matchVolumeEnabled = false;
let matchedVolumeGainDb = 0;
let matchedVolumeGainLinear = 1;
let detectedBitDepthValue = "24";
let sourceRate = null;
let activeWaveTool = "cursor";
let trimStartPct = 0;
let trimEndPct = 100;
let pointerDragMode = null;
let trimDragAnchorPct = 0;
let fadeInEnabled = false;
let fadeInDurationSec = 2.0;
let fadeOutEnabled = false;
let fadeOutDurationSec = 2.0;
let fadeGainNode = null;

function cleanName(name) {
  let base = (name || "").trim().replace(/\.(wav|mp3|ogg|oga|flac|m4a|mp4|aac|aiff?|opus|webm|wma)$/i, "");
  base = base.replace(/[\x00-\x1f<>:"/\\|?*]/g, "-").trim();
  base = base.replace(/^[. ]+|[. ]+$/g, "");
  return base || "converted-audio";
}
function bytesLabel(bytes) { return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`; }
function timeLabel(seconds) { const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0; return `${Math.floor(safe / 60)}:${Math.floor(safe % 60).toString().padStart(2, "0")}`; }
function signed(value, decimals = 1) { return `${value > 0 ? "+" : ""}${Number(value).toFixed(decimals)}`; }
function showMessage(text, success = false) { elements.message.textContent = text; elements.message.classList.remove("is-hidden", "is-success"); if (success) elements.message.classList.add("is-success"); }
function clearMessage() { elements.message.classList.add("is-hidden"); elements.message.classList.remove("is-success"); }
function setProgress(value, text) { const safe = clamp(Math.round(value), 0, 100); elements.progressWrap.classList.remove("is-hidden"); elements.progressText.textContent = text; elements.progressPercent.textContent = `${safe}%`; elements.progressBar.style.transform = `scaleX(${safe / 100})`; }
function setRangeFill(input) { const percent = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100; input.style.setProperty("--value", `${percent}%`); }
function resetResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultBlob = null; resultUrl = null;
  elements.convert.querySelector(".convert-label").textContent = "Export track";
  elements.progressWrap.classList.add("is-hidden");
  clearMessage();
  setComparing(false);
  scheduleLoudness();
}

function updateFormat() {
  const format = elements.format.value;
  elements.extension.textContent = `.${format}`;
  elements.depthField.classList.toggle("is-hidden", !LOSSLESS.has(format));
  elements.bitrateField.classList.toggle("is-hidden", !LOSSY.has(format));
  resetResult();
}

async function analyzeTrack(file, buffer, header) {
  $$(".analysis-card").forEach((card) => card.classList.add("is-loading"));
  elements.bpm.textContent = elements.key.textContent = "…"; elements.scale.textContent = elements.bpmConfidence.textContent = "";
  elements.analysisRate.textContent = `${(buffer.sampleRate / 1000).toFixed(buffer.sampleRate % 1000 ? 1 : 0)} kHz`;
  const depthStr = detectBitDepth(file, header);
  elements.analysisDepth.textContent = depthStr.replace("—", "");
  if (depthStr.includes("32")) detectedBitDepthValue = "32";
  else if (depthStr.includes("24")) detectedBitDepthValue = "24";
  else if (depthStr.includes("16")) detectedBitDepthValue = "16";
  else detectedBitDepthValue = "24";
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
  const mono = makeMono(buffer);
  const tempo = detectBpm(mono, buffer.sampleRate);
  const key = detectKey(mono, buffer.sampleRate);
  detected = { bpm: tempo.bpm, keyIndex: key.keyIndex, scale: key.scale, tuning: null };
  elements.bpm.textContent = tempo.bpm ? `${tempo.bpm} BPM` : "BPM unknown";
  elements.bpmConfidence.textContent = tempo.confidence > .62 ? "" : "(rough guess)";
  elements.key.textContent = NOTE_NAMES[key.keyIndex];
  elements.scale.textContent = key.scale.toLowerCase();
  $$(".analysis-card").forEach((card) => card.classList.remove("is-loading"));
  updateOutputKey();
  const tuning = await analyze("tuning", [mono], buffer.sampleRate);
  if (buffer !== decodedBuffer) return;
  detected.tuning = tuning;
  updateSpeedPresets(tuning);
  updateOutputKey();
}

function calculatePeaks(buffer) {
  const samples = buffer.getChannelData(0);
  const bars = 145;
  const block = Math.max(1, Math.floor(samples.length / bars));
  waveformPeaks = Array.from({ length: bars }, (_, index) => {
    let peak = 0;
    const start = index * block;
    const stride = Math.max(1, Math.floor(block / 1000));
    for (let i = 0; i < block; i += stride) peak = Math.max(peak, Math.abs(samples[start + i] || 0));
    return Math.max(.045, peak);
  });
  waveformBars = null;
}

// Bar shapes only change with the file or the canvas size, so build them once
// and reuse them for every playback frame.
function layoutWaveform(width, height) {
  const step = width / waveformPeaks.length;
  const barWidth = Math.max(1, step - (step > 5 ? 3 : 1));
  waveformBars = new Path2D();
  waveformPeaks.forEach((peak, index) => {
    const barHeight = Math.max(5, Math.min(1, peak) * (height - 24));
    waveformBars.roundRect(index * step, (height - barHeight) / 2, barWidth, barHeight, Math.min(3, barWidth / 2));
  });
}

function drawWaveform(percent = previewPercent) {
  if (!waveformPeaks.length) return;
  const canvas = elements.waveform;
  const ctx = canvas.getContext("2d");
  const { width, height } = waveformSize;
  if (!width || !height) return;
  if (!waveformBars) layoutWaveform(width, height);
  ctx.clearRect(0, 0, width, height);

  const playedX = width * clamp(percent, 0, 100) / 100;

  const isTrimmed = trimStartPct > 0.5 || trimEndPct < 99.5;
  const trimStartX = (trimStartPct / 100) * width;
  const trimEndX = (trimEndPct / 100) * width;

  // 1. Bars: everything in gray, then the played part again in blue
  ctx.fillStyle = "#4a5162";
  ctx.fill(waveformBars);
  if (playedX > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, playedX, height);
    ctx.clip();
    ctx.fillStyle = "#2e6bff";
    ctx.fill(waveformBars);
    ctx.restore();
  }

  // 2. Cut/Trim Overlays & Handles
  if (isTrimmed || activeWaveTool === "trim") {
    ctx.fillStyle = "rgba(11, 12, 15, 0.78)";
    if (trimStartX > 0) ctx.fillRect(0, 0, trimStartX, height);
    if (trimEndX < width) ctx.fillRect(trimEndX, 0, width - trimEndX, height);

    // Left marker line
    ctx.fillStyle = "#7ea6ff";
    ctx.fillRect(trimStartX - 1, 0, 2, height);
    // Left handle tab
    ctx.beginPath();
    ctx.roundRect(trimStartX - 5, 4, 10, 22, 3);
    ctx.fillStyle = "#FFFFFF"; ctx.fill();
    ctx.fillStyle = "#000000";
    ctx.fillRect(trimStartX - 2, 9, 1, 12);
    ctx.fillRect(trimStartX + 1, 9, 1, 12);

    // Right marker line
    ctx.fillStyle = "#7ea6ff";
    ctx.fillRect(trimEndX - 1, 0, 2, height);
    // Right handle tab
    ctx.beginPath();
    ctx.roundRect(trimEndX - 5, 4, 10, 22, 3);
    ctx.fillStyle = "#FFFFFF"; ctx.fill();
    ctx.fillStyle = "#000000";
    ctx.fillRect(trimEndX - 2, 9, 1, 12);
    ctx.fillRect(trimEndX + 1, 9, 1, 12);
  }

  // 3. Fade In Automation Curve
  const totalDur = processedDuration() || 1;
  const clipDur = isTrimmed ? ((trimEndPct - trimStartPct) / 100) * totalDur : totalDur;
  if ((fadeInEnabled || activeWaveTool === "fadein") && clipDur > 0.1) {
    const fadeInPx = (fadeInDurationSec / totalDur) * width;
    const fadeEndX = Math.min(trimEndX, trimStartX + fadeInPx);
    if (fadeEndX > trimStartX + 4) {
      ctx.beginPath();
      ctx.moveTo(trimStartX, height - 6);
      ctx.quadraticCurveTo(trimStartX + (fadeEndX - trimStartX) * 0.35, 12, fadeEndX, 12);
      ctx.lineTo(fadeEndX, height);
      ctx.lineTo(trimStartX, height);
      ctx.closePath();
      const inGrad = ctx.createLinearGradient(trimStartX, 0, fadeEndX, 0);
      inGrad.addColorStop(0, "rgba(126, 166, 255, 0.02)");
      inGrad.addColorStop(1, fadeInEnabled ? "rgba(126, 166, 255, 0.22)" : "rgba(255, 255, 255, 0.08)");
      ctx.fillStyle = inGrad;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(trimStartX, height - 6);
      ctx.quadraticCurveTo(trimStartX + (fadeEndX - trimStartX) * 0.35, 12, fadeEndX, 12);
      ctx.strokeStyle = fadeInEnabled ? "#7ea6ff" : "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 2.5;
      ctx.setLineDash(fadeInEnabled ? [] : [4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(fadeEndX, 12, 6, 0, Math.PI * 2);
      ctx.fillStyle = fadeInEnabled ? "#2e6bff" : "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.font = '600 12px "Instrument Sans", sans-serif';
      ctx.fillStyle = "#ffffff";
      ctx.fillText(`${fadeInDurationSec.toFixed(1)}s in`, Math.max(trimStartX + 6, fadeEndX - 26), 34);
    }
  }

  // 4. Fade Out Automation Curve
  if ((fadeOutEnabled || activeWaveTool === "fadeout") && clipDur > 0.1) {
    const fadeOutPx = (fadeOutDurationSec / totalDur) * width;
    const fadeStartX = Math.max(trimStartX, trimEndX - fadeOutPx);
    if (trimEndX > fadeStartX + 4) {
      ctx.beginPath();
      ctx.moveTo(fadeStartX, 12);
      ctx.quadraticCurveTo(trimEndX - (trimEndX - fadeStartX) * 0.35, 12, trimEndX, height - 6);
      ctx.lineTo(trimEndX, height);
      ctx.lineTo(fadeStartX, height);
      ctx.closePath();
      const outGrad = ctx.createLinearGradient(fadeStartX, 0, trimEndX, 0);
      outGrad.addColorStop(0, fadeOutEnabled ? "rgba(126, 166, 255, 0.22)" : "rgba(255, 255, 255, 0.08)");
      outGrad.addColorStop(1, "rgba(126, 166, 255, 0.02)");
      ctx.fillStyle = outGrad;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(fadeStartX, 12);
      ctx.quadraticCurveTo(trimEndX - (trimEndX - fadeStartX) * 0.35, 12, trimEndX, height - 6);
      ctx.strokeStyle = fadeOutEnabled ? "#7ea6ff" : "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 2.5;
      ctx.setLineDash(fadeOutEnabled ? [] : [4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(fadeStartX, 12, 6, 0, Math.PI * 2);
      ctx.fillStyle = fadeOutEnabled ? "#2e6bff" : "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.font = '600 12px "Instrument Sans", sans-serif';
      ctx.fillStyle = "#ffffff";
      ctx.fillText(`${fadeOutDurationSec.toFixed(1)}s out`, Math.min(width - 55, fadeStartX + 6), 34);
    }
  }

  // 5. Playhead
  if (percent > 0 && percent < 100) {
    ctx.fillStyle = "#f3f5f8";
    ctx.fillRect(playedX - .5, 6, 1.5, height - 12);
    ctx.beginPath(); ctx.arc(playedX, 6, 3.5, 0, Math.PI * 2); ctx.fill();
  }
  canvas.setAttribute("aria-valuenow", String(Math.round(percent)));
}

const NO_EQ = Array(10).fill(0);
// What the preview plays: your edits, or the untouched track when comparing.
function heard() {
  return comparing
    ? { speed: 1, pitch: 0, gains: NO_EQ, volumeDb: 0, reverb: 0, limit: false }
    : { speed: Number(elements.speed.value), pitch: Number(elements.pitch.value), gains: eqGains, volumeDb: editVolumeDb(), reverb: reverbPercent, limit: needsLimiter() };
}
function processedDuration() { return decodedBuffer ? decodedBuffer.duration / heard().speed : 0; }
function updateTimeline(percent = previewPercent) {
  const totalDur = processedDuration();
  if (!totalDur) {
    elements.timeCurrent.textContent = "0:00";
    elements.timeTotal.textContent = "0:00";
    return;
  }
  const isTrimmed = trimStartPct > 0.5 || trimEndPct < 99.5;
  if (isTrimmed) {
    const startSec = (trimStartPct / 100) * totalDur;
    const currentSec = Math.max(0, ((clamp(percent, trimStartPct, trimEndPct) - trimStartPct) / 100) * totalDur);
    const clipDur = ((trimEndPct - trimStartPct) / 100) * totalDur;
    elements.timeCurrent.textContent = timeLabel(currentSec);
    elements.timeTotal.textContent = timeLabel(clipDur);
  } else {
    elements.timeCurrent.textContent = timeLabel(totalDur * clamp(percent, 0, 100) / 100);
    elements.timeTotal.textContent = timeLabel(totalDur);
  }
}

function updateTrimUI() {
  const totalDur = processedDuration() || 0;
  const startSec = (trimStartPct / 100) * totalDur;
  const endSec = (trimEndPct / 100) * totalDur;
  const clipDur = Math.max(0, endSec - startSec);
  if (elements.trimRangeLabel) {
    elements.trimRangeLabel.textContent = `${timeLabel(startSec)} – ${timeLabel(endSec)}`;
  }
  if (elements.trimDurationLabel) {
    elements.trimDurationLabel.textContent = timeLabel(clipDur);
  }
  updateTimeline();
}

function updateFadeUI() {
  if (elements.fadeInToggle) elements.fadeInToggle.checked = fadeInEnabled;
  if (elements.fadeOutToggle) elements.fadeOutToggle.checked = fadeOutEnabled;
  if (elements.fadeInValueLabel) {
    elements.fadeInValueLabel.textContent = `${fadeInDurationSec.toFixed(1)}s`;
    elements.fadeInValueLabel.classList.toggle("is-active", fadeInEnabled);
  }
  if (elements.fadeOutValueLabel) {
    elements.fadeOutValueLabel.textContent = `${fadeOutDurationSec.toFixed(1)}s`;
    elements.fadeOutValueLabel.classList.toggle("is-active", fadeOutEnabled);
  }
}

function setWaveTool(tool) {
  if (tool !== "cursor") setComparing(false);
  activeWaveTool = tool;
  $$(".wave-tool-btn").forEach((btn) => {
    const isActive = btn.dataset.tool === tool;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  });
  $$(".tool-context-pane").forEach((pane) => {
    pane.classList.toggle("is-hidden", pane.dataset.pane !== tool);
  });
  if (tool === "cursor") {
    elements.waveform.style.cursor = "crosshair";
    if (elements.timelineStatus) elements.timelineStatus.textContent = "Click to jump to a spot";
  } else if (tool === "trim") {
    elements.waveform.style.cursor = "col-resize";
    if (elements.timelineStatus) elements.timelineStatus.textContent = "Drag the handles to set the start and end";
  } else if (tool === "fadein") {
    elements.waveform.style.cursor = "ew-resize";
    if (elements.timelineStatus) elements.timelineStatus.textContent = "Drag the handle to set the fade length";
  } else if (tool === "fadeout") {
    elements.waveform.style.cursor = "ew-resize";
    if (elements.timelineStatus) elements.timelineStatus.textContent = "Drag the handle to set the fade length";
  }
  drawWaveform();
}

function stopPreview(reset = false) {
  if (playbackAnimFrame) { cancelAnimationFrame(playbackAnimFrame); playbackAnimFrame = null; }
  if (nativeSource) {
    try { nativeSource.onended = null; nativeSource.stop(); nativeSource.disconnect(); } catch {}
    nativeSource = null;
  }
  if (shifter && isPlaying) { try { shifter.disconnect(); } catch { /* disconnected */ } }
  if (fadeGainNode && audioContext) {
    try {
      fadeGainNode.gain.cancelScheduledValues(audioContext.currentTime);
      fadeGainNode.gain.setValueAtTime(1.0, audioContext.currentTime);
    } catch {}
  }
  isPlaying = false; elements.play.classList.remove("is-playing");
  if (reset) {
    previewPercent = trimStartPct;
    if (shifter) shifter.percentagePlayed = trimStartPct / 100;
    drawWaveform(trimStartPct);
    updateTimeline(trimStartPct);
  }
}

function handlePreviewEnd() {
  if (playbackAnimFrame) { cancelAnimationFrame(playbackAnimFrame); playbackAnimFrame = null; }
  if (nativeSource) { try { nativeSource.disconnect(); } catch {} nativeSource = null; }
  if (shifter) { try { shifter.disconnect(); } catch {} }
  if (fadeGainNode && audioContext) {
    try {
      fadeGainNode.gain.cancelScheduledValues(audioContext.currentTime);
      fadeGainNode.gain.setValueAtTime(1.0, audioContext.currentTime);
    } catch {}
  }
  isPlaying = false;
  previewPercent = trimStartPct;
  elements.play.classList.remove("is-playing");
  drawWaveform(trimStartPct);
  updateTimeline(trimStartPct);
}

function createEq(context, gains) {
  const nodes = EQ_BANDS.map((band, index) => {
    const node = context.createBiquadFilter();
    node.type = band.type; node.frequency.value = band.frequency; node.Q.value = 1.05; node.gain.value = gains[index];
    return node;
  });
  nodes.forEach((node, index) => { if (index) nodes[index - 1].connect(node); });
  return nodes;
}

const limiterReady = new WeakSet();
async function prepareLimiter(context) {
  try { await context.audioWorklet.addModule(limiterUrl); limiterReady.add(context); }
  catch (error) { console.warn("Limiter preview unavailable:", error); }
}
function createLimiter(context) {
  return limiterReady.has(context) ? new AudioWorkletNode(context, "limiter") : context.createGain();
}
function setLimiter(node, on) {
  const limit = node.parameters?.get("limit");
  if (limit) limit.value = on ? LIMIT : 100;
}

function editVolumeDb() { return Number(elements.volume.value) + (matchVolumeEnabled ? matchedVolumeGainDb : 0); }
// Exports only get a limiter when an edit could push the track into clipping.
function needsLimiter(gains = eqGains, volumeDb = editVolumeDb()) {
  return gains.some((gain) => gain > .4) || volumeDb > .1
    || reverbPercent > 0 || Math.abs(Number(elements.pitch.value)) > .01 || Math.abs(Number(elements.speed.value) - 1) > .001;
}

let analysisWorker = null;
let analysisJobs = 0;
const analysisPending = new Map();
function measureLoudness(buffer) {
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  return analyze("loudness", channels, buffer.sampleRate);
}
function analyze(task, channels, sampleRate) {
  if (!analysisWorker) {
    analysisWorker = new Worker(new URL("./analysis-worker.js", import.meta.url), { type: "module" });
    analysisWorker.onmessage = ({ data }) => { analysisPending.get(data.id)?.resolve(data.result); analysisPending.delete(data.id); };
    analysisWorker.onerror = (event) => { analysisPending.forEach(({ reject }) => reject(new Error(event.message))); analysisPending.clear(); };
  }
  return new Promise((resolve, reject) => {
    const id = analysisJobs += 1;
    analysisPending.set(id, { resolve, reject });
    analysisWorker.postMessage({ id, task, channels, sampleRate });
  });
}

// Runs the edits offline through the same chain as the preview and measures the result.
// The pitch slider is left out because it barely moves loudness.
async function measureEdit({ gains = eqGains, volumeDb = editVolumeDb(), limit = needsLimiter(gains, volumeDb) } = {}) {
  const buffer = decodedBuffer;
  const speed = Number(elements.speed.value);
  const start = trimStartPct / 100 * buffer.duration;
  // Ten minutes is plenty for an average and keeps memory in check.
  const duration = Math.min((trimEndPct - trimStartPct) / 100 * buffer.duration, 600 * speed);
  const context = new OfflineAudioContext(Math.min(2, buffer.numberOfChannels), Math.max(1, Math.ceil((duration / speed + (reverbPercent ? REVERB_TAIL : 0)) * buffer.sampleRate)), buffer.sampleRate);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = speed;
  const eq = createEq(context, gains);
  const volume = context.createGain();
  volume.gain.value = 10 ** (volumeDb / 20);
  const fade = context.createGain();
  scheduleFades(fade.gain, 0, 0, duration);
  if (limit) await prepareLimiter(context);
  const limiter = createLimiter(context);
  setLimiter(limiter, limit);
  source.connect(eq[0]);
  const reverb = createReverb(context, Math.min(2, buffer.numberOfChannels));
  reverb.set(reverbPercent, true);
  eq.at(-1).connect(volume).connect(fade).connect(reverb.input);
  reverb.output.connect(limiter).connect(context.destination);
  source.start(0, start, duration);
  return measureLoudness(await context.startRendering());
}

function loudnessKey() {
  return [eqGains, reverbPercent, editVolumeDb(), needsLimiter(), elements.speed.value, trimStartPct, trimEndPct,
    fadeInEnabled && fadeInDurationSec, fadeOutEnabled && fadeOutDurationSec].join("|");
}
function scheduleLoudness() {
  clearTimeout(loudnessTimer);
  if (!decodedBuffer) return;
  const known = loudnessCache.get(loudnessKey());
  if (known) { loudness = known; updateLoudnessUI(); return; }
  loudnessTimer = setTimeout(async () => {
    const key = loudnessKey();
    const cache = loudnessCache;
    try {
      const result = await measureEdit();
      if (cache !== loudnessCache) return;
      if (cache.size > 40) cache.clear();
      cache.set(key, result);
      if (key === loudnessKey()) { loudness = result; updateLoudnessUI(); }
    } catch (error) { console.warn("Loudness check failed:", error); }
  }, 300);
}
function clearLoudness() {
  clearTimeout(loudnessTimer);
  loudness = null;
  loudnessCache = new Map();
  updateLoudnessUI();
}
function updateLoudnessUI() {
  const on = elements.spotify.checked;
  const level = (result) => (!result ? "…" : result.lufs <= -70 ? "Silent" : `${result.lufs.toFixed(1)} LUFS`);
  elements.beforeLevel.textContent = level(decodedBuffer && sourceLoudness);
  elements.afterLevel.textContent = level(loudness);
  const current = comparing ? sourceLoudness : loudness;
  const gain = current ? spotifyGain(current) : 0;
  if (spotifyNode && audioContext) spotifyNode.gain.setTargetAtTime(on ? 10 ** (gain / 20) : 1, audioContext.currentTime, .02);
  if (!current) elements.loudnessNote.textContent = decodedBuffer ? "Checking loudness…" : "";
  else if (!on) elements.loudnessNote.textContent = `Peak ${signed(current.peakDb)} dB`;
  else if (Math.abs(gain) < .05) elements.loudnessNote.textContent = "Spotify won't change this one";
  else elements.loudnessNote.textContent = `Spotify turns it ${gain < 0 ? "down" : "up"} ${Math.abs(gain).toFixed(1)} dB`;
}

function setComparing(on) {
  if (comparing === on || (on && !decodedBuffer)) return;
  comparing = on;
  elements.before.setAttribute("aria-pressed", String(on));
  elements.after.setAttribute("aria-pressed", String(!on));
  applyPreviewProcessing();
  if (isPlaying && (fadeInEnabled || fadeOutEnabled)) seekPreview(previewPercent);
  updateLoudnessUI();
  drawWaveform();
}

// Live meter: loudness of roughly the last 400 ms of what's coming out of the speakers
function connectMeter() {
  const { shelf, pass } = kWeighting(audioContext.sampleRate);
  spotifyNode.channelCount = 2;
  spotifyNode.channelCountMode = "explicit";
  const splitter = audioContext.createChannelSplitter(2);
  spotifyNode.connect(audioContext.createIIRFilter(shelf.b, shelf.a)).connect(audioContext.createIIRFilter(pass.b, pass.a)).connect(splitter);
  const size = audioContext.sampleRate > 50000 ? 32768 : 16384;
  meterNodes = [0, 1].map((channel) => {
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = size;
    splitter.connect(analyser, channel);
    return { analyser, samples: new Float32Array(size) };
  });
}
function runMeter() { if (!meterFrame) meterFrame = requestAnimationFrame(drawMeter); }
function drawMeter(now) {
  meterFrame = 0;
  let power = 0;
  meterNodes?.forEach(({ analyser, samples }) => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
    power += sum / samples.length;
  });
  const lufs = -0.691 + 10 * Math.log10(power + 1e-9);
  const silent = lufs < -60;
  elements.meterBar.style.transform = `scaleX(${clamp((lufs + 36) / 36, 0, 1)})`;
  if (now - meterTextAt > 120 || (silent && !isPlaying)) {
    meterTextAt = now;
    elements.meterValue.textContent = silent ? "—" : lufs.toFixed(1);
  }
  if (isPlaying || !silent) runMeter();
}

function setReverb(value) {
  reverbPercent = Math.round(clamp(value, 0, 100));
  elements.reverb.setAttribute("aria-valuenow", String(reverbPercent));
  elements.reverb.querySelector("output").textContent = `${reverbPercent}%`;
  elements.reverb.style.setProperty("--amount", String(reverbPercent / 100));
  applyPreviewProcessing();
  resetResult();
}

function buildPreviewGraph() {
  if (!decodedBuffer || !audioContext) return;
  stopPreview(false);
  if (shifter) { try { shifter.disconnect(); } catch {} shifter.off(); shifter = null; }
  eqNodes.forEach((node) => { try { node.disconnect(); } catch {} });
  if (matchGainNode) { try { matchGainNode.disconnect(); } catch {} matchGainNode = null; }
  if (fadeGainNode) { try { fadeGainNode.disconnect(); } catch {} fadeGainNode = null; }
  if (masterLimiterNode) { try { masterLimiterNode.disconnect(); } catch {} masterLimiterNode = null; }

  eqNodes = createEq(audioContext, eqGains);

  matchGainNode = audioContext.createGain();
  matchGainNode.gain.setValueAtTime(matchVolumeEnabled ? matchedVolumeGainLinear : 1.0, audioContext.currentTime);

  fadeGainNode = audioContext.createGain();
  fadeGainNode.gain.setValueAtTime(1.0, audioContext.currentTime);

  masterLimiterNode = createLimiter(audioContext);
  spotifyNode?.disconnect();
  spotifyNode = audioContext.createGain();

  eqNodes[eqNodes.length - 1].connect(matchGainNode);
  reverbNode?.disconnect();
  reverbNode = createReverb(audioContext, Math.min(2, decodedBuffer.numberOfChannels));
  matchGainNode.connect(fadeGainNode);
  // Reverb sits after the fades so its tail can ring out.
  fadeGainNode.connect(reverbNode.input);
  reverbNode.output.connect(masterLimiterNode);
  masterLimiterNode.connect(spotifyNode);
  spotifyNode.connect(audioContext.destination);
  connectMeter();
  updateLoudnessUI();

  shifter = new PitchShifter(audioContext, decodedBuffer, 4096, handlePreviewEnd);
  shifter.on("play", (detail) => {
    if (Math.abs(Number(elements.pitch.value)) >= 0.01) {
      previewPercent = clamp(detail.percentagePlayed, 0, 100);
      drawWaveform(previewPercent);
      updateTimeline(previewPercent);
      if (previewPercent >= trimEndPct - 0.1) {
        handlePreviewEnd();
      }
    }
  });
  shifter.percentagePlayed = previewPercent / 100;
  applyPreviewProcessing();
}

function scheduleFades(param, startTime, offsetFromTrimStartSec, trimmedDurationSec, on = true) {
  const t = startTime;
  param.cancelScheduledValues(t);
  param.setValueAtTime(1.0, t);
  if (!on) return;

  const speed = Number(elements.speed.value);
  const totalProcessedDur = trimmedDurationSec / speed;
  const currentOffset = offsetFromTrimStartSec / speed;

  // Fade In
  if (fadeInEnabled && fadeInDurationSec > 0.05) {
    const safeFadeIn = Math.min(fadeInDurationSec, totalProcessedDur * 0.49);
    if (currentOffset < safeFadeIn) {
      const initialGain = Math.max(0.0001, currentOffset / safeFadeIn);
      param.setValueAtTime(initialGain, t);
      param.linearRampToValueAtTime(1.0, t + (safeFadeIn - currentOffset));
    }
  }

  // Fade Out
  if (fadeOutEnabled && fadeOutDurationSec > 0.05) {
    const safeFadeOut = Math.min(fadeOutDurationSec, totalProcessedDur * 0.49);
    const fadeOutStartReal = totalProcessedDur - safeFadeOut;
    if (currentOffset < fadeOutStartReal) {
      const startAt = t + (fadeOutStartReal - currentOffset);
      param.setValueAtTime(1.0, startAt);
      param.linearRampToValueAtTime(0.0001, t + (totalProcessedDur - currentOffset));
    } else if (currentOffset < totalProcessedDur) {
      const remainingGain = Math.max(0.0001, (totalProcessedDur - currentOffset) / safeFadeOut);
      param.setValueAtTime(remainingGain, t);
      param.linearRampToValueAtTime(0.0001, t + (totalProcessedDur - currentOffset));
    }
  }
}

function startPlaybackTracking() {
  if (playbackAnimFrame) cancelAnimationFrame(playbackAnimFrame);
  function track() {
    if (!isPlaying || !decodedBuffer) return;
    if (nativeSource) {
      const { speed } = heard();
      const elapsed = (audioContext.currentTime - nativePlayStartTime) * speed;
      const currentSec = nativePlayStartOffset + elapsed;
      previewPercent = clamp((currentSec / decodedBuffer.duration) * 100, 0, 100);
      drawWaveform(previewPercent);
      updateTimeline(previewPercent);
      if (previewPercent >= trimEndPct - 0.1) {
        handlePreviewEnd();
        return;
      }
    }
    playbackAnimFrame = requestAnimationFrame(track);
  }
  playbackAnimFrame = requestAnimationFrame(track);
}

function startNativePreview() {
  if (!decodedBuffer || !audioContext) return;
  const totalDur = decodedBuffer.duration;
  const trimStartSec = (trimStartPct / 100) * totalDur;
  const trimEndSec = (trimEndPct / 100) * totalDur;
  const trimmedDuration = Math.max(0.05, trimEndSec - trimStartSec);

  if (previewPercent < trimStartPct || previewPercent >= trimEndPct - 0.2) {
    previewPercent = trimStartPct;
  }
  if (nativeSource) {
    try { nativeSource.onended = null; nativeSource.stop(); nativeSource.disconnect(); } catch {}
    nativeSource = null;
  }
  nativeSource = audioContext.createBufferSource();
  nativeSource.buffer = decodedBuffer;
  const { speed } = heard();
  nativeSource.playbackRate.value = speed;
  nativeSource.connect(eqNodes[0]);

  const startOffset = clamp((previewPercent / 100) * totalDur, trimStartSec, trimEndSec);
  const remainingSourceDuration = Math.max(0.05, trimEndSec - startOffset);
  nativePlayStartTime = audioContext.currentTime;
  nativePlayStartOffset = startOffset;
  nativeSource.onended = () => {
    if (isPlaying && (!nativeSource || audioContext.currentTime - nativePlayStartTime >= remainingSourceDuration / speed - 0.05)) {
      handlePreviewEnd();
    }
  };
  nativeSource.start(0, startOffset, remainingSourceDuration);
  scheduleFades(fadeGainNode.gain, nativePlayStartTime, startOffset - trimStartSec, trimmedDuration, !comparing);
  nativePlaySpeed = speed;
  isPlaying = true;
  elements.play.classList.add("is-playing");
  startPlaybackTracking();
  runMeter();
}

function startShifterPreview() {
  if (!shifter || !audioContext) return;
  if (previewPercent < trimStartPct || previewPercent >= trimEndPct - 0.2) {
    previewPercent = trimStartPct;
    shifter.percentagePlayed = trimStartPct / 100;
  }
  const secondsPerPct = decodedBuffer.duration / 100;
  scheduleFades(fadeGainNode.gain, audioContext.currentTime, (previewPercent - trimStartPct) * secondsPerPct, (trimEndPct - trimStartPct) * secondsPerPct, !comparing);
  shifter.connect(eqNodes[0]);
  isPlaying = true;
  elements.play.classList.add("is-playing");
  runMeter();
}

function applyPreviewProcessing() {
  const { speed, pitch, gains, volumeDb, reverb, limit } = heard();

  if (nativeSource && audioContext) {
    // Keep the playhead where it is when the speed changes mid-play.
    nativePlayStartOffset += (audioContext.currentTime - nativePlayStartTime) * nativePlaySpeed;
    nativePlayStartTime = audioContext.currentTime;
    nativePlaySpeed = speed;
    nativeSource.playbackRate.setValueAtTime(speed, audioContext.currentTime);
  }
  if (shifter) {
    shifter.tempo = 1;
    shifter.rate = speed;
    shifter.pitchSemitones = pitch;
  }
  eqNodes.forEach((node, index) => {
    if (node) node.gain.setValueAtTime(gains[index], audioContext?.currentTime || 0);
  });
  if (matchGainNode && audioContext) {
    matchGainNode.gain.setTargetAtTime(10 ** (volumeDb / 20), audioContext.currentTime, 0.02);
    setLimiter(masterLimiterNode, limit);
    reverbNode?.set(reverb);
  }
  updateTimeline();
  // Pitch shifting uses a different player, so swap over if it was just turned on or off.
  if (isPlaying && Boolean(nativeSource) !== Math.abs(pitch) < 0.01) seekPreview(previewPercent);
}

async function togglePreview() {
  if (!decodedBuffer || !audioContext) return;
  await audioContext.resume();
  if (isPlaying) { stopPreview(false); return; }
  const { pitch } = heard();
  if (Math.abs(pitch) < 0.01) {
    startNativePreview();
  } else {
    startShifterPreview();
  }
}

function seekPreview(percent) {
  if (!decodedBuffer) return;
  const resume = isPlaying;
  if (resume) stopPreview(false);
  const minPct = (trimStartPct > 0.5 || trimEndPct < 99.5) ? trimStartPct : 0;
  const maxPct = (trimStartPct > 0.5 || trimEndPct < 99.5) ? trimEndPct : 100;
  previewPercent = clamp(percent, minPct, maxPct);
  if (shifter) shifter.percentagePlayed = previewPercent / 100;
  drawWaveform(previewPercent);
  updateTimeline(previewPercent);
  if (resume) {
    const { pitch } = heard();
    if (Math.abs(pitch) < 0.01) {
      startNativePreview();
    } else {
      startShifterPreview();
    }
  }
}

function totalShift() { return Number(elements.pitch.value) + 12 * Math.log2(Number(elements.speed.value)); }
function updateOutputKey() {
  if (detected.keyIndex === null) { elements.outputKey.textContent = "—"; elements.outputKeyDetail.textContent = ""; return; }
  const shift = totalShift();
  const nearest = Math.round(shift);
  const keyIndex = (detected.keyIndex + nearest + 120) % 12;
  const cents = Math.round((shift - nearest) * 100);
  elements.outputKey.textContent = `${NOTE_NAMES[keyIndex]} ${detected.scale.toLowerCase()}`;
  const bpm = detected.bpm ? `${Math.round(detected.bpm * Number(elements.speed.value))} BPM, ` : "";
  const total = cents + (detected.tuning || 0);
  const off = Math.round(total - Math.round(total / 100) * 100);
  elements.outputKeyDetail.textContent = bpm + (Math.abs(off) <= 10 ? "in tune" : `${signed(off, 0)} cents off`);
}
function updateMotionUI() {
  const speed = Number(elements.speed.value);
  const pitch = Number(elements.pitch.value);
  elements.speedValue.textContent = `${speed.toFixed(2)}×`;
  elements.pitchValue.textContent = `${signed(pitch)} st`;
  const preset = $$("[data-speed]").find((button) => Math.abs(Number(button.dataset.speed) - speed) < .005);
  nameVersion(preset);
  setRangeFill(elements.speed); setRangeFill(elements.pitch);
  if (elements.volume) setRangeFill(elements.volume);
  $$("[data-speed]").forEach((button) => button.classList.toggle("is-active", button === preset));
  updateOutputKey(); applyPreviewProcessing(); updateTrimUI(); updateFadeUI(); drawWaveform(); resetResult();
}
// Adds the speed preset to the file name, like "conquer - Slowed". Only runs when the
// version changes, so a name you typed yourself is left alone. Any version already at the
// end is replaced, including one from an earlier export, like "conquer - Slowed (1)".
const VERSION_SUFFIX = /(?:\s+-\s+(?:ultra slowed|super slowed|slowed|sped up)(?:\s*\(\d+\))?)+\s*$/i;
function nameVersion(preset) {
  const label = preset && preset.dataset.usual !== "1" ? preset.firstChild.textContent.trim() : "";
  if (label === fileVersion) return;
  const name = elements.outputName.value.replace(VERSION_SUFFIX, "");
  fileVersion = label;
  elements.outputName.value = label ? `${name} - ${label}` : name;
}
function updateSpeedPresets(tuning) {
  $$("[data-speed]").forEach((button) => {
    const usual = Number(button.dataset.usual);
    const speed = usual === 1 ? 1 : tuneSpeed(usual, tuning);
    button.dataset.speed = String(speed);
    button.querySelector("small").textContent = `${speed.toFixed(2)}×`;
  });
}
function applyTargetKey() {
  if (["source", "custom"].includes(elements.targetKey.value) || detected.keyIndex === null) return;
  const desired = Number(elements.targetKey.value);
  let interval = desired - detected.keyIndex;
  while (interval > 6) interval -= 12;
  while (interval < -6) interval += 12;
  const natural = 12 * Math.log2(Number(elements.speed.value));
  elements.pitch.value = String(clamp(Math.round((interval - natural) * 10) / 10, -12, 12));
  updateMotionUI();
}

function updateKnob(index) {
  const knob = elements.eqKnobs.children[index];
  if (!knob) return;
  const gain = eqGains[index];
  knob.setAttribute("aria-valuenow", gain.toFixed(1));
  knob.querySelector(".eq-knob-face").style.setProperty("--angle", `${gain / 12 * 135}deg`);
  knob.querySelector(".eq-knob-face").style.setProperty("--gain", String(gain));
  knob.querySelector("output").textContent = `${signed(gain)} dB`;
  if (eqNodes[index]) eqNodes[index].gain.value = gain;
}
function setEqGain(index, value, manual = true) {
  eqGains[index] = Math.round(clamp(value, -12, 12) * 2) / 2;
  updateKnob(index);
  if (manual) saveEqPreset("custom");
  if (masterLimiterNode) setLimiter(masterLimiterNode, needsLimiter());
  resetResult();
}
function makeKnob(knob, { read, write, drag, step }) {
  let startY = 0;
  let start = 0;
  knob.addEventListener("pointerdown", (event) => { event.preventDefault(); knob.focus({ focusVisible: false }); startY = event.clientY; start = read(); knob.setPointerCapture(event.pointerId); });
  knob.addEventListener("pointermove", (event) => { if (knob.hasPointerCapture(event.pointerId) && event.clientY !== startY) write(start + (startY - event.clientY) * drag); });
  knob.addEventListener("dblclick", () => write(0));
  knob.addEventListener("keydown", (event) => {
    const change = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[event.key];
    if (!change && event.key !== "Home") return;
    event.preventDefault();
    write(change ? read() + change : 0);
  });
}
function buildEqKnobs() {
  elements.eqKnobs.replaceChildren();
  EQ_BANDS.forEach((band, index) => {
    const knob = document.createElement("div");
    knob.className = "eq-knob"; knob.tabIndex = 0;
    knob.setAttribute("role", "slider"); knob.setAttribute("aria-label", `${band.label} hertz gain`);
    knob.setAttribute("aria-valuemin", "-12"); knob.setAttribute("aria-valuemax", "12");
    knob.innerHTML = `<span class="eq-knob-face"><i></i></span><strong>${band.label.replace("k", " k")}${band.label.includes("k") ? "Hz" : " Hz"}</strong><output>0.0 dB</output>`;
    makeKnob(knob, { read: () => eqGains[index], write: (value) => setEqGain(index, value), drag: .12, step: .5 });
    elements.eqKnobs.append(knob); updateKnob(index);
  });
}
function applyEqPreset(name) {
  if (!EQ_PRESETS[name]) return;
  eqGains = [...EQ_PRESETS[name]]; eqGains.forEach((_, index) => updateKnob(index));
  selectEqPreset(name);
  if (masterLimiterNode) setLimiter(masterLimiterNode, needsLimiter());
  resetResult();
}
function selectEqPreset(name) {
  eqPreset = name;
  if (name !== "flat") lastEqPreset = name;
  $$('[data-eq-preset]').forEach((button) => {
    const active = button.dataset.eqPreset === name;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}
// Custom, Auto mix and Matched only show up once there's something in them.
function saveEqPreset(name) {
  EQ_PRESETS[name] = [...eqGains];
  $(`[data-eq-preset="${name}"]`).classList.remove("is-hidden");
  selectEqPreset(name);
}
function forgetEqPresets(...names) {
  names.forEach((name) => { delete EQ_PRESETS[name]; $(`[data-eq-preset="${name}"]`).classList.add("is-hidden"); });
}

function setAutoMixNote(text, undo = null) {
  autoMixUndo = undo;
  elements.autoMixNote.textContent = text;
  elements.autoMixUndo.classList.toggle("is-hidden", !undo);
}
const AUTO_MIX_HINT = "Let auto mix set the EQ and volume";
async function runAutoMix() {
  if (!decodedBuffer) return;
  const buffer = decodedBuffer;
  const undo = { gains: [...eqGains], preset: eqPreset, volume: elements.volume.value, matched: matchVolumeEnabled };
  elements.autoMix.disabled = true;
  setAutoMixNote("Mixing…");
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    const gains = autoMixCurve(makeMono(buffer), buffer.sampleRate, EQ_BANDS);
    const flat = Array(10).fill(0);
    const [before, after] = [await measureEdit({ gains: flat, volumeDb: 0, limit: false }), await measureEdit({ gains, volumeDb: 0, limit: false })];
    if (buffer !== decodedBuffer) return;
    // Aim for -9 LUFS, or the track's own level if it's already louder, and never
    // push peaks more than 3 dB into the limiter.
    const wanted = Math.min(Math.max(-9, before.lufs) - after.lufs, Math.max(before.peakDb, 0) + 3 - after.peakDb);
    const volume = after.lufs <= -70 ? 0 : Math.round(clamp(wanted, -12, 12) * 2) / 2;
    if (matchVolumeEnabled) applyVolumeMatch(false);
    eqGains = gains;
    eqGains.forEach((_, index) => updateKnob(index));
    saveEqPreset("auto");
    elements.volume.value = String(volume);
    updateVolumeUI();
    setAutoMixNote(`EQ set, volume at ${signed(volume)} dB. Tap Flat to compare.`, undo);
  } catch (error) {
    console.error("Auto mix failed:", error);
    setAutoMixNote("Auto mix didn't work on this track.");
  } finally {
    elements.autoMix.disabled = false;
  }
}
function undoAutoMix() {
  if (!autoMixUndo) return;
  const { gains, preset, volume, matched } = autoMixUndo;
  eqGains = gains;
  eqGains.forEach((_, index) => updateKnob(index));
  forgetEqPresets("auto");
  selectEqPreset(preset === "auto" ? "flat" : preset);
  if (preset === "auto") { saveEqPreset("auto"); }
  elements.volume.value = volume;
  if (matched && referenceLoudness) applyVolumeMatch(true);
  updateVolumeUI();
  setAutoMixNote(AUTO_MIX_HINT);
}

function updateVolumeMatchUI() {
  if (!referenceLoudness || !sourceLoudness) {
    elements.matchVolumeDetail.textContent = "";
    elements.matchVolumeBadge.textContent = "+0.0 dB";
    elements.matchVolumeBadge.classList.add("is-inactive");
    return;
  }
  const res = calculateVolumeMatch(sourceLoudness, referenceLoudness);
  matchedVolumeGainDb = res.gainDb;
  matchedVolumeGainLinear = res.gainLinear;
  const sign = matchedVolumeGainDb > 0 ? "+" : "";
  elements.matchVolumeBadge.textContent = `${sign}${matchedVolumeGainDb.toFixed(1)} dB`;
  elements.matchVolumeDetail.textContent = `Their song: ${referenceLoudness.lufs.toFixed(1)} LUFS. Yours: ${sourceLoudness.lufs.toFixed(1)} LUFS.`;
  elements.matchVolumeBadge.classList.toggle("is-inactive", !matchVolumeEnabled);
}

function applyVolumeMatch(enable) {
  matchVolumeEnabled = enable;
  elements.matchVolumeToggle.checked = enable;
  updateVolumeMatchUI();
  applyPreviewProcessing();
  resetResult();
}

function updateVolumeUI() {
  if (!elements.volume) return;
  const val = Number(elements.volume.value);
  if (elements.volumeValue) {
    elements.volumeValue.textContent = `${signed(val)} dB`;
  }
  setRangeFill(elements.volume);
  applyPreviewProcessing();
  resetResult();
}

function applyReferenceMatch() {
  if (!sourceEqSpectrum || !referenceEqSpectrum) return;
  const strength = Number(elements.matchStrength.value) / 100;
  eqGains = createEqMatchCurve(sourceEqSpectrum, referenceEqSpectrum, strength)
    .map((gain) => Math.round(gain * 2) / 2);
  eqGains.forEach((_, index) => updateKnob(index));
  saveEqPreset("match");
  elements.matchStrengthValue.textContent = `${elements.matchStrength.value}%`;
  updateVolumeMatchUI();
  elements.referenceStatus.textContent = matchVolumeEnabled
    ? "EQ and volume matched"
    : "EQ matched";
  resetResult();
}

function clearReference(resetEq = true) {
  referenceFile = null;
  referenceEqSpectrum = null;
  referenceLoudness = null;
  matchedVolumeGainDb = 0;
  matchedVolumeGainLinear = 1;
  matchVolumeEnabled = false;
  if (elements.matchVolumeToggle) elements.matchVolumeToggle.checked = false;
  elements.referenceInput.value = "";
  elements.referencePrompt.textContent = "Match another song";
  elements.referenceStatus.textContent = "Drop it here or click to browse";
  elements.referenceControls.classList.add("is-hidden");
  elements.referenceDrop.classList.remove("has-reference", "is-analyzing");
  updateVolumeMatchUI();
  forgetEqPresets("match");
  if (resetEq && eqPreset === "match") applyEqPreset("flat");
  applyPreviewProcessing();
  resetResult();
}

async function setReferenceFile(file) {
  if (!file || !decodedBuffer || !audioContext) return;
  if (file.size > 500 * 1024 * 1024) { showMessage("That file is over 500 MB. Pick a smaller one."); return; }
  referenceFile = file;
  referenceEqSpectrum = null;
  referenceLoudness = null;
  elements.referencePrompt.textContent = file.name;
  elements.referenceStatus.textContent = "Listening…";
  elements.referenceControls.classList.add("is-hidden");
  elements.referenceDrop.classList.remove("has-reference");
  elements.referenceDrop.classList.add("is-analyzing");
  clearMessage();
  try {
    const bytes = await file.arrayBuffer();
    const referenceBuffer = await audioContext.decodeAudioData(bytes);
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 10)));
    sourceEqSpectrum ||= analyzeEqSpectrum(decodedBuffer, EQ_BANDS.map((band) => band.frequency));
    sourceLoudness ||= await measureLoudness(decodedBuffer);
    const spectrum = analyzeEqSpectrum(referenceBuffer, EQ_BANDS.map((band) => band.frequency));
    const loudness = await measureLoudness(referenceBuffer);
    if (referenceFile !== file) return;
    referenceEqSpectrum = spectrum;
    referenceLoudness = loudness;
    elements.referenceName.textContent = file.name;
    elements.referenceControls.classList.remove("is-hidden");
    elements.referenceDrop.classList.remove("is-analyzing");
    elements.referenceDrop.classList.add("has-reference");
    updateVolumeMatchUI();
    applyReferenceMatch();
  } catch (error) {
    console.error(error);
    if (referenceFile !== file) return;
    referenceFile = null;
    referenceEqSpectrum = null;
    referenceLoudness = null;
    elements.referenceDrop.classList.remove("is-analyzing", "has-reference");
    elements.referencePrompt.textContent = "Couldn't read that file";
    elements.referenceStatus.textContent = "Try WAV, MP3, FLAC, OGG, AAC, or M4A";
  }
}

async function setFile(file) {
  if (!file) return;
  if (file.size > 500 * 1024 * 1024) { showMessage("That file is over 500 MB, which is more than most browsers can handle."); return; }
  stopPreview(true); sourceFile = file; sourceEqSpectrum = null; sourceLoudness = null; clearReference(false); forgetEqPresets("custom", "auto"); applyEqPreset("flat"); decodedBuffer = null; clearLoudness(); setAutoMixNote(AUTO_MIX_HINT); elements.volume.value = "0"; elements.resetMotion.click(); updateVolumeUI(); setReverb(0); updateSpeedPresets(null);
  elements.fileName.textContent = file.name;
  elements.fileMeta.textContent = `${bytesLabel(file.size)} · reading…`;
  elements.outputName.value = cleanName(file.name);
  elements.editorWorkspace.classList.remove("is-hidden"); elements.filePanel.classList.remove("is-hidden"); elements.processingPanel.classList.remove("is-hidden"); elements.uploadZone.classList.add("is-hidden");
  document.body.classList.add("is-editing"); scrollTo(0, 0);
  elements.convert.disabled = false; elements.engineStatus.textContent = "Reading your track…";
  let header = null;
  sourceRate = null;
  try {
    const bytes = await file.arrayBuffer();
    header = bytes.slice(0, 65536);
    sourceRate = detectSampleRate(bytes);
    if (audioContext) await audioContext.close().catch(() => {});
    // Decode at the file's own rate, otherwise the browser converts it to the device's.
    try { audioContext = new AudioContext(sourceRate ? { sampleRate: sourceRate } : {}); }
    catch { audioContext = new AudioContext(); }
    decodedBuffer = await audioContext.decodeAudioData(bytes);
    elements.fileMeta.textContent = `${decodedBuffer.numberOfChannels === 1 ? "Mono" : decodedBuffer.numberOfChannels === 2 ? "Stereo" : `${decodedBuffer.numberOfChannels} channels`} · ${bytesLabel(file.size)}`;
    calculatePeaks(decodedBuffer); previewPercent = 0;
    trimStartPct = 0; trimEndPct = 100; fadeInEnabled = false; fadeOutEnabled = false;
    if (elements.fadeInToggle) elements.fadeInToggle.checked = false;
    if (elements.fadeOutToggle) elements.fadeOutToggle.checked = false;
    updateTrimUI(); updateFadeUI(); setWaveTool("cursor");
    drawWaveform(0); updateTimeline(0); await prepareLimiter(audioContext); buildPreviewGraph(); updateLoudnessUI(); scheduleLoudness();
    const opened = decodedBuffer;
    measureLoudness(opened).then((result) => { if (opened === decodedBuffer) { sourceLoudness = result; updateLoudnessUI(); } }).catch(console.warn);
    await analyzeTrack(file, decodedBuffer, header);
    elements.engineStatus.textContent = "Ready to edit";
  } catch (error) {
    console.error(error); decodedBuffer = null;
    waveformPeaks = [];
    elements.waveform.getContext("2d").clearRect(0, 0, waveformSize.width, waveformSize.height);
    detected = { bpm: null, keyIndex: null, scale: null };
    elements.bpm.textContent = elements.key.textContent = "";
    elements.scale.textContent = elements.bpmConfidence.textContent = "";
    elements.analysisRate.textContent = sourceRate ? `${sourceRate / 1000} kHz` : "";
    elements.analysisDepth.textContent = header ? detectBitDepth(file, header).replace("—", "") : "";
    elements.fileMeta.textContent = bytesLabel(file.size);
    updateTimeline(0); elements.processingPanel.classList.add("is-hidden");
    showMessage("Your browser can't play this format, but you can still export it to another one.");
    elements.engineStatus.textContent = "No preview for this format";
  }
}
function removeFile() {
  stopPreview(true); sourceFile = null; decodedBuffer = null; sourceEqSpectrum = null; sourceLoudness = null; clearReference(false); waveformPeaks = []; detected = { bpm: null, keyIndex: null, scale: null };
  trimStartPct = 0; trimEndPct = 100; fadeInEnabled = false; fadeOutEnabled = false;
  if (elements.fadeInToggle) elements.fadeInToggle.checked = false;
  if (elements.fadeOutToggle) elements.fadeOutToggle.checked = false;
  updateTrimUI(); updateFadeUI(); setWaveTool("cursor");
  forgetEqPresets("custom", "auto"); clearLoudness(); resetResult();
  if (shifter) shifter.off(); shifter = null;
  eqNodes.forEach((node) => { try { node.disconnect(); } catch { /* no-op */ } }); eqNodes = [];
  if (matchGainNode) { try { matchGainNode.disconnect(); } catch {} matchGainNode = null; }
  if (fadeGainNode) { try { fadeGainNode.disconnect(); } catch {} fadeGainNode = null; }
  if (masterLimiterNode) { try { masterLimiterNode.disconnect(); } catch {} masterLimiterNode = null; }
  spotifyNode = null; reverbNode = null; meterNodes = null;
  document.body.classList.remove("is-editing");
  if (audioContext) audioContext.close().catch(() => {}); audioContext = null;
  elements.fileInput.value = ""; elements.editorWorkspace.classList.add("is-hidden"); elements.filePanel.classList.add("is-hidden"); elements.processingPanel.classList.add("is-hidden"); elements.uploadZone.classList.remove("is-hidden");
  elements.convert.disabled = true; elements.engineStatus.textContent = "No file open";
}

async function loadEngine() {
  if (engineLoaded) return;
  elements.engineStatus.textContent = "Loading the converter…";
  setProgress(4, "Loading the converter (first export only)…");
  const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import("@ffmpeg/ffmpeg"), import("@ffmpeg/util")]);
  ffmpeg = new FFmpeg();
  ffmpeg.on("progress", ({ progress }) => setProgress(12 + clamp(progress, 0, 1) * 86, "Exporting…"));

  const local = `${location.origin}/vendor/ffmpeg`;
  const cdn = "https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm";
  const load = async (base, getWasmURL) => {
    const coreURL = await toBlobURL(`${base}/ffmpeg-core.js`, "text/javascript");
    const wasmURL = await getWasmURL();
    try { await ffmpeg.load({ coreURL, wasmURL }); }
    finally { [coreURL, wasmURL].filter((url) => url.startsWith("blob:")).forEach((url) => URL.revokeObjectURL(url)); }
  };
  const joinParts = async () => {
    const parts = await Promise.all([1, 2].map(async (part) => {
      const response = await fetch(`${local}/ffmpeg-core.wasm.part${part}`);
      if (!response.ok) throw new Error(`Missing converter part ${part}`);
      return response.blob();
    }));
    return URL.createObjectURL(new Blob(parts, { type: "application/wasm" }));
  };
  const attempts = [
    // A direct URL lets the browser compile while it downloads.
    () => load(local, () => `${local}/ffmpeg-core.wasm`),
    // Hosts with a file size limit only serve the split copy.
    () => load(local, joinParts),
    () => load(cdn, () => toBlobURL(`${cdn}/ffmpeg-core.wasm`, "application/wasm")),
  ];
  let failure;
  for (const attempt of attempts) {
    try {
      await attempt();
      engineLoaded = true;
      elements.engineStatus.textContent = "Exporting…";
      setProgress(12, "Exporting…");
      return;
    } catch (error) {
      console.warn("Converter load attempt failed:", error);
      failure ||= error;
    }
  }
  throw new Error(`The converter couldn't load. Check your connection and try again. (${failure?.message || failure})`);
}

function codecArgs(format) {
  let depth = elements.depth.value;
  if (depth === "original") {
    depth = detectedBitDepthValue || "24";
  }
  if (format === "wav") {
    if (depth === "32") return ["-c:a", "pcm_f32le"];
    return ["-c:a", `pcm_s${depth}le`];
  }
  if (format === "aiff") {
    if (depth === "32") return ["-c:a", "pcm_f32be"];
    return ["-c:a", `pcm_s${depth}be`];
  }
  if (format === "flac") {
    return depth === "16"
      ? ["-c:a", "flac", "-sample_fmt", "s16", "-compression_level", "8"]
      : ["-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", "24", "-compression_level", "8"];
  }
  if (format === "mp3") return ["-c:a", "libmp3lame", "-b:a", elements.bitrate.value];
  if (format === "ogg") return ["-c:a", "libvorbis", "-b:a", elements.bitrate.value];
  return ["-c:a", "aac", "-b:a", elements.bitrate.value];
}

function exportFilter() {
  const isOriginalRate = elements.rate.value === "original";
  const inputRate = decodedBuffer?.sampleRate || sourceRate || 44100;
  const targetRate = isOriginalRate ? inputRate : Number(elements.rate.value);
  const speed = Number(elements.speed.value);
  const pitchSemitones = Number(elements.pitch.value);
  const pitchRatio = 2 ** (pitchSemitones / 12);
  const hasSpeedChange = Math.abs(speed - 1) > 0.001;
  const hasPitchChange = Math.abs(pitchSemitones) > 0.01;
  const needsResample = !isOriginalRate && targetRate !== inputRate;

  const filters = [];

  // 1. Cut / Trim filter (applied first before speed/pitch manipulation)
  const sourceDuration = decodedBuffer?.duration || 0;
  let trimmedSourceDur = sourceDuration;
  const isTrimmed = sourceDuration > 0 && (trimStartPct > 0.3 || trimEndPct < 99.7);
  if (isTrimmed) {
    const startSec = Math.max(0, (trimStartPct / 100) * sourceDuration);
    const endSec = Math.min(sourceDuration, (trimEndPct / 100) * sourceDuration);
    trimmedSourceDur = Math.max(0.1, endSec - startSec);
    filters.push(`atrim=start=${startSec.toFixed(3)}:end=${endSec.toFixed(3)},asetpts=PTS-STARTPTS`);
  }

  // 2. Speed and Pitch:
  // Pre-resampling to 48000 guarantees exact retiming ratio regardless of input file sample rate
  if (hasPitchChange) {
    const tempoCorrection = clamp(1 / pitchRatio, 0.5, 2.0);
    filters.push("aresample=48000");
    filters.push(`asetrate=${Math.round(48000 * speed * pitchRatio)}`);
    filters.push(`aresample=${targetRate}`);
    filters.push(`atempo=${tempoCorrection.toFixed(6)}`);
  } else if (hasSpeedChange) {
    filters.push("aresample=48000");
    filters.push(`asetrate=${Math.round(48000 * speed)}`);
    filters.push(`aresample=${targetRate}`);
  } else if (needsResample) {
    filters.push(`aresample=${targetRate}`);
  }

  // 3. 10-Band EQ
  EQ_BANDS.forEach((band, index) => {
    const gain = eqGains[index];
    if (Math.abs(gain) < 0.25 || band.frequency >= targetRate * 0.48) return;
    const [name, width] = { lowshelf: ["lowshelf", "s:w=1"], highshelf: ["highshelf", "s:w=1"], peaking: ["equalizer", "q:w=1.05"] }[band.type];
    filters.push(`${name}=f=${band.frequency}:t=${width}:g=${gain.toFixed(1)}`);
  });

  // 4. Track volume + Reference volume match
  const totalVolumeDb = editVolumeDb();
  if (Math.abs(totalVolumeDb) >= 0.05) filters.push(`volume=${totalVolumeDb.toFixed(2)}dB`);

  // 5. Fade In & Fade Out
  const processedDur = (trimmedSourceDur > 0 ? trimmedSourceDur : 10) / speed;
  if (fadeInEnabled && fadeInDurationSec > 0.05) {
    const safeFadeIn = Math.min(fadeInDurationSec, processedDur * 0.49);
    filters.push(`afade=t=in:ss=0:d=${safeFadeIn.toFixed(3)}:curve=tri`);
  }
  if (fadeOutEnabled && fadeOutDurationSec > 0.05) {
    const safeFadeOut = Math.min(fadeOutDurationSec, processedDur * 0.49);
    const fadeOutStart = Math.max(0, processedDur - safeFadeOut);
    filters.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${safeFadeOut.toFixed(3)}:curve=tri`);
  }

  // 6. Limiter. level=0 stops FFmpeg from turning the result back up afterwards.
  const limiter = needsLimiter() ? `,alimiter=level=0:limit=${LIMIT}:attack=5:release=50:asc=1` : "";
  const edits = filters.join(",") || "anull";
  if (!reverbPercent) return { graph: `[0:a:0]${edits}${limiter}[out]`, room: null };

  // 7. Reverb, with extra time at the end for the tail. FFmpeg's afir doubles the level, so halve it.
  const channels = Math.min(2, decodedBuffer.numberOfChannels);
  const { dry, wet } = reverbMix(reverbPercent);
  const length = (processedDur + REVERB_TAIL).toFixed(3);
  return {
    room: reverbWav(targetRate, channels),
    graph: `[0:a:0]${edits},aformat=channel_layouts=${channels === 1 ? "mono" : "stereo"},apad=pad_dur=${REVERB_TAIL + 1},asplit[d][w];`
      + `[w][1:a]afir=gtype=none[r];[d]volume=${dry}[dry];[r]volume=${wet / 2}[wet];`
      + `[dry][wet]amix=inputs=2:normalize=0,atrim=end=${length}${limiter}[out]`,
  };
}

async function convertAudio() {
  if (!sourceFile) return;
  const format = elements.format.value;
  if (resultBlob && resultUrl) {
    const link = document.createElement("a");
    link.href = resultUrl;
    link.download = `${cleanName(elements.outputName.value)}.${format}`;
    link.click();
    return;
  }
  stopPreview(false);
  clearMessage();
  elements.convert.disabled = true;
  elements.convert.querySelector(".convert-label").textContent = "Exporting…";
  const input = `input-${Date.now()}.${sourceFile.name.split(".").pop()?.toLowerCase() || "audio"}`;
  const output = `output-${Date.now()}.${format}`;
  try {
    await loadEngine();
    setProgress(15, "Reading your file…");
    let fileData;
    try {
      fileData = new Uint8Array(await sourceFile.arrayBuffer());
    } catch {
      throw new Error("The file has moved or changed. Open it again and retry.");
    }
    await ffmpeg.writeFile(input, fileData);
    const { graph, room } = exportFilter();
    if (room) await ffmpeg.writeFile("room.wav", room);
    const args = ["-i", input, ...(room ? ["-i", "room.wav"] : []), "-filter_complex", graph, "-map", "[out]"];
    if (elements.channels.value !== "original") args.push("-ac", elements.channels.value);
    if (elements.rate.value !== "original") args.push("-ar", elements.rate.value);
    args.push(...codecArgs(format), output);
    const ret = await ffmpeg.exec(args);
    if (ret !== 0) {
      throw new Error(`FFmpeg exited with error code ${ret}`);
    }
    const data = await ffmpeg.readFile(output);
    resultBlob = new Blob([data], { type: MIME[format] });
    resultUrl = URL.createObjectURL(resultBlob);
    setProgress(100, "Done");
    showMessage(`Saved ${cleanName(elements.outputName.value)}.${format} (${bytesLabel(resultBlob.size)})`, true);
    elements.engineStatus.textContent = "Exported";
    
    // Automatically trigger instant download
    const link = document.createElement("a");
    link.href = resultUrl;
    link.download = `${cleanName(elements.outputName.value)}.${format}`;
    link.click();

    await ffmpeg.deleteFile(input).catch(() => {});
    await ffmpeg.deleteFile(output).catch(() => {});
  } catch (error) {
    console.error("Export failed:", error);
    showMessage(`Export failed. ${error.message || "Try WAV, or reset your edits."}`);
    elements.progressWrap.classList.add("is-hidden");
    elements.engineStatus.textContent = "Export failed";
  } finally {
    elements.convert.disabled = false;
    if (resultBlob) {
      elements.convert.querySelector(".convert-label").textContent = "Download again";
    } else {
      elements.convert.querySelector(".convert-label").textContent = "Export track";
    }
  }
}

elements.uploadZone.addEventListener("click", () => elements.fileInput.click());
elements.uploadZone.addEventListener("keydown", (event) => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); elements.fileInput.click(); } });
elements.fileInput.addEventListener("change", () => setFile(elements.fileInput.files?.[0]));
["dragenter", "dragover"].forEach((name) => elements.uploadZone.addEventListener(name, (event) => { event.preventDefault(); elements.uploadZone.classList.add("is-dragging"); }));
["dragleave", "drop"].forEach((name) => elements.uploadZone.addEventListener(name, (event) => { event.preventDefault(); elements.uploadZone.classList.remove("is-dragging"); }));
elements.uploadZone.addEventListener("drop", (event) => setFile(event.dataTransfer.files?.[0]));
elements.remove.addEventListener("click", removeFile); elements.play.addEventListener("click", togglePreview);
elements.waveform.addEventListener("pointerdown", (event) => {
  if (!decodedBuffer) return;
  try { elements.waveform.setPointerCapture(event.pointerId); } catch {}
  const rect = elements.waveform.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const pct = clamp((x / rect.width) * 100, 0, 100);
  const width = rect.width || 1;
  const trimStartX = (trimStartPct / 100) * width;
  const trimEndX = (trimEndPct / 100) * width;
  const totalDur = processedDuration() || 1;

  if (activeWaveTool === "cursor") {
    pointerDragMode = "seek";
    seekPreview(pct);
  } else if (activeWaveTool === "trim") {
    if (Math.abs(x - trimStartX) <= 14) {
      pointerDragMode = "trim-start";
    } else if (Math.abs(x - trimEndX) <= 14) {
      pointerDragMode = "trim-end";
    } else {
      pointerDragMode = "trim-create";
      trimDragAnchorPct = pct;
      if (Math.abs(pct - trimStartPct) <= Math.abs(pct - trimEndPct)) {
        trimStartPct = clamp(pct, 0, trimEndPct - 1);
      } else {
        trimEndPct = clamp(pct, trimStartPct + 1, 100);
      }
      updateTrimUI();
      drawWaveform();
      resetResult();
    }
  } else if (activeWaveTool === "fadein") {
    pointerDragMode = "fadein";
    fadeInEnabled = true;
    const startSec = (trimStartPct / 100) * totalDur;
    const clickSec = (pct / 100) * totalDur;
    const clipDur = ((trimEndPct - trimStartPct) / 100) * totalDur;
    const maxFade = Math.max(0.2, clipDur * 0.49);
    fadeInDurationSec = clamp(Number(Math.max(0.1, clickSec - startSec).toFixed(1)), 0.1, maxFade);
    updateFadeUI();
    drawWaveform();
    resetResult();
  } else if (activeWaveTool === "fadeout") {
    pointerDragMode = "fadeout";
    fadeOutEnabled = true;
    const endSec = (trimEndPct / 100) * totalDur;
    const clickSec = (pct / 100) * totalDur;
    const clipDur = ((trimEndPct - trimStartPct) / 100) * totalDur;
    const maxFade = Math.max(0.2, clipDur * 0.49);
    fadeOutDurationSec = clamp(Number(Math.max(0.1, endSec - clickSec).toFixed(1)), 0.1, maxFade);
    updateFadeUI();
    drawWaveform();
    resetResult();
  }
});

elements.waveform.addEventListener("pointermove", (event) => {
  if (!decodedBuffer) return;
  const rect = elements.waveform.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const pct = clamp((x / rect.width) * 100, 0, 100);
  const width = rect.width || 1;
  const trimStartX = (trimStartPct / 100) * width;
  const trimEndX = (trimEndPct / 100) * width;
  const totalDur = processedDuration() || 1;

  if (!pointerDragMode) {
    if (activeWaveTool === "trim") {
      if (Math.abs(x - trimStartX) <= 14 || Math.abs(x - trimEndX) <= 14) {
        elements.waveform.style.cursor = "ew-resize";
      } else {
        elements.waveform.style.cursor = "col-resize";
      }
    }
    return;
  }

  if (pointerDragMode === "seek") {
    seekPreview(pct);
  } else if (pointerDragMode === "trim-start") {
    trimStartPct = clamp(pct, 0, trimEndPct - 1);
    updateTrimUI();
    drawWaveform();
    resetResult();
  } else if (pointerDragMode === "trim-end") {
    trimEndPct = clamp(pct, trimStartPct + 1, 100);
    updateTrimUI();
    drawWaveform();
    resetResult();
  } else if (pointerDragMode === "trim-create") {
    if (Math.abs(pct - trimDragAnchorPct) > 0.5) {
      trimStartPct = clamp(Math.min(trimDragAnchorPct, pct), 0, 99);
      trimEndPct = clamp(Math.max(trimDragAnchorPct, pct), trimStartPct + 1, 100);
      updateTrimUI();
      drawWaveform();
      resetResult();
    }
  } else if (pointerDragMode === "fadein") {
    const startSec = (trimStartPct / 100) * totalDur;
    const clickSec = (pct / 100) * totalDur;
    const clipDur = ((trimEndPct - trimStartPct) / 100) * totalDur;
    const maxFade = Math.max(0.2, clipDur * 0.49);
    fadeInDurationSec = clamp(Number(Math.max(0.1, clickSec - startSec).toFixed(1)), 0.1, maxFade);
    updateFadeUI();
    drawWaveform();
    resetResult();
  } else if (pointerDragMode === "fadeout") {
    const endSec = (trimEndPct / 100) * totalDur;
    const clickSec = (pct / 100) * totalDur;
    const clipDur = ((trimEndPct - trimStartPct) / 100) * totalDur;
    const maxFade = Math.max(0.2, clipDur * 0.49);
    fadeOutDurationSec = clamp(Number(Math.max(0.1, endSec - clickSec).toFixed(1)), 0.1, maxFade);
    updateFadeUI();
    drawWaveform();
    resetResult();
  }
});

const endWavePointer = (event) => {
  if (pointerDragMode) {
    try { elements.waveform.releasePointerCapture(event.pointerId); } catch {}
    pointerDragMode = null;
  }
};
elements.waveform.addEventListener("pointerup", endWavePointer);
elements.waveform.addEventListener("pointercancel", endWavePointer);

$$(".wave-tool-btn").forEach((button) => {
  button.addEventListener("click", () => setWaveTool(button.dataset.tool));
});

if (elements.resetTrimBtn) {
  elements.resetTrimBtn.addEventListener("click", () => {
    trimStartPct = 0;
    trimEndPct = 100;
    updateTrimUI();
    drawWaveform();
    resetResult();
  });
}

if (elements.fadeInToggle) {
  elements.fadeInToggle.addEventListener("change", (e) => {
    fadeInEnabled = e.target.checked;
    if (fadeInEnabled && fadeInDurationSec < 0.2) fadeInDurationSec = 2.0;
    updateFadeUI();
    drawWaveform();
    resetResult();
  });
}

if (elements.fadeOutToggle) {
  elements.fadeOutToggle.addEventListener("change", (e) => {
    fadeOutEnabled = e.target.checked;
    if (fadeOutEnabled && fadeOutDurationSec < 0.2) fadeOutDurationSec = 2.0;
    updateFadeUI();
    drawWaveform();
    resetResult();
  });
}

elements.format.addEventListener("change", updateFormat);
[elements.rate, elements.depth, elements.bitrate, elements.channels].forEach((control) => control.addEventListener("change", resetResult));
elements.outputName.addEventListener("input", () => { if (resultBlob) showMessage("Your next download will use the new name.", true); });
elements.speed.addEventListener("input", () => { if (!["source", "custom"].includes(elements.targetKey.value)) applyTargetKey(); else updateMotionUI(); });
elements.pitch.addEventListener("input", () => { elements.targetKey.value = "custom"; updateMotionUI(); });
if (elements.volume) {
  elements.volume.addEventListener("input", updateVolumeUI);
  elements.volume.addEventListener("change", updateVolumeUI);
}
elements.targetKey.addEventListener("change", () => { if (elements.targetKey.value === "source") { elements.pitch.value = "0"; updateMotionUI(); } else if (elements.targetKey.value !== "custom") applyTargetKey(); });
elements.resetMotion.addEventListener("click", () => {
  elements.speed.value = "1";
  elements.pitch.value = "0";
  elements.targetKey.value = "source";
  updateMotionUI();
});
$$('[data-speed]').forEach((button) => button.addEventListener("click", () => { elements.speed.value = button.dataset.speed; if (!["source", "custom"].includes(elements.targetKey.value)) applyTargetKey(); else updateMotionUI(); }));
$$('[data-eq-preset]').forEach((button) => button.addEventListener("click", () => applyEqPreset(button.dataset.eqPreset)));
elements.referenceDrop.addEventListener("click", () => elements.referenceInput.click());
elements.referenceDrop.addEventListener("keydown", (event) => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); elements.referenceInput.click(); } });
elements.referenceInput.addEventListener("change", () => setReferenceFile(elements.referenceInput.files?.[0]));
["dragenter", "dragover"].forEach((name) => elements.referenceDrop.addEventListener(name, (event) => { event.preventDefault(); event.stopPropagation(); elements.referenceDrop.classList.add("is-dragging"); }));
["dragleave", "drop"].forEach((name) => elements.referenceDrop.addEventListener(name, (event) => { event.preventDefault(); event.stopPropagation(); elements.referenceDrop.classList.remove("is-dragging"); }));
elements.referenceDrop.addEventListener("drop", (event) => setReferenceFile(event.dataTransfer.files?.[0]));
elements.referenceRemove.addEventListener("click", () => clearReference(true));
elements.matchStrength.addEventListener("input", () => { setRangeFill(elements.matchStrength); applyReferenceMatch(); });
elements.matchVolumeToggle.addEventListener("change", (event) => applyVolumeMatch(event.target.checked));
elements.spotify.addEventListener("change", updateLoudnessUI);
elements.before.addEventListener("click", () => setComparing(true));
elements.after.addEventListener("click", () => setComparing(false));
elements.volume.addEventListener("dblclick", () => { elements.volume.value = "0"; updateVolumeUI(); });
makeKnob(elements.reverb, { read: () => reverbPercent, write: setReverb, drag: .6, step: 5 });
elements.shortcutsButton.addEventListener("click", () => elements.shortcuts.showModal());
elements.shortcuts.addEventListener("click", (event) => { if (event.target === elements.shortcuts) elements.shortcuts.close(); });

const jump = (seconds) => seekPreview(previewPercent + seconds / processedDuration() * 100);
const SHORTCUTS = {
  " ": togglePreview,
  arrowleft: () => jump(-5),
  arrowright: () => jump(5),
  home: () => seekPreview(0),
  b: () => setComparing(!comparing),
  n: () => elements.spotify.click(),
  f: () => applyEqPreset(eqPreset === "flat" ? lastEqPreset : "flat"),
  m: runAutoMix,
  s: () => setWaveTool("cursor"),
  t: () => setWaveTool("trim"),
  i: () => setWaveTool("fadein"),
  o: () => setWaveTool("fadeout"),
  e: () => elements.convert.click(),
  "?": () => elements.shortcuts.showModal(),
};
document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !decodedBuffer || elements.shortcuts.open) return;
  const target = event.target;
  const key = event.key.toLowerCase();
  if (target.matches("select, input[type=text]")) return;
  if (target.matches("input[type=range]") && /^(arrow|home)/.test(key)) return;
  // Tabbing to a button keeps space as "press this button". After a mouse click, space plays.
  if (key === " " && target.matches("button, input[type=checkbox], [role=button], a") && target.matches(":focus-visible")) return;
  const action = SHORTCUTS[key] || (/^[1-5]$/.test(key) && (() => $$("[data-speed]")[key - 1].click()));
  if (!action || (event.repeat && !key.startsWith("arrow"))) return;
  event.preventDefault();
  if (key === " " && target !== document.body) target.blur();
  action();
});
elements.autoMix.addEventListener("click", runAutoMix);
elements.autoMixUndo.addEventListener("click", undoAutoMix);
elements.convert.addEventListener("click", convertAudio);
new ResizeObserver(() => {
  const { clientWidth: width, clientHeight: height } = elements.waveform;
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  elements.waveform.width = Math.round(width * ratio);
  elements.waveform.height = Math.round(height * ratio);
  elements.waveform.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
  waveformSize = { width, height };
  waveformBars = null;
  drawWaveform();
}).observe(elements.waveform);

buildEqKnobs(); setRangeFill(elements.speed); setRangeFill(elements.pitch); if (elements.volume) setRangeFill(elements.volume); setRangeFill(elements.matchStrength); updateFormat();

if (document.modelContext?.registerTool) {
  try {
    const lifecycle = new AbortController();
    void Promise.resolve(document.modelContext.registerTool({
      name: "configure_audio_edit", title: "Configure audio edit",
      description: "Set output format, sample rate, speed, pitch shift, and an EQ preset in Sigma Audio.",
      inputSchema: { type: "object", properties: {
        format: { type: "string", enum: ["wav", "mp3", "ogg", "flac", "m4a", "aac", "aiff"] },
        sampleRate: { type: "integer", enum: [44100, 48000, 88200, 96000, 192000] },
        speed: { type: "number", minimum: .5, maximum: 1.5 }, pitchSemitones: { type: "number", minimum: -12, maximum: 12 },
        eqPreset: { type: "string", enum: ["flat", "bass", "club", "vocals", "warm", "bright"] },
      }, additionalProperties: false }, annotations: { readOnlyHint: false, untrustedContentHint: false },
      execute: async ({ format, sampleRate, speed, pitchSemitones, eqPreset }) => {
        if (format) elements.format.value = format; if (sampleRate) elements.rate.value = String(sampleRate);
        if (speed !== undefined) elements.speed.value = String(clamp(speed, .5, 1.5));
        if (pitchSemitones !== undefined) { elements.pitch.value = String(clamp(pitchSemitones, -12, 12)); elements.targetKey.value = "custom"; }
        if (eqPreset) applyEqPreset(eqPreset); updateFormat(); updateMotionUI();
        return { configured: true, format: elements.format.value, sampleRate: Number(elements.rate.value), speed: Number(elements.speed.value), pitchSemitones: Number(elements.pitch.value), eqPreset: eqPreset || "unchanged" };
      },
    }, { signal: lifecycle.signal })).catch(() => {});
  } catch { /* WebMCP is optional. */ }
}
