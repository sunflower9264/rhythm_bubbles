# 泡泡侠大战海洋怪 · Rhythm Bubbles

本机部署使用宿主机统一的 `nginx.service`（`/usr/sbin/nginx`），监听 `18088`，站点配置为 `/etc/nginx/sites-available/rhythm-bubbles`，静态目录为 `/var/www/rhythm-bubbles`。

Rhythm Bubbles 是一款打开就能玩的移动端竖屏无限解压泡泡点击 H5 小游戏。加载页结束后直接进入游戏；戳中带金圈的目标泡泡赚取**泡泡币（`coins`）**并攻击海洋怪物，使用底部 4 个主动道具打出爽快清盘与破招。游戏没有失败状态和终点，也没有无意义的 `战绩 / 最佳` 分数。

完整玩法、DOM、自动化接口和验收契约见 [docs/design/endless-mode.md](docs/design/endless-mode.md)。

## 规则与核心玩法

数值常量定义在 `src/game/core/GameSession.js`、`src/game/core/items.js` 与 `src/game/core/monsterTraits.js`。

| 环节 | 规则 |
| --- | --- |
| 盘面 | 固定 4×4，目标泡泡持续显示；操作限定在棋盘泡泡与底部道具栏 |
| 单一货币 | **泡泡币（`coins`）**；基础收益与伤害 `10 + Math.min(combo - 1, 10)`（10–20），点错普通泡泡扣 10 币（封底为 0）并清空连击 |
| 防连扣 | 同一普通泡泡 `400ms` 内重复点击不扣币、不抖动 |
| 换盘 | 最后一个目标清除后等待 `280ms` 生成新常规盘；期间点击无效 |
| 怪物血量 | 第 N 只为 `Math.min(80 + 25 * (N - 1), 300)`，第 10 只起封顶 300 |
| 击败奖励 | 固定奖励 `50` 泡泡币并全额追回 `monsterBounty`，立刻换上不连续重复的下一只怪物 |

### 4 个主动道具（底部 `#item-dock`）

| 道具 | 花费 | 时长 | 效果 |
| --- | --- | --- | --- |
| 深海旋涡（`vortex`） | `120` | 瞬发 | 擦墨并横扫全部剩余目标（寄居蟹优先碎壳，独角鲸触发极光贯通） |
| 寒冰凝时（`freeze`） | `150` | `6s` | 冻结全部怪物计时/移动/换位，刺豚锁定金色期、贝贝锁定开壳期，`1.5×` 伤害 |
| 彩虹连爆（`rainbow`） | `180` | `6s` | 每次命中向 3×3 邻域溅射并擦墨，`1.5×` 伤害 |
| 黄金泡泡潮（`frenzy`） | `300` | 单盘 | 16 颗全金圈 `2×` 伤害、免疫怪物特性、每颗 `5` 币（已移除每 3 杀自动狂欢） |

### 十只海洋怪专属机制（零重复）

- **紫莓果冻（分裂弹爆）**：巨泡分裂成双小泡，限时连爆触发双弹暴击
- **灯笼骗骗鱼（提灯辨真）**：周期换位，识破真灯引爆全部幻影
- **铠潮寄居蟹（追边碎壳）**：40 护盾减伤一半，击破巡边弱点直接碎盾
- **星翼魔鬼鱼（一笔滑链）**：滑连或限时连点 3 颗洋流泡触发洋流冲击
- **泡泡刺豚（呼吸卡点）**：金色鼓气瞬间戳破连锁清泡，过鼓洗牌偷币不断连
- **莓墨章鱼（指尖擦墨）**：滑动/点击擦除 2×2 墨雾获净墨加倍，零惩罚不断连
- **珍珠贝贝（开合夺珠）**：开壳双倍伤害双倍币，闭壳轻点撬开不断连
- **浪花小鲨（冲浪截杀）**：每 1.1s 冲刺移动，拦截夺高额悬赏
- **甜芒海星（双子共振）**：首破激活伴星共振，限时再破触发超新星十字清泡
- **霜糖独角鲸（冰核折射）**：三击破冰核贯通整排、追回悬赏，超时偷币加 15 盾

## 操作、音频与资源

- 手机竖屏触控为主，桌面端居中兼容指针点击；全局防长按选中、菜单呼出、拖拽与误缩放。
- 音频共 28 个原创 44.1kHz PCM WAV（17 个首屏核心/对决/道具音效 + 10 个后台加载怪物受击音 + 1 个 BGM），默认音量 40%，震动只用于正反馈与主动道具。
- 图片全部为 WebP（86 张：含 4 张 `item-*.webp`、12 张透明 VFX 与十怪五态帧）+ 2 张 PWA 图标 PNG。首屏 `GAME_RESOURCES` **83 项**（66 WebP + 17 WAV，合计 **`1,616,878` 字节**，严格 `< 1.55 MiB`），其余 **31 项**开局后后台加载。
- 离线缓存：`public/sw.js`，缓存名 **`rhythm-bubbles-v83`**，`CORE_ASSETS` 共 **135 项**。
- 尊重 `prefers-reduced-motion: reduce`。

## 技术栈与验证

原生 HTML + CSS + ES Modules JavaScript + Canvas 2D + Web Audio API（Node.js 20.19+）。

```bash
npm install
npm test
npm run build
npm audit --omit=dev
npm run preview -- --port 4174
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-loading-first-frame.mjs
PERF_ASSERT=1 GAME_URL=http://127.0.0.1:4174 node scripts/perf-mobile.mjs
```

如需仅重生成新增道具/暴击音效，可运行 `node scripts/generate-audio.mjs --only-new`。

## 自动化接口（exact 6 globals）

```js
window.render_game_to_text()        // JSON 状态快照（不含 score/bestScore）
window.advanceTime(ms)              // 切到手动时间并推进 ms
window.startGame()                  // 启动一局
window.restartGame()                // 重新开始
window.selectBubble(index, options) // 点击泡泡（支持 { isSwipe }）
window.useItem(itemId)              // 释放 vortex / freeze / rainbow / frenzy
```

关键 DOM id：`#loading-screen`、`#hud`、`#coin-value`、`#enemy-status`、`#enemy-name`、`#enemy-duel-badge`、`#monster-count`、`#enemy-health-fill`、`#enemy-shield-fill`、`#enemy-health-value`、`#target-bubbles`、`#level-toast`、`#item-dock`、`#combo-burst`、`#combo-burst-value`、`#play-hint`、`#live-region`。

## 本机 Nginx 部署

```bash
npm run build
sudo rsync -a --delete dist/ /var/www/rhythm-bubbles/
sudo nginx -t && sudo systemctl reload nginx
```
