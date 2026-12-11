/* Discover Places — click the base-style POIs themselves, no overlay.
   Hover changes the cursor, click resolves the POI to a real record via
   the TomTom Search API so the popup shows everything TomTom knows:
   address, category, phone, website, weekly opening hours and brand. */

import { infoCard, photoCarousel, bindCarousel } from '../../render/popup.js';
import { enrichPoi } from '../../map/enrich.js';
import { geocode, poiSearch, reverseGeocode } from '../../map/services.js';
import { paramFor, setDynamicOptions } from '../../state.js';
import { onceSettled } from '../../map/settled.js';
import { city3DLook } from '../_shared.js';

/* Pretty labels for the TomTom POI group property. The keys are the
   exact strings that appear on the `group` attribute of every base-style
   POI vector tile feature. */
const GROUP_LABELS = {
  business:      'Business',
  eat_and_drink: 'Eat & Drink',
  shopping:      'Shopping',
  transport:     'Transport',
  lodging:       'Lodging',
  cultural:      'Culture',
  outdoor:       'Outdoor',
  leisure:       'Leisure',
  healthcare:    'Healthcare',
  education:     'Education',
  finance:       'Finance',
  sport:         'Sport',
  religion:      'Religion',
  public:        'Public',
  driving:       'Driving',
  parking:       'Parking',
  protected:     'Protected',
};

/* Cache of the anchor we last framed per use case — so when the scene
   reruns because the user toggled a category chip, we DON'T fly back
   to the anchor and lose the pan/zoom the user was exploring. The
   anchor recenter still fires when the anchor input itself changes. */
const lastFramedAnchor = new Map();

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/* The two base-style POI symbol layers, in paint order. */
const POI_LAYERS = ['POI', 'POI - Micro'];

/* Why POIs only appear once you zoom in, and how we pull them earlier.

   It is NOT a layer minzoom — the `POI` layer starts at z6. The gating
   lives in the last clause of the style's own filter, a declutter ramp:

     display_class(adjusted) <= zoom - 1

   `display_class` is TomTom's importance rank (low = landmark, high =
   corner shop), nudged by brand / popularity / group. So at z12 only
   ranks ≤ 11 survive and the long tail joins level by level.

   Rewriting the right-hand side moves the ramp. We run it LEAD levels
   ahead of the default, but capped at rank RANK_CAP:

     max(zoom - 1, min(zoom + LEAD, RANK_CAP))

   so the lead only applies while it's pulling the ramp forward, and from
   the zoom where the default catches up (z16) the style's own behaviour
   takes over untouched. That matters: measured on real Paris tiles, a
   flat +LEAD everywhere would put 551 of the 609 POIs in a central z16
   tile into symbol placement — a carpet of icons. With the cap, z12 goes
   from 7 visible POIs to all 21 the tile carries, z15 from 21 to 96, and
   z16+ stays exactly as TomTom designed it.

   The ranking itself is untouched, so the map still leads with the
   important places; we only stop the long tail from being held back. */
const POI_ZOOM_LEAD = 3;
const POI_RANK_CAP  = 15;

/* Rewrite the ramp's zoom term. That clause is the only place these
   filters use `["-"|"+", ["zoom"], <number>]` — everything else compares
   properties — so it's an unambiguous hook. Returns a fresh expression;
   the style's own filter object is never mutated. */
function leadPoiZoomRamp(node) {
  if (!Array.isArray(node)) return node;
  const isZoomTerm = (node[0] === '-' || node[0] === '+')
    && Array.isArray(node[1]) && node[1][0] === 'zoom'
    && node.length === 3 && typeof node[2] === 'number';
  if (isZoomTerm) {
    return ['max',
      node,                                                  // the style's own ramp
      ['min', ['+', ['zoom'], POI_ZOOM_LEAD], POI_RANK_CAP],  // our lead, capped
    ];
  }
  return node.map(leadPoiZoomRamp);
}

