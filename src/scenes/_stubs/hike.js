/* Hike tracker — a hike recorded on a phone or watch, read by the TomTom
   map.

   The recording is a plain GPX: fixes with time, the device's altitude
   and heart rate. The map adds what the device can't: the mountain in 3D
   (TerrainModule elevation + hillshade), the elevation under every fix
   read from TomTom's own elevation tiles (map/elevation.js) — a clean
   profile and a true climb, next to the altimeter's drifting one — and
   the huts, lookouts and peaks along the way from the Search API.

   The side panel holds a timeline: elevation and pace on one chart over
   distance. Hover to read a point, click or drag to fly there, or play
   the hike back with the camera following the hiker over the terrain.

   Sample recordings: scripts/build-hike-samples.mjs (tracks traced on
   Orbis footpaths; timing, GPS error and altimeter simulated). */

import { TerrainModule, setKnobs, resetKnob, terrainKnobCatalogue } from '@tomtom-org/maps-sdk/map';
import { loadActivity } from '../../map/activities.js';
import { sampleElevations } from '../../map/elevation.js';
import { haversine, bearing as bearingOf } from '../../map/geo.js';
import { orbisNearbySearch } from '../../map/services.js';
import { infoCard } from '../../render/popup.js';
import { createPin } from '../../render/marker.js';
import { paramFor } from '../../state.js';
import { casingFor, lineParams, HALO, fmtDuration } from '../_shared.js';

/* The standard styles fade the hillshade out by zoom 13 — a trail map
   lives at 13–16, so keep it drawn and give it some weight. */
const SHADE = {
  'hillshade.visible': true,
  'hillshade.maxZoom': 22,
  'hillshade.method': 'multidirectional',
  'hillshade.intensity': 0.7,
  'hillshade.light.alignment': 'map',
  'hillshade.light.direction': 315,
  'hillshade.light.altitude': 30,
};

