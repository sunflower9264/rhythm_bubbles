import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import {
  BASE_POINTS,
  BOARD_REFILL_MS,
  DEFEAT_BONUS,
  DUEL_CORE_HITS,
  FRENZY_COINS_PER_BUBBLE,
  MAX_MONSTER_SHIELD,
  MISTAKE_COOLDOWN_MS,
  MISTAKE_PENALTY,
  pointsForCombo,
} from '../src/game/core/GameSession.js';
import { MONSTERS, getMonsterMaxHp, pickNextMonster } from '../src/game/core/enemies.js';
import { ITEMS, ITEM_LIST } from '../src/game/core/items.js';
import { createSeededRandom } from '../src/game/core/level.js';
import {
  BOARD_CENTER_Y,
  BOARD_FRAME_SIZE,
  BOARD_PLAY_SIZE,
  HEIGHT,
  WIDTH,
} from '../src/game/render/renderCatalog.js';

const BASE_URL = process.env.GAME_URL || 'http://127.0.0.1:4174';
const BROWSER_NAME = process.env.BROWSER || 'chromium';
const browserType = { chromium, firefox, webkit }[BROWSER_NAME];
if (!browserType) throw new Error(`Unsupported BROWSER=${BROWSER_NAME}`);

const OUTPUT_DIR = fileURLToPath(new URL(`../output/e2e/${BROWSER_NAME}/`, import.meta.url));
await mkdir(OUTPUT_DIR, { recursive: true });

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const RESPONSIVE_VIEWPORTS = [
  { width: 320, height: 568, label: '320×568', file: '06-responsive-320x568.png' },
  { width: 1280, height: 800, label: '1280×800', file: '07-desktop-1280x800.png' },
];

const BUBBLE_CELL_SIZE = BOARD_PLAY_SIZE / 4;
const BUBBLE_FIRST_X = WIDTH / 2 - BOARD_PLAY_SIZE / 2 + BUBBLE_CELL_SIZE / 2;
const BUBBLE_FIRST_Y = BOARD_CENTER_Y - BOARD_PLAY_SIZE / 2 + BUBBLE_CELL_SIZE / 2;
const BOARD_FRAME_TOP = BOARD_CENTER_Y - BOARD_FRAME_SIZE / 2;
const BOARD_PLAY_BOTTOM = BOARD_CENTER_Y + BOARD_PLAY_SIZE / 2;
const EXPECTED_CANVAS_LABEL = '泡泡侠大战海洋怪游戏区：戳带金圈的泡泡赚泡泡币，使用底部道具打败海洋怪';
const ITEM_IDS = ITEM_LIST.map((item) => item.id);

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
  '#best-score-value',
  '#score-value',
  '.score-card',
];

assertMonsterRegistryUnique();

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
attachPageFailureGates(page, errors);
await attachTelemetryInitScript(page);

try {
  await runMainFlow(page);
  assert.deepEqual(errors, [], `主流程控制台、网络与页面异常应为 0:\n${errors.join('\n')}`);
  await runAllMonsterTraitsFlow();
  await runReducedMotionFlow();
  console.log(
    `Production ${BROWSER_NAME} flow passed: coins economy (no score/bestScore), anti-long-press, 6 globals, 4 active items (vortex/freeze/rainbow/frenzy), 10 distinct monster traits, real-time rAF refill, restart, reduced motion and responsive layouts.`,
  );
} finally {
  await browser.close();
}

function assertMonsterRegistryUnique() {
  assert.equal(MONSTERS.length, 10, '怪物图鉴应包含精确 10 只海洋怪');
  const ids = new Set(MONSTERS.map((m) => m.id));
  const traitIds = new Set(MONSTERS.map((m) => m.traitId));
  const traitNames = new Set(MONSTERS.map((m) => m.traitName));
  const vfxTextures = new Set(MONSTERS.map((m) => m.vfxTexture));
  assert.equal(ids.size, 10, '10 只海洋怪 id 应互不重复');
  assert.equal(traitIds.size, 10, '10 只海洋怪 traitId 应互不重复');
  assert.equal(traitNames.size, 10, '10 只海洋怪 traitName 应互不重复');
  assert.equal(vfxTextures.size, 10, '10 只海洋怪 vfxTexture 应互不重复');
}

function findSeedForMonster(targetId) {
  for (let i = 1; i <= 5000; i += 1) {
    const seed = Math.imul(i, 2654435761) >>> 0;
    if (seed === 0) continue;
    if (pickNextMonster(createSeededRandom(seed)).id === targetId) return seed;
  }
  throw new Error(`找不到初始怪物为 ${targetId} 的确定性 seed`);
}

function attachPageFailureGates(targetPage, errorList) {
  targetPage.on('pageerror', (error) => errorList.push(`pageerror: ${error.message}`));
  targetPage.on('console', (message) => {
    const type = message.type();
    const text = message.text();
    if (type === 'error') {
      errorList.push(`console.error: ${text}`);
    } else if ((type === 'warning' || type === 'warn') && /Unable to (preload|load)/.test(text)) {
      errorList.push(`console.warn: ${text}`);
    }
  });
  targetPage.on('requestfailed', (request) => {
    errorList.push(`requestfailed: ${request.method()} ${request.url()} (${request.failure()?.errorText ?? 'unknown'})`);
  });
  targetPage.on('response', (response) => {
    if (response.status() >= 400) {
      errorList.push(`http ${response.status()}: ${response.url()}`);
    }
  });
}

