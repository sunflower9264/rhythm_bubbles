import { getMonster, getMonsterMaxHp, pickNextMonster } from './enemies.js';
import { BOARD_COLS, BOARD_ROWS, createBubbles, createLevelConfig, createSeededRandom } from './level.js';

export const BOARD_REFILL_MS = 420;
export const BASE_POINTS = 10;
export const COMBO_BONUS_CAP = 10;
export const MISTAKE_PENALTY = 10;
export const DEFEAT_BONUS = 50;

export class GameSession {
  phase = 'idle';
  score = 0;
  combo = 0;
  defeatedMonsters = 0;
  monsterIndex = 1;
  monster = getMonster();
  monsterHp = getMonsterMaxHp(1);
  monsterMaxHp = getMonsterMaxHp(1);
  board = 0;
  bubbles = [];
  targetCount = 0;
  lastSelectedIndex = null;
  lastScoreDelta = 0;
  lastDamage = 0;
  lastDefeatBonus = 0;
  lastDefeated = null;
  refillElapsedMs = 0;

  constructor(random = createSeededRandom()) {
    this.random = random;
  }

  start() {
    this.score = 0;
    this.combo = 0;
    this.defeatedMonsters = 0;
    this.monsterIndex = 1;
    this.monster = pickNextMonster(this.random);
    this.monsterMaxHp = getMonsterMaxHp(this.monsterIndex);
    this.monsterHp = this.monsterMaxHp;
    this.board = 0;
    this.lastSelectedIndex = null;
    this.lastScoreDelta = 0;
    this.lastDamage = 0;
    this.lastDefeatBonus = 0;
    this.lastDefeated = null;
    this.refillElapsedMs = 0;
    this.loadBoard();
    return this.update('start');
  }

  restart() {
    return this.start();
  }

  select(index) {
    if (this.phase !== 'playing') return this.update('none');
    if (!Number.isInteger(index)) return this.update('none');
    const bubble = this.bubbles[index];
    if (!bubble || bubble.cleared) return this.update('none');

    this.lastSelectedIndex = index;
    this.lastScoreDelta = 0;
    this.lastDamage = 0;
    this.lastDefeatBonus = 0;
    this.lastDefeated = null;

    if (!bubble.isTarget) {
      this.combo = 0;
      const previousScore = this.score;
      this.score = Math.max(0, this.score - MISTAKE_PENALTY);
      this.lastScoreDelta = this.score - previousScore;
      return this.update('mistake', index);
    }

    bubble.cleared = true;
    this.combo += 1;
    const points = BASE_POINTS + Math.min(this.combo - 1, COMBO_BONUS_CAP);
    this.score += points;
    this.lastScoreDelta = points;
    this.lastDamage = points;
    this.monsterHp = Math.max(0, this.monsterHp - points);

    if (this.monsterHp === 0) {
      const defeated = this.monster;
      this.lastDefeated = { ...defeated, index: this.monsterIndex };
      this.lastDefeatBonus = DEFEAT_BONUS;
      this.score += DEFEAT_BONUS;
      this.defeatedMonsters += 1;
      this.monsterIndex += 1;
      this.monster = pickNextMonster(this.random, defeated.id);
      this.monsterMaxHp = getMonsterMaxHp(this.monsterIndex);
      this.monsterHp = this.monsterMaxHp;
      if (this.getRemainingTargets() === 0) this.beginRefill();
      return this.update('monster-defeated', index);
    }

    if (this.getRemainingTargets() === 0) {
      this.beginRefill();
      return this.update('board-clear', index);
    }

    return this.update('correct', index);
  }

  advanceTime(milliseconds) {
    if (this.phase !== 'refilling') return this.update('none');
    const elapsed = Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
    this.refillElapsedMs += elapsed;
    if (this.refillElapsedMs < BOARD_REFILL_MS) return this.update('none');
    this.loadBoard();
    return this.update('next-board');
  }

  getRemainingTargets() {
    return this.bubbles.filter((bubble) => bubble.isTarget && !bubble.cleared).length;
  }

  getVisibleTargetIndices() {
    return this.bubbles
      .filter((bubble) => bubble.isTarget && !bubble.cleared)
      .map((bubble) => bubble.index)
      .sort((left, right) => left - right);
  }

  getSnapshot() {
    return {
      phase: this.phase,
      score: this.score,
      combo: this.combo,
      defeatedMonsters: this.defeatedMonsters,
      monsterIndex: this.monsterIndex,
      monsterId: this.monster.id,
      monsterName: this.monster.name,
      monsterTexture: this.monster.texture,
      monsterHp: this.monsterHp,
      monsterMaxHp: this.monsterMaxHp,
      rows: this.bubbles.length > 0 ? BOARD_ROWS : 0,
      cols: this.bubbles.length > 0 ? BOARD_COLS : 0,
      bubbles: this.bubbles.map((bubble) => ({ ...bubble })),
      visibleTargetIndices: this.getVisibleTargetIndices(),
      remainingTargets: this.getRemainingTargets(),
      targetCount: this.targetCount,
      board: this.board,
      lastSelectedIndex: this.lastSelectedIndex,
      lastScoreDelta: this.lastScoreDelta,
      lastDamage: this.lastDamage,
      lastDefeatBonus: this.lastDefeatBonus,
      lastDefeated: this.lastDefeated ? { ...this.lastDefeated } : null,
      refillElapsedMs: this.refillElapsedMs,
      refillDurationMs: BOARD_REFILL_MS,
    };
  }

  loadBoard() {
    this.board += 1;
    const config = createLevelConfig(this.monsterIndex, this.random);
    this.targetCount = config.targetCount;
    this.bubbles = createBubbles(config, this.random);
    this.refillElapsedMs = 0;
    this.lastSelectedIndex = null;
    this.phase = 'playing';
  }

  beginRefill() {
    this.phase = 'refilling';
    this.refillElapsedMs = 0;
  }

  update(effect = 'none', effectIndex) {
    return { snapshot: this.getSnapshot(), effect, effectIndex };
  }
}
