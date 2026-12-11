/* One tiny page per use case at /c/<mapType>/, so a shared link unfurls with
   that case's own title, blurb and menu illustration (public/og/<mapType>.png,
   made by `npm run build:og`). Link crawlers read static HTML and never run
   our JS, and GitHub Pages can't rewrite per URL — hence real files. People
   who open one are sent straight on to /?case=<mapType>. */
import { USE_CASES } from '../src/data/use-cases.js';

const SITE = 'https://thiagoandrade-tomtom.github.io/tomtom-orbis-usecases-library/';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function page(uc) {
  const url = `${SITE}c/${uc.mapType}/`;
  const target = `${SITE}?case=${uc.mapType}`;
  const title = `${uc.title} · TomTom Use cases`;
  const image = `${SITE}og/${uc.mapType}.png`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(uc.blurb)}" />
<link rel="canonical" href="${target}" />
<meta property="og:type" content="website" />
<meta property="og:url" content="${url}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(uc.blurb)}" />
<meta property="og:image" content="${image}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(uc.blurb)}" />
<meta name="twitter:image" content="${image}" />
<script>
/* Crawlers stop above; people go on to the app, keeping other params and the split layout. */
(function () {
  var q = new URLSearchParams(location.search), split = q.get('layout') === 'split';
  q.delete('layout'); q.set('case', '${uc.mapType}');
  location.replace('${SITE.replace(/^https?:\/\/[^/]+/, '')}' + (split ? 'split.html' : '') + '?' + q);
})();
</script>
<noscript><meta http-equiv="refresh" content="0; url=${target}" /></noscript>
</head>
<body><a href="${target}">${esc(uc.title)}</a></body>
</html>
`;
}

export function casePages() {
  return {
    name: 'case-pages',
    apply: 'build',
    generateBundle() {
      for (const uc of USE_CASES) {
        this.emitFile({ type: 'asset', fileName: `c/${uc.mapType}/index.html`, source: page(uc) });
      }
    },
  };
}
