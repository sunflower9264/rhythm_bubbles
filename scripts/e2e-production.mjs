import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';

const BASE_URL = process.env.GAME_URL || 'http://127.0.0.1:4174';
const BROWSER_NAME = process.env.BROWSER || 'chromium';
const browserType = { chromium, firefox, webkit }[BROWSER_NAME];
if (!browserType) throw new Error(`Unsupported BROWSER=${BROWSER_NAME}`);

const OUTPUT_DIR = fileURLToPath(new URL(`../output/e2e/${BROWSER_NAME}/`, import.meta.url));
await mkdir(OUTPUT_DIR, { recursive: true });

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const RESPONSIVE_VIEWPORTS = [
  { width: 320, height: 568, label: '320×568', file: '08-responsive-320x568.png' },
  { width: 1280, height: 800, label: '1280×800', file: '09-responsive-1280x800.png' },
];

// Canvas logical size and bubble centers from the board contract.
const LOGICAL_WIDTH = 720;
const LOGICAL_HEIGHT = 1280;
const BUBBLE_CELL_SIZE = 117.5;
const BUBBLE_FIRST_X = 183.75;
const BUBBLE_FIRST_Y = 743.75;

const BASE_POINTS = 10;
const COMBO_BONUS_CAP = 10;
const MISTAKE_PENALTY = 10;
const DEFEAT_BONUS = 50;
const BOARD_REFILL_WAIT_MS = 500;
// The contract asks for at least 6 defeats; reaching monster index 10 also proves the 300 HP cap.
const DEFEAT_TARGET = 9;

const MONSTER_TEXTURES = {
  jelly: 'jelly-enemy',
  angler: 'angler-enemy',
  hermit: 'hermit-enemy',
  manta: 'manta-enemy',
  puffer: 'puffer-enemy',
};

const FORBIDDEN_SELECTORS = [
  '#menu-screen',
  '#start-game',
  '#menu-settings',
  '#pause-button',
  '#pause-modal',
  '#settings-modal',
  '#reward-modal',
  '#victory-modal',
  '#gameover-modal',
  '#bestiary-modal',
];

const browser = await browserType.launch({ headless: true });
const context = await browser.newContext({
  viewport: MOBILE_VIEWPORT,
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
await page.addInitScript(() => {
  window.__audioStarts = [];
  window.__drawnTexts = [];
  const audioPrototype = window.AudioBufferSourceNode?.prototype;
  if (audioPrototype?.start) {
    const original = audioPrototype.start;
    audioPrototype.start = function (...args) {
      window.__audioStarts.push(this.buffer ? Number(this.buffer.duration.toFixed(2)) : 0);
      return original.apply(this, args);
    };
  }
  const canvasPrototype = window.CanvasRenderingContext2D?.prototype;
  if (canvasPrototype?.fillText) {
    const original = canvasPrototype.fillText;
    canvasPrototype.fillText = function (text, ...args) {
      window.__drawnTexts.push(String(text));
      if (window.__drawnTexts.length > 100) window.__drawnTexts.shift();
      return original.call(this, text, ...args);
    };
  }
});

try {
  await runFlow(page);
  assert.deepEqual(errors, [], `浏览器控制台和页面异常应为 0:\n${errors.join('\n')}`);
  await runReducedMotionFlow();
  console.log(`Production ${BROWSER_NAME} flow passed: auto-start, audio start, touch scoring, mistake penalty, refill, monster route, restart, reduced motion and responsive layouts.`);
} finally {
  await browser.close();
}

async function runReducedMotionFlow() {
  const reducedContext = await browser.newContext({
    viewport: MOBILE_VIEWPORT,
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  });
  const reducedPage = await reducedContext.newPage();
  const reducedErrors = [];
  reducedPage.on('pageerror', (error) => reducedErrors.push(`pageerror: ${error.message}`));
  reducedPage.on('console', (message) => {
    if (message.type() === 'error') reducedErrors.push(`console: ${message.text()}`);
  });
  await reducedPage.addInitScript(() => {
    window.__vibrations = [];
    try {
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        value: (pattern) => {
          window.__vibrations.push(pattern);
          return true;
        },
      });
    } catch {
      // Browsers that lock navigator.vibrate rely on the real implementation.
    }
  });
  try {
    await openGame(reducedPage);
    await reducedPage.waitForTimeout(150);
    let state = await readState(reducedPage);
    assert.equal(state.feedback.enemy.breathing, false, '减少动态效果：怪物不应呼吸');

    const canvasBox = await reducedPage.locator('#game-container canvas').boundingBox();
    assert.ok(canvasBox, '减少动态效果：canvas 应可见');
    const wrongBubble = state.bubbles.find((bubble) => !bubble.isTarget && !bubble.cleared);
    const screenPoint = (bubble) => ({
      x: canvasBox.x + ((BUBBLE_FIRST_X + bubble.col * BUBBLE_CELL_SIZE) / LOGICAL_WIDTH) * canvasBox.width,
      y: canvasBox.y + ((BUBBLE_FIRST_Y + bubble.row * BUBBLE_CELL_SIZE) / LOGICAL_HEIGHT) * canvasBox.height,
    });
    const wrongPoint = screenPoint(wrongBubble);
    await reducedPage.touchscreen.tap(wrongPoint.x, wrongPoint.y);
    await reducedPage.waitForTimeout(80);
    state = await readState(reducedPage);
    assert.equal(state.score, 0, '减少动态效果：0 分点错仍为 0');
    assert.equal(state.lastScoreDelta, 0);
    const toast = await reducedPage.evaluate(() => {
      const element = document.querySelector('#level-toast');
      const style = getComputedStyle(element);
      return {
        text: element.textContent,
        active: element.classList.contains('is-active'),
        opacity: style.opacity,
        visibility: style.visibility,
      };
    });
    assert.equal(toast.active, true, '减少动态效果：提示 toast 应激活');
    assert.equal(toast.text, '带金圈的泡泡才得分 · 最低 0 分', '减少动态效果：首次 0 分点错提示文案');
    assert.equal(toast.opacity, '1', '减少动态效果：toast 应保持静态可见');
    assert.equal(toast.visibility, 'visible', '减少动态效果：toast 应保持可见');

    const targetBubble = state.bubbles.find((bubble) => bubble.isTarget && !bubble.cleared);
    const targetPoint = screenPoint(targetBubble);
    await reducedPage.touchscreen.tap(targetPoint.x, targetPoint.y);
    await reducedPage.waitForTimeout(80);
    state = await readState(reducedPage);
    assert.equal(state.score, 10, '减少动态效果：正确点击仍正常得分');
    assert.ok(state.feedback.transientEffects >= 1, '减少动态效果：正确点击仍显示静态 +N 反馈');
    assert.equal(state.feedback.activeDroplets, 0, '减少动态效果：不应生成粒子');
    assert.equal(await reducedPage.evaluate(() => window.__vibrations.length), 0, '减少动态效果：不应触发震动');
    assert.deepEqual(reducedErrors, [], `减少动态效果：控制台和页面异常应为 0:\n${reducedErrors.join('\n')}`);
  } finally {
    await reducedContext.close();
  }
}

