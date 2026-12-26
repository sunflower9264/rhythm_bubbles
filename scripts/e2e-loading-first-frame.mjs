import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const BASE_URL = process.env.GAME_URL ?? 'http://127.0.0.1:4174';
const OUTPUT_DIR = process.env.OUTPUT_DIR ?? 'output/e2e-loading-first-frame';
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
let releaseScript = () => {};

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await context.newPage();

  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  page.on('requestfailed', (request) => {
    errors.push(`requestfailed: ${request.method()} ${request.url()} (${request.failure()?.errorText ?? 'unknown'})`);
  });

  let mainScriptIntercepted = false;
  let resolveScriptRequested = () => {};
  const scriptRequested = new Promise((resolve) => {
    resolveScriptRequested = resolve;
  });
  const scriptGate = new Promise((resolve) => {
    releaseScript = resolve;
  });

  await page.route('**/src/main.js', async (route) => {
    mainScriptIntercepted = true;
    resolveScriptRequested();
    await scriptGate;
    await route.continue();
  });

  const navigation = page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.locator('#game-shell').waitFor({ state: 'attached', timeout: 10000 });
  await Promise.race([
    scriptRequested,
    new Promise((_, reject) => setTimeout(() => reject(new Error('等待拦截 **/src/main.js 超时')), 5000)),
  ]);
  assert.equal(mainScriptIntercepted, true, '必须实际拦截到 **/src/main.js 请求');

  await page.addStyleTag({ content: '* { animation: none !important; transition: none !important; }' });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${OUTPUT_DIR}/before-main-script.png` });

  const loadingScreen = page.locator('#loading-screen');
  assert.equal(
    await loadingScreen.count(),
    1,
    '主脚本下载完成前缺少 #loading-screen，首屏会直接暴露游戏背景',
  );
  assert.equal(
    await loadingScreen.isVisible(),
    true,
    '主脚本下载完成前 #loading-screen 应可见',
  );
  const opacity = await loadingScreen.evaluate((element) => getComputedStyle(element).opacity);
  assert.equal(
    opacity,
    '1',
    `主脚本下载完成前 #loading-screen 的 opacity 应为 1，实际为 ${opacity}`,
  );
  const shellBox = await page.locator('#game-shell').boundingBox();
  const loadingBox = await loadingScreen.boundingBox();
  assert.ok(shellBox && loadingBox, '主脚本下载完成前应能读取 #game-shell 与 #loading-screen 边界框');
  assert.ok(
    loadingBox.width >= shellBox.width - 2 && loadingBox.height >= shellBox.height - 2,
    `主脚本下载完成前 #loading-screen 应完整覆盖 #game-shell（loading=${JSON.stringify(loadingBox)}，shell=${JSON.stringify(shellBox)}）`,
  );

  releaseScript();
  await navigation;
  await loadingScreen.waitFor({ state: 'hidden', timeout: 15000 });
  await page.waitForFunction(
    () => typeof window.render_game_to_text === 'function'
      && JSON.parse(window.render_game_to_text()).phase === 'playing',
    null,
    { timeout: 15000 },
  );
  const state = JSON.parse(await page.evaluate(() => window.render_game_to_text()));
  assert.equal(state.phase, 'playing', `释放主脚本并隐藏加载页后应进入 playing，实际为 ${state.phase}`);
  assert.deepEqual(errors, [], `首屏加载流程不应出现页面、控制台或请求错误:\n${errors.join('\n')}`);
  console.log('Loading first-frame check passed: main.js intercepted, full-shell bootstrap loader verified, transitioned to playing with 0 errors.');
} finally {
  releaseScript();
  await browser.close();
}
