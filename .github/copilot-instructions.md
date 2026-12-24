# Rhythm Bubbles 开发说明

- 项目是零框架的 H5 无限解压泡泡点击游戏：原生 HTML、CSS、ES Modules JavaScript、Canvas 2D 和 Web Audio 实现，没有游戏框架、打包器或桌面游戏编辑器。
- 加载页结束后自动进入 `playing`。界面只包含加载页、HUD、连击、首次提示、击败提示和 live region，没有主菜单、设置、暂停、奖励、图鉴、结算、失败页或按钮。
- 玩法规则在 `src/game/core/`，以 `GameSession.js` 导出常量为单一来源，并用 `npm test` 验证。正确点击得分 `10 + Math.min(combo - 1, 10)` 且伤害等于得分；点错扣 10 分、最低 0、连击清零、泡泡保留；击败怪物奖励 50 分并立刻换上满血的下一只怪物；连击只在点错时清零；怪物最大生命 `Math.min(80 + 25 * (index - 1), 300)`；盘面固定 4×4，目标泡泡持续显示、任意顺序可点；清空盘面后等待 420ms 换新盘面并保留得分与连击；没有玩家生命、失败状态和终点。
- 五只海洋怪（紫莓果冻、灯笼骗骗鱼、铠潮寄居蟹、星翼魔鬼鱼、泡泡刺豚）只有外观和名字不同，随机轮流挨打且不连续重复。
- 表现层在 `src/game/render/GameScene.js`、`src/game/audio/AudioEngine.js` 和 `src/ui/AppUI.js`，只读快照并播放反馈，不复制规则判定。保持移动端竖屏触控优先、桌面居中兼容点击、安全区域、响应式布局和 reduced-motion 支持。
- 入口：`src/main.js` 负责资源预加载、组装和自动化接口；`GameSession.js`、`GameController.js`、`enemies.js`、`level.js` 负责规则与状态；`docs/design/endless-mode.md` 是玩法、DOM、自动化接口和验收的单一契约。
- 必须保持 `window.render_game_to_text()`、`window.advanceTime(ms)`、`window.startGame()`、`window.restartGame()`、`window.selectBubble(index)`，以及契约中的 DOM id 和快照字段。
- 素材：图片在 `public/art/`（`public/art/ui/` 只保留 `board-frame.webp`），8 个原创音频在 `public/audio/`（可用 `npm run generate:audio` 重建）。增删素材时同步 `src/main.js` 预加载清单与 `public/sw.js` 的 `CORE_ASSETS`，并升级缓存名。
- 常用命令：`npm run dev`、`npm test`、`npm run build`、`npm audit --omit=dev`。生产预览 `npm run preview -- --port 4174` 后运行 `GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs`、`node scripts/e2e-loading-first-frame.mjs` 和 `PERF_ASSERT=1 ... node scripts/perf-mobile.mjs`。浏览器验收截图写入 `output/e2e/<browser>/`。
- 不新增账号、联网、排行榜、支付、埋点或第三方服务；只做与任务直接相关的改动。
