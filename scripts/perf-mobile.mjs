import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { pickNextMonster } from '../src/game/core/enemies.js';
import { createSeededRandom } from '../src/game/core/level.js';

const BASE_URL = process.env.GAME_URL || 'http://127.0.0.1:4174';
const IDLE_SAMPLE_MS = Number(process.env.PERF_SAMPLE_MS || 5000);
const BUFF_SAMPLE_MS = Number(process.env.PERF_BUFF_SAMPLE_MS || 1800);
const ASSERT_BUDGET = process.env.PERF_ASSERT === '1';

function findSeedForMonster(targetId) {
  for (let i = 1; i <= 5000; i += 1) {
    const seed = Math.imul(i, 2654435761) >>> 0;
    if (seed === 0) continue;
    if (pickNextMonster(createSeededRandom(seed)).id === targetId) return seed;
  }
  return 2654435761;
}

const idleSeed = findSeedForMonster('jelly');
const browser = await chromium.launch({ headless: true });
const errors = [];

try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  page.on('requestfailed', (request) => {
    errors.push(`requestfailed: ${request.method()} ${request.url()} (${request.failure()?.errorText ?? 'unknown'})`);
  });

  await page.addInitScript(() => {
    window.__renderDrawCalls = 0;
    const prototype = window.CanvasRenderingContext2D?.prototype;
    if (prototype?.drawImage) {
      const original = prototype.drawImage;
      prototype.drawImage = function (...args) {
        window.__renderDrawCalls += 1;
        return original.apply(this, args);
      };
    }
  });

  await page.goto(`${BASE_URL}?seed=${idleSeed}`, { waitUntil: 'networkidle' });
  await page.locator('#loading-screen').waitFor({ state: 'hidden', timeout: 15000 });
  await page.waitForFunction(
    () => typeof window.render_game_to_text === 'function'
      && JSON.parse(window.render_game_to_text()).phase === 'playing',
    null,
    { timeout: 15000 },
  );

  const initialSnapshot = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  assert.equal('score' in initialSnapshot, false, '性能采样契约：快照不应再包含旧 score 字段');
  assert.equal('bestScore' in initialSnapshot, false, '性能采样契约：快照不应再包含旧 bestScore 字段');
  assert.equal(typeof initialSnapshot.coins, 'number', '性能采样契约：快照应包含 numeric coins');
  await page.waitForTimeout(800);

  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');

  const idle = await sampleWindow(page, session, IDLE_SAMPLE_MS);

  // Earn >= 150 coins via natural rAF refill (never calling advanceTime so rAF keeps ticking normally)
  for (let step = 0; step < 60; step += 1) {
    const snap = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
    if (snap.coins >= 150 && snap.phase === 'playing') break;
    if (snap.phase === 'refilling') {
      await page.waitForFunction(
        () => JSON.parse(window.render_game_to_text()).phase === 'playing',
        null,
        { timeout: 1500 },
      );
      continue;
    }
    await page.evaluate(() => {
      const current = JSON.parse(window.render_game_to_text());
      const target = current.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked && b.kind !== 'decoy')
        ?? current.bubbles.find((b) => b.isTarget && !b.cleared);
      if (target) window.selectBubble(target.index);
    });
  }

  const readySnap = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  assert.ok(readySnap.coins >= 150, `活跃道具采样前置：应已赚取 >= 150 泡泡币，实际 ${readySnap.coins}`);
  await page.evaluate(() => window.useItem('freeze'));
  await page.waitForFunction(
    () => (JSON.parse(window.render_game_to_text()).activeBuffs?.freezeMs ?? 0) > 0,
    null,
    { timeout: 1500 },
  );
  // Wait for toast & combo punch animations to settle so we measure steady-state active buff rendering
  await page.waitForFunction(
    () => !document.querySelector('#level-toast')?.classList.contains('is-active')
      && !document.querySelector('#combo-burst')?.classList.contains('is-punch'),
    null,
    { timeout: 2500 },
  );

  const buffBefore = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  assert.ok(
    (buffBefore.activeBuffs?.freezeMs ?? 0) > BUFF_SAMPLE_MS + 200,
    `活跃道具采样前置：freezeMs 应足够覆盖采样窗口，实际 ${buffBefore.activeBuffs?.freezeMs}`,
  );

  const activeTraitOrBuff = await sampleWindow(page, session, BUFF_SAMPLE_MS);

  const buffAfter = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  assert.ok(
    (buffAfter.activeBuffs?.freezeMs ?? 0) > 0,
    '活跃道具采样结束时 activeBuffs.freezeMs 应仍 > 0（确保全程处于冰封视觉渲染中）',
  );

  const result = { idle, activeTraitOrBuff };
  console.log(JSON.stringify(result, null, 2));

  assert.deepEqual(errors, [], `性能采样期间不应出现页面、控制台或请求错误:\n${errors.join('\n')}`);

  if (ASSERT_BUDGET) {
    assert.ok(idle.fps >= 20, `静置窗口 FPS 应 >= 20，实际 ${idle.fps}`);
    assert.ok(
      idle.renderDrawCallsPerSecond > 0 && idle.renderDrawCallsPerSecond <= 3600,
      `静置窗口绘制调用率应在 (0, 3600]/s，实际 ${idle.renderDrawCallsPerSecond}`,
    );
    assert.ok(
      idle.drawCallsPerFrame <= 45,
      `静置窗口每帧绘制调用应 <= 45，实际 ${idle.drawCallsPerFrame}`,
    );
    assert.equal(
      idle.uiMutationsPerSecond,
      0,
      `静置窗口不应改写 DOM HUD（uiMutationsPerSecond 应为 0），实际 ${idle.uiMutationsPerSecond}，targets=${JSON.stringify(idle.mutationTargets)}`,
    );

    assert.ok(activeTraitOrBuff.fps >= 20, `活跃道具/特性窗口 FPS 应 >= 20，实际 ${activeTraitOrBuff.fps}`);
    assert.ok(
      activeTraitOrBuff.renderDrawCallsPerSecond > 0 && activeTraitOrBuff.renderDrawCallsPerSecond <= 3600,
      `活跃道具/特性窗口绘制调用率应在 (0, 3600]/s，实际 ${activeTraitOrBuff.renderDrawCallsPerSecond}`,
    );
    assert.ok(
      activeTraitOrBuff.drawCallsPerFrame <= 55,
      `活跃道具/特性窗口每帧绘制调用应 <= 55，实际 ${activeTraitOrBuff.drawCallsPerFrame}`,
    );
    assert.ok(
      activeTraitOrBuff.uiMutationsPerSecond <= 4,
      `活跃道具/特性窗口 DOM 变更率应 <= 4/s（仅整数秒角标更新），实际 ${activeTraitOrBuff.uiMutationsPerSecond}，targets=${JSON.stringify(activeTraitOrBuff.mutationTargets)}`,
    );
  }
} finally {
  await browser.close();
}