// True if a queried feature belongs to a base-style POI layer.
function isPoiFeature(f) {
  const layerId = f.layer?.id || '';
  const srcLayer = f.sourceLayer || f.layer?.['source-layer'] || '';
  if (!/poi|place/i.test(layerId) && !/poi|place/i.test(srcLayer)) return false;
  return Boolean(featureName(f));
}

function featureName(f) {
  const p = f.properties || {};
  // English first, exactly as the basemap labels it (coalesce(name_en, name)).
  return p.name_en || p['name:en'] || p.name_int || p['name:latin'] || p.name || null;
}

function featureCategory(f) {
  const p = f.properties || {};
  const raw = p.category || p.subclass || p.class || p.type || '';
  if (!raw) return 'Point of interest';
  return String(raw).replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function featurePosition(f, fallback) {
  const g = f.geometry;
  if (g?.type === 'Point') return g.coordinates;
  return fallback;
}

/* Scale a base-style `icon-size` value by `k`, preserving its shape. The
   POI layers express size as a zoom `interpolate` (e.g. 0.42→0.84) — a
   zoom expression must stay the OUTERMOST expression for the property, so
   we can't wrap it in `["*", …]`. Instead we deep-copy and multiply each
   output stop, keeping the interpolation curve intact. Falls back sanely
   for a plain number or an unrecognised expression. */
function scaleIconSize(expr, k) {
  if (typeof expr === 'number') return expr * k;
  if (!Array.isArray(expr) || expr[0] !== 'interpolate') return expr;
  const out = expr.slice();
  // ["interpolate", interp, input, in0, OUT0, in1, OUT1, …] — outputs at 4,6,…
  for (let i = 4; i < out.length; i += 2) {
    if (typeof out[i] === 'number') out[i] = out[i] * k;
  }
  return out;
}

/* Group TomTom's per-day `timeRanges` into compressed day-range bands —
   contiguous days that share the same opening/closing time fold into a
   single entry. Returns the array of `{ range, slot }` so the caller
   decides whether to render it inline or stacked. */
function groupedHours(openingHours) {
  if (!openingHours?.timeRanges?.length) return [];
  const byDay = new Map();
  for (const r of openingHours.timeRanges) {
    const d = r.startTime?.date;
    if (!d) continue;
    const dow = new Date(d).getDay() || 7;
    const slot = `${String(r.startTime.hour).padStart(2, '0')}:${String(r.startTime.minute).padStart(2, '0')}–${String(r.endTime.hour).padStart(2, '0')}:${String(r.endTime.minute).padStart(2, '0')}`;
    if (!byDay.has(dow)) byDay.set(dow, slot);
  }
  if (byDay.size === 0) return [];
  const out = [];
  let runStart = null, runEnd = null, runSlot = null;
  const flush = () => {
    if (runStart == null) return;
    const range = runStart === runEnd ? DAYS[runStart - 1] : `${DAYS[runStart - 1]}–${DAYS[runEnd - 1]}`;
    out.push({ range, slot: runSlot, from: runStart, to: runEnd });
  };
  for (let d = 1; d <= 7; d++) {
    const slot = byDay.get(d);
    if (slot && slot === runSlot) runEnd = d;
    else {
      flush();
      if (slot) { runStart = d; runEnd = d; runSlot = slot; }
      else      { runStart = null; runEnd = null; runSlot = null; }
    }
  }
  flush();
  return out;
}

/* One-line status: "Open · closes 22:30" / "Closed · opens Tue 09:30".
   Null when hours are unknown. */
function openStatus(openingHours) {
  if (!openingHours?.timeRanges?.length) return null;
  const now = new Date();
  const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  let nextStart = null;
  for (const r of openingHours.timeRanges) {
    if (!r.startTime?.date || !r.endTime?.date) continue;
    const st = new Date(r.startTime.date); st.setHours(r.startTime.hour, r.startTime.minute, 0, 0);
    const en = new Date(r.endTime.date);   en.setHours(r.endTime.hour, r.endTime.minute, 0, 0);
    if (now >= st && now <= en) return { open: true, text: `Open · closes ${hm(en)}` };
    if (st > now && (!nextStart || st < nextStart)) nextStart = st;
  }
  if (!nextStart) return { open: false, text: 'Closed' };
  const sameDay = nextStart.toDateString() === now.toDateString();
  return { open: false, text: `Closed · opens ${sameDay ? '' : DAYS[(nextStart.getDay() || 7) - 1] + ' '}${hm(nextStart)}` };
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));

