/* Popup HTML helpers. Every scene shares the same template so map overlays
   feel like one product. Pass these strings to ctx.addPopup / marker.setPopup. */

const esc = s => String(s).replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));

/** Card popup. All popups across all scenes share this shape.
 *   - eyebrow : tiny uppercase line above the title (e.g. "STOP 1 of 2 · FAST")
 *   - title   : the headline (required)
 *   - subtitle: secondary line under the title — typically an address
 *   - pills   : array of { text, tone?, dot? } chips rendered after the head.
 *               Tones: 'neutral' (default), 'live', 'info', 'success', 'warn', 'danger'.
 *               Pass a CSS colour as `dot` to render a leading status dot.
 *   - rows    : [key, value] pairs rendered as airy dividers-between rows
 *   - footer  : muted attribution line at the bottom
 *   - avatar  : optional HTML (an illustrated portrait) beside the title
 *   - top     : optional HTML above the head, edge to edge (a photo strip, a blurb)
 * The `accent` argument is accepted for API symmetry with markers but is
 * no longer drawn — colour reads from the map pin, the card stays neutral.
 */
export function infoCard({ accent, eyebrow, title, subtitle, pills = [], blocks = [], rows = [], footer, avatar, top = '', scroll = '', pillsAbove = false }) {
  void accent;
  const eyebrowHtml = eyebrow
    ? `<div class="pop-eyebrow">${esc(eyebrow)}</div>` : '';
  const subtitleHtml = subtitle
    ? `<div class="pop-sub">${esc(subtitle)}</div>` : '';
  const pillsHtml = pills.length
    ? `<div class="pop-pills">${pills.map(p => {
        const tone = p.tone || 'neutral';
        const dot  = p.dot ? `<span class="pop-pill-dot" style="background:${p.dot}"></span>` : '';
        const icon = p.icon ? `<span class="pop-pill-icon">${p.icon}</span>` : '';
        return `<span class="pop-pill pop-pill-${tone}">${dot}${icon}${esc(p.text)}</span>`;
      }).join('')}</div>` : '';
  // Each row is `[key, value]` where value is either a plain string
  // (escaped) or `{ html: '...' }` for callers that need a clickable link
  // or a stacked block — escape the string form so a POI name with a `<`
  // can't break the layout.
  const rowsHtml = rows.map(([k, v]) => {
    const val = v && typeof v === 'object' && 'html' in v ? v.html : esc(v);
    return `<div class="pop-row"><span class="pop-k">${esc(k)}</span><span class="pop-v">${val}</span></div>`;
  }).join('');
  const footerHtml = footer ? `<div class="pop-foot">${esc(footer)}</div>` : '';
  // Free-form HTML blocks render between the pills and the labelled
  // key/value rows — use them for content that doesn't fit the row
  // pattern (an opening-hours week schedule, a chart, an embedded media).
  const blocksHtml = blocks.length
    ? blocks.map(b => `<div class="pop-block">${b}</div>`).join('')
    : '';
  /* Split layout (`scroll` given): everything above stays put — photo,
     tags, title, blurb — and only the body below scrolls, so the card keeps
     a fixed maximum height however many rows it has. The footer scrolls
     with the body. `pillsAbove` puts the tags over the title. */
  const split = Boolean(scroll);
  const head = `<div class="pop-head${avatar ? ' has-avatar' : ''}">
        ${avatar ? `<span class="pop-avatar">${avatar}</span>` : ''}
        <div class="pop-head-text">
          ${eyebrowHtml}
          <div class="pop-title">${esc(title)}</div>
          ${subtitleHtml}
        </div>
      </div>`;
  return `
    <div class="pop${split ? ' pop-split' : ''}">
      ${top ? `<div class="pop-top">${top}</div>` : ''}
      ${pillsAbove ? pillsHtml + head : head + pillsHtml}
      ${blocksHtml}
      ${split
        ? `<div class="pop-scroll">${scroll}${footerHtml}</div>`
        : `${rowsHtml ? `<div class="pop-rows">${rowsHtml}</div>` : ''}${footerHtml}`}
    </div>`;
}

/** Single-line chip-style popup — used for at-a-glance ETA / distance summaries. */
export function chip({ accent = '#2F6FEB', text }) {
  return `<div class="pop-chip" style="--pop-accent:${accent}">${esc(text)}</div>`;
}

/** Status pill (live, scheduled, delayed…) used inline in card footers. */
export function pill(text, tone = 'info') {
  return `<span class="pop-pill pop-pill-${tone}">${esc(text)}</span>`;
}

/** Dashboard-style card. Renders a compact title + tagline + optional
   progress bars + a 3-column stat-tile grid. Designed to keep tall data
   payloads inside the viewport without falling back to a giant key/value
   stack. `bars: [{ label, value, max?=100 }]`, `stats: [{ value, label }]`. */