async function runFlow(targetPage) {
  await openGame(targetPage);
  await assertNoLegacyChrome(targetPage, '进入游戏后');
  const canvasMeta = await targetPage.evaluate(() => {
    const container = document.querySelector('#game-container');
    const canvas = container?.querySelector('canvas');
    return {
      containerAriaHidden: container?.getAttribute('aria-hidden') ?? null,
      role: canvas?.getAttribute('role') ?? null,
      label: canvas?.getAttribute('aria-label') ?? null,
    };
  });
  assert.equal(canvasMeta.containerAriaHidden, null, '可访问性：#game-container 不应隐藏游戏区');
  assert.equal(canvasMeta.role, 'img', '可访问性：canvas 应暴露为 img 角色');
  assert.equal(canvasMeta.label, '泡泡侠大战海洋怪游戏区：点击带金圈的泡泡攻击怪物', '可访问性：canvas aria-label 应说明金圈目标');

  const tracker = createTracker();
  let state = await readState(targetPage);
  trackState(state, tracker, '初始状态');
  assertInitialState(state);
  await assertHudSync(targetPage, state, '初始状态');
  await screenshot(targetPage, '00-initial-playing.png');

  // Real touch on a visible target bubble.
  const targetBubble = state.bubbles.find((bubble) => bubble.isTarget && !bubble.cleared);
  assert.ok(targetBubble, '初始状态：盘面应存在未清除的目标泡泡');
  const beforeTargetTap = state;
  const audioStartsBeforeTap = await targetPage.evaluate(() => window.__audioStarts.length);
  state = await tapBubble(targetPage, state, targetBubble.index, 'enemy-hit');
  const audioStartsAfterTap = await targetPage.evaluate(() => window.__audioStarts.length);
  assert.ok(
    audioStartsAfterTap - audioStartsBeforeTap >= 3,
    `音频：首次点中目标应实际启动 tap、correct-pop、enemy-hit 三个音源，实际新增 ${audioStartsAfterTap - audioStartsBeforeTap}`,
  );
  trackState(state, tracker, '真实触控点中目标泡泡');
  assertMonsterShape(state.monster, '真实触控点中目标泡泡');
  assert.equal(state.score, beforeTargetTap.score + BASE_POINTS, '规则：第 1 连击正确点击应得 10 分');
  assert.equal(state.lastScoreDelta, BASE_POINTS, '规则：第 1 连击正确点击的 lastScoreDelta 应为 10');
  assert.equal(state.lastDamage, BASE_POINTS, '规则：正确点击伤害应等于得分');
  assert.equal(state.combo, 1, '规则：第一次正确点击后连击应为 1');
  assert.equal(state.monster.hp, beforeTargetTap.monster.hp - BASE_POINTS, '规则：正确点击应扣除怪物 10 点生命');
  assert.equal(state.bubbles[targetBubble.index].cleared, true, '规则：点中的目标泡泡应被清除');
  assert.equal(state.lastSelectedIndex, targetBubble.index, '规则：lastSelectedIndex 应为被点中的泡泡');
  assert.equal(state.remainingTargets, beforeTargetTap.remainingTargets - 1, '规则：点中目标后剩余目标应减 1');
  assert.equal(state.visibleTargets.includes(targetBubble.index), false, '规则：已清除的目标不应出现在 visibleTargets 中');
  assert.equal(state.remainingTargets, state.visibleTargets.length, '规则：剩余目标数应等于 visibleTargets 数量');
  const targetSfx = state.feedback.audio.recentSfx.slice(-3);
  assert.equal(targetSfx[0], 'tap', '反馈：命中泡泡应先播放 tap');
  assert.match(targetSfx[1], /^correct-pop-[1-3]$/, '反馈：正确点击应播放 correct-pop-1..3');
  assert.equal(targetSfx[2], 'enemy-hit', '反馈：正确点击应播放 enemy-hit');
  await assertHudSync(targetPage, state, '真实触控点中目标泡泡后');
  await screenshot(targetPage, '01-target-hit.png');

  // Real touch on an ordinary bubble at 10 points: score floors at 0 and combo clears.
  const wrongBubble = state.bubbles.find((bubble) => !bubble.isTarget && !bubble.cleared);
  assert.ok(wrongBubble, '失误测试：盘面应存在普通泡泡');
  const beforeMistake = state;
  const audioStartsBeforeMistake = await targetPage.evaluate(() => window.__audioStarts.length);
  state = await tapBubble(targetPage, state, wrongBubble.index, 'wrong-wobble');
  const audioStartsAfterMistake = await targetPage.evaluate(() => window.__audioStarts.length);
  assert.ok(
    audioStartsAfterMistake - audioStartsBeforeMistake >= 1,
    '音频：真实点错应实际启动 wrong-wobble 音源',
  );
  trackState(state, tracker, '真实触控点错普通泡泡');
  assert.equal(beforeMistake.score, 10, '失误测试：扣分前得分应为 10');
  assert.equal(state.score, beforeMistake.score - MISTAKE_PENALTY, '规则：点错应扣除 10 分');
  assert.equal(state.score, 0, '规则：10 分时点错应扣到 0，不出现负分');
  assert.equal(state.lastScoreDelta, -MISTAKE_PENALTY, '规则：点错时 lastScoreDelta 应为实际扣分 -10');
  assert.equal(state.combo, 0, '规则：点错应清空连击');
  assert.equal(state.bubbles[wrongBubble.index].cleared, false, '规则：点错不应清除普通泡泡');
  assert.equal(state.monster.hp, beforeMistake.monster.hp, '规则：点错不应伤害怪物');
  assert.equal(state.lastDamage, 0, '规则：点错时 lastDamage 应为 0');
  assert.equal(state.lastDefeatBonus, 0, '规则：点错时 lastDefeatBonus 应为 0');
  assert.equal(state.lastDefeated, null, '规则：点错时 lastDefeated 应为 null');
  assert.equal(state.feedback.audio.recentSfx.at(-1), 'wrong-wobble', '反馈：点错应播放 wrong-wobble');
  assert.equal(
    state.feedback.wrongWobbleCount,
    beforeMistake.feedback.wrongWobbleCount + 1,
    '反馈：点错应记录一次错误抖动',
  );
  await assertHudSync(targetPage, state, '真实触控点错普通泡泡后');
  await screenshot(targetPage, '02-mistake.png');

  // Clear the rest of this board with selectBubble, then refill via advanceTime.
  let boardState = state;
  let boardSelectGuard = 0;
  while (boardState.phase === 'playing') {
    boardState = await selectTargetBubble(targetPage, boardState, tracker, '清空当前盘面');
    boardSelectGuard += 1;
    assert.ok(boardSelectGuard <= 8, '规则：当前盘面的目标泡泡数不应超过 8 个');
  }
  assert.equal(boardState.phase, 'refilling', '规则：最后一个目标泡泡清除后应进入 refilling');
  const refillBoard = boardState.board;
  const refillCombo = boardState.combo;
  const refillScore = boardState.score;
  assert.ok(refillCombo > 0, '规则：清空盘面后连效应大于 0');
  await targetPage.evaluate((milliseconds) => window.advanceTime(milliseconds), BOARD_REFILL_WAIT_MS);
  state = await readState(targetPage);
  trackState(state, tracker, '换新盘面');
  assert.equal(state.phase, 'playing', '规则：refilling 累计达到 420ms 后应回到 playing');
  assert.equal(state.board, refillBoard + 1, '规则：换新盘面后 board 应加 1');
  assert.equal(state.bubbles.length, 16, '规则：新盘面应为 4×4 共 16 个泡泡');
  assert.ok(state.bubbles.every((bubble) => !bubble.cleared), '规则：新盘面所有泡泡应未清除');
  assert.equal(state.combo, refillCombo, '规则：换新盘面应保留连击');
  assert.equal(state.score, refillScore, '规则：换新盘面不应改变得分');
  assert.equal(state.lastSelectedIndex, null, '规则：换新盘面应清空 lastSelectedIndex');
  assert.equal(state.remainingTargets, state.visibleTargets.length, '规则：新盘面剩余目标数应等于 visibleTargets 数量');
  await assertHudSync(targetPage, state, '换新盘面后');
  await screenshot(targetPage, '03-refill.png');

  // Keep playing until enough monsters are defeated to cover rotation, bonus, HP formula and cap.
  let loopGuard = 0;
  let firstDefeatCaptured = false;
  while (state.monster.defeated < DEFEAT_TARGET) {
    loopGuard += 1;
    assert.ok(
      loopGuard <= 2000,
      `循环击败怪物超过 2000 步，疑似无法推进：phase=${state.phase}，defeated=${state.monster.defeated}`,
    );
    if (state.phase === 'refilling') {
      const boardBefore = state.board;
      const comboBefore = state.combo;
      const scoreBefore = state.score;
      await targetPage.evaluate((milliseconds) => window.advanceTime(milliseconds), BOARD_REFILL_WAIT_MS);
      state = await readState(targetPage);
      trackState(state, tracker, `击败 ${state.monster.defeated} 只怪物期间换盘`);
      assert.equal(state.phase, 'playing', '规则：refilling 后 advanceTime(500) 应回到 playing');
      assert.equal(state.board, boardBefore + 1, '规则：换盘后 board 应加 1');
      assert.equal(state.bubbles.length, 16, '规则：换盘后应有 16 个泡泡');
      assert.equal(state.combo, comboBefore, '规则：换盘应保留连击');
      assert.equal(state.score, scoreBefore, '规则：换盘不应改变得分');
      continue;
    }
    const beforeSelect = state;
    state = await selectTargetBubble(
      targetPage,
      beforeSelect,
      tracker,
      `击败第 ${beforeSelect.monster.defeated + 1} 只怪物`,
    );
    if (state.lastDefeated && !firstDefeatCaptured) {
      firstDefeatCaptured = true;
      await screenshot(targetPage, '04-first-monster-defeated.png');
    }
  }

  assert.ok(state.monster.defeated >= 6, '规则：应至少击败 6 只怪物');
  assert.equal(state.monster.index, state.monster.defeated + 1, '规则：monster.index 应与 defeatedMonsters 同步');
  assert.ok(state.monster.index >= 10, '血量验收：循环应到达第 10 只怪物，验证 300 血封顶');
  const expectedCapHp = Math.min(80 + 25 * (state.monster.index - 1), 300);
  assert.equal(state.monster.maxHp, expectedCapHp, '规则：第 10 只起怪物最大生命应为 min(80 + 25 * (index - 1), 300)');
  assert.equal(state.monster.maxHp, 300, '规则：第 10 只怪物的最大生命应封顶 300');
  assert.equal(state.monster.hp, state.monster.maxHp, '规则：新怪物应保持满血');
  await assertNoLegacyChrome(targetPage, `击败 ${state.monster.defeated} 只怪物后`);
  await screenshot(targetPage, '05-monster-route.png');

  // Rapid target then wrong tap: each float keeps the score delta of its own click.
  while (state.phase === 'playing' && state.visibleTargets.length < 2) {
    const [onlyTarget] = state.visibleTargets;
    await targetPage.evaluate((index) => window.selectBubble(index), onlyTarget);
    state = await readState(targetPage);
    trackState(state, tracker, '连点准备清盘');
  }
  if (state.phase === 'refilling') {
    await targetPage.evaluate((milliseconds) => window.advanceTime(milliseconds), BOARD_REFILL_WAIT_MS);
    state = await readState(targetPage);
    trackState(state, tracker, '连点准备换盘');
  }
  const rapidTarget = state.visibleTargets[0];
  const rapidWrong = state.bubbles.find((bubble) => !bubble.isTarget && !bubble.cleared).index;
  await targetPage.evaluate((index) => {
    window.__drawnTexts = [];
    window.selectBubble(index);
  }, rapidTarget);
  state = await readState(targetPage);
  trackState(state, tracker, '连点目标泡泡');
  const expectedRapidPoints = state.lastScoreDelta;
  await targetPage.waitForTimeout(30);
  await targetPage.evaluate((index) => window.selectBubble(index), rapidWrong);
  await targetPage.waitForTimeout(160);
  state = await readState(targetPage);
  trackState(state, tracker, '连点普通泡泡');
  const rapidTexts = await targetPage.evaluate(() => window.__drawnTexts.slice());
  assert.ok(
    rapidTexts.includes(`+${expectedRapidPoints}`),
    `连点浮字应保留点击时的分值 +${expectedRapidPoints}，实际 ${JSON.stringify(rapidTexts)}`,
  );
  assert.equal(
    rapidTexts.some((text) => text.includes('+-')),
    false,
    `连点不应出现 +- 浮字：${JSON.stringify(rapidTexts)}`,
  );
  await targetPage.evaluate(() => window.advanceTime(0));
  state = await readState(targetPage);

  // Restart resets run state but keeps the best score.
  const bestBeforeRestart = state.bestScore;
  const peakBeforeRestart = tracker.peakScore;
  await targetPage.evaluate(() => window.restartGame());
  state = await readState(targetPage);
  trackState(state, tracker, '重新开始');
  assertMonsterShape(state.monster, '重新开始');
  assert.equal(state.phase, 'playing', '规则：restartGame 后应处于 playing');
  assert.equal(state.score, 0, '规则：重新开始应清零得分');
  assert.equal(state.combo, 0, '规则：重新开始应清零连击');
  assert.equal(state.monster.defeated, 0, '规则：重新开始应清零击败数');
  assert.equal(state.monster.index, 1, '规则：重新开始应回到第 1 只怪物');
  assert.equal(state.monster.maxHp, 80, '规则：重新开始后第 1 只怪物最大生命应为 80');
  assert.equal(state.monster.hp, 80, '规则：重新开始后怪物应满血');
  assert.equal(state.board, 1, '规则：重新开始应回到第 1 个盘面');
  assert.equal(state.bubbles.length, 16, '规则：重新开始应有 16 个泡泡');
  assert.equal(state.remainingTargets, state.visibleTargets.length, '规则：重新开始后剩余目标数应等于 visibleTargets 数量');
  assert.ok(state.targetCount === 4 || state.targetCount === 5, '重新开始：第 1 只怪物的目标数应为 4 或 5');
  assert.equal(state.lastSelectedIndex, null, '规则：重新开始应清空 lastSelectedIndex');
  assert.equal(state.lastDefeated, null, '规则：重新开始应清空 lastDefeated');
  assert.equal(state.bestScore, bestBeforeRestart, '规则：重新开始应保留最佳分');
  assert.equal(state.bestScore, peakBeforeRestart, '规则：最佳分应等于历史最高分');
  await assertHudSync(targetPage, state, '重新开始后');
  await assertNoLegacyChrome(targetPage, '重新开始后');
  await screenshot(targetPage, '06-restarted.png');

  // Responsive layouts: HUD stays on screen and apart, canvas stays visible.
  await targetPage.setViewportSize({ width: MOBILE_VIEWPORT.width, height: MOBILE_VIEWPORT.height });
  await targetPage.waitForTimeout(150);
  await assertResponsiveLayout(targetPage, MOBILE_VIEWPORT.width, MOBILE_VIEWPORT.height, '390×844');
  await screenshot(targetPage, '07-responsive-390x844.png');
  for (const viewport of RESPONSIVE_VIEWPORTS) {
    await targetPage.setViewportSize({ width: viewport.width, height: viewport.height });
    await targetPage.waitForTimeout(150);
    await assertResponsiveLayout(targetPage, viewport.width, viewport.height, viewport.label);
    await screenshot(targetPage, viewport.file);
  }
}

