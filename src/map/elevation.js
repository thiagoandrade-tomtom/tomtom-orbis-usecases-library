/* Elevation along a line, read from TomTom's own elevation tiles.

   The terrain style part (TerrainModule) draws its relief from a
   raster-dem source: 512 px PNG tiles with a 1 px border (514 in all),
   Mapbox-encoded (-10000 + (R·65536 + G·256 + B) · 0.1 m), max zoom 13.
   Asking MapLibre (`queryTerrainElevation`) only answers for tiles the
   camera has loaded, so a profile would depend on where the map looks.
   Here we fetch the tiles under the line ourselves and interpolate
   bilinearly — the same numbers the 3D surface is built from, at the
   source's full resolution, wherever the camera is.

   No public TomTom elevation endpoint exists; this reads the tiles the
   Maps Display API already serves for the hillshade. */

const DEM_ZOOM = 13;
const TILE = 512;

/** The tile URL template of the style's elevation source, or null. Call
    after TerrainModule.get() — it adds the source when the style lacks it. */
export function demTemplate(ml) {
  const sources = ml.getStyle()?.sources || {};
  for (const id of ['hillshade', 'hillshade-terrain', ...Object.keys(sources)]) {
    const s = sources[id];
    if (s?.type === 'raster-dem' && Array.isArray(s.tiles) && s.tiles[0]) {
      return { url: s.tiles[0], encoding: s.encoding || 'mapbox', maxzoom: s.maxzoom ?? DEM_ZOOM };
    }
  }
  return null;
}

const decode = {
  mapbox:    (r, g, b) => -10000 + (r * 65536 + g * 256 + b) * 0.1,
  terrarium: (r, g, b) => r * 256 + g + b / 256 - 32768,
};

/** Elevation in metres for every [lng, lat] in `coords`. */
export async function sampleElevations(ml, coords, { signal } = {}) {
  const dem = demTemplate(ml);
  if (!dem) throw new Error('No elevation source in the map style');
  const z = Math.min(DEM_ZOOM, dem.maxzoom);
  const n = 2 ** z;
  const dec = decode[dem.encoding] || decode.mapbox;

  // Fractional tile coordinates of every point.
  const pts = coords.map(([lng, lat]) => {
    const s = Math.sin(lat * Math.PI / 180);
    return [(lng + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
  });

  const need = new Set(pts.map(([x, y]) => `${Math.floor(x)}/${Math.floor(y)}`));
  const tiles = new Map();
  await Promise.all([...need].map(async (key) => {
    const [x, y] = key.split('/');
    const url = dem.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Elevation tile ${z}/${key}: ${res.status}`);
    const bmp = await createImageBitmap(await res.blob());
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    tiles.set(key, { data: g.getImageData(0, 0, bmp.width, bmp.height).data, w: bmp.width, pad: (bmp.width - TILE) / 2 });
  }));

  return pts.map(([fx, fy]) => {
    const tx = Math.floor(fx), ty = Math.floor(fy);
    const t = tiles.get(`${tx}/${ty}`);
    // Pixel centres sit at +0.5; the 1 px border lets us read neighbours at the edge.
    const px = t.pad + (fx - tx) * TILE - 0.5;
    const py = t.pad + (fy - ty) * TILE - 0.5;
    const x0 = Math.max(0, Math.floor(px)), y0 = Math.max(0, Math.floor(py));
    const x1 = Math.min(t.w - 1, x0 + 1), y1 = Math.min(t.w - 1, y0 + 1);
    const ax = px - x0, ay = py - y0;
    const at = (x, y) => { const i = (y * t.w + x) * 4; return dec(t.data[i], t.data[i + 1], t.data[i + 2]); };
    return (at(x0, y0) * (1 - ax) + at(x1, y0) * ax) * (1 - ay)
         + (at(x0, y1) * (1 - ax) + at(x1, y1) * ax) * ay;
  });
}