export function statsCard({ accent = '#2F6FEB', eyebrow, title, tagline, bars = [], stats = [], rows = [], footer }) {
  const eyebrowHtml = eyebrow ? `<div class="pop-eyebrow">${esc(eyebrow)}</div>` : '';
  const taglineHtml = tagline ? `<div class="pop-tagline">${esc(tagline)}</div>` : '';
  const barsHtml = bars.length ? `<div class="pop-bars">${bars.map(b => {
    const max = b.max ?? 100;
    const pct = Math.max(0, Math.min(100, (b.value / max) * 100));
    const styleAttr = b.color ? ` style="--pop-bar-color:${b.color}"` : '';
    return `<div class="pop-bar"${styleAttr}>
      <span class="pop-bar-label">${esc(b.label)}</span>
      <span class="pop-bar-track"><span class="pop-bar-fill" style="width:${pct}%"></span></span>
      <span class="pop-bar-value">${esc(String(b.value))}</span>
    </div>`;
  }).join('')}</div>` : '';
  const statsHtml = stats.length ? `<div class="pop-stats-grid">${stats.map(s => `
    <div class="pop-stat">
      <div class="pop-stat-value">${esc(String(s.value))}</div>
      <div class="pop-stat-label">${esc(s.label)}</div>
    </div>`).join('')}</div>` : '';
  const rowsHtml = rows.length ? `<div class="pop-mini-rows">${rows.map(([k, v]) =>
    `<div class="pop-mini-row"><span class="pop-mini-k">${esc(k)}</span><span class="pop-mini-v">${esc(v)}</span></div>`
  ).join('')}</div>` : '';
  const footerHtml = footer ? `<div class="pop-foot">${esc(footer)}</div>` : '';
  return `
    <div class="pop" style="--pop-accent:${accent}">
      <div class="pop-head">
        ${eyebrowHtml}
        <div class="pop-title">${esc(title)}</div>
      </div>
      ${taglineHtml}
      ${barsHtml}
      ${statsHtml}
      ${rowsHtml}
      ${footerHtml}
    </div>`;
}

/* ── Photo carousel ───────────────────────────────────────────────────
   Short hero strip for a popup. One slide per photo, the credit laid over
   the image's bottom edge so it costs no height (CC BY / BY-SA need author
   and licence next to the photo). With 2+ photos: prev / next buttons and
   a "1 / 3" counter; the track is scroll-snap, so touch swipe and trackpad
   work with no code. A shimmer sits behind every <img> until it paints.
   Pair with `bindCarousel(popup.getElement())` once per popup. */
export function photoCarousel(photos, alt = '') {
  if (!photos?.length) return '';
  const slide = p => {
    const credit = [
      p.author && esc(p.author.slice(0, 40)),
      p.licence && (p.licenceUrl
        ? `<a href="${esc(p.licenceUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.licence)}</a>` : esc(p.licence)),
      p.page ? `<a href="${esc(p.page)}" target="_blank" rel="noopener noreferrer">${esc(p.source || 'Source')}</a>` : (p.source && esc(p.source)),
    ].filter(Boolean).join(' · ');
    // `pin`: the picture is centred on the place (a map or satellite crop), so mark it.
    const pin = p.pin ? '<svg class="pop-slide-pin" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z" fill="#e5344a" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="10" r="3" fill="#fff"/></svg>' : '';
    // A satellite mosaic (`p.mosaic`: nine tiles, `px`/`py` = the place inside
    // the 768px grid) is shifted so the place sits at the centre of the frame.
    const media = p.mosaic
      ? `<div class="pop-mosaic" style="margin:${-p.mosaic.py}px 0 0 ${-p.mosaic.px}px">${p.mosaic.tiles.map(t => `<img src="${esc(t)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join('')}</div>`
      : `<img src="${esc(p.src)}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer">`;
    return `<figure class="pop-slide">${media}${pin}${credit ? `<figcaption>${credit}</figcaption>` : ''}</figure>`;
  };
  const many = photos.length > 1;
  const arrow = d => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  return `<div class="pop-car">
    <div class="pop-car-track">${photos.map(slide).join('')}</div>
    ${many ? `<button type="button" class="pop-car-btn is-prev" data-dir="-1" title="Previous photo" aria-label="Previous photo">${arrow('M15 6l-6 6 6 6')}</button>
    <button type="button" class="pop-car-btn is-next" data-dir="1" title="Next photo" aria-label="Next photo">${arrow('M9 6l6 6-6 6')}</button>
    <span class="pop-car-count">1 / ${photos.length}</span>` : ''}
  </div>`;
}

/** Placeholder with the carousel's footprint, shown while a photo is on its way. */
export function photoSkeleton() {
  return '<div class="pop-car pop-car-skel" aria-hidden="true"></div>';
}

/** Wire prev / next and the counter. Delegated, so it survives `setHTML`. */
export function bindCarousel(root) {
  if (!root || root.__carBound) return;
  root.__carBound = true;
  // Stop the shimmer once a photo has painted (capture: `load` doesn't bubble).
  root.addEventListener('load', e => e.target.closest?.('.pop-slide')?.classList.add('is-loaded'), true);
  root.addEventListener('click', e => {
    const btn = e.target.closest?.('.pop-car-btn');
    if (!btn) return;
    const track = btn.closest('.pop-car').querySelector('.pop-car-track');
    track.scrollBy({ left: Number(btn.dataset.dir) * track.clientWidth, behavior: 'smooth' });
  });
  root.addEventListener('scroll', e => {
    const track = e.target;
    if (!track.classList?.contains('pop-car-track')) return;
    const n = track.children.length;
    const i = Math.min(n - 1, Math.round(track.scrollLeft / track.clientWidth));
    const c = track.parentElement.querySelector('.pop-car-count');
    if (c) c.textContent = `${i + 1} / ${n}`;
  }, true);
}
