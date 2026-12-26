export const WIDTH = 720;
export const HEIGHT = 1280;
export const BOARD_CENTER_Y = 838;
export const BOARD_SIZE = 568;
export const BOARD_FRAME_SIZE = 612;
export const BOARD_PLAY_SIZE = 442;
export const ENEMY_CENTER_Y = 416;
export const ENEMY_DISPLAY_SIZE = 276;

export const BUBBLE_TEXTURE_SIZE = 512;
export const BUBBLE_HALO_TEXTURE_SIZE = 256;
export const BUBBLE_HALO_SCALE = 1.42;
export const ENEMY_TEXTURE_SIZE = 384;
export const ENEMY_CACHE_SIZE = 384;
export const VFX_TEXTURE_SIZE = 224;
export const FONT_FAMILY = '"Avenir Next Rounded", "PingFang SC", sans-serif';

export const HIT_EFFECTS = ['correct', 'trait-crit', 'counter-hit', 'board-clear', 'monster-defeated'];
export const PARRY_DROPLET_TINTS = [0xffe066, 0xff9de2, 0x63d6c5, 0xffffff];
export const ARMOR_DROPLET_TINTS = [0xc688ff, 0x9b66f2, 0xffa6d6, 0xffffff];
export const INK_DROPLET_TINTS = [0x7e3aa8, 0xc365d8, 0x4b2170, 0xf2bfff];
export const RAINBOW_DROPLET_TINTS = [0xff7aa2, 0xffd66b, 0x6ee7b7, 0x60a5fa, 0xc084fc];
export const VORTEX_DROPLET_TINTS = [0x2ec4b6, 0x7ef3e6, 0x3b82f6, 0xffffff];
export const FREEZE_DROPLET_TINTS = [0x4ea8de, 0xb8ecff, 0xe0f8ff, 0xffffff];
export const FRENZY_DROPLET_TINTS = [0xffe066, 0xffb703, 0xfff3b0, 0xffffff];

export const POP_FRAMES = [
  { key: 'bubble-pop-1', duration: 36 },
  { key: 'bubble-pop-burst', duration: 46 },
  { key: 'bubble-pop-2', duration: 52 },
  { key: 'bubble-pop-3', duration: 56 },
];

const TARGET_TEXTURE_SET = {
  idle: 'bubble-target',
  blink: 'bubble-target-blink',
  press: 'bubble-target-press',
  swell: 'bubble-target-swell',
};
const COUNTER_TEXTURE_SET = {
  idle: 'bubble-counter',
  blink: 'bubble-counter-blink',
  press: 'bubble-counter-press',
  swell: 'bubble-counter-swell',
};
const NORMAL_TEXTURE_SET = {
  idle: 'bubble-normal',
  blink: 'bubble-normal-blink',
  press: 'bubble-normal-wobble',
  swell: 'bubble-normal',
};

export const BUBBLE_TEXTURES = {
  normal: NORMAL_TEXTURE_SET,
  decoy: NORMAL_TEXTURE_SET,
  target: TARGET_TEXTURE_SET,
  giant: TARGET_TEXTURE_SET,
  mini: TARGET_TEXTURE_SET,
  lantern: TARGET_TEXTURE_SET,
  weakpoint: TARGET_TEXTURE_SET,
  stream: TARGET_TEXTURE_SET,
  puffer: TARGET_TEXTURE_SET,
  clam: TARGET_TEXTURE_SET,
  shark: TARGET_TEXTURE_SET,
  twin: TARGET_TEXTURE_SET,
  counter: COUNTER_TEXTURE_SET,
  'prism-core': COUNTER_TEXTURE_SET,
};

