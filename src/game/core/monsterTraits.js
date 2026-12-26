import { BOARD_COLS, BOARD_ROWS, clampedRoll } from './level.js';

export const OUTER_BORDER_RING = Object.freeze([0, 1, 2, 3, 7, 11, 15, 14, 13, 12, 8, 4]);
export const JELLY_MINI_DEADLINE_MS = 2200;
export const ANGLER_SWAP_INTERVAL_MS = 1800;
export const HERMIT_WEAKPOINT_INTERVAL_MS = 2000;
export const MANTA_CHAIN_WINDOW_MS = 900;
export const PUFFER_CYCLE_MS = 2400;
export const PUFFER_GOLDEN_START_MS = 900;
export const PUFFER_OVER_START_MS = 1750;
export const CLAM_CYCLE_MS = 2700;
export const CLAM_OPEN_END_MS = 1600;
export const CLAM_STAGGER_MS = 1350;
export const CLAM_PRY_MS = 650;
export const SHARK_STEP_MS = 1100;
export const SHARK_MAX_STEPS = 6;
export const TWIN_RESONANCE_MS = 1800;
export const ICE_CORE_WINDOW_MS = 2800;
export const ICE_CORE_HITS = 3;
export const MONSTER_SHIELD_CAP = 40;

function pickIndex(length, random) {
  return Math.floor(clampedRoll(random) * length);
}

function manhattan(a, b) {
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
}

function isOrthogonal(a, b) {
  return manhattan(a, b) === 1;
}

function getTargets(session, pred) {
  return session.bubbles.filter((b) => b.isTarget && !b.cleared && (!pred || pred(b)));
}

function getNormals(session, pred) {
  return session.bubbles.filter((b) => !b.isTarget && !b.cleared && (!pred || pred(b)));
}

function swapBubbleContents(a, b) {
  const prevA = {
    isTarget: a.isTarget,
    kind: a.kind,
    inked: a.inked,
    traitState: a.traitState,
  };
  a.isTarget = b.isTarget;
  a.kind = b.kind;
  a.inked = b.inked;
  a.traitState = b.traitState;

  b.isTarget = prevA.isTarget;
  b.kind = prevA.kind;
  b.inked = prevA.inked;
  b.traitState = prevA.traitState;
}

function pufferPhaseForMs(cycleMs) {
  if (cycleMs < PUFFER_GOLDEN_START_MS) return 'small';
  if (cycleMs < PUFFER_OVER_START_MS) return 'golden';
  return 'over';
}

function pufferNextBoundaryMs(cycleMs) {
  if (cycleMs < PUFFER_GOLDEN_START_MS) return PUFFER_GOLDEN_START_MS - cycleMs;
  if (cycleMs < PUFFER_OVER_START_MS) return PUFFER_OVER_START_MS - cycleMs;
  return Math.max(0, PUFFER_CYCLE_MS - cycleMs);
}

function clamPhaseForMs(cycleMs, priedMs) {
  if (priedMs > 0 || cycleMs < CLAM_OPEN_END_MS) return 'open';
  return 'closed';
}

function clamNextBoundaryMs(cycleMs, priedMs) {
  let next = cycleMs < CLAM_OPEN_END_MS
    ? CLAM_OPEN_END_MS - cycleMs
    : Math.max(0, CLAM_CYCLE_MS - cycleMs);
  if (priedMs > 0) next = Math.min(next, priedMs);
  return Math.max(0, next);
}

function findThreeCellPaths(bubbles) {
  const paths = [];
  for (let i = 0; i < bubbles.length; i += 1) {
    const a = bubbles[i];
    const neighborsA = bubbles.filter((n) => isOrthogonal(a, n));
    for (const b of neighborsA) {
      const neighborsB = bubbles.filter((n) => n.index !== a.index && isOrthogonal(b, n));
      for (const c of neighborsB) {
        paths.push([a, b, c]);
      }
    }
  }
  return paths;
}

function pickRandomTarget(candidates, random) {
  if (candidates.length === 0) return null;
  return candidates[pickIndex(candidates.length, random)];
}

