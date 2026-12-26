// Lookahead limiter used by the preview and the loudness meter. It mirrors the
// limiter in the export: 5 ms attack, 50 ms release. Below the limit it changes nothing.
registerProcessor("limiter", class extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "limit", defaultValue: 100, minValue: 0.01, maxValue: 100, automationRate: "k-rate" }];
  }

  constructor() {
    super();
    this.size = Math.max(1, Math.round(sampleRate * 0.005));
    this.release = 1 - Math.exp(-1 / (sampleRate * 0.05));
    this.delay = [];
    this.smooth = new Float64Array(this.size).fill(1);
    this.sum = this.size;
    this.envelope = 1;
    // Sliding minimum of the gain needed across the lookahead window
    this.gains = new Float64Array(this.size + 2);
    this.times = new Float64Array(this.size + 2);
    this.head = 0;
    this.count = 0;
    this.time = 0;
    this.at = 0;
  }

  process([input], [output], { limit: [limit] }) {
    const { size, gains, times, smooth } = this;
    const slots = gains.length;
    while (this.delay.length < output.length) this.delay.push(new Float32Array(size));
    for (let i = 0; i < output[0].length; i += 1) {
      let peak = 0;
      for (const channel of input) peak = Math.max(peak, Math.abs(channel[i]));
      const need = peak > limit ? limit / peak : 1;
      while (this.count && gains[(this.head + this.count - 1) % slots] >= need) this.count -= 1;
      const tail = (this.head + this.count) % slots;
      gains[tail] = need;
      times[tail] = this.time;
      this.count += 1;
      if (times[this.head] < this.time - size) { this.head = (this.head + 1) % slots; this.count -= 1; }

      const target = gains[this.head];
      this.envelope = target < this.envelope ? target : this.envelope + (target - this.envelope) * this.release;
      this.sum += this.envelope - smooth[this.at];
      smooth[this.at] = this.envelope;
      const gain = this.sum / size;
      for (let c = 0; c < output.length; c += 1) {
        output[c][i] = this.delay[c][this.at] * gain;
        this.delay[c][this.at] = input[c]?.[i] ?? 0;
      }
      this.at = (this.at + 1) % size;
      this.time += 1;
    }
    return true;
  }
});
