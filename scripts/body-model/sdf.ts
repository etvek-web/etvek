/**
 * Escultura de cabeza, cuello y hombros como campo de distancia con signo (SDF).
 *
 * Es la "fuente" del modelo public/models/cuerpo.glb: la genera
 * scripts/build-body-model.ts. No se usa en el navegador.
 *
 * La cabeza se esculpe en centímetros, en su propio marco (origen entre los
 * conductos auditivos, +z hacia la nariz); el resto del cuerpo en unidades de
 * la escena (≈ 2,8 cm), con el origen a la altura del cartílago tiroides.
 * Postura: cabeza inclinada hacia atrás, mentón arriba, como en una lámina del cuello.
 */

type V3 = [number, number, number];

const clamp = (x: number, a: number, b: number) => Math.min(Math.max(x, a), b);
const len = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);

function ellipsoid(px: number, py: number, pz: number, c: V3, r: V3) {
  const x = (px - c[0]) / r[0];
  const y = (py - c[1]) / r[1];
  const z = (pz - c[2]) / r[2];
  const k0 = len(x, y, z);
  const k1 = len(x / r[0], y / r[1], z / r[2]);
  return k1 === 0 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
}

function capsule(px: number, py: number, pz: number, a: V3, b: V3, r: number) {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const ax = px - a[0];
  const ay = py - a[1];
  const az = pz - a[2];
  const h = clamp((ax * bx + ay * by + az * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return len(ax - bx * h, ay - by * h, az - bz * h) - r;
}

/** Cono de puntas redondeadas (radio r1 en a, r2 en b). */
function roundCone(px: number, py: number, pz: number, a: V3, b: V3, r1: number, r2: number) {
  const bax = b[0] - a[0];
  const bay = b[1] - a[1];
  const baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const pax = px - a[0];
  const pay = py - a[1];
  const paz = pz - a[2];
  const y = pax * bax + pay * bay + paz * baz;
  const z = y - l2;
  const xx = len(pax * l2 - bax * y, pay * l2 - bay * y, paz * l2 - baz * y);
  const x2 = xx * xx;
  const y2 = y * y * l2;
  const z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

const smin = (a: number, b: number, k: number) => {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return b + (a - b) * h - k * h * (1 - h);
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

// ── Cabeza (cm) ─────────────────────────────────────────────────────────────

function ear(px: number, py: number, pz: number, side: number) {
  // Marco de la oreja: inclinada ~14° hacia atrás y apenas despegada del cráneo.
  const cx = side * 7.55;
  const cy = 0.4;
  const cz = -1.1;
  const t = 0.25;
  const dy = py - cy;
  const dz = pz - cz;
  const y = dy * Math.cos(t) - dz * Math.sin(t);
  const z = dy * Math.sin(t) + dz * Math.cos(t);
  const x = (px - cx) * side; // +x hacia afuera

  let d = ellipsoid(x, y, z, [0, 0, 0], [0.75, 3.15, 1.95]);
  // Hélix: se vacía el interior dejando el reborde.
  d = smax(d, -ellipsoid(x, y, z, [0.62, 0.15, 0.15], [0.55, 2.45, 1.35]), 0.22);
  // Concha, la cavidad que lleva al conducto.
  d = smax(d, -ellipsoid(x, y, z, [0.55, -0.55, 0.5], [0.6, 0.95, 0.75]), 0.25);
  // Trago, delante de la concha.
  d = smin(d, ellipsoid(x, y, z, [0.05, -0.65, 1.55], [0.35, 0.5, 0.35]), 0.2);
  return d;
}

export function headDistance(px: number, py: number, pz: number) {
  // Cráneo y frente.
  let d = ellipsoid(px, py, pz, [0, 3.6, -1.0], [7.45, 8.9, 9.6]);
  d = smin(d, ellipsoid(px, py, pz, [0, 5.4, 4.0], [5.6, 4.3, 5.0]), 1.5);
  // Macizo facial.
  d = smin(d, ellipsoid(px, py, pz, [0, -1.0, 4.2], [5.9, 6.4, 4.5]), 1.6);

  const ax = Math.abs(px); // simetría
  // Pómulos y mejillas.
  d = smin(d, ellipsoid(ax, py, pz, [4.65, 0.0, 6.0], [1.9, 1.4, 2.4]), 1.2);
  d = smin(d, ellipsoid(ax, py, pz, [3.3, -3.4, 6.4], [2.0, 2.2, 2.2]), 1.8);
  // Arco superciliar.
  d = smin(d, capsule(ax, py, pz, [0, 3.0, 8.0], [3.7, 2.9, 7.6], 0.95), 1.0);

  // Órbitas y párpados cerrados (como en la referencia: rostro sereno, ojos cerrados).
  d = smax(d, -(len(ax - 3.1, py - 1.4, pz - 9.0) - 1.75), 1.4);
  d = smin(d, ellipsoid(ax, py, pz, [3.1, 1.3, 7.45], [1.6, 1.2, 1.4]), 0.7);
  d = smax(d, -ellipsoid(ax, py, pz, [3.1, 1.05, 8.85], [1.35, 0.1, 0.45]), 0.12);

  // Nariz: dorso, punta, alas y fosas.
  d = smin(d, roundCone(px, py, pz, [0, 2.1, 8.85], [0, -2.9, 11.25], 0.55, 0.85), 0.6);
  d = smin(d, ellipsoid(px, py, pz, [0, -3.2, 11.25], [0.95, 0.9, 0.95]), 0.8);
  d = smin(d, ellipsoid(ax, py, pz, [1.2, -3.55, 10.05], [0.72, 0.68, 0.8]), 0.9);
  d = smax(d, -ellipsoid(ax, py, pz, [0.62, -4.15, 10.65], [0.42, 0.22, 0.55]), 0.15);

  // Boca: hocico, labios y comisura.
  d = smin(d, ellipsoid(px, py, pz, [0, -5.6, 7.2], [2.9, 2.6, 2.8]), 1.8);
  // Labio superior con arco de Cupido: dos lóbulos que se encuentran en el filtrum.
  d = smin(d, ellipsoid(ax, py, pz, [0.75, -5.4, 9.6], [1.55, 0.62, 0.8]), 0.6);
  d = smin(d, ellipsoid(px, py, pz, [0, -6.55, 9.4], [1.95, 0.7, 0.85]), 0.6);
  d = smax(d, -ellipsoid(px, py, pz, [0, -5.98, 10.2], [2.25, 0.09, 0.75]), 0.1);
  // Surco del filtrum.
  d = smax(d, -capsule(px, py, pz, [0, -4.55, 10.15], [0, -5.0, 10.45], 0.22), 0.2);

  // Mentón y mandíbula.
  d = smin(d, ellipsoid(px, py, pz, [0, -8.7, 8.3], [2.5, 1.8, 1.6]), 1.2);
  d = smax(d, -ellipsoid(px, py, pz, [0, -7.35, 10.05], [1.8, 0.35, 0.55]), 0.4);
  d = smin(d, capsule(ax, py, pz, [5.3, -6.0, 0.3], [2.0, -9.1, 6.8], 0.95), 1.6);
  d = smin(d, capsule(ax, py, pz, [5.7, -1.0, -0.3], [5.3, -6.0, 0.3], 0.9), 1.4);
  // Piso de la boca, que se funde con el cuello.
  d = smin(d, ellipsoid(px, py, pz, [0, -8.0, 3.4], [4.2, 2.0, 4.0]), 1.5);

  // Orejas.
  d = smin(d, ear(px, py, pz, 1), 0.6);
  d = smin(d, ear(px, py, pz, -1), 0.6);
  return d;
}

// ── Postura: dónde va la cabeza en la escena ───────────────────────────────

export const CM_PER_UNIT = 2.8;
/** Conducto auditivo (origen de la cabeza), con la cabeza derecha. */
const EAR_WORLD: V3 = [0, 5.5, -0.9];
/** La cabeza pivota cerca del atlas. */
const PIVOT: V3 = [0, 3.6, -1.7];
const TILT = -0.3; // negativo: el mentón sube

const cosT = Math.cos(TILT);
const sinT = Math.sin(TILT);

/** Escena (unidades) → marco de la cabeza (cm). */
function toHead(px: number, py: number, pz: number, out: V3) {
  // Deshace la inclinación alrededor del pivote (rotación de -TILT en x).
  const y = py - PIVOT[1];
  const z = pz - PIVOT[2];
  const ry = y * cosT + z * sinT;
  const rz = -y * sinT + z * cosT;
  out[0] = (px - EAR_WORLD[0]) * CM_PER_UNIT;
  out[1] = (ry + PIVOT[1] - EAR_WORLD[1]) * CM_PER_UNIT;
  out[2] = (rz + PIVOT[2] - EAR_WORLD[2]) * CM_PER_UNIT;
  return out;
}

/** Marco de la cabeza (cm) → escena (unidades). */
function fromHead(hx: number, hy: number, hz: number): V3 {
  const x = hx / CM_PER_UNIT + EAR_WORLD[0];
  const y = hy / CM_PER_UNIT + EAR_WORLD[1] - PIVOT[1];
  const z = hz / CM_PER_UNIT + EAR_WORLD[2] - PIVOT[2];
  return [x, y * cosT - z * sinT + PIVOT[1], y * sinT + z * cosT + PIVOT[2]];
}

// Apófisis mastoides, detrás de la oreja: origen del esternocleidomastoideo.
const MASTOID_L = fromHead(5.6, -2.6, -2.6);
const MASTOID_R = fromHead(-5.6, -2.6, -2.6);

const headPoint: V3 = [0, 0, 0];

/** Distancia (en unidades de la escena) a la superficie del cuerpo. */
export function bodyDistance(px: number, py: number, pz: number) {
  toHead(px, py, pz, headPoint);
  let d = headDistance(headPoint[0], headPoint[1], headPoint[2]) / CM_PER_UNIT;

  const ax = Math.abs(px);
  // Cuello, algo más ancho que profundo.
  const neck = capsule(px / 1.06, py, pz, [0, -3.8, -0.85], [0, 4.4, -1.55], 1.8);
  d = smin(d, neck, 1.0);
  // Nuez de Adán: la piel sobre la prominencia del tiroides.
  d = smin(d, ellipsoid(px, py, pz, [0, 0.4, 0.66], [0.5, 0.75, 0.4]), 0.35);

  // Esternocleidomastoideos: la "V" que enmarca la laringe.
  const mastoid = px >= 0 ? MASTOID_L : MASTOID_R;
  d = smin(d, capsule(px, py, pz, mastoid, [Math.sign(px || 1) * 0.6, -2.9, 0.5], 0.45), 0.9);

  // Clavículas y escotadura del esternón.
  d = smin(d, capsule(ax, py, pz, [0.75, -3.25, 0.45], [5.3, -3.5, -0.75], 0.33), 0.45);
  d = smax(d, -(len(px, py + 2.9, pz - 1.0) - 0.3), 0.6);

  // Hombros y pecho.
  d = smin(d, ellipsoid(px, py, pz, [0, -6.2, -0.9], [6.4, 3.3, 2.7]), 1.4);
  d = smin(d, ellipsoid(ax, py, pz, [2.6, -5.2, 0.5], [2.6, 1.6, 1.3]), 1.0);
  d = smin(d, ellipsoid(ax, py, pz, [6.0, -4.9, -0.9], [1.7, 2.0, 1.9]), 1.2);
  d = smin(d, capsule(ax, py, pz, [0.8, -1.4, -1.8], [5.6, -3.9, -1.3], 1.0), 1.3);
  return d;
}
