/* POI enrichment from open data, layered on top of TomTom Search.

   TomTom gives the record (address, phone, hours). This adds what it
   doesn't carry yet, from sources anyone can use:

     Wikidata + Wikimedia Commons  a photo (with author and licence) and the
                                   Wikipedia lead (whole sentences), for the places that
                                   have an item — landmarks, museums, stations.
     OpenStreetMap (Overpass)      description, cuisine, wheelchair access,
                                   and website / phone as a fallback.
                                   Off by default — see OSM_LIVE.

   Measured on Amsterdam centre: Wikidata matched 11% of everyday POIs
   (all the landmarks, none of the cafés, shops or hotels); OSM tags fill
   40–75% of website / hours, 48% of cuisine, 33–48% of wheelchair. Photos
   for the long tail need a partner source — see the cascade in `enrichPoi`.

   Every lookup is best-effort: a slow or failing source is skipped, never
   an error in the card. Results are cached per place for the session.

   CC BY / BY-SA photos must show author and licence next to them; the
   caller renders `photo.author`, `photo.licence` and the two links. */

/* OSM tags (description, cuisine, wheelchair, website, phone) are off by
   default. The public Overpass servers are for light, human use: they were
   at capacity (502) most of the time we tried, and banned this machine
   after a ~4,800-POI coverage probe. For a live demo, point OVERPASS at a
   self-hosted instance, or precompute the tags per city, then flip this. */
const OSM_LIVE = false;

const TIMEOUT_MS = 6000;
const MATCH_RADIUS_M = 120;   // a Wikidata item farther than this isn't the same place
const OSM_RADIUS_M = 40;
const MIN_SCORE = 0.6;        // share of the POI's own words found in the candidate's name
const MIN_FIT = 0.5;          // …and the name must be mostly the POI's: "Sarajevo" is not "USD Bosna Sarajevo"
const PHOTO_WIDTH = 480;
const MAX_PHOTOS = 5;         // the carousel never needs more up front      // popup hero at 2× on a ~320px card

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const LANGS = ['en', 'nl', 'de', 'fr', 'es', 'pt', 'it', 'mul'];
const cache = new Map();

async function getJson(url, init = {}, signal) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  signal?.addEventListener('abort', () => ctl.abort(), { once: true });
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) throw new Error(`${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

/* ── Name matching ─────────────────────────────────────────────────────
   `score`: share of the POI's words found in the candidate's name, so a
   street in the POI name can't match the street's own item. `fit`
   (Jaccard) breaks ties toward the fuller match. */
const STOP = new Set(['the', 'de', 'het', 'een', 'van', 'der', 'den', 'la', 'le', 'les', 'el', 'of', 'and', 'en', 'und']);
const tokens = s => new Set(String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(t => t && !STOP.has(t)));
function nameScore(poi, name) {
  const A = tokens(poi), B = tokens(name);
  if (!A.size || !B.size) return { score: 0, fit: 0 };
  let hit = 0; for (const t of A) if (B.has(t)) hit++;
  return { score: hit / A.size, fit: hit / (A.size + B.size - hit) };
}
function best(poiName, cands, namesOf) {
  let pick = null;
  for (const c of cands) {
    let top = { score: 0, fit: 0 };
    for (const n of namesOf(c)) {
      const s = nameScore(poiName, n);
      if (s.score > top.score || (s.score === top.score && s.fit > top.fit)) top = s;
    }
    if (top.score < MIN_SCORE || top.fit < MIN_FIT) continue;
    // Same name twice (the monument and a shop called after it): the one
    // with a photo or an article is the place people mean, then the nearer.
    const rich = (c.images?.size || 0) + (c.wpTitle ? 1 : 0);
    const pickRich = (pick?.c.images?.size || 0) + (pick?.c.wpTitle ? 1 : 0);
    if (!pick || top.score > pick.score || (top.score === pick.score && (top.fit > pick.fit
        || (top.fit === pick.fit && (rich > pickRich || (rich === pickRich && c.dist < pick.c.dist)))))) {
      pick = { ...top, c };
    }
  }
  return pick?.c || null;
}

/* ── Wikidata → Commons ────────────────────────────────────────────── */
async function wikidata(name, [lon, lat], signal) {
  const q = `SELECT ?item ?image ?dist ?name ?wpTitle WHERE {
    SERVICE wikibase:around {
      ?item wdt:P625 ?loc .
      bd:serviceParam wikibase:center "Point(${lon} ${lat})"^^geo:wktLiteral ;
                      wikibase:radius "${MATCH_RADIUS_M / 1000}" ;
                      wikibase:distance ?dist .
    }
    ?item rdfs:label|skos:altLabel ?name . FILTER(LANG(?name) IN (${LANGS.map(l => `"${l}"`).join(',')}))
    OPTIONAL { ?item wdt:P18|wdt:P3451 ?image }  # image, nighttime view
    OPTIONAL { ?wp schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?wpTitle }
  } ORDER BY ?dist LIMIT 1500`;   // nearest first, so a crowded block never cuts off the place itself
  const d = await getJson(
    `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`,
    { headers: { Accept: 'application/sparql-results+json' } }, signal);
  const items = new Map();
  for (const b of d.results.bindings) {
    const id = b.item.value.split('/').pop();
    const it = items.get(id) || { id, dist: Number(b.dist.value) * 1000, names: new Set(), images: new Set() };
    it.names.add(b.name.value);
    if (b.image) it.images.add(b.image.value);
    if (b.wpTitle) it.wpTitle = b.wpTitle.value;
    items.set(id, it);
  }
  const m = best(name, [...items.values()], c => c.names);
  if (!m) return null;
  const out = { id: m.id, about: m.wpTitle ? await wikipedia(m.wpTitle, signal).catch(() => null) : null };
  const files = [...m.images].map(u => decodeURIComponent(u.split('/Special:FilePath/')[1] || '').replace(/_/g, ' '));
  out.photos = await commonsPhotos(files, signal);
  return out;
}

/* Wikipedia lead, cut at a sentence boundary so it never ends mid-thought:
   as many whole sentences as fit in ABOUT_MAX characters (at least one). */
const ABOUT_MAX = 260;
async function wikipedia(title, signal) {
  const d = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, {}, signal);
  if (!d.extract || d.type === 'disambiguation') return null;
  // Split where a full stop is followed by a space and a capital — a
  // decimal ("829.8 m") or an abbreviation ("U.S.") never has that shape.
  const sentences = d.extract.split(/(?<=[.!?])\s+(?=[A-Z"'(])/);
  let text = '';
  for (const s of sentences) {
    if (text && (text + ' ' + s).length > ABOUT_MAX) break;
    text += (text ? ' ' : '') + s;
  }
  return { text: text.trim(), url: d.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}` };
}