const MONSTER_MATERIAL_SPECS = {
  jelly: { squashX: 1.16, squashY: 0.84, reboundX: 0.93, reboundY: 1.07, offsetX: 13, offsetY: 5, angle: -4, duration: 72, droplets: [0xc688ff, 0x9b66f2, 0xffa6d6, 0xe8d0ff], combatColor: '#7a49c4', auraColor: 0xdc80ff },
  angler: { squashX: 0.92, squashY: 1.09, reboundX: 1.06, reboundY: 0.95, offsetX: 16, offsetY: -5, angle: 5, duration: 60, droplets: [0xffdf6b, 0xff92b8, 0xb86cff, 0xfff5c2], combatColor: '#9c408c', auraColor: 0xffe06e },
  hermit: { squashX: 1.06, squashY: 0.92, reboundX: 0.97, reboundY: 1.03, offsetX: 10, offsetY: 3, angle: -3, duration: 48, droplets: [0xff9a8b, 0xf27d8b, 0x9ea8ff, 0xffd2b8], combatColor: '#a84461', auraColor: 0x78e8ff },
  manta: { squashX: 1.1, squashY: 0.91, reboundX: 0.96, reboundY: 1.05, offsetX: 18, offsetY: -8, angle: 6, duration: 66, droplets: [0x6da4ff, 0x9e8cff, 0xff9ad5, 0xc7e6ff], combatColor: '#3f5bb8', auraColor: 0x9bb2ff },
  puffer: { squashX: 1.17, squashY: 1.14, reboundX: 0.94, reboundY: 0.96, offsetX: 12, offsetY: -3, angle: 3, duration: 70, droplets: [0xff9b52, 0xff6b5c, 0xffd66b, 0xc99eff], combatColor: '#b8502e', auraColor: 0xff985c },
  octo: { squashX: 1.15, squashY: 0.85, reboundX: 0.94, reboundY: 1.07, offsetX: 14, offsetY: 5, angle: -4, duration: 68, droplets: [0xe64c93, 0xff94c7, 0x7ee8dc, 0xffd2e8], combatColor: '#b53173', auraColor: 0xff76d2 },
  clam: { squashX: 1.07, squashY: 0.91, reboundX: 0.97, reboundY: 1.04, offsetX: 11, offsetY: 3, angle: 3, duration: 52, droplets: [0x3ac7b8, 0x8ef2e5, 0xffc79e, 0xfff8e6], combatColor: '#1f8a80', auraColor: 0x6ef5e4 },
  shark: { squashX: 0.93, squashY: 1.1, reboundX: 1.06, reboundY: 0.94, offsetX: 17, offsetY: -6, angle: 6, duration: 56, droplets: [0x4db8ff, 0x9ee0ff, 0xff8fa3, 0xffffff], combatColor: '#246fb8', auraColor: 0x6ed6ff },
  star: { squashX: 1.12, squashY: 0.9, reboundX: 0.95, reboundY: 1.06, offsetX: 15, offsetY: -4, angle: -6, duration: 62, droplets: [0xffd64a, 0xff9e5e, 0xff7eb3, 0xfff6b8], combatColor: '#c76d16', auraColor: 0xffdc5c },
  narwhal: { squashX: 1.08, squashY: 0.93, reboundX: 0.96, reboundY: 1.05, offsetX: 13, offsetY: -5, angle: 4, duration: 58, droplets: [0x7fe8e8, 0x98b4ff, 0xffd64a, 0xffffff], combatColor: '#3b6ea8', auraColor: 0xb0f0ff },
};

export const MONSTER_MATERIALS = Object.fromEntries(
  Object.entries(MONSTER_MATERIAL_SPECS).map(([id, spec]) => [
    id,
    {
      ...spec,
      blinkTexture: `${id}-enemy-blink`,
      hitTexture: `${id}-enemy-hit`,
      dazeTexture: `${id}-enemy-daze`,
      castTexture: `${id}-enemy-cast`,
      vfxTexture: `vfx-${id}`,
      sfx: `hit-${id}`,
    },
  ]),
);

export function getMonsterMaterial(id) {
  return MONSTER_MATERIALS[id] ?? MONSTER_MATERIALS.jelly;
}