async function attachTelemetryInitScript(targetPage) {
  await targetPage.addInitScript(() => {
    window.__audioStarts = [];
    window.__drawnTexts = [];
    window.__vibrations = [];
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: (pattern) => {
        window.__vibrations.push(pattern);
        return true;
      },
    });
    const audioPrototype = window.AudioBufferSourceNode?.prototype;
    if (audioPrototype?.start) {
      const original = audioPrototype.start;
      audioPrototype.start = function (...args) {
        if (!this.loop) {
          window.__audioStarts.push(this.buffer ? Number(this.buffer.duration.toFixed(2)) : 0);
        }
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
}

async function runMainFlow(targetPage) {
  const startSeed = findSeedForMonster('jelly');
  await openGame(targetPage, startSeed);
  await assertNoLegacyChrome(targetPage, '进入游戏后');
  await assertContractGlobals(targetPage);
  await assertCanvasAccessibility(targetPage);
  await assertAntiLongPress(targetPage);
  await assertItemDockStructure(targetPage);

  let state = await readState(targetPage);
  assertInitialState(state);
  assert.equal(state.monster.id, 'jelly', '主流程确定性 seed 应以紫莓果冻开局');
  await assertHudSync(targetPage, state, '初始状态');
  await assertResponsiveLayout(targetPage, MOBILE_VIEWPORT.width, MOBILE_VIEWPORT.height, '390×844 初始');
  const initialEnemyHudBox = await targetPage.locator('#enemy-status').boundingBox();
  assert.ok(initialEnemyHudBox && initialEnemyHudBox.height > 0, '初始状态：#enemy-status 应有高度');
  await screenshot(targetPage, '00-initial-playing.png');

  // === Bubble-only contract: tapping above on the monster does nothing ===
  const canvasBox = await getCanvasBox(targetPage, '纯泡泡契约');
  assert.ok(state.feedback?.enemy?.visible, '纯泡泡契约：怪物应可见');
  const monsterPoint = logicalToClientPoint(canvasBox, { x: state.feedback.enemy.x, y: state.feedback.enemy.y });
  await targetPage.touchscreen.tap(monsterPoint.x, monsterPoint.y);
  await targetPage.waitForTimeout(80);
  const afterMonsterTap = await readState(targetPage);
  assert.equal(afterMonsterTap.coins, state.coins, '纯泡泡契约：点击怪物不应改变泡泡币');
  assert.equal(afterMonsterTap.combo, state.combo, '纯泡泡契约：点击怪物不应改变连击');
  assert.equal(afterMonsterTap.monster.hp, state.monster.hp, '纯泡泡契约：点击怪物不应扣血');
  assert.equal(afterMonsterTap.lastSelectedIndex, null, '纯泡泡契约：点击怪物不应记录 lastSelectedIndex');
  assert.equal(afterMonsterTap.remainingTargets, state.remainingTargets, '纯泡泡契约：点击怪物不应清除泡泡');

  // === Insufficient coins click does NOT spend or activate item ===
  await targetPage.locator('#item-dock .item-slot[data-item-id="vortex"]').click({ force: true });
  await targetPage.evaluate(() => window.useItem('vortex'));
  await targetPage.waitForTimeout(60);
  const afterBlockedItem = await readState(targetPage);
  assert.equal(afterBlockedItem.coins, 0, '道具拦截：泡泡币不足时不应扣费');
  assert.equal(afterBlockedItem.lastItemUsed, null, '道具拦截：泡泡币不足时不应激活道具');
  assert.equal(afterBlockedItem.activeBuffs.freezeMs, 0, '道具拦截：不应激活 freeze');
  assert.equal(afterBlockedItem.activeBuffs.rainbowMs, 0, '道具拦截：不应激活 rainbow');

  // === First real pointer tap on plain target bubble (+10 coins, combo 1) ===
  const plainTarget = state.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked && b.kind === 'target')
    ?? state.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked && b.kind !== 'decoy');
  assert.ok(plainTarget, '初始状态：盘面应存在可点目标泡泡');
  const beforeTargetTap = state;
  const audioBeforeTap = await targetPage.evaluate(() => window.__audioStarts.length);
  await dispatchCanvasPointerAt(targetPage, bubbleLogicalPoint(plainTarget), 'pointerdown', 41);
  await targetPage.waitForTimeout(65);
  const pressedState = await readState(targetPage);
  const pressedBubble = pressedState.feedback.transformedBubbles.find((b) => b.index === plainTarget.index);
  assert.ok(pressedBubble, '按压反馈：pointerdown 后目标泡泡应进入按压态');
  assert.equal(pressedBubble.texture, 'bubble-target-press', '按压反馈：应切换为 bubble-target-press 贴图');
  assert.ok(pressedBubble.scaleY < 1, `按压反馈：scaleY 应 < 1，实际 ${pressedBubble.scaleY}`);
  await dispatchCanvasPointerAt(targetPage, bubbleLogicalPoint(plainTarget), 'pointerup', 41);
  await targetPage.waitForFunction(
    (idx) => JSON.parse(window.render_game_to_text()).lastSelectedIndex === idx
      && JSON.parse(window.render_game_to_text()).coins === 10,
    plainTarget.index,
    { timeout: 3000 },
  );
  state = await readState(targetPage);
  const audioAfterTap = await targetPage.evaluate(() => window.__audioStarts.length);
  assert.ok(audioAfterTap - audioBeforeTap >= 3, `音频：首次点击应启动至少 3 个音效源，实际 ${audioAfterTap - audioBeforeTap}`);
  assert.equal(state.coins, beforeTargetTap.coins + BASE_POINTS, '规则：第 1 连击应得 10 泡泡币');
  assert.equal(state.lastCoinDelta, BASE_POINTS, '规则：lastCoinDelta 应为 10');
  assert.equal(state.combo, 1, '规则：第 1 次命中连击应为 1');
  assert.ok(state.lastDamage > 0, '规则：命中目标应造成伤害');
  assert.equal(
    (beforeTargetTap.monster.hp + beforeTargetTap.monster.shield) - (state.monster.hp + state.monster.shield),
    state.lastDamage,
    '规则：怪物总有效血量应减少 lastDamage',
  );
  await assertHudSync(targetPage, state, '首次真实点击目标后');

  // === Wrong normal bubble tap (-10 coins, floor 0, combo reset) ===
  const wrongBubble = state.bubbles.find((b) => !b.isTarget && !b.cleared && !b.inked);
  assert.ok(wrongBubble, '失误测试：盘面应存在普通泡泡');
  const beforeMistake = state;
  state = await tapBubble(targetPage, beforeMistake, wrongBubble.index, { expectedLastSfx: 'wrong-wobble' });
  assert.equal(state.coins, 0, '规则：10 泡泡币点错应扣至 0 且不为负');
  assert.equal(state.lastCoinDelta, -MISTAKE_PENALTY, '规则：lastCoinDelta 应为 -10');
  assert.equal(state.combo, 0, '规则：点错应清空连击');
  assert.equal(state.bubbles[wrongBubble.index].cleared, false, '规则：点错不应清除普通泡泡');
  assert.equal(state.monster.hp, beforeMistake.monster.hp, '规则：点错不应伤害怪物');
  assert.equal(
    state.feedback.wrongWobbleCount,
    beforeMistake.feedback.wrongWobbleCount + 1,
    '反馈：点错应增加 wrongWobbleCount',
  );
  await assertHudSync(targetPage, state, '真实点错普通泡泡后');

  // Verify 0-coin mistake triggers horizontal left-aligned toast below #target-bubbles
  const secondWrongBubble = state.bubbles.find((b) => !b.isTarget && !b.cleared && !b.inked && b.index !== wrongBubble.index);
  assert.ok(secondWrongBubble, '失误测试：盘面应存在第二颗普通泡泡');
  state = await tapBubble(targetPage, state, secondWrongBubble.index, { expectedLastSfx: 'wrong-wobble' });
  assert.equal(state.coins, 0, '规则：0 泡泡币点错仍应保持 0');
  assert.equal(state.lastCoinDelta, 0, '规则：0 泡泡币点错 lastCoinDelta 应为 0');
  const mistakeToast = await readToastState(targetPage);
  assert.equal(mistakeToast.active, true, '提示：0 泡泡币点错后引导 toast 应激活');
  assert.equal(mistakeToast.text.includes('泡泡纸'), false, '文案契约：toast 不得包含“泡泡纸”');
  assertToastHorizontalBelowTargets(mistakeToast, '失误提示 toast');

  // === Real-time rAF board refill (~280ms) BEFORE calling window.advanceTime ===
  let board1Guard = 0;
  while (state.phase === 'playing' && state.board === 1) {
    board1Guard += 1;
    assert.ok(board1Guard <= 20, '真实 rAF 换盘：第 1 盘清空不应超过 20 步');
    const next = pickProgressTarget(state);
    await targetPage.evaluate((idx) => window.selectBubble(idx), next.index);
    state = await readState(targetPage);
  }
  assert.equal(state.phase, 'refilling', '真实 rAF 换盘：清空后应进入 refilling');
  const refillCoins = state.coins;
  const refillCombo = state.combo;
  assert.ok(refillCoins > 0 && refillCombo > 0, '真实 rAF 换盘：清盘后 coins 与 combo 应大于 0');
  await targetPage.waitForFunction(
    () => {
      const current = JSON.parse(window.render_game_to_text());
      return current.phase === 'playing' && current.board === 2;
    },
    null,
    { timeout: Math.max(4000, BOARD_REFILL_MS * 10) },
  );
  state = await readState(targetPage);
  assert.equal(state.coins, refillCoins, '真实 rAF 换盘：换盘后应保留泡泡币');
  assert.equal(state.combo, refillCombo, '真实 rAF 换盘：换盘后应保留连击');
  assert.equal(state.bubbles.length, 16, '真实 rAF 换盘：第 2 盘应有 16 个泡泡');
  assert.equal(state.feedback.audio.recentSfx.includes('board-refill'), true, '真实 rAF 换盘：应播放 board-refill');

  // === Switch to manual rule clock for deterministic debounce, economy & item checks ===
  await enableManualRuleClock(targetPage);

  // Mistake 400ms cooldown debounce check
  const debounceWrong = state.bubbles.find((b) => !b.isTarget && !b.cleared && !b.inked);
  assert.ok(debounceWrong, '防连扣前置：第 2 盘应存在普通泡泡');
  const coinsBeforeDebounce = state.coins;
  await targetPage.evaluate((idx) => window.selectBubble(idx), debounceWrong.index);
  const afterDebounce1 = await readState(targetPage);
  assert.equal(afterDebounce1.coins, Math.max(0, coinsBeforeDebounce - MISTAKE_PENALTY), '防连扣：首次点错应扣 10 币');
  await targetPage.evaluate((idx) => window.selectBubble(idx), debounceWrong.index);
  const afterDebounce2 = await readState(targetPage);
  assert.equal(afterDebounce2.coins, afterDebounce1.coins, '防连扣：400ms 内重复点错不应连扣');
  assert.equal(afterDebounce2.feedback.wrongWobbleCount, afterDebounce1.feedback.wrongWobbleCount, '防连扣：冷却期内不应重复触发错误抖动');
  await targetPage.evaluate((ms) => window.advanceTime(ms), MISTAKE_COOLDOWN_MS + 30);
  await targetPage.evaluate((idx) => window.selectBubble(idx), debounceWrong.index);
  state = await readState(targetPage);
  assert.equal(state.coins, Math.max(0, afterDebounce1.coins - MISTAKE_PENALTY), '防连扣：冷却到期后再次点错应扣 10 币');

  // === Honestly earn >= 400 coins to light up ALL 4 items ===
  state = await earnCoinsUntil(targetPage, state, 400, { minTargets: 3 });
  assert.ok(state.coins >= 400, `经济前置：应赚取 >= 400 泡泡币，实际 ${state.coins}`);
  await assertHudSync(targetPage, state, '所有道具就绪');
  for (const id of ITEM_IDS) {
    const isReady = await targetPage.locator(`#item-dock .item-slot[data-item-id="${id}"]`).evaluate(
      (el) => el.classList.contains('is-ready') && !el.disabled && el.getAttribute('aria-disabled') === 'false',
    );
    assert.equal(isReady, true, `道具栏：400 币时 ${id} 应高亮为 .is-ready 且可点击`);
  }
  await screenshot(targetPage, '01-item-dock-ready.png');

  // === 1) Test FREEZE item (150 coins, 6000ms, 1.5x damage, badge 冰封中) ===
  state = await ensureNormalBoardWithTargets(targetPage, state, 3);
  const beforeFreeze = state;
  await tapItemButton(targetPage, 'freeze');
  await targetPage.waitForFunction(
    () => JSON.parse(window.render_game_to_text()).activeBuffs?.freezeMs > 0,
    null,
    { timeout: 2000 },
  );
  state = await readState(targetPage);
  assert.equal(state.coins, beforeFreeze.coins - ITEMS.freeze.cost, '凝时：应扣除 150 泡泡币');
  assert.ok(state.activeBuffs.freezeMs > 0, '凝时：activeBuffs.freezeMs 应大于 0');
  assert.equal(state.lastItemUsed?.id, 'freeze', '凝时：lastItemUsed.id 应为 freeze');
  assert.equal(state.feedback.audio.recentSfx.includes('item-freeze'), true, '凝时：应播放 item-freeze 音效');
  const freezeBadge = await readDuelBadgeState(targetPage);
  assert.equal(freezeBadge.text, '冰封中', '凝时：#enemy-duel-badge 应显示 冰封中');
  assert.equal(freezeBadge.isFreeze, true, '凝时：#enemy-duel-badge 应带 .is-freeze');
  const freezeHudBox = await targetPage.locator('#enemy-status').boundingBox();
  assert.ok(Math.abs(freezeHudBox.height - initialEnemyHudBox.height) <= 1, '凝时：徽章不应增加 #enemy-status 高度');
  const freezeSlotActive = await targetPage.locator('#item-dock .item-slot[data-item-id="freeze"]').evaluate(
    (el) => el.classList.contains('is-active') && /^\d+s$/.test(el.querySelector('.item-badge')?.textContent ?? ''),
  );
  assert.equal(freezeSlotActive, true, '凝时：按钮应显示 .is-active 与整数秒角标');
  await screenshot(targetPage, '02-buff-freeze-active.png');

  // Verify freeze pauses active trait timers and locks puffer/clam phases
  const freezeBeforeTick = {
    duelRem: state.duel.active ? state.duel.remainingMs : null,
  };
  await targetPage.evaluate(() => window.advanceTime(800));
  state = await readState(targetPage);
  assert.ok(state.activeBuffs.freezeMs > 0, '凝时：800ms 后 freezeMs 应仍大于 0');
  if (freezeBeforeTick.duelRem !== null && state.duel.active) {
    assert.equal(state.duel.remainingMs, freezeBeforeTick.duelRem, '凝时：冰封期间不应推进 prism-core 计时');
  }
  const frozenPuffers = state.bubbles.filter((b) => b.kind === 'puffer' && !b.cleared);
  if (frozenPuffers.length > 0) {
    assert.ok(frozenPuffers.every((b) => b.traitState?.phase === 'golden'), '凝时：冰封期间刺豚应锁定 golden');
  }
  const frozenClams = state.bubbles.filter((b) => b.kind === 'clam' && !b.cleared);
  if (frozenClams.length > 0) {
    assert.ok(frozenClams.every((b) => b.traitState?.phase === 'open'), '凝时：冰封期间贝壳应锁定 open');
  }

  // Verify 1.5x damage during freeze on a plain target
  const frozenPlain = state.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked && b.kind === 'target');
  if (frozenPlain) {
    const beforeFrozenHit = state;
    await targetPage.evaluate((idx) => window.selectBubble(idx), frozenPlain.index);
    state = await readState(targetPage);
    const expectedBase = pointsForCombo(beforeFrozenHit.combo + 1);
    const rawFrozenDmg = Math.ceil(expectedBase * 1.5);
    const expectedFrozenDmg = beforeFrozenHit.monster.id === 'hermit' && beforeFrozenHit.monster.shield > 0
      ? Math.max(1, Math.ceil(rawFrozenDmg * 0.5))
      : rawFrozenDmg;
    assert.equal(
      state.lastDamage,
      expectedFrozenDmg,
      `凝时增伤：冰封期间命中普通目标伤害应为 ${expectedFrozenDmg}，实际 ${state.lastDamage}`,
    );
  }
  // Expire freeze & cooldown cleanly before rainbow test
  await targetPage.evaluate((ms) => window.advanceTime(ms), ITEMS.freeze.durationMs + 100);
  state = await readState(targetPage);
  assert.equal(state.activeBuffs.freezeMs, 0, '凝时：到期后 freezeMs 应归零');

  // === 2) Test RAINBOW item (180 coins, 6000ms, 3x3 splash, 1.5x damage, badge 彩虹中) ===
  state = await earnCoinsUntil(targetPage, state, 220, { minTargets: 3 });
  state = await ensureBoardWithAdjacentTargets(targetPage, state);
  const beforeRainbow = state;
  await tapItemButton(targetPage, 'rainbow');
  await targetPage.waitForFunction(
    () => JSON.parse(window.render_game_to_text()).activeBuffs?.rainbowMs > 0,
    null,
    { timeout: 2000 },
  );
  state = await readState(targetPage);
  assert.equal(state.coins, beforeRainbow.coins - ITEMS.rainbow.cost, '彩虹：应扣除 180 泡泡币');
  assert.ok(state.activeBuffs.rainbowMs > 0, '彩虹：activeBuffs.rainbowMs 应大于 0');
  assert.equal(state.lastItemUsed?.id, 'rainbow', '彩虹：lastItemUsed.id 应为 rainbow');
  assert.equal(state.feedback.audio.recentSfx.includes('item-rainbow'), true, '彩虹：应播放 item-rainbow 音效');
  const rainbowBadge = await readDuelBadgeState(targetPage);
  assert.equal(rainbowBadge.text, '彩虹中', '彩虹：#enemy-duel-badge 应显示 彩虹中');
  assert.equal(rainbowBadge.isRainbow, true, '彩虹：#enemy-duel-badge 应带 .is-rainbow');
  await screenshot(targetPage, '03-buff-rainbow-active.png');

  // Verify 3x3 Chebyshev splash clears multiple targets (ensure monster won't die on the origin hit alone)
  if (state.monster.hp <= 45) {
    state = await ensureMonsterWithHpAbove(targetPage, state, 50);
    state = await ensureBoardWithAdjacentTargets(targetPage, state);
  }
  const splashTarget = findTargetWithAdjacentTarget(state);
  assert.ok(splashTarget, '彩虹溅射前置：应存在含相邻目标的泡泡');
  const beforeSplash = state;
  await targetPage.evaluate((idx) => window.selectBubble(idx), splashTarget.index);
  state = await readState(targetPage);
  assert.ok(
    state.lastClearedIndices.length >= 2,
    `彩虹溅射：命中应连带清除至少 2 颗目标泡泡，实际 ${JSON.stringify(state.lastClearedIndices)}`,
  );
  assert.ok(state.lastDamage >= Math.ceil(pointsForCombo(beforeSplash.combo + 1) * 1.5) || beforeSplash.monster.id === 'hermit', '彩虹增伤：溅射总伤害应体现 1.5× 增幅');

  await targetPage.evaluate((ms) => window.advanceTime(ms), ITEMS.rainbow.durationMs + 100);
  state = await readState(targetPage);
  assert.equal(state.activeBuffs.rainbowMs, 0, '彩虹：到期后 rainbowMs 应归零');

  // === 3) Test VORTEX item (120 coins, clears ALL remaining targets on board) ===
  state = await earnCoinsUntil(targetPage, state, 140, { minTargets: 3 });
  state = await ensureNormalBoardWithTargets(targetPage, state, 3);
  const beforeVortex = state;
  const targetsBeforeVortex = beforeVortex.remainingTargets;
  await tapItemButton(targetPage, 'vortex');
  await targetPage.waitForFunction(
    () => JSON.parse(window.render_game_to_text()).lastItemUsed?.id === 'vortex',
    null,
    { timeout: 2000 },
  );
  state = await readState(targetPage);
  assert.equal(state.lastItemUsed?.id, 'vortex', '旋涡：lastItemUsed.id 应为 vortex');
  assert.ok(state.lastItemUsed.clearedIndices.length >= targetsBeforeVortex, '旋涡：应清除全部剩余目标泡泡');
  assert.ok(state.lastDamage > 0, '旋涡：应造成总伤害');
  assert.equal(state.feedback.audio.recentSfx.includes('item-vortex'), true, '旋涡：应播放 item-vortex 音效');
  if (!state.lastDefeated) {
    assert.equal(state.remainingTargets, 0, '旋涡：清盘后 remainingTargets 应为 0');
    assert.equal(state.phase, 'refilling', '旋涡：清盘后应进入 refilling');
    assert.equal(
      state.coins,
      beforeVortex.coins - ITEMS.vortex.cost + state.lastCoinDelta,
      '旋涡：泡泡币结算应精确为 扣除120 + 实际清除奖励',
    );
  }
  await targetPage.evaluate((ms) => window.advanceTime(ms), BOARD_REFILL_MS + 400);
  state = await readState(targetPage);

  // === 4) Test FRENZY item (300 coins, 16 golden bubbles, 5 coins/bubble anti-loop) ===
  state = await earnCoinsUntil(targetPage, state, 320, { minTargets: 1 });
  // Ensure monster has enough HP to cleanly measure 4 frenzy swipes without accidental defeat bonus confusion
  const beforeFrenzy = state;
  await tapItemButton(targetPage, 'frenzy');
  await targetPage.waitForFunction(
    () => JSON.parse(window.render_game_to_text()).boardKind === 'frenzy',
    null,
    { timeout: 2000 },
  );
  state = await readState(targetPage);
  assert.equal(state.boardKind, 'frenzy', '黄金潮：boardKind 应为 frenzy');
  assert.equal(state.targetCount, 16, '黄金潮：应有 16 颗目标泡泡');
  assert.equal(state.bubbles.every((b) => b.isTarget && !b.cleared), true, '黄金潮：全部 16 颗泡泡均应为可点目标');
  assert.equal(state.coins, beforeFrenzy.coins - ITEMS.frenzy.cost, '黄金潮：应扣除 300 泡泡币');
  assert.equal(state.feedback.audio.recentSfx.includes('frenzy-start'), true, '黄金潮：应播放 frenzy-start 音效');
  await screenshot(targetPage, '04-frenzy-board.png');

  // Swipe row 0 (4 golden bubbles) smoothly
  const coinsBeforeSwipe = state.coins;
  const rowBubbles = state.bubbles.slice(0, 4);
  await dispatchCanvasPointerAt(targetPage, bubbleLogicalPoint(rowBubbles[0]), 'pointerdown', 77);
  for (const bubble of rowBubbles) {
    await dispatchCanvasPointerAt(targetPage, bubbleLogicalPoint(bubble), 'pointermove', 77);
  }
  await dispatchCanvasPointerAt(targetPage, bubbleLogicalPoint(rowBubbles[3]), 'pointerup', 77);
  await targetPage.waitForFunction(
    () => JSON.parse(window.render_game_to_text()).remainingTargets === 12
      || JSON.parse(window.render_game_to_text()).lastDefeated !== null,
    null,
    { timeout: 2000 },
  );
  state = await readState(targetPage);
  assert.equal(state.remainingTargets, 12, '黄金潮滑动：整行 4 泡连续滑动应精确清除 4 颗');
  assert.equal(rowBubbles.every((b) => state.bubbles[b.index].cleared), true, '黄金潮滑动：第 1 行 4 颗泡泡应全部清除');
  const expectedFrenzyGain = 4 * FRENZY_COINS_PER_BUBBLE
    + (state.lastDefeated ? DEFEAT_BONUS + state.lastBountyRecovered : 0);
  assert.equal(
    state.coins - coinsBeforeSwipe,
    expectedFrenzyGain,
    `黄金潮经济：每颗泡泡应严格产出 ${FRENZY_COINS_PER_BUBBLE} 币（4 颗=${4 * FRENZY_COINS_PER_BUBBLE}），实际净增 ${state.coins - coinsBeforeSwipe}`,
  );
  assert.ok(16 * FRENZY_COINS_PER_BUBBLE < ITEMS.frenzy.cost, '防无限循环：黄金潮全盘总产出应严格低于 300 成本');

  // === Verify restartGame() resets everything cleanly ===
  await targetPage.evaluate(() => window.restartGame());
  await targetPage.waitForFunction(
    () => {
      const s = JSON.parse(window.render_game_to_text());
      return s.coins === 0 && s.combo === 0 && s.monster.index === 1 && s.boardKind === 'normal';
    },
    null,
    { timeout: 2000 },
  );
  state = await readState(targetPage);
  assert.equal(state.coins, 0, '重开：coins 应归零');
  assert.equal(state.combo, 0, '重开：combo 应归零');
  assert.deepEqual(state.activeBuffs, { freezeMs: 0, rainbowMs: 0 }, '重开：activeBuffs 应归零');
  assert.equal(state.monster.index, 1, '重开：monster.index 应重置为 1');
  assert.equal(state.boardKind, 'normal', '重开：boardKind 应重置为 normal');
  assert.equal(state.monster.maxHp, getMonsterMaxHp(1), '重开：初始怪物最大血量应匹配公式');

  // === Responsive layout checks across 320x568 and 1280x800 ===
  for (const vp of RESPONSIVE_VIEWPORTS) {
    await targetPage.setViewportSize({ width: vp.width, height: vp.height });
    await targetPage.waitForTimeout(260);
    await assertResponsiveLayout(targetPage, vp.width, vp.height, vp.label);
    await screenshot(targetPage, vp.file);
  }
  await targetPage.setViewportSize(MOBILE_VIEWPORT);
  await targetPage.waitForTimeout(200);
}

