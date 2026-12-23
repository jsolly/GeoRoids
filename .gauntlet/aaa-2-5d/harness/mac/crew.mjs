// The rest of the crew, made as light as a runner's three cores need. Only the filmed page is
// seen, so the wingmen's pages paint nothing and think slowly while they join and take their
// places. For the film itself each one `coasts`: the page stops its game and only keeps its
// conversation with the server going, so its ship stays put and goes on shooting its rock.
import { PROFILES } from '../browser.mjs';

/** The smallest page that still gets the desktop layout. */
const SMALL = {
  ...PROFILES.wingman,
  context: { viewport: { width: 640, height: 440 }, deviceScaleFactor: 0.5 },
};

/** Runs in a wingman's page before the game. */
function paintNothing() {
  const skip = (proto, names) => {
    for (const name of names) {
      proto[name] = () => undefined;
    }
  };
  skip(WebGL2RenderingContext.prototype, [
    ...['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'],
    ...['drawRangeElements', 'clear', 'blitFramebuffer'],
    ...['clearBufferfv', 'clearBufferfi', 'clearBufferiv', 'clearBufferuiv'],
  ]);
  skip(CanvasRenderingContext2D.prototype, [
    ...['fill', 'stroke', 'fillRect', 'strokeRect', 'clearRect'],
    ...['fillText', 'strokeText', 'drawImage', 'putImageData'],
  ]);
}

/** Runs in a wingman's page before the game: frames come from a timer, not the display. */
function thinkSlowly(hz) {
  window.requestAnimationFrame = (callback) =>
    setTimeout(() => callback(performance.now()), 1000 / hz);
  window.cancelAnimationFrame = (handle) => clearTimeout(handle);
}

/**
 * Runs in a wingman's page before the game: remembers the last pose and shot it sent, so that
 * `window.__coast()` can stop the page's every timer and repeat them itself.
 */
function installCoast({ poseMs, shotMs }) {
  const last = { socket: null, update: null, shoot: null, shots: 0 };
  let coasting = false;
  let heard = 0;
  window.WebSocket = class extends window.WebSocket {
    constructor(...args) {
      super(...args);
      // Registered before the game's own listener, so while coasting it hears nothing.
      this.addEventListener('message', (event) => {
        if (!coasting || typeof event.data !== 'string') {
          return;
        }
        event.stopImmediatePropagation();
        const head = event.data.slice(0, 200);
        const sequence = head.startsWith('{"type":"snapshot"') && /"sequence":(\d+)/u.exec(head);
        heard = sequence ? Number(sequence[1]) : heard;
      });
    }

    send(text) {
      if (typeof text === 'string' && /^\{"type":"(?:update|shoot)"/u.test(text)) {
        const message = JSON.parse(text);
        last.socket = this;
        last[message.type] = message;
        last.shots += message.type === 'shoot' ? 1 : 0;
      }
      super.send(text);
    }
  };
  window.__crewShots = () => last.shots;
  window.__coast = () => {
    coasting = true;
    document.documentElement.style.display = 'none';
    for (let id = setTimeout(() => undefined, 0); id > 0; id--) {
      clearTimeout(id);
    }
    const { socket, update, shoot } = last;
    const from = performance.now();
    const { motionSequence, motionTick } = update.data;
    let poses = 0;
    setInterval(() => {
      poses++;
      const data = { ...update.data, motionSequence: motionSequence + poses };
      if (motionTick !== undefined) {
        data.motionTick = motionTick + Math.round(((performance.now() - from) * 60) / 1000);
      }
      socket.send(JSON.stringify({ ...update, data }));
    }, poseMs);
    // The server holds new snapshots back until the last ones are acknowledged: a page that
    // reads none of them asks for two a second, not every one.
    setInterval(() => {
      if (heard > 0) {
        socket.send(JSON.stringify({ type: 'snapshotAck', data: { sequence: heard } }));
        heard = 0;
      }
    }, 500);
    if (shoot) {
      setInterval(() => {
        const data = { ...shoot.data, requestId: crypto.randomUUID() };
        socket.send(JSON.stringify({ ...shoot, data }));
      }, shotMs);
    }
  };
}

const LIGHT_SCRIPT = [
  `(${paintNothing})();`,
  `(${thinkSlowly})(30);`,
  `(${installCoast})(${JSON.stringify({ poseMs: 100, shotMs: 700 })});`,
].join('');

export const CREWS = {
  light: { ...SMALL, initScript: LIGHT_SCRIPT },
  small: SMALL,
  usual: PROFILES.wingman,
};

/** Once every wingman that has a rock to shoot has it in its sights, let the crew coast. */
export async function coast(session, { fire }) {
  for (const wingman of fire ? session.wingmen : []) {
    await wingman.page.waitForFunction(() => window.__crewShots() >= 2, null, {
      polling: 100,
      timeout: 20_000,
    });
  }
  session.stopWingmen = true;
  await Promise.all(session.wingmanLoops);
  await Promise.all(session.wingmen.map(({ page }) => page.evaluate(() => window.__coast())));
}