async function openGame(targetPage) {
  await targetPage.goto(`${BASE_URL}?seed=2654435761`, { waitUntil: 'domcontentloaded' });
  await targetPage.waitForFunction(() => typeof window.render_game_to_text === 'function');
  await targetPage.locator('#loading-screen').waitFor({ state: 'hidden', timeout: 15000 });
  await targetPage.waitForFunction(
    () => JSON.parse(window.render_game_to_text()).phase === 'playing',
    null,
    { timeout: 15000 },
  );
  // Switch to manual rule time so refill waits only advance when the test calls advanceTime.
  await targetPage.evaluate(() => window.advanceTime(0));
  await targetPage.waitForTimeout(100);
}

function createTracker() {
  return { peakScore: 0 };
}

function trackState(state, tracker, label) {
  assert.ok(
    ['playing', 'refilling'].includes(state.phase),
    `${label}：全程 phase 只能为 playing 或 refilling，实际为 ${state.phase}`,
  );
  assert.ok(
    Number.isInteger(state.score) && state.score >= 0,
    `${label}：得分应始终为非负整数，实际为 ${state.score}`,
  );
  assert.ok(
    Number.isInteger(state.combo) && state.combo >= 0,
    `${label}：连击应为非负整数，实际为 ${state.combo}`,
  );
  tracker.peakScore = Math.max(tracker.peakScore, state.score);
  assert.equal(
    state.bestScore,
    tracker.peakScore,
    `${label}：最佳分应等于历史最高分 ${tracker.peakScore}，实际为 ${state.bestScore}`,
  );
}