/* Build the rich popup HTML from a TomTom POI record + the base-style
   feature it was matched against. The base feature wins for the headline
   (it's what the user clicked), the Search record fills in everything
   else. Hours render as a stacked block (one day-range per line) so
   POIs with varied weekly schedules stay scannable; phone/website
   become real tel: / https: links. */
function richCard({ accent, baseName, baseCat, address, poi, extra = {} }) {
  const hours  = groupedHours(poi?.openingHours);
  const status = openStatus(poi?.openingHours);
  const brand  = poi?.brands?.[0];

  // Lead with the category as a tag (it replaces the old eyebrow — the
  // establishment's type is the most useful at-a-glance descriptor).
  // Open / Closed render as neutral high-contrast pills with a coloured
  // status dot rather than a same-hue tinted pill: amber/green text on a
  // tint of itself fails WCAG AA badly (~1.2–1.9:1), whereas dark text on
  // the neutral surface clears it comfortably and the dot still carries
  // the status colour. Green = open, coral (--c-negative, not TomTom red)
  // = closed.
  const pills = [{ text: baseCat, tone: 'neutral' }];
  // Brand only when it adds information beyond the name — chains repeat
  // the title ("Starbucks" branded "Starbucks"), so that pill is just
  // noise. Keep it for the rare case where the brand differs (e.g. a
  // venue operated under a parent brand).
  const nameLc = (baseName || '').toLowerCase();
  if (brand && !nameLc.includes(brand.toLowerCase())) {
    pills.push({ text: brand, tone: 'info' });
  }

  /* Order, top to bottom: photo, title, tag, blurb — all fixed — then the
     scrollable body: address, Hours (open / closed merged in), then one row each for phone, website and extras. `extra.photos` is set only when a photo was found. */
  // No placeholder: the card opens at the size it will keep, and grows by the
  // photo's height only if a photo turns up.
  const top = extra.photos?.length ? photoCarousel(extra.photos, baseName) : '';
  const blocks = [];
  if (extra.description) {
    const src = extra.descriptionSource;
    blocks.push(`<div class="pop-desc">${esc(extra.description)}${src ? ` <a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)}</a>` : ''}</div>`);
  }

  /* Every row leads with an icon instead of a text label; the value sits
     to its right, left-aligned. The label stays as aria-label / title. */
  const ICONS = {
    pin:    '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
    clock:  '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    phone:  '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
    globe:  '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z"/>',
    food:   '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/>',
    access: '<circle cx="16" cy="4" r="1"/><path d="m18 19 1-7-6 1M5 8l3-3 5.5 3-2.36 3.5M4.24 14.5a5 5 0 0 0 6.88 6M13.76 17.5a5 5 0 0 0-6.88-6"/>',
  };
  const ico = (key, label) => `<span class="pop-ico" role="img" aria-label="${esc(label)}" title="${esc(label)}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[key]}</svg></span>`;
  const row = (key, label, v) => `<div class="pop-row pop-row-ico">${ico(key, label)}<span class="pop-v">${v && typeof v === 'object' ? v.html : esc(v)}</span></div>`;
  const body = [];
  if (address) body.push(row('pin', 'Address', address));

  // Hours: open / closed on the summary line, the schedule unfolds.
  const statusHtml = status
    ? `<span class="pop-status"><span class="pop-status-dot" style="background:${status.open ? 'var(--c-positive)' : 'var(--c-negative)'}"></span>${esc(status.text)}</span>` : '';
  if (hours.length) {
    const lines = hours.map(h =>
      `<div class="pop-hours-line"><span class="pop-hours-day">${esc(h.range)}</span><span class="pop-hours-slot">${esc(h.slot)}</span></div>`
    ).join('');
    body.push(`<details class="pop-fold"><summary>${ico('clock', 'Hours')}<span class="pop-fold-hint">${statusHtml}</span></summary><div class="pop-hours">${lines}</div></details>`);
  } else if (statusHtml) {
    body.push(row('clock', 'Hours', { html: statusHtml }));
  }

  const phone = poi?.phone || extra.phone, url = poi?.url || extra.website;
  if (phone) {
    const tel = phone.replace(/[^+\d]/g, '');
    body.push(row('phone', 'Phone', { html: `<a class="pop-link" href="tel:${esc(tel)}">${esc(phone)}</a>` }));
  }
  if (url) {
    const href = /^https?:\/\//.test(url) ? url : `https://${url}`;
    const label = url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
    body.push(row('globe', 'Website', { html: `<a class="pop-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` }));
  }
  if (extra.cuisine) body.push(row('food', 'Cuisine', extra.cuisine));
  if (extra.wheelchair) body.push(row('access', 'Wheelchair access', { yes: 'Accessible', limited: 'Partly accessible', no: 'Not accessible' }[extra.wheelchair]));

  return infoCard({
    accent,
    top,
    title: baseName,
    pills,
    blocks,
    scroll: `<div class="pop-rows">${body.join('')}</div>`,
    footer: (poi ? 'Live · TomTom POI Search' : 'Base-map POI · TomTom Reverse Geocoding')
      + (extra.photos?.length || extra.description ? ' · Open data: Wikidata, Commons, Wikipedia' : ''),
  });
}

