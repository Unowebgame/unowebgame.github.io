// Synthesized sound effects played on the AudioContext of Phaser's Web Audio
// sound manager — no audio files needed. Each effect builds a small node
// graph for one shot and lets the browser discard it afterwards.

const STORAGE_KEY = 'uno-muted';

function loadMuted() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch (err) {
    return false;
  }
}

export class Sfx {
  constructor(scene) {
    this.scene = scene;
    this.muted = loadMuted();
    this.noiseBuffer = null;
  }

  setMuted(muted) {
    this.muted = !!muted;
    try {
      window.localStorage.setItem(STORAGE_KEY, this.muted ? '1' : '0');
    } catch (err) {
      /* storage can be blocked in some webviews */
    }
  }

  toggleMuted() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  // Phaser's AudioContext, resumed if the browser left it suspended before the
  // first tap. Returns null while muted or if the manager has no Web Audio.
  context() {
    if (this.muted) return null;
    const sound = this.scene && this.scene.sound;
    const ctx = sound && sound.context;
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      try {
        const resuming = ctx.resume();
        if (resuming && resuming.catch) resuming.catch(() => {});
      } catch (err) {
        /* ignore */
      }
    }
    return ctx;
  }

  output(ctx) {
    const sound = this.scene && this.scene.sound;
    return (sound && sound.masterVolumeNode) || ctx.destination;
  }

  noise(ctx) {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) return this.noiseBuffer;
    const length = Math.floor(ctx.sampleRate * 1);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;
    return buffer;
  }

  tone(ctx, when, freq, duration, peak, type) {
    const osc = ctx.createOscillator();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, when);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    osc.connect(gain);
    gain.connect(this.output(ctx));
    osc.start(when);
    osc.stop(when + duration + 0.03);
  }

  // A crisp clack as a card lands on the pile.
  snap() {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise(ctx);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(2300, now);
    band.Q.setValueAtTime(1.4, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.8, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    src.connect(band);
    band.connect(gain);
    gain.connect(this.output(ctx));
    src.start(now);
    src.stop(now + 0.11);
  }

  // A soft airy sweep when a card is drawn.
  swoosh() {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise(ctx);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.setValueAtTime(0.9, now);
    band.frequency.setValueAtTime(520, now);
    band.frequency.exponentialRampToValueAtTime(1900, now + 0.13);
    band.frequency.exponentialRampToValueAtTime(700, now + 0.27);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.2, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    src.connect(band);
    band.connect(gain);
    gain.connect(this.output(ctx));
    src.start(now);
    src.stop(now + 0.32);
  }

  // A two-note bell for the start of your turn.
  chime() {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.tone(ctx, now, 880, 0.2, 0.2, 'sine');
    this.tone(ctx, now + 0.1, 1318.5, 0.4, 0.22, 'sine');
    this.tone(ctx, now + 0.1, 1318.5, 0.4, 0.05, 'triangle');
  }

  // A rising run of notes for a win.
  fanfare() {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, i) => {
      const last = i === notes.length - 1;
      const when = now + i * 0.11;
      this.tone(ctx, when, freq, last ? 0.6 : 0.26, last ? 0.3 : 0.19, 'triangle');
      this.tone(ctx, when, freq * 2, last ? 0.5 : 0.2, last ? 0.12 : 0.06, 'sine');
    });
  }

  // A low, heavy thud for a loss.
  thud() {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.32);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.5, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    osc.connect(gain);
    gain.connect(this.output(ctx));
    osc.start(now);
    osc.stop(now + 0.55);

    const src = ctx.createBufferSource();
    src.buffer = this.noise(ctx);
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.setValueAtTime(300, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.22, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    src.connect(low);
    low.connect(ng);
    ng.connect(this.output(ctx));
    src.start(now);
    src.stop(now + 0.18);
  }
}