function assertInitialState(state) {
  assert.equal(state.phase, 'playing', '初始状态：加载页结束后应直接进入 playing');
  assert.deepEqual(state.grid, { rows: 4, cols: 4 }, '初始状态：盘面应为 4×4');
  assert.equal(state.board, 1, '初始状态：盘面序号应为 1');
  assert.equal(state.bubbles.length, 16, '初始状态：4×4 盘面应有 16 个泡泡');
  assert.equal(state.remainingTargets, state.visibleTargets.length, '初始状态：剩余目标数应等于 visibleTargets 数量');
  assert.equal(state.remainingTargets, state.targetCount, '初始状态：剩余目标数应等于目标总数');
  assert.ok(state.targetCount === 4 || state.targetCount === 5, '初始状态：第 1 只怪物的目标数应为 4 或 5');
  assertMonsterShape(state.monster, '初始状态');
  assert.equal(state.monster.hp, state.monster.maxHp, '初始状态：怪物应满血');
  assert.equal(state.monster.maxHp, 80, '初始状态：第 1 只怪物最大生命应为 80');
  assert.equal(state.monster.index, 1, '初始状态：怪物序号应为 1');
  assert.equal(state.monster.defeated, 0, '初始状态：击败数应为 0');
  assert.equal(state.score, 0, '初始状态：得分应为 0');
  assert.equal(state.combo, 0, '初始状态：连击应为 0');
  assert.equal(state.bestScore, 0, '初始状态：最佳分应为 0');
  assert.equal(state.lastSelectedIndex, null, '初始状态：尚未点击任何泡泡');
}

