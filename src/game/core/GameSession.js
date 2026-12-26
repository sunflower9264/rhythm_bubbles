import { getMonster, getMonsterMaxHp, pickNextMonster } from './enemies.js';
import { getItem, ITEM_LIST } from './items.js';
import {
  BOARD_COLS,
  BOARD_ROWS,
  clampedRoll,
  createBubbles,
  createLevelConfig,
  createSeededRandom,
} from './level.js';
import {
  getMonsterTrait,
  ICE_CORE_HITS,
  ICE_CORE_WINDOW_MS,
  MONSTER_SHIELD_CAP,
} from './monsterTraits.js';

export const BOARD_REFILL_MS = 280;
export const BASE_POINTS = 10;
export const COMBO_BONUS_CAP = 10;
export const MISTAKE_PENALTY = 10;
export const MISTAKE_COOLDOWN_MS = 400;
export const DEFEAT_BONUS = 50;
export const FRENZY_COINS_PER_BUBBLE = 5;
export const MAX_MONSTER_SHIELD = MONSTER_SHIELD_CAP;
export const DUEL_CORE_HITS = ICE_CORE_HITS;
export const DUEL_WINDOW_MS = ICE_CORE_WINDOW_MS;

export function pointsForCombo(combo) {
  return BASE_POINTS + Math.min(Math.max(0, combo - 1), COMBO_BONUS_CAP);
}

function createEmptyDuel() {
  return {
    active: false,
    monsterId: null,
    bubbleIndex: null,
    remainingMs: 0,
    durationMs: DUEL_WINDOW_MS,
    hitsRequired: 0,
    hitsRemaining: 0,
  };
}

function createEmptyCooldowns() {
  return {
    vortex: 0,
    freeze: 0,
    rainbow: 0,
    frenzy: 0,
  };
}

function createInitialBuffs() {
  return {
    freezeMs: 0,
    rainbowMs: 0,
  };
}

function normalizeBubble(bubble) {
  return {
    index: bubble.index,
    row: bubble.row,
    col: bubble.col,
    isTarget: Boolean(bubble.isTarget),
    kind: bubble.kind ?? (bubble.isTarget ? 'target' : 'normal'),
    inked: Boolean(bubble.inked),
    cleared: Boolean(bubble.cleared),
    traitState: bubble.traitState ? { ...bubble.traitState } : null,
  };
}

function payloadKey(payload) {
  return `${payload.isTarget ? 1 : 0}:${payload.kind}:${payload.inked ? 1 : 0}`;
}

export class GameSession {
  phase = 'idle';
  coins = 0;
  combo = 0;
  defeatedMonsters = 0;
  monsterIndex = 1;
  monster = getMonster();
  monsterHp = getMonsterMaxHp(1);
  monsterMaxHp = getMonsterMaxHp(1);
  monsterShield = 0;
  monsterBounty = 0;
  board = 0;
  boardKind = 'normal';
  bubbles = [];
  targetCount = 0;
  activeBuffs = createInitialBuffs();
  itemCooldowns = createEmptyCooldowns();
  duel = createEmptyDuel();
  traitMeta = null;
  lastSelectedIndex = null;
  lastClearedIndices = [];
  lastCoinDelta = 0;
  lastDamage = 0;
  lastDefeatBonus = 0;
  lastDefeated = null;
  lastBountyRecovered = 0;
  lastShieldDamage = 0;
  lastCoreHit = null;
  lastItemUsed = null;
  lastTraitEvent = null;
  refillElapsedMs = 0;
  virtualClockOffsetMs = 0;
  lastClockMs = null;
  lastMistakeIndex = null;
  lastMistakeAtMs = -Infinity;

  constructor(random = createSeededRandom(), clock = () => performance.now()) {
    this.random = random;
    this.clock = clock;
    const initialClock = this.clock();
    this.lastClockMs = Number.isFinite(initialClock) ? initialClock : null;
  }

  nowMs() {
    const current = this.clock();
    if (Number.isFinite(current)) this.lastClockMs = current;
    return current + this.virtualClockOffsetMs;
  }

