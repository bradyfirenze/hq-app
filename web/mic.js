// turns the microphone into 16 kHz sound, 100 ms at a time (runs on the audio thread, so a busy window never drops a word)
class HQMic extends AudioWorkletProcessor {
  constructor() { super(); this.r = sampleRate / 16000; this.pos = 0; this.sum = 0; this.n = 0; this.out = new Int16Array(1600); this.o = 0; this.port.onmessage = () => { this.flush(); this.port.postMessage('end'); }; }
  flush() { if (this.o) { const b = this.out.slice(0, this.o); this.port.postMessage(b, [b.buffer]); this.o = 0; } }
  process(inputs) {
    const c = inputs[0]?.[0]; if (!c) return true;
    for (let i = 0; i < c.length; i++) {
      this.sum += c[i]; this.n++; this.pos += 1;
      if (this.pos >= this.r) { this.pos -= this.r; const v = Math.max(-1, Math.min(1, this.sum / this.n)); this.sum = 0; this.n = 0; this.out[this.o++] = v * 32767; if (this.o === 1600) this.flush(); }
    }
    return true;
  }
}
registerProcessor('hq-mic', HQMic);