function assertMonsterShape(monster, label) {
  assert.ok(monster && typeof monster.id === 'string', `${label}：应提供当前怪物数据`);
  assert.ok(Object.hasOwn(MONSTER_TEXTURES, monster.id), `${label}：怪物 id ${monster.id} 应在五只海洋怪列表内`);
  assert.equal(
    monster.texture,
    MONSTER_TEXTURES[monster.id],
    `${label}：怪物 ${monster.id} 的 texture 应为 ${MONSTER_TEXTURES[monster.id]}`,
  );
  assert.ok(typeof monster.name === 'string' && monster.name.length > 0, `${label}：怪物应有名字`);
}

async function assertNoLegacyChrome(targetPage, label) {
  const counts = await targetPage.evaluate(
    (selectors) => selectors.map((selector) => ({
      selector,
      count: document.querySelectorAll(selector).length,
    })),
    FORBIDDEN_SELECTORS,
  );
  for (const { selector, count } of counts) {
    assert.equal(count, 0, `${label}：界面不应存在 ${selector}`);
  }
  assert.equal(await targetPage.locator('button').count(), 0, `${label}：界面不应存在任何 button`);
}

async function assertHudSync(targetPage, state, label) {
  const hud = await targetPage.evaluate(() => {
    const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
    const targetBubbles = document.querySelector('#target-bubbles');
    return {
      score: text('#score-value'),
      best: text('#best-score-value'),
      enemyName: text('#enemy-name'),
      monsterCount: text('#monster-count'),
      enemyHealth: text('#enemy-health-value'),
      enemyHealthWidth: document.querySelector('#enemy-health-fill')?.style.width ?? null,
      healthAriaNow: document.querySelector('.health-track--enemy')?.getAttribute('aria-valuenow') ?? null,
      healthAriaMax: document.querySelector('.health-track--enemy')?.getAttribute('aria-valuemax') ?? null,
      targetBubbles: targetBubbles ? targetBubbles.querySelectorAll(':scope > i').length : -1,
      targetBubblesLabel: targetBubbles?.getAttribute('aria-label') ?? null,
    };
  });
  assert.equal(hud.score, String(state.score), `${label}：HUD 得分应显示 ${state.score}`);
  assert.equal(hud.best, String(state.bestScore), `${label}：HUD 最佳分应显示 ${state.bestScore}`);
  assert.equal(hud.enemyName, state.monster.name, `${label}：HUD 怪物名应显示 ${state.monster.name}`);
  assert.equal(hud.monsterCount, `第 ${state.monster.index} 只`, `${label}：HUD 怪物序号应显示第 ${state.monster.index} 只`);
  assert.equal(
    hud.enemyHealth,
    `${state.monster.hp}/${state.monster.maxHp}`,
    `${label}：HUD 怪物生命应显示 ${state.monster.hp}/${state.monster.maxHp}`,
  );
  assert.equal(
    hud.enemyHealthWidth,
    `${(state.monster.hp / state.monster.maxHp) * 100}%`,
    `${label}：血条宽度应与怪物血量比例一致`,
  );
  assert.equal(hud.healthAriaNow, String(state.monster.hp), `${label}：血条 aria-valuenow 应同步`);
  assert.equal(hud.healthAriaMax, String(state.monster.maxHp), `${label}：血条 aria-valuemax 应同步`);
  assert.equal(hud.targetBubbles, state.remainingTargets, `${label}：剩余目标小泡泡数量应为 ${state.remainingTargets}`);
  assert.equal(
    hud.targetBubblesLabel,
    `还需点击 ${state.remainingTargets} 个泡泡`,
    `${label}：剩余目标 aria-label 应为“还需点击 ${state.remainingTargets} 个泡泡”`,
  );
}