  getNextTimerRemainingMs() {
    let min = Infinity;
    if (this.phase === 'refilling') {
      min = Math.min(min, Math.max(0, BOARD_REFILL_MS - this.refillElapsedMs));
    }
    if (this.activeBuffs.freezeMs > 0) min = Math.min(min, this.activeBuffs.freezeMs);
    if (this.activeBuffs.rainbowMs > 0) min = Math.min(min, this.activeBuffs.rainbowMs);
    for (const id of Object.keys(this.itemCooldowns)) {
      if (this.itemCooldowns[id] > 0) min = Math.min(min, this.itemCooldowns[id]);
    }
    if (this.phase === 'playing' && this.boardKind === 'normal') {
      const trait = getMonsterTrait(this.monster.id);
      if (trait?.getNextTimerMs) {
        min = Math.min(min, trait.getNextTimerMs(this, this.activeBuffs.freezeMs > 0));
      }
    }
    return min;
  }

  hasActiveTimer() {
    return Number.isFinite(this.getNextTimerRemainingMs());
  }

  resetMistakeCooldown() {
    this.lastMistakeIndex = null;
    this.lastMistakeAtMs = -Infinity;
  }

  resetLastEvent() {
    this.lastSelectedIndex = null;
    this.lastClearedIndices = [];
    this.lastCoinDelta = 0;
    this.lastDamage = 0;
    this.lastDefeatBonus = 0;
    this.lastDefeated = null;
    this.lastBountyRecovered = 0;
    this.lastShieldDamage = 0;
    this.lastCoreHit = null;
    this.lastItemUsed = null;
    this.lastTraitEvent = null;
  }

  clearDuel(revertBubble = true) {
    if (revertBubble && this.duel.active && this.duel.bubbleIndex !== null) {
      const duelBubble = this.bubbles[this.duel.bubbleIndex];
      if (duelBubble && !duelBubble.cleared && duelBubble.kind === 'prism-core') {
        const iceRow = duelBubble.traitState?.iceRow;
        duelBubble.kind = 'target';
        duelBubble.traitState = iceRow !== undefined ? { iceRow } : null;
      }
    }
    this.duel = createEmptyDuel();
  }

  start() {
    this.coins = 0;
    this.combo = 0;
    this.defeatedMonsters = 0;
    this.monsterIndex = 1;
    this.monster = pickNextMonster(this.random);
    this.monsterMaxHp = getMonsterMaxHp(this.monsterIndex);
    this.monsterHp = this.monsterMaxHp;
    this.monsterShield = 0;
    this.monsterBounty = 0;
    this.board = 0;
    this.activeBuffs = createInitialBuffs();
    this.itemCooldowns = createEmptyCooldowns();
    this.traitMeta = null;
    this.loadBoard({ frenzy: false });
    return this.update('start');
  }

  restart() {
    return this.start();
  }

