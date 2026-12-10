/* Builds the Hike tracker's sample recordings: one GPX per trail in
   scripts/hike-trails.mjs, written to public/activities/hike-*.gpx.

     node scripts/build-hike-samples.mjs

   They stand in for what a phone or watch would record on the hike, so
   the case can show how the TomTom map reads one. Deterministic (seeded),
   so a rebuild gives the same files. What is simulated, and how:

   - Pace: Tobler's hiking function on the trail's grade (from TomTom
     elevation), slowed for a loaded hiker and for thin air above
     2,500 m. Short breaks on the way, a long one at each hut.
   - Kinabalu is the classic two-day climb: the recording pauses
     overnight at Laban Rata and resumes for the pre-dawn summit push.
   - Position: GPS error as a slowly wandering offset of a few metres,
     so the track hugs the path but is not glued to it.
   - <ele>: the device's own altitude — the truth plus a slow drift of
     ±10–15 m and a little jitter, as a GPS altimeter reads. Summed up,
     that wobble inflates the climb; the case puts it next to TomTom's.
   - Heart rate from effort. */

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TRAILS, decodeTrail } from './hike-trails.mjs';

const OUT = fileURLToPath(new URL('../public/activities/', import.meta.url));

/* The hut each trail was routed through (Search API positions); a
   `stop.at: 'via'` breaks at the trail vertex nearest it. */
const HUTS = {
  fuji: [138.7388, 35.3691],        // Tomoe-kan, 8th station
  paine: [-72.9106, -50.9572],      // Refugio Chileno
  kinabalu: [116.5658, 6.0590],     // Laban Rata
};
const RECORD_EVERY_S = 10;

const SPECS = {
  fuji: {
    file: 'hike-fuji-yoshida.gpx', seed: 7,
    // 06:00 JST
    start: '2025-08-09T21:00:00Z',
    fitness: 0.78,
    stops: [{ at: 0.42, min: 12, label: '7th station' }, { at: 'via', min: 25 }],
    desc: 'Fuji Subaru Line 5th Station to the crater rim on the Yoshida trail, with a long break at Tomoe-kan on the 8th station.',
  },
  paine: {
    file: 'hike-paine-base-torres.gpx', seed: 11,
    // 08:30 in Chilean summer (UTC−3)
    start: '2025-01-18T11:30:00Z',
    fitness: 0.9,
    stops: [{ at: 'via', min: 30 }, { at: 0.86, min: 6 }],
    desc: 'Refugio Central up the Ascencio valley to the Base Torres lookout, with lunch at Refugio Chileno.',
  },
  kinabalu: {
    file: 'hike-kinabalu-summit.gpx', seed: 23,
    // 08:15 MYT (UTC+8) on day one
    start: '2025-03-14T00:15:00Z',
    fitness: 0.8,
    // Overnight at Laban Rata: arrive mid-afternoon, leave at 02:30.
    stops: [{ at: 0.33, min: 8 }, { at: 'via', overnightUntil: '2025-03-14T18:30:00Z' }],
    desc: 'Timpohon Gate to Laban Rata on day one, then the pre-dawn push to Low\'s Peak on day two.',
  },
};

/* Small seeded PRNG + Gaussian. */
function rng(seed) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u());
  return { u, g };
}

const R = 6371000, rad = d => d * Math.PI / 180;
const hav = (a, b) => {
  const dLa = rad(b[1] - a[1]), dLo = rad(b[0] - a[0]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/* Resample the trail every `step` metres: [lng, lat, ele, dist]. */
function densify(pts, step = 5) {
  const out = [[...pts[0], 0]];
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], seg = hav(a, b);
    const n = Math.max(1, Math.round(seg / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, d + seg * t]);
    }
    d += seg;
  }
  return out;
}

function nearestIndex(line, p) {
  let best = 0, bd = Infinity;
  line.forEach((q, i) => { const d = hav(q, p); if (d < bd) { bd = d; best = i; } });
  return best;
}