async function tapBubble(targetPage, snapshot, index, expectedLastSfx) {
  const bubble = snapshot.bubbles.find((candidate) => candidate.index === index);
  assert.ok(bubble, `真实触控：找不到下标 ${index} 的泡泡`);
  const canvasBox = await targetPage.locator('#game-container canvas').boundingBox();
  assert.ok(canvasBox && canvasBox.width > 0 && canvasBox.height > 0, '真实触控：游戏 canvas 应可见');
  const logicalX = BUBBLE_FIRST_X + bubble.col * BUBBLE_CELL_SIZE;
  const logicalY = BUBBLE_FIRST_Y + bubble.row * BUBBLE_CELL_SIZE;
  const screenX = canvasBox.x + logicalX * (canvasBox.width / LOGICAL_WIDTH);
  const screenY = canvasBox.y + logicalY * (canvasBox.height / LOGICAL_HEIGHT);
  await targetPage.touchscreen.tap(screenX, screenY);
  try {
    await targetPage.waitForFunction(
      ({ selectedIndex, lastSfx }) => {
        const current = JSON.parse(window.render_game_to_text());
        const recentSfx = current.feedback?.audio?.recentSfx ?? [];
        return current.lastSelectedIndex === selectedIndex && recentSfx.at(-1) === lastSfx;
      },
      { selectedIndex: index, lastSfx: expectedLastSfx },
      { timeout: 3000 },
    );
  } catch (error) {
    throw new Error(
      `真实触控：在 (${screenX.toFixed(1)}, ${screenY.toFixed(1)}) 点击下标 ${index} 后，`
        + `未观察到 lastSelectedIndex=${index} 且末尾音效为 ${expectedLastSfx}`,
      { cause: error },
    );
  }
  return readState(targetPage);
}