async function runAllMonsterTraitsFlow() {
  const traitContext = await browser.newContext({
    viewport: MOBILE_VIEWPORT,
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
  });
  const traitPage = await traitContext.newPage();
  const traitErrors = [];
  attachPageFailureGates(traitPage, traitErrors);
  await attachTelemetryInitScript(traitPage);

  try {
    // 1. octo: ink-wipe via real pointer swipe + showcase screenshot
    await openGame(traitPage, findSeedForMonster('octo'));
    let s = await readState(traitPage);
    assert.equal(s.monster.id, 'octo');
    assert.equal(s.traitId ?? s.monster.traitId, 'ink-wipe');
    await traitPage.waitForTimeout(200);
    await screenshot(traitPage, '05-trait-showcase.png');
    const inkedCells = s.bubbles.filter((b) => b.inked);
    assert.equal(inkedCells.length, 4, '莓墨章鱼：开局应覆盖精确 2×2 共 4 格墨雾');
    const inkedTarget = inkedCells.find((b) => b.isTarget) ?? inkedCells[0];
    const inkedNeighbor = inkedCells.find((b) => b.index !== inkedTarget.index);
    await dispatchCanvasPointerAt(traitPage, bubbleLogicalPoint(inkedTarget), 'pointerdown', 91);
    await dispatchCanvasPointerAt(traitPage, bubbleLogicalPoint(inkedNeighbor), 'pointermove', 91);
    await dispatchCanvasPointerAt(traitPage, bubbleLogicalPoint(inkedNeighbor), 'pointerup', 91);
    await traitPage.waitForFunction(
      (idx) => !JSON.parse(window.render_game_to_text()).bubbles[idx]?.inked,
      inkedTarget.index,
      { timeout: 2000 },
    );
    s = await readState(traitPage);
    assert.equal(s.bubbles[inkedTarget.index].inked, false, '莓墨章鱼：滑擦应清除目标格墨雾');
    assert.equal(s.bubbles[inkedNeighbor.index].inked, false, '莓墨章鱼：连续滑擦应清除相邻格墨雾');
    assert.equal(s.lastCoinDelta, 0, '莓墨章鱼：擦墨不应扣币');
    if (inkedTarget.isTarget) {
      assert.equal(s.bubbles[inkedTarget.index].traitState?.inkBonus, true, '莓墨章鱼：擦净目标应标记 inkBonus');
      await traitPage.evaluate((idx) => window.selectBubble(idx), inkedTarget.index);
      s = await readState(traitPage);
      assert.equal(s.lastTraitEvent?.code, 'ink-clean', '莓墨章鱼：击破擦净目标应触发 ink-clean');
    }

    // 2. jelly: split-pop (giant -> 2 mini -> double-split)
    await openGame(traitPage, findSeedForMonster('jelly'));
    await enableManualRuleClock(traitPage);
    s = await readState(traitPage);
    const giant = s.bubbles.find((b) => b.kind === 'giant' && !b.cleared);
    assert.ok(giant, '紫莓果冻：开局应有 giant 泡泡');
    await traitPage.evaluate((idx) => window.selectBubble(idx), giant.index);
    s = await readState(traitPage);
    const minis = s.bubbles.filter((b) => b.kind === 'mini' && !b.cleared && b.traitState?.splitGroup === giant.traitState?.splitGroup);
    assert.equal(minis.length, 2, '紫莓果冻：击破 giant 应分裂出 2 颗 mini');
    await traitPage.evaluate((idx) => window.selectBubble(idx), minis[0].index);
    await traitPage.evaluate((idx) => window.selectBubble(idx), minis[1].index);
    s = await readState(traitPage);
    assert.equal(s.lastTraitEvent?.code, 'double-split', '紫莓果冻：限时连爆两颗 mini 应触发 double-split');

    // 3. angler: decoy-pop (0 penalty) + lantern truth-reveal
    await openGame(traitPage, findSeedForMonster('angler'));
    await enableManualRuleClock(traitPage);
    s = await readState(traitPage);
    const decoy = s.bubbles.find((b) => b.kind === 'decoy' && !b.cleared);
    const lantern = s.bubbles.find((b) => b.kind === 'lantern' && !b.cleared);
    assert.ok(decoy && lantern, '灯笼骗骗鱼：开局应含 decoy 与 lantern');
    const coinsBeforeDecoy = s.coins;
    await traitPage.evaluate((idx) => window.selectBubble(idx), decoy.index);
    s = await readState(traitPage);
    assert.equal(s.coins, coinsBeforeDecoy, '灯笼骗骗鱼：点中 decoy 不应扣币');
    await traitPage.evaluate((idx) => window.selectBubble(idx), lantern.index);
    s = await readState(traitPage);
    assert.equal(s.lastTraitEvent?.code, 'truth-reveal', '灯笼骗骗鱼：点中 lantern 应触发 truth-reveal');
    assert.equal(s.bubbles.every((b) => b.cleared || b.kind !== 'decoy'), true, '灯笼骗骗鱼：真灯笼应引爆全部剩余 decoy');

    // 4. hermit: initial shield 40, 0.5x dmg reduction, weakpoint shell-shatter
    await openGame(traitPage, findSeedForMonster('hermit'));
    await enableManualRuleClock(traitPage);
    s = await readState(traitPage);
    assert.equal(s.monster.shield, MAX_MONSTER_SHIELD, '铠潮寄居蟹：开局应带 40 护盾');
    const hermitPlain = s.bubbles.find((b) => b.kind === 'target' && !b.cleared);
    if (hermitPlain) {
      await traitPage.evaluate((idx) => window.selectBubble(idx), hermitPlain.index);
      s = await readState(traitPage);
      assert.equal(s.lastDamage, Math.max(1, Math.ceil(BASE_POINTS * 0.5)), '铠潮寄居蟹：有盾时普通命中伤害应减半');
    }
    const wp = s.bubbles.find((b) => b.kind === 'weakpoint' && !b.cleared);
    assert.ok(wp, '铠潮寄居蟹：应存在巡边弱点 weakpoint');
    await traitPage.evaluate((idx) => window.selectBubble(idx), wp.index);
    s = await readState(traitPage);
    assert.equal(s.monster.shield, 0, '铠潮寄居蟹：击破 weakpoint 应碎盾归零');
    assert.equal(s.lastTraitEvent?.code, 'shell-shatter', '铠潮寄居蟹：击破 weakpoint 应触发 shell-shatter');

    // 5. manta: 3 stream targets chained -> tide-surge
    await openGame(traitPage, findSeedForMonster('manta'));
    await enableManualRuleClock(traitPage);
    s = await readState(traitPage);
    const streams = s.bubbles
      .filter((b) => b.kind === 'stream' && !b.cleared)
      .sort((a, b) => (a.traitState?.order ?? 0) - (b.traitState?.order ?? 0));
    assert.equal(streams.length, 3, '星翼魔鬼鱼：开局应有 3 颗洋流泡');
    for (const st of streams) {
      await traitPage.evaluate((idx) => window.selectBubble(idx, { isSwipe: true }), st.index);
    }
    s = await readState(traitPage);
    assert.equal(s.lastTraitEvent?.code, 'tide-surge', '星翼魔鬼鱼：连滑 3 颗洋流泡应触发 tide-surge');

    // 6. puffer: golden breath window -> peak-pop
    await openGame(traitPage, findSeedForMonster('puffer'));
    await enableManualRuleClock(traitPage);
    await traitPage.evaluate(() => window.advanceTime(1000));
    s = await readState(traitPage);
    const pufferGolden = s.bubbles.find((b) => b.kind === 'puffer' && !b.cleared && b.traitState?.phase === 'golden');
    assert.ok(pufferGolden, '泡泡刺豚：1000ms 时应处于 golden 窗口');
    await traitPage.evaluate((idx) => window.selectBubble(idx), pufferGolden.index);
    s = await readState(traitPage);
    assert.equal(s.lastTraitEvent?.code, 'peak-pop', '泡泡刺豚：金色窗口命中应触发 peak-pop');

    // 7. clam: closed pry (0 penalty) + open pearl-double (2x)
    await openGame(traitPage, findSeedForMonster('clam'));
    await enableManualRuleClock(traitPage);
    await traitPage.evaluate(() => window.advanceTime(300));
    s = await readState(traitPage);
    const closedClam = s.bubbles.find((b) => b.kind === 'clam' && !b.cleared && b.traitState?.phase === 'closed');
    assert.ok(closedClam, '珍珠贝贝：交错周期应存在 closed 贝壳');
    const coinsBeforePry = s.coins;
    await traitPage.evaluate((idx) => window.selectBubble(idx), closedClam.index);
    s = await readState(traitPage);
    assert.equal(s.coins, coinsBeforePry, '珍珠贝贝：轻点 closed 贝壳撬开不应扣币');
    assert.equal(s.bubbles[closedClam.index].traitState?.phase, 'open', '珍珠贝贝：撬开后应进入 open 态');
    await traitPage.evaluate((idx) => window.selectBubble(idx), closedClam.index);
    s = await readState(traitPage);
    assert.equal(s.lastTraitEvent?.code, 'pearl-double', '珍珠贝贝：击破 open 贝壳应触发 pearl-double');

    // 8. shark: intercept before escape -> shark-catch
    await openGame(traitPage, findSeedForMonster('shark'));
    await enableManualRuleClock(traitPage);
    s = await readState(traitPage);
    const shark = s.bubbles.find((b) => b.kind === 'shark' && !b.cleared);
    assert.ok(shark, '浪花小鲨：开局应有 shark 目标');
    await traitPage.evaluate((idx) => window.selectBubble(idx), shark.index);
    s = await readState(traitPage);
    assert.equal(s.lastTraitEvent?.code, 'shark-catch', '浪花小鲨：拦截小鲨应触发 shark-catch');

    // 9. star: twin resonance -> supernova
    await openGame(traitPage, findSeedForMonster('star'));
    await enableManualRuleClock(traitPage);
    s = await readState(traitPage);
    const twins = s.bubbles.filter((b) => b.kind === 'twin' && !b.cleared);
    assert.equal(twins.length, 2, '甜芒海星：开局应有 2 颗双子泡');
    await traitPage.evaluate((idx) => window.selectBubble(idx), twins[0].index);
    s = await readState(traitPage);
    assert.ok((s.bubbles[twins[1].index].traitState?.resonantMs ?? 0) > 0, '甜芒海星：击破首颗后伙伴应进入共振倒计时');
    await traitPage.evaluate((idx) => window.selectBubble(idx), twins[1].index);
    s = await readState(traitPage);
    assert.equal(s.lastTraitEvent?.code, 'supernova', '甜芒海星：限时击破共振伙伴应触发 supernova');

    // 10. narwhal: 3-tap prism-core crack progression + shatter aurora-pierce
    await openGame(traitPage, findSeedForMonster('narwhal'));
    await enableManualRuleClock(traitPage);
    s = await readState(traitPage);
    assert.equal(s.duel.active, true, '霜糖独角鲸：开局应激活 prism-core 计时');
    assert.equal(s.duel.hitsRequired, DUEL_CORE_HITS, '霜糖独角鲸：破核需 3 次命中');
    const coreIdx = s.duel.bubbleIndex;
    assert.equal(s.bubbles[coreIdx].kind, 'prism-core', '霜糖独角鲸：核心格应为 prism-core');

    // Tap 1 & 2
    await traitPage.evaluate((idx) => window.selectBubble(idx), coreIdx);
    s = await readState(traitPage);
    assert.deepEqual(s.lastCoreHit, { index: coreIdx, hitsDone: 1, hitsRemaining: 2, hitsRequired: 3 }, '霜糖独角鲸：第 1 击应为 1/3');
    await traitPage.evaluate((idx) => window.selectBubble(idx), coreIdx);
    s = await readState(traitPage);
    assert.deepEqual(s.lastCoreHit, { index: coreIdx, hitsDone: 2, hitsRemaining: 1, hitsRequired: 3 }, '霜糖独角鲸：第 2 击应为 2/3');

    // Tap 3 shatter
    await traitPage.evaluate((idx) => window.selectBubble(idx), coreIdx);
    s = await readState(traitPage);
    assert.equal(s.duel.active, false, '霜糖独角鲸：第 3 击碎核后 duel 应结束');
    assert.equal(s.lastTraitEvent?.code, 'aurora-pierce', '霜糖独角鲸：第 3 击应触发 aurora-pierce');
    const iceRow = s.lastTraitEvent.rowIndex;
    if (!s.lastDefeated) {
      assert.equal(
        s.bubbles.filter((b) => b.row === iceRow && b.isTarget && !b.cleared).length,
        0,
        '霜糖独角鲸：极光贯通应清除整排冰核目标',
      );
    } else {
      assert.ok(s.lastTraitEvent.indices.includes(coreIdx), '霜糖独角鲸：碎核击杀应记录核心泡清除');
    }

    assert.deepEqual(traitErrors, [], `10 怪机制验证控制台/网络异常应为 0:\n${traitErrors.join('\n')}`);
  } finally {
    await traitContext.close();
  }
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
  attachPageFailureGates(reducedPage, reducedErrors);
  await attachTelemetryInitScript(reducedPage);
  try {
    await openGame(reducedPage, findSeedForMonster('jelly'));
    await reducedPage.waitForTimeout(150);
    let state = await readState(reducedPage);
    assert.equal(state.feedback.enemy.breathing, false, '减少动态效果：怪物不应呼吸');
    const target = state.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked && b.kind === 'target')
      ?? state.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked && b.kind !== 'decoy');
    assert.ok(target, '减少动态效果：盘面应有可点目标泡泡');
    const canvasBox = await getCanvasBox(reducedPage, '减少动态效果');
    const pt = logicalToClientPoint(canvasBox, bubbleLogicalPoint(target));
    await reducedPage.touchscreen.tap(pt.x, pt.y);
    await reducedPage.waitForFunction(
      () => JSON.parse(window.render_game_to_text()).coins === 10,
      null,
      { timeout: 2000 },
    );
    state = await readState(reducedPage);
    assert.equal(state.feedback.activeDroplets, 0, '减少动态效果：不应生成粒子');
    assert.equal(await reducedPage.evaluate(() => window.__vibrations.length), 0, '减少动态效果：不应触发震动');

    const wrong = state.bubbles.find((b) => !b.isTarget && !b.cleared && !b.inked);
    const wrongPt = logicalToClientPoint(canvasBox, bubbleLogicalPoint(wrong));
    await reducedPage.touchscreen.tap(wrongPt.x, wrongPt.y);
    await reducedPage.waitForFunction(
      () => JSON.parse(window.render_game_to_text()).coins === 0,
      null,
      { timeout: 2000 },
    );
    const wrong2 = state.bubbles.find((b) => !b.isTarget && !b.cleared && !b.inked && b.index !== wrong.index);
    const wrong2Pt = logicalToClientPoint(canvasBox, bubbleLogicalPoint(wrong2));
    await reducedPage.touchscreen.tap(wrong2Pt.x, wrong2Pt.y);
    await reducedPage.waitForFunction(
      (idx) => JSON.parse(window.render_game_to_text()).lastSelectedIndex === idx,
      wrong2.index,
      { timeout: 2000 },
    );
    await reducedPage.waitForFunction(
      () => {
        const el = document.querySelector('#level-toast');
        return el && el.classList.contains('is-active') && getComputedStyle(el).opacity === '1';
      },
      null,
      { timeout: 1000 },
    );
    const toast = await readToastState(reducedPage);
    assert.equal(toast.active, true, '减少动态效果：0 币失误 toast 应激活');
    assert.equal(toast.opacity, '1', '减少动态效果：toast 应保持静态 opacity=1');
    assert.equal(toast.visibility, 'visible', '减少动态效果：toast 应保持可见');
    assertToastHorizontalBelowTargets(toast, '减少动态效果失误提示');

    assert.deepEqual(reducedErrors, [], `减少动态效果控制台/网络异常应为 0:\n${reducedErrors.join('\n')}`);
  } finally {
    await reducedContext.close();
  }
}