async function sampleWindow(page, cdpSession, durationMs) {
  await page.evaluate(() => {
    const probe = {
      running: true,
      frames: 0,
      mutations: 0,
      mutationTargets: {},
      startDrawCalls: window.__renderDrawCalls,
      startTime: performance.now(),
      rafId: 0,
      observer: null,
    };
    const onFrame = () => {
      if (!probe.running) return;
      probe.frames += 1;
      probe.rafId = requestAnimationFrame(onFrame);
    };
    probe.rafId = requestAnimationFrame(onFrame);

    const observer = new MutationObserver((records) => {
      probe.mutations += records.length;
      for (const record of records) {
        const element = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
        const selector = element?.id
          ? `#${element.id}`
          : element?.className
            ? `.${String(element.className).trim().replaceAll(' ', '.')}`
            : record.type;
        const key = `${selector}:${record.attributeName || record.type}`;
        probe.mutationTargets[key] = (probe.mutationTargets[key] || 0) + 1;
      }
    });
    observer.observe(document.querySelector('#ui-layer'), {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    probe.observer = observer;
    window.__perfProbe = probe;
  });

  const before = await readMetrics(cdpSession);
  await page.waitForTimeout(durationMs);
  const after = await readMetrics(cdpSession);

  const probe = await page.evaluate(() => {
    const active = window.__perfProbe;
    active.running = false;
    cancelAnimationFrame(active.rafId);
    active.observer.disconnect();
    return {
      frames: active.frames,
      mutations: active.mutations,
      mutationTargets: active.mutationTargets,
      drawCalls: window.__renderDrawCalls - active.startDrawCalls,
      elapsedMs: Math.max(1, performance.now() - active.startTime),
    };
  });

  const seconds = probe.elapsedMs / 1000;
  return {
    sampleSeconds: Number(seconds.toFixed(3)),
    frames: probe.frames,
    fps: Number((probe.frames / seconds).toFixed(1)),
    renderDrawCallsPerSecond: Number((probe.drawCalls / seconds).toFixed(1)),
    drawCallsPerFrame: Number((probe.frames > 0 ? probe.drawCalls / probe.frames : 0).toFixed(2)),
    uiMutationsPerSecond: Number((probe.mutations / seconds).toFixed(1)),
    mainThreadTaskMsPerSecond: Number((((after.TaskDuration - before.TaskDuration) * 1000) / seconds).toFixed(1)),
    scriptMsPerSecond: Number((((after.ScriptDuration - before.ScriptDuration) * 1000) / seconds).toFixed(1)),
    layoutMsPerSecond: Number((((after.LayoutDuration - before.LayoutDuration) * 1000) / seconds).toFixed(1)),
    mutationTargets: Object.fromEntries(
      Object.entries(probe.mutationTargets).sort((a, b) => b[1] - a[1]).slice(0, 8),
    ),
  };
}

async function readMetrics(cdp) {
  const response = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(response.metrics.map(({ name, value }) => [name, value]));
}
