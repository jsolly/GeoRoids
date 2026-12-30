/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { type ShipModuleId, STOCK_LOADOUT, withModule } from '../../shared/loadout';
import {
  flyTogether,
  latestFrame,
  PredictingClient,
  ScanScreen,
  testWorld,
  thrustX,
} from './server.helpers';

const START = { x: -9_000, y: 9_000 };
/** The largest rocks a pilot meets. */
const LARGEST = 120;
/** Rows of them out to each side, past anything a scan shows, each row set off from the last. */
const ROCKS = [-1200, -900, -600, 600, 900, 1200].flatMap((y, row) =>
  Array.from({ length: 16 }, (_, index) => ({
    id: `rock-${row}-${index}`,
    material: 'metal' as const,
    size: LARGEST,
    at: { x: START.x - 4_500 + index * 600 + row * 50, y: START.y + y },
  }))
);
const TO_TOP_SPEED_FRAMES = 60;
/** The scan's two-second pulse, less the frames its order and its first snapshot take to arrive. */
const SCAN_FRAMES = 100;
/** Frames between the page and the server, each way. */
const LATENCY = 2;

test.each<[name: string, scanner: ShipModuleId, width: number, height: number]>([
  ['a Deep Array on a 16:9 screen', 'scan-deep', 1920, 1080],
  ['the stock scanner on a 21:9 screen', 'scan-standard', 2560, 1080],
])(
  'A Scout at top speed who scans with %s is sent every rock on their screen',
  async (_name, scanner, width, height) => {
    const world = await testWorld({
      seed: 61,
      scene: {
        pilots: [{ name: 'Scout', kit: 'scout', at: START }],
        rocks: ROCKS,
        joinProtection: false,
      },
    });
    const scout = world.pilot('Scout');
    scout.send('setLoadout', { loadout: withModule(STOCK_LOADOUT, scanner) });
    await scout.settle();
    const client = new PredictingClient(scout, await scout.frame(), LATENCY);
    const screen = new ScanScreen(client.ship, width, height);
    await flyTogether(
      world,
      [client],
      TO_TOP_SPEED_FRAMES,
      () => thrustX(1),
      () => {
        screen.look();
      }
    );
    scout.send('useAbility');
    await scout.settle();
    await flyTogether(world, [client], 2 * LATENCY, () => thrustX(1));

    const missing = new Set<string>();
    let farthest = 0;
    await flyTogether(
      world,
      [client],
      SCAN_FRAMES,
      () => thrustX(1),
      () => {
        const sent = new Set(latestFrame(scout).state.asteroids.map((rock) => rock.id));
        const onScreen = screen.look();
        for (const rock of ROCKS.filter(({ at }) => onScreen(at))) {
          farthest = Math.max(farthest, Math.abs(rock.at.x - client.ship.position.x));
          if (!sent.has(rock.id)) {
            missing.add(rock.id);
          }
        }
      }
    );
    expect([...missing]).toEqual([]);
    // The screen did show rocks far past the edge of the radar.
    expect(farthest).toBeGreaterThan(2_500);
  }
);
