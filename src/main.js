import { AudioEngine, DEFAULT_MUSIC_VOLUME } from './game/audio/AudioEngine.js';
import { MONSTERS } from './game/core/enemies.js';
import { GameController } from './game/core/GameController.js';
import { createSeededRandom } from './game/core/level.js';
import { GameScene } from './game/render/GameScene.js';
import { AppUI } from './ui/AppUI.js';

const seed = Number(new URLSearchParams(window.location.search).get('seed'));
const controller = new GameController(Number.isFinite(seed) && seed > 0 ? createSeededRandom(seed) : undefined);
const appUI = new AppUI(controller, requireElement('ui-layer'));

const MONSTER_IDS = MONSTERS.map((monster) => monster.id);

const GAME_RESOURCES = [
  'art/loading-battle-key-art.webp',
  'art/game-title.webp',
  'art/bubble-garden.webp',
  'art/ui/board-frame.webp',
  'art/bubble-normal.webp',
  'art/bubble-normal-blink.webp',
  'art/bubble-normal-wobble.webp',
  'art/bubble-target.webp',
  'art/bubble-target-blink.webp',
  'art/bubble-target-press.webp',
  'art/bubble-target-swell.webp',
  'art/bubble-counter.webp',
  'art/bubble-counter-blink.webp',
  'art/bubble-counter-press.webp',
  'art/bubble-counter-swell.webp',
  'art/bubble-jelly-coat.webp',
  'art/bubble-pop-1.webp',
  'art/bubble-pop-burst.webp',
  'art/bubble-pop-2.webp',
  'art/bubble-pop-3.webp',
  'art/vfx-core-crack-1.webp',
  'art/vfx-core-crack-2.webp',
  'art/item-vortex.webp',
  'art/item-freeze.webp',
  'art/item-rainbow.webp',
  'art/item-frenzy.webp',
  ...MONSTER_IDS.map((id) => `art/vfx-${id}.webp`),
  ...MONSTER_IDS.flatMap((id) => [
    `art/${id}-enemy.webp`,
    `art/${id}-enemy-hit.webp`,
    `art/${id}-enemy-cast.webp`,
  ]),
  'audio/tap.wav',
  'audio/correct-pop-1.wav',
  'audio/correct-pop-2.wav',
  'audio/correct-pop-3.wav',
  'audio/wrong-wobble.wav',
  'audio/level-up.wav',
  'audio/board-refill.wav',
  'audio/frenzy-start.wav',
  'audio/enemy-hit.wav',
  'audio/monster-cast.wav',
  'audio/counter-parry.wav',
  'audio/monster-attack.wav',
  'audio/shield-crack.wav',
  'audio/item-vortex.wav',
  'audio/item-freeze.wav',
  'audio/item-rainbow.wav',
  'audio/gimmick-crit.wav',
];
const DEFERRED_RESOURCES = [
  ...MONSTER_IDS.flatMap((id) => [
    `art/${id}-enemy-blink.webp`,
    `art/${id}-enemy-daze.webp`,
  ]),
  ...MONSTER_IDS.map((id) => `audio/hit-${id}.wav`),
  'audio/bubble-garden-groove-v2.wav',
];

const images = new Map();
const audio = new AudioEngine();
audio.prepare();
let scene = null;

const preventDefault = (event) => event.preventDefault();
document.addEventListener('contextmenu', preventDefault);
document.addEventListener('selectstart', preventDefault);
document.addEventListener('dragstart', preventDefault);
window.addEventListener('pointerdown', () => audio.unlock(), { capture: true });

void bootGame();

async function loadResource(resource) {
  if (resource.startsWith('audio/')) {
    const response = await fetch(resource, { cache: 'force-cache' });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    audio.storeBuffer(audioKeyFor(resource), await response.arrayBuffer());
    return;
  }
  const image = await loadImage(resource);
  images.set(imageKeyFor(resource), image);
}

async function bootGame() {
  let completed = 0;
  await Promise.all(GAME_RESOURCES.map(async (resource) => {
    try {
      await loadResource(resource);
    } catch (error) {
      console.warn(`Unable to preload ${resource}`, error);
    } finally {
      completed += 1;
      appUI.setLoadingProgress(completed / GAME_RESOURCES.length);
    }
  }));

  scene = new GameScene(controller, { container: requireElement('game-container'), images, audio });
  appUI.completeLoading();
  void loadDeferredResources();
}