export default async function poi(ctx, uc) {
  const accent = ctx.caseColor(uc);
  const anchorQuery = paramFor(uc, 'anchor');

  /* Global search — anchor can be any address worldwide. */
  const anchorHit = (await geocode({ query: anchorQuery, limit: 1 }))[0];
  if (ctx.cancelled) return;
  const center = anchorHit?.position || [2.2945, 48.8584]; // Eiffel Tower fallback

  // The standard basemap ships the `3D - Building` extrusion layer
   // with `visibility: 'none'`. Flip it on for this case so the tilt
   // and zoom actually pay off — buildings get height (from the
   // `height` property in the buildings source-layer) and read as
   // shaded volumes instead of flat footprints.
  if (ctx.ml.getLayer('3D - Building')) {
    ctx.ml.setLayoutProperty('3D - Building', 'visibility', 'visible');
  }

  /* Here the map itself is what you explore, so it gets the full 3D city:
     the plugin's Buildings3D takes over that extrusion layer (facades,
     shadows, lit windows at night) and GLSurfaces textures the ground and
     plants trees. The style's buildings above stay as the fallback in 2D.
     Both stand under the POI labels, so every POI stays clickable.

     Rivers and canals count as enclosed water, whose ripples the plugin
     keeps at 0.3 of the open sea's; a city anchor is mostly river, so we
     raise them and the wind for water that visibly moves.

     On dark, the preset's walls (hsl 210 9% 17%) melt into the night
     ground. They go a neutral mid grey (a blue-grey still read as black
     around downtown Dubai's towers), with roofs lighter still to outline
     every block from above. A strong, low moon separates the lit faces
     from the shaded ones and casts long, dark shadows; a sky light at
     0.55 keeps the shaded faces readable rather than black. Both lights
     are near-neutral instead of the preset's blue moon and sky (#a9bde0,
     #5a6c94), which tinted the buildings the colour of the water.

     The facades stay quiet in both themes, so the POIs are what stands
     out: the window grid and the glass reflections at about half the
     presets' strength, and on dark fewer, dimmer lit windows than the
     preset's (0.2 of them at 0.3, against 0.3 at 0.35).

     The light is pinned to the screen, so it turns with the camera: rotate
     the map and the shadows sweep across the streets while the lit faces
     change. On light it comes from the screen's upper left, higher in the
     sky. On dark it comes from behind the viewer, the lower left: from the
     upper left, every face turned to the camera stood in its own shade, so
     a city of towers was all back-lit, and its shadows now fall away up
     the screen. The renderers leave their own light direction and
     altitude unset so they follow it. */
  /* No 3D trees here. GLSurfaces' trees made the map flicker while zooming
     (isolated by turning each surface off in turn: water, glint, wind and
     roads were fine, trees alone caused it). Water, land and roads keep
     their textures. */
  const look = city3DLook();
  look.surfaces = { ...look.surfaces, trees: { visible: false } };
  ctx.enableCity3D(look);

  // Tilted, zoomed-in framing so the base-style 3D buildings show their
  // extrusion and the user can immediately see clickable POI labels.
  // Skip the camera move when the scene reruns for the SAME anchor —
  // a category toggle shouldn't yank the user back from wherever they
  // panned. New anchor (or first open) still frames as usual. We still
  // record the home target via markHome so the map's recenter button
  // can fly back to the anchor on demand.
  // 15.4 (not a round 15): the base-style 3D buildings fade in right
  // around z15, so resting exactly at 15 catches them mid-pop / half-
  // faded. Nudging slightly past the threshold lands on fully-formed
  // extrusions without zooming in much further.
  const homeCam = { center, zoom: 15.4, pitch: 45, bearing: -18 };
  if (lastFramedAnchor.get(uc.id) !== anchorQuery) {
    ctx.setView({ ...homeCam, animate: true });
    lastFramedAnchor.set(uc.id, anchorQuery);
  } else {
    ctx.markHome(homeCam);
  }

  /* --- POI visibility base filter --------------------------------- */
  /* Per-layer record of { base, applied }: `base` is the style's filter
     with the reveal ramp pulled forward, `applied` is the exact
     expression we last handed to MapLibre. Comparing the live filter
     against `applied` tells us whether we're looking at our own work
     (reuse `base`) or at a filter that came from somewhere else — a
     basemap swap rebuilds the layers from the new style, and re-deriving
     then is what keeps us from wrapping an already-wrapped ramp, or
     caching a filter that belongs to a style that's no longer loaded. */
  const filterStore = ctx.ml.__poiFilters ??= new Map();
  const poiBaseFilter = (layerId) => {
    const live = ctx.ml.getFilter(layerId);
    const rec = filterStore.get(layerId);
    if (rec && JSON.stringify(live) === JSON.stringify(rec.applied)) return rec.base;
    const base = leadPoiZoomRamp(live);
    filterStore.set(layerId, { base, applied: null });
    return base;
  };
  const setPoiFilter = (layerId, filter) => {
    ctx.ml.setFilter(layerId, filter);
    const rec = filterStore.get(layerId);
    if (rec) rec.applied = filter;
  };

  /* --- Category filter (chip rail in Configure) -------------------- */
  // Apply the current selection to both POI vector layers. The base
  // style filter already constrains by `group`, so we tack on an `in`
  // filter at the end (preserves zoom-based visibility rules).
  const applyCategoryFilter = (selected) => {
    for (const layerId of POI_LAYERS) {
      if (!ctx.ml.getLayer(layerId)) continue;
      const base = poiBaseFilter(layerId);
      const next = selected.length
        ? ['all', base, ['in', ['get', 'group'], ['literal', selected]]]
        : ['all', base, ['==', ['get', 'group'], '__none__']]; // hide all
      setPoiFilter(layerId, next);
    }
  };

  /* No category selection yet (undefined = "all on") still gets the
     earlier reveal ramp — the bias is about zoom, not about categories. */
  const applyPoiBase = () => {
    for (const layerId of POI_LAYERS) {
      if (!ctx.ml.getLayer(layerId)) continue;
      setPoiFilter(layerId, poiBaseFilter(layerId));
    }
  };

  const userPick = paramFor(uc, 'categories');
  if (Array.isArray(userPick)) applyCategoryFilter(userPick); else applyPoiBase();
  // Repopulate the chip rail with the categories present in the loaded
  // POI vector tiles. We read from the SOURCE (not rendered) so our own
  // category filter doesn't shrink the available chip set — a user who
  // toggles "Eat & Drink" off must still see the chip to toggle it back
  // on. Accumulate across pans so chips don't flicker in/out.
  const seenGroups = new Set();
  const refreshChips = () => {
    if (ctx.cancelled) return;
    const feats = ctx.ml.querySourceFeatures('vectorTiles', { sourceLayer: 'poi' });
    for (const f of feats) {
      const g = f.properties?.group;
      if (g && GROUP_LABELS[g]) seenGroups.add(g);
    }
    const options = [...seenGroups]
      .sort((a, b) => GROUP_LABELS[a].localeCompare(GROUP_LABELS[b]))
      .map(g => ({ value: g, label: GROUP_LABELS[g] }));
    setDynamicOptions(uc, 'categories', options);
  };

  // First populate — wait for the basemap to settle so POI tiles are
  // actually rendered (onceSettled, not `idle`: GLSurfaces keeps this map
  // redrawing, so it never goes idle). After that, refresh on every
  // pan/zoom so the chip rail tracks "what's visible right now".
  let chipDebounce;
  const scheduleChipRefresh = () => {
    clearTimeout(chipDebounce);
    chipDebounce = setTimeout(refreshChips, 250);
  };
  ctx.onTeardown(onceSettled(ctx.ml, () => {
    refreshChips();
    if (Array.isArray(userPick)) applyCategoryFilter(userPick); else applyPoiBase();
  }));
  ctx.on('moveend', scheduleChipRefresh);

  /* --- Selected-POI highlight ------------------------------------- */
  // Re-draw the clicked POI's own base-style icon at ~1.8× on a layer
  // above the basemap so the active POI stands out from its neighbours
  // while its card is open. We reuse the base `POI` layer's icon-image
  // expression verbatim, so it's always the exact same glyph — just
  // bigger. The source/layer are tracked by ctx and torn down on swap.
  const HILITE = 'poi-selected';
  const baseIconImage = ctx.ml.getLayoutProperty('POI', 'icon-image');
  const baseIconSize  = ctx.ml.getLayoutProperty('POI', 'icon-size');
  ctx.addSource(HILITE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  ctx.addLayer({
    id: HILITE,
    type: 'symbol',
    source: HILITE,
    layout: {
      'icon-image': baseIconImage,
      'icon-size': scaleIconSize(baseIconSize, 1.8),
      // Always render the highlight — it must win over the base icon it
      // sits on top of, even where labels would normally collide.
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  });
  const showHighlight = (lngLat, props) =>
    ctx.ml.getSource(HILITE)?.setData({
      type: 'Feature', geometry: { type: 'Point', coordinates: lngLat }, properties: props || {},
    });
  const clearHighlight = () =>
    ctx.ml.getSource(HILITE)?.setData({ type: 'FeatureCollection', features: [] });

  let activePopup = null;
  let lastFeatureKey = null;

  /* What a click needs for one POI, started as early as we can: the TomTom
     record (`tomtom`) and the open data (`open`) run side by side. Resting the
     pointer on a POI starts them, so by the click they are usually done and the
     card opens at once; a click on a POI nobody hovered (touch) starts them
     then. Entries are kept for LOOKUP_TTL_MS, a few at a time. */
  const LOOKUP_TTL_MS = 5 * 60_000;
  const lookups = new Map();
  const poiKey = (hit, lngLat) => `${lngLat[0].toFixed(5)}_${lngLat[1].toFixed(5)}_${featureName(hit)}`;
  function lookupFor(hit, lngLat) {
    const key = poiKey(hit, lngLat);
    const found = lookups.get(key);
    if (found && Date.now() - found.at < LOOKUP_TTL_MS) return found;
    const name = featureName(hit) || 'Unnamed POI';
    const entry = {
      at: Date.now(),
      tomtom: Promise.all([
        reverseGeocode({ point: lngLat }).catch(() => null),
        poiSearch({ query: name, center: lngLat, radius: 80, limit: 1, openingHours: true }).catch(() => []),
      ]),
      open: enrichPoi({ name, position: lngLat }),
    };
    lookups.set(key, entry);
    if (lookups.size > 24) lookups.delete(lookups.keys().next().value);
    return entry;
  }

  // Hover: pointer cursor over a POI, and a head start on its lookup once the
  // pointer has rested there for a moment (not while sweeping across the map).
  let hoverKey = null, hoverTimer = 0;
  ctx.on('mousemove', (e) => {
    const hit = ctx.ml.queryRenderedFeatures(e.point).find(isPoiFeature);
    ctx.ml.getCanvas().style.cursor = hit ? 'pointer' : '';
    if (!hit) { hoverKey = null; clearTimeout(hoverTimer); return; }
    const lngLat = featurePosition(hit, [e.lngLat.lng, e.lngLat.lat]);
    const key = poiKey(hit, lngLat);
    if (key === hoverKey) return;
    hoverKey = key;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => lookupFor(hit, lngLat), 120);
  });

  // Click: open an enriched infoCard at the POI. The base-style feature
  // gives us name+category instantly; reverseGeocode resolves the
  // address; poiSearch (scoped to the clicked POI's name within 80 m)
  // fills in phone, website and weekly hours when TomTom has them.
  /* One card per click, opened once and complete: the TomTom record and the
     open-data lookup (photo, blurb) run side by side and the card opens when
     both are in, waiting at most ENRICH_WAIT_MS for the open data. After
     that the card opens without it and never changes underneath the reader;
     a late answer is cached, so clicking the place again shows it at once.
     Until then the POI's own icon is enlarged and the shared status pill says
     what is happening — no half-built card. */
  const ENRICH_WAIT_MS = 2000;
  let clickSeq = 0;
  let pendingKey = null;
  ctx.on('click', async (e) => {
    const hit = ctx.ml.queryRenderedFeatures(e.point).find(isPoiFeature);
    if (!hit) return;

    const lngLat = featurePosition(hit, [e.lngLat.lng, e.lngLat.lat]);
    const key = poiKey(hit, lngLat);
    if (key === pendingKey || (key === lastFeatureKey && activePopup?.isOpen())) return;
    lastFeatureKey = key;
    pendingKey = key;
    const seq = ++clickSeq;

    if (activePopup) { try { activePopup.remove(); } catch {} activePopup = null; }

    const name = featureName(hit) || 'Unnamed POI';
    const cat  = featureCategory(hit);

    // Enlarge the clicked POI's own icon from the first moment. Copy the
    // feature's properties so the reused icon-image expression (which
    // reads `category` / `modality`) resolves to the same glyph.
    showHighlight(lngLat, hit.properties);
    ctx.beginLoading('Loading place…');

    const look = lookupFor(hit, lngLat);
    const [[rev, hits], extra] = await Promise.all([
      look.tomtom,
      Promise.race([look.open, new Promise(res => setTimeout(() => res({}), ENRICH_WAIT_MS))]),
    ]);
    if (seq === clickSeq) pendingKey = null;
    // Superseded by a newer click, or the case went away while we waited.
    if (ctx.cancelled || seq !== clickSeq) return;
    ctx.endLoading();

    // Created via ctx.addPopup (not `new maplibregl.Popup`) so the context
    // tracks it and tears it down on scene swap.
    const popup = ctx.addPopup(
      { closeButton: true, offset: 18 },
      lngLat,
      richCard({
        accent,
        baseName: name,
        baseCat:  cat,
        address:  rev?.address || hits[0]?.address,
        poi:      hits[0],
        extra,
      }),
    );
    activePopup = popup;
    bindCarousel(popup.getElement());
    popup.on('close', clearHighlight);
  });

}
