# AGENTS.md

本机部署使用宿主机统一的 `nginx.service`（`/usr/sbin/nginx`），监听 `18088`，站点配置为 `/etc/nginx/sites-available/rhythm-bubbles`，静态目录为 `/var/www/rhythm-bubbles`。

## 项目定位

`Rhythm Bubbles` 是移动端竖屏 H5 无限解压泡泡点击游戏。加载页结束后直接进入 `playing`，盘面固定 4×4，采用**单一货币「泡泡币」（`coins`）**，已移除 `战绩 / 最佳`（`score` / `bestScore`）。十只海洋怪各自拥有**零重复的盘面专属机制**，底部 `#item-dock` 提供 4 个主动道具（旋涡 / 凝时 / 连爆 / 黄金潮）。点击上方怪物不触发任何规则。

本文件与 `docs/design/endless-mode.md` 是当前玩法、DOM、自动化接口和验收的单一契约。

## 关键入口

- `docs/design/endless-mode.md`：玩法、道具、十怪机制、DOM、资源清单与自动化契约。
- `src/game/core/items.js`：4 个主动道具注册表（`ITEMS`、`ITEM_LIST`、`getItem`）。
- `src/game/core/monsterTraits.js`：十只海洋怪零重复盘面机制表驱动注册（`MONSTER_TRAITS`、`getMonsterTrait`）。
- `src/game/core/enemies.js`：十只海洋怪资料（`traitId` / `traitName` / `traitSummary` / `vfxTexture`）、`pickNextMonster` 与 `getMonsterMaxHp`。
- `src/game/core/GameSession.js`：纯规则状态机（`coins`、连击、道具/buff/冷却、十怪特性结算、独角鲸三击破核、护盾/悬赏与血量公式）。
- `src/game/core/GameController.js`：订阅分发、正反馈震动（无 `BEST_SCORE_KEY`）、`wipeInk` / `useItem` 与边界 flush 节流。
- `src/game/core/level.js`：4×4 盘面尺寸与随机生成。
- `src/game/render/GameScene.js` / `renderCatalog.js` / `EnemyPresenter.js` / `BoardView.js` / `BoardInput.js` / `effects.js` / `views.js`：原生 Canvas 2D 渲染、十怪特性表现、道具 VFX、擦墨与滑动输入。
- `src/game/audio/AudioEngine.js`：Web Audio 音效与循环音乐。
- `src/ui/AppUI.js`：加载页、`.coin-card`、`#enemy-status`、底部 `#item-dock`、连击、首次提示、toast 与 live region。
- `src/main.js`：分层预加载（83/31）、组装与 exact 6 个全局自动化接口。
- `scripts/generate-audio.mjs`：确定性 WAV 合成脚本（支持 `--only-new`）。
- `public/sw.js`：离线缓存与 `CORE_ASSETS` 清单（**135 项**），缓存名 **`rhythm-bubbles-v83`**。

## 工作规则

- 货币与界面：唯一货币 `coins`（泡泡币），**无 `score` / `bestScore` / `BEST_SCORE_KEY` / `#score-value` / `#best-score-value`**。底部 `#item-dock` 包含 4 个 `<button type="button" class="item-slot" data-item-id="...">` 道具按钮；`#enemy-status` 在 320×568、390×844、1280×800 下保持单行标题、垂直高度零增长。
- 4 个主动道具（`src/game/core/items.js`）：`vortex`（120 币，清全盘+擦墨，寄居蟹优先碎壳/独角鲸贯通）、`freeze`（150 币，6s 冻结全怪计时/锁定刺豚金色期&贝贝开壳期，`1.5×` 伤害）、`rainbow`（180 币，6s 每次命中 3×3 溅射+擦墨，`1.5×` 伤害）、`frenzy`（300 币，16 颗全金圈 `2×` 伤害、每颗 `5` 币防永动机）。**已移除每击败 3 只自动狂欢**。
- 十怪零重复特性：`jelly`（分裂弹爆）、`angler`（提灯辨真）、`hermit`（追边碎壳）、`manta`（一笔滑链）、`puffer`（呼吸卡点）、`octo`（指尖擦墨）、`clam`（开合夺珠）、`shark`（冲浪截杀）、`star`（双子共振）、`narwhal`（冰核折射）。详情见 `docs/design/endless-mode.md` 第 4 节。
- 渲染与输入：逻辑坐标 `720×1280`，`BOARD_CENTER_Y = 838`、`BOARD_FRAME_SIZE = 612`、`BOARD_PLAY_SIZE = 442`；零怪物到泡泡牵引线；`BoardInput` 支持 `onWipe` 擦墨不断连、阻止自动滑戳 `decoy`/`inked` 格并透传 `{ isSwipe }`。`canvas` `aria-label` 为“泡泡侠大战海洋怪游戏区：戳带金圈的泡泡赚泡泡币，使用底部道具打败海洋怪”。
- 规则与呈现分离：判定、数值和状态转换只写在 `src/game/core/`；`AppUI.sync()` 缓存状态键，不在静置或 buff 倒计时期间逐帧抖动 DOM。
- 自动化契约：必须保持且仅暴露 **6 个全局入口**：`window.render_game_to_text()`、`window.advanceTime(ms)`、`window.startGame()`、`window.restartGame()`、`window.selectBubble(index, options)`、`window.useItem(itemId)`（不添加 `window.strikeMonster`）。
- 反馈与音频：尊重 `prefers-reduced-motion`；震动只用于正反馈与主动道具（点错、刺豚过鼓、独角鲸超时、小鲨逃脱不震动）；BGM SHA-256 保持不变，默认音量 40%，`visibilitychange` 只暂停/恢复音乐。
- 加载体积与素材：`public/art/` 含 86 张 WebP（含 4 张 `item-*.webp`、12 张 VFX、十怪 5 帧）+ 2 张 PNG；`public/audio/` 含 28 个 WAV（17 个首屏 + 10 个 `hit-<id>.wav` + 1 个 BGM）。首屏 `GAME_RESOURCES` **83 项**（66 WebP + 17 WAV，合计 **`1,616,878` B**，严格 `< 1.55 MiB`）；`DEFERRED_RESOURCES` **31 项**。增删素材时同步 `src/main.js`、`public/sw.js` 并升级缓存名。
- 服务边界：不新增未授权的账号、联网、排行榜、支付、埋点或第三方服务；部署需用户明确要求。
- 改动纪律：只做与任务直接相关的最小改动，保留用户已有改动，不使用破坏性 Git 操作。

## 验证命令

```bash
npm install
npm test
npm run build
npm audit --omit=dev
npm run preview -- --port 4174
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
BROWSER=firefox GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
BROWSER=webkit GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-loading-first-frame.mjs
PERF_ASSERT=1 GAME_URL=http://127.0.0.1:4174 node scripts/perf-mobile.mjs
```

生产静态产物在 `dist/`；`public/sw.js` 提供基础离线缓存，缓存名 `rhythm-bubbles-v83`，部署到 HTTPS 后注册。
