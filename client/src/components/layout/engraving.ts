// Engraved (line-art) viaduct + steam train for the site footer.
// Everything is generated as SVG path data in a 1600 x 560 coordinate space and stroked with
// currentColor, so the illustration follows the theme. Shapes that must hide what is behind
// them are filled with the footer background colour.

export const VB_W = 1600;
export const VB_H = 560;
export const RAIL_Y = 330;
export const CHIMNEY_TOP = { x: 1240, y: 190 };

export type Stroke = "bold" | "mid" | "fine" | "hair";
export type Shape = { d: string; w: Stroke; fill?: boolean; opacity?: number };

const n = (v: number) => Math.round(v * 10) / 10;

export function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/* ---------- path helpers ---------- */

const rect = (x: number, y: number, w: number, h: number) =>
  `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;

const circle = (cx: number, cy: number, r: number) =>
  `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;

const seg = (x1: number, y1: number, x2: number, y2: number) => `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`;

function hatchH(x: number, y: number, w: number, h: number, step: number) {
  let d = "";
  for (let yy = y + step / 2; yy < y + h; yy += step) d += seg(x, yy, x + w, yy);
  return d;
}

function hatchV(x: number, y: number, w: number, h: number, step: number) {
  let d = "";
  for (let xx = x + step / 2; xx < x + w; xx += step) d += seg(xx, y, xx, y + h);
  return d;
}

/** Horizontal cylinder shading: lit from above, lines tighten towards the underside. */
function cylinderH(x: number, y: number, w: number, h: number) {
  const stops = [0.1, 0.46, 0.58, 0.68, 0.76, 0.83, 0.88, 0.92, 0.955, 0.98];
  return stops.map((s) => seg(x, y + h * s, x + w, y + h * s)).join("");
}

/** Vertical cylinder shading: lit from the left, lines tighten towards the right edge. */
function cylinderV(x: number, y: number, w: number, h: number) {
  const stops = [0.12, 0.55, 0.68, 0.78, 0.86, 0.92, 0.96];
  return stops.map((s) => seg(x + w * s, y, x + w * s, y + h)).join("");
}

