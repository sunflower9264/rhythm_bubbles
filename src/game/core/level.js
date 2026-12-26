const MAX_TARGETS = 8;
export const BOARD_ROWS = 4;
export const BOARD_COLS = 4;

export function clampedRoll(random) {
  const value = random();
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999) : 0;
}

export function createSeededRandom(seed = Date.now()) {
  let state = seed >>> 0 || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

export function createLevelConfig(level, random, options = {}) {
  if (options.frenzy === true) {
    return {
      level,
      rows: BOARD_ROWS,
      cols: BOARD_COLS,
      targetCount: BOARD_ROWS * BOARD_COLS,
      boardKind: 'frenzy',
    };
  }
  const base = Math.min(4 + Math.floor((level - 1) / 2), 7);
  const targetCount = Math.min(base + Math.floor(clampedRoll(random) * 2), MAX_TARGETS);
  return {
    level,
    rows: BOARD_ROWS,
    cols: BOARD_COLS,
    targetCount,
    boardKind: 'normal',
  };
}

export function createBubbles(config, random) {
  const total = config.rows * config.cols;
  const allTargets = config.targetCount >= total;
  const targets = new Set();

  if (!allTargets) {
    const available = Array.from({ length: total }, (_, index) => index);
    while (targets.size < config.targetCount && available.length > 0) {
      const choice = Math.floor(clampedRoll(random) * available.length);
      const [index] = available.splice(choice, 1);
      targets.add(index);
    }
  }

  return Array.from({ length: total }, (_, index) => {
    const isTarget = allTargets || targets.has(index);
    return {
      index,
      row: Math.floor(index / config.cols),
      col: index % config.cols,
      isTarget,
      kind: isTarget ? 'target' : 'normal',
      armor: 0,
      cleared: false,
    };
  });
}
