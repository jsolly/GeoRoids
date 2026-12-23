// THE game-specific surface of the harness. When the client's internals or menus change,
// update this file (and only this file) so every scenario keeps working.
//
// Reads go through the existing production debug hook `window.gameController`
// (src/core/gameController.ts attaches it on mount). No game code was added for the harness.

/** Title -> ship picker -> Enter Universe flow, by element id (same ids the hosted smoke uses). */
export const UI = {
  title: '#game-title',
  pilotName: '#playerNameInput',
  shipOption: (kit) => `#ship-${kit}`,
  soundToggle: '#preference-sound',
  musicToggle: '#preference-music',
  enter: '#start-game',
  canvas: '#gameCanvas',
  flyIn: '#spawn-fly-in',
  /** The title's hero stage: from 2026-12-16 the launch itself lands the ship in play over it. */
  launch: '#title-stage',
  touchAbility: '#touch-ability',
  touchContourLock: '#touch-contour-lock',
  brake: '.touch-brake',
  /** The HUD's crash warning in words (absent before 2026-12-23): `... from the south-west`. */
  incoming: '#incoming-readout',
  /** A downed pilot's own panel, and the key beside a downed crewmate (absent before 2026-12-23). */
  downed: '.rescue-panel',
  revive: '[data-revive]',
  overlayClose: '[role="dialog"] [aria-label^="Close "]',
};

/** World anchors that do not move (shared/furnaces.ts). */
export const WORLD = {
  townSquare: { x: 0, y: 0, radius: 85 },
};

/**
 * Evaluated in the page. Returns the local pilot, every visible pilot and nearby rocks in
 * world units, plus where the canvas centre sits on screen (CSS px). `null` before joining.
 */
export function readGameState(rockRadius = 900) {
  const controller = window.gameController;
  const local = controller?.getCurrPlayer?.();
  if (!(controller && local?.ship)) {
    return null;
  }
  const ship = local.ship;
  const canvas = document.querySelector('#gameCanvas');
  const rect = canvas?.getBoundingClientRect();
  const network = controller.getNetworkManager?.();
  const players = (network?.getAllPlayers?.() ?? []).map((player) => ({
    id: player.id,
    name: player.name,
    local: player.type === 'local',
    x: player.ship.position.x,
    y: player.ship.position.y,
    vx: player.ship.velocity?.x ?? 0,
    vy: player.ship.velocity?.y ?? 0,
    r: player.ship.r,
    kit: player.ship.kitId,
    health: player.ship.health,
    towId: player.ship.harpoonTargetId ?? null,
  }));
  const rocks = [];
  for (const rock of controller.getCurrRoidBelt?.().getRoids?.() ?? []) {
    const dx = rock.position.x - ship.position.x;
    const dy = rock.position.y - ship.position.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= rockRadius) {
      rocks.push({
        id: rock.id,
        x: rock.position.x,
        y: rock.position.y,
        vx: rock.velocity?.x ?? 0,
        vy: rock.velocity?.y ?? 0,
        r: rock.r,
        material: rock.material ?? null,
        health: rock.health,
        maxHealth: rock.maxHealth,
        distance,
      });
    }
  }
  rocks.sort((a, b) => a.distance - b.distance);
  return {
    now: performance.timeOrigin + performance.now(),
    running: controller.getIsGameRunning?.() ?? false,
    id: local.id,
    name: local.name,
    score: local.score,
    ship: {
      x: ship.position.x,
      y: ship.position.y,
      vx: ship.velocity.x,
      vy: ship.velocity.y,
      angle: ship.angle,
      r: ship.r,
      kit: ship.kitId,
      health: ship.health,
      maxHealth: ship.maxHealth,
      cargo: ship.cargo ?? 0,
      exploding: ship.exploding === true,
      blinking: (ship.blinkCount ?? 0) > 0 || (ship.spawnProtectionTimer ?? 0) > 0,
      towId: ship.harpoonTargetId ?? null,
      // Ship tool state: frames until the tool is ready again, and the tow line in flight
      // ('outbound' while it can still latch, 'reeling' after a miss).
      toolCooldown: ship.abilityCooldownFrames ?? 0,
      toolFlight: ship.utilityFlight?.phase ?? null,
      // A held beam charge swallows ordinary shots; bolts in flight cap the next shot.
      charging: ship.weaponChargeStartedAt != null,
      bolts: ship.lasers?.length ?? 0,
      utility: ship.haulerUtility ?? ship.scoutUtility ?? null,
      transit: ship.furnaceTransit != null,
      // Carrying cargo into a furnace intake parks the hull until the pilot steers away.
      cargoHover: ship.cargoHover === true,
      // Contour Lock: the ridden level while locked, else null.
      contourLock: ship.contourLock ? { height: ship.contourLock.height } : null,
      // An open overlay (tool picker, map, town store) holds the hull still.
      held: ship.movementLocked === true,
      // The client's motion epoch; each server impulse starts a new one and snaps the ship
      // back to the server's pose, so a fast-climbing epoch means the ship cannot move.
      motionEpoch: network?.motionReconciliation?.motion?.epoch ?? null,
    },
    // Where world-space directions are measured from on screen. The game measures a steering
    // pointer from the ship's screen position, which the presentation camera
    // (src/rendering/camera.ts) moves off the canvas centre by its velocity lead less its
    // follow lag: by its tuning about 10 CSS px on phone and 70 on desktop at cruise, and
    // at most 15% of the viewport. The page exposes no camera, and the harness steers
    // closed-loop on the ship's real heading, so it measures from the canvas centre.
    screen: rect
      ? {
          cx: rect.left + rect.width / 2,
          cy: rect.top + rect.height / 2,
          w: rect.width,
          h: rect.height,
        }
      : { cx: innerWidth / 2, cy: innerHeight / 2, w: innerWidth, h: innerHeight },
    players,
    rocks,
  };
}

/** Evaluated in the page: lets the frame recorder sample the local ship every rAF. */
export function installShipSampler() {
  window.__harnessPerf.sampleShip = () => {
    const ship = window.gameController?.getCurrPlayer?.()?.ship;
    return ship
      ? { x: ship.position.x, y: ship.position.y, vx: ship.velocity.x, vy: ship.velocity.y }
      : null;
  };
}

/** World->screen about the canvas centre at flight scale, ignoring camera offset and zoom. */
export function worldToScreen(state, world) {
  return {
    x: state.screen.cx + (world.x - state.ship.x),
    y: state.screen.cy + (world.y - state.ship.y),
  };
}
