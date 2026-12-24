import { AudioEngine } from './game/audio/AudioEngine.js';
import { GameController } from './game/core/GameController.js';
import { createSeededRandom } from './game/core/level.js';
import { GameScene } from './game/render/GameScene.js';
import { AppUI } from './ui/AppUI.js';

const seed = Number(new URLSearchParams(window.location.search).get('seed'));
const controller = new GameController(Number.isFinite(seed) && seed > 0 ? createSeededRandom(seed) : undefined);
const appUI = new AppUI(controller, requireElement('ui-layer'));

const GAME_RESOURCES = [
  'art/loading-battle-key-art.webp',
  'art/game-title.webp',
  'art/bubble-garden.webp',
  'art/bubble-normal.webp',
  'art/bubble-target.webp',
  'art/jelly-enemy.webp',
  'art/angler-enemy.webp',
  'art/hermit-enemy.webp',
  'art/manta-enemy.webp',
  'art/puffer-enemy.webp',
  'art/ui/board-frame.webp',
  'audio/tap.wav',
  'audio/correct-pop-1.wav',
  'audio/correct-pop-2.wav',
  'audio/correct-pop-3.wav',
  'audio/wrong-wobble.wav',
  'audio/level-up.wav',
  'audio/enemy-hit.wav',
];
const DEFERRED_RESOURCES = ['audio/bubble-garden-groove-v2.wav'];

const images = new Map();
const audioBuffers = new Map();
let scene = null;
let audio = null;
let pendingUnlock = false;

window.addEventListener('pointerdown', () => requestAudioUnlock(), { capture: true });

void bootGame();

async function bootGame() {
  let completed = 0;
  await Promise.all(GAME_RESOURCES.map(async (resource) => {
    try {
      if (resource.startsWith('audio/')) {
        const response = await fetch(resource, { cache: 'force-cache' });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        audioBuffers.set(audioKeyFor(resource), await response.arrayBuffer());
      } else {
        const image = await loadImage(resource);
        images.set(imageKeyFor(resource), image);
      }
    } catch (error) {
      console.warn(`Unable to preload ${resource}`, error);
    } finally {
      completed += 1;
      appUI.setLoadingProgress(completed / GAME_RESOURCES.length);
    }
  }));

  audio = new AudioEngine();
  audio.prepare();
  for (const [key, buffer] of audioBuffers) audio.storeBuffer(key, buffer);
  if (pendingUnlock) {
    pendingUnlock = false;
    audio.unlock();
  }
  scene = new GameScene(controller, { container: requireElement('game-container'), images, audio });
  appUI.completeLoading();
  void loadDeferredAudio();
}

async function loadDeferredAudio() {
  for (const resource of DEFERRED_RESOURCES) {
    try {
      const response = await fetch(resource, { cache: 'force-cache' });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      audio.storeBuffer(audioKeyFor(resource), await response.arrayBuffer());
    } catch (error) {
      console.warn(`Unable to load ${resource}`, error);
    }
  }
}

function requestAudioUnlock() {
  if (audio) {
    audio.unlock();
    return;
  }
  pendingUnlock = true;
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
    score: snapshot.score,
    bestScore: controller.getBestScore(),
    combo: snapshot.combo,
    monster: {
      index: snapshot.monsterIndex,
      defeated: snapshot.defeatedMonsters,
      id: snapshot.monsterId,
      name: snapshot.monsterName,
      texture: snapshot.monsterTexture,
      hp: snapshot.monsterHp,
      maxHp: snapshot.monsterMaxHp,
    },
    grid: { rows: snapshot.rows, cols: snapshot.cols },
    board: snapshot.board,
    remainingTargets: snapshot.remainingTargets,
    targetCount: snapshot.targetCount,
    visibleTargets: snapshot.visibleTargetIndices,
    lastSelectedIndex: snapshot.lastSelectedIndex,
    lastScoreDelta: snapshot.lastScoreDelta,
    lastDamage: snapshot.lastDamage,
    lastDefeatBonus: snapshot.lastDefeatBonus,
    lastDefeated: snapshot.lastDefeated ? {
      id: snapshot.lastDefeated.id,
      name: snapshot.lastDefeated.name,
      texture: snapshot.lastDefeated.texture,
      index: snapshot.lastDefeated.index,
    } : null,
    bubbles: snapshot.bubbles.map(({ index, row, col, isTarget, cleared }) => ({
      index, row, col, isTarget, cleared,
    })),
    feedback: scene ? scene.getFeedbackState() : null,
  });
};

window.advanceTime = (milliseconds) => {
  scene?.setManualTime(true);
  controller.tick(Math.max(0, milliseconds), true);
};
window.startGame = () => controller.start();
window.restartGame = () => controller.restart();
window.selectBubble = (index) => controller.select(index);

if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
  const registerServiceWorker = () => navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker, { once: true });
}

document.addEventListener('visibilitychange', () => {
  if (!audio) return;
  if (document.hidden) {
    audio.syncMusic(true, 0.4, false);
  } else if (controller.getSnapshot().phase !== 'idle') {
    audio.syncMusic(true, 0.4, true);
  }
});

window.addEventListener('pagehide', () => {
  if (audio) audio.stopMusic();
});

function requireElement(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element;
}