const stripHtml = s => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// Commons "Artist" is free HTML — often a profile link plus a paragraph of
// notes. The name is the first link's text, else the plain text.
const artistName = html => (String(html ?? '').match(/<a\b[^>]*>([^<]+)<\/a>/)?.[1] || stripHtml(html) || '').trim().slice(0, 40) || null;
async function commonsPhotos(files, signal) {
  files = [...new Set(files.filter(Boolean))].slice(0, MAX_PHOTOS);
  if (!files.length) return [];
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  for (const [k, v] of Object.entries({
    action: 'query', format: 'json', origin: '*', prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: PHOTO_WIDTH,
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl', titles: files.map(f => `File:${f.replace(/^File:/, '')}`).join('|'),
  })) url.searchParams.set(k, v);
  const d = await getJson(url, {}, signal);
  const norm = Object.fromEntries((d.query?.normalized || []).map(n => [n.to, n.from]));
  const byTitle = {};
  for (const p of Object.values(d.query?.pages || {})) {
    const ii = p.imageinfo?.[0]; if (!ii?.thumburl) continue;
    const m = ii.extmetadata || {};
    byTitle[norm[p.title] || p.title] = {
      src: ii.thumburl, page: ii.descriptionurl, source: 'Wikimedia Commons',
      author: artistName(m.Artist?.value),
      licence: stripHtml(m.LicenseShortName?.value) || null, licenceUrl: m.LicenseUrl?.value || null,
    };
  }
  // Keep the order the sources gave (main image first).
  return files.map(f => byTitle[`File:${f.replace(/^File:/, '')}`]).filter(Boolean);
}

/* ── OpenStreetMap ─────────────────────────────────────────────────── */
async function osm(name, [lon, lat], signal) {
  const q = `[out:json][timeout:8];nwr(around:${OSM_RADIUS_M},${lat},${lon})[name];out tags center;`;
  const init = { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(q)}` };
  // The public instance sheds load with 502s; a mirror takes over.
  const d = await getJson(OVERPASS[0], init, signal).catch(() => getJson(OVERPASS[1], init, signal));
  const m = best(name, (d.elements || []).map(e => ({ tags: e.tags, dist: 0 })), c => [c.tags.name, c.tags['name:en'], c.tags.brand].filter(Boolean));
  if (!m) return null;
  const t = m.tags;
  const out = {
    description: t['description:en'] || t.description || null,
    cuisine: t.cuisine ? t.cuisine.split(';').map(s => s.trim().replace(/_/g, ' ')).slice(0, 3).join(', ') : null,
    wheelchair: ['yes', 'limited', 'no'].includes(t.wheelchair) ? t.wheelchair : null,
    website: t.website || t['contact:website'] || null,
    phone: t.phone || t['contact:phone'] || null,
    commons: /^File:/.test(t.wikimedia_commons || '') ? t.wikimedia_commons : null,
  };
  return Object.values(out).some(Boolean) ? out : null;
}

/** Look up open data for one POI. Never throws; resolves to
 *  `{ photos[], description, cuisine, wheelchair, website, phone }` with only
 *  the fields that were found (possibly `{}`). */
export async function enrichPoi({ name, position, signal }) {
  const key = `${position[0].toFixed(5)}_${position[1].toFixed(5)}_${name}`;
  if (cache.has(key)) return cache.get(key);
  const run = (async () => {
    const [wd, om] = await Promise.all([
      wikidata(name, position, signal).catch(() => null),
      OSM_LIVE ? osm(name, position, signal).catch(() => null) : null,
    ]);
    let photos = wd?.photos || [];
    // OSM tagged a Commons file on the place itself — as exact as a match gets.
    if (!photos.length && om?.commons) photos = await commonsPhotos([om.commons], signal).catch(() => []);
    const out = {
      photos: photos.length ? photos : null,
      description: om?.description || wd?.about?.text || null,
      descriptionSource: om?.description ? null : wd?.about ? { name: 'Wikipedia', url: wd.about.url } : null,
      cuisine: om?.cuisine || null,
      wheelchair: om?.wheelchair || null,
      website: om?.website || null,
      phone: om?.phone || null,
    };
    if (!out.description) out.descriptionSource = null;
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
  })();
  cache.set(key, run);
  run.then(r => { if (signal?.aborted) cache.delete(key); return r; });
  return run;
}
