// Map library (Leaflet) and tile provider/style (server config) are kept apart from our UI.
/* global L */
import { el } from './ui.js';
import { withoutPlaceLabels } from './shared/mapstyle.js';

export function createMap(container, config, { center = [37.3337, -121.8895], zoom = 16, onTileError, hidePlaceLabels = false } = {}) {
  const map = L.map(container, { zoomControl: false }).setView(center, zoom);
  L.control.zoom({ position: 'topright' }).addTo(map);
  const tiles = L.tileLayer(config.tileUrl, { attribution: config.attribution, maxZoom: config.maxZoom });
  if (onTileError) tiles.once('tileerror', onTileError);
  if (hidePlaceLabels && config.playerStyleUrl) addUnlabelledMap(map, config.playerStyleUrl, tiles, onTileError);
  else tiles.addTo(map);
  if (config.style === 'playful') container.classList.add('map-playful');
  new ResizeObserver(() => map.invalidateSize()).observe(container);
  return map;
}

const CREDIT = '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://openmaptiles.org">OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

// Raster tiles have their labels drawn in, so players get a vector map we can filter.
// If it cannot load (no WebGL, provider down), the raster map is better than none.
async function addUnlabelledMap(map, styleUrl, fallback, onError) {
  let removed = false;
  map.on('unload', () => { removed = true; });
  try {
    const response = await fetch(styleUrl);
    if (!response.ok) throw new Error(`Map style: ${response.status}`);
    const style = withoutPlaceLabels(await response.json());
    if (removed) return;
    // Our own credit text: Leaflet renders it as HTML, so the provider's is not used.
    L.maplibreGL({ style, attributionControl: { customAttribution: CREDIT } }).addTo(map);
  } catch (error) {
    console.warn(error);
    if (removed) return;
    fallback.addTo(map);
    onError?.();
  }
}

export function pin(latlng, kind, text, label, options = {}) {
  const icon = L.divIcon({
    className: `pin pin-${kind}`,
    html: el('span', {}, el('b', {}, text)),
    iconSize: [44, 52],
    iconAnchor: [22, 50],
  });
  const marker = L.marker(latlng, { icon, title: label, alt: label, keyboard: true, ...options });
  marker.bindTooltip(el('span', {}, label), { direction: 'top', offset: [0, -46] });
  return marker;
}

export function playerDot(fix) {
  const at = [fix.lat, fix.lng];
  return L.layerGroup([
    L.circle(at, { radius: fix.accuracy, className: 'accuracy-ring', interactive: false }),
    L.marker(at, { icon: L.divIcon({ className: 'player-dot', iconSize: [22, 22] }), alt: 'Your position', title: 'Your position' }),
  ]);
}
