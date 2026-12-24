const MAX_TARGETS = 8;
export const BOARD_ROWS = 4;
export const BOARD_COLS = 4;

export function createSeededRandom(seed = Date.now()) {
  let state = seed >>> 0 || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

export function createLevelConfig(level, random) {
  const base = Math.min(4 + Math.floor((level - 1) / 2), 7);
  const targetCount = Math.min(base + Math.floor(random() * 2), MAX_TARGETS);
  return {
    level,
    rows: BOARD_ROWS,
    cols: BOARD_COLS,
    targetCount,
  };
}

export function createBubbles(config, random) {
  const total = config.rows * config.cols;
  const available = Array.from({ length: total }, (_, index) => index);
  const targetIndices = [];

  while (targetIndices.length < config.targetCount) {
    const choice = Math.floor(random() * available.length);
    const [index] = available.splice(choice, 1);
    targetIndices.push(index);
  }

  const targets = new Set(targetIndices);
  return Array.from({ length: total }, (_, index) => {
    return {
      index,
      row: Math.floor(index / config.cols),
      col: index % config.cols,
      isTarget: targets.has(index),
      cleared: false,
    };
  });
}
