/**
 * Hike: a faceted, low-poly massif of three peaks on a square tile, a flag on the tallest. Faces are filled;
 * only ridge lines are drawn, dim, and the skyline carries the silhouette. A trail climbs the near face to the
 * flag, lit where climbed. The pointer scrubs the climber along it, the read-out giving its altitude. At rest
 * the climber stands at the foot and the summit is bare; when it tops out a pole springs up from the summit,
 * the pennant at its head. On leave the climb starts over from the foot. The slider is the number of bends in the trail.
 *
 * The pattern: a position on a path, on a critically damped spring; the massif and trail never move, so the hit test reads their rest pose.
 */
const {
  Cam, fit, mk, open, poly, prism, proj, rings, seg, clamp, lerp,
  spring, stepS, disposer, flatDot, place, pointer, put, register, solid, facing,
} = HL;

const S = 0.88, S0 = 0, TOP = 3776, FOOT = 800, START = [-26, 78];
const TILE = [-112, -112, 104, 96], TZ = 10, STEP = 19;
// the peaks: [x, y, foot radius, height, lumps' phase]; the tallest behind left, one front right, a low one behind
const PEAKS = [[-40, -46, 82, 150, 0.4], [44, 4, 62, 112, 2.1], [56, -72, 48, 78, 4]];
const LOWZ = 14, MINRUN = 40; // a ridge's ends stand above this height; its chain runs this long on screen
const POLE = 44, PEN = 22, PEN_H = 13;

const rnd = (i, j, k) => { const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };

/** The height of the massif at a ground point: the higher of the two peaks, each a cone with a lumpy foot. */
function height(x, y) {
  let h = 0;
  for (const [px, py, r, ph, f] of PEAKS) {
    const d = Math.hypot(x - px, y - py), a = Math.atan2(y - py, x - px);
    const rr = r * (1 + 0.2 * Math.sin(3 * a + f) + 0.1 * Math.sin(5 * a + 2 * f));
    h = Math.max(h, ph * Math.pow(Math.max(0, 1 - d / rr), 1.15));
  }
  return h < 4 ? 0 : h;
}

/** The massif as a jittered grid of nodes on the heights, split into triangles; flat ground is left out. */
function massif() {
  const nodes = [], cols = Math.round((TILE[2] - TILE[0]) / STEP), rows = Math.round((TILE[3] - TILE[1]) / STEP);
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const edge = i === 0 || j === 0 || i === cols || j === rows;
    const x = TILE[0] + i * STEP + (edge ? 0 : (rnd(i, j, 1) - 0.5) * 11), y = TILE[1] + j * STEP + (edge ? 0 : (rnd(i, j, 2) - 0.5) * 11);
    const h = height(x, y);
    nodes.push([x, y, h ? h * (0.9 + 0.2 * rnd(i, j, 3)) : 0]);
  }
  const at = (i, j) => j * (cols + 1) + i, tris = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
    const pair = (i + j) % 2 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
    for (const t of pair) if (t.some((k) => nodes[k][2] > 0)) tris.push(t);
  }
  return { nodes, tris };
}

