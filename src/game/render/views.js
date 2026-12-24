function safeAlpha(alpha) {
  return Math.max(0, Math.min(1, alpha));
}

function rgba(color, alpha) {
  const red = (color >> 16) & 0xff;
  const green = (color >> 8) & 0xff;
  const blue = color & 0xff;
  return `rgba(${red},${green},${blue},${alpha})`;
}

function roundedRectPath(context, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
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
    this.tintFill = false;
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

  setX(x) {
    this.x = x;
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
    this.tintFill = false;
    return this;
  }

  setTintFill(tint) {
    this.tint = tint;
    this.tintFill = true;
    return this;
  }

  clearTint() {
    this.tint = 0xffffff;
    this.tintFill = false;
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
    this.angle = 0;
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
    this.angle = 0;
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

export class GraphicsLayer {
  constructor() {
    this.ops = [];
    this.visible = true;
    this.active = true;
    this.fill = null;
  }

  clear() {
    this.ops = [];
    return this;
  }

  setVisible(visible) {
    this.visible = visible;
    return this;
  }

  fillStyle(color, alpha = 1) {
    this.fill = { color, alpha };
    return this;
  }

  fillRoundedRect(x, y, width, height, radius) {
    if (!this.fill) return this;
    this.ops.push({ type: 'fillRoundedRect', x, y, width, height, radius, color: this.fill.color, alpha: this.fill.alpha });
    return this;
  }
}

export function drawSprite(context, view, tintCache) {
  if (!view || !view.active || !view.visible || !view.image) return;
  const image = tintCache.get(view.image, view.tint, view.tintFill, view.textureKey);
  if (!image) return;
  context.save();
  context.globalAlpha *= safeAlpha(view.alpha);
  context.translate(view.x, view.y);
  if (view.angle) context.rotate((view.angle * Math.PI) / 180);
  context.scale(view.scaleX, view.scaleY);
  context.drawImage(image, -view.width / 2, -view.height / 2, view.width, view.height);
  context.restore();
}

let measureContext = null;

function getMeasureContext() {
  if (measureContext) return measureContext;
  const canvas = document.createElement('canvas');
  measureContext = canvas.getContext('2d');
  return measureContext;
}

function textCanvasFor(view) {
  const cacheKey = `${view.text}|${view.fontSize}|${view.fontFamily}|${view.fontStyle}|${view.color}|${view.stroke}|${view.strokeThickness}`;
  if (view._textCanvas && view._textCanvasKey === cacheKey) return view._textCanvas;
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
  view._textCanvas = canvas;
  view._textCanvasKey = cacheKey;
  return canvas;
}

export function drawText(context, view) {
  if (!view || !view.active || !view.visible || !view.text) return;
  const canvas = textCanvasFor(view);
  if (!canvas) return;
  context.save();
  context.globalAlpha *= safeAlpha(view.alpha);
  context.translate(view.x, view.y);
  if (view.angle) context.rotate((view.angle * Math.PI) / 180);
  context.scale(view.scaleX, view.scaleY);
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  context.restore();
}

export function drawCircle(context, view) {
  if (!view || !view.active || !view.visible) return;
  context.save();
  context.globalAlpha *= safeAlpha(view.alpha);
  context.translate(view.x, view.y);
  if (view.angle) context.rotate((view.angle * Math.PI) / 180);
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

export function drawGraphicsLayer(context, layer) {
  if (!layer || !layer.active || !layer.visible || layer.ops.length === 0) return;
  context.save();
  for (const op of layer.ops) {
    if (op.type !== 'fillRoundedRect') continue;
    roundedRectPath(context, op.x, op.y, op.width, op.height, op.radius);
    context.fillStyle = rgba(op.color, op.alpha);
    context.fill();
  }
  context.restore();
}