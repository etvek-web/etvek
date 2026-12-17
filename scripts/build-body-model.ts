/**
 * Genera public/models/cuerpo.glb: la silueta de cabeza, cuello y hombros que
 * envuelve a la laringe 3D del hero.
 *
 * 1. python scripts/body-model/build_body.py /tmp/cuerpo-raw.glb
 *    (Blender como módulo: `pip install bpy`; parte de la malla base CC0 de MakeHuman)
 * 2. npx tsx scripts/build-body-model.ts /tmp/cuerpo-raw.glb
 *    (simplifica y comprime con meshopt; el resultado se versiona)
 */
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

const INPUT = process.argv[2];
const OUTPUT = resolve(process.cwd(), "public/models/cuerpo.glb");

async function main() {
  if (!INPUT) throw new Error("Falta el .glb de entrada (ver el encabezado de este script).");
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    "meshopt.encoder": MeshoptEncoder,
  });
  const document = await io.read(resolve(INPUT));
  const triangles = () =>
    document
      .getRoot()
      .listMeshes()
      .flatMap((mesh) => mesh.listPrimitives())
      .reduce((sum, primitive) => sum + (primitive.getIndices()?.getCount() ?? 0) / 3, 0);

  console.log(`entrada: ${triangles()} triángulos`);
  await document.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.5, error: 0.0002 }),
    prune(),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  console.log(`simplificada: ${triangles()} triángulos`);

  await io.write(OUTPUT, document);
  console.log(`${OUTPUT}: ${(statSync(OUTPUT).size / 1024).toFixed(0)} KB`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