async function selectTargetBubble(targetPage, before, tracker, label) {
  const targetIndex = before.visibleTargets[0]
    ?? before.bubbles.find((bubble) => bubble.isTarget && !bubble.cleared)?.index;
  assert.ok(Number.isInteger(targetIndex), `${label}：playing 阶段应始终有未清除的目标泡泡`);
  await targetPage.evaluate((index) => window.selectBubble(index), targetIndex);
  const after = await readState(targetPage);
  trackState(after, tracker, label);
  assertMonsterShape(after.monster, label);
  assert.equal(after.lastSelectedIndex, targetIndex, `${label}：lastSelectedIndex 应为刚点击的泡泡`);
  assert.equal(after.bubbles[targetIndex].cleared, true, `${label}：点中的目标泡泡应被清除`);
  assert.equal(after.remainingTargets, after.visibleTargets.length, `${label}：剩余目标数应等于 visibleTargets 数量`);
  assert.equal(after.visibleTargets.includes(targetIndex), false, `${label}：已清除目标不应保留在 visibleTargets 中`);
  assert.equal(after.combo, before.combo + 1, `${label}：正确点击应让连击加 1`);
  const expectedPoints = BASE_POINTS + Math.min(after.combo - 1, COMBO_BONUS_CAP);
  assert.equal(after.lastScoreDelta, expectedPoints, `${label}：正确点击得分应为 10 + min(combo - 1, 10)`);
  assert.equal(after.lastDamage, expectedPoints, `${label}：正确点击伤害应等于得分`);
  if (after.lastDefeated) {
    verifyMonsterDefeat(before, after, label);
  } else {
    assert.equal(after.lastDefeated, null, `${label}：未击败怪物时 lastDefeated 应为 null`);
    assert.equal(after.lastDefeatBonus, 0, `${label}：未击败怪物时 lastDefeatBonus 应为 0`);
    assert.equal(after.score, before.score + expectedPoints, `${label}：未击败怪物时得分应增加本次得分`);
    assert.equal(after.monster.defeated, before.monster.defeated, `${label}：未击败怪物时 defeatedMonsters 不变`);
    assert.equal(after.monster.index, before.monster.index, `${label}：未击败怪物时 monster.index 不变`);
    assert.equal(after.monster.id, before.monster.id, `${label}：未击败怪物时当前怪物不变`);
    assert.equal(after.monster.hp, before.monster.hp - expectedPoints, `${label}：未击败怪物时生命应减少本次伤害`);
  }
  return after;
}

function verifyMonsterDefeat(before, after, label) {
  assert.equal(after.lastDefeatBonus, DEFEAT_BONUS, `${label}：击败奖励应为 50`);
  assert.equal(
    after.score - before.score,
    after.lastScoreDelta + after.lastDefeatBonus,
    `${label}：击败时得分增量应等于 lastScoreDelta + lastDefeatBonus`,
  );
  assert.equal(after.monster.defeated, before.monster.defeated + 1, `${label}：defeatedMonsters 应递增 1`);
  assert.equal(after.monster.index, before.monster.index + 1, `${label}：击败后 monster.index 应递增 1`);
  assert.equal(
    after.monster.index,
    after.monster.defeated + 1,
    `${label}：monster.index 应与 defeatedMonsters 同步（index = defeated + 1）`,
  );
  assert.equal(after.lastDefeated.index, before.monster.index, `${label}：lastDefeated.index 应为被击败怪物的序号`);
  assert.equal(after.lastDefeated.id, before.monster.id, `${label}：lastDefeated.id 应为被击败怪物`);
  assert.equal(after.lastDefeated.name, before.monster.name, `${label}：lastDefeated.name 应为被击败怪物`);
  assert.equal(
    after.lastDefeated.texture,
    MONSTER_TEXTURES[before.monster.id],
    `${label}：lastDefeated.texture 应与被击败怪物资料一致`,
  );
  assert.notEqual(after.monster.id, before.monster.id, `${label}：下一只怪物 id 不应与上一只相同`);
  assert.equal(after.monster.hp, after.monster.maxHp, `${label}：新怪物应回满血`);
  const expectedMaxHp = Math.min(80 + 25 * (after.monster.index - 1), 300);
  assert.equal(
    after.monster.maxHp,
    expectedMaxHp,
    `${label}：怪物最大生命应为 min(80 + 25 * (index - 1), 300)`,
  );
  assert.equal(after.monster.hp, expectedMaxHp, `${label}：新怪物生命应等于血量公式结果`);
}

