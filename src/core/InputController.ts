export interface InputState {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jumpHeld: boolean;
  jumpPressed: boolean;
  gazeHeld: boolean;
  interactPressed: boolean;
  chimePressed: boolean;
  timeScrubHeld: boolean;
  pausePressed: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  pointerLocked: boolean;
}

/**
 * Streamlined 5-Verb InputController with zero button collisions:
 * - Move: WASD + Shift (sprint) + Space (jump / midair glide)
 * - Camera Orbit: PointerLock (click canvas) OR Left-Drag (when unlocked) + ArrowKeys fallback
 * - Star-Gaze Focus: Hold Right-Click (RMB) OR Toggle/Hold Q (never conflicts with drag!)
 * - Hands: E (pick up/drop stones, grab/release mirror/echo crank)
 * - Star-Chime / Resonate / Align-Ignite: F
 * - Celestial Time-Scrub: Hold T
 * - Pause: Escape / P
 */
export class InputController {
  private readonly keys = new Set<string>();
  private jumpEdge = false;
  private interactEdge = false;
  private chimeEdge = false;
  private pauseEdge = false;
  private rmbHeld = false;
  private qToggled = false;
  private leftDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private accumLookX = 0;
  private accumLookY = 0;
  private pointerLocked = false;

  // Touch state
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private touchStickPointerId: number | null = null;
  private touchOriginX = 0;
  private touchOriginY = 0;
  private touchLookPointerId: number | null = null;
  private touchLookX = 0;
  private touchLookY = 0;

