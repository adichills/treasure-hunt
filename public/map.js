// Map library (Leaflet) and tile provider/style (server config) are kept apart from our UI.
/* global L */
import { el } from './ui.js';

export function createMap(container, config, { center = [37.3337, -121.8895], zoom = 16, onTileError } = {}) {
  const map = L.map(container, { zoomControl: false }).setView(center, zoom);
  L.control.zoom({ position: 'topright' }).addTo(map);
  const tiles = L.tileLayer(config.tileUrl, { attribution: config.attribution, maxZoom: config.maxZoom });
  if (onTileError) tiles.once('tileerror', onTileError);
  tiles.addTo(map);
  if (config.style === 'playful') container.classList.add('map-playful');
  new ResizeObserver(() => map.invalidateSize()).observe(container);
  return map;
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
