export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function distanceBetween(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

const EASINGS = {
  Linear: (v) => v,
  'Sine.In': (v) => (v === 0 ? 0 : v === 1 ? 1 : 1 - Math.cos((v * Math.PI) / 2)),
  'Sine.Out': (v) => (v === 0 ? 0 : v === 1 ? 1 : Math.sin((v * Math.PI) / 2)),
  'Sine.InOut': (v) => (v === 0 ? 0 : v === 1 ? 1 : 0.5 * (1 - Math.cos(Math.PI * v))),
  'Cubic.In': (v) => v * v * v,
  'Cubic.Out': (v) => {
    const t = v - 1;
    return t * t * t + 1;
  },
  'Back.In': (v) => {
    const overshoot = 1.70158;
    return v * v * ((overshoot + 1) * v - overshoot);
  },
  'Back.Out': (v) => {
    const overshoot = 1.70158;
    const t = v - 1;
    return t * t * ((overshoot + 1) * t + overshoot) + 1;
  },
};

function getEasing(name) {
  return EASINGS[name] || EASINGS.Linear;
}

const TWEEN_RESERVED_KEYS = new Set([
  'targets',
  'duration',
  'delay',
  'ease',
  'yoyo',
  'repeat',
  'onComplete',
]);

class Tween {
  constructor(manager, config) {
    this.manager = manager;
    this.targets = Array.isArray(config.targets) ? config.targets.slice() : [config.targets];
    this.properties = Object.keys(config).filter((key) => !TWEEN_RESERVED_KEYS.has(key));
    this.endValues = {};
    for (const property of this.properties) this.endValues[property] = config[property];
    this.startValues = new Map();
    for (const target of this.targets) {
      const starts = {};
      for (const property of this.properties) starts[property] = target[property];
      this.startValues.set(target, starts);
    }
    this.duration = Math.max(0, config.duration ?? 0);
    this.delayLeft = Math.max(0, config.delay ?? 0);
    this.ease = getEasing(config.ease);
    this.yoyo = Boolean(config.yoyo);
    this.repeat = config.repeat ?? 0;
    this.onComplete = config.onComplete ?? null;
    this.elapsed = 0;
    this.hasStarted = false;
    this.state = 'active';
  }

  isPlaying() {
    return this.state === 'active';
  }

  stop() {
    if (this.state !== 'active') return;
    this.state = 'stopped';
    this.manager.remove(this);
  }

  update(delta) {
    if (this.state !== 'active') return;
    // A tween begins on its first update, so progress starts on the following frame.
    if (!this.hasStarted) {
      this.hasStarted = true;
      delta = 0;
    }
    if (this.delayLeft > 0) {
      this.delayLeft -= delta;
      if (this.delayLeft > 0) return;
      delta = -this.delayLeft;
      this.delayLeft = 0;
    }
    this.elapsed += delta;
    const duration = this.duration;
    const cycle = this.yoyo ? duration * 2 : duration;
    if (this.repeat < 0) {
      const position = cycle > 0 ? this.elapsed % cycle : 0;
      this.applyAt(this.progressFor(position, duration));
      return;
    }
    let completed = 0;
    let localElapsed = this.elapsed;
    while (cycle > 0 && localElapsed >= cycle) {
      localElapsed -= cycle;
      completed += 1;
    }
    if (cycle === 0 || completed >= this.repeat + 1) {
      this.applyAt(this.yoyo ? 0 : 1);
      this.state = 'done';
      this.manager.remove(this);
      this.onComplete?.();
      return;
    }
    this.applyAt(this.progressFor(localElapsed, duration));
  }

  progressFor(elapsedInCycle, duration) {
    if (duration <= 0) return 1;
    if (!this.yoyo) return clamp(elapsedInCycle / duration, 0, 1);
    if (elapsedInCycle <= duration) return clamp(elapsedInCycle / duration, 0, 1);
    return clamp((2 * duration - elapsedInCycle) / duration, 0, 1);
  }

  applyAt(t) {
    const eased = this.ease(t);
    for (const target of this.targets) {
      const starts = this.startValues.get(target);
      for (const property of this.properties) {
        const start = starts[property];
        const end = this.endValues[property];
        target[property] = start + (end - start) * eased;
      }
    }
  }
}

export class TweenManager {
  constructor() {
    this.tweens = [];
  }

  add(config) {
    const tween = new Tween(this, config);
    this.tweens.push(tween);
    return tween;
  }

  remove(tween) {
    const index = this.tweens.indexOf(tween);
    if (index >= 0) this.tweens.splice(index, 1);
  }

  killTweensOf(targets) {
    const list = Array.isArray(targets) ? targets : [targets];
    const targetSet = new Set(list);
    for (const tween of this.tweens.slice()) {
      if (tween.state !== 'active') continue;
      if (tween.targets.some((target) => targetSet.has(target))) tween.stop();
    }
  }

  update(delta) {
    if (delta <= 0) return;
    for (const tween of this.tweens.slice()) {
      if (tween.state === 'active') tween.update(delta);
    }
  }

  clear() {
    for (const tween of this.tweens.slice()) tween.stop();
  }
}

export class TimerScheduler {
  constructor() {
    this.timers = [];
  }

  delayedCall(delay, callback) {
    const timer = { delay: Math.max(0, delay), elapsed: 0, callback };
    this.timers.push(timer);
    return timer;
  }

  update(delta) {
    if (delta <= 0 || this.timers.length === 0) return;
    for (const timer of this.timers.slice()) {
      timer.elapsed += delta;
      if (!this.timers.includes(timer)) continue;
      if (timer.elapsed < timer.delay) continue;
      const index = this.timers.indexOf(timer);
      if (index >= 0) this.timers.splice(index, 1);
      timer.callback();
    }
  }

  clear() {
    this.timers = [];
  }
}

const DROPLET_TINTS = [0xff8e8a, 0xffd66b, 0x63d6c5, 0x8fa7f2];

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

export class DropletEmitter {
  constructor() {
    this.particles = [];
  }

  explode(count, x, y, spawnRadius = 0) {
    for (let index = 0; index < count; index += 1) {
      const life = randomBetween(300, 460);
      const speed = randomBetween(130, 255);
      const direction = (randomBetween(0, 360) * Math.PI) / 180;
      const offset = spawnRadius * Math.sqrt(Math.random());
      this.particles.push({
        x: x + Math.cos(direction) * offset,
        y: y + Math.sin(direction) * offset,
        velocityX: Math.cos(direction) * speed,
        velocityY: Math.sin(direction) * speed,
        life,
        age: 0,
        alpha: 0.95,
        scale: 1,
        rotate: randomBetween(-160, 160),
        tint: DROPLET_TINTS[Math.floor(Math.random() * DROPLET_TINTS.length)],
      });
    }
  }

  killAll() {
    this.particles = [];
  }

  getAliveParticleCount() {
    return this.particles.length;
  }

  update(delta) {
    if (delta <= 0 || this.particles.length === 0) return;
    const remaining = [];
    for (const particle of this.particles) {
      const step = delta / 1000;
      const t = clamp(particle.age / particle.life, 0, 1);
      particle.velocityY += 320 * step;
      particle.x += particle.velocityX * step;
      particle.y += particle.velocityY * step;
      particle.alpha = clamp(0.95 + (0 - 0.95) * t, 0, 1);
      particle.scale = 1 + (0.12 - 1) * t;
      particle.age += delta;
      if (particle.age < particle.life) remaining.push(particle);
    }
    this.particles = remaining;
  }
}

export function createDropletCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 22;
  canvas.height = 28;
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  const gradient = context.createRadialGradient(8, 7, 1, 11, 14, 13);
  gradient.addColorStop(0, '#ffffff');
  gradient.addColorStop(0.32, '#b8fff2');
  gradient.addColorStop(1, '#63d6c5');
  context.fillStyle = gradient;
  context.beginPath();
  context.moveTo(11, 1);
  context.bezierCurveTo(15, 8, 21, 14, 21, 19);
  context.bezierCurveTo(21, 25, 16, 28, 11, 28);
  context.bezierCurveTo(5, 28, 1, 25, 1, 19);
  context.bezierCurveTo(1, 14, 7, 8, 11, 1);
  context.fill();
  return canvas;
}