  public enabled = true;
  public onFirstGesture?: () => void;
  private gestureFired = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly touchStick?: HTMLElement | null,
    private readonly touchKnob?: HTMLElement | null,
  ) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('mousemove', this.onMouseMove);

    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);

    if (this.touchStick) {
      this.touchStick.addEventListener('pointerdown', this.onStickDown);
      this.touchStick.addEventListener('pointermove', this.onStickMove);
      this.touchStick.addEventListener('pointerup', this.onStickUp);
      this.touchStick.addEventListener('pointercancel', this.onStickUp);
    }
  }

  public triggerTouchAction(action: 'jump' | 'interact' | 'chime' | 'gaze' | 'time', down: boolean): void {
    this.fireGesture();
    if (action === 'jump') {
      if (down && !this.keys.has('Space')) this.jumpEdge = true;
      if (down) this.keys.add('Space');
      else this.keys.delete('Space');
    } else if (action === 'interact' && down) {
      this.interactEdge = true;
    } else if (action === 'chime' && down) {
      this.chimeEdge = true;
    } else if (action === 'gaze') {
      this.qToggled = down;
    } else if (action === 'time') {
      if (down) this.keys.add('KeyT');
      else this.keys.delete('KeyT');
    }
  }

  public requestPointerLock(): void {
    try {
      if (document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
        const res = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch {
      // Headless / sandboxed browsers safely fall back to left-drag + arrow keys
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  public sample(deltaSeconds: number): InputState {
    // Arrow keys smooth camera orbit fallback (ideal for trackpads & deterministic tests!)
    const arrowSpeed = 2.15 * deltaSeconds;
    if (this.keys.has('ArrowLeft')) this.accumLookX -= arrowSpeed * 280;
    if (this.keys.has('ArrowRight')) this.accumLookX += arrowSpeed * 280;
    if (this.keys.has('ArrowUp')) this.accumLookY -= arrowSpeed * 220;
    if (this.keys.has('ArrowDown')) this.accumLookY += arrowSpeed * 220;

    let moveX = this.touchMoveX;
    let moveZ = this.touchMoveZ;
    if (this.keys.has('KeyA')) moveX -= 1;
    if (this.keys.has('KeyD')) moveX += 1;
    if (this.keys.has('KeyW')) moveZ -= 1;
    if (this.keys.has('KeyS')) moveZ += 1;
    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    const state: InputState = {
      moveX: this.enabled ? moveX : 0,
      moveZ: this.enabled ? moveZ : 0,
      sprint: this.enabled && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')),
      jumpHeld: this.enabled && this.keys.has('Space'),
      jumpPressed: this.enabled && this.jumpEdge,
      gazeHeld: this.enabled && (this.rmbHeld || this.keys.has('KeyQ') || this.qToggled),
      interactPressed: this.enabled && this.interactEdge,
      chimePressed: this.enabled && this.chimeEdge,
      timeScrubHeld: this.enabled && this.keys.has('KeyT'),
      pausePressed: this.pauseEdge,
      lookDeltaX: this.enabled ? this.accumLookX : 0,
      lookDeltaY: this.enabled ? this.accumLookY : 0,
      pointerLocked: this.pointerLocked,
    };

    // Consume single-frame edges and deltas
    this.jumpEdge = false;
    this.interactEdge = false;
    this.chimeEdge = false;
    this.pauseEdge = false;
    this.accumLookX = 0;
    this.accumLookY = 0;
    return state;
  }

  private fireGesture(): void {
    if (!this.gestureFired) {
      this.gestureFired = true;
      this.onFirstGesture?.();
    }
  }

  private readonly onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private readonly onKeyDown = (e: KeyboardEvent) => {
    this.fireGesture();
    if (e.code === 'Space' && !e.repeat) this.jumpEdge = true;
    if (e.code === 'KeyE' && !e.repeat) this.interactEdge = true;
    if (e.code === 'KeyF' && !e.repeat) this.chimeEdge = true;
    if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat) {
      // Only open pause on Escape if pointer isn't locked (ESC exits pointer lock first)
      if (e.code === 'KeyP' || !this.pointerLocked) {
        this.pauseEdge = true;
      }
    }
    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = () => {
    this.keys.clear();
    this.rmbHeld = false;
    this.leftDragging = false;
    this.qToggled = false;
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
  };

  private readonly onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
  };

  private readonly onMouseMove = (e: MouseEvent) => {
    if (!this.pointerLocked) return;
    this.accumLookX += e.movementX;
    this.accumLookY += e.movementY;
  };

  private readonly onCanvasPointerDown = (e: PointerEvent) => {
    this.fireGesture();
    if (e.pointerType === 'touch') {
      this.touchLookPointerId = e.pointerId;
      this.touchLookX = e.clientX;
      this.touchLookY = e.clientY;
      return;
    }
    if (e.button === 2) {
      this.rmbHeld = true;
    } else if (e.button === 0) {
      if (this.pointerLocked) {
        // In pointer-lock mode, quick left-click also chimes comfortably!
        this.chimeEdge = true;
      } else {
        this.leftDragging = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      }
    }
  };

  private readonly onWindowPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && e.pointerId === this.touchLookPointerId) {
      this.accumLookX += (e.clientX - this.touchLookX) * 1.4;
      this.accumLookY += (e.clientY - this.touchLookY) * 1.2;
      this.touchLookX = e.clientX;
      this.touchLookY = e.clientY;
      return;
    }
    if (this.leftDragging && !this.pointerLocked) {
      this.accumLookX += (e.clientX - this.lastPointerX) * 1.15;
      this.accumLookY += (e.clientY - this.lastPointerY) * 1.15;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private readonly onWindowPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && e.pointerId === this.touchLookPointerId) {
      this.touchLookPointerId = null;
      return;
    }
    if (e.button === 2) this.rmbHeld = false;
    if (e.button === 0) this.leftDragging = false;
  };

  private readonly onStickDown = (e: PointerEvent) => {
    this.fireGesture();
    e.stopPropagation();
    this.touchStickPointerId = e.pointerId;
    const rect = this.touchStick!.getBoundingClientRect();
    this.touchOriginX = rect.left + rect.width * 0.5;
    this.touchOriginY = rect.top + rect.height * 0.5;
    this.touchStick!.setPointerCapture(e.pointerId);
    this.updateStick(e.clientX, e.clientY);
  };

  private readonly onStickMove = (e: PointerEvent) => {
    if (e.pointerId !== this.touchStickPointerId) return;
    e.stopPropagation();
    this.updateStick(e.clientX, e.clientY);
  };

  private readonly onStickUp = (e: PointerEvent) => {
    if (e.pointerId !== this.touchStickPointerId) return;
    this.touchStickPointerId = null;
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    if (this.touchKnob) this.touchKnob.style.transform = 'translate(0px, 0px)';
  };

  private updateStick(cx: number, cy: number): void {
    const maxR = 42;
    let dx = cx - this.touchOriginX;
    let dy = cy - this.touchOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    this.touchMoveX = dx / maxR;
    this.touchMoveZ = dy / maxR;
    if (this.touchKnob) {
      this.touchKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
  }
}
