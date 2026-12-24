export class AudioEngine {
  constructor() {
    this.context = null;
    this.rawBuffers = new Map();
    this.decodedBuffers = new Map();
    this.decoding = new Set();
    this.musicSource = null;
    this.musicGain = null;
    this.musicState = { enabled: false, volume: 0.4, shouldPlay: false };
  }

  storeBuffer(key, arrayBuffer) {
    if (!arrayBuffer) return;
    this.rawBuffers.set(key, arrayBuffer);
    if (this.context) this.decodeKey(key);
  }

  prepare() {
    if (this.context) return this.context;
    const globalScope = typeof window !== 'undefined' ? window : globalThis;
    const AudioContextClass = globalScope.AudioContext || globalScope.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      this.context = new AudioContextClass();
    } catch {
      return null;
    }
    for (const key of this.rawBuffers.keys()) this.decodeKey(key);
    return this.context;
  }

  unlock() {
    const context = this.prepare();
    if (!context) return;
    try {
      if (context.state === 'suspended') {
        const resumed = context.resume();
        if (resumed && typeof resumed.catch === 'function') resumed.catch(() => undefined);
      }
    } catch {
      return;
    }
    this.flushMusic();
  }

  decodeKey(key) {
    if (!this.context || this.decodedBuffers.has(key) || this.decoding.has(key)) return;
    const raw = this.rawBuffers.get(key);
    if (!raw) return;
    let copy;
    try {
      copy = raw.slice(0);
    } catch {
      copy = raw;
    }
    let settled = false;
    const finish = (buffer) => {
      if (settled) return;
      settled = true;
      this.decoding.delete(key);
      if (buffer) this.decodedBuffers.set(key, buffer);
      this.flushMusic();
    };
    this.decoding.add(key);
    try {
      const result = this.context.decodeAudioData(copy, (buffer) => finish(buffer), () => finish(null));
      if (result && typeof result.then === 'function') {
        result.then((buffer) => finish(buffer)).catch(() => finish(null));
      }
    } catch {
      finish(null);
    }
  }

  playSfx(key, volume = 1) {
    try {
      const context = this.context;
      const buffer = this.decodedBuffers.get(key);
      if (!context || !buffer) return;
      if (context.state === 'suspended') {
        const resumed = context.resume();
        if (resumed && typeof resumed.catch === 'function') resumed.catch(() => undefined);
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      const gain = context.createGain();
      gain.gain.value = Math.max(0, volume);
      source.connect(gain);
      gain.connect(context.destination);
      source.onended = () => {
        try {
          source.disconnect();
          gain.disconnect();
        } catch {
          // Nodes may already be disconnected during teardown.
        }
      };
      source.start(0);
    } catch {
      // Audio is progressive enhancement; never break gameplay on failure.
    }
  }

  syncMusic(enabled, volume, shouldPlay) {
    this.musicState = {
      enabled: Boolean(enabled),
      volume: Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0)),
      shouldPlay: Boolean(shouldPlay),
    };
    if (!this.musicState.enabled || !this.musicState.shouldPlay) {
      this.stopMusicSource();
      return;
    }
    this.applyMusicVolume();
    this.flushMusic();
  }

  stopMusic() {
    this.musicState = { ...this.musicState, shouldPlay: false };
    this.stopMusicSource();
  }

  flushMusic() {
    const { enabled, shouldPlay } = this.musicState;
    if (!enabled || !shouldPlay || !this.context) {
      this.stopMusicSource();
      return;
    }
    if (this.musicSource) {
      this.applyMusicVolume();
      return;
    }
    const buffer = this.decodedBuffers.get('bgm');
    if (!buffer) return;
    try {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      if (!this.musicGain) {
        this.musicGain = this.context.createGain();
        this.musicGain.connect(this.context.destination);
      }
      this.musicGain.gain.value = this.musicState.volume;
      source.connect(this.musicGain);
      source.start(0);
      this.musicSource = source;
    } catch {
      this.musicSource = null;
    }
  }

  applyMusicVolume() {
    if (!this.musicGain) return;
    try {
      this.musicGain.gain.value = this.musicState.volume;
    } catch {
      // Ignore gain updates on a closed context.
    }
  }

  stopMusicSource() {
    if (!this.musicSource) return;
    const source = this.musicSource;
    this.musicSource = null;
    try {
      source.onended = null;
      source.stop();
    } catch {
      // Source may already be stopped.
    }
    try {
      source.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
  }
}