async function openGame(targetPage, seed) {
  const url = seed ? `${BASE_URL}?seed=${seed}` : BASE_URL;
  await targetPage.goto(url, { waitUntil: 'networkidle' });
  await targetPage.locator('#loading-screen').waitFor({ state: 'hidden', timeout: 15000 });
  await targetPage.waitForFunction(
    () => typeof window.render_game_to_text === 'function'
      && JSON.parse(window.render_game_to_text()).phase === 'playing',
    null,
    { timeout: 15000 },
  );
}

async function enableManualRuleClock(targetPage) {
  await targetPage.evaluate(() => window.advanceTime(0));
}

async function assertContractGlobals(targetPage) {
  const info = await targetPage.evaluate(() => ({
    hasStrikeMonster: 'strikeMonster' in window,
    render: typeof window.render_game_to_text === 'function',
    advance: typeof window.advanceTime === 'function',
    start: typeof window.startGame === 'function',
    restart: typeof window.restartGame === 'function',
    select: typeof window.selectBubble === 'function',
    useItem: typeof window.useItem === 'function',
  }));
  assert.equal(info.hasStrikeMonster, false, '自动化契约：不应暴露 window.strikeMonster');
  assert.equal(
    info.render && info.advance && info.start && info.restart && info.select && info.useItem,
    true,
    '自动化契约：应暴露精确 6 个全局 API',
  );
}

