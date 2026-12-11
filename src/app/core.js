/* Layout-agnostic boot helpers, shared by every screen shell:
   Full map (main.js), Split (layouts/split.js), and any future embed.
   Nothing here knows about the surrounding chrome — it only owns the
   pieces every shell needs identically: the MapLibre worker wiring, the
   `?case=` / `?theme=` URL plumbing, the restricted-entry gate, and the
   themed attribution logo. Keeping it in one place means a fix (or a new
   URL flag) lands in every layout at once. */

import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { USE_CASES } from '../data/use-cases.js';
import { initTooltips } from '../ui/tooltip.js';

/* MapLibre 6 ships its worker as an ES module next to maplibre-gl.mjs and
   finds it from import.meta.url — which points into Vite's pre-bundled
   deps in dev and into a hashed chunk in the build, so it would look in
   the wrong place and geojson features (route lines, etc.) would never
   render. `?worker&url` has Vite bundle the worker together with the
   shared chunk it imports and hand back its URL; setWorkerUrl points
   MapLibre at it before any Map is constructed. Runs once, at first
   import of this module. */
maplibregl.setWorkerUrl(workerUrl);

/* Themed hover / focus labels for every titled button, in every shell. */
initTooltips();

/* iOS Safari zooms into any focused field set below 16px and never zooms
   back out. `maximum-scale=1` stops that auto-zoom only: iOS still lets
   people pinch-zoom the page. Applied on iOS alone, since Android Chrome
   would read it as "no zoom at all" — and Android doesn't auto-zoom, so
   every field keeps the 14px desktop size on every phone. */
if (/iP(hone|ad|od)/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
  const vp = document.querySelector('meta[name="viewport"]');
  if (vp && !/maximum-scale/.test(vp.content)) vp.content += ', maximum-scale=1';
}

/* ─────────────────────────────────────────────────────────────
   Deep link — `?case=<mapType>` opens that demo directly and stays
   in sync as the user navigates. Using `mapType` as the slug keeps
   URLs human-readable (e.g. `/?case=multistop`) without a separate
   `slug` field on each use case.
   ───────────────────────────────────────────────────────────── */
const CASE_PARAM = 'case';
export function readCaseSlug() {
  return new URLSearchParams(window.location.search).get(CASE_PARAM);
}
export function findCaseBySlug(slug) {
  return slug ? USE_CASES.find(u => u.mapType === slug) : null;
}
/* The address bar shows /c/<case>/ in production — the page that unfurls
   with the case's own picture (vite/case-pages.js) — so whatever a person
   copies from the bar is the shareable link. It bounces back to this page's
   own ?case=<case> (and the split layout, via ?layout=split). In dev there
   are no such pages, so the bar keeps ?case=. `HOME` is where this shell
   lives, read once before the first rewrite. */
const HOME = window.location.pathname;
const IS_SPLIT = /split\.html$/.test(HOME);
export function writeCaseSlug(slug) {
  const url = new URL(window.location.href);
  url.searchParams.delete(CASE_PARAM);
  url.searchParams.delete('layout');
  if (import.meta.env.PROD) {
    const base = import.meta.env.BASE_URL;
    if (slug) {
      url.pathname = `${base}c/${slug}/`;
      if (IS_SPLIT) url.searchParams.set('layout', 'split');
    } else url.pathname = HOME;
  } else {
    url.pathname = HOME;
    if (slug) url.searchParams.set(CASE_PARAM, slug);
  }
  history.replaceState(null, '', url);
}

/* ─────────────────────────────────────────────────────────────
   Restricted-entry gate — soft client-side lock. Compares the typed
   password to `VITE_ACCESS_PASSWORD` (set in `.env` locally and as a
   repo secret in CI). On success we flip `<html>` into the unlocked
   state and remember it for the rest of the tab via sessionStorage.

   NOTE: any client-side check is bypassable by inspecting the bundle.
   This is a casual deterrent for sharing links, not real security.

   Layouts that want no gate at all (e.g. an iframe embed) simply skip
   calling `bindAccessGate` and never render an `#access-gate` element.
   ───────────────────────────────────────────────────────────── */
