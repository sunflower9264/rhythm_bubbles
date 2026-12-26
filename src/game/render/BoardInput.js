import { distanceBetween } from './effects.js';
import { HEIGHT, WIDTH } from './renderCatalog.js';

function isSwipeableTarget(bubble) {
  return Boolean(bubble && !bubble.cleared && bubble.isTarget && !bubble.inked && bubble.kind !== 'decoy');
}

export class BoardInput {
  constructor({ canvas, boardView, getSnapshot, onSelect, onWipe }) {
    this.canvas = canvas;
    this.boardView = boardView;
    this.getSnapshot = getSnapshot;
    this.onSelect = onSelect;
    this.onWipe = onWipe;
    this.activePointers = new Map();

    this.handlePointerDown = (event) => this.onPointerDown(event);
    this.handlePointerMove = (event) => this.onPointerMove(event);
    this.handlePointerUp = (event) => this.onPointerUp(event);
    this.handlePointerCancel = (event) => this.onPointerCancel(event);
    this.handleWindowBlur = () => this.releaseAll();
  }

  bind() {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown, { passive: true });
    this.canvas.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    window.addEventListener('pointerup', this.handlePointerUp, { passive: true });
    window.addEventListener('pointercancel', this.handlePointerCancel, { passive: true });
    window.addEventListener('blur', this.handleWindowBlur);
  }

  unbind() {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.releaseAll();
  }

  clear() {
    this.activePointers.clear();
  }

  releaseAll() {
    for (const pointerState of this.activePointers.values()) {
      if (pointerState.pressedIndex >= 0) this.boardView.releaseAt(pointerState.pressedIndex);
    }
    this.activePointers.clear();
  }

  pointerToLogical(event) {
    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * WIDTH,
      y: ((event.clientY - bounds.top) / bounds.height) * HEIGHT,
    };
  }

  tryWipe(pointerState, index, snapshot) {
    if (index < 0) return false;
    const bubble = snapshot.bubbles[index];
    if (!bubble || bubble.cleared || !bubble.inked) return false;
    if (pointerState.lastWipedIndex === index) return true;
    pointerState.lastWipedIndex = index;
    pointerState.swept = true;
    pointerState.lastSweptIndex = index;
    if (pointerState.pressedIndex >= 0) {
      this.boardView.releaseAt(pointerState.pressedIndex);
      pointerState.pressedIndex = -1;
    }
    this.onWipe?.(index);
    return true;
  }

  onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const snapshot = this.getSnapshot();
    if (!snapshot || snapshot.phase !== 'playing') return;
    const point = this.pointerToLogical(event);
    if (!point) return;

    const existing = this.activePointers.get(event.pointerId);
    if (existing && existing.pressedIndex >= 0) this.boardView.releaseAt(existing.pressedIndex);

    const hitIndex = this.boardView.hitTest(point.x, point.y, snapshot, 0.54);
    const pointerState = {
      startIndex: hitIndex,
      pressedIndex: hitIndex,
      swept: false,
      lastSweptIndex: -1,
      lastWipedIndex: -1,
    };
    this.activePointers.set(event.pointerId, pointerState);
    if (hitIndex >= 0) {
      if (this.tryWipe(pointerState, hitIndex, snapshot)) return;
      this.boardView.pressAt(hitIndex);
    }
  }

  onPointerMove(event) {
    const pointerState = this.activePointers.get(event.pointerId);
    if (!pointerState) return;
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      this.onPointerCancel(event);
      return;
    }
    const snapshot = this.getSnapshot();
    if (!snapshot || snapshot.phase !== 'playing') {
      this.onPointerCancel(event);
      return;
    }
    const point = this.pointerToLogical(event);
    if (!point) return;

    // Swiping over any inked bubble wipes it cleanly without breaking combo!
    const hoverIndex = this.boardView.hitTest(point.x, point.y, snapshot, 0.56);
    if (hoverIndex >= 0 && snapshot.bubbles[hoverIndex]?.inked && !snapshot.bubbles[hoverIndex].cleared) {
      this.tryWipe(pointerState, hoverIndex, snapshot);
      return;
    }

    if (!pointerState.swept) {
      if (pointerState.startIndex >= 0) {
        const startBubble = snapshot.bubbles[pointerState.startIndex];
        const startView = this.boardView.getView(pointerState.startIndex);
        if (!startView || !startBubble || startBubble.cleared) {
          pointerState.pressedIndex = -1;
          return;
        }
        const distance = distanceBetween(point.x, point.y, startView.restX, startView.restY);
        if (isSwipeableTarget(startBubble) && distance > startView.diameter * 0.52) {
          pointerState.swept = true;
          pointerState.pressedIndex = -1;
          pointerState.lastSweptIndex = pointerState.startIndex;
          this.onSelect(pointerState.startIndex, 0.2, { isSwipe: true });
        } else if (!isSwipeableTarget(startBubble) && pointerState.pressedIndex >= 0 && distance > startView.diameter * 0.58) {
          this.boardView.releaseAt(pointerState.pressedIndex);
          pointerState.pressedIndex = -1;
          return;
        }
      } else if (snapshot.boardKind === 'frenzy') {
        const hitIndex = this.boardView.hitTest(point.x, point.y, snapshot, 0.52);
        if (hitIndex >= 0 && isSwipeableTarget(snapshot.bubbles[hitIndex])) {
          pointerState.swept = true;
          pointerState.lastSweptIndex = hitIndex;
          this.onSelect(hitIndex, 0.18, { isSwipe: true });
        }
        return;
      } else {
        return;
      }
    }

    if (!pointerState.swept) return;
    const current = this.getSnapshot();
    if (!current || current.phase !== 'playing') {
      this.activePointers.delete(event.pointerId);
      return;
    }
    const hitIndex = this.boardView.hitTest(point.x, point.y, current, 0.52);
    if (hitIndex < 0) {
      pointerState.lastSweptIndex = -1;
      return;
    }
    if (hitIndex === pointerState.lastSweptIndex) return;
    if (current.bubbles[hitIndex]?.inked && !current.bubbles[hitIndex].cleared) {
      this.tryWipe(pointerState, hitIndex, current);
      return;
    }
    if (isSwipeableTarget(current.bubbles[hitIndex])) {
      pointerState.lastSweptIndex = hitIndex;
      this.onSelect(hitIndex, 0.18, { isSwipe: true });
    }
  }

  onPointerUp(event) {
    const pointerState = this.activePointers.get(event.pointerId);
    this.activePointers.delete(event.pointerId);
    if (!pointerState) return;
    const snapshot = this.getSnapshot();
    const point = snapshot?.phase === 'playing' && !pointerState.swept ? this.pointerToLogical(event) : null;
    if (!point) {
      if (pointerState.pressedIndex >= 0) this.boardView.releaseAt(pointerState.pressedIndex);
      return;
    }
    const selectedIndex = this.boardView.hitTest(point.x, point.y, snapshot, 0.54);
    if (pointerState.pressedIndex >= 0 && pointerState.pressedIndex !== selectedIndex) {
      this.boardView.releaseAt(pointerState.pressedIndex);
    }
    if (selectedIndex < 0) return;
    if (pointerState.startIndex >= 0 && selectedIndex !== pointerState.startIndex && !snapshot.bubbles[selectedIndex]?.isTarget) return;
    this.onSelect(selectedIndex, 0.2, { isSwipe: false });
    if (pointerState.pressedIndex === selectedIndex && this.boardView.getView(selectedIndex)?.isPressed) {
      this.boardView.releaseAt(selectedIndex);
    }
  }

  onPointerCancel(event) {
    const pointerState = this.activePointers.get(event.pointerId);
    this.activePointers.delete(event.pointerId);
    if (pointerState?.pressedIndex >= 0) this.boardView.releaseAt(pointerState.pressedIndex);
  }
}