const normal = ([a, b, c]) => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
  return n.map((q) => q / l);
};

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let K = value, over = false;
  const C = Cam(45, 0.5, S);
  const { nodes, tris } = massif();
  const apex = nodes.reduce((m, n) => (n[2] > m[2] ? n : m));
  const [X0, Y0, X1, Y1] = TILE;
  fit(C, [[X0, Y0, -TZ], [X1, Y1, -TZ], [X1, Y0, -TZ], [X0, Y1, -TZ], [apex[0], apex[1], apex[2] + POLE]], 200, 172);
  const P = proj(C), front = facing(C);

  /** The massif's height under a ground point, read off its faces. */
  const surface = (x, y) => {
    for (const t of tris) {
      const [a, b, c] = t.map((k) => nodes[k]);
      const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / den, l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / den;
      if (l1 >= -1e-6 && l2 >= -1e-6 && l1 + l2 <= 1 + 1e-6) return l1 * a[2] + l2 * b[2] + (1 - l1 - l2) * c[2];
    }
    return 0;
  };

  const g = mk("g", {}, svg);
  put(solid(g), prism(P, front, ...rings(X0, Y0, X1, Y1, 10, 1.8), -TZ, 0));
  // the faces, far to near, each filled so it hides what is behind; a ridge is drawn, dim, with the nearer
  // of its two faces so nothing shows through
  const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`), owner = new Map();
  const ns = tris.map((t) => normal(t.map((k) => nodes[k])));
  tris.forEach((t, ti) => [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]].forEach(([a, b]) => owner.set(key(a, b), [...(owner.get(key(a, b)) || []), ti])));
  const depth = (t) => t.reduce((s, k) => s + nodes[k][0] + nodes[k][1], 0);
  const order = tris.map((t, i) => i).sort((i, j) => depth(tris[i]) - depth(tris[j]));
  const pos = new Map(order.map((ti, r) => [ti, r]));
  // a fold is kept only on a ridge: two faces meeting convex at an angle, both ends clear of the foot, on a
  // chain of such edges long enough to read as a ridge line, not a stray stroke
  const ridge = new Map();
  for (const [k, share] of owner) {
    if (share.length < 2) continue;
    const [i, j] = share, [a, b] = k.split("-").map(Number);
    if (nodes[a][2] < LOWZ || nodes[b][2] < LOWZ) continue;
    if (ns[i].reduce((s, q, m) => s + q * ns[j][m], 0) > 0.95) continue;
    const far = tris[j].find((n) => n !== a && n !== b), o = nodes[tris[i][0]], f = nodes[far];
    if (ns[i][0] * (f[0] - o[0]) + ns[i][1] * (f[1] - o[1]) + ns[i][2] * (f[2] - o[2]) > -0.5) continue;
    ridge.set(k, [a, b]);
  }
  const root = new Map(), find = (n) => (root.get(n) ?? n) === n ? n : find(root.get(n));
  for (const [a, b] of ridge.values()) root.set(find(a), find(b));
  const run = new Map();
  for (const [a, b] of ridge.values()) { const r = find(a); run.set(r, (run.get(r) || 0) + Math.hypot(...[0, 1].map((m) => P(...nodes[a])[m] - P(...nodes[b])[m]))); }
  for (const [k, [a]] of ridge) if (run.get(find(a)) < MINRUN) ridge.delete(k);
  for (const ti of order) {
    const t = tris[ti], pts = t.map((k) => P(...nodes[k]));
    mk("path", { class: "fo", d: poly(pts) }, g);
    let d = "";
    [[0, 1], [1, 2], [2, 0]].forEach(([u, v]) => {
      const k = key(t[u], t[v]), other = owner.get(k).find((o) => o !== ti);
      if (ridge.has(k) && pos.get(other) < pos.get(ti)) d += seg(pts[u], pts[v]);
    });
    if (d) mk("path", { class: "nf lo", d }, g);
  }
  // the skyline: the top of the drawing, column by column across the massif
  const flat = tris.map((t) => t.map((k) => P(...nodes[k])));
  const xs = flat.flat().map((p) => p[0]), top = [];
  for (let sx = Math.min(...xs); sx <= Math.max(...xs); sx += 1.5) {
    let y = Infinity;
    for (const tp of flat) for (let e = 0; e < 3; e++) {
      const [p, q] = [tp[e], tp[(e + 1) % 3]];
      if ((p[0] - sx) * (q[0] - sx) <= 0 && p[0] !== q[0]) y = Math.min(y, p[1] + ((sx - p[0]) / (q[0] - p[0])) * (q[1] - p[1]));
    }
    if (y < Infinity) top.push([sx, y]);
  }
  mk("path", { class: "nf sil", d: open(top) }, g);

  // the trail: dashed still to climb, bright where climbed; the pole and its pennant; the climber
  const guide = mk("path", { class: "nf dash lo" }, g), trail = mk("path", { class: "nf hi" }, g);
  const pole = mk("path", { class: "nf sil" }, g), pennant = mk("path", { class: "sil" }, g);
  const flag = (f) => { // the pole risen to share f of its height, the pennant at its head once it has room
    const z = apex[2] + POLE * clamp(f, 0, 1);
    pole.setAttribute("d", f > 0.02 ? seg(P(...apex), P(apex[0], apex[1], z)) : "");
    pennant.setAttribute("d", z - apex[2] < PEN_H ? "" : poly([P(apex[0], apex[1], z), P(apex[0] + PEN * 0.7, apex[1] - PEN * 0.7, z - PEN_H / 2), P(apex[0], apex[1], z - PEN_H)]));
  };
  const climber = flatDot(g, C, 3.2, "dot");

  let pts = [], scr = [];
  function build() {
    pts = Array.from({ length: 241 }, (_, k) => {
      const t = k / 240, bend = Math.sin(t * Math.PI * K) * 26 * (1 - t);
      const x = lerp(START[0], apex[0], t) + bend * 0.7, y = lerp(START[1], apex[1], t) - bend * 0.7;
      return [x, y, k === 240 ? apex[2] : surface(x, y) + 0.6];
    });
    scr = pts.map((p) => P(...p));
    guide.setAttribute("d", open(scr));
  }
  build();

  const sp = spring(S0, { k: 40, c: 12.6, eps: 0.0005 });
  // the flag: hidden until the climber tops out, then a quick, springy rise of the pole
  const fp = spring(0, { k: 320, c: 11, eps: 0.002 });
  let drawn = NaN, flown = NaN;
  function draw() {
    if (fp.x !== flown) { flown = fp.x; flag(fp.x); }
    const s = clamp(sp.x, 0, 1);
    if (s === drawn) return;
    drawn = s;
    const n = Math.max(1, Math.round(s * 240));
    trail.setAttribute("d", open(scr.slice(0, n + 1)));
    place(climber, scr[n]);
  }

  const B = register(stage, (dt) => { const m = stepS(sp, dt); if (sp.x > 0.985) fp.t = 1; const f = stepS(fp, dt); draw(); return m || f; });
  bag.add(B.unregister);

  const say = () => {
    const z = pts[Math.round(clamp(sp.t, 0, 1) * 240)][2];
    read.textContent = over ? `${Math.round(lerp(FOOT, TOP, z / apex[2])).toLocaleString("en-US")} m` : "rest";
  };
  /** The share of the climb nearest the pointer on screen, or null when it is off the trail. The trail never moves. */
  function hit(p) {
    let best = null, bd = 30;
    scr.forEach(([sx, sy], k) => { const d = Math.hypot(sx - p[0], sy - p[1]); if (d < bd) { bd = d; best = k / 240; } });
    return best;
  }
  /** On the trail the climber springs to the pointer; off it the climb starts over at the foot, at once. */
  function aim(s) {
    if ((over = s !== null)) sp.t = s;
    else { sp.x = sp.t = S0; sp.v = fp.v = fp.x = fp.t = 0; }
    say(); B.wake();
  }

  bag.add(pointer(stage, { move: (p) => aim(hit(p)), leave: () => aim(null) }));
  bag.add(() => svg.replaceChildren());
  draw();

  return { set: (v) => { K = Math.round(v); build(); drawn = NaN; draw(); say(); }, destroy: bag.dispose };
}

hairline({
  name: "hike",
  means: "A massif with a flag on its summit: the climber follows the pointer up the trail, and a flag springs up when it tops out.",
  rules: [1, 4, 6, 9],
  range: [1, 2, 3],
  tour: [[133, 235], [168, 216], [173, 173], [190, 131], [200, 88], null],
  mount,
});