async function assertCanvasAccessibility(targetPage) {
  const meta = await targetPage.evaluate(() => {
    const container = document.querySelector('#game-container');
    const canvas = container?.querySelector('canvas');
    return {
      hidden: container?.getAttribute('aria-hidden') ?? null,
      role: canvas?.getAttribute('role') ?? null,
      label: canvas?.getAttribute('aria-label') ?? null,
    };
  });
  assert.equal(meta.hidden, null, '可访问性：#game-container 不应隐藏游戏区');
  assert.equal(meta.role, 'img', '可访问性：canvas 应暴露 role="img"');
  assert.equal(meta.label, EXPECTED_CANVAS_LABEL, '可访问性：canvas aria-label 应匹配最新泡泡币与道具说明');
}

async function assertAntiLongPress(targetPage) {
  const guard = await targetPage.evaluate(() => {
    const inspect = (sel) => {
      const el = document.querySelector(sel);
      const style = el ? getComputedStyle(el) : null;
      return {
        exists: Boolean(el),
        userSelect: style?.userSelect || style?.webkitUserSelect || '',
        touchAction: style?.touchAction || '',
      };
    };
    const blocked = (el, type) => {
      if (!el) return false;
      const ev = new Event(type, { bubbles: true, cancelable: true });
      return !el.dispatchEvent(ev) && ev.defaultPrevented;
    };
    const canvas = document.querySelector('#game-container canvas');
    const enemyName = document.querySelector('#enemy-name');
    const imgs = [...document.querySelectorAll('img')].map((img) => ({
      cls: img.className,
      draggable: img.getAttribute('draggable'),
    }));
    const dockImgs = [...document.querySelectorAll('#item-dock img')].map((img) => img.getAttribute('draggable'));
    return {
      html: inspect('html'),
      body: inspect('body'),
      shell: inspect('#game-shell'),
      enemyName: inspect('#enemy-name'),
      canvas: inspect('#game-container canvas'),
      imgs,
      dockImgs,
      canvasBlocked: ['contextmenu', 'selectstart', 'dragstart'].every((t) => blocked(canvas, t)),
      hudBlocked: ['contextmenu', 'selectstart', 'dragstart'].every((t) => blocked(enemyName, t)),
    };
  });
  for (const key of ['html', 'body', 'shell', 'enemyName', 'canvas']) {
    assert.equal(guard[key].exists, true, `防长按：缺少节点 ${key}`);
    assert.equal(guard[key].userSelect, 'none', `防长按：${key} user-select 应为 none`);
  }
  for (const key of ['html', 'body', 'shell', 'canvas']) {
    assert.equal(guard[key].touchAction, 'none', `防长按：${key} touch-action 应为 none`);
  }
  assert.equal(guard.dockImgs.length, 4, '防长按：#item-dock 应有 4 张道具图标');
  assert.ok(guard.imgs.every((img) => img.draggable === 'false'), `防长按：所有图片均应 draggable="false"，实际 ${JSON.stringify(guard.imgs)}`);
  assert.equal(guard.canvasBlocked, true, '防长按：canvas 应拦截 contextmenu/selectstart/dragstart');
  assert.equal(guard.hudBlocked, true, '防长按：HUD 文本应拦截 contextmenu/selectstart/dragstart');
}