function wheel(cx: number, cy: number, r: number, spokes: number): Shape[] {
  const hub = Math.max(2.5, r * 0.2);
  let sp = "";
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + 0.2;
    sp += seg(cx + Math.cos(a) * hub, cy + Math.sin(a) * hub, cx + Math.cos(a) * (r - 4.5), cy + Math.sin(a) * (r - 4.5));
  }
  // shadow hatching on the lower-right of the tyre
  let tyre = "";
  for (let a = 0.1; a < 1.6; a += 0.16) {
    tyre += seg(cx + Math.cos(a) * (r - 4.5), cy + Math.sin(a) * (r - 4.5), cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  return [
    { d: circle(cx, cy, r), w: "bold", fill: true },
    { d: circle(cx, cy, r - 2.2), w: "fine" },
    { d: circle(cx, cy, r - 4.5), w: "mid" },
    { d: sp, w: r > 20 ? "mid" : "fine" },
    { d: tyre, w: "hair" },
    { d: circle(cx, cy, hub), w: "mid", fill: true },
    { d: circle(cx, cy, hub * 0.45), w: "fine" },
  ];
}

/** Leaf spring + axlebox above a wheel. */
function spring(cx: number, y: number, half: number): Shape[] {
  return [
    { d: `M${n(cx - half)} ${n(y)}Q${n(cx)} ${n(y + 5)} ${n(cx + half)} ${n(y)}`, w: "mid" },
    { d: `M${n(cx - half + 3)} ${n(y + 1.6)}Q${n(cx)} ${n(y + 5.6)} ${n(cx + half - 3)} ${n(y + 1.6)}`, w: "fine" },
    { d: rect(cx - 3.5, y + 3, 7, 6), w: "mid", fill: true },
  ];
}

function buffers(x: number, y: number, dir: 1 | -1): Shape[] {
  const out: Shape[] = [];
  for (const yy of [y, y + 9]) {
    const x2 = x + dir * 6;
    out.push({ d: rect(Math.min(x, x2), yy - 1.5, 6, 3), w: "fine", fill: true });
    out.push({ d: seg(x2, yy - 3, x2, yy + 3), w: "mid" });
  }
  return out;
}

/* ---------- viaduct ---------- */

const PITCH = 230;
const R_IN = 87;
const R_OUT = 104;
const SPRING_Y = 484;
const ARCH_OFFSET = 70; // centre of the first arch
const X_MIN = -1100;
const X_MAX = VB_W + 1100;

function archCentres() {
  const out: number[] = [];
  for (let cx = ARCH_OFFSET - PITCH * 6; cx < X_MAX + PITCH; cx += PITCH) if (cx > X_MIN - PITCH) out.push(cx);
  return out;
}

export function viaduct(): Shape[] {
  const r = rng(41);
  const shapes: Shape[] = [];
  const centres = archCentres();
  const wallTop = 368;

  // Brickwork: courses with staggered joints and the odd darker brick.
  let courses = "";
  let joints = "";
  let darkBricks = "";
  let row = 0;
  for (let y = wallTop; y < VB_H; y += 8, row++) {
    courses += seg(X_MIN, y, X_MAX, y);
    const off = row % 2 ? 13 : 0;
    for (let x = X_MIN + off; x < X_MAX; x += 26) {
      joints += seg(x, y, x, y + 8);
      if (r() < 0.13) darkBricks += seg(x + 3, y + 3, x + 22, y + 3) + seg(x + 3, y + 5.3, x + 22, y + 5.3);
      else if (r() < 0.12) darkBricks += seg(x + 4, y + 4, x + 21, y + 4);
    }
  }
  shapes.push({ d: courses, w: "fine", opacity: 0.85 });
  shapes.push({ d: joints, w: "fine", opacity: 0.75 });
  shapes.push({ d: darkBricks, w: "hair", opacity: 0.8 });

  // Gentle shading toward the bottom of the piers (engraved vertical strokes).
  let shade = "";
  for (const cx of centres) {
    const p0 = cx + R_IN;
    const p1 = cx + PITCH - R_IN;
    for (let x = p0 + 2; x < p1; x += 3.2) {
      const len = 14 + r() * 26;
      shade += seg(x, VB_H - len, x, VB_H);
    }
  }
  shapes.push({ d: shade, w: "hair", opacity: 0.7 });

  for (const cx of centres) {
    // Opening (covers the bricks)
    shapes.push({
      d: `M${cx - R_IN} ${VB_H + 2}L${cx - R_IN} ${SPRING_Y}A${R_IN} ${R_IN} 0 0 1 ${cx + R_IN} ${SPRING_Y}L${cx + R_IN} ${VB_H + 2}Z`,
      w: "bold",
      fill: true,
    });

    // Barrel-vault soffit and left jamb in shadow -> depth.
    const icx = cx + 9;
    const icy = SPRING_Y + 7;
    const ir = R_IN - 7;
    let soffit = "";
    for (let x = cx - R_IN + 1.2; x < cx + R_IN - 1; x += 2.3) {
      const y1 = SPRING_Y - Math.sqrt(Math.max(0, R_IN * R_IN - (x - cx) ** 2));
      const dx = x - icx;
      const y2 = Math.abs(dx) <= ir ? icy - Math.sqrt(ir * ir - dx * dx) : VB_H;
      if (y2 - y1 > 0.8) soffit += seg(x, y1 + 0.6, x, Math.min(y2, VB_H));
    }
    shapes.push({ d: soffit, w: "hair" });
    shapes.push({
      d: `M${n(icx - ir)} ${VB_H}L${n(icx - ir)} ${n(icy)}A${ir} ${ir} 0 0 1 ${n(cx + R_IN - 0.5)} ${n(icy - Math.sqrt(Math.max(0, ir * ir - (cx + R_IN - 0.5 - icx) ** 2)))}`,
      w: "fine",
    });
    // Far opening: a few light horizontal strokes low down suggest the ground beyond.
    shapes.push({ d: seg(icx - ir + 6, VB_H - 18, cx + R_IN - 6, VB_H - 18) + seg(icx - ir + 20, VB_H - 10, cx + R_IN - 16, VB_H - 10), w: "hair", opacity: 0.6 });

    // Arch ring with voussoirs
    shapes.push({
      d: `M${cx - R_OUT} ${SPRING_Y}A${R_OUT} ${R_OUT} 0 0 1 ${cx + R_OUT} ${SPRING_Y}L${cx + R_IN} ${SPRING_Y}A${R_IN} ${R_IN} 0 0 0 ${cx - R_IN} ${SPRING_Y}Z`,
      w: "bold",
      fill: true,
    });
    let vous = "";
    for (let a = 180 + 6.5; a < 360 - 3; a += 6.5) {
      if (Math.abs(a - 270) < 5) continue;
      const t = (a * Math.PI) / 180;
      vous += seg(cx + Math.cos(t) * R_IN, SPRING_Y + Math.sin(t) * R_IN, cx + Math.cos(t) * R_OUT, SPRING_Y + Math.sin(t) * R_OUT);
      // hatch inside each voussoir, heavier on the left half (shadowed)
      if (a < 262) {
        const t2 = ((a + 3.25) * Math.PI) / 180;
        vous += seg(cx + Math.cos(t2) * (R_IN + 2), SPRING_Y + Math.sin(t2) * (R_IN + 2), cx + Math.cos(t2) * (R_OUT - 2), SPRING_Y + Math.sin(t2) * (R_OUT - 2));
      }
    }
    shapes.push({ d: vous, w: "fine" });
    shapes.push({ d: `M${cx - (R_IN + 8.5)} ${SPRING_Y}A${R_IN + 8.5} ${R_IN + 8.5} 0 0 1 ${cx + R_IN + 8.5} ${SPRING_Y}`, w: "hair", opacity: 0.7 });

    // Keystone
    const k1 = (264 * Math.PI) / 180;
    const k2 = (276 * Math.PI) / 180;
    const ko = R_OUT + 7;
    const ks = `M${n(cx + Math.cos(k1) * (R_IN - 3))} ${n(SPRING_Y + Math.sin(k1) * (R_IN - 3))}L${n(cx + Math.cos(k1) * ko)} ${n(SPRING_Y + Math.sin(k1) * ko)}L${n(cx + Math.cos(k2) * ko)} ${n(SPRING_Y + Math.sin(k2) * ko)}L${n(cx + Math.cos(k2) * (R_IN - 3))} ${n(SPRING_Y + Math.sin(k2) * (R_IN - 3))}Z`;
    shapes.push({ d: ks, w: "bold", fill: true });
    shapes.push({ d: hatchV(cx - 9, SPRING_Y - ko, 6, ko - R_IN + 3, 1.8), w: "hair" });

    // Impost band across the pier at the springing line
    const px0 = cx + R_IN - 5;
    const pw = PITCH - 2 * R_IN + 10;
    shapes.push({ d: rect(px0, SPRING_Y - 5, pw, 9), w: "mid", fill: true });
    shapes.push({ d: seg(px0, SPRING_Y - 1, px0 + pw, SPRING_Y - 1) + hatchH(px0, SPRING_Y, pw, 4, 1.6), w: "hair" });
  }

  // Corbels under the cornice, above each pier
  for (const cx of centres) {
    const pc = cx + PITCH / 2;
    shapes.push({ d: rect(pc - 36, 366, 72, 14), w: "mid", fill: true });
    shapes.push({ d: rect(pc - 28, 380, 56, 7), w: "mid", fill: true });
    shapes.push({ d: hatchV(pc + 14, 366, 22, 14, 2) + hatchV(pc + 12, 380, 16, 7, 2) + hatchH(pc - 28, 383, 56, 4, 1.7), w: "hair" });
  }

  // Cornice, balustrade, coping and rail
  shapes.push({ d: rect(X_MIN, RAIL_Y, X_MAX - X_MIN, 36), w: "mid", fill: true });
  shapes.push({ d: seg(X_MIN, 333.5, X_MAX, 333.5) + seg(X_MIN, 338, X_MAX, 338) + seg(X_MIN, 356, X_MAX, 356) + seg(X_MIN, 359.5, X_MAX, 359.5), w: "fine" });
  let balusters = "";
  let dentils = "";
  for (let x = X_MIN; x < X_MAX; x += 5) {
    const inPedestal = centres.some((cx) => Math.abs(x - (cx + PITCH / 2)) < 24);
    if (!inPedestal) balusters += seg(x, 339.5, x, 354.5);
  }
  for (let x = X_MIN; x < X_MAX; x += 8) dentils += rect(x, 360.5, 4, 4.5);
  shapes.push({ d: balusters, w: "fine" });
  shapes.push({ d: dentils, w: "hair" });
  shapes.push({ d: hatchH(X_MIN, 330.5, X_MAX - X_MIN, 3, 1.4), w: "hair", opacity: 0.6 });
  for (const cx of centres) {
    const pc = cx + PITCH / 2;
    shapes.push({ d: rect(pc - 22, 336, 44, 21), w: "mid", fill: true });
    shapes.push({ d: hatchH(pc - 22, 337.5, 44, 18, 2.2) + hatchV(pc + 10, 336, 12, 21, 1.8), w: "hair" });
  }
  shapes.push({ d: seg(X_MIN, RAIL_Y, X_MAX, RAIL_Y) + seg(X_MIN, 366, X_MAX, 366), w: "bold" });

  return shapes;
}

/* ---------- train ---------- */

export function train(): Shape[] {
  const s: Shape[] = [];
  const r = rng(9);

  /* Wagon (open goods wagon) */
  s.push({ d: rect(770, 300, 124, 6), w: "mid", fill: true });
  s.push({ d: rect(774, 277, 116, 23), w: "bold", fill: true });
  s.push({ d: hatchV(774, 279, 116, 21, 7.25), w: "fine" });
  s.push({ d: seg(774, 280.5, 890, 280.5) + seg(774, 296.5, 890, 296.5), w: "fine" });
  s.push({ d: rect(772, 274.5, 120, 3), w: "mid", fill: true });
  s.push({ d: seg(832, 277, 832, 300) + seg(778, 281, 829, 296) + seg(778, 296, 829, 281) + seg(835, 281, 886, 296) + seg(835, 296, 886, 281), w: "mid" });
  s.push({ d: hatchH(774, 291, 116, 9, 1.6), w: "hair", opacity: 0.7 });
  s.push(...spring(800, 298, 15), ...spring(864, 298, 15));
  s.push(...buffers(770, 297, -1), ...buffers(894, 297, 1));

  /* Coupling wagon -> tender */
  s.push({ d: seg(900, 302, 912, 302) + circle(903.5, 302, 2) + circle(908, 302, 2), w: "fine" });

  /* Tender */
  s.push({ d: rect(912, 300, 104, 6), w: "mid", fill: true });
  let coal = `M918 268`;
  for (let x = 922; x <= 1010; x += 4) coal += `L${x} ${n(259 - Math.sin((x - 918) / 92 * Math.PI) * 6 + r() * 3.5)}`;
  coal += "L1010 268Z";
  s.push({ d: coal, w: "mid", fill: true });
  let stipple = "";
  for (let i = 0; i < 160; i++) {
    const x = 921 + r() * 87;
    const top = 259 - Math.sin((x - 918) / 92 * Math.PI) * 6 + 4;
    const y = top + r() * (268 - top);
    stipple += circle(x, y, 0.55 + r() * 0.6);
  }
  s.push({ d: stipple, w: "hair" });
  s.push({ d: rect(915, 266, 98, 34), w: "bold", fill: true });
  s.push({ d: rect(913, 263.5, 102, 3), w: "mid", fill: true });
  s.push({ d: rect(920, 271, 88, 24), w: "fine" });
  s.push({ d: cylinderH(915, 266, 98, 34), w: "hair", opacity: 0.85 });
  s.push(...spring(932, 298, 14), ...spring(964, 298, 14), ...spring(996, 298, 14));

  /* Coupling tender -> engine */
  s.push({ d: seg(1016, 302, 1024, 302), w: "mid" });

  /* Locomotive */
  // footplate and valance
  s.push({ d: rect(1022, 298, 232, 6), w: "bold", fill: true });
  s.push({ d: rect(1022, 304, 232, 5), w: "fine", fill: true });
  s.push({ d: hatchV(1022, 304, 232, 5, 2.2), w: "hair" });
  // cab side sheet & weatherboard
  s.push({ d: rect(1024, 284, 26, 14), w: "mid", fill: true });
  s.push({ d: hatchH(1024, 286, 26, 12, 2.4), w: "hair" });
  s.push({ d: "M1048 298L1048 238Q1052 232 1056 238L1056 298Z", w: "mid", fill: true });
  s.push({ d: circle(1052, 249, 2.6), w: "fine" });
  // driver
  s.push({ d: "M1028 298L1029.5 268Q1035 262 1041 268L1043 298Z", w: "mid", fill: true });
  s.push({ d: hatchV(1030, 270, 11, 28, 2), w: "hair" });
  s.push({ d: "M1040 272L1050 266", w: "mid" });
  s.push({ d: circle(1035.5, 258.5, 5), w: "mid", fill: true });
  s.push({ d: rect(1030, 247, 11, 6.5) + seg(1027, 253.5, 1044, 253.5), w: "mid", fill: true });
  // firebox (raised, round-topped)
  s.push({ d: "M1056 298L1056 246Q1068 233 1081 246L1081 298Z", w: "bold", fill: true });
  s.push({ d: cylinderV(1056, 248, 25, 50), w: "hair" });
  // safety valve
  s.push({ d: rect(1066, 228, 5, 10) + rect(1063.5, 225.5, 10, 3), w: "mid", fill: true });
  // boiler
  s.push({ d: rect(1081, 250, 148, 44), w: "bold", fill: true });
  s.push({ d: cylinderH(1081, 250, 148, 44), w: "fine" });
  s.push({ d: seg(1113, 250, 1113, 294) + seg(1116, 250, 1116, 294) + seg(1190, 250, 1190, 294) + seg(1193, 250, 1193, 294), w: "fine" });
  // handrail
  let rail = seg(1086, 262, 1224, 262);
  for (let x = 1094; x < 1224; x += 32) rail += circle(x, 262, 1.2);
  s.push({ d: rail, w: "fine" });
  // dome
  s.push({ d: "M1135 251Q1135 231 1150 229Q1165 231 1165 251Z", w: "bold", fill: true });
  s.push({ d: cylinderV(1135, 232, 30, 19) + rect(1147, 224.5, 6, 4.5), w: "fine" });
  // smokebox
  s.push({ d: "M1229 246L1243 246Q1253 246 1253 256L1253 289Q1253 298 1243 298L1229 298Z", w: "bold", fill: true });
  s.push({ d: hatchH(1229, 247, 24, 51, 2.1), w: "hair" });
  s.push({ d: seg(1229, 246, 1229, 298) + seg(1246, 260, 1250, 260) + seg(1246, 284, 1250, 284), w: "mid" });
  // chimney
  s.push({ d: "M1228 246Q1235 243 1234.5 236L1234.5 199L1231 193L1249 193L1245.5 199L1245.5 236Q1245 243 1252 246Z", w: "bold", fill: true });
  s.push({ d: cylinderV(1234.5, 199, 11, 40) + hatchH(1231, 193.6, 18, 5, 1.5), w: "hair" });
  s.push({ d: seg(1230, 190, 1250, 190) + seg(1231, 190, 1231, 193) + seg(1249, 190, 1249, 193), w: "mid" });
  // headlamp
  s.push({ d: rect(1246, 238, 7, 7), w: "mid", fill: true });
  // cylinder, slide bars, crosshead
  s.push({ d: rect(1196, 287, 36, 15), w: "bold", fill: true });
  s.push({ d: cylinderH(1196, 287, 36, 15), w: "hair" });
  s.push({ d: seg(1160, 292, 1196, 292) + seg(1160, 298, 1196, 298), w: "fine" });
  s.push({ d: rect(1167, 291, 9, 8), w: "mid", fill: true });
  s.push({ d: seg(1176, 295, 1196, 295), w: "mid" });
  // buffer beam + buffers
  s.push({ d: rect(1253, 292, 6, 16), w: "bold", fill: true });
  s.push({ d: hatchV(1253, 292, 6, 16, 1.6), w: "hair" });
  s.push(...buffers(1259, 296, 1));

  // wheels (drawn over the footplate)
  s.push(...wheel(800, 316, 14, 10), ...wheel(864, 316, 14, 10));
  s.push(...wheel(932, 316, 14, 10), ...wheel(964, 316, 14, 10), ...wheel(996, 316, 14, 10));
  s.push(...wheel(1064, 314, 16, 12), ...wheel(1140, 300, 30, 18), ...wheel(1214, 314, 16, 12));
  // splasher over the driving wheel
  s.push({ d: "M1104 298A36 36 0 0 1 1176 298L1172 298A32 32 0 0 0 1108 298Z", w: "mid", fill: true });
  s.push({ d: (() => { let d = ""; for (let a = 190; a < 350; a += 7) { const t = (a * Math.PI) / 180; d += seg(1140 + Math.cos(t) * 32.5, 298 + Math.sin(t) * 32.5, 1140 + Math.cos(t) * 35.5, 298 + Math.sin(t) * 35.5); } return d; })(), w: "hair" });
  // connecting rod: crosshead -> crank pin
  s.push({ d: seg(1171.5, 295, 1153, 309), w: "bold" });
  s.push({ d: circle(1153, 309, 2.6), w: "mid", fill: true });

  return s;
}

/* ---------- smoke ---------- */

export type SmokeResult = { outline: string[]; inner: string[] };

const FADE_LEVELS = [0.42, 0.62, 0.82, 1];

type Puff = { x: number; y: number; r: number };
type Pt = [number, number];

function distanceTransform(mask: Uint8Array, W: number, H: number) {
  const INF = 1e9;
  const d = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) d[i] = mask[i] ? INF : 0;
  const A = 1, B = Math.SQRT2;
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (d[i]) d[i] = Math.min(d[i], d[i - 1] + A, d[i - W] + A, d[i - W - 1] + B, d[i - W + 1] + B);
    }
  for (let y = H - 2; y > 0; y--)
    for (let x = W - 2; x > 0; x--) {
      const i = y * W + x;
      if (d[i]) d[i] = Math.min(d[i], d[i + 1] + A, d[i + W] + A, d[i + W + 1] + B, d[i + W - 1] + B);
    }
  for (let i = 0; i < W * H; i++) if (d[i] >= INF) d[i] = 0;
  return d;
}

