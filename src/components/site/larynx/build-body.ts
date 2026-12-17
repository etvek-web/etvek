import * as THREE from "three";
import { MarchingCubes } from "three/examples/jsm/objects/MarchingCubes.js";

/**
 * Silueta translúcida de cabeza, cuello y hombros, para que se entienda dónde
 * está la laringe. Se modela como un campo de distancia (formas suaves unidas)
 * y se convierte en malla con marching cubes, una sola vez al montar el visor.
 *
 * Unidades: las mismas de la laringe procedimental (≈ 2,8 cm por unidad).
 * Origen a la altura del cartílago tiroides; +z es el frente, +y arriba.
 */

type Vec = THREE.Vector3;

const sdEllipsoid = (p: Vec, c: [number, number, number], r: [number, number, number]) => {
  const x = (p.x - c[0]) / r[0];
  const y = (p.y - c[1]) / r[1];
  const z = (p.z - c[2]) / r[2];
  const k0 = Math.sqrt(x * x + y * y + z * z);
  const x2 = x / r[0];
  const y2 = y / r[1];
  const z2 = z / r[2];
  const k1 = Math.sqrt(x2 * x2 + y2 * y2 + z2 * z2);
  return k1 === 0 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
};

const sdCapsule = (
  p: Vec,
  a: [number, number, number],
  b: [number, number, number],
  r: number,
  sx = 1,
) => {
  const px = (p.x - a[0]) / sx;
  const py = p.y - a[1];
  const pz = p.z - a[2];
  const bx = (b[0] - a[0]) / sx;
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const h = THREE.MathUtils.clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  const dx = px - bx * h;
  const dy = py - by * h;
  const dz = pz - bz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
};

const smin = (a: number, b: number, k: number) => {
  const h = THREE.MathUtils.clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return THREE.MathUtils.lerp(b, a, h) - k * h * (1 - h);
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

/** Cabeza inclinada hacia atrás (mentón arriba), como en una lámina de anatomía del cuello. */
export const HEAD_PIVOT = new THREE.Vector3(0, 3.0, -1.2);
export const HEAD_TILT = -0.32;

function headDistance(q: Vec) {
  let d = sdEllipsoid(q, [0, 6.4, -0.9], [2.75, 3.0, 3.3]); // cráneo
  d = smin(d, sdEllipsoid(q, [0, 4.9, 0.6], [2.35, 2.9, 2.3]), 0.6); // cara
  d = smin(d, sdEllipsoid(q, [0, 3.45, 0.55], [2.05, 1.45, 2.25]), 0.7); // mandíbula
  d = smin(d, sdEllipsoid(q, [0, 2.75, 2.15], [1.0, 0.78, 0.8]), 0.5); // mentón
  d = smin(d, sdEllipsoid(q, [0, 3.78, 2.55], [0.85, 0.36, 0.45]), 0.3); // labios
  d = smin(d, sdEllipsoid(q, [0, 6.3, 2.3], [1.9, 0.45, 0.6]), 0.4); // arco superciliar
  d = smin(d, sdEllipsoid(q, [0, 5.0, 3.0], [0.42, 1.05, 0.75]), 0.3); // dorso nasal
  d = smin(d, sdEllipsoid(q, [0, 4.3, 3.55], [0.5, 0.42, 0.48]), 0.25); // punta de la nariz
  for (const side of [1, -1]) {
    d = smin(d, sdEllipsoid(q, [side * 2.45, 5.3, -0.55], [0.35, 1.0, 0.65]), 0.2); // oreja
    d = smin(d, sdCapsule(q, [side * 1.9, 3.3, -0.9], [side * 0.5, 2.75, 1.9], 0.5), 0.5); // rama de la mandíbula
    // Cuencas de los ojos.
    const eye = new THREE.Vector3(q.x - side * 0.95, q.y - 5.75, q.z - 2.8);
    d = smax(d, -(eye.length() - 0.42), 0.3);
  }
  return d;
}

function bodyDistance(p: Vec, scratch: Vec) {
  // La cabeza se evalúa en su propio marco, deshaciendo la inclinación.
  scratch.copy(p).sub(HEAD_PIVOT).applyAxisAngle(new THREE.Vector3(1, 0, 0), -HEAD_TILT).add(HEAD_PIVOT);
  let d = headDistance(scratch);

  // Cuello: un poco más ancho que profundo; la laringe queda contra el frente.
  const neck = sdCapsule(p, [0, -3.6, -1.0], [0, 3.6, -1.4], 1.8, 1.08);
  d = smin(d, neck, 0.9);

  // Hombros y parte alta del pecho.
  d = smin(d, sdEllipsoid(p, [0, -5.9, -0.9], [6.6, 3.0, 2.6]), 1.5);
  for (const side of [1, -1]) {
    d = smin(d, sdCapsule(p, [side * 0.8, -1.6, -1.6], [side * 5.6, -3.9, -1.2], 1.0), 1.2); // trapecio
  }
  return d;
}

/** Construye la malla del cuerpo. Devuelve una geometría en unidades de la escena. */
export function buildBodyGeometry(resolution = 84) {
  const SIDE = 19;
  const CENTER = new THREE.Vector3(0, 1.6, 0);
  const half = SIDE / 2;

  const mc = new MarchingCubes(resolution, new THREE.MeshBasicMaterial(), false, false, 200000);
  mc.isolation = 0;

  const p = new THREE.Vector3();
  const scratch = new THREE.Vector3();
  const h = mc.size / 2;
  for (let z = 0; z < mc.size; z += 1) {
    for (let y = 0; y < mc.size; y += 1) {
      for (let x = 0; x < mc.size; x += 1) {
        p.set(((x - h) / h) * half, ((y - h) / h) * half, ((z - h) / h) * half).add(CENTER);
        mc.field[mc.size2 * z + mc.size * y + x] = -bodyDistance(p, scratch);
      }
    }
  }
  mc.update();

  const count = mc.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const sourcePositions = mc.geometry.getAttribute("position").array as Float32Array;
  const sourceNormals = mc.geometry.getAttribute("normal").array as Float32Array;
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = sourcePositions[i * 3] * half + CENTER.x;
    positions[i * 3 + 1] = sourcePositions[i * 3 + 1] * half + CENTER.y;
    positions[i * 3 + 2] = sourcePositions[i * 3 + 2] * half + CENTER.z;
    normals[i * 3] = sourceNormals[i * 3];
    normals[i * 3 + 1] = sourceNormals[i * 3 + 1];
    normals[i * 3 + 2] = sourceNormals[i * 3 + 2];
  }
  mc.geometry.dispose();
  (mc.material as THREE.Material).dispose();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return geometry;
}

/** Vértebras cervicales, apenas insinuadas detrás de la tráquea. */
export function buildSpineGeometries() {
  const geometries: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 8; k += 1) {
    const y = 2.4 - k * 0.78;
    const z = -1.75 - k * 0.02;
    const body = new THREE.CylinderGeometry(0.5, 0.5, 0.46, 18);
    body.scale(1.15, 1, 1);
    body.translate(0, y, z);
    geometries.push(body);
    const process = new THREE.BoxGeometry(0.22, 0.26, 0.7);
    process.translate(0, y - 0.08, z - 0.8);
    geometries.push(process);
    for (const side of [1, -1]) {
      const transverse = new THREE.BoxGeometry(0.45, 0.2, 0.26);
      transverse.translate(side * 0.7, y, z - 0.25);
      geometries.push(transverse);
    }
  }
  return geometries;
}
