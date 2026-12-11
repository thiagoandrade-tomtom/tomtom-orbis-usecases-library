/* Floating detail panel.
   - Phone (≤720px): drag the handle vertically to RESIZE the bottom drawer.
   - Desktop:        drag the handle to MOVE the floating card.
   Both modes use Pointer Events so mouse + touch share one code path. */

const PHONE_QUERY = '(max-width: 720px)';
const MIN_HEIGHT = 56;             // drag floor: the handle alone
const MAX_HEIGHT_RATIO = 0.9;      // never larger than 90% of the viewport
const MINIMIZE_THRESHOLD = 120;    // drag below this height → snap to minimized

/* Keeps the minimize/expand button's label, tooltip and chevron in step
   with `.is-minimized`, whichever path toggled it (button, drag, open). */
function syncMinimizeBtn(panel) {
  const btn = document.getElementById('panel-minimize');
  if (!btn) return;
  const min = panel.classList.contains('is-minimized');
  const label = min ? 'Expand panel' : 'Minimize panel';
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.setAttribute('aria-expanded', String(!min));
}

/* Desktop: minimizing docks the card to the bottom of the screen (just
   above the bottom-left logo), so it stays out of the way of the topbar
   and the map. Expanding returns it to where it was. Phones use the
   bottom drawer and never go through here. */
const DOCK_BOTTOM = 64;
let dockRestoreTop = null;          // inline `top` to return to on expand ('' = CSS default)
let dockTimer = 0;

function animateTop(panel) {
  panel.classList.add('is-docking');
  clearTimeout(dockTimer);
  dockTimer = setTimeout(() => panel.classList.remove('is-docking'), 320);
}
function dockTop(panel) {
  const h = panel.querySelector('.panel-handle').offsetHeight;
  return Math.max(0, window.innerHeight - h - DOCK_BOTTOM);
}
function dock(panel, animate = true) {
  if (window.matchMedia(PHONE_QUERY).matches) return;
  if (dockRestoreTop === null) dockRestoreTop = panel.style.top;
  if (animate) animateTop(panel);
  panel.style.top = dockTop(panel) + 'px';
  document.documentElement.style.removeProperty('--panel-top');
}
function undock(panel, animate = true) {
  if (dockRestoreTop === null) return;
  if (animate) animateTop(panel);
  panel.style.top = dockRestoreTop;
  if (dockRestoreTop) document.documentElement.style.setProperty('--panel-top', dockRestoreTop);
  else document.documentElement.style.removeProperty('--panel-top');
  dockRestoreTop = null;
}

/* The topbar floats over everything (z 30 > the panel's 20), so a panel
   dragged up to the viewport's top edge would slide under it. Returns the
   highest `top` the panel may take at a given left/width: 16px below the
   bar where they share columns, the viewport edge where they don't. */
const TOPBAR_GAP = 16;
function topbarRect() {
  const r = document.querySelector('.topbar')?.getBoundingClientRect();
  return r && r.height ? r : null;
}
function topbarBottom() {
  const r = topbarRect();
  return r ? Math.round(r.bottom) : 0;
}
function minTopAt(left, width) {
  const r = topbarRect();
  if (!r) return 0;
  const sharesColumns = left < r.right && left + width > r.left;
  return sharesColumns ? Math.round(r.bottom) + TOPBAR_GAP : 0;
}