export function resolveBubbleTextures(bubble) {
  if (!bubble) return BUBBLE_TEXTURES.normal;
  if (bubble.kind === 'decoy') return BUBBLE_TEXTURES.decoy;
  if (bubble.kind === 'prism-core' || bubble.kind === 'counter') return BUBBLE_TEXTURES.counter;
  if (!bubble.isTarget) return BUBBLE_TEXTURES.normal;
  return BUBBLE_TEXTURES[bubble.kind] ?? BUBBLE_TEXTURES.target;
}

export function createBubbleHaloTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = BUBBLE_HALO_TEXTURE_SIZE;
  canvas.height = BUBBLE_HALO_TEXTURE_SIZE;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const center = BUBBLE_HALO_TEXTURE_SIZE / 2;
  const glow = context.createRadialGradient(center, center, center * 0.42, center, center, center);
  glow.addColorStop(0, 'rgba(255, 224, 138, 0)');
  glow.addColorStop(0.56, 'rgba(255, 214, 118, 0.36)');
  glow.addColorStop(0.76, 'rgba(255, 196, 86, 0.56)');
  glow.addColorStop(1, 'rgba(255, 196, 86, 0)');
  context.fillStyle = glow;
  context.beginPath();
  context.arc(center, center, center, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = 'rgba(255, 190, 66, 0.94)';
  context.lineWidth = center * 0.068;
  context.beginPath();
  context.arc(center, center, center * 0.77, 0, Math.PI * 2);
  context.stroke();

  context.strokeStyle = 'rgba(255, 253, 236, 0.98)';
  context.lineWidth = center * 0.032;
  context.beginPath();
  context.arc(center, center, center * 0.742, 0, Math.PI * 2);
  context.stroke();

  context.lineCap = 'round';
  context.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  context.lineWidth = center * 0.026;
  context.beginPath();
  context.arc(center, center, center * 0.77, -Math.PI * 0.86, -Math.PI * 0.56);
  context.stroke();
  return canvas;
}

export class TextureAtlas {
  constructor(images) {
    this.images = images;
    this.scaled = new Map();
  }

  getTexture(key) {
    return this.images?.get(key) || null;
  }

  getScaledTexture(key, targetWidth, targetHeight = targetWidth) {
    const cacheKey = `${key}:${targetWidth}x${targetHeight}`;
    const cached = this.scaled.get(cacheKey);
    if (cached) return cached;
    const source = this.getTexture(key);
    if (!source) return null;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(targetWidth));
    canvas.height = Math.max(1, Math.round(targetHeight));
    const context = canvas.getContext('2d');
    if (context) {
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    this.scaled.set(cacheKey, canvas);
    return canvas;
  }

  prewarm(monsters) {
    for (const monster of monsters) {
      const material = getMonsterMaterial(monster.id);
      this.getScaledTexture(monster.texture, ENEMY_CACHE_SIZE);
      this.getScaledTexture(material.hitTexture, ENEMY_CACHE_SIZE);
      this.getScaledTexture(material.castTexture, ENEMY_CACHE_SIZE);
      if (this.images?.has(material.vfxTexture)) {
        this.getScaledTexture(material.vfxTexture, VFX_TEXTURE_SIZE);
      }
    }
    for (const crackKey of ['vfx-core-crack-1', 'vfx-core-crack-2']) {
      if (this.images?.has(crackKey)) {
        this.getScaledTexture(crackKey, VFX_TEXTURE_SIZE);
      }
    }
    const defaultBubbleSize = Math.ceil((BOARD_PLAY_SIZE / 4) * 0.86);
    const bubbleKeys = new Set([
      ...Object.values(BUBBLE_TEXTURES).flatMap((set) => Object.values(set)),
      ...POP_FRAMES.map((frame) => frame.key),
      'bubble-jelly-coat',
    ]);
    for (const key of bubbleKeys) {
      this.getScaledTexture(key, defaultBubbleSize);
    }
  }
}
