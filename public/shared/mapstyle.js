// The player map keeps street names and drops every other label, because shop,
// park and building names on the map would give answers away.
export function withoutPlaceLabels(style) {
  if (!Array.isArray(style?.layers)) throw new Error('Not a map style.');
  return { ...style, layers: style.layers.filter((l) => l.type !== 'symbol' || l['source-layer'] === 'transportation_name') };
}