  wipeInk(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index)) return this.update('none');
    const bubble = this.bubbles[index];
    if (!bubble || bubble.cleared || !bubble.inked) return this.update('none');

    this.resetMistakeCooldown();
    this.resetLastEvent();
    this.lastSelectedIndex = index;

    const trait = getMonsterTrait(this.monster.id);
    if (trait?.onWipe) {
      const result = trait.onWipe(this, bubble);
      if (result?.handled) {
        return this.update(result.effect ?? 'ink-wipe', index);
      }
    }

    bubble.inked = false;
    if (bubble.isTarget && !bubble.cleared) {
      bubble.traitState = { ...(bubble.traitState ?? {}), inkBonus: true };
    }
    return this.update('ink-wipe', index);
  }

  select(index, options = {}) {
    if (this.phase !== 'playing') return this.update('none');
    if (!Number.isInteger(index)) return this.update('none');
    const bubble = this.bubbles[index];
    if (!bubble || bubble.cleared) return this.update('none');

    if (bubble.inked) {
      return this.wipeInk(index);
    }

    if (!bubble.isTarget) {
      const now = this.nowMs();
      if (this.lastMistakeIndex === index && now - this.lastMistakeAtMs < MISTAKE_COOLDOWN_MS) {
        return this.update('none');
      }
      this.lastMistakeIndex = index;
      this.lastMistakeAtMs = now;
      this.resetLastEvent();
      this.lastSelectedIndex = index;
      this.combo = 0;
      const previousCoins = this.coins;
      this.coins = Math.max(0, this.coins - MISTAKE_PENALTY);
      this.lastCoinDelta = this.coins - previousCoins;
      return this.update('mistake', index);
    }

    this.resetMistakeCooldown();
    this.resetLastEvent();
    this.lastSelectedIndex = index;

    const isFrenzy = this.boardKind === 'frenzy';
    const trait = isFrenzy ? null : getMonsterTrait(this.monster.id);
    const traitOutcome = trait?.onSelect ? trait.onSelect(this, bubble, options) : null;

    if (traitOutcome?.handled) {
      if (traitOutcome.clearedIndices) {
        this.lastClearedIndices = [...traitOutcome.clearedIndices];
      }
      if (traitOutcome.dealDamageAndCoins) {
        this.combo += 1;
        const base = pointsForCombo(this.combo);
        const dmgMult = this.getActiveDamageMultiplier();
        const damage = this.computeMonsterDamage(base, dmgMult, false);
        this.coins += base;
        this.lastCoinDelta = base;
        this.lastDamage = damage;
        this.applyMonsterDamage(damage);
        if (this.monsterHp === 0) {
          this.resolveMonsterDefeat();
          return this.update('monster-defeated', index);
        }
      }
      return this.update(traitOutcome.effect ?? 'none', index);
    }

    const popResult = this.popTargetBubble(bubble, traitOutcome, options);
    let totalCleared = popResult.clearedIndices;
    let totalCoinDelta = popResult.coinDelta;
    let totalDamage = popResult.damage;
    let effect = popResult.effect;
    let traitEvent = popResult.traitEvent;

    if (this.activeBuffs.rainbowMs > 0 && !options.isSplash) {
      const splash = this.applyRainbowSplash(bubble, isFrenzy, trait);
      totalCleared = [...totalCleared, ...splash.clearedIndices];
      totalCoinDelta += splash.coinDelta;
      totalDamage += splash.damage;
      if (splash.traitEvent && !traitEvent) {
        traitEvent = splash.traitEvent;
        effect = 'trait-crit';
      }
    }

    this.lastClearedIndices = totalCleared;
    this.lastCoinDelta = totalCoinDelta;
    this.lastDamage = totalDamage;
    if (traitEvent) {
      this.lastTraitEvent = traitEvent;
    }

    if (this.monsterHp === 0) {
      this.resolveMonsterDefeat();
      return this.update('monster-defeated', index);
    }

    if (this.getRemainingTargets() === 0) {
      this.clearDuel(true);
      this.beginRefill();
      return this.update(effect === 'trait-crit' ? 'board-clear' : 'board-clear', index);
    }

    return this.update(effect, index);
  }

  getActiveDamageMultiplier() {
    if (this.boardKind === 'frenzy') return 2;
    let mult = 1;
    if (this.activeBuffs.freezeMs > 0) mult *= 1.5;
    if (this.activeBuffs.rainbowMs > 0) mult *= 1.5;
    return mult;
  }

  computeMonsterDamage(base, multiplier, bypassHermitReduction) {
    const raw = Math.ceil(base * multiplier);
    if (!bypassHermitReduction && this.monster.id === 'hermit' && this.monsterShield > 0) {
      return Math.max(1, Math.ceil(raw * 0.5));
    }
    return raw;
  }

  popTargetBubble(bubble, traitOutcome = null, options = {}) {
    bubble.cleared = true;
    bubble.inked = false;
    bubble.traitState = null;

    this.combo += 1;
    const isFrenzy = this.boardKind === 'frenzy';
    const basePoints = pointsForCombo(this.combo);
    const baseCoins = isFrenzy ? FRENZY_COINS_PER_BUBBLE : basePoints;
    const damageMult = this.getActiveDamageMultiplier() * (traitOutcome?.damageMultiplier ?? 1);
    const coinMult = traitOutcome?.coinMultiplier ?? 1;
    const shatterShield = Boolean(traitOutcome?.shatterShield);
    const bonusDamage = traitOutcome?.traitEvent?.bonusDamage ?? 0;
    const bonusCoins = traitOutcome?.traitEvent?.bonusCoins ?? 0;

    let totalCleared = [bubble.index];
    if (traitOutcome?.extraCleared?.length) {
      totalCleared = totalCleared.concat(traitOutcome.extraCleared);
    }

    const hitDamage = this.computeMonsterDamage(basePoints, damageMult, shatterShield);
    const totalDamage = hitDamage + bonusDamage;
    const hitCoins = Math.round(baseCoins * coinMult);
    const totalCoins = hitCoins + bonusCoins;

    let recoveredBounty = 0;
    if (traitOutcome?.shatterShield && traitOutcome.shieldDamage > 0) {
      this.lastShieldDamage += traitOutcome.shieldDamage;
    }
    if (traitOutcome?.traitEvent?.code === 'aurora-pierce' && this.monsterBounty > 0) {
      recoveredBounty = this.monsterBounty;
      this.monsterBounty = 0;
      this.lastBountyRecovered += recoveredBounty;
    }

    this.coins += totalCoins + recoveredBounty;
    if (shatterShield) {
      this.monsterHp = Math.max(0, this.monsterHp - totalDamage);
    } else {
      this.applyMonsterDamage(totalDamage);
    }

    const effect = traitOutcome?.effect === 'trait-crit' ? 'trait-crit' : 'correct';
    const traitEvent = traitOutcome?.traitEvent ? { ...traitOutcome.traitEvent } : null;

    return {
      clearedIndices: totalCleared,
      coinDelta: totalCoins,
      damage: totalDamage,
      effect,
      traitEvent,
      extraBonusFromOptions: Boolean(options.isSplash),
    };
  }

  applyRainbowSplash(origin, isFrenzy, trait) {
    const clearedIndices = [];
    let coinDelta = 0;
    let damage = 0;
    let traitEvent = null;

    const neighbors = this.bubbles.filter((n) => (
      n.index !== origin.index
      && Math.max(Math.abs(n.row - origin.row), Math.abs(n.col - origin.col)) <= 1
    ));

    for (const neighbor of neighbors) {
      if (neighbor.cleared) continue;
      if (neighbor.inked) {
        neighbor.inked = false;
        if (neighbor.isTarget) {
          neighbor.traitState = { ...(neighbor.traitState ?? {}), inkBonus: true };
        }
      }
      if (!neighbor.isTarget || neighbor.cleared || this.monsterHp === 0) continue;
      const outcome = (!isFrenzy && trait?.onSelect)
        ? trait.onSelect(this, neighbor, { isSplash: true })
        : null;
      if (outcome?.handled) {
        if (outcome.clearedIndices) clearedIndices.push(...outcome.clearedIndices);
        continue;
      }
      const res = this.popTargetBubble(neighbor, outcome, { isSplash: true });
      clearedIndices.push(...res.clearedIndices);
      coinDelta += res.coinDelta;
      damage += res.damage;
      if (res.traitEvent && !traitEvent) traitEvent = res.traitEvent;
    }

    return { clearedIndices, coinDelta, damage, traitEvent };
  }

  useItem(itemId) {
    if (this.phase !== 'playing') return this.update('none');
    const item = getItem(itemId);
    if (!item) return this.update('none');
    if (this.coins < item.cost) return this.update('none');
    if ((this.itemCooldowns[itemId] ?? 0) > 0) return this.update('none');
    if (itemId === 'vortex' && this.getRemainingTargets() === 0) return this.update('none');

    this.coins -= item.cost;
    this.itemCooldowns[itemId] = item.cooldownMs;
    this.resetMistakeCooldown();
    this.resetLastEvent();

    if (itemId === 'freeze') {
      this.activeBuffs.freezeMs = item.durationMs;
      for (const bubble of this.bubbles) {
        if (bubble.cleared || !bubble.traitState) continue;
        if (bubble.kind === 'puffer') bubble.traitState.phase = 'golden';
        if (bubble.kind === 'clam') bubble.traitState.phase = 'open';
      }
      this.lastItemUsed = { id: item.id, name: item.name, cost: item.cost, clearedIndices: [] };
      return this.update('item-freeze');
    }

    if (itemId === 'rainbow') {
      this.activeBuffs.rainbowMs = item.durationMs;
      this.lastItemUsed = { id: item.id, name: item.name, cost: item.cost, clearedIndices: [] };
      return this.update('item-rainbow');
    }

    if (itemId === 'frenzy') {
      this.loadBoard({ frenzy: true });
      this.lastItemUsed = { id: item.id, name: item.name, cost: item.cost, clearedIndices: [] };
      return this.update('item-frenzy');
    }

    // itemId === 'vortex'
    for (const bubble of this.bubbles) {
      if (bubble.inked) {
        bubble.inked = false;
        if (bubble.isTarget && !bubble.cleared) {
          bubble.traitState = { ...(bubble.traitState ?? {}), inkBonus: true };
        }
      }
    }

    const targets = this.bubbles
      .filter((b) => b.isTarget && !b.cleared)
      .sort((a, b) => {
        const aPri = a.kind === 'weakpoint' ? 0 : 1;
        const bPri = b.kind === 'weakpoint' ? 0 : 1;
        return aPri - bPri || a.index - b.index;
      });

    const isFrenzy = this.boardKind === 'frenzy';
    const trait = isFrenzy ? null : getMonsterTrait(this.monster.id);
    const clearedIndices = [];
    let totalCoinDelta = 0;
    let totalDamage = 0;
    let lastCritEvent = null;

    for (const target of targets) {
      if (target.cleared) continue;
      const outcome = (!isFrenzy && trait?.onSelect)
        ? trait.onSelect(this, target, { isVortex: true })
        : null;
      const res = this.popTargetBubble(target, outcome, { isVortex: true });
      clearedIndices.push(...res.clearedIndices);
      totalCoinDelta += res.coinDelta;
      totalDamage += res.damage;
      if (res.traitEvent) lastCritEvent = res.traitEvent;
    }

    this.lastClearedIndices = clearedIndices;
    this.lastCoinDelta = totalCoinDelta;
    this.lastDamage = totalDamage;
    if (lastCritEvent) this.lastTraitEvent = lastCritEvent;
    this.lastItemUsed = {
      id: item.id,
      name: item.name,
      cost: item.cost,
      clearedIndices: [...clearedIndices],
    };

    if (this.monsterHp === 0) {
      this.resolveMonsterDefeat();
      return this.update('monster-defeated');
    }

    this.clearDuel(true);
    this.beginRefill();
    return this.update('item-vortex');
  }

  applyMonsterDamage(damage) {
    const shieldAbsorbed = Math.min(this.monsterShield, damage);
    this.monsterShield -= shieldAbsorbed;
    this.lastShieldDamage += shieldAbsorbed;
    const hpDamage = damage - shieldAbsorbed;
    this.monsterHp = Math.max(0, this.monsterHp - hpDamage);
  }

  resolveMonsterDefeat() {
    const defeated = this.monster;
    const remainingBounty = this.monsterBounty;
    if (remainingBounty > 0) {
      this.monsterBounty = 0;
      this.coins += remainingBounty;
      this.lastBountyRecovered += remainingBounty;
    }
    this.monsterShield = 0;
    this.lastDefeated = {
      id: defeated.id,
      name: defeated.name,
      texture: defeated.texture,
      index: this.monsterIndex,
    };
    this.lastDefeatBonus = DEFEAT_BONUS;
    this.coins += DEFEAT_BONUS;
    this.defeatedMonsters += 1;
    this.clearDuel(false);
    this.traitMeta = null;

    this.monsterIndex += 1;
    this.monster = pickNextMonster(this.random, defeated.id);
    this.monsterMaxHp = getMonsterMaxHp(this.monsterIndex);
    this.monsterHp = this.monsterMaxHp;

    if (this.getRemainingTargets() === 0) {
      this.beginRefill();
    } else if (this.boardKind === 'normal') {
      this.clearOldTraitOverlays();
      const nextTrait = getMonsterTrait(this.monster.id);
      if (nextTrait?.setupBoard) nextTrait.setupBoard(this);
    }
  }

  clearOldTraitOverlays() {
    for (const bubble of this.bubbles) {
      bubble.inked = false;
      bubble.traitState = null;
      if (bubble.cleared) continue;
      if (bubble.isTarget) {
        bubble.kind = 'target';
      } else {
        bubble.kind = 'normal';
      }
    }
    this.targetCount = this.getRemainingTargets();
  }

  shuffleUnclearedBubbles() {
    const uncleared = this.bubbles.filter((bubble) => !bubble.cleared);
    if (uncleared.length < 2) return;

    const original = uncleared.map((bubble) => ({
      isTarget: bubble.isTarget,
      kind: bubble.kind,
      inked: bubble.inked,
      traitState: bubble.traitState,
    }));
    const distinct = new Set(original.map(payloadKey)).size;
    const shuffled = [...original];

    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(clampedRoll(this.random) * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const unchanged = shuffled.every((payload, idx) => payloadKey(payload) === payloadKey(original[idx]));
    if (distinct >= 2 && unchanged) {
      shuffled.push(shuffled.shift());
    }

    uncleared.forEach((bubble, idx) => {
      bubble.isTarget = shuffled[idx].isTarget;
      bubble.kind = shuffled[idx].kind;
      bubble.inked = shuffled[idx].inked;
      bubble.traitState = shuffled[idx].traitState;
    });
  }

  advanceClock(milliseconds) {
    const elapsed = Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
    const current = this.clock();
    let wallDelta = 0;
    if (Number.isFinite(current)) {
      if (this.lastClockMs !== null) wallDelta = Math.max(0, current - this.lastClockMs);
      this.lastClockMs = current;
    }
    this.virtualClockOffsetMs += Math.max(0, elapsed - wallDelta);
    return elapsed;
  }

  advanceTime(milliseconds, shouldAdvanceClock = true) {
    const elapsed = shouldAdvanceClock
      ? this.advanceClock(milliseconds)
      : (Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0);

    const prevFreezeMs = this.activeBuffs.freezeMs;
    const prevRainbowMs = this.activeBuffs.rainbowMs;
    if (elapsed > 0) {
      this.activeBuffs.freezeMs = Math.max(0, this.activeBuffs.freezeMs - elapsed);
      this.activeBuffs.rainbowMs = Math.max(0, this.activeBuffs.rainbowMs - elapsed);
      for (const id of Object.keys(this.itemCooldowns)) {
        this.itemCooldowns[id] = Math.max(0, this.itemCooldowns[id] - elapsed);
      }
    }

    if (this.phase === 'refilling') {
      this.refillElapsedMs += elapsed;
      if (this.refillElapsedMs < BOARD_REFILL_MS) return this.update('none');
      this.loadBoard({ frenzy: false });
      return this.update('next-board');
    }

    if (this.phase === 'playing' && this.boardKind === 'normal') {
      const trait = getMonsterTrait(this.monster.id);
      if (trait?.onTick) {
        const frozenNow = prevFreezeMs > 0 && elapsed <= prevFreezeMs;
        const unfrozenElapsed = prevFreezeMs > 0 ? Math.max(0, elapsed - prevFreezeMs) : elapsed;
        const result = frozenNow
          ? trait.onTick(this, 0, true)
          : trait.onTick(this, unfrozenElapsed, false);
        if (result?.effect && result.effect !== 'none') {
          return this.update(result.effect);
        }
        if (result?.changed) {
          return this.update('none');
        }
      }
    }

    if ((prevFreezeMs > 0 && this.activeBuffs.freezeMs === 0)
      || (prevRainbowMs > 0 && this.activeBuffs.rainbowMs === 0)) {
      return this.update('none');
    }

    return this.update('none');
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
    const visibleTargetIndices = this.getVisibleTargetIndices();
    return {
      phase: this.phase,
      coins: this.coins,
      combo: this.combo,
      defeatedMonsters: this.defeatedMonsters,
      monsterIndex: this.monsterIndex,
      monsterId: this.monster.id,
      monsterName: this.monster.name,
      monsterTexture: this.monster.texture,
      monsterVfxTexture: this.monster.vfxTexture,
      traitId: this.monster.traitId,
      traitName: this.monster.traitName,
      traitSummary: this.monster.traitSummary,
      monsterHp: this.monsterHp,
      monsterMaxHp: this.monsterMaxHp,
      monsterShield: this.monsterShield,
      monsterBounty: this.monsterBounty,
      rows: this.bubbles.length > 0 ? BOARD_ROWS : 0,
      cols: this.bubbles.length > 0 ? BOARD_COLS : 0,
      board: this.board,
      boardKind: this.boardKind,
      activeBuffs: {
        freezeMs: this.activeBuffs.freezeMs,
        rainbowMs: this.activeBuffs.rainbowMs,
      },
      itemCooldowns: { ...this.itemCooldowns },
      items: ITEM_LIST.map((item) => ({
        ...item,
        affordable: this.coins >= item.cost,
        remainingCooldownMs: this.itemCooldowns[item.id] ?? 0,
        activeMs: item.id === 'freeze'
          ? this.activeBuffs.freezeMs
          : (item.id === 'rainbow' ? this.activeBuffs.rainbowMs : 0),
      })),
      duel: {
        active: this.duel.active,
        monsterId: this.duel.monsterId,
        bubbleIndex: this.duel.bubbleIndex,
        remainingMs: this.duel.remainingMs,
        durationMs: DUEL_WINDOW_MS,
        hitsRequired: this.duel.hitsRequired,
        hitsRemaining: this.duel.hitsRemaining,
      },
      bubbles: this.bubbles.map((bubble) => ({
        index: bubble.index,
        row: bubble.row,
        col: bubble.col,
        isTarget: bubble.isTarget,
        kind: bubble.kind,
        inked: bubble.inked,
        cleared: bubble.cleared,
        traitState: bubble.traitState ? { ...bubble.traitState } : null,
      })),
      visibleTargetIndices,
      remainingTargets: visibleTargetIndices.length,
      targetCount: this.targetCount,
      lastSelectedIndex: this.lastSelectedIndex,
      lastClearedIndices: [...this.lastClearedIndices],
      lastCoinDelta: this.lastCoinDelta,
      lastDamage: this.lastDamage,
      lastDefeatBonus: this.lastDefeatBonus,
      lastDefeated: this.lastDefeated ? { ...this.lastDefeated } : null,
      lastBountyRecovered: this.lastBountyRecovered,
      lastShieldDamage: this.lastShieldDamage,
      lastCoreHit: this.lastCoreHit ? { ...this.lastCoreHit } : null,
      lastItemUsed: this.lastItemUsed
        ? { ...this.lastItemUsed, clearedIndices: [...this.lastItemUsed.clearedIndices] }
        : null,
      lastTraitEvent: this.lastTraitEvent
        ? { ...this.lastTraitEvent, indices: [...this.lastTraitEvent.indices] }
        : null,
      refillElapsedMs: this.refillElapsedMs,
      refillDurationMs: BOARD_REFILL_MS,
    };
  }

  loadBoard(options = {}) {
    this.board += 1;
    const frenzy = Boolean(options.frenzy);
    const config = createLevelConfig(this.monsterIndex, this.random, { board: this.board, frenzy });
    this.boardKind = config.boardKind;
    this.targetCount = config.targetCount;
    this.bubbles = createBubbles(config, this.random).map(normalizeBubble);
    this.clearDuel(false);
    this.traitMeta = null;
    this.refillElapsedMs = 0;
    this.resetLastEvent();
    this.resetMistakeCooldown();
    this.phase = 'playing';
    if (this.boardKind === 'normal') {
      const trait = getMonsterTrait(this.monster.id);
      if (trait?.setupBoard) trait.setupBoard(this);
    }
  }

  beginRefill() {
    this.phase = 'refilling';
    this.refillElapsedMs = 0;
  }

  update(effect = 'none', effectIndex) {
    return { snapshot: this.getSnapshot(), effect, effectIndex };
  }
}