export function bindPanel({ onDismiss } = {}) {
  const panel  = document.getElementById('panel-detail');
  const handle = document.getElementById('panel-handle');

  let active = false;
  let mode = null;                 // 'resize' | 'move'
  let pointerId = null;
  let startX = 0, startY = 0;
  let startHeight = 0;
  let startLeft = 0, startTop = 0;
  let startedMin = false;          // phone: a tap on a minimized drawer opens it

  handle.addEventListener('pointerdown', e => {
    if (e.target.closest('.panel-btn')) return;
    active = true;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    mode = window.matchMedia(PHONE_QUERY).matches ? 'resize' : 'move';
    const r = panel.getBoundingClientRect();
    if (mode === 'resize') {
      startHeight = r.height;
      startedMin = panel.classList.contains('is-minimized');
      panel.classList.remove('is-minimized');     // dragging up should also restore
      syncMinimizeBtn(panel);
    } else {
      startLeft = r.left;
      startTop  = r.top;
    }
    try { handle.setPointerCapture(pointerId); } catch {}
    e.preventDefault();
  });

  handle.addEventListener('pointermove', e => {
    if (!active) return;
    if (mode === 'resize') {
      const dy = startY - e.clientY;                          // drag up = positive
      const maxH = Math.min(
        window.innerHeight * MAX_HEIGHT_RATIO,
        window.innerHeight - topbarBottom() - 8,
      );
      const next = Math.max(MIN_HEIGHT, Math.min(maxH, startHeight + dy));
      panel.style.height = next + 'px';
      document.documentElement.style.setProperty('--panel-h', next + 'px');
    } else {
      /* Move mode — clamp inside the viewport so the panel can't be lost off-screen. */
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const x = Math.max(0, Math.min(window.innerWidth  - panel.offsetWidth,  startLeft + dx));
      const y = Math.max(minTopAt(x, panel.offsetWidth),
                         Math.min(window.innerHeight - panel.offsetHeight, startTop + dy));
      panel.style.left = x + 'px';
      panel.style.top  = y + 'px';
      /* When minimized, the body is hidden and the dynamic max-height
         constraint is unnecessary — applying it here would set
         `--panel-top` to a large value and collapse the panel's
         max-height to 0, making the whole panel disappear mid-drag. */
      if (!panel.classList.contains('is-minimized')) {
        document.documentElement.style.setProperty('--panel-top', y + 'px');
      } else {
        dockRestoreTop = '';    // moved while docked → expand from the default top
      }
    }
  });

  function endDrag(e) {
    if (!active) return;
    active = false;
    try { handle.releasePointerCapture(pointerId); } catch {}
    pointerId = null;

    /* A tap (no real drag) on the minimized drawer's head opens it. */
    if (mode === 'resize' && startedMin && Math.abs((e?.clientY ?? startY) - startY) < 6) {
      panel.style.height = '';
      document.documentElement.style.removeProperty('--panel-h');
      syncMinimizeBtn(panel);
      mode = null;
      return;
    }

    /* Resize-only: tiny final height → treat as a minimize. */
    if (mode === 'resize') {
      const h = panel.getBoundingClientRect().height;
      if (h <= MINIMIZE_THRESHOLD) {
        panel.style.height = '';        // CSS .is-minimized rule takes over
        panel.classList.add('is-minimized');
        syncMinimizeBtn(panel);
      }
    }
    mode = null;
  }
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);

  document.getElementById('panel-minimize').addEventListener('click', () => {
    panel.style.height = '';
    document.documentElement.style.removeProperty('--panel-h');
    const minimizing = !panel.classList.contains('is-minimized');
    if (minimizing) dock(panel);
    else undock(panel);
    panel.classList.toggle('is-minimized');
    syncMinimizeBtn(panel);
  });

  document.getElementById('panel-dismiss').addEventListener('click', () => {
    panel.style.height = '';
    document.documentElement.style.removeProperty('--panel-h');
    undock(panel, false);
    panel.classList.remove('is-visible', 'is-minimized');
    syncMinimizeBtn(panel);
    onDismiss?.();
  });

  /* Crossing the mobile↔desktop breakpoint invalidates whatever inline
     geometry was set by the drag handler — mobile sets `height`+`--panel-h`,
     desktop sets `left`+`top`. If we don't clear them, the panel stays
     stuck at its previous size/position after the resize and the user
     has to minimize/maximize to recover. */
  const mql = window.matchMedia(PHONE_QUERY);
  const resetGeometry = () => {
    dockRestoreTop = null;
    panel.style.height = '';
    panel.style.left = '';
    panel.style.top = '';
    document.documentElement.style.removeProperty('--panel-h');
    document.documentElement.style.removeProperty('--panel-top');
  };
  if (mql.addEventListener) mql.addEventListener('change', resetGeometry);
  else if (mql.addListener) mql.addListener(resetGeometry); // older Safari

  /* Belt-and-suspenders breakpoint detector + reclamp on resize.
     `mql.change` should fire on its own, but in some browsers (and the
     interactive DevTools responsive mode) the order vs. window.resize
     is non-deterministic, leaving the panel briefly in a half-state
     (e.g. inline desktop coords applied while CSS expects mobile drawer
     layout). Tracking the previous match state lets us guarantee one
     clean reset whenever the breakpoint flips, regardless of event
     ordering. */
  let wasMobile = mql.matches;
  window.addEventListener('resize', () => {
    const isMobile = window.matchMedia(PHONE_QUERY).matches;
    if (isMobile !== wasMobile) {
      resetGeometry();
      wasMobile = isMobile;
      return;
    }
    if (isMobile) return;                                    // mobile uses resize-mode
    if (!panel.classList.contains('is-visible')) return;
    if (panel.classList.contains('is-minimized')) { dock(panel, false); return; }
    if (!panel.style.left && !panel.style.top) return;       // still at CSS default
    /* Clear the var first so max-height recomputes against the natural
       top (88px fallback) and the panel reports its real intrinsic
       height — otherwise a stale `--panel-top` from a pre-resize
       position collapses it before we measure. */
    document.documentElement.style.removeProperty('--panel-top');
    const r = panel.getBoundingClientRect();
    const x = Math.max(0, Math.min(window.innerWidth  - r.width,  r.left));
    const y = Math.max(minTopAt(x, r.width), Math.min(window.innerHeight - r.height, r.top));
    panel.style.left = x + 'px';
    panel.style.top  = y + 'px';
    document.documentElement.style.setProperty('--panel-top', y + 'px');
  });
}

export function showPanel() {
  const panel = document.getElementById('panel-detail');
  if (!panel) return;
  undock(panel, false);
  panel.style.height = '';                /* fresh open → use CSS default height */
  document.documentElement.style.removeProperty('--panel-h');
  document.documentElement.style.removeProperty('--panel-top');
  panel.classList.add('is-visible');
  /* Phones open a case compact — title and tabs only — so the map, the
     thing the case is about, gets the screen; a tap on the title or a tab
     opens the drawer. Desktop opens it in full. */
  panel.classList.toggle('is-minimized', window.matchMedia(PHONE_QUERY).matches);
  syncMinimizeBtn(panel);
  /* Reset scroll so each new case starts at the top, not wherever the
     previous case was scrolled to. */
  panel.querySelector('.panel-body')?.scrollTo(0, 0);
}

/* Restore a minimized panel at its default opening height — a tap on a
   Configure / Prompt / Code tab of the minimized phone drawer. No-op when
   it is already open. */
export function expandPanel() {
  const panel = document.getElementById('panel-detail');
  if (!panel?.classList.contains('is-minimized')) return;
  panel.style.height = '';
  document.documentElement.style.removeProperty('--panel-h');
  undock(panel);
  panel.classList.remove('is-minimized');
  syncMinimizeBtn(panel);
}
