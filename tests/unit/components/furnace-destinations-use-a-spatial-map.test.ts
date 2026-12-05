import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CIVIC_LOTS, TOWN_HEARTH } from '../../../shared/furnaces';
import FurnaceTravelMap from '../../../src/components/game/FurnaceTravelMap.svelte';
import type { FurnaceSite } from '../../../src/ui/furnaceTravelMap';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

const mounted = new Set<ReturnType<typeof mount>>();
afterEach(async () => {
  for (const component of mounted) {
    await unmount(component);
  }
  mounted.clear();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
function mountMap(
  container: HTMLElement,
  source: FurnaceSite,
  destinations: readonly FurnaceSite[],
  ontravel: (id: string) => void
) {
  document.body.append(container);
  const component = mount(FurnaceTravelMap, {
    target: container,
    props: { view: { source, destinations }, ontravel },
  });
  mounted.add(component);
  flushSync();
  return async () => {
    if (mounted.delete(component)) {
      await unmount(component);
    }
  };
}

test('the destination map preserves bearings, shows pipes, and sends only chosen destinations', () => {
  const container = document.createElement('div');
  const travel = vi.fn();
  const east = CIVIC_LOTS.find((site) => site.id === 'street-1-0');
  if (!east) {
    throw new Error('Missing east street');
  }
  mountMap(container, TOWN_HEARTH, [east], travel);
  const current = container.querySelector<HTMLButtonElement>('[aria-current="location"]');
  const destination = container.querySelector<HTMLButtonElement>(`[data-furnace-id="${east.id}"]`);
  if (!current || !destination) {
    throw new Error('Missing furnace marker');
  }
  expect(current?.disabled).toBe(true);
  expect(current?.textContent).toContain('Here');
  expect(container.querySelector('.furnace-travel-viewport')?.scrollTop).toBe(0);
  const map = container.querySelector<HTMLElement>('.furnace-travel-map');
  expect(Number.parseFloat(map?.style.height ?? '')).toBeLessThanOrEqual(
    Math.min(window.innerHeight * 0.42, 340)
  );
  expect(current?.getAttribute('aria-label')).toContain('Town Square');
  expect(destination?.getAttribute('aria-label')).toBe(`Travel to ${east.name}`);
  expect(Number.parseFloat(destination?.style.left ?? '')).toBeGreaterThan(
    Number.parseFloat(current?.style.left ?? '')
  );
  expect(container.querySelector('polyline')?.getAttribute('points')).toBeTruthy();
  const dx = Number.parseFloat(destination.style.left) - Number.parseFloat(current.style.left);
  const dy = Number.parseFloat(destination.style.top) - Number.parseFloat(current.style.top);
  expect(dy / dx).toBeCloseTo(east.position.y / east.position.x);
  const points = [...container.querySelectorAll('polyline')].flatMap((line) =>
    (line.getAttribute('points') ?? '').split(' ')
  );
  // CSSOM serializes a length to six significant digits, as browsers do, so a route
  // vertex is compared with the marker after the same serialization.
  const cssLength = (value: string) => {
    const probe = document.createElement('div');
    probe.style.left = `${value}px`;
    return Number.parseFloat(probe.style.left);
  };
  expect(points.map((point) => point.split(',').map(cssLength).join(','))).toContain(
    `${Number.parseFloat(destination.style.left)},${Number.parseFloat(destination.style.top)}`
  );
  current?.click();
  expect(travel).not.toHaveBeenCalled();
  destination?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  flushSync();
  expect(container.querySelector('.furnace-travel-caption')?.textContent).toBe(
    `Travel to ${east.name}`
  );
  destination?.click();
  expect(travel).toHaveBeenCalledExactlyOnceWith(east.id);
});

test('all lit furnaces retain separate touch targets on a dense map', () => {
  const container = document.createElement('div');
  mountMap(container, TOWN_HEARTH, CIVIC_LOTS, vi.fn());
  const markers = [...container.querySelectorAll<HTMLButtonElement>('.furnace-travel-marker')];
  expect(markers).toHaveLength(CIVIC_LOTS.length + 1);
  for (let a = 0; a < markers.length; a++) {
    const left = markers[a];
    if (!left) {
      continue;
    }
    for (let b = a + 1; b < markers.length; b++) {
      const right = markers[b];
      if (!right) {
        continue;
      }
      expect(
        Math.max(
          Math.abs(Number.parseFloat(left.style.left) - Number.parseFloat(right.style.left)),
          Math.abs(Number.parseFloat(left.style.top) - Number.parseFloat(right.style.top))
        )
      ).toBeGreaterThanOrEqual(75.99);
    }
  }
});

test('an isolated source remains visible with an explanation instead of an empty map', () => {
  const container = document.createElement('div');
  mountMap(container, TOWN_HEARTH, [], vi.fn());
  expect(container.querySelector('[aria-current="location"]')).not.toBeNull();
  expect(container.textContent).toContain('No other furnaces are lit yet');
  expect(container.querySelector('[data-furnace-id]')).toBeNull();
});

test('crew markers preserve world bearings and names without becoming boarding targets', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const ontravel = vi.fn();
  const east = CIVIC_LOTS.find((site) => site.id === 'street-1-0');
  if (!east) {
    throw new Error('Missing east street');
  }
  mounted.add(
    mount(FurnaceTravelMap, {
      target: container,
      props: {
        view: {
          source: TOWN_HEARTH,
          destinations: [east],
          rotation: 0,
          pilots: [
            { id: 'crew', name: 'Maya', position: east.position, local: false },
            { id: 'self', name: 'John', position: TOWN_HEARTH.position, local: true },
          ],
        },
        ontravel,
      },
    })
  );
  flushSync();
  const crew = container.querySelector<HTMLElement>('[data-pilot-id="crew"]');
  const furnace = container.querySelector<HTMLElement>(`[data-furnace-id="${east.id}"]`);
  expect(crew?.textContent).toContain('Maya');
  expect(crew?.style.left).toBe(furnace?.style.left);
  expect(crew?.style.top).toBe(furnace?.style.top);
  expect(container.querySelector('[data-pilot-id="self"]')?.textContent).toContain('John (you)');
  crew?.click();
  expect(ontravel).not.toHaveBeenCalled();
});

test('a Town Square-only chart keeps nearby pilots in scale and distant crew on reachable edges', () => {
  const container = document.createElement('div');
  document.body.append(container);
  mounted.add(
    mount(FurnaceTravelMap, {
      target: container,
      props: {
        view: {
          source: TOWN_HEARTH,
          destinations: [],
          rotation: 0,
          pilots: [
            { id: 'self', name: 'Local', position: { x: -40, y: 0 }, local: true },
            ...[
              { x: -1000, y: -1000 },
              { x: 1000, y: -1000 },
              { x: -1000, y: 1000 },
              { x: 1000, y: 1000 },
            ].map((position, id) => ({
              id: `crew-${id}`,
              name: `Crew ${id}`,
              position,
              local: false,
            })),
          ],
        },
        ontravel: vi.fn(),
      },
    })
  );
  flushSync();
  const map = container.querySelector<HTMLElement>('.furnace-travel-map');
  const size = Number.parseFloat(map?.style.width ?? '');
  expect(size).toBe(320);
  const local = container.querySelector<HTMLElement>('[data-pilot-id="self"]');
  expect(Number.parseFloat(local?.style.left ?? '')).toBeCloseTo(151.36);
  expect(local?.dataset['offChart']).toBe('false');
  const crew = container.querySelectorAll<HTMLElement>('[data-pilot-id^="crew-"]');
  expect(crew).toHaveLength(4);
  const directions = ['northwest', 'northeast', 'southwest', 'southeast'];
  for (const [index, pilot] of [...crew].entries()) {
    const bearing = pilot.querySelector('.sr-only');
    expect(bearing?.textContent?.trim()).toBe(`to the ${directions[index]}`);
    expect(bearing?.closest('[aria-hidden="true"]')).toBeNull();
    expect(pilot.title).toContain(`off chart to the ${directions[index]}`);
    expect(pilot.dataset['offChart']).toBe('true');
    expect(pilot.textContent).toContain('(off chart)');
    expect(Number.parseFloat(pilot.style.left)).toBeGreaterThanOrEqual(16);
    expect(Number.parseFloat(pilot.style.left)).toBeLessThanOrEqual(size - 16);
    expect(Number.parseFloat(pilot.style.top)).toBeGreaterThanOrEqual(16);
    expect(Number.parseFloat(pilot.style.top)).toBeLessThanOrEqual(size - 16);
  }
});