const PLAY_SECONDS = 70;          // a whole hike plays back in about this long
const FOLLOW = { zoom: 15.2, pitch: 64 };
const LOOK_AHEAD_M = 140;         // the camera faces where the trail goes next
const MAX_PITCH = 78;
const OVERVIEW_PITCH = 58;        // the whole hike, seen from behind the start
const POI_CATEGORIES = { 7314007: 'Hut', 7337: 'Viewpoint', 8099002: 'Peak' };
const POI_NEAR_TRAIL_M = 150;
// huts & co.: a dark grey, darker than the light 'inactive' grey, rimmed white so it holds on any map and theme
const PLACE_GREY = '#3D434B';
const PLACE_DOT = 'hike-place-ring';
const GAIN_STEP_M = 2;            // hysteresis when summing climb, both sources

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtKm = m => `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
const fmtPace = p => (Number.isFinite(p) ? `${Math.floor(p)}:${String(Math.round((p % 1) * 60)).padStart(2, '0')} /km` : '—');
const fmtHM = s => { const m = Math.round(s / 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const fmtM = m => `${Math.round(m).toLocaleString('en-US')} m`;
/* A stat cell; a trailing unit ("km", "/km", "m", "bpm") is set smaller,
   and `key` puts the colour of the chart line it reads before the label. */
const stat = (label, text, key) => {
  const [, num, unit] = String(text).match(/^(.*?)\s+(\/km|km|m|bpm)$/) || [, text];
  return `<div class="trip-stat"><span class="trip-stat-label">${key ? `<i class="trip-stat-key" style="background:${key}"></i>` : ''}${label}</span><span class="trip-stat-value">${esc(num)}${unit ? `<span class="trip-stat-unit">${unit}</span>` : ''}</span></div>`;
};

/* ------------------------------------------------------------------
   Reading the recording
------------------------------------------------------------------- */

/* Distance, moving time, pace and grade per fix. A fix counts as moving
   when the hiker covered ground over the minute around it — GPS jitter
   at a hut never adds distance or time. Pauses longer than 10 minutes
   (the night at Laban Rata) drop out of moving time. */
function analyse(samples, dem) {
  const n = samples.length;
  const t = samples.map(s => (s.time ? s.time.getTime() / 1000 : null));
  const step = new Float64Array(n);
  for (let i = 1; i < n; i++) step[i] = haversine([samples[i - 1].lng, samples[i - 1].lat], [samples[i].lng, samples[i].lat]);

  const moving = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    let a = i, b = i;
    while (a > 0 && t[i] - t[a - 1] <= 30) a--;
    while (b < n - 1 && t[b + 1] - t[i] <= 30) b++;
    const dt = t[b] - t[a];
    const d = haversine([samples[a].lng, samples[a].lat], [samples[b].lng, samples[b].lat]);
    moving[i] = dt > 0 && t[i] - t[i - 1] < 600 && d / dt > 0.12 ? 1 : 0;
  }

  const dist = new Float64Array(n), tMove = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    dist[i] = dist[i - 1] + (moving[i] ? step[i] : 0);
    tMove[i] = tMove[i - 1] + (moving[i] ? t[i] - t[i - 1] : 0);
  }

  // Pace over ±2 min of moving time, min/km.
  const pace = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let a = i, b = i;
    while (a > 0 && tMove[i] - tMove[a - 1] <= 120) a--;
    while (b < n - 1 && tMove[b + 1] - tMove[i] <= 120) b++;
    const dd = dist[b] - dist[a], dt = tMove[b] - tMove[a];
    pace[i] = dd > 5 ? Math.min(90, (dt / 60) / (dd / 1000)) : NaN;
  }
  for (let i = 0; i < n; i++) if (!Number.isFinite(pace[i])) pace[i] = pace[i - 1] ?? NaN;

  // Grade from TomTom elevation over ±30 m of trail.
  const grade = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let a = i, b = i;
    while (a > 0 && dist[i] - dist[a - 1] <= 30) a--;
    while (b < n - 1 && dist[b + 1] - dist[i] <= 30) b++;
    const dd = dist[b] - dist[a];
    grade[i] = dd > 10 ? (dem[b] - dem[a]) / dd * 100 : 0;
  }

  const climb = (arr) => {
    let up = 0, down = 0, ref = arr[0];
    for (const v of arr) {
      if (v - ref >= GAIN_STEP_M) { up += v - ref; ref = v; }
      else if (ref - v >= GAIN_STEP_M) { down += ref - v; ref = v; }
    }
    return { up, down };
  };
  const device = samples.map(s => s.ele);
  const hasDevice = device.every(Number.isFinite);

  return {
    n, t, dist, tMove, pace, grade, moving,
    total: dist[n - 1], movingTime: tMove[n - 1],
    clock: t[n - 1] - t[0],
    tomtom: climb(dem),
    device: hasDevice ? climb(device) : null,
    deviceEle: hasDevice ? device : null,
    hr: samples.map(s => s.hr),
  };
}

/* Index of the last fix at or before `value` in a sorted array. */
function seek(arr, value) {
  let lo = 0, hi = arr.length - 1;
  if (value <= arr[0]) return 0;
  if (value >= arr[hi]) return hi;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (arr[mid] <= value) lo = mid; else hi = mid; }
  return lo;
}

/* ------------------------------------------------------------------
   The timeline chart — a short, bare strip: TomTom elevation as an
   area, the device's altitude dashed, pace as a thin line on its own
   scale, huts as ticks on the baseline. No axes inside: the ends of the
   trail and the readout below carry the numbers.
------------------------------------------------------------------- */
const CH = { w: 288, h: 64, l: 0, r: 0, t: 6, b: 4 };

/* A cursor dot: a zero-length round-capped line, so it stays round
   when the chart stretches; a wider one under it is the rim. */
const dot = (cls, color, x, y) =>
  `<g class="hk-dot ${cls}"><line class="hk-dot-rim" x1="${x}" x2="${x}" y1="${y}" y2="${y}" vector-effect="non-scaling-stroke"/>` +
  `<line class="hk-dot-fill" x1="${x}" x2="${x}" y1="${y}" y2="${y}" stroke="${color}" vector-effect="non-scaling-stroke"/></g>`;

/* Chart scales, shared by the drawing and the moving cursor. */
function chartScales(a, dem) {
  const { w, h, l, r, t, b } = CH;
  const iw = w - l - r, ih = h - t - b;
  const all = a.deviceEle ? [...dem, ...a.deviceEle] : dem;
  let eMin = Math.min(...all), eMax = Math.max(...all);
  const pad = (eMax - eMin) * 0.06 || 10; eMin -= pad; eMax += pad;
  const paces = Array.from(a.pace).filter(Number.isFinite);
  const pMax = Math.min(90, Math.max(...paces) * 1.05);
  return {
    X: d => l + (d / a.total) * iw,
    Ye: e => t + ih - ((e - eMin) / (eMax - eMin)) * ih,
    Yp: p => t + ih - (Math.min(p, pMax) / pMax) * ih,
  };
}

function chartSVG(a, dem, accent, paceColor, pois) {
  const { w, h, l, r } = CH;
  const iw = w - l - r, t = CH.t, ih = h - CH.t - CH.b;
  const { X, Ye, Yp } = chartScales(a, dem);

  // Thin to ~1 point per px for the paths.
  const every = Math.max(1, Math.floor(a.n / iw));
  const idx = []; for (let i = 0; i < a.n; i += every) idx.push(i); if (idx.at(-1) !== a.n - 1) idx.push(a.n - 1);
  const path = (Y, arr) => idx.map((i, k) => `${k ? 'L' : 'M'}${X(a.dist[i]).toFixed(1)} ${Y(arr[i]).toFixed(1)}`).join('');
  const demPath = path(Ye, dem);
  const area = `${demPath}L${X(a.total).toFixed(1)} ${t + ih}L${l} ${t + ih}Z`;
  const devPath = a.deviceEle ? path(Ye, a.deviceEle) : '';
  const pacePath = path(Yp, a.pace);
  const poiMarks = pois.map(p =>
    `<g class="hk-poi"><title>${esc(p.name)}</title><line x1="${X(p.d)}" x2="${X(p.d)}" y1="${h - 4}" y2="${h}" vector-effect="non-scaling-stroke"/></g>`
  ).join('');

  // Fixed height, any width: the drawing stretches sideways only
  // (preserveAspectRatio none), strokes keep their px width, and the dot
  // is a zero-length round-capped line so it stays round.
  return `<svg class="hk-chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Elevation and pace along the hike">
    <path d="${area}" fill="${accent}" opacity="0.14"/>
    ${devPath ? `<path d="${devPath}" class="hk-device" vector-effect="non-scaling-stroke"/>` : ''}
    <path d="${pacePath}" fill="none" stroke="${paceColor}" stroke-width="1" stroke-linejoin="round" opacity="0.75" vector-effect="non-scaling-stroke"/>
    <path d="${demPath}" fill="none" stroke="${accent}" stroke-width="1.75" vector-effect="non-scaling-stroke"/>
    ${poiMarks}
    <rect x="${l}" y="0" width="0" height="${h}" class="hk-done"/>
    <line class="hk-cursor" x1="${l}" x2="${l}" y1="0" y2="${h}" vector-effect="non-scaling-stroke"/>
    ${dot('hk-pdot', paceColor, l, Number.isFinite(a.pace[0]) ? Yp(a.pace[0]) : t + ih)}
    ${dot('hk-edot', accent, l, Ye(dem[0]))}
    <rect class="hk-hit" x="${l}" y="0" width="${iw}" height="${h}"/>
  </svg>`;
}

/* ------------------------------------------------------------------
   Scene
------------------------------------------------------------------- */
export default async function hike(ctx, uc) {
  const { color: accent } = lineParams(uc, { defaultColor: ctx.caseColor(uc) });
  const paceColor = ctx.color('attention');
  const STROKE = casingFor(accent);
  const file = paramFor(uc, 'trail') || 'hike-fuji-yoshida.gpx';
  const exaggeration = Number(paramFor(uc, 'relief')) || 1;
  const ml = ctx.ml;

  ctx.beginLoading('Reading the recording…');
  let activity;
  try {
    activity = await loadActivity(`${import.meta.env.BASE_URL}activities/${file}`);
  } catch (err) {
    ctx.showError("Couldn't load this recording", { detail: String(err.message).slice(0, 120) });
    return;
  }
  if (ctx.cancelled) return;
  const samples = activity.samples.filter(s => s.time);
  if (samples.length < 2) { ctx.showError('This recording has no timed fixes', { retry: false }); return; }
  const coords = samples.map(s => [s.lng, s.lat]);

  // Map first: frame the hike while the rest loads.
  const lons = coords.map(c => c[0]), lats = coords.map(c => c[1]);
  const bounds = [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]];
  const prevMaxPitch = ml.getMaxPitch();
  ml.setMaxPitch(MAX_PITCH);
  ctx.onTeardown(() => { try { ml.setMaxPitch(prevMaxPitch); } catch {} });
  // Tilted over terrain, MapLibre leaves a clear strip between the sky and
  // the far edge of the relief, and the page shows through. Fill it with
  // the horizon colour so it reads as haze, not a band.
  const mapBox = ml.getContainer();
  mapBox.style.background = 'var(--map-space-horizon)';
  ctx.onTeardown(() => { mapBox.style.background = ''; });
  // Until TomTom's elevation is in, the recording's own altitude lifts the frame.
  let heights = samples.map(s => s.ele ?? 0);
  const frameHike = (duration = 1000) => {
    const safe = ctx.safePadding();
    const cam = overviewCamera(ml, coords, heights, safe, { pitch: OVERVIEW_PITCH, exaggeration });
    ctx.markHome(cam);
    ml.easeTo({ ...cam, padding: safe, duration });
  };
  frameHike(1200);

  // Terrain before any layer: adding the elevation style part restyles the map.
  let terrain;
  try {
    terrain = await TerrainModule.get(ctx.map, { hillshade: { visible: true }, elevation: { visible: true, exaggeration } });
    if (ctx.cancelled) return;
    setKnobs(terrain, terrainKnobCatalogue, SHADE);
    shadeUnderWater(ml);
    // No extruded buildings on a mountain: an extrusion sits on one flat
    // base at its centre's height, so a big footprint on a steep slope
    // floats over half the hill and cuts into the rest, flickering as the
    // terrain refines. The flat footprints drape over the slope instead.
    ctx.hideLayers(l => l.type === 'fill-extrusion');
  } catch (err) {
    console.warn('[hike] terrain', err.message);
  }
  ctx.onTeardown(() => {
    if (!terrain) return;
    try {
      terrain.setElevationVisible(false);
      terrain.setHillshadeVisible(false);
      for (const id of Object.keys(SHADE)) resetKnob(terrain, terrainKnobCatalogue, id);
    } catch {}
  });
  if (ctx.cancelled) return;

  // The track, drawn from moving fixes only (no jitter knots at the huts).
  ctx.beginLoading('Reading TomTom elevation…');
  let dem;
  try {
    dem = await sampleElevations(ml, coords);
  } catch (err) {
    console.warn('[hike] elevation', err.message);
    ctx.showError("Couldn't read the elevation", { detail: String(err.message).slice(0, 120) });
    return;
  }
  if (ctx.cancelled) return;
  const a = analyse(samples, dem);
  heights = dem;
  const drawn = coords.filter((_, i) => i === 0 || a.moving[i]);

  ctx.addSource('hike-track', { type: 'geojson', lineMetrics: true, data: { type: 'Feature', geometry: { type: 'LineString', coordinates: drawn } } });
  ctx.addLayer({ id: 'hike-casing', type: 'line', source: 'hike-track',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': STROKE, 'line-width': 6 + HALO, 'line-opacity': 0.8 } });
  ctx.addLayer({ id: 'hike-line', type: 'line', source: 'hike-track',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': 6, 'line-gradient': progressGradient(0, accent) } });
  ctx.addLayer({ id: 'hike-hit', type: 'line', source: 'hike-track',
    paint: { 'line-width': 22, 'line-opacity': 0 } });

  const startEl = createPin(accent, 'location');
  startEl.title = 'Start';
  const startPin = ctx.addMarker({ element: startEl, anchor: 'bottom',
    popupHTML: infoCard({ accent, eyebrow: 'Start', title: activity.meta.name,
      rows: [['Elevation', fmtM(dem[0])]] }) }, coords[0]);
  const endEl = createPin(accent, 'flag');
  endEl.title = 'Finish';
  const endPin = ctx.addMarker({ element: endEl, anchor: 'bottom',
    popupHTML: infoCard({ accent, eyebrow: 'Finish', title: 'Top of the hike',
      rows: [['Elevation', fmtM(dem[a.n - 1])], ['Distance', fmtKm(a.total)], ['Moving time', fmtHM(a.movingTime)]] }) }, coords[a.n - 1]);

  const hikerEl = document.createElement('div');
  hikerEl.className = 'hk-hiker';
  hikerEl.title = 'Hiker';
  const hiker = ctx.addMarker({ element: hikerEl, anchor: 'center' }, coords[0]);

  /* A DOM marker over terrain is lifted by the elevation loaded when it was
     last placed, and MapLibre places it again only when the camera moves.
     Placed before the DEM tiles land, the pins sat at sea level, off the
     trail, until the first drag: so place them again as each DEM tile
     arrives, and once more when the map settles. */
  let settle = 0;
  const replace = () => {
    cancelAnimationFrame(settle);
    settle = requestAnimationFrame(() => [startPin, endPin, hiker].forEach((m) => m.setLngLat(m.getLngLat())));
  };
  ctx.on('sourcedata', (e) => { if (e.tile && e.sourceId === ml.getTerrain()?.source) replace(); });
  ctx.on('idle', replace);
  ctx.onTeardown(() => cancelAnimationFrame(settle));

  ctx.setLegend({ title: 'Hike', items: [
    { color: accent, label: 'Hiked', shape: 'bar' },
    { color: fade(accent), label: 'Ahead', shape: 'bar' },
    { color: PLACE_GREY, label: 'Huts, lookouts, peaks' },
  ] });

  /* ---------------- Panel ---------------- */
  let pois = [];
  let cur = 0;                     // fractional fix index under the cursor
  let playing = false, raf = null, playT = 0, lastFrame = 0;
  let cam = null;

  const avgPace = a.movingTime / 60 / (a.total / 1000);
  const deviceNote = a.device
    ? `Device altimeter +${fmtM(a.device.up)}, TomTom +${fmtM(a.tomtom.up)}: the climb above is TomTom’s.`
    : 'No altitude in the recording: elevation is TomTom’s.';

  const renderPanel = () => {
    ctx.setSidePanel(`<div class="trip-card hk-card">
      <div class="trip-head">
        <div class="trip-eyebrow">Recorded hike · GPX · ${a.n.toLocaleString('en-US')} fixes</div>
        <button type="button" class="trip-title" data-act="home" title="Show the whole hike">${esc(activity.meta.name)}</button>
      </div>
      <div class="trip-stats">
        ${stat('Distance', fmtKm(a.total))}
        ${stat('Moving', fmtHM(a.movingTime))}
        ${stat('Pace/km', fmtPace(avgPace).replace(' /km', ''))}
        ${stat('Climb', `+${fmtM(a.tomtom.up)}`)}
      </div>
      <div class="hk-timeline">
        <div class="hk-bar">
          <button type="button" class="hk-play" data-act="play" title="Play the hike" aria-label="Play the hike">${ICON_PLAY}</button>
          <span class="hk-now"></span>
          <div class="hk-keys">
            <span title="TomTom elevation"><i style="background:${accent}"></i>Elev.</span>
            <span title="Pace"><i style="background:${paceColor}"></i>Pace</span>
            ${a.deviceEle ? '<span title="Altitude the device recorded"><i class="hk-key-device"></i>Device</span>' : ''}
          </div>
        </div>
        ${chartSVG(a, dem, accent, paceColor, pois)}
        <div class="trip-stats hk-readout"></div>
      </div>
      <div class="trip-note">${esc(deviceNote)}</div>
    </div>`);
    wirePanel();
    showAt(cur, { camera: false });
  };

  const host = () => document.getElementById('map-side');

  /* Chart geometry, for cursor ↔ index. */
  const { X: chartX, Ye: eleY, Yp: paceY } = chartScales(a, dem);

  /* Interpolated state at a fractional fix index. */
  const at = (f) => {
    const i = Math.max(0, Math.min(a.n - 1, Math.floor(f))), j = Math.min(a.n - 1, i + 1), k = f - i;
    const lerp = (x, y) => x + (y - x) * k;
    return {
      i,
      lngLat: [lerp(coords[i][0], coords[j][0]), lerp(coords[i][1], coords[j][1])],
      d: lerp(a.dist[i], a.dist[j]),
      ele: lerp(dem[i], dem[j]),
      dev: a.deviceEle ? lerp(a.deviceEle[i], a.deviceEle[j]) : null,
      pace: a.pace[i], grade: a.grade[i],
      tm: lerp(a.tMove[i], a.tMove[j]),
      hr: a.hr[i],
    };
  };

  function showAt(f, { camera = false } = {}) {
    const s = at(f);
    hiker.setLngLat(s.lngLat);
    const p = Math.max(1e-6, Math.min(1, s.d / a.total));
    if (ml.getLayer('hike-line')) ml.setPaintProperty('hike-line', 'line-gradient', progressGradient(p, accent));
    const root = host();
    if (root) {
      const x = chartX(s.d);
      root.querySelector('.hk-cursor')?.setAttribute('x1', x);
      root.querySelector('.hk-cursor')?.setAttribute('x2', x);
      root.querySelector('.hk-done')?.setAttribute('width', Math.max(0, x - CH.l));
      const place = (sel, y) => {
        const g = root.querySelector(sel);
        if (!g) return;
        g.style.opacity = Number.isFinite(y) ? '' : '0';
        for (const ln of g.children) { ln.setAttribute('x1', x); ln.setAttribute('x2', x); if (Number.isFinite(y)) { ln.setAttribute('y1', y); ln.setAttribute('y2', y); } }
      };
      place('.hk-edot', eleY(s.ele));
      place('.hk-pdot', Number.isFinite(s.pace) ? paceY(s.pace) : NaN);
      const now = root.querySelector('.hk-now');
      if (now) now.innerHTML = `<b>${fmtHM(s.tm)}</b> · ${fmtKm(s.d)}`;
      const ro = root.querySelector('.hk-readout');
      if (ro) ro.innerHTML = stat('Elev.', fmtM(s.ele), accent) + stat('Grade', `${Math.round(s.grade)}%`) +
        stat('Pace/km', fmtPace(s.pace).replace(' /km', ''), paceColor) +
        (s.hr != null ? stat('Heart', `${s.hr} bpm`) : s.dev != null ? stat('Device', fmtM(s.dev)) : '');
    }
    if (camera) {
      ml.easeTo({ center: s.lngLat, zoom: Math.max(ml.getZoom(), 14.5), duration: 900, padding: ctx.safePadding() });
    }
  }

  const indexFromEvent = (ev, svg) => {
    const r = svg.getBoundingClientRect();
    const x = (ev.clientX - r.left) / r.width * CH.w;
    const d = Math.max(0, Math.min(1, (x - CH.l) / (CH.w - CH.l - CH.r))) * a.total;
    const i = seek(a.dist, d);
    const j = Math.min(a.n - 1, i + 1);
    const span = a.dist[j] - a.dist[i];
    return i + (span > 0 ? (d - a.dist[i]) / span : 0);
  };

  function wirePanel() {
    const root = host();
    if (!root) return;
    root.querySelector('[data-act="home"]')?.addEventListener('click', () => { pause(); frameHike(); });
    root.querySelector('[data-act="play"]')?.addEventListener('click', () => (playing ? pause() : play()));
    const svg = root.querySelector('.hk-chart');
    const hit = root.querySelector('.hk-hit');
    if (!svg || !hit) return;
    let dragging = false;
    hit.addEventListener('pointerdown', (ev) => {
      dragging = true; hit.setPointerCapture(ev.pointerId);
      cur = indexFromEvent(ev, svg); playT = a.tMove[Math.floor(cur)];
      showAt(cur, { camera: !playing });
    });
    hit.addEventListener('pointermove', (ev) => {
      const f = indexFromEvent(ev, svg);
      if (dragging) { cur = f; playT = a.tMove[Math.floor(cur)]; showAt(cur, { camera: false }); }
      else if (!playing) showAt(f, { camera: false });          // hover: read only
    });
    hit.addEventListener('pointerup', () => {
      if (dragging && !playing) showAt(cur, { camera: true });
      dragging = false;
    });
    hit.addEventListener('pointerleave', () => { if (!dragging && !playing) showAt(cur); });
  }

  /* ---------------- Playback ---------------- */
  const setPlayIcon = () => {
    const b = host()?.querySelector('.hk-play');
    if (!b) return;
    b.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
    const label = playing ? 'Pause' : 'Play the hike';
    b.title = label; b.setAttribute('aria-label', label);
  };

  function play() {
    if (playT >= a.movingTime - 1) playT = 0;
    playing = true; setPlayIcon();
    const c = ml.getCenter();
    cam = { lng: c.lng, lat: c.lat, bearing: ml.getBearing(), zoom: ml.getZoom(), pitch: ml.getPitch() };
    lastFrame = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function pause() {
    playing = false; setPlayIcon();
    if (raf != null) cancelAnimationFrame(raf);
    raf = null;
  }
  ctx.onTeardown(() => { if (raf != null) cancelAnimationFrame(raf); raf = null; });

  /* Fractional fix index at moving time T. */
  const indexAtTime = (T) => {
    const i = seek(a.tMove, T), j = Math.min(a.n - 1, i + 1);
    const span = a.tMove[j] - a.tMove[i];
    return i + (span > 0 ? (T - a.tMove[i]) / span : 0);
  };
  const indexAtDist = (D) => {
    const i = seek(a.dist, D), j = Math.min(a.n - 1, i + 1);
    const span = a.dist[j] - a.dist[i];
    return i + (span > 0 ? (D - a.dist[i]) / span : 0);
  };

  function frame(now) {
    if (!playing || ctx.cancelled) return;
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    playT = Math.min(a.movingTime, playT + dt * (a.movingTime / PLAY_SECONDS));
    cur = indexAtTime(playT);
    showAt(cur);

    // Camera: chase a point slightly ahead, face the trail ahead, ease into the follow pose.
    const s = at(cur);
    const ahead = at(indexAtDist(Math.min(a.total, s.d + LOOK_AHEAD_M))).lngLat;
    const behind = at(indexAtDist(Math.max(0, s.d - 40))).lngLat;
    const targetBearing = haversine(behind, ahead) > 5 ? bearingOf(behind, ahead) : cam.bearing;
    const k = 1 - Math.exp(-dt / 0.5);
    const kb = 1 - Math.exp(-dt / 1.4);
    cam.lng += (s.lngLat[0] - cam.lng) * k;
    cam.lat += (s.lngLat[1] - cam.lat) * k;
    cam.bearing += (((targetBearing - cam.bearing + 540) % 360) - 180) * kb;
    cam.zoom += (FOLLOW.zoom - cam.zoom) * k * 0.5;
    cam.pitch += (FOLLOW.pitch - cam.pitch) * k * 0.5;
    ml.jumpTo({ center: [cam.lng, cam.lat], bearing: cam.bearing, zoom: cam.zoom, pitch: cam.pitch, padding: ctx.safePadding() });

    if (playT >= a.movingTime) { pause(); return; }
    raf = requestAnimationFrame(frame);
  }

  // The user takes the camera: playback stops so the map is theirs.
  for (const type of ['dragstart', 'rotatestart', 'pitchstart', 'wheel', 'touchstart']) {
    ctx.on(type, (e) => { if (playing && e.originalEvent) pause(); });
  }

  // Click the track: jump there.
  ctx.on('click', 'hike-hit', (e) => {
    const p = [e.lngLat.lng, e.lngLat.lat];
    let best = 0, bd = Infinity;
    for (let i = 0; i < a.n; i += 2) { const d = haversine(p, coords[i]); if (d < bd) { bd = d; best = i; } }
    cur = best; playT = a.tMove[best];
    showAt(cur, { camera: !playing });
  });
  ctx.on('mouseenter', 'hike-hit', () => { ml.getCanvas().style.cursor = 'pointer'; });
  ctx.on('mouseleave', 'hike-hit', () => { ml.getCanvas().style.cursor = ''; });

  renderPanel();
  ctx.endLoading();

  /* ---------------- Huts, lookouts, peaks (progressive) ---------------- */
  try {
    // Orbis Places, a few searches strung along the trail: one wide circle
    // would hand its 100 results to whatever cluster sits at its centre.
    const STEP_M = 1500;
    const centres = [];
    for (let d = 0; d <= a.total + STEP_M / 2; d += STEP_M) centres.push(at(indexAtDist(Math.min(a.total, d))).lngLat);
    const batches = await Promise.all(centres.map(center => orbisNearbySearch({
      center, radius: Math.round(STEP_M * 0.75 + POI_NEAR_TRAIL_M),
      categorySet: Object.keys(POI_CATEGORIES).join(','), limit: 100,
    }).catch(() => [])));
    const byId = new Map();
    for (const p of batches.flat()) if (!byId.has(p.id)) byId.set(p.id, p);
    const found = [...byId.values()];
    if (ctx.cancelled) return;
    const thin = coords.filter((_, i) => i % 3 === 0);
    const seen = new Set();
    const near = found.map(p => {
      let bi = 0, bd = Infinity;
      thin.forEach((c, i) => { const d = haversine(p.position, c); if (d < bd) { bd = d; bi = i * 3; } });
      return { ...p, off: bd, i: bi };
    }).filter(p => p.off <= POI_NEAR_TRAIL_M && p.name && !seen.has(p.name.toLowerCase()) && seen.add(p.name.toLowerCase()));
    if (!near.length) return;
    const els = await sampleElevations(ml, near.map(p => p.position)).catch(() => near.map(p => dem[p.i]));
    if (ctx.cancelled) return;
    pois = near.map((p, k) => ({ name: p.name, d: a.dist[p.i], ele: els[k], i: p.i, kind: kindOf(p), position: p.position }));
    // One symbol layer, not a marker each: where dots crowd (Fuji has
    // twenty-odd huts) the map shows one and hides its neighbours until
    // you zoom in. Peaks win over lookouts, lookouts over huts.
    addPlaceDot(ml);
    const RANK = { Peak: 0, Viewpoint: 1, Hut: 2 };
    ctx.addSource('hike-places', { type: 'geojson', data: { type: 'FeatureCollection', features: pois.map((p, k) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: p.position }, properties: { k, rank: RANK[p.kind] ?? 3 },
    })) } });
    ctx.addLayer({ id: 'hike-places', type: 'symbol', source: 'hike-places',
      layout: {
        'icon-image': PLACE_DOT, 'icon-size': 1,
        'icon-allow-overlap': false, 'icon-padding': 6,
        'symbol-sort-key': ['get', 'rank'],
      },
    });
    ctx.on('click', 'hike-places', (e) => {
      const p = pois[e.features?.[0]?.properties?.k];
      if (!p) return;
      ctx.addPopup({ offset: 10 }, p.position, infoCard({ accent: PLACE_GREY, eyebrow: p.kind, title: p.name,
        rows: [['Elevation', fmtM(p.ele)], ['On the trail at', fmtKm(p.d)]] }));
    });
    ctx.on('mouseenter', 'hike-places', () => { ml.getCanvas().style.cursor = 'pointer'; });
    ctx.on('mouseleave', 'hike-places', () => { ml.getCanvas().style.cursor = ''; });
    renderPanel();
  } catch (err) {
    console.warn('[hike] places', err.message);
  }
}

/* The overview camera: stand behind the start and look toward the finish,
   with the whole trail inside the safe area. MapLibre's fitBounds
   under-fits a rotated, tilted camera over tall terrain, so the frame is
   solved here: rotate the track so start→finish points up the screen,
   project every point (lifted by its elevation) through the tilted
   camera, and take the closest zoom that keeps it all in view. */
function overviewCamera(ml, coords, heights, safe, { pitch, exaggeration = 1, margin = 28, pinPx = 46 }) {
  const W = ml.getContainer().clientWidth, H = ml.getContainer().clientHeight;
  const step = Math.max(1, Math.floor(coords.length / 400));
  const idx = coords.map((_, i) => i).filter(i => i % step === 0 || i === coords.length - 1);
  const merc = ([lng, lat]) => {
    const s = Math.sin(lat * Math.PI / 180);
    return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
  };
  const unmerc = ([x, y]) => [x * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI];
  const first = coords[0], last = coords[coords.length - 1];
  const bearing = haversine(first, last) > 50 ? bearingOf(first, last) : 0;
  const b = bearing * Math.PI / 180, cb = Math.cos(b), sb = Math.sin(b);
  const rot = ([x, y]) => [x * cb + y * sb, -x * sb + y * cb];
  const unrot = ([x, y]) => [x * cb - y * sb, x * sb + y * cb];
  const lat0 = coords[0][1] * Math.PI / 180;
  const perM = exaggeration / (40075016.686 * Math.cos(lat0));    // mercator units per metre of height
  const hs = idx.map(i => heights[i] ?? 0);
  const hMid = (Math.min(...hs) + Math.max(...hs)) / 2;
  const pts = idx.map((i, n) => [...rot(merc(coords[i])), (hs[n] - hMid) * perM]);
  const ends = new Set([0, pts.length - 1]);

  const px = (safe.left + W - safe.right) / 2, py = (safe.top + H - safe.bottom) / 2;
  const m = (safe.top + safe.bottom + 2 * margin < H * 0.8) ? margin : 0;
  const box = { l: safe.left + m - px, r: W - safe.right - m - px, t: safe.top + m - py, b: H - safe.bottom - m - py };
  const D = 1.5 * H, sin = Math.sin(pitch * Math.PI / 180), cos = Math.cos(pitch * Math.PI / 180);

  const extents = (cx, cy, k) => {
    let l = Infinity, r = -Infinity, t = Infinity, bt = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const X = (pts[i][0] - cx) * k, Y = (pts[i][1] - cy) * k, Z = pts[i][2] * k;
      const depth = D - Y * sin - Z * cos;
      if (depth <= D * 0.1) return null;
      const sx = X * D / depth, sy = (Y * cos - Z * sin) * D / depth;
      const top = ends.has(i) ? sy - pinPx : sy;
      if (sx < l) l = sx; if (sx > r) r = sx;
      if (top < t) t = top; if (sy > bt) bt = sy;
    }
    return { l, r, t, b: bt };
  };
  const solve = k => {
    let cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    let lo = Math.min(...pts.map(p => p[1])) - H / k, hi = Math.max(...pts.map(p => p[1])) + H / k;
    for (let n = 0; n < 30; n++) {
      const cy = (lo + hi) / 2, e = extents(cx, cy, k);
      if (!e || (e.t - box.t) >= (box.b - e.b)) lo = cy; else hi = cy;
    }
    const cy = (lo + hi) / 2;
    let l2 = cx - W / k, r2 = cx + W / k;
    for (let n = 0; n < 30; n++) {
      cx = (l2 + r2) / 2;
      const ex = extents(cx, cy, k);
      if (!ex) break;
      if ((ex.l - box.l) < (box.r - ex.r)) r2 = cx; else l2 = cx;
    }
    const e = extents(cx, cy, k);
    return { fits: !!e && e.l >= box.l && e.r <= box.r && e.t >= box.t && e.b <= box.b, center: [cx, cy] };
  };
  let zLo = 8, zHi = 16, best = solve(512 * 2 ** zLo);
  for (let n = 0; n < 16; n++) {
    const z = (zLo + zHi) / 2, r = solve(512 * 2 ** z);
    if (r.fits) { zLo = z; best = r; } else zHi = z;
  }
  return { center: unmerc(unrot(best.center)), zoom: zLo, pitch, bearing };
}

/* The places dot, drawn once: dark grey, a solid white ring, and a faint
   dark edge outside it so the ring still shows on a light map. */
function addPlaceDot(ml) {
  if (ml.hasImage(PLACE_DOT)) return;
  const px = 2, size = 18 * px, c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d'), disc = (r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(size / 2, size / 2, r * px, 0, Math.PI * 2); g.fill(); };
  disc(7.2, 'rgba(0,0,0,0.35)');
  disc(6.5, '#ffffff');
  disc(4.5, PLACE_GREY);
  ml.addImage(PLACE_DOT, g.getImageData(0, 0, size, size), { pixelRatio: px });
}

/* Category label from a Search result. */
function kindOf(p) {
  for (const id of p.categoryIds || []) if (POI_CATEGORIES[id]) return POI_CATEGORIES[id];
  const cats = (p.categories || []).join(' ').toLowerCase();
  if (/view|panoram|scenic/.test(cats)) return 'Viewpoint';
  if (/peak|mountain/.test(cats)) return 'Peak';
  return 'Hut';
}

/* Hiked part in the track colour, the rest faded. */
function progressGradient(p, accent) {
  return ['step', ['line-progress'], accent, Math.max(1e-6, Math.min(0.999999, p)), fade(accent)];
}

function fade(hex) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * 0.55);
  const r = mix(n >> 16), g = mix((n >> 8) & 255), b = mix(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/* The style draws the hillshade above the water fill; at this strength
   the seabed relief smudges lakes. Drop it under the first water layer. */
function shadeUnderWater(ml) {
  const layers = ml.getStyle()?.layers || [];
  const hs = layers.find(l => l.type === 'hillshade');
  const water = layers.find(l => l['source-layer'] === 'water' || l['source-layer'] === 'water_lines');
  if (hs && water && layers.indexOf(hs) > layers.indexOf(water)) {
    try { ml.moveLayer(hs.id, water.id); } catch {}
  }
}

const ICON_PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>';