async function assertItemDockStructure(targetPage) {
  const dockInfo = await targetPage.evaluate(() => {
    const dock = document.querySelector('#item-dock');
    if (!dock) return null;
    const buttons = [...dock.querySelectorAll('.item-slot')].map((btn) => ({
      tag: btn.tagName,
      type: btn.getAttribute('type'),
      id: btn.dataset.itemId,
      disabled: btn.disabled,
      ariaDisabled: btn.getAttribute('aria-disabled'),
      hasImg: Boolean(btn.querySelector('img')),
    }));
    return { buttons };
  });
  assert.ok(dockInfo, '道具栏：应存在 #item-dock');
  assert.equal(dockInfo.buttons.length, 4, '道具栏：应有精确 4 个 .item-slot 按钮');
  assert.deepEqual(dockInfo.buttons.map((b) => b.id), ITEM_IDS, '道具栏：4 个道具顺序与 id 应匹配契约');
  for (const btn of dockInfo.buttons) {
    assert.equal(btn.tag, 'BUTTON', `道具栏：${btn.id} 应为 <button>`);
    assert.equal(btn.type, 'button', `道具栏：${btn.id} 应为 type="button"`);
    assert.equal(btn.hasImg, true, `道具栏：${btn.id} 应包含图标 img`);
  }
}