/** Marching squares on a scalar field sampled every `step` px; returns chained polylines. */
function contours(field: (x: number, y: number) => number, W: number, H: number, step: number, level: number): Pt[][] {
  const gw = Math.floor(W / step), gh = Math.floor(H / step);
  const v = new Float32Array((gw + 1) * (gh + 1));
  for (let j = 0; j <= gh; j++) for (let i = 0; i <= gw; i++) v[j * (gw + 1) + i] = field(i * step, j * step);
  const at = (i: number, j: number) => v[j * (gw + 1) + i];
  const pts = new Map<string, Pt>();
  const adj = new Map<string, string[]>();
  const point = (k: string, x0: number, y0: number, x1: number, y1: number, a: number, b: number) => {
    if (!pts.has(k)) {
      const t = (level - a) / (b - a || 1e-6);
      pts.set(k, [(x0 + (x1 - x0) * t) * step, (y0 + (y1 - y0) * t) * step]);
    }
    return k;
  };
  const link = (a: string, b: string) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const tl = at(i, j), tr = at(i + 1, j), br = at(i + 1, j + 1), bl = at(i, j + 1);
      const c = (tl > level ? 8 : 0) | (tr > level ? 4 : 0) | (br > level ? 2 : 0) | (bl > level ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const T = () => point(`h${i},${j}`, i, j, i + 1, j, tl, tr);
      const R = () => point(`v${i + 1},${j}`, i + 1, j, i + 1, j + 1, tr, br);
      const Bm = () => point(`h${i},${j + 1}`, i, j + 1, i + 1, j + 1, bl, br);
      const L = () => point(`v${i},${j}`, i, j, i, j + 1, tl, bl);
      switch (c) {
        case 1: case 14: link(L(), Bm()); break;
        case 2: case 13: link(Bm(), R()); break;
        case 3: case 12: link(L(), R()); break;
        case 4: case 11: link(T(), R()); break;
        case 6: case 9: link(T(), Bm()); break;
        case 7: case 8: link(L(), T()); break;
        case 5: link(L(), T()); link(Bm(), R()); break;
        case 10: link(T(), R()); link(L(), Bm()); break;
      }
    }
  const used = new Set<string>();
  const lines: Pt[][] = [];
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const start of adj.keys()) {
    for (const next of adj.get(start)!) {
      if (used.has(edgeKey(start, next))) continue;
      const line: Pt[] = [pts.get(start)!];
      let prev = start, cur = next;
      used.add(edgeKey(prev, cur));
      for (;;) {
        line.push(pts.get(cur)!);
        const nb = adj.get(cur)!.find((k) => k !== prev && !used.has(edgeKey(cur, k)));
        if (!nb) break;
        used.add(edgeKey(cur, nb));
        prev = cur;
        cur = nb;
      }
      if (line.length > 2) lines.push(line);
    }
  }
  return lines;
}

