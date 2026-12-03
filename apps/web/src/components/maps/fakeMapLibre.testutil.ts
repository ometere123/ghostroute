// Minimal stand-in for maplibre-gl in jsdom, which has no WebGL. It records what
// the components ask the map to do and can emit map events on demand.
import type { MapLibreModule } from './loadMapLibre';

type Handler = (arg?: unknown) => void;

export class FakeMap {
  static instances: FakeMap[] = [];
  readonly container: HTMLElement;
  readonly options: Record<string, unknown>;
  readonly handlers = new Map<string, Handler[]>();
  readonly sources = new Map<string, { data: unknown; setData(d: unknown): void }>();
  readonly layers: Array<Record<string, unknown>> = [];
  readonly fitBoundsCalls: unknown[] = [];
  readonly jumpToCalls: unknown[] = [];
  removed = false;

  constructor(options: Record<string, unknown>) {
    this.options = options;
    this.container = options['container'] as HTMLElement;
    FakeMap.instances.push(this);
    if (FakeMap.autoLoad) queueMicrotask(() => this.emit('load'));
  }
  static autoLoad = true;
  on(event: string, fn: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  emit(event: string, arg?: unknown) {
    for (const fn of this.handlers.get(event) ?? []) fn(arg);
  }
  getSource(id: string) {
    return this.sources.get(id);
  }
  addSource(id: string, spec: { data: unknown }) {
    const src = {
      data: spec.data,
      setData(d: unknown) {
        src.data = d;
      },
    };
    this.sources.set(id, src);
  }
  addLayer(layer: Record<string, unknown>) {
    this.layers.push(layer);
  }
  fitBounds(b: unknown) {
    this.fitBoundsCalls.push(b);
  }
  jumpTo(o: unknown) {
    this.jumpToCalls.push(o);
  }
  remove() {
    this.removed = true;
  }
}

export class FakeMarker {
  static instances: FakeMarker[] = [];
  readonly element: HTMLElement;
  readonly options: Record<string, unknown>;
  lngLat: [number, number] = [0, 0];
  readonly handlers = new Map<string, Handler[]>();
  removed = false;
  constructor(options: Record<string, unknown> = {}) {
    this.options = options;
    this.element = (options['element'] as HTMLElement | undefined) ?? document.createElement('div');
    this.element.dataset['fakeMarker'] = 'true';
    FakeMarker.instances.push(this);
  }
  setLngLat(ll: [number, number]) {
    this.lngLat = ll;
    return this;
  }
  getLngLat() {
    return { lng: this.lngLat[0], lat: this.lngLat[1] };
  }
  addTo(map: FakeMap) {
    map.container.appendChild(this.element);
    return this;
  }
  on(event: string, fn: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  emit(event: string) {
    for (const fn of this.handlers.get(event) ?? []) fn();
  }
  remove() {
    this.removed = true;
    this.element.remove();
  }
}

export function resetFakes(): void {
  FakeMap.instances = [];
  FakeMarker.instances = [];
  FakeMap.autoLoad = true;
}

export const fakeMapLibre = { Map: FakeMap, Marker: FakeMarker } as unknown as MapLibreModule;
