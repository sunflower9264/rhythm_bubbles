import { GameSession } from './GameSession.js';

export const STATE_TICK_MS = 100;

const VIBRATION_PATTERNS = {
  correct: 8,
  'core-hit': [8, 12],
  'trait-crit': [14, 10, 22],
  'ink-wipe': 6,
  'clam-pry': 6,
  'decoy-pop': 6,
  'item-vortex': [12, 8, 18],
  'item-freeze': [10, 12],
  'item-rainbow': [10, 8, 14],
  'item-frenzy': [16, 10, 20],
  'board-clear': 12,
  'monster-defeated': [16, 12, 24],
};

export class GameController {
  listeners = new Set();
  pendingTimeMs = 0;

  constructor(random, clock) {
    this.session = new GameSession(random, clock);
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

  select(index, options) {
    const prevPhase = this.session.phase;
    const prevDuelActive = this.session.duel.active;
    const prevDuelBubble = this.session.duel.bubbleIndex;
    const prevMonsterIndex = this.session.monsterIndex;
    const update = this.session.select(index, options);
    if (
      this.session.phase !== prevPhase
      || this.session.duel.active !== prevDuelActive
      || this.session.duel.bubbleIndex !== prevDuelBubble
      || this.session.monsterIndex !== prevMonsterIndex
    ) {
      this.pendingTimeMs = 0;
    }
    this.commit(update);
  }

  wipeInk(index) {
    this.commit(this.session.wipeInk(index));
  }

  useItem(itemId) {
    const prevPhase = this.session.phase;
    const prevBoardKind = this.session.boardKind;
    const update = this.session.useItem(itemId);
    if (
      this.session.phase !== prevPhase
      || this.session.boardKind !== prevBoardKind
      || update.effect !== 'none'
    ) {
      this.pendingTimeMs = 0;
    }
    this.commit(update);
  }

  tick(milliseconds, flush = false) {
    const delta = Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
    if (delta > 0) this.session.advanceClock(delta);
    const nextExpiry = this.session.getNextTimerRemainingMs();
    if (!Number.isFinite(nextExpiry)) {
      this.pendingTimeMs = 0;
      if (flush) this.commit(this.session.advanceTime(delta, false));
      return;
    }
    this.pendingTimeMs += delta;
    const timerExpiring = this.pendingTimeMs >= nextExpiry;
    if (!flush && this.pendingTimeMs < STATE_TICK_MS && !timerExpiring) return;
    const elapsed = this.pendingTimeMs;
    this.pendingTimeMs = 0;
    this.commit(this.session.advanceTime(elapsed, false));
  }

  getSnapshot() {
    return this.session.getSnapshot();
  }

  commit(update) {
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
      // Ignore blocked vibration calls.
    }
  }
}