/** One pass of Chaikin smoothing keeps the hand-engraved curves soft. */
function smooth(line: Pt[]): Pt[] {
  if (line.length < 3) return line;
  const out: Pt[] = [line[0]];
  for (let i = 0; i < line.length - 1; i++) {
    const [x0, y0] = line[i], [x1, y1] = line[i + 1];
    out.push([x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25], [x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75]);
  }
  out.push(line[line.length - 1]);
  return out;
}

/**
 * Builds engraved, billowing smoke that spells a word.
 *
 * 1. The word is rasterised; a distance transform says how thick each part of each glyph is.
 * 2. The glyphs are packed with round puffs sized to the local stroke width, plus a plume rising
 *    from the chimney into the last letter and wisps trailing off the first. The union of the
 *    puffs is the smoke silhouette: it reads as the word but has a soft, billowing edge.
 * 3. The silhouette is traced (outline), then nested contour lines follow it inward on the shadow
 *    side, like engraved shading; the fattest lobes get a small swirl.
 * 4. Opacity fades toward the far end, where the smoke thins out.
 */
export function buildSmoke(word: string, font: string): SmokeResult | null {
  if (typeof document === "undefined") return null;
  const W = VB_W;
  const H = RAIL_Y - 10;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = "#fff";
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  const width = ctx.measureText(word).width;
  const right = 1160;
  const baseline = 214;
  const left = right - width;
  ctx.fillText(word, left, baseline);

  const readMask = () => {
    const a = ctx.getImageData(0, 0, W, H).data;
    const m = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) m[i] = a[i * 4 + 3] > 127 ? 1 : 0;
    return m;
  };
  const glyphDist = distanceTransform(readMask(), W, H);

  // Pack the glyphs with puffs, largest first.
  const r = rng(77);
  const cands: Puff[] = [];
  for (let y = 2; y < H - 2; y += 2)
    for (let x = 2; x < W - 2; x += 2) {
      const d = glyphDist[y * W + x];
      if (d >= 2.2) cands.push({ x, y, r: Math.min(d * 1.08 + 2.6, 17) });
    }
  cands.sort((a, b) => b.r - a.r + (r() - 0.5) * 2);
  const puffs: Puff[] = [];
  const CELL = 24;
  const grid = new Map<number, Puff[]>();
  const gk = (x: number, y: number) => Math.floor(y / CELL) * 1000 + Math.floor(x / CELL);
  for (const c of cands) {
    let crowded = false;
    for (let dy = -1; dy <= 1 && !crowded; dy++)
      for (let dx = -1; dx <= 1 && !crowded; dx++) {
        const list = grid.get(gk(c.x + dx * CELL, c.y + dy * CELL));
        if (list?.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 0.82 * Math.max(p.r, c.r))) crowded = true;
      }
    if (crowded) continue;
    puffs.push(c);
    const k = gk(c.x, c.y);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(c);
  }

  // Cumulus lobes on the upward-facing edges, only where there is open sky above them
  // (so counters and the gaps between letters stay clear).
  const lobes: Puff[] = [];
  const gAt = (x: number, y: number) => {
    const xi = Math.round(x), yi = Math.round(y);
    return xi < 0 || yi < 0 || xi >= W || yi >= H ? 0 : glyphDist[yi * W + xi];
  };
  const edgeCands: { x: number; y: number; nx: number; ny: number }[] = [];
  for (let y = 3; y < H - 3; y++)
    for (let x = 3; x < W - 3; x++) {
      const d = glyphDist[y * W + x];
      if (d < 0.9 || d > 1.6) continue;
      const gx = gAt(x + 2, y) - gAt(x - 2, y);
      const gy = gAt(x, y + 2) - gAt(x, y - 2);
      const len = Math.hypot(gx, gy);
      if (!len) continue;
      const nx = -gx / len, ny = -gy / len;
      if (ny > -0.5) continue;
      let open = true;
      for (let t = 3; t <= 30 && open; t += 3) if (gAt(x + nx * t, y + ny * t) > 0) open = false;
      if (open) edgeCands.push({ x, y, nx, ny });
    }
  for (let i = edgeCands.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [edgeCands[i], edgeCands[j]] = [edgeCands[j], edgeCands[i]];
  }
  for (const e of edgeCands) {
    if (lobes.some((l) => Math.hypot(l.x - e.x, l.y - e.y) < 17)) continue;
    const rb = 7.5 + r() * 5.5;
    lobes.push({ x: e.x - e.nx * rb * 0.3, y: e.y - e.ny * rb * 0.3, r: rb });
  }
  puffs.push(...lobes);

  puffs.push(
    // plume: chimney -> up and back into the last letter
    { x: 1240, y: 182, r: 6 }, { x: 1237, y: 171, r: 8.5 }, { x: 1230, y: 159, r: 11 },
    { x: 1218, y: 148, r: 13.5 }, { x: 1201, y: 141, r: 15 }, { x: 1183, y: 142, r: 14 },
    { x: 1168, y: 148, r: 11 }, { x: 1214, y: 132, r: 9 }, { x: 1193, y: 127, r: 8 },
    // wisps thinning out past the first letter
    { x: left - 13, y: 176, r: 8 }, { x: left - 31, y: 165, r: 6.5 }, { x: left - 48, y: 172, r: 5 },
    { x: left - 61, y: 162, r: 3.8 }, { x: left - 72, y: 168, r: 2.8 },
    // a breath of steam from the dome
    { x: 1150, y: 221, r: 4 }, { x: 1141, y: 214, r: 5 }, { x: 1129, y: 211, r: 4 },
  );

  // Silhouette = union of puffs.
  ctx.clearRect(0, 0, W, H);
  for (const p of puffs) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  const dist = distanceTransform(readMask(), W, H);
  const sample = (x: number, y: number) => {
    const xi = Math.min(W - 1, Math.max(0, Math.round(x)));
    const yi = Math.min(H - 1, Math.max(0, Math.round(y)));
    return dist[yi * W + xi];
  };
  // softened field so deeper contours relax into smooth curves
  const field = (x: number, y: number) =>
    (sample(x, y) * 4 + sample(x - 2, y) + sample(x + 2, y) + sample(x, y - 2) + sample(x, y + 2)) / 8;

  const fade = (x: number) => {
    const t = Math.min(1, Math.max(0, (x - (left - 75)) / (width * 0.8)));
    return Math.min(FADE_LEVELS.length - 1, Math.floor(t * FADE_LEVELS.length));
  };
  const outline: string[] = FADE_LEVELS.map(() => "");
  const inner: string[] = FADE_LEVELS.map(() => "");

  const emit = (target: string[], line: Pt[], keep: (p: Pt, i: number) => boolean) => {
    let run: Pt[] = [];
    const flush = () => {
      if (run.length > 3) {
        const mid = run[Math.floor(run.length / 2)];
        const s = smooth(run);
        let d = `M${n(s[0][0])} ${n(s[0][1])}`;
        for (let i = 1; i < s.length; i += 2) d += `L${n(s[i][0])} ${n(s[i][1])}`;
        d += `L${n(s[s.length - 1][0])} ${n(s[s.length - 1][1])}`;
        target[fade(mid[0])] += d;
      }
      run = [];
    };
    line.forEach((p, i) => {
      if (keep(p, i)) run.push(p);
      else flush();
    });
    flush();
  };

  // Outline (the billowing edge)
  for (const line of contours(sample, W, H, 1.5, 0.6)) emit(outline, line, () => true);

  // Nested shading contours, kept on the shadow side (away from light coming from the upper left)
  const light: Pt = [-0.62, -0.78];
  const LEVELS = [3.2, 6.2, 9.4, 12.8];
  LEVELS.forEach((lvl, li) => {
    for (const line of contours(field, W, H, 2, lvl)) {
      emit(inner, line, ([x, y]) => {
        const gx = sample(x + 2, y) - sample(x - 2, y);
        const gy = sample(x, y + 2) - sample(x, y - 2);
        const len = Math.hypot(gx, gy) || 1;
        // outward normal = -gradient
        const facing = (-gx / len) * light[0] + (-gy / len) * light[1];
        return facing < 0.55 - li * 0.28;
      });
    }
  });

  // Engraved curls inside the cumulus lobes: a tightening spiral opening toward the light.
  for (const p of lobes) {
    if (p.r < 9.5 || r() > 0.55) continue;
    const pts: Pt[] = [];
    const a0 = -2.4 + (r() - 0.5) * 0.8;
    for (let t = 0; t <= 1.0001; t += 1 / 28) {
      const rad = p.r * 0.62 * (1 - t * 0.78);
      const a = a0 + t * Math.PI * 2.6;
      pts.push([p.x + 1 + Math.cos(a) * rad, p.y + 1 + Math.sin(a) * rad]);
    }
    let d = `M${n(pts[0][0])} ${n(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) d += `L${n(pts[i][0])} ${n(pts[i][1])}`;
    inner[fade(p.x)] += d;
  }

  return { outline, inner };
}

export const SMOKE_OPACITY = FADE_LEVELS;
