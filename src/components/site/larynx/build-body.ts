import * as THREE from "three";

/**
 * Cuerpo que envuelve a la laringe.
 *
 * La silueta de cabeza, cuello y hombros es un modelo pregenerado
 * (public/models/cuerpo.glb, ver scripts/build-body-model.ts) en las mismas
 * unidades de la escena: origen a la altura del tiroides, ≈ 2,8 cm por unidad.
 * Acá sólo se prepara su geometría.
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