export const MONSTER_TRAITS = Object.freeze({
  jelly: {
    id: 'split-pop',
    setupBoard(session) {
      const targets = getTargets(session, (b) => b.kind === 'target');
      const count = Math.min(2, targets.length);
      for (let i = 0; i < count; i += 1) {
        const bubble = targets[i];
        bubble.kind = 'giant';
        bubble.traitState = { splitGroup: i + 1, stage: 'giant' };
      }
    },
    onTick(session, elapsedMs, frozen) {
      if (frozen) return { changed: false, effect: 'none' };
      let changed = false;
      for (const bubble of session.bubbles) {
        if (bubble.cleared || bubble.kind !== 'mini' || !bubble.traitState) continue;
        const prev = bubble.traitState.miniDeadlineMs ?? 0;
        if (prev <= 0) continue;
        const next = Math.max(0, prev - elapsedMs);
        bubble.traitState.miniDeadlineMs = next;
        if (next === 0) changed = true;
      }
      return { changed, effect: 'none' };
    },
    getNextTimerMs(session, frozen) {
      if (frozen) return Infinity;
      let min = Infinity;
      for (const bubble of session.bubbles) {
        if (bubble.cleared || bubble.kind !== 'mini' || !bubble.traitState) continue;
        if (bubble.traitState.miniDeadlineMs > 0) {
          min = Math.min(min, bubble.traitState.miniDeadlineMs);
        }
      }
      return min;
    },
    onSelect(session, bubble, options = {}) {
      if (bubble.kind === 'giant') {
        const splitGroup = bubble.traitState?.splitGroup ?? 1;
        if (options.isVortex || options.isSplash) {
          return { handled: false };
        }
        const candidates = session.bubbles
          .filter((b) => b.index !== bubble.index && (!b.isTarget || b.cleared))
          .sort((a, b) => {
            const aClearedRank = a.cleared ? 1 : 0;
            const bClearedRank = b.cleared ? 1 : 0;
            if (aClearedRank !== bClearedRank) return aClearedRank - bClearedRank;
            const distDiff = manhattan(a, bubble) - manhattan(b, bubble);
            return distDiff !== 0 ? distDiff : a.index - b.index;
          })
          .slice(0, 2);

        for (const slot of candidates) {
          slot.isTarget = true;
          slot.cleared = false;
          slot.kind = 'mini';
          slot.inked = false;
          slot.traitState = {
            splitGroup,
            stage: 'mini',
            miniDeadlineMs: JELLY_MINI_DEADLINE_MS,
          };
        }
        session.targetCount += candidates.length;
        return {
          handled: false,
          spawnedIndices: candidates.map((s) => s.index),
        };
      }

      if (bubble.kind === 'mini') {
        const splitGroup = bubble.traitState?.splitGroup;
        const deadlineMs = bubble.traitState?.miniDeadlineMs ?? 0;
        const siblingAlive = session.bubbles.some(
          (b) => !b.cleared && b.index !== bubble.index && b.kind === 'mini' && b.traitState?.splitGroup === splitGroup,
        );
        if (!siblingAlive && deadlineMs > 0) {
          return {
            handled: false,
            effect: 'trait-crit',
            traitEvent: {
              code: 'double-split',
              label: '双弹连爆',
              monsterId: 'jelly',
              bonusDamage: 25,
              bonusCoins: 20,
              indices: [bubble.index],
              rowIndex: null,
            },
          };
        }
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  angler: {
    id: 'lantern-swap',
    setupBoard(session) {
      const targets = getTargets(session, (b) => b.kind === 'target');
      if (targets.length === 0) return;
      const lantern = targets[0];
      lantern.kind = 'lantern';
      lantern.traitState = { swapTimerMs: ANGLER_SWAP_INTERVAL_MS, role: 'lantern' };
      const decoyCount = Math.min(2, Math.max(0, targets.length - 1));
      for (let i = 0; i < decoyCount; i += 1) {
        const decoy = targets[i + 1];
        decoy.kind = 'decoy';
        decoy.traitState = { swapTimerMs: ANGLER_SWAP_INTERVAL_MS, role: 'decoy' };
      }
    },
    onTick(session, elapsedMs, frozen) {
      if (frozen) return { changed: false, effect: 'none' };
      const lantern = session.bubbles.find((b) => !b.cleared && b.kind === 'lantern');
      if (!lantern || !lantern.traitState) return { changed: false, effect: 'none' };

      const nextTimer = lantern.traitState.swapTimerMs - elapsedMs;
      if (nextTimer > 0) {
        for (const b of session.bubbles) {
          if (!b.cleared && (b.kind === 'lantern' || b.kind === 'decoy') && b.traitState) {
            b.traitState.swapTimerMs = nextTimer;
          }
        }
        return { changed: false, effect: 'none' };
      }

      const pool = getTargets(session);
      if (pool.length >= 2) {
        const originalKinds = pool.map((b) => b.kind);
        const originals = pool.map((b) => ({
          isTarget: b.isTarget,
          kind: b.kind,
          inked: b.inked,
          traitState: b.traitState,
        }));
        const shuffled = [...originals];
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
          const j = pickIndex(i + 1, session.random);
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        const lanternBefore = originalKinds.indexOf('lantern');
        if (shuffled[lanternBefore]?.kind === 'lantern') {
          shuffled.push(shuffled.shift());
        }
        pool.forEach((b, idx) => {
          b.isTarget = shuffled[idx].isTarget;
          b.kind = shuffled[idx].kind;
          b.inked = shuffled[idx].inked;
          b.traitState = shuffled[idx].traitState;
        });
      }

      for (const b of session.bubbles) {
        if (!b.cleared && (b.kind === 'lantern' || b.kind === 'decoy') && b.traitState) {
          b.traitState.swapTimerMs = ANGLER_SWAP_INTERVAL_MS;
        }
      }
      return { changed: true, effect: 'none' };
    },
    getNextTimerMs(session, frozen) {
      if (frozen) return Infinity;
      const lantern = session.bubbles.find((b) => !b.cleared && b.kind === 'lantern');
      return lantern?.traitState ? Math.max(0, lantern.traitState.swapTimerMs) : Infinity;
    },
    onSelect(session, bubble, options = {}) {
      if (bubble.kind === 'decoy' && !options.isVortex) {
        bubble.cleared = true;
        bubble.inked = false;
        bubble.traitState = null;
        return {
          handled: true,
          effect: 'decoy-pop',
          clearedIndices: [bubble.index],
          noPenalty: true,
        };
      }
      if (bubble.kind === 'lantern') {
        const decoys = session.bubbles.filter((b) => !b.cleared && b.kind === 'decoy' && b.index !== bubble.index);
        for (const decoy of decoys) {
          decoy.cleared = true;
          decoy.inked = false;
          decoy.traitState = null;
        }
        const extraCleared = decoys.map((d) => d.index);
        return {
          handled: false,
          effect: 'trait-crit',
          extraCleared,
          traitEvent: {
            code: 'truth-reveal',
            label: '破幻暴击',
            monsterId: 'angler',
            bonusDamage: 35,
            bonusCoins: 25,
            indices: [bubble.index, ...extraCleared],
            rowIndex: null,
          },
        };
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  hermit: {
    id: 'shell-weakpoint',
    setupBoard(session) {
      session.monsterShield = MONSTER_SHIELD_CAP;
      let chosen = OUTER_BORDER_RING
        .map((idx) => session.bubbles[idx])
        .find((b) => b && b.isTarget && !b.cleared && b.kind === 'target');
      if (!chosen) {
        const borderNormal = OUTER_BORDER_RING
          .map((idx) => session.bubbles[idx])
          .find((b) => b && !b.cleared && !b.isTarget);
        const anyTarget = getTargets(session, (b) => b.kind === 'target')[0];
        if (borderNormal && anyTarget) {
          swapBubbleContents(borderNormal, anyTarget);
          chosen = borderNormal;
        } else {
          chosen = anyTarget;
        }
      }
      if (!chosen) return;
      const ringPos = OUTER_BORDER_RING.indexOf(chosen.index);
      chosen.kind = 'weakpoint';
      chosen.traitState = {
        ringPos: ringPos >= 0 ? ringPos : 0,
        moveTimerMs: HERMIT_WEAKPOINT_INTERVAL_MS,
      };
    },
    onTick(session, elapsedMs, frozen) {
      if (frozen) return { changed: false, effect: 'none' };
      const wp = session.bubbles.find((b) => !b.cleared && b.kind === 'weakpoint');
      if (!wp || !wp.traitState) return { changed: false, effect: 'none' };

      const nextTimer = wp.traitState.moveTimerMs - elapsedMs;
      if (nextTimer > 0) {
        wp.traitState.moveTimerMs = nextTimer;
        return { changed: false, effect: 'none' };
      }

      const startPos = OUTER_BORDER_RING.indexOf(wp.index);
      const basePos = startPos >= 0 ? startPos : (wp.traitState.ringPos ?? 0);
      let moved = false;
      for (let step = 1; step < OUTER_BORDER_RING.length; step += 1) {
        const nextRingPos = (basePos + step) % OUTER_BORDER_RING.length;
        const nextBubble = session.bubbles[OUTER_BORDER_RING[nextRingPos]];
        if (!nextBubble || nextBubble.cleared) continue;
        wp.traitState.ringPos = nextRingPos;
        wp.traitState.moveTimerMs = HERMIT_WEAKPOINT_INTERVAL_MS;
        swapBubbleContents(wp, nextBubble);
        moved = true;
        break;
      }
      if (!moved) {
        wp.traitState.moveTimerMs = HERMIT_WEAKPOINT_INTERVAL_MS;
      }
      return { changed: moved, effect: 'none' };
    },
    getNextTimerMs(session, frozen) {
      if (frozen) return Infinity;
      const wp = session.bubbles.find((b) => !b.cleared && b.kind === 'weakpoint');
      return wp?.traitState ? Math.max(0, wp.traitState.moveTimerMs) : Infinity;
    },
    onSelect(session, bubble) {
      if (bubble.kind === 'weakpoint') {
        const shattered = session.monsterShield;
        session.monsterShield = 0;
        return {
          handled: false,
          effect: 'trait-crit',
          shatterShield: true,
          shieldDamage: shattered,
          traitEvent: {
            code: 'shell-shatter',
            label: '碎壳破甲',
            monsterId: 'hermit',
            bonusDamage: 30,
            bonusCoins: 25,
            indices: [bubble.index],
            rowIndex: null,
          },
        };
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  manta: {
    id: 'stream-chain',
    setupBoard(session) {
      session.traitMeta = { streamCount: 0, lastStreamAtMs: -Infinity, chainGroup: 1 };
      const paths = findThreeCellPaths(session.bubbles);
      let bestScore = -1;
      let bestPaths = [];
      for (const path of paths) {
        const score = path.reduce((acc, b) => acc + (b.isTarget && !b.cleared ? 1 : 0), 0);
        if (score > bestScore) {
          bestScore = score;
          bestPaths = [path];
        } else if (score === bestScore) {
          bestPaths.push(path);
        }
      }
      const chosenPath = bestPaths[pickIndex(bestPaths.length, session.random)];
      if (!chosenPath) return;

      const pathIndices = new Set(chosenPath.map((b) => b.index));
      const spareTargets = getTargets(session, (b) => !pathIndices.has(b.index));
      for (const cell of chosenPath) {
        if (!cell.isTarget && spareTargets.length > 0) {
          const spare = spareTargets.pop();
          swapBubbleContents(cell, spare);
        }
        cell.isTarget = true;
        cell.cleared = false;
        cell.kind = 'stream';
      }
      chosenPath.forEach((cell, idx) => {
        cell.traitState = { order: idx + 1, chainGroup: 1 };
      });
      session.targetCount = session.getRemainingTargets();
    },
    onTick() {
      return { changed: false, effect: 'none' };
    },
    getNextTimerMs() {
      return Infinity;
    },
    onSelect(session, bubble, options = {}) {
      if (bubble.kind !== 'stream') return { handled: false };
      const meta = session.traitMeta ?? { streamCount: 0, lastStreamAtMs: -Infinity, chainGroup: 1 };
      const now = session.nowMs();
      const withinWindow = (now - meta.lastStreamAtMs) <= MANTA_CHAIN_WINDOW_MS;
      const frozen = session.activeBuffs.freezeMs > 0;
      const continues = meta.streamCount > 0 && (options.isSwipe || options.isVortex || frozen || withinWindow);
      const nextCount = continues ? meta.streamCount + 1 : 1;
      meta.streamCount = nextCount;
      meta.lastStreamAtMs = now;
      session.traitMeta = meta;

      if (nextCount >= 3) {
        meta.streamCount = 0;
        meta.lastStreamAtMs = -Infinity;
        const extras = getTargets(session, (b) => b.index !== bubble.index && b.kind !== 'stream');
        const fallbackExtras = extras.length > 0 ? extras : getTargets(session, (b) => b.index !== bubble.index);
        const picked = pickRandomTarget(fallbackExtras, session.random);
        const extraCleared = [];
        if (picked) {
          picked.cleared = true;
          picked.inked = false;
          picked.traitState = null;
          extraCleared.push(picked.index);
        }
        return {
          handled: false,
          effect: 'trait-crit',
          extraCleared,
          traitEvent: {
            code: 'tide-surge',
            label: '洋流冲击',
            monsterId: 'manta',
            bonusDamage: 45,
            bonusCoins: 30,
            indices: [bubble.index, ...extraCleared],
            rowIndex: null,
          },
        };
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  puffer: {
    id: 'breath-timing',
    setupBoard(session) {
      const targets = getTargets(session, (b) => b.kind === 'target');
      const count = Math.min(2, targets.length);
      const frozen = session.activeBuffs.freezeMs > 0;
      for (let i = 0; i < count; i += 1) {
        targets[i].kind = 'puffer';
        targets[i].traitState = {
          cycleMs: 0,
          phase: frozen ? 'golden' : 'small',
        };
      }
    },
    onTick(session, elapsedMs, frozen) {
      const puffers = session.bubbles.filter((b) => !b.cleared && b.kind === 'puffer');
      if (puffers.length === 0) return { changed: false, effect: 'none' };
      if (frozen) {
        let locked = false;
        for (const p of puffers) {
          if (p.traitState && p.traitState.phase !== 'golden') {
            p.traitState.phase = 'golden';
            locked = true;
          }
        }
        return { changed: locked, effect: 'none' };
      }

      let changed = false;
      let overInflated = false;
      for (const p of puffers) {
        if (!p.traitState) continue;
        p.traitState.cycleMs += elapsedMs;
        if (p.traitState.cycleMs >= PUFFER_CYCLE_MS) {
          overInflated = true;
        } else {
          const nextPhase = pufferPhaseForMs(p.traitState.cycleMs);
          if (nextPhase !== p.traitState.phase) {
            p.traitState.phase = nextPhase;
            changed = true;
          }
        }
      }

      if (overInflated) {
        const pufferIndices = puffers.map((p) => p.index);
        for (const p of puffers) {
          p.traitState.cycleMs = 0;
          p.traitState.phase = 'small';
        }
        const stolen = Math.min(session.coins, 10);
        session.coins -= stolen;
        session.lastCoinDelta = stolen > 0 ? -stolen : 0;
        session.monsterBounty += stolen;
        session.shuffleUnclearedBubbles();
        const traitEvent = {
          code: 'over-inflate',
          label: '鼓气失控',
          monsterId: 'puffer',
          bonusDamage: 0,
          bonusCoins: -stolen,
          indices: pufferIndices,
          rowIndex: null,
        };
        session.lastTraitEvent = traitEvent;
        return { changed: true, effect: 'monster-attack', traitEvent };
      }

      return { changed, effect: 'none' };
    },
    getNextTimerMs(session, frozen) {
      if (frozen) return Infinity;
      let min = Infinity;
      for (const b of session.bubbles) {
        if (b.cleared || b.kind !== 'puffer' || !b.traitState) continue;
        min = Math.min(min, pufferNextBoundaryMs(b.traitState.cycleMs));
      }
      return min;
    },
    onSelect(session, bubble) {
      if (bubble.kind !== 'puffer') return { handled: false };
      const phase = session.activeBuffs.freezeMs > 0 ? 'golden' : bubble.traitState?.phase;
      if (phase === 'golden') {
        const remaining = getTargets(session, (b) => b.index !== bubble.index);
        remaining.sort((a, b) => manhattan(a, bubble) - manhattan(b, bubble) || a.index - b.index);
        const adjacent = remaining[0] ?? null;
        const extraCleared = [];
        if (adjacent) {
          adjacent.cleared = true;
          adjacent.inked = false;
          adjacent.traitState = null;
          extraCleared.push(adjacent.index);
        }
        return {
          handled: false,
          effect: 'trait-crit',
          extraCleared,
          traitEvent: {
            code: 'peak-pop',
            label: '极限泄气',
            monsterId: 'puffer',
            bonusDamage: 35,
            bonusCoins: 25,
            indices: [bubble.index, ...extraCleared],
            rowIndex: null,
          },
        };
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  octo: {
    id: 'ink-wipe',
    setupBoard(session) {
      let bestScore = -1;
      let bestBlocks = [];
      for (let r = 0; r <= BOARD_ROWS - 2; r += 1) {
        for (let c = 0; c <= BOARD_COLS - 2; c += 1) {
          const cells = [
            session.bubbles[r * BOARD_COLS + c],
            session.bubbles[r * BOARD_COLS + c + 1],
            session.bubbles[(r + 1) * BOARD_COLS + c],
            session.bubbles[(r + 1) * BOARD_COLS + c + 1],
          ];
          const score = cells.reduce((acc, b) => acc + (b.isTarget && !b.cleared ? 1 : 0), 0);
          if (score > bestScore) {
            bestScore = score;
            bestBlocks = [cells];
          } else if (score === bestScore) {
            bestBlocks.push(cells);
          }
        }
      }
      const chosen = bestBlocks[pickIndex(bestBlocks.length, session.random)];
      if (!chosen) return;
      for (const cell of chosen) {
        cell.inked = true;
      }
    },
    onTick() {
      return { changed: false, effect: 'none' };
    },
    getNextTimerMs() {
      return Infinity;
    },
    onWipe(session, bubble) {
      if (!bubble.inked) return null;
      bubble.inked = false;
      if (bubble.isTarget && !bubble.cleared) {
        bubble.traitState = { ...(bubble.traitState ?? {}), inkBonus: true };
      }
      return {
        handled: true,
        effect: 'ink-wipe',
      };
    },
    onSelect(session, bubble) {
      if (bubble.traitState?.inkBonus) {
        return {
          handled: false,
          effect: 'trait-crit',
          traitEvent: {
            code: 'ink-clean',
            label: '净墨加倍',
            monsterId: 'octo',
            bonusDamage: 15,
            bonusCoins: 15,
            indices: [bubble.index],
            rowIndex: null,
          },
        };
      }
      return { handled: false };
    },
  },

  clam: {
    id: 'pearl-timing',
    setupBoard(session) {
      const targets = getTargets(session, (b) => b.kind === 'target');
      const count = Math.min(2, targets.length);
      const frozen = session.activeBuffs.freezeMs > 0;
      for (let i = 0; i < count; i += 1) {
        const cycleMs = (i * CLAM_STAGGER_MS) % CLAM_CYCLE_MS;
        targets[i].kind = 'clam';
        targets[i].traitState = {
          cycleMs,
          priedMs: 0,
          phase: frozen ? 'open' : clamPhaseForMs(cycleMs, 0),
        };
      }
    },
    onTick(session, elapsedMs, frozen) {
      const clams = session.bubbles.filter((b) => !b.cleared && b.kind === 'clam');
      if (clams.length === 0) return { changed: false, effect: 'none' };
      if (frozen) {
        let locked = false;
        for (const c of clams) {
          if (c.traitState && c.traitState.phase !== 'open') {
            c.traitState.phase = 'open';
            locked = true;
          }
        }
        return { changed: locked, effect: 'none' };
      }

      let changed = false;
      for (const c of clams) {
        if (!c.traitState) continue;
        c.traitState.cycleMs = (c.traitState.cycleMs + elapsedMs) % CLAM_CYCLE_MS;
        if (c.traitState.priedMs > 0) {
          c.traitState.priedMs = Math.max(0, c.traitState.priedMs - elapsedMs);
        }
        const nextPhase = clamPhaseForMs(c.traitState.cycleMs, c.traitState.priedMs);
        if (nextPhase !== c.traitState.phase) {
          c.traitState.phase = nextPhase;
          changed = true;
        }
      }
      return { changed, effect: 'none' };
    },
    getNextTimerMs(session, frozen) {
      if (frozen) return Infinity;
      let min = Infinity;
      for (const b of session.bubbles) {
        if (b.cleared || b.kind !== 'clam' || !b.traitState) continue;
        min = Math.min(min, clamNextBoundaryMs(b.traitState.cycleMs, b.traitState.priedMs));
      }
      return min;
    },
    onSelect(session, bubble, options = {}) {
      if (bubble.kind !== 'clam') return { handled: false };
      const frozen = session.activeBuffs.freezeMs > 0;
      const phase = (frozen || (bubble.traitState?.priedMs ?? 0) > 0) ? 'open' : bubble.traitState?.phase;
      if (phase === 'closed' && !options.isVortex) {
        bubble.traitState.priedMs = CLAM_PRY_MS;
        bubble.traitState.phase = 'open';
        return {
          handled: true,
          effect: 'clam-pry',
          noPenalty: true,
        };
      }
      if (phase === 'open') {
        return {
          handled: false,
          effect: 'trait-crit',
          damageMultiplier: 2,
          coinMultiplier: 2,
          traitEvent: {
            code: 'pearl-double',
            label: '爆珠双倍',
            monsterId: 'clam',
            bonusDamage: 0,
            bonusCoins: 0,
            indices: [bubble.index],
            rowIndex: null,
          },
        };
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  shark: {
    id: 'surf-intercept',
    setupBoard(session) {
      const target = getTargets(session, (b) => b.kind === 'target')[0];
      if (!target) return;
      target.kind = 'shark';
      target.traitState = { stepTimerMs: SHARK_STEP_MS, stepsRemaining: SHARK_MAX_STEPS };
    },
    onTick(session, elapsedMs, frozen) {
      if (frozen) return { changed: false, effect: 'none' };
      const shark = session.bubbles.find((b) => !b.cleared && b.kind === 'shark');
      if (!shark || !shark.traitState) return { changed: false, effect: 'none' };

      const nextTimer = shark.traitState.stepTimerMs - elapsedMs;
      if (nextTimer > 0) {
        shark.traitState.stepTimerMs = nextTimer;
        return { changed: false, effect: 'none' };
      }

      shark.traitState.stepsRemaining = Math.max(0, shark.traitState.stepsRemaining - 1);
      if (shark.traitState.stepsRemaining <= 0) {
        shark.kind = 'target';
        shark.traitState = null;
        const traitEvent = {
          code: 'shark-escape',
          label: '小鲨溜走',
          monsterId: 'shark',
          bonusDamage: 0,
          bonusCoins: 0,
          indices: [shark.index],
          rowIndex: null,
        };
        session.lastTraitEvent = traitEvent;
        return { changed: true, effect: 'shark-escape', traitEvent };
      }

      const adjNormals = getNormals(session, (b) => isOrthogonal(b, shark));
      const adjTargets = getTargets(session, (b) => b.index !== shark.index && isOrthogonal(b, shark));
      const pool = adjNormals.length > 0 ? adjNormals : adjTargets;
      shark.traitState.stepTimerMs = SHARK_STEP_MS;
      const dest = pickRandomTarget(pool, session.random);
      if (dest) {
        swapBubbleContents(shark, dest);
      }
      return { changed: true, effect: 'none' };
    },
    getNextTimerMs(session, frozen) {
      if (frozen) return Infinity;
      const shark = session.bubbles.find((b) => !b.cleared && b.kind === 'shark');
      return shark?.traitState ? Math.max(0, shark.traitState.stepTimerMs) : Infinity;
    },
    onSelect(session, bubble) {
      if (bubble.kind === 'shark' && (bubble.traitState?.stepsRemaining ?? 0) > 0) {
        return {
          handled: false,
          effect: 'trait-crit',
          traitEvent: {
            code: 'shark-catch',
            label: '鲨口夺金',
            monsterId: 'shark',
            bonusDamage: 40,
            bonusCoins: 40,
            indices: [bubble.index],
            rowIndex: null,
          },
        };
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  star: {
    id: 'twin-resonance',
    setupBoard(session) {
      const targets = getTargets(session, (b) => b.kind === 'target');
      if (targets.length < 2) return;
      const first = targets[0];
      const mirrorIndex = 15 - first.index;
      let second = session.bubbles[mirrorIndex];
      if (!second || second.index === first.index || second.cleared) {
        second = targets[1];
      } else if (!second.isTarget) {
        swapBubbleContents(second, targets[1]);
      }
      first.kind = 'twin';
      second.kind = 'twin';
      first.traitState = { pairId: 1, partnerIndex: second.index, resonantMs: 0 };
      second.traitState = { pairId: 1, partnerIndex: first.index, resonantMs: 0 };
    },
    onTick(session, elapsedMs, frozen) {
      if (frozen) return { changed: false, effect: 'none' };
      let changed = false;
      for (const b of session.bubbles) {
        if (b.cleared || b.kind !== 'twin' || !b.traitState) continue;
        const prev = b.traitState.resonantMs ?? 0;
        if (prev <= 0) continue;
        const next = Math.max(0, prev - elapsedMs);
        b.traitState.resonantMs = next;
        if (next === 0) changed = true;
      }
      return { changed, effect: 'none' };
    },
    getNextTimerMs(session, frozen) {
      if (frozen) return Infinity;
      let min = Infinity;
      for (const b of session.bubbles) {
        if (b.cleared || b.kind !== 'twin' || !b.traitState) continue;
        if (b.traitState.resonantMs > 0) min = Math.min(min, b.traitState.resonantMs);
      }
      return min;
    },
    onSelect(session, bubble) {
      if (bubble.kind !== 'twin') return { handled: false };
      if ((bubble.traitState?.resonantMs ?? 0) > 0) {
        const crossPool = getTargets(
          session,
          (b) => b.index !== bubble.index && (b.row === bubble.row || b.col === bubble.col),
        ).slice(0, 2);
        const extraCleared = [];
        for (const t of crossPool) {
          t.cleared = true;
          t.inked = false;
          t.traitState = null;
          extraCleared.push(t.index);
        }
        return {
          handled: false,
          effect: 'trait-crit',
          extraCleared,
          traitEvent: {
            code: 'supernova',
            label: '双星超新星',
            monsterId: 'star',
            bonusDamage: 40,
            bonusCoins: 30,
            indices: [bubble.index, ...extraCleared],
            rowIndex: null,
          },
        };
      }

      const pairId = bubble.traitState?.pairId;
      const partner = session.bubbles.find(
        (b) => !b.cleared && b.index !== bubble.index && b.kind === 'twin' && b.traitState?.pairId === pairId,
      );
      if (partner?.traitState) {
        partner.traitState.resonantMs = TWIN_RESONANCE_MS;
        partner.traitState.partnerIndex = bubble.index;
      }
      return { handled: false };
    },
    onWipe() {
      return null;
    },
  },

  narwhal: {
    id: 'ice-core',
    setupBoard(session) {
      let bestRow = 0;
      let bestAvail = -1;
      let bestTargets = -1;
      for (let row = 0; row < BOARD_ROWS; row += 1) {
        const cells = session.bubbles.filter((b) => b.row === row && !b.cleared);
        const targetCount = cells.filter((b) => b.isTarget).length;
        if (
          cells.length > bestAvail
          || (cells.length === bestAvail && targetCount > bestTargets)
        ) {
          bestAvail = cells.length;
          bestTargets = targetCount;
          bestRow = row;
        }
      }
      const rowCells = session.bubbles.filter((b) => b.row === bestRow && !b.cleared);
      const rowTargets = rowCells.filter((b) => b.isTarget);
      const rowNormals = rowCells.filter((b) => !b.isTarget);
      while (rowTargets.length < 3 && rowNormals.length > 0) {
        const picked = rowNormals.shift();
        picked.isTarget = true;
        picked.kind = 'target';
        rowTargets.push(picked);
      }
      if (rowTargets.length === 0) return;

      for (const cell of rowTargets) {
        cell.traitState = { ...(cell.traitState ?? {}), iceRow: bestRow };
      }
      const core = rowTargets[0];
      core.kind = 'prism-core';
      core.traitState = {
        iceRow: bestRow,
        hitsRequired: ICE_CORE_HITS,
        hitsRemaining: ICE_CORE_HITS,
      };
      session.duel = {
        active: true,
        monsterId: 'narwhal',
        bubbleIndex: core.index,
        remainingMs: ICE_CORE_WINDOW_MS,
        durationMs: ICE_CORE_WINDOW_MS,
        hitsRequired: ICE_CORE_HITS,
        hitsRemaining: ICE_CORE_HITS,
      };
      session.targetCount = session.getRemainingTargets();
    },
    onTick(session, elapsedMs, frozen) {
      if (frozen || !session.duel.active || session.duel.monsterId !== 'narwhal') {
        return { changed: false, effect: 'none' };
      }
      session.duel.remainingMs = Math.max(0, session.duel.remainingMs - elapsedMs);
      if (session.duel.remainingMs > 0) {
        return { changed: false, effect: 'none' };
      }

      const coreIndex = session.duel.bubbleIndex;
      const core = coreIndex !== null ? session.bubbles[coreIndex] : null;
      const iceRow = core?.traitState?.iceRow ?? null;
      if (core && !core.cleared && core.kind === 'prism-core') {
        core.kind = 'target';
        core.traitState = iceRow !== null ? { iceRow } : null;
      }
      session.clearDuel(false);

      const stolen = Math.min(session.coins, 10);
      session.coins -= stolen;
      session.lastCoinDelta = stolen > 0 ? -stolen : 0;
      session.monsterBounty += stolen;
      session.monsterShield = Math.min(MONSTER_SHIELD_CAP, session.monsterShield + 15);
      const traitEvent = {
        code: 'ice-timeout',
        label: '冰核护盾',
        monsterId: 'narwhal',
        bonusDamage: 0,
        bonusCoins: -stolen,
        indices: coreIndex !== null ? [coreIndex] : [],
        rowIndex: iceRow,
      };
      session.lastTraitEvent = traitEvent;
      return { changed: true, effect: 'monster-attack', traitEvent };
    },
    getNextTimerMs(session, frozen) {
      if (frozen || !session.duel.active || session.duel.monsterId !== 'narwhal') {
        return Infinity;
      }
      return Math.max(0, session.duel.remainingMs);
    },
    onSelect(session, bubble, options = {}) {
      if (bubble.kind !== 'prism-core' || !session.duel.active || session.duel.bubbleIndex !== bubble.index) {
        return { handled: false };
      }
      const iceRow = bubble.traitState?.iceRow ?? bubble.row;
      if (!options.isVortex && session.duel.hitsRemaining > 1) {
        session.duel.hitsRemaining -= 1;
        bubble.traitState.hitsRemaining = session.duel.hitsRemaining;
        const hitsDone = session.duel.hitsRequired - session.duel.hitsRemaining;
        session.lastCoreHit = {
          index: bubble.index,
          hitsDone,
          hitsRemaining: session.duel.hitsRemaining,
          hitsRequired: session.duel.hitsRequired,
        };
        return {
          handled: true,
          effect: 'core-hit',
          dealDamageAndCoins: true,
        };
      }

      session.clearDuel(false);
      const rowExtras = getTargets(
        session,
        (b) => b.index !== bubble.index && b.row === iceRow,
      );
      const extraCleared = [];
      for (const t of rowExtras) {
        t.cleared = true;
        t.inked = false;
        t.traitState = null;
        extraCleared.push(t.index);
      }
      return {
        handled: false,
        effect: 'trait-crit',
        extraCleared,
        traitEvent: {
          code: 'aurora-pierce',
          label: '极光贯通',
          monsterId: 'narwhal',
          bonusDamage: 50,
          bonusCoins: 35,
          indices: [bubble.index, ...extraCleared],
          rowIndex: iceRow,
        },
      };
    },
    onWipe() {
      return null;
    },
  },
});

export function getMonsterTrait(monsterId) {
  return MONSTER_TRAITS[monsterId] ?? null;
}
