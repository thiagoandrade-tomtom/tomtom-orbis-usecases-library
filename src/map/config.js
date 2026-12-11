/* Single source of truth for the TomTom API key and base URLs.
   Vite exposes any var prefixed with VITE_ to client code via import.meta.env.
   Set yours in `.env` at project root (see .env.example). */

import { TomTomConfig } from '@tomtom-org/maps-sdk/core';

export const API_KEY = import.meta.env.VITE_TOMTOM_API_KEY || '';
export const API_BASE = 'https://api.tomtom.com';

export const hasKey = Boolean(API_KEY);

/* One language for everything the user reads: map labels, search results,
   addresses, POI names. TomTom otherwise answers in each region's own script
   (Arabic in the Gulf, Cyrillic in Russia…), which is correct cartography
   but unreadable for most visitors. Falls back to the local name when no
   translation exists. */
export const LANGUAGE = 'en-GB';

/* No apiVersion: since SDK 1.0 each service pins the API version it calls. */
if (hasKey) {
  TomTomConfig.instance.put({
    apiKey: API_KEY,
    commonBaseURL: API_BASE,
  });
}

/* Map-wide defaults. Idle camera frames the planet as a globe — every
   scene overrides this via setView/fitBounds to its case context.
   Longitude 15°, latitude 50° centres on central Europe (Vienna-ish);
   `pitch: 41` tilts the camera so we see the planet as a 3D sphere
   leaning back into the scene, with the continent that hosts most of
   our case contexts (Amsterdam, Paris, Berlin, London) front and
   centre. No `minZoom` clamp — earlier attempts at minZoom:4 broke
   continental fitBounds calls (multistop EV trip, delivery batch) on
   narrow viewports, where the framing legitimately needs zoom < 4. */
export const DEFAULT_VIEW = {
  center: [15, 50],
  zoom: 4,
  pitch: 41,
};

/* The globe's on-screen size follows the viewport, not the zoom, so a
   phone at zoom 4 sees a much smaller slice of the sphere than a desktop
   does — Europe fills the screen edge to edge and only a thin rim at the
   top hints that this is a planet at all. Pull the camera back on narrow
   viewports (and drop the centre a couple of degrees to balance the sky
   band the limb leaves above it) so the curved horizon and the taper on
   both sides are visible. Europe stays the hero either way. */
export const IDLE_VIEW_NARROW = {
  center: [15, 48],
  zoom: 2.9,
  pitch: 41,
};

/* Matches the 720px phone breakpoint used by panel.js and the stylesheets. */
export const NARROW_VIEWPORT_MAX = 720;

/** Idle/empty-state camera for the current viewport. Re-evaluated per call
    — the window can be resized between scene teardowns. */
export const idleView = () =>
  (typeof window !== 'undefined' && window.innerWidth <= NARROW_VIEWPORT_MAX)
    ? IDLE_VIEW_NARROW
    : DEFAULT_VIEW;

/* Symbol scale applied to every symbol layer's text-size AND icon-size
   after the style loads — equivalent to MapMaker's "Global symbol size"
   slider. 1.0 = default tile sizes; lower values shrink labels and POI
   glyphs together so dense urban maps read calmly. */
export const MAP_LABEL_SCALE = 0.7;

/* Overlay line widths — applied to anything WE draw on top of the basemap
   (routes, connectors, area outlines, faint previews). Basemap road styling
   is untouched. Doubling these scales every overlay uniformly. */
export const OVERLAY_ROUTE_CASING_WIDTH      = 28;   // wide soft glow behind a solid route
export const OVERLAY_ROUTE_LINE_WIDTH        = 10;   // the solid route line itself
export const OVERLAY_LINK_WIDTH              = 4;    // dashed connector (hub→stop, geofence edge)
export const OVERLAY_AREA_OUTLINE_WIDTH      = 3;    // polygon outline, idle
export const OVERLAY_AREA_OUTLINE_WIDTH_FOCUS = 5;   // polygon outline, selected/focused
export const OVERLAY_PATH_FAINT_WIDTH        = 6;    // per-vehicle faint preview path
