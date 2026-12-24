/**
 * How many pilots are flying right now, for the title's crew panel: the
 * server's public health answer, read while the title is up and again every
 * little while. No answer means no figure, never a guess.
 */

/** A crew forms over minutes: this keeps the figure honest without leaning on the server. */
const REFRESH_MS = 20_000;

function serverOrigin(): string {
  const configured = import.meta.env.VITE_WEBSOCKET_URL;
  if (!configured) {
    return window.location.origin;
  }
  const url = new URL(configured);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  return url.origin;
}

function playersIn(health: unknown): number | null {
  if (typeof health !== 'object' || health === null || !('world' in health)) {
    return null;
  }
  const { world } = health;
  if (typeof world !== 'object' || world === null || !('players' in world)) {
    return null;
  }
  const { players } = world;
  return Number.isSafeInteger(players) && (players as number) >= 0 ? (players as number) : null;
}

/** Report the count while `wanted` says the title shows it, until the returned stop is called. */
export function watchPilotsOnline(
  wanted: () => boolean,
  changed: (pilots: number | null) => void
): () => void {
  const scope = new AbortController();
  let last: number | null = null;
  const read = async () => {
    if (!wanted() || document.hidden) {
      return;
    }
    let pilots: number | null = null;
    try {
      const response = await fetch(`${serverOrigin()}/health`, { signal: scope.signal });
      pilots = playersIn(await response.json());
    } catch {
      // Unreachable or not our server: the panel shows no figure.
    }
    if (!scope.signal.aborted && pilots !== last) {
      last = pilots;
      changed(pilots);
    }
  };
  const timer = window.setInterval(() => void read(), REFRESH_MS);
  window.addEventListener('playViewOff', () => void read(), { signal: scope.signal });
  void read();
  return () => {
    scope.abort();
    window.clearInterval(timer);
  };
}