async function loadDeferredResources() {
  await Promise.all(DEFERRED_RESOURCES.map(async (resource) => {
    try {
      await loadResource(resource);
    } catch (error) {
      console.warn(`Unable to load ${resource}`, error);
    }
  }));
}

function loadImage(resource) {
  const image = new Image();
  if (typeof image.decode === 'function') {
    image.src = resource;
    return image.decode().then(() => image);
  }
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Image failed to load: ${resource}`));
    image.src = resource;
  });
}

function imageKeyFor(resource) {
  if (resource === 'art/bubble-garden.webp') return 'garden-bg';
  return resource.split('/').pop().replace(/\.[^.]+$/, '');
}

function audioKeyFor(resource) {
  if (resource === 'audio/bubble-garden-groove-v2.wav') return 'bgm';
  return resource.split('/').pop().replace(/\.wav$/, '');
}

window.render_game_to_text = () => {
  const snapshot = controller.getSnapshot();
  return JSON.stringify({
    coordinateSystem: 'bubble indices are row-major, origin at top-left; x increases right, y increases down',
    phase: snapshot.phase,
    coins: snapshot.coins,
    combo: snapshot.combo,
    activeBuffs: snapshot.activeBuffs,
    items: snapshot.items,
    monster: {
      index: snapshot.monsterIndex,
      defeated: snapshot.defeatedMonsters,
      id: snapshot.monsterId,
      name: snapshot.monsterName,
      texture: snapshot.monsterTexture,
      vfxTexture: snapshot.monsterVfxTexture,
      traitId: snapshot.traitId,
      traitName: snapshot.traitName,
      traitSummary: snapshot.traitSummary,
      hp: snapshot.monsterHp,
      maxHp: snapshot.monsterMaxHp,
      shield: snapshot.monsterShield,
      bounty: snapshot.monsterBounty,
    },
    grid: { rows: snapshot.rows, cols: snapshot.cols },
    board: snapshot.board,
    boardKind: snapshot.boardKind,
    duel: snapshot.duel,
    remainingTargets: snapshot.remainingTargets,
    targetCount: snapshot.targetCount,
    visibleTargets: snapshot.visibleTargetIndices,
    lastSelectedIndex: snapshot.lastSelectedIndex,
    lastClearedIndices: snapshot.lastClearedIndices,
    lastCoinDelta: snapshot.lastCoinDelta,
    lastDamage: snapshot.lastDamage,
    lastDefeatBonus: snapshot.lastDefeatBonus,
    lastDefeated: snapshot.lastDefeated,
    lastCounterBonus: snapshot.lastCounterBonus,
    lastBountyRecovered: snapshot.lastBountyRecovered,
    lastShieldDamage: snapshot.lastShieldDamage,
    lastArmorBrokenIndex: snapshot.lastArmorBrokenIndex,
    lastMonsterAttack: snapshot.lastMonsterAttack,
    lastMonsterEntrance: snapshot.lastMonsterEntrance,
    lastCoreHit: snapshot.lastCoreHit,
    lastItemUsed: snapshot.lastItemUsed,
    lastTraitEvent: snapshot.lastTraitEvent,
    bubbles: snapshot.bubbles,
    feedback: scene ? scene.getFeedbackState() : null,
  });
};

window.advanceTime = (milliseconds) => {
  scene?.setManualTime(true);
  controller.tick(Math.max(0, milliseconds), true);
};
window.startGame = () => controller.start();
window.restartGame = () => controller.restart();
window.selectBubble = (index, options) => controller.select(index, options);
window.useItem = (itemId) => controller.useItem(itemId);

if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
  const registerServiceWorker = () => navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker, { once: true });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    audio.syncMusic(true, DEFAULT_MUSIC_VOLUME, false);
  } else if (controller.getSnapshot().phase !== 'idle') {
    audio.syncMusic(true, DEFAULT_MUSIC_VOLUME, true);
  }
});

window.addEventListener('pagehide', () => {
  audio.stopMusic();
});

function requireElement(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element;
}