async function assertResponsiveLayout(targetPage, width, height, label) {
  const canvas = targetPage.locator('#game-container canvas');
  assert.equal(await canvas.count(), 1, `响应式 ${label}：应存在游戏 canvas`);
  assert.equal(await canvas.isVisible(), true, `响应式 ${label}：游戏 canvas 应可见`);
  const canvasBox = await canvas.boundingBox();
  assert.ok(canvasBox, `响应式 ${label}：无法读取 canvas 位置`);
  assert.ok(canvasBox.width > 0 && canvasBox.height > 0, `响应式 ${label}：canvas 尺寸应为正`);
  assert.ok(
    canvasBox.x >= -2 && canvasBox.y >= -2
      && canvasBox.x + canvasBox.width <= width + 2
      && canvasBox.y + canvasBox.height <= height + 2,
    `响应式 ${label}：canvas 应完整位于视口内，实际 ${JSON.stringify(canvasBox)}`,
  );

  const hudSelectors = ['.score-card', '#enemy-status', '#target-bubbles'];
  const hudBoxes = new Map();
  for (const selector of hudSelectors) {
    const locator = targetPage.locator(selector);
    assert.equal(await locator.count(), 1, `响应式 ${label}：应存在 HUD 元素 ${selector}`);
    assert.equal(await locator.isVisible(), true, `响应式 ${label}：HUD 元素 ${selector} 应可见`);
    const box = await locator.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, `响应式 ${label}：HUD 元素 ${selector} 应有尺寸`);
    assert.ok(
      box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1,
      `响应式 ${label}：HUD 元素 ${selector} 不应超出视口，实际 ${JSON.stringify(box)}`,
    );
    hudBoxes.set(selector, box);
  }
  for (let leftIndex = 0; leftIndex < hudSelectors.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < hudSelectors.length; rightIndex += 1) {
      const leftSelector = hudSelectors[leftIndex];
      const rightSelector = hudSelectors[rightIndex];
      assert.equal(
        boxesOverlap(hudBoxes.get(leftSelector), hudBoxes.get(rightSelector)),
        false,
        `响应式 ${label}：${leftSelector} 与 ${rightSelector} 不应重叠`,
      );
    }
  }

  const state = await readState(targetPage);
  const enemy = state.feedback?.enemy;
  assert.ok(enemy && enemy.visible, `响应式 ${label}：怪物应可见`);
  const enemyLeft = canvasBox.x + ((enemy.x - enemy.restDisplayWidth / 2) / LOGICAL_WIDTH) * canvasBox.width;
  const enemyRight = canvasBox.x + ((enemy.x + enemy.restDisplayWidth / 2) / LOGICAL_WIDTH) * canvasBox.width;
  const enemyTop = canvasBox.y + ((enemy.restY - enemy.restDisplayHeight / 2) / LOGICAL_HEIGHT) * canvasBox.height;
  const enemyBottom = canvasBox.y + ((enemy.restY + enemy.restDisplayHeight / 2) / LOGICAL_HEIGHT) * canvasBox.height;
  const boardTop = canvasBox.y + ((920 - 680 / 2) / LOGICAL_HEIGHT) * canvasBox.height;
  const enemyHudBottom = hudBoxes.get('#enemy-status').y + hudBoxes.get('#enemy-status').height;
  assert.ok(
    enemyTop >= enemyHudBottom - 1,
    `响应式 ${label}：怪物顶部 ${enemyTop} 不应压到怪物 HUD 底部 ${enemyHudBottom}`,
  );
  assert.ok(
    enemyBottom <= boardTop + 1,
    `响应式 ${label}：怪物底部 ${enemyBottom} 不应压到棋盘顶部 ${boardTop}`,
  );
  assert.ok(
    enemyLeft >= canvasBox.x - 1 && enemyRight <= canvasBox.x + canvasBox.width + 1,
    `响应式 ${label}：怪物应位于画布水平范围内`,
  );

  const shellBox = await targetPage.locator('#game-shell').boundingBox();
  assert.ok(shellBox, `响应式 ${label}：无法读取 #game-shell 位置`);
  assert.ok(
    shellBox.x >= -1 && shellBox.y >= -1
      && shellBox.x + shellBox.width <= width + 1
      && shellBox.y + shellBox.height <= height + 1,
    `响应式 ${label}：#game-shell 应位于视口内，实际 ${JSON.stringify(shellBox)}`,
  );
}

async function readState(targetPage) {
  return targetPage.evaluate(() => JSON.parse(window.render_game_to_text()));
}

async function screenshot(targetPage, name) {
  await targetPage.screenshot({ path: join(OUTPUT_DIR, name), fullPage: true });
}

function boxesOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x
    && a.y < b.y + b.height && a.y + a.height > b.y;
}