function build(key) {
  const spec = SPECS[key];
  const trail = TRAILS[key];
  const raw = decodeTrail(trail.poly);
  const line = densify(raw);
  const total = line.at(-1)[3];
  const { u, g } = rng(spec.seed);

  // Grade over ±25 m, from the true elevation.
  const grade = line.map((p, i) => {
    let a = i, b = i;
    while (a > 0 && p[3] - line[a][3] < 25) a--;
    while (b < line.length - 1 && line[b][3] - p[3] < 25) b++;
    const dd = line[b][3] - line[a][3];
    return dd > 0 ? (line[b][2] - line[a][2]) / dd : 0;
  });

  // Stops as indices along the line.
  const stops = spec.stops.map(s => ({
    ...s,
    idx: s.at === 'via' ? nearestIndex(line, HUTS[key]) : Math.round(s.at * (line.length - 1)),
  })).sort((a, b) => a.idx - b.idx);

  // Walk: elapsed seconds at each line index.
  const tAt = new Float64Array(line.length);
  let t = 0;
  for (let i = 1; i < line.length; i++) {
    const seg = line[i][3] - line[i - 1][3];
    const alt = line[i][2];
    const thin = alt > 2500 ? Math.max(0.6, 1 - (alt - 2500) / 4500) : 1;
    const wobble = 1 + 0.08 * Math.sin(i / 37) + 0.04 * g();
    const kmh = 6 * Math.exp(-3.5 * Math.abs(grade[i] + 0.05)) * spec.fitness * thin * wobble;
    t += seg / (Math.max(0.6, kmh) / 3.6);
    tAt[i] = t;
  }

  const startMs = Date.parse(spec.start);
  const pts = [];
  let gpsE = 0, gpsN = 0, altDrift = 0, hr = 92;
  let clock = startMs;           // wall clock, ms
  let walked = 0;                // walking seconds consumed
  let stopIdx = 0;

  const record = (p, moving, effort) => {
    gpsE = gpsE * 0.92 + g() * 0.9;
    gpsN = gpsN * 0.92 + g() * 0.9;
    altDrift = altDrift * 0.996 + g() * 0.45;
    const target = moving ? 105 + 70 * effort : 88;
    hr += (target - hr) * 0.12 + g() * 1.5;
    const mPerDegLat = 111320, mPerDegLng = 111320 * Math.cos(rad(p[1]));
    pts.push({
      lat: p[1] + gpsN / mPerDegLat,
      lng: p[0] + gpsE / mPerDegLng,
      ele: p[2] + altDrift + g() * 0.9,
      time: new Date(clock),
      hr: Math.round(hr),
    });
  };

  let i = 0;
  while (i < line.length - 1) {
    // Take any stop we've reached.
    const stop = stops[stopIdx];
    if (stop && i >= stop.idx) {
      const p = line[i];
      const until = stop.overnightUntil ? Date.parse(stop.overnightUntil) : clock + stop.min * 60000;
      if (stop.overnightUntil) {
        // Arrive, rest a few minutes on the clock, stop recording, resume at dawn.
        for (let k = 0; k < 30; k++) { clock += RECORD_EVERY_S * 1000; record(p, false, 0); }
        clock = until;
      } else {
        while (clock < until) { clock += RECORD_EVERY_S * 1000; record(p, false, 0); }
      }
      stopIdx++;
      continue;
    }
    // Advance RECORD_EVERY_S seconds of walking.
    walked += RECORD_EVERY_S;
    clock += RECORD_EVERY_S * 1000;
    while (i < line.length - 1 && tAt[i + 1] <= walked) i++;
    const effort = Math.max(0, Math.min(1, (grade[i] + 0.05) * 3.5));
    record(line[i], true, effort);
  }

  const date = new Date(startMs).toISOString().slice(0, 10);
  const trk = pts.map(p =>
    `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}"><ele>${p.ele.toFixed(1)}</ele><time>${p.time.toISOString().replace('.000', '')}</time>` +
    `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${p.hr}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`
  ).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TomTom Orbis demo"
     xmlns="http://www.topografix.com/GPX/1/1"
     xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata>
    <name>${trail.name}</name>
    <desc>Sample hiking recording for the Hike tracker demo. ${spec.desc} The track follows a footpath on the TomTom Orbis map; timing, GPS error, device altitude and heart rate are simulated. Recorded ${date}, one fix every ${RECORD_EVERY_S} s.</desc>
  </metadata>
  <trk>
    <name>${trail.name}</name>
    <type>hiking</type>
    <trkseg>
${trk}
    </trkseg>
  </trk>
</gpx>
`;
  writeFileSync(OUT + spec.file, xml);
  const hours = (pts.at(-1).time - pts[0].time) / 3600000;
  console.log(`${spec.file}: ${pts.length} fixes, ${(total / 1000).toFixed(2)} km, ${hours.toFixed(1)} h on the clock`);
}

for (const key of Object.keys(SPECS)) build(key);
