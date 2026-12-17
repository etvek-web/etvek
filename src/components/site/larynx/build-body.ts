import * as THREE from "three";

/**
 * Cuerpo que envuelve a la laringe.
 *
 * La silueta de cabeza, cuello y hombros es un modelo pregenerado
 * (public/models/cuerpo.glb, ver scripts/build-body-model.ts) en las mismas
 * unidades de la escena: origen a la altura del tiroides, ≈ 2,8 cm por unidad.
 * Acá sólo se prepara su geometría y se arman las vértebras, que son baratas.
 */

export const BODY_MODEL_URL = "/models/cuerpo.glb";

/**
 * Extrae la geometría del .glb en unidades de la escena: el modelo llega
 * cuantizado (enteros normalizados + transformación del nodo), y el shader
 * necesita posiciones reales para el desvanecido inferior.
 */
export function bodyGeometryFromGltf(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  let mesh: THREE.Mesh | undefined;
  root.traverse((child) => {
    if (!mesh && (child as THREE.Mesh).isMesh) mesh = child as THREE.Mesh;
  });
  if (!mesh) throw new Error("El modelo del cuerpo no tiene mallas.");

  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  for (const name of ["position", "normal"] as const) {
    const attribute = source.getAttribute(name);
    const array = new Float32Array(attribute.count * 3);
    for (let i = 0; i < attribute.count; i += 1) {
      array[i * 3] = attribute.getX(i);
      array[i * 3 + 1] = attribute.getY(i);
      array[i * 3 + 2] = attribute.getZ(i);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(array, 3));
  }
  if (source.index) geometry.setIndex(source.index.clone());
  geometry.applyMatrix4(mesh.matrixWorld);
  geometry.getAttribute("normal").needsUpdate = true;
  return geometry;
}

/** Vértebras cervicales, apenas insinuadas detrás de la tráquea. */
export function buildSpineGeometries() {
  const geometries: THREE.BufferGeometry[] = [];
  // De la base del cráneo hasta la primera dorsal.
  for (let k = 0; k < 9; k += 1) {
    const y = 3.3 - k * 0.78;
    const z = -1.75 - k * 0.02;
    const body = new THREE.CylinderGeometry(0.5, 0.5, 0.42, 24);
    body.scale(1.15, 1, 1);
    body.translate(0, y, z);
    geometries.push(body);
    // Apófisis espinosa (hacia atrás) y transversas (a los lados), redondeadas.
    const spinous = new THREE.CapsuleGeometry(0.12, 0.55, 4, 10);
    spinous.rotateX(Math.PI / 2 + 0.35);
    spinous.translate(0, y - 0.12, z - 0.78);
    geometries.push(spinous);
    for (const side of [1, -1]) {
      const transverse = new THREE.CapsuleGeometry(0.1, 0.32, 4, 10);
      transverse.rotateZ(Math.PI / 2);
      transverse.rotateY(side * 0.5);
      transverse.translate(side * 0.68, y, z - 0.28);
      geometries.push(transverse);
    }
  }
  return geometries;
}