export class TintedImageCache {
  constructor() {
    this.cache = new Map();
  }

  get(image, tint, tintFill, cacheKey = 'image') {
    if (!image) return null;
    if (!tintFill && (tint === 0xffffff || tint === undefined || tint === null)) return image;
    const width = image.naturalWidth || image.width || 1;
    const height = image.naturalHeight || image.height || 1;
    const key = `${cacheKey}:${width}x${height}:${tint}:${tintFill ? 'fill' : 'multiply'}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return image;
    const red = (tint >> 16) & 0xff;
    const green = (tint >> 8) & 0xff;
    const blue = tint & 0xff;
    context.drawImage(image, 0, 0, width, height);
    if (tintFill) {
      context.globalCompositeOperation = 'source-in';
      context.fillStyle = `rgb(${red},${green},${blue})`;
      context.fillRect(0, 0, width, height);
    } else {
      const pixels = context.getImageData(0, 0, width, height);
      const data = pixels.data;
      for (let index = 0; index < data.length; index += 4) {
        data[index] = (data[index] * red) / 255;
        data[index + 1] = (data[index + 1] * green) / 255;
        data[index + 2] = (data[index + 2] * blue) / 255;
      }
      context.putImageData(pixels, 0, 0);
    }
    context.globalCompositeOperation = 'source-over';
    this.cache.set(key, canvas);
    return canvas;
  }
}

export class CameraEffects {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.shake = { running: false, elapsed: 0, duration: 0, intensity: 0, offsetX: 0, offsetY: 0 };
  }

  shakeFor(duration, intensity) {
    if (this.shake.running) return;
    this.shake.running = true;
    this.shake.elapsed = 0;
    this.shake.duration = duration;
    this.shake.intensity = intensity;
    this.shake.offsetX = 0;
    this.shake.offsetY = 0;
  }

  reset() {
    this.shake.running = false;
    this.shake.elapsed = 0;
    this.shake.duration = 0;
    this.shake.intensity = 0;
    this.shake.offsetX = 0;
    this.shake.offsetY = 0;
  }

  update(delta) {
    if (delta <= 0) return;
    const shake = this.shake;
    if (shake.running) {
      shake.elapsed += delta;
      if (shake.elapsed < shake.duration) {
        shake.offsetX = (Math.random() * 2 - 1) * shake.intensity * this.width;
        shake.offsetY = (Math.random() * 2 - 1) * shake.intensity * this.height;
      } else {
        shake.running = false;
        shake.offsetX = 0;
        shake.offsetY = 0;
      }
    }
  }
}

// Smooths rule-clock deltas with a short history (120 FPS ceiling, 30 FPS floor)
// so a janky frame does not jump the board-refill clock.
export class FrameClock {
  constructor() {
    this.min = 1000 / 30;
    this.limitRate = 1000 / 120;
    this.historyMax = 10;
    this.history = new Array(this.historyMax).fill(1000 / 60);
    this.index = 0;
    this.accumulated = 0;
  }

  resetAccumulated() {
    this.accumulated = 0;
  }

  step(rawDelta) {
    this.accumulated += Math.max(0, rawDelta);
    if (this.accumulated < this.limitRate) return 0;
    let delta = this.accumulated;
    this.accumulated = 0;
    if (delta > this.min) {
      delta = Math.min(this.history[this.index], this.min);
    }
    this.history[this.index] = delta;
    this.index = (this.index + 1) % this.historyMax;
    let sum = 0;
    for (let index = 0; index < this.historyMax; index += 1) sum += this.history[index];
    return sum / this.historyMax;
  }
}
