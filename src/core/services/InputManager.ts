import { PlayerManager } from '../../entities/player/PlayerManager';
import { resetControlSources } from '../../input/controlSources';
import {
  getPressedKeysForPlayer,
  keyDown,
  keyUp,
  noteKeyPressed,
  reconcilePlayerInput,
  resetKeyboardCharge,
} from '../../input/keybindings';
import {
  handleCanvasPointerDown,
  handleCanvasPointerLeave,
  handleCanvasPointerMove,
  handleCanvasPointerUp,
  handleCanvasWheel,
  preventContextMenu,
  preventMiddleClickDefault,
  resetDesktopMouse,
} from '../../input/mouse';
import { updateMovementLock } from '../../input/movementLock';
import {
  disposePlayfieldSelection,
  initializePlayfieldSelection,
} from '../../input/playfieldSelection';
import { focusKeeps, isShortcut } from '../../input/shortcut';
import { selectOwnedToolSlot } from '../../input/toolSwitching';
import {
  closeGameOverlay,
  getOpenGameOverlay,
  subscribeGameOverlay,
} from '../../runtime/overlayState';
import { logger } from '../../utils/Logger';
import { GameStateManager } from './GameStateManager';

export class InputManager {
  private static instance: InputManager;
  private gameStateManager: GameStateManager;
  private listenersInitialized = false;
  private listenerScope: AbortController | null = null;
  private unsubscribeOverlay: (() => void) | undefined;

  private constructor() {
    this.gameStateManager = GameStateManager.getInstance();
  }

  static getInstance(): InputManager {
    if (InputManager.instance == null) {
      InputManager.instance = new InputManager();
    }
    return InputManager.instance;
  }

  initializeListeners(canvas: HTMLCanvasElement): void {
    if (this.listenersInitialized) {
      return;
    }

    logger.debug('INPUT', 'Initializing InputManager listeners');
    this.listenerScope = new AbortController();
    const { signal } = this.listenerScope;
    try {
      this.installListeners(canvas, signal);
      this.listenersInitialized = true;
    } catch (error) {
      this.detachRuntime();
      throw error;
    }
  }

  private installListeners(canvas: HTMLCanvasElement, signal: AbortSignal): void {
    const getLocalPlayer = () => PlayerManager.getInstance().getLocalPlayer();

    // Keyboard listeners
    document.addEventListener(
      'keydown',
      (ev) => {
        noteKeyPressed(ev);
        if (isShortcut(ev) || focusKeeps(ev)) {
          return;
        }
        // Shared overlay state gates gameplay synchronously before Svelte mounts
        // the dialog and its map keyboard controller.
        if (getOpenGameOverlay() !== null) {
          return;
        }
        const localPlayer = getLocalPlayer();
        if (!localPlayer) {
          return;
        }

        if (this.gameStateManager.getIsGameRunning()) {
          if (
            !ev.repeat &&
            (ev.code === 'Digit1' || ev.code === 'Digit2' || ev.code === 'Digit3')
          ) {
            selectOwnedToolSlot(localPlayer, Number(ev.code.slice('Digit'.length)) - 1);
            return;
          }
          keyDown(ev, localPlayer);
        }
      },
      { signal }
    );

    document.addEventListener(
      'keyup',
      (ev) => {
        if (getOpenGameOverlay() !== null) {
          return;
        }
        const localPlayer = getLocalPlayer();
        if (!localPlayer) {
          return;
        }

        // Always handle keyup events regardless of game state to prevent stuck keys
        keyUp(ev, localPlayer);
      },
      { signal }
    );

    // A button clicked in flight does not take the focus: Space and Shift are still the ship's.
    document.addEventListener(
      'mousedown',
      (ev) => {
        if (
          ev.target instanceof Element &&
          ev.target.closest('button') !== null &&
          this.gameStateManager.getIsGameRunning() &&
          getOpenGameOverlay() === null
        ) {
          ev.preventDefault();
        }
      },
      { signal }
    );

    // Desktop pointer and scroll wheel listeners on canvas
    canvas.addEventListener(
      'pointerdown',
      (ev) => {
        const localPlayer = getLocalPlayer();
        if (localPlayer && this.gameStateManager.getIsGameRunning()) {
          handleCanvasPointerDown(ev, localPlayer);
        }
      },
      { signal }
    );
    canvas.addEventListener(
      'pointermove',
      (ev) => {
        const localPlayer = getLocalPlayer();
        if (localPlayer && this.gameStateManager.getIsGameRunning()) {
          handleCanvasPointerMove(ev, localPlayer);
        }
      },
      { signal }
    );
    const onPointerEnd = (ev: PointerEvent) => {
      const localPlayer = getLocalPlayer();
      if (localPlayer) {
        handleCanvasPointerUp(ev, localPlayer);
      }
    };
    canvas.addEventListener('pointerup', onPointerEnd, { signal });
    canvas.addEventListener('pointercancel', onPointerEnd, { signal });
    canvas.addEventListener('lostpointercapture', onPointerEnd, { signal });
    canvas.addEventListener('pointerleave', handleCanvasPointerLeave, { signal });
    canvas.addEventListener(
      'wheel',
      (ev) => {
        const localPlayer = getLocalPlayer();
        if (localPlayer && this.gameStateManager.getIsGameRunning()) {
          handleCanvasWheel(ev, localPlayer);
        }
      },
      { passive: false, signal }
    );
    // Keep browser context menus out of the playfield
    canvas.addEventListener('contextmenu', preventContextMenu, { signal });
    canvas.addEventListener('mousedown', preventMiddleClickDefault, { signal });
    canvas.addEventListener('auxclick', preventMiddleClickDefault, { signal });
    canvas.addEventListener(
      'touchstart',
      (ev) => {
        if (ev.cancelable) {
          ev.preventDefault();
        }
      },
      { passive: false, signal }
    );

    const releaseInput = () => this.releaseHeldInput();
    window.addEventListener('blur', releaseInput, { signal });
    window.addEventListener('pagehide', releaseInput, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          releaseInput();
        }
      },
      { signal }
    );
    initializePlayfieldSelection();
    this.unsubscribeOverlay = subscribeGameOverlay(() => this.releaseHeldInput());
  }

  releaseHeldInput(): void {
    updateMovementLock();
    const localPlayer = PlayerManager.getInstance().getLocalPlayer();
    resetDesktopMouse(localPlayer);
    resetControlSources();
    if (localPlayer) {
      getPressedKeysForPlayer(localPlayer).clear();
      resetKeyboardCharge(localPlayer);
      localPlayer.ship.canShoot = true;
      reconcilePlayerInput(localPlayer);
    }
  }

  detachRuntime(): void {
    const overlay = getOpenGameOverlay();
    if (overlay !== null) {
      closeGameOverlay(overlay);
    }
    this.releaseHeldInput();
    this.unsubscribeOverlay?.();
    this.unsubscribeOverlay = undefined;
    this.listenerScope?.abort();
    this.listenerScope = null;
    this.listenersInitialized = false;
    disposePlayfieldSelection();
  }
}
