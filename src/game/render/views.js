import { clamp } from './effects.js';

const MAX_TEXT_CACHE = 64;
const textCanvasCache = new Map();
let measureContext = null;

function rgba(color, alpha) {
  const red = (color >> 16) & 0xff;
  const green = (color >> 8) & 0xff;
  const blue = color & 0xff;
  return `rgba(${red},${green},${blue},${alpha})`;
}

function roundedRectPath(context, x, y, width, height, radius) {
  const r = clamp(radius, 0, Math.min(width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.arcTo(x + width, y, x + width, y + r, r);
  context.lineTo(x + width, y + height - r);
  context.arcTo(x + width, y + height, x + width - r, y + height, r);
  context.lineTo(x + r, y + height);
  context.arcTo(x, y + height, x, y + height - r, r);
  context.lineTo(x, y + r);
  context.arcTo(x, y, x + r, y, r);
  context.closePath();
}

function drawFourPointStar(context, x, y, outerR, innerR, color) {
  context.fillStyle = color;
  context.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 4;
    const r = i % 2 === 0 ? outerR : innerR;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  }
  context.closePath();
  context.fill();
}

export class Sprite {
  constructor(textureKey, image, width = 1, height = 1, depth = 0) {
    this.textureKey = textureKey;
    this.image = image;
    this.width = width;
    this.height = height;
    this.x = 0;
    this.y = 0;
    this.scaleX = 1;
    this.scaleY = 1;
    this.angle = 0;
    this.alpha = 1;
    this.visible = true;
    this.active = true;
    this.depth = depth;
    this.tint = 0xffffff;
  }

  get scale() {
    return (this.scaleX + this.scaleY) / 2;
  }

  set scale(value) {
    this.scaleX = value;
    this.scaleY = value;
  }

  get displayWidth() {
    return this.width * this.scaleX;
  }

  get displayHeight() {
    return this.height * this.scaleY;
  }

  setTexture(key, image, width, height) {
    this.textureKey = key;
    this.image = image;
    if (width && height) {
      this.width = width;
      this.height = height;
    } else if (image) {
      this.width = image.naturalWidth || image.width || this.width;
      this.height = image.naturalHeight || image.height || this.height;
    }
    return this;
  }

  setDisplaySize(width, height) {
    this.scaleX = width / Math.max(1, this.width);
    this.scaleY = height / Math.max(1, this.height);
    return this;
  }

  setPosition(x, y) {
    this.x = x;
    this.y = y;
    return this;
  }

  setY(y) {
    this.y = y;
    return this;
  }

  setScale(scaleX, scaleY = scaleX) {
    this.scaleX = scaleX;
    this.scaleY = scaleY;
    return this;
  }

  setAngle(angle) {
    this.angle = angle;
    return this;
  }

  setAlpha(alpha) {
    this.alpha = alpha;
    return this;
  }

  setVisible(visible) {
    this.visible = visible;
    return this;
  }

  setDepth(depth) {
    this.depth = depth;
    return this;
  }

  setTint(tint) {
    this.tint = tint;
    return this;
  }

  clearTint() {
    this.tint = 0xffffff;
    return this;
  }

  destroy() {
    this.active = false;
    this.visible = false;
  }
}

export class TextSprite {
  constructor(options) {
    this.x = options.x;
    this.y = options.y;
    this.text = options.text ?? '';
    this.fontFamily = options.fontFamily ?? '"Avenir Next Rounded", "PingFang SC", sans-serif';
    this.fontSize = options.fontSize ?? 30;
    this.fontStyle = options.fontStyle ?? 'bold';
    this.color = options.color ?? '#ffffff';
    this.stroke = options.stroke ?? '#fffdf4';
    this.strokeThickness = options.strokeThickness ?? 0;
    this.scaleX = 1;
    this.scaleY = 1;
    this.alpha = options.alpha ?? 1;
    this.visible = options.visible ?? true;
    this.depth = options.depth ?? 0;
    this.active = true;
  }

  get scale() {
    return (this.scaleX + this.scaleY) / 2;
  }

  set scale(value) {
    this.scaleX = value;
    this.scaleY = value;
  }

  setScale(scaleX, scaleY = scaleX) {
    this.scaleX = scaleX;
    this.scaleY = scaleY;
    return this;
  }

  destroy() {
    this.active = false;
    this.visible = false;
  }
}

export class CircleView {
  constructor(x, y, radius, fillColor = null, fillAlpha = 0, depth = 0) {
    this.x = x;
    this.y = y;
    this.radius = radius;
    this.fillColor = fillColor;
    this.fillAlpha = fillAlpha;
    this.strokeWidth = 0;
    this.strokeColor = 0xffffff;
    this.strokeAlpha = 1;
    this.scaleX = 1;
    this.scaleY = 1;
    this.alpha = 1;
    this.visible = true;
    this.depth = depth;
    this.active = true;
  }

  get scale() {
    return (this.scaleX + this.scaleY) / 2;
  }

  set scale(value) {
    this.scaleX = value;
    this.scaleY = value;
  }

  setStrokeStyle(lineWidth, color, alpha = 1) {
    this.strokeWidth = lineWidth;
    this.strokeColor = color;
    this.strokeAlpha = alpha;
    return this;
  }

  setScale(scaleX, scaleY = scaleX) {
    this.scaleX = scaleX;
    this.scaleY = scaleY;
    return this;
  }

  destroy() {
    this.active = false;
    this.visible = false;
  }
}

export class ChainArcView {
  constructor(x1, y1, x2, y2, depth = 31, options = {}) {
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;
    this.controlX = options.controlX ?? (x1 + x2) / 2;
    this.controlY = options.controlY ?? (y1 + y2) / 2 - 28;
    this.outerColor = options.outerColor ?? 'rgba(255, 214, 92, 0.85)';
    this.innerColor = options.innerColor ?? 'rgba(255, 253, 240, 0.96)';
    this.starColor = options.starColor ?? '#fff9d6';
    this.outerWidth = options.outerWidth ?? 10;
    this.innerWidth = options.innerWidth ?? 4;
    this.starRadius = options.starRadius ?? 11;
    this.progress = 0;
    this.alpha = 1;
    this.depth = depth;
    this.active = true;
    this.visible = true;
  }

  destroy() {
    this.active = false;
    this.visible = false;
  }
}

export class VortexSpiralView {
  constructor(x, y, maxRadius, depth = 34) {
    this.x = x;
    this.y = y;
    this.maxRadius = maxRadius;
    this.rotation = 0;
    this.scale = 0.25;
    this.alpha = 0.95;
    this.depth = depth;
    this.active = true;
    this.visible = true;
  }

  destroy() {
    this.active = false;
    this.visible = false;
  }
}

export function drawBoardGlow(context, boardKind, width, boardCenterY, boardFrameSize) {
  const isFrenzy = boardKind === 'frenzy';
  context.save();
  roundedRectPath(
    context,
    (width - boardFrameSize) / 2 - 5,
    boardCenterY - boardFrameSize / 2 + 14,
    boardFrameSize + 10,
    boardFrameSize,
    54,
  );
  context.fillStyle = rgba(isFrenzy ? 0xffc857 : 0x66cdbd, isFrenzy ? 0.36 : 0.2);
  context.fill();
  context.restore();
}

export function drawBoardBuffFrame(context, state) {
  if (!state) return;
  const {
    freezeMs = 0, rainbowMs = 0, boardKind = 'normal',
    width, boardCenterY, boardFrameSize, timeMs = 0, reducedMotion = false,
  } = state;
  const x = (width - boardFrameSize) / 2 + 24;
  const y = boardCenterY - boardFrameSize / 2 + 24;
  const size = boardFrameSize - 48;
  const radius = 46;

  if (boardKind === 'frenzy') {
    const pulse = reducedMotion ? 0.8 : 0.65 + Math.sin(timeMs * 0.008) * 0.25;
    context.save();
    roundedRectPath(context, x - 6, y - 6, size + 12, size + 12, radius + 4);
    context.strokeStyle = `rgba(255, 208, 72, ${pulse})`;
    context.lineWidth = 8;
    context.stroke();
    context.restore();
  }

  if (freezeMs > 0) {
    const alpha = reducedMotion ? 0.85 : 0.72 + Math.sin(timeMs * 0.006) * 0.16;
    context.save();
    roundedRectPath(context, x - 4, y - 4, size + 8, size + 8, radius + 3);
    const iceFill = context.createLinearGradient(x, y, x + size, y + size);
    iceFill.addColorStop(0, 'rgba(184, 236, 255, 0.24)');
    iceFill.addColorStop(0.5, 'rgba(120, 208, 255, 0.06)');
    iceFill.addColorStop(1, 'rgba(184, 236, 255, 0.28)');
    context.fillStyle = iceFill;
    context.fill();

    context.strokeStyle = `rgba(116, 212, 255, ${alpha})`;
    context.lineWidth = 9;
    context.stroke();

    context.strokeStyle = `rgba(240, 252, 255, ${Math.min(1, alpha + 0.15)})`;
    context.lineWidth = 3;
    context.stroke();

    const corners = [
      [x + 18, y + 18],
      [x + size - 18, y + 18],
      [x + 18, y + size - 18],
      [x + size - 18, y + size - 18],
    ];
    for (const [cx, cy] of corners) {
      drawFourPointStar(context, cx, cy, 13, 4.5, 'rgba(235, 252, 255, 0.92)');
    }
    context.restore();
  }

  if (rainbowMs > 0) {
    const shift = reducedMotion ? 0 : (timeMs * 0.09) % 360;
    context.save();
    roundedRectPath(context, x - 8, y - 8, size + 16, size + 16, radius + 6);
    const grad = context.createLinearGradient(x, y, x + size, y + size);
    grad.addColorStop(0, `hsla(${(shift + 335) % 360}, 95%, 74%, 0.92)`);
    grad.addColorStop(0.25, `hsla(${(shift + 42) % 360}, 98%, 70%, 0.92)`);
    grad.addColorStop(0.5, `hsla(${(shift + 150) % 360}, 82%, 68%, 0.92)`);
    grad.addColorStop(0.75, `hsla(${(shift + 210) % 360}, 92%, 72%, 0.92)`);
    grad.addColorStop(1, `hsla(${(shift + 280) % 360}, 88%, 76%, 0.92)`);
    context.strokeStyle = grad;
    context.lineWidth = 9;
    context.stroke();

    roundedRectPath(context, x - 1, y - 1, size + 2, size + 2, radius + 1);
    context.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    context.lineWidth = 2.5;
    context.stroke();
    context.restore();
  }
}

export function drawIceOverlayOnMonster(context, state) {
  if (!state || state.alpha <= 0.05) return;
  const { x, y, displaySize, timeMs = 0, reducedMotion = false } = state;
  const half = displaySize * 0.44;
  const shimmer = reducedMotion ? 0.85 : 0.72 + Math.sin(timeMs * 0.005) * 0.14;
  context.save();
  context.globalAlpha *= clamp(state.alpha, 0, 1);
  roundedRectPath(context, x - half, y - half * 0.92, half * 2, half * 1.84, 34);
  const grad = context.createLinearGradient(x - half, y - half, x + half, y + half);
  grad.addColorStop(0, `rgba(220, 248, 255, ${0.34 * shimmer})`);
  grad.addColorStop(0.45, `rgba(110, 206, 255, ${0.14 * shimmer})`);
  grad.addColorStop(1, `rgba(176, 236, 255, ${0.38 * shimmer})`);
  context.fillStyle = grad;
  context.fill();
  context.strokeStyle = `rgba(155, 232, 255, ${0.9 * shimmer})`;
  context.lineWidth = 4.5;
  context.stroke();

  // Diagonal crystal glints
  context.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  context.lineWidth = 3;
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(x - half * 0.62, y - half * 0.18);
  context.lineTo(x - half * 0.2, y - half * 0.62);
  context.moveTo(x - half * 0.48, y + half * 0.06);
  context.lineTo(x - half * 0.04, y - half * 0.4);
  context.stroke();

  drawFourPointStar(context, x + half * 0.64, y - half * 0.56, 12, 4, '#ffffff');
  drawFourPointStar(context, x - half * 0.62, y + half * 0.54, 9, 3, '#d6f5ff');
  context.restore();
}

export function drawVortexSpiral(context, view) {
  if (!view || !view.active || !view.visible || view.alpha <= 0.01) return;
  context.save();
  context.globalAlpha *= clamp(view.alpha, 0, 1);
  context.translate(view.x, view.y);
  context.rotate(view.rotation);
  context.scale(view.scale, view.scale);
  context.lineCap = 'round';

  const arms = 3;
  for (let arm = 0; arm < arms; arm += 1) {
    const baseAngle = (arm * Math.PI * 2) / arms;
    context.beginPath();
    const steps = 28;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const r = view.maxRadius * (0.12 + 0.88 * t);
      const a = baseAngle + t * Math.PI * 2.1;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.strokeStyle = arm % 2 === 0 ? 'rgba(46, 196, 182, 0.78)' : 'rgba(94, 234, 255, 0.72)';
    context.lineWidth = 14;
    context.stroke();
    context.strokeStyle = 'rgba(240, 255, 255, 0.9)';
    context.lineWidth = 4.5;
    context.stroke();
  }

  const core = context.createRadialGradient(0, 0, 4, 0, 0, view.maxRadius * 0.34);
  core.addColorStop(0, 'rgba(255, 255, 255, 0.82)');
  core.addColorStop(0.55, 'rgba(72, 224, 212, 0.45)');
  core.addColorStop(1, 'rgba(46, 196, 182, 0)');
  context.fillStyle = core;
  context.beginPath();
  context.arc(0, 0, view.maxRadius * 0.34, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

export function drawChainArc(context, view) {
  if (!view || !view.active || !view.visible || view.alpha <= 0) return;
  const tMax = clamp(view.progress, 0.02, 1);
  const steps = 14;
  const pointAt = (t) => {
    const mt = 1 - t;
    return {
      x: mt * mt * view.x1 + 2 * mt * t * view.controlX + t * t * view.x2,
      y: mt * mt * view.y1 + 2 * mt * t * view.controlY + t * t * view.y2,
    };
  };
  context.save();
  context.globalAlpha *= clamp(view.alpha, 0, 1);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  const start = pointAt(0);
  context.moveTo(start.x, start.y);
  let head = start;
  for (let step = 1; step <= steps; step += 1) {
    const next = pointAt((tMax * step) / steps);
    context.lineTo(next.x, next.y);
    head = next;
  }
  context.strokeStyle = view.outerColor;
  context.lineWidth = view.outerWidth;
  context.stroke();
  context.strokeStyle = view.innerColor;
  context.lineWidth = view.innerWidth;
  context.stroke();

  context.translate(head.x, head.y);
  drawFourPointStar(context, 0, 0, view.starRadius, view.starRadius * 0.32, view.starColor);
  context.restore();
}

export function drawStreamRibbon(context, orderedViews, timeMs = 0, reducedMotion = false) {
  if (!orderedViews || orderedViews.length < 2) return;
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';

  for (let i = 0; i < orderedViews.length - 1; i += 1) {
    const a = orderedViews[i];
    const b = orderedViews[i + 1];
    const dx = b.restX - a.restX;
    const dy = b.restY - a.restY;
    const dist = Math.hypot(dx, dy);
    if (dist < 4) continue;

    // Outer ocean glow
    context.beginPath();
    context.moveTo(a.restX, a.restY);
    context.lineTo(b.restX, b.restY);
    context.strokeStyle = 'rgba(72, 180, 255, 0.45)';
    context.lineWidth = 14;
    context.stroke();

    // Inner starlight ribbon
    context.strokeStyle = 'rgba(210, 248, 255, 0.92)';
    context.lineWidth = 5;
    if (!reducedMotion) {
      context.setLineDash([14, 12]);
      context.lineDashOffset = -(timeMs * 0.045);
    }
    context.stroke();
    context.setLineDash([]);

    // Arrow pip at midpoint pointing a -> b
    const angle = Math.atan2(dy, dx);
    const t = reducedMotion ? 0.5 : 0.35 + ((timeMs * 0.0008 + i * 0.3) % 0.35);
    const mx = a.restX + dx * t;
    const my = a.restY + dy * t;
    context.save();
    context.translate(mx, my);
    context.rotate(angle);
    context.fillStyle = '#fff9d6';
    context.strokeStyle = '#1f78c1';
    context.lineWidth = 2.5;
    context.beginPath();
    context.moveTo(9, 0);
    context.lineTo(-7, -7);
    context.lineTo(-3.5, 0);
    context.lineTo(-7, 7);
    context.closePath();
    context.fill();
    context.stroke();
    context.restore();
  }
  context.restore();
}

export function drawBubbleTraitUnderlay(context, view, timeMs = 0, reducedMotion = false) {
  if (!view || view.cleared || !view.image.visible) return;
  const x = view.image.x;
  const y = view.image.y;
  const scaleRatio = view.baseScale ? view.image.scaleX / view.baseScale : 1;
  const r = (view.diameter * scaleRatio) / 2;
  const state = view.traitState || {};

  switch (view.kind) {
    case 'giant': {
      const pulse = reducedMotion ? 1 : 1 + Math.sin(timeMs * 0.006 + view.index) * 0.03;
      context.save();
      context.strokeStyle = 'rgba(255, 196, 86, 0.88)';
      context.lineWidth = 6.5;
      context.beginPath();
      context.arc(x, y, r * 1.12 * pulse, 0, Math.PI * 2);
      context.stroke();
      context.strokeStyle = 'rgba(255, 250, 224, 0.85)';
      context.lineWidth = 2.5;
      context.beginPath();
      context.arc(x, y, r * 1.04 * pulse, 0, Math.PI * 2);
      context.stroke();
      context.restore();
      break;
    }
    case 'mini': {
      const pulse = reducedMotion ? 1 : 1 + Math.sin(timeMs * 0.009 + view.index) * 0.045;
      context.save();
      context.strokeStyle = 'rgba(130, 250, 224, 0.92)';
      context.lineWidth = 4.5;
      context.beginPath();
      context.arc(x, y, r * 1.16 * pulse, 0, Math.PI * 2);
      context.stroke();
      context.restore();
      break;
    }
    case 'lantern': {
      const glowPulse = reducedMotion ? 1 : 0.92 + Math.sin(timeMs * 0.008) * 0.1;
      context.save();
      const grad = context.createRadialGradient(x, y, r * 0.4, x, y, r * 1.48 * glowPulse);
      grad.addColorStop(0, 'rgba(255, 226, 120, 0.36)');
      grad.addColorStop(0.65, 'rgba(255, 192, 64, 0.24)');
      grad.addColorStop(1, 'rgba(255, 192, 64, 0)');
      context.fillStyle = grad;
      context.beginPath();
      context.arc(x, y, r * 1.48 * glowPulse, 0, Math.PI * 2);
      context.fill();
      context.restore();
      break;
    }
    case 'decoy': {
      const shimmer = reducedMotion ? 0.65 : 0.55 + Math.sin(timeMs * 0.007 + view.index) * 0.15;
      context.save();
      context.strokeStyle = `rgba(176, 148, 255, ${shimmer})`;
      context.lineWidth = 4;
      context.setLineDash([7, 7]);
      context.beginPath();
      context.arc(x, y, r * 1.12, 0, Math.PI * 2);
      context.stroke();
      context.setLineDash([]);
      context.restore();
      break;
    }
    case 'weakpoint': {
      const angle = reducedMotion ? 0 : (timeMs * 0.0018) % (Math.PI * 2);
      context.save();
      context.translate(x, y);
      context.rotate(angle);
      context.strokeStyle = 'rgba(46, 210, 196, 0.94)';
      context.lineWidth = 6;
      context.setLineDash([14, 9]);
      context.beginPath();
      context.arc(0, 0, r * 1.14, 0, Math.PI * 2);
      context.stroke();
      context.setLineDash([]);
      context.strokeStyle = '#ffd66b';
      context.lineWidth = 3;
      for (let i = 0; i < 4; i += 1) {
        const a = (i * Math.PI) / 2;
        context.beginPath();
        context.moveTo(Math.cos(a) * r * 0.98, Math.sin(a) * r * 0.98);
        context.lineTo(Math.cos(a) * r * 1.24, Math.sin(a) * r * 1.24);
        context.stroke();
      }
      context.restore();
      break;
    }
    case 'puffer': {
      const phase = state.phase || 'normal';
      const pulse = reducedMotion ? 1 : 1 + Math.sin(timeMs * (phase === 'over' ? 0.018 : 0.009)) * 0.05;
      context.save();
      if (phase === 'golden') {
        context.strokeStyle = 'rgba(255, 216, 72, 0.95)';
        context.lineWidth = 7.5;
        context.beginPath();
        context.arc(x, y, r * 1.12 * pulse, 0, Math.PI * 2);
        context.stroke();
        context.strokeStyle = 'rgba(255, 255, 232, 0.95)';
        context.lineWidth = 2.5;
        context.stroke();
      } else if (phase === 'over') {
        context.fillStyle = 'rgba(255, 92, 92, 0.24)';
        context.beginPath();
        context.arc(x, y, r * 1.2 * pulse, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = 'rgba(255, 78, 92, 0.95)';
        context.lineWidth = 6.5;
        context.beginPath();
        context.arc(x, y, r * 1.12 * pulse, 0, Math.PI * 2);
        context.stroke();
      } else if (phase === 'small') {
        context.strokeStyle = 'rgba(255, 198, 120, 0.72)';
        context.lineWidth = 3.5;
        context.setLineDash([6, 6]);
        context.beginPath();
        context.arc(x, y, r * 1.18, 0, Math.PI * 2);
        context.stroke();
        context.setLineDash([]);
      }
      context.restore();
      break;
    }
    case 'shark': {
      const wave = reducedMotion ? 0 : (timeMs * 0.0022) % 1;
      context.save();
      for (let i = 0; i < 2; i += 1) {
        const w = (wave + i * 0.5) % 1;
        context.strokeStyle = `rgba(88, 198, 255, ${(1 - w) * 0.68})`;
        context.lineWidth = 3.5;
        context.beginPath();
        context.ellipse(x - 10 * w, y + r * 0.12, r * (1.0 + 0.42 * w), r * (0.76 + 0.28 * w), -0.1, 0, Math.PI * 2);
        context.stroke();
      }
      context.restore();
      break;
    }
    case 'twin': {
      const resonantMs = state.resonantMs ?? 0;
      if (resonantMs > 0) {
        const pulse = reducedMotion ? 1 : 1 + Math.sin(timeMs * 0.014) * 0.08;
        context.save();
        context.strokeStyle = 'rgba(255, 214, 72, 0.96)';
        context.lineWidth = 8.5;
        context.beginPath();
        context.arc(x, y, r * 1.2 * pulse, 0, Math.PI * 2);
        context.stroke();
        context.strokeStyle = 'rgba(255, 255, 232, 0.96)';
        context.lineWidth = 3;
        context.stroke();
        context.restore();
      }
      break;
    }
    case 'clam': {
      if (state.phase === 'open') {
        const glow = reducedMotion ? 0.85 : 0.72 + Math.sin(timeMs * 0.009) * 0.18;
        context.save();
        const grad = context.createRadialGradient(x, y, r * 0.45, x, y, r * 1.38);
        grad.addColorStop(0, `rgba(255, 252, 235, ${0.62 * glow})`);
        grad.addColorStop(0.7, `rgba(255, 230, 178, ${0.32 * glow})`);
        grad.addColorStop(1, 'rgba(255, 230, 178, 0)');
        context.fillStyle = grad;
        context.beginPath();
        context.arc(x, y, r * 1.38, 0, Math.PI * 2);
        context.fill();
        context.restore();
      }
      break;
    }
    default:
      break;
  }
}

export function drawBubbleTraitOverlay(context, view, timeMs = 0, reducedMotion = false) {
  if (!view || view.cleared || !view.image.visible) return;
  const x = view.image.x;
  const y = view.image.y;
  const scaleRatio = view.baseScale ? view.image.scaleX / view.baseScale : 1;
  const r = (view.diameter * scaleRatio) / 2;
  const state = view.traitState || {};

  // Ice row shimmer border (Narwhal trait)
  if (state.iceRow !== undefined && state.iceRow !== null) {
    const shimmer = reducedMotion ? 0.88 : 0.7 + Math.sin(timeMs * 0.007 + view.col * 0.8) * 0.2;
    context.save();
    context.strokeStyle = `rgba(128, 224, 255, ${shimmer})`;
    context.lineWidth = 5.5;
    context.beginPath();
    context.arc(x, y, r * 1.07, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = `rgba(244, 253, 255, ${Math.min(1, shimmer + 0.14)})`;
    context.lineWidth = 2;
    context.beginPath();
    context.arc(x, y, r * 1.13, -Math.PI * 0.8, -Math.PI * 0.2);
    context.stroke();
    drawFourPointStar(context, x + r * 0.78, y - r * 0.7, 7, 2.5, '#e8fbff');
    context.restore();
  }

  switch (view.kind) {
    case 'lantern': {
      const flicker = reducedMotion ? 1 : 0.94 + Math.sin(timeMs * 0.015 + view.index) * 0.1;
      const topY = y - r * 0.95;
      context.save();
      context.translate(x, topY);
      context.scale(flicker, flicker);
      // Warm tiny lantern crown & flame
      context.fillStyle = '#d97706';
      context.beginPath();
      context.roundRect ? context.roundRect(-8, -2, 16, 6, 3) : context.rect(-8, -2, 16, 6);
      context.fill();
      const flame = context.createRadialGradient(0, -10, 1, 0, -10, 13);
      flame.addColorStop(0, '#fffef0');
      flame.addColorStop(0.5, '#ffd43b');
      flame.addColorStop(1, 'rgba(255, 146, 43, 0)');
      context.fillStyle = flame;
      context.beginPath();
      context.arc(0, -10, 13, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#ff922b';
      context.beginPath();
      context.moveTo(0, -19);
      context.quadraticCurveTo(8, -10, 0, -2);
      context.quadraticCurveTo(-8, -10, 0, -19);
      context.fill();
      context.fillStyle = '#fff9db';
      context.beginPath();
      context.moveTo(0, -14);
      context.quadraticCurveTo(4, -9, 0, -4);
      context.quadraticCurveTo(-4, -9, 0, -14);
      context.fill();
      context.restore();
      break;
    }
    case 'stream': {
      const order = state.order;
      if (Number.isInteger(order)) {
        const bx = x;
        const by = y - r * 0.88;
        context.save();
        context.fillStyle = '#1d74c8';
        context.strokeStyle = '#fffdf4';
        context.lineWidth = 3;
        context.beginPath();
        context.arc(bx, by, 14, 0, Math.PI * 2);
        context.fill();
        context.stroke();
        context.fillStyle = '#fff9d6';
        context.font = 'bold 17px "Avenir Next Rounded", "PingFang SC", sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(String(order), bx, by + 1);
        context.restore();
      }
      break;
    }
    case 'clam': {
      const phase = state.phase || 'open';
      context.save();
      if (phase === 'closed') {
        // Cute translucent twin-valve pearl-shell dome covering the bubble
        const shellGrad = context.createLinearGradient(x, y - r, x, y + r);
        shellGrad.addColorStop(0, 'rgba(255, 244, 248, 0.88)');
        shellGrad.addColorStop(0.55, 'rgba(170, 232, 224, 0.86)');
        shellGrad.addColorStop(1, 'rgba(116, 198, 190, 0.9)');
        context.fillStyle = shellGrad;
        context.strokeStyle = '#fffdf4';
        context.lineWidth = 3.5;

        // Top dome valve
        context.beginPath();
        context.arc(x, y - 2, r * 0.96, Math.PI, 0, false);
        context.closePath();
        context.fill();
        context.stroke();

        // Bottom dome valve
        context.beginPath();
        context.arc(x, y + 2, r * 0.96, 0, Math.PI, false);
        context.closePath();
        context.fill();
        context.stroke();

        // Shell rib lines
        context.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        context.lineWidth = 2;
        for (let i = -2; i <= 2; i += 1) {
          context.beginPath();
          context.moveTo(x + i * r * 0.14, y - r * 0.08);
          context.lineTo(x + i * r * 0.34, y - r * 0.78);
          context.stroke();
        }
      } else {
        // Opened shells framing top & bottom with gleaming pearl glint
        context.fillStyle = 'rgba(164, 238, 228, 0.82)';
        context.strokeStyle = '#fffdf4';
        context.lineWidth = 3;
        context.beginPath();
        context.ellipse(x, y - r * 0.88, r * 0.72, r * 0.24, 0, Math.PI, 0, false);
        context.closePath();
        context.fill();
        context.stroke();
        context.beginPath();
        context.ellipse(x, y + r * 0.88, r * 0.72, r * 0.24, 0, 0, Math.PI, false);
        context.closePath();
        context.fill();
        context.stroke();
        drawFourPointStar(context, x + r * 0.45, y - r * 0.45, 9, 3, '#fffdf4');
      }
      context.restore();
      break;
    }
    case 'shark': {
      const bob = reducedMotion ? 0 : Math.sin(timeMs * 0.012 + view.index) * 3;
      context.save();
      context.translate(x, y - r * 0.86 + bob);
      context.fillStyle = '#2b82d9';
      context.strokeStyle = '#fffdf4';
      context.lineWidth = 3;
      context.beginPath();
      context.moveTo(-14, 6);
      context.quadraticCurveTo(-4, -18, 12, -16);
      context.quadraticCurveTo(6, -2, 16, 6);
      context.closePath();
      context.fill();
      context.stroke();
      context.restore();
      break;
    }
    case 'twin': {
      const spin = reducedMotion ? 1 : 0.85 + Math.sin(timeMs * 0.01 + view.index) * 0.2;
      drawFourPointStar(context, x - r * 0.78, y - r * 0.68, 10 * spin, 3.2 * spin, '#ffe066');
      drawFourPointStar(context, x + r * 0.8, y + r * 0.66, 8.5 * spin, 2.8 * spin, '#fff6cc');
      break;
    }
    case 'puffer': {
      if (state.phase === 'over') {
        context.save();
        context.fillStyle = 'rgba(255, 76, 92, 0.26)';
        context.beginPath();
        context.arc(x, y, r * 0.96, 0, Math.PI * 2);
        context.fill();
        context.restore();
      }
      break;
    }
    default:
      break;
  }

  // Ink overlay sits on top (semi-translucent so faint golden ring peeks through!)
  if (view.inked) {
    const wobble = reducedMotion ? 1 : 1 + Math.sin(timeMs * 0.005 + view.index) * 0.025;
    context.save();
    context.translate(x, y);
    context.scale(wobble, wobble);
    const inkGrad = context.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.1, 0, 0, r * 1.12);
    inkGrad.addColorStop(0, 'rgba(138, 62, 178, 0.78)');
    inkGrad.addColorStop(0.62, 'rgba(92, 34, 134, 0.84)');
    inkGrad.addColorStop(1, 'rgba(64, 20, 96, 0.78)');
    context.fillStyle = inkGrad;
    context.beginPath();
    const lobes = 7;
    for (let i = 0; i <= 42; i += 1) {
      const a = (i / 42) * Math.PI * 2;
      const lr = r * (0.94 + Math.sin(a * lobes + view.index) * 0.12);
      const px = Math.cos(a) * lr;
      const py = Math.sin(a) * lr;
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
    context.fill();

    // Cute glossy highlight droplet on ink blob
    context.fillStyle = 'rgba(236, 198, 255, 0.45)';
    context.beginPath();
    context.ellipse(-r * 0.3, -r * 0.28, r * 0.22, r * 0.12, -0.5, 0, Math.PI * 2);
    context.fill();

    // Small wipe hint dot
    context.strokeStyle = 'rgba(255, 224, 255, 0.7)';
    context.lineWidth = 2.5;
    context.lineCap = 'round';
    context.beginPath();
    context.arc(0, 0, r * 0.38, -0.7, 1.3);
    context.stroke();
    context.restore();
  }
}

export function drawMonsterShieldAura(context, state) {
  if (!state || state.shield <= 0 || state.alpha <= 0.01) return;
  const fullness = clamp(state.shield / (state.maxShield || 40), 0.25, 1);
  const pulse = state.reducedMotion ? 1 : 1 + Math.sin((state.timeMs || 0) * 0.0045) * 0.018;
  const radius = state.displaySize * (0.47 + fullness * 0.065) * pulse;
  const { x, y } = state;

  context.save();
  context.globalAlpha *= clamp(state.alpha, 0, 1);

  const fill = context.createRadialGradient(x, y, radius * 0.36, x, y, radius);
  fill.addColorStop(0, 'rgba(210, 252, 255, 0.03)');
  fill.addColorStop(0.74, 'rgba(110, 238, 255, 0.14)');
  fill.addColorStop(1, 'rgba(110, 238, 255, 0.28)');
  context.fillStyle = fill;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = 'rgba(110, 238, 255, 0.72)';
  context.lineWidth = 5.5;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.stroke();

  context.strokeStyle = 'rgba(226, 253, 255, 0.88)';
  context.lineWidth = 2.4;
  context.beginPath();
  context.arc(x, y, Math.max(1, radius - 6), 0, Math.PI * 2);
  context.stroke();

  context.lineCap = 'round';
  context.strokeStyle = 'rgba(255, 255, 255, 0.86)';
  context.lineWidth = 5;
  context.beginPath();
  context.arc(x, y, Math.max(1, radius - 10), -Math.PI * 0.82, -Math.PI * 0.5);
  context.stroke();

  context.strokeStyle = 'rgba(176, 246, 255, 0.58)';
  context.lineWidth = 3;
  context.beginPath();
  context.arc(x, y, Math.max(1, radius - 9), Math.PI * 0.16, Math.PI * 0.34);
  context.stroke();

  context.restore();
}

export function drawDuelOverlay(context, state) {
  if (!state) return;
  const progress = clamp(state.progress ?? 0, 0, 1);
  const urgent = progress < 0.35;
  const ringRadius = state.bubbleDiameter * 0.56;
  const { bubbleX, bubbleY } = state;

  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';

  context.strokeStyle = 'rgba(38, 20, 68, 0.28)';
  context.lineWidth = 8.5;
  context.beginPath();
  context.arc(bubbleX, bubbleY, ringRadius, 0, Math.PI * 2);
  context.stroke();

  if (progress > 0.005) {
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + Math.PI * 2 * progress;

    context.strokeStyle = urgent ? 'rgba(255, 94, 138, 0.54)' : 'rgba(182, 108, 255, 0.5)';
    context.lineWidth = 11.5;
    context.beginPath();
    context.arc(bubbleX, bubbleY, ringRadius, startAngle, endAngle);
    context.stroke();

    context.strokeStyle = urgent ? '#ff5e8a' : '#ffd66b';
    context.lineWidth = 6.5;
    context.beginPath();
    context.arc(bubbleX, bubbleY, ringRadius, startAngle, endAngle);
    context.stroke();

    context.strokeStyle = 'rgba(255, 253, 240, 0.92)';
    context.lineWidth = 2.2;
    context.beginPath();
    context.arc(bubbleX, bubbleY, ringRadius, startAngle, endAngle);
    context.stroke();

    const tipX = bubbleX + Math.cos(endAngle) * ringRadius;
    const tipY = bubbleY + Math.sin(endAngle) * ringRadius;
    context.fillStyle = urgent ? 'rgba(255, 94, 138, 0.68)' : 'rgba(255, 214, 107, 0.68)';
    context.beginPath();
    context.arc(tipX, tipY, urgent ? 7.5 : 6.5, 0, Math.PI * 2);
    context.fill();

    context.fillStyle = '#fffef4';
    context.beginPath();
    context.arc(tipX, tipY, 3.2, 0, Math.PI * 2);
    context.fill();
  }

  context.restore();
}

export function drawSprite(context, view, tintCache) {
  if (!view || !view.active || !view.visible || !view.image) return;
  const image = tintCache.get(view.image, view.tint, view.textureKey);
  if (!image) return;
  context.save();
  context.globalAlpha *= clamp(view.alpha, 0, 1);
  context.translate(view.x, view.y);
  if (view.angle) context.rotate((view.angle * Math.PI) / 180);
  context.scale(view.scaleX, view.scaleY);
  context.drawImage(image, -view.width / 2, -view.height / 2, view.width, view.height);
  context.restore();
}

function getMeasureContext() {
  if (measureContext) return measureContext;
  const canvas = document.createElement('canvas');
  measureContext = canvas.getContext('2d');
  return measureContext;
}

function textCanvasFor(view) {
  const cacheKey = `${view.text}|${view.fontSize}|${view.fontFamily}|${view.fontStyle}|${view.color}|${view.stroke}|${view.strokeThickness}`;
  const cached = textCanvasCache.get(cacheKey);
  if (cached) return cached;
  const measure = getMeasureContext();
  if (!measure) return null;
  const font = `${view.fontStyle} ${view.fontSize}px ${view.fontFamily}`;
  measure.font = font;
  const textWidth = measure.measureText(view.text).width;
  const padding = Math.ceil(view.strokeThickness / 2) + 4;
  const width = Math.max(1, Math.ceil(textWidth + padding * 2));
  const height = Math.max(1, Math.ceil(view.fontSize * 1.25 + padding * 2));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  if (view.strokeThickness > 0) {
    context.lineWidth = view.strokeThickness;
    context.strokeStyle = view.stroke;
    context.strokeText(view.text, width / 2, height / 2);
  }
  context.fillStyle = view.color;
  context.fillText(view.text, width / 2, height / 2);
  if (textCanvasCache.size >= MAX_TEXT_CACHE) {
    const oldestKey = textCanvasCache.keys().next().value;
    if (oldestKey !== undefined) textCanvasCache.delete(oldestKey);
  }
  textCanvasCache.set(cacheKey, canvas);
  return canvas;
}

export function drawText(context, view) {
  if (!view || !view.active || !view.visible || !view.text) return;
  const canvas = textCanvasFor(view);
  if (!canvas) return;
  context.save();
  context.globalAlpha *= clamp(view.alpha, 0, 1);
  context.translate(view.x, view.y);
  context.scale(view.scaleX, view.scaleY);
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  context.restore();
}

export function drawCircle(context, view) {
  if (!view || !view.active || !view.visible) return;
  context.save();
  context.globalAlpha *= clamp(view.alpha, 0, 1);
  context.translate(view.x, view.y);
  context.scale(view.scaleX, view.scaleY);
  if (view.fillColor !== null && view.fillAlpha > 0) {
    context.beginPath();
    context.arc(0, 0, view.radius, 0, Math.PI * 2);
    context.fillStyle = rgba(view.fillColor, view.fillAlpha);
    context.fill();
  }
  if (view.strokeWidth > 0) {
    context.beginPath();
    context.arc(0, 0, view.radius, 0, Math.PI * 2);
    context.lineWidth = view.strokeWidth;
    context.strokeStyle = rgba(view.strokeColor, view.strokeAlpha);
    context.stroke();
  }
  context.restore();
}

export function drawTransient(context, effect, tintCache) {
  if (effect instanceof TextSprite) drawText(context, effect);
  else if (effect instanceof CircleView) drawCircle(context, effect);
  else if (effect instanceof ChainArcView) drawChainArc(context, effect);
  else if (effect instanceof VortexSpiralView) drawVortexSpiral(context, effect);
  else if (effect instanceof Sprite) drawSprite(context, effect, tintCache);
}

function drawDroplets(context, particles, dropletCanvas, microBubbleCanvas, tintCache) {
  for (const particle of particles) {
    if (particle.kind === 'micro-bubble') {
      if (!microBubbleCanvas) continue;
      context.save();
      context.globalAlpha = particle.alpha;
      context.translate(particle.x, particle.y);
      context.scale(particle.scale, particle.scale);
      context.drawImage(microBubbleCanvas, -12, -12, 24, 24);
      context.restore();
      continue;
    }
    const image = tintCache.get(dropletCanvas, particle.tint, 'bubble-droplet');
    if (!image) continue;
    context.save();
    context.globalAlpha = particle.alpha;
    context.translate(particle.x, particle.y);
    context.rotate((particle.rotate * Math.PI) / 180);
    context.scale(particle.scale, particle.scale);
    context.drawImage(image, -11, -14, 22, 28);
    context.restore();
  }
}

export function drawEffectLayer(context, transientEffects, particles, dropletCanvas, microBubbleCanvas, tintCache) {
  if (transientEffects.size === 0 && particles.length === 0) return;
  const transients = [];
  for (const effect of transientEffects) if (effect?.active) transients.push(effect);
  if (transients.length > 1) transients.sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0));
  let split = 0;
  while (split < transients.length && (transients[split].depth ?? 0) < 32) {
    drawTransient(context, transients[split], tintCache);
    split += 1;
  }
  if (particles.length > 0) drawDroplets(context, particles, dropletCanvas, microBubbleCanvas, tintCache);
  for (let i = split; i < transients.length; i += 1) drawTransient(context, transients[i], tintCache);
}