async function assertNoLegacyChrome(targetPage, contextLabel) {
  for (const selector of FORBIDDEN_SELECTORS) {
    assert.equal(await targetPage.locator(selector).count(), 0, `${contextLabel}：不应存在旧元素 ${selector}`);
  }
  const hudText = await targetPage.evaluate(() => document.querySelector('#hud')?.textContent ?? '');
  assert.equal(hudText.includes('战绩'), false, `${contextLabel}：HUD 不应包含“战绩”`);
  assert.equal(hudText.includes('最佳'), false, `${contextLabel}：HUD 不应包含“最佳”`);
  assert.equal(hudText.includes('泡泡纸'), false, `${contextLabel}：HUD 不应包含“泡泡纸”`);
  const extraButtons = await targetPage.evaluate(
    () => [...document.querySelectorAll('button')].filter((b) => !b.closest('#item-dock')).length,
  );
  assert.equal(extraButtons, 0, `${contextLabel}：除 #item-dock 外不应存在其他 <button>`);
}

function assertInitialState(state) {
  assert.equal(state.phase, 'playing');
  assert.equal(state.coins, 0);
  assert.equal('score' in state, false, '快照契约：不应包含 score');
  assert.equal('bestScore' in state, false, '快照契约：不应包含 bestScore');
  assert.equal(state.combo, 0);
  assert.equal(state.board, 1);
  assert.equal(state.boardKind, 'normal');
  assert.equal(state.monster.index, 1);
  assert.equal(state.monster.defeated, 0);
  assert.equal(state.bubbles.length, 16);
  assert.equal(state.items.length, 4);
  assert.deepEqual(state.activeBuffs, { freezeMs: 0, rainbowMs: 0 });
}

async function assertHudSync(targetPage, state, label) {
  const coinText = await targetPage.locator('#coin-value').textContent();
  assert.equal(coinText?.trim(), String(state.coins), `${label}：#coin-value 应与快照 coins 同步`);
  const nameText = await targetPage.locator('#enemy-name').textContent();
  assert.equal(nameText?.trim(), state.monster.name, `${label}：#enemy-name 应与快照同步`);
  const countText = await targetPage.locator('#monster-count').textContent();
  assert.equal(countText?.trim(), `第 ${state.monster.index} 只`, `${label}：#monster-count 应与快照同步`);
}

async function readDuelBadgeState(targetPage) {
  return targetPage.evaluate(() => {
    const el = document.querySelector('#enemy-duel-badge');
    return {
      text: el?.textContent?.trim() ?? '',
      isFreeze: Boolean(el?.classList.contains('is-freeze')),
      isRainbow: Boolean(el?.classList.contains('is-rainbow')),
      isDuel: Boolean(el?.classList.contains('is-duel')),
      isBounty: Boolean(el?.classList.contains('is-bounty')),
      isTrait: Boolean(el?.classList.contains('is-trait')),
    };
  });
}

async function readToastState(targetPage) {
  return targetPage.evaluate(() => {
    const toast = document.querySelector('#level-toast');
    const targets = document.querySelector('#target-bubbles');
    const tRect = toast?.getBoundingClientRect();
    const bRect = targets?.getBoundingClientRect();
    const style = toast ? getComputedStyle(toast) : null;
    return {
      active: Boolean(toast?.classList.contains('is-active')),
      text: toast?.textContent?.trim() ?? '',
      opacity: style?.opacity ?? '',
      visibility: style?.visibility ?? '',
      top: tRect?.top ?? 0,
      targetsBottom: bRect?.bottom ?? 0,
      transform: style?.transform ?? '',
    };
  });
}

function assertToastHorizontalBelowTargets(toast, label) {
  assert.ok(toast.top >= toast.targetsBottom - 2, `${label}：toast 应位于 #target-bubbles 正下方（top=${toast.top}, targetsBottom=${toast.targetsBottom}）`);
  const matrix = toast.transform.match(/^matrix\(([^)]+)\)$/);
  if (matrix) {
    const [, b] = matrix[1].split(',').map((v) => Number(v.trim()));
    assert.ok(Math.abs(b) < 0.01, `${label}：toast 应水平 0 度无旋转，实际 transform=${toast.transform}`);
  }
}

async function tapItemButton(targetPage, itemId) {
  const locator = targetPage.locator(`#item-dock .item-slot[data-item-id="${itemId}"]`);
  await locator.waitFor({ state: 'visible', timeout: 2000 });
  await targetPage.waitForFunction(
    (id) => {
      const btn = document.querySelector(`#item-dock .item-slot[data-item-id="${id}"]`);
      return btn && !btn.disabled;
    },
    itemId,
    { timeout: 2000 },
  );
  await locator.tap();
}

function pickProgressTarget(state) {
  return state.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked && b.kind !== 'decoy')
    ?? state.bubbles.find((b) => b.isTarget && !b.cleared && b.inked)
    ?? state.bubbles.find((b) => b.isTarget && !b.cleared);
}

async function earnCoinsUntil(targetPage, initialState, minCoins, { minTargets = 1 } = {}) {
  let state = initialState;
  let guard = 0;
  while (state.coins < minCoins || state.phase === 'refilling' || state.remainingTargets < minTargets) {
    guard += 1;
    assert.ok(guard <= 600, `赚取 ${minCoins} 泡泡币超过 600 步（当前 coins=${state.coins}, phase=${state.phase}）`);
    if (state.phase === 'refilling') {
      await targetPage.evaluate((ms) => window.advanceTime(ms), BOARD_REFILL_MS + 40);
      state = await readState(targetPage);
      continue;
    }
    const target = pickProgressTarget(state);
    if (!target) {
      await targetPage.evaluate((ms) => window.advanceTime(ms), 200);
      state = await readState(targetPage);
      continue;
    }
    await targetPage.evaluate((idx) => window.selectBubble(idx), target.index);
    state = await readState(targetPage);
  }
  return state;
}

async function ensureNormalBoardWithTargets(targetPage, initialState, minTargets) {
  let state = initialState;
  let guard = 0;
  while (state.phase === 'refilling' || state.boardKind !== 'normal' || state.remainingTargets < minTargets) {
    guard += 1;
    assert.ok(guard <= 80, '准备足够目标的常规盘面超限');
    if (state.phase === 'refilling') {
      await targetPage.evaluate((ms) => window.advanceTime(ms), BOARD_REFILL_MS + 40);
    } else {
      const target = pickProgressTarget(state);
      await targetPage.evaluate((idx) => window.selectBubble(idx), target.index);
    }
    state = await readState(targetPage);
  }
  return state;
}