const STORAGE_KEY = 'o';
function isUnlocked() {
  try { return sessionStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
}
function markUnlocked() {
  try { sessionStorage.setItem(STORAGE_KEY, '1'); } catch {}
  document.documentElement.classList.add('is-unlocked');
}

/* Toggle the HTML `inert` attribute on every top-level body element
   that isn't the gate itself. `inert` blocks ALL interaction (mouse,
   keyboard, focus traversal), so Cmd+K shortcuts and any pre-bound
   keydown handlers stay quiet while the gate is up. */
function setAppInert(locked) {
  for (const el of document.body.children) {
    if (el.id === 'access-gate') continue;
    el.inert = locked;
  }
}

export function bindAccessGate(onUnlock) {
  // No gate markup on this page (e.g. embed shell) → nothing to lock,
  // enter straight away.
  if (!document.getElementById('access-gate')) { onUnlock?.(); return; }

  // Already authenticated this tab — gate is already hidden by the inline
  // <head> script; just fire the post-unlock callback and bail.
  if (isUnlocked()) { onUnlock?.(); return; }

  // Lock the rest of the app behind the gate (clicks, shortcuts, focus).
  setAppInert(true);

  const form  = document.getElementById('access-form');     // the form *is* the .access-card
  const input = document.getElementById('access-password');
  const error = document.getElementById('access-error');
  if (!form) { onUnlock?.(); return; }

  // Focus the password field as soon as the gate is visible.
  requestAnimationFrame(() => input?.focus());

  const expected = import.meta.env.VITE_ACCESS_PASSWORD || 'orbis-demo';
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (input.value === expected) {
      markUnlocked();
      setAppInert(false);
      onUnlock?.();
    } else {
      error.hidden = false;
      form.classList.add('is-error');
      input.value = '';
      input.focus();
      setTimeout(() => form.classList.remove('is-error'), 400);
    }
  });
}

/* ─────────────────────────────────────────────────────────────
   Embed mode — the page is running inside someone else's scroll.
   When it is, the map must not own the wheel: the host (a Framer page
   listing other demos, say) needs the scroll to keep moving the page,
   and on touch a one-finger swipe has to scroll past the iframe instead
   of panning the map. MapLibre's `cooperativeGestures` does exactly
   that split — see MapProvider.

   Resolution order:
   1. `?embed=1` / `?embed=0` on the URL — explicit wins either way,
      so a host can force it on, or a full-bleed embed with no page
      scroll behind it can force it off.
   2. Auto: we're in a frame we didn't create. Covers the common case
      (someone pastes the URL into an <iframe>) with no extra config.
   3. Standalone page — the map owns the viewport, keep native gestures.
   ───────────────────────────────────────────────────────────── */
export function isEmbedded() {
  const flag = new URLSearchParams(window.location.search).get('embed');
  if (flag === '1' || flag === 'true') return true;
  if (flag === '0' || flag === 'false') return false;
  try { return window.self !== window.top; } catch { return true; }  // cross-origin frame → throws
}

/* ─────────────────────────────────────────────────────────────
   Theme resolution order:
   1. `?theme=light|dark|auto` on the URL — wins, and overwrites the
      stored preference (so an embed host like Framer can pin the theme).
      `auto` clears the stored preference and falls through to the device.
   2. `localStorage.orbis-theme` — the user has clicked the toggle before.
   3. `prefers-color-scheme` — follow the device.
   4. `dark` — final fallback.
   ───────────────────────────────────────────────────────────── */
export function deviceTheme() {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
export function readTheme() {
  try {
    const url = new URLSearchParams(window.location.search).get('theme');
    if (url === 'light' || url === 'dark') {
      try { localStorage.setItem('orbis-theme', url); } catch {}
      return url;
    }
    if (url === 'auto') {
      try { localStorage.removeItem('orbis-theme'); } catch {}
      return deviceTheme();
    }
    const saved = localStorage.getItem('orbis-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}
  return deviceTheme();
}

/* When the user hasn't expressed a preference (no stored value), keep
   tracking the device — flipping the OS between light/dark updates the
   app live. As soon as the toggle is clicked or `?theme=` pins a value,
   localStorage is set and this listener becomes a no-op. */
export function watchDeviceTheme(apply) {
  const mql = window.matchMedia?.('(prefers-color-scheme: light)');
  mql?.addEventListener?.('change', () => {
    try { if (localStorage.getItem('orbis-theme')) return; } catch {}
    apply(deviceTheme());
  });
}

/* ─────────────────────────────────────────────────────────────
   Attribution — inline the SVG so its `currentColor` glyphs and
   `var(--s0)` knockout strokes resolve against the active theme.
   No-op when the page has no `#attr-logo` slot.
   ───────────────────────────────────────────────────────────── */
export async function injectAttribLogo() {
  const slot = document.getElementById('attr-logo');
  if (!slot) return;
  try {
    // BASE_URL keeps this working under a sub-path deploy (e.g. GH Pages).
    const res = await fetch(`${import.meta.env.BASE_URL}img/tt_orbis.svg`);
    if (res.ok) slot.innerHTML = await res.text();
  } catch { /* attribution stays empty — non-blocking */ }
}
