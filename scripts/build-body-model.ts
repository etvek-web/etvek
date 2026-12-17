/**
 * Genera public/models/cuerpo.glb: la silueta de cabeza, cuello y hombros que
 * envuelve a la laringe 3D del hero.
 *
 * Uso: npx tsx scripts/build-body-model.ts [resolución=256]
 *
 * Se muestrea el campo de distancia de scripts/body-model/sdf.ts en una grilla,
 * se extrae la superficie con marching cubes, se calculan normales exactas a
 * partir del campo, se simplifica la malla y se comprime con meshopt.
 * Se corre sólo cuando cambia la escultura; el .glb resultante se versiona.
 */
import { mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as THREE from "three";
import { MarchingCubes } from "three/examples/jsm/objects/MarchingCubes.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, simplify, weld } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { bodyDistance } from "./body-model/sdf";

const RESOLUTION = Number(process.argv[2] ?? 256);
const OUTPUT = resolve(process.cwd(), "public/models/cuerpo.glb");

// Volumen muestreado, en unidades de la escena: del pecho a la coronilla.
const SIDE = 18.5;
const CENTER = new THREE.Vector3(0, 1.2, -0.5);
const HALF = SIDE / 2;

async function main() {
  const started = Date.now();
  const mc = new MarchingCubes(RESOLUTION, new THREE.MeshBasicMaterial(), false, false, 1_500_000);
  mc.isolation = 0;

  const h = mc.size / 2;
  for (let z = 0; z < mc.size; z += 1) {
    const pz = ((z - h) / h) * HALF + CENTER.z;
    for (let y = 0; y < mc.size; y += 1) {
      const py = ((y - h) / h) * HALF + CENTER.y;
      const row = mc.size2 * z + mc.size * y;
      for (let x = 0; x < mc.size; x += 1) {
        const px = ((x - h) / h) * HALF + CENTER.x;
        mc.field[row + x] = -bodyDistance(px, py, pz);
      }
    }
  }
  console.log(`campo muestreado (${RESOLUTION}³) en ${((Date.now() - started) / 1000).toFixed(1)} s`);
  mc.update();

  const vertexCount = mc.count;
  const source = mc.geometry.getAttribute("position").array as Float32Array;
  const raw = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i += 1) {
    raw[i * 3] = source[i * 3] * HALF + CENTER.x;
    raw[i * 3 + 1] = source[i * 3 + 1] * HALF + CENTER.y;
    raw[i * 3 + 2] = source[i * 3 + 2] * HALF + CENTER.z;
  }
  const soup = new THREE.BufferGeometry();
  soup.setAttribute("position", new THREE.BufferAttribute(raw, 3));
  const welded = mergeVertices(soup, 1e-5);
  const positions = new Float32Array(welded.getAttribute("position").array);
  const indices = welded.getIndex()!.array;
  console.log(`marching cubes: ${indices.length / 3} triángulos, ${positions.length / 3} vértices`);

  // Normales exactas: el gradiente del campo de distancia.
  const normals = new Float32Array(positions.length);
  const e = 0.004;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    const nx = bodyDistance(x + e, y, z) - bodyDistance(x - e, y, z);
    const ny = bodyDistance(x, y + e, z) - bodyDistance(x, y - e, z);
    const nz = bodyDistance(x, y, z + e) - bodyDistance(x, y, z - e);
    const l = Math.hypot(nx, ny, nz) || 1;
    normals[i] = nx / l;
    normals[i + 1] = ny / l;
    normals[i + 2] = nz / l;
  }

  const document = new Document();
  const buffer = document.createBuffer();
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(positions).setBuffer(buffer))
    .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setArray(normals).setBuffer(buffer))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer));
  const mesh = document.createMesh("cuerpo").addPrimitive(primitive);
  const node = document.createNode("cuerpo").setMesh(mesh);
  document.createScene("escena").addChild(node);

  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  await document.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.3, error: 0.0003 }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );

  const after = document.getRoot().listMeshes()[0].listPrimitives()[0];
  console.log(`simplificada: ${after.getIndices()!.getCount() / 3} triángulos`);

  mkdirSync(dirname(OUTPUT), { recursive: true });
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    "meshopt.encoder": MeshoptEncoder,
  });
  await io.write(OUTPUT, document);
  console.log(`${OUTPUT}: ${(statSync(OUTPUT).size / 1024).toFixed(0)} KB en ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
