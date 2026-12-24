import { GameSession } from './GameSession.js';

export const BEST_SCORE_KEY = 'rhythm-bubbles:best-score:v1';
export const STATE_TICK_MS = 100;

const VIBRATION_PATTERNS = {
  correct: 8,
  'board-clear': 12,
  'monster-defeated': [16, 12, 24],
};

export class GameController {
  session;
  listeners = new Set();
  bestScore = 0;
  pendingTimeMs = 0;

  constructor(random) {
    this.session = new GameSession(random);
    this.bestScore = this.readBestScore();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (event) => this.handleStorageChange(event));
    }
  }

  readBestScore() {
    return this.parseBestScore(this.readStorage(BEST_SCORE_KEY, 0));
  }

  parseBestScore(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : 0;
  }

  handleStorageChange(event) {
    if (event.key !== BEST_SCORE_KEY) return;
    let parsed;
    try {
      parsed = JSON.parse(event.newValue);
    } catch {
      return;
    }
    const stored = this.parseBestScore(parsed);
    if (stored <= this.bestScore) return;
    this.bestScore = stored;
    for (const listener of this.listeners) listener({ snapshot: this.session.getSnapshot(), effect: 'none' });
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener({ snapshot: this.session.getSnapshot(), effect: 'none' });
    return () => this.listeners.delete(listener);
  }

  start() {
    this.pendingTimeMs = 0;
    this.commit(this.session.start());
  }

  restart() {
    this.pendingTimeMs = 0;
    this.commit(this.session.restart());
  }

  select(index) {
    this.commit(this.session.select(index));
  }

  tick(milliseconds, flush = false) {
    if (this.session.phase !== 'refilling') {
      this.pendingTimeMs = 0;
      if (flush) this.commit(this.session.advanceTime(0));
      return;
    }
    const delta = Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
    this.pendingTimeMs += delta;
    if (!flush && this.pendingTimeMs < STATE_TICK_MS) return;
    const elapsed = this.pendingTimeMs;
    this.pendingTimeMs = 0;
    this.commit(this.session.advanceTime(elapsed));
  }

  getSnapshot() {
    return this.session.getSnapshot();
  }

  getBestScore() {
    return this.bestScore;
  }

  commit(update) {
    const { snapshot } = update;
    if (snapshot.score > this.bestScore) {
      const storedBest = this.readBestScore();
      this.bestScore = Math.max(this.bestScore, storedBest, snapshot.score);
      if (this.bestScore > storedBest) this.writeStorage(BEST_SCORE_KEY, this.bestScore);
    }

    const vibrationPattern = VIBRATION_PATTERNS[update.effect];
    if (vibrationPattern !== undefined && !this.prefersReducedMotion()) this.vibrate(vibrationPattern);

    for (const listener of this.listeners) listener(update);
  }

  prefersReducedMotion() {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  vibrate(pattern) {
    try {
      if (typeof globalThis.navigator?.vibrate === 'function') {
        globalThis.navigator.vibrate(pattern);
      }
    } catch {
      // Vibration is progressive enhancement and may be blocked by the browser.
    }
  }

  readStorage(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      if (!value) return fallback;
      const parsed = JSON.parse(value);
      return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Private browsing and strict storage policies should not block gameplay.
    }
  }
}