async function ensureMonsterWithHpAbove(targetPage, initialState, minHp) {
  let state = initialState;
  let guard = 0;
  while (state.monster.hp <= minHp || state.phase === 'refilling') {
    guard += 1;
    assert.ok(guard <= 80, `准备血量 > ${minHp} 的怪物超限`);
    if (state.phase === 'refilling') {
      await targetPage.evaluate((ms) => window.advanceTime(ms), BOARD_REFILL_MS + 40);
    } else {
      const target = pickProgressTarget(state);
      await targetPage.evaluate((idx) => window.selectBubble(idx), target.index);
    }
    state = await readState(targetPage);
  }
  return state;
}

function findTargetWithAdjacentTarget(state) {
  const targets = state.bubbles.filter((b) => b.isTarget && !b.cleared && !b.inked && b.kind !== 'decoy' && b.kind !== 'prism-core' && !(b.kind === 'clam' && b.traitState?.phase === 'closed'));
  return targets.find((a) => targets.some((b) => (
    b.index !== a.index && Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col)) <= 1
  ))) ?? null;
}

async function ensureBoardWithAdjacentTargets(targetPage, initialState) {
  let state = initialState;
  let guard = 0;
  while (state.phase === 'refilling' || !findTargetWithAdjacentTarget(state)) {
    guard += 1;
    assert.ok(guard <= 80, '准备相邻目标以验证彩虹溅射超限');
    if (state.phase === 'refilling') {
      await targetPage.evaluate((ms) => window.advanceTime(ms), BOARD_REFILL_MS + 40);
    } else {
      const target = pickProgressTarget(state);
      await targetPage.evaluate((idx) => window.selectBubble(idx), target.index);
    }
    state = await readState(targetPage);
  }
  return state;
}

async function assertResponsiveLayout(targetPage, width, height, label) {
  const canvas = targetPage.locator('#game-container canvas');
  assert.equal(await canvas.count(), 1, `响应式 ${label}：应存在 canvas`);
  const canvasBox = await canvas.boundingBox();
  assert.ok(canvasBox && canvasBox.width > 0 && canvasBox.height > 0, `响应式 ${label}：canvas 应有尺寸`);
  assert.ok(
    canvasBox.x >= -2 && canvasBox.y >= -2
      && canvasBox.x + canvasBox.width <= width + 2
      && canvasBox.y + canvasBox.height <= height + 2,
    `响应式 ${label}：canvas 不应溢出视口`,
  );

  const hudSelectors = ['.coin-card', '#enemy-status', '#target-bubbles', '#item-dock'];
  const boxes = new Map();
  for (const selector of hudSelectors) {
    const loc = targetPage.locator(selector);
    assert.equal(await loc.count(), 1, `响应式 ${label}：缺少 ${selector}`);
    assert.equal(await loc.isVisible(), true, `响应式 ${label}：${selector} 应可见`);
    const box = await loc.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, `响应式 ${label}：${selector} 应有尺寸`);
    assert.ok(
      box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1,
      `响应式 ${label}：${selector} 不应溢出视口，实际 ${JSON.stringify(box)}`,
    );
    boxes.set(selector, box);
  }
  for (let i = 0; i < hudSelectors.length; i += 1) {
    for (let j = i + 1; j < hudSelectors.length; j += 1) {
      assert.equal(
        boxesOverlap(boxes.get(hudSelectors[i]), boxes.get(hudSelectors[j])),
        false,
        `响应式 ${label}：${hudSelectors[i]} 与 ${hudSelectors[j]} 不应重叠`,
      );
    }
  }

  const slotBoxes = await targetPage.evaluate(() => (
    [...document.querySelectorAll('#item-dock .item-slot')].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.dataset.itemId, x: r.x, y: r.y, width: r.width, height: r.height };
    })
  ));
  assert.equal(slotBoxes.length, 4, `响应式 ${label}：#item-dock 应含 4 个按钮`);
  for (let i = 0; i < slotBoxes.length; i += 1) {
    for (let j = i + 1; j < slotBoxes.length; j += 1) {
      assert.equal(boxesOverlap(slotBoxes[i], slotBoxes[j]), false, `响应式 ${label}：道具按钮 ${slotBoxes[i].id} 与 ${slotBoxes[j].id} 不应重叠`);
    }
  }

  const boardPlayBottomPx = canvasBox.y + (BOARD_PLAY_BOTTOM / HEIGHT) * canvasBox.height;
  const dockBox = boxes.get('#item-dock');
  assert.ok(
    dockBox.y >= boardPlayBottomPx - 2,
    `响应式 ${label}：#item-dock 顶部 ${dockBox.y.toFixed(1)} 不应压到可玩泡泡区底部 ${boardPlayBottomPx.toFixed(1)}`,
  );

  const state = await readState(targetPage);
  const enemy = state.feedback?.enemy;
  assert.ok(enemy?.visible, `响应式 ${label}：怪物应可见`);
  const enemyTop = canvasBox.y + ((enemy.restY - enemy.restDisplayHeight / 2) / HEIGHT) * canvasBox.height;
  const enemyBottom = canvasBox.y + ((enemy.restY + enemy.restDisplayHeight / 2) / HEIGHT) * canvasBox.height;
  const boardTopPx = canvasBox.y + (BOARD_FRAME_TOP / HEIGHT) * canvasBox.height;
  const enemyHudBottom = boxes.get('#enemy-status').y + boxes.get('#enemy-status').height;
  assert.ok(enemyTop >= enemyHudBottom - 2, `响应式 ${label}：怪物顶部 ${enemyTop.toFixed(1)} 不应压到 HUD 底部 ${enemyHudBottom.toFixed(1)}`);
  assert.ok(enemyBottom <= boardTopPx + 2, `响应式 ${label}：怪物底部 ${enemyBottom.toFixed(1)} 不应压到棋盘顶部 ${boardTopPx.toFixed(1)}`);
}

async function getCanvasBox(targetPage, label) {
  const box = await targetPage.locator('#game-container canvas').boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, `${label}：无法读取 canvas boundingBox`);
  return box;
}

function bubbleLogicalPoint(bubble) {
  return {
    x: BUBBLE_FIRST_X + bubble.col * BUBBLE_CELL_SIZE,
    y: BUBBLE_FIRST_Y + bubble.row * BUBBLE_CELL_SIZE,
  };
}

function logicalToClientPoint(canvasBox, logicalPoint) {
  return {
    x: canvasBox.x + (logicalPoint.x / WIDTH) * canvasBox.width,
    y: canvasBox.y + (logicalPoint.y / HEIGHT) * canvasBox.height,
  };
}

async function tapBubble(targetPage, snapshot, index, { expectedLastSfx } = {}) {
  const bubble = snapshot.bubbles.find((b) => b.index === index);
  assert.ok(bubble, `真实触控：找不到下标 ${index} 的泡泡`);
  const canvasBox = await getCanvasBox(targetPage, '真实触控');
  const pt = logicalToClientPoint(canvasBox, bubbleLogicalPoint(bubble));
  await targetPage.touchscreen.tap(pt.x, pt.y);
  await targetPage.waitForFunction(
    ({ idx, prevCoins, prevCombo, prevWobble, lastSfx }) => {
      const s = JSON.parse(window.render_game_to_text());
      const recentSfx = s.feedback?.audio?.recentSfx ?? [];
      if (s.lastSelectedIndex !== idx) return false;
      const changed = s.coins !== prevCoins
        || s.combo !== prevCombo
        || (s.feedback?.wrongWobbleCount ?? 0) !== prevWobble;
      if (!changed) return false;
      if (lastSfx && recentSfx.at(-1) !== lastSfx) return false;
      return true;
    },
    {
      idx: index,
      prevCoins: snapshot.coins,
      prevCombo: snapshot.combo,
      prevWobble: snapshot.feedback?.wrongWobbleCount ?? 0,
      lastSfx: expectedLastSfx ?? null,
    },
    { timeout: 3000 },
  );
  return readState(targetPage);
}

async function dispatchCanvasPointerAt(targetPage, logicalPoint, type, pointerId) {
  const canvasBox = await getCanvasBox(targetPage, type);
  const { x: clientX, y: clientY } = logicalToClientPoint(canvasBox, logicalPoint);
  await targetPage.evaluate(
    ({ eventType, x, y, id }) => {
      const canvas = document.querySelector('#game-container canvas');
      canvas.dispatchEvent(new PointerEvent(eventType, {
        pointerId: id,
        pointerType: 'touch',
        clientX: x,
        clientY: y,
        bubbles: true,
        isPrimary: true,
      }));
    },
    { eventType: type, x: clientX, y: clientY, id: pointerId },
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
