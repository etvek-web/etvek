"""
Genera la silueta de cabeza, cuello y hombros del visor 3D a partir de la malla
base de MakeHuman (CC0 desde 2020, ver LICENSE en makehumancommunity/makehuman).

Pasos: aplica los targets de hombre adulto y de párpados cerrados, inclina la
cabeza hacia atrás (mentón arriba, como en una lámina del cuello), recorta a la
altura del pecho y de los hombros, cierra los huecos de los ojos, subdivide y
exporta un .glb en las unidades de la escena (≈ 2,8 cm por unidad, origen a la
altura del cartílago tiroides).

Uso (requiere Blender como módulo de Python: `pip install bpy`):
    python scripts/body-model/build_body.py <salida.glb>
Después: npx tsx scripts/build-body-model.ts  (simplifica y comprime con meshopt)
"""

import os
import sys
import urllib.request

import bpy  # noqa: I001 — bpy tiene que importarse antes que bmesh
import bmesh
import numpy as np
from mathutils import Vector

SOURCE = "https://raw.githubusercontent.com/makehumancommunity/makehuman/master/makehuman/data"
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
TARGETS = [
    ("targets/macrodetails/caucasian-male-young.target", 1.0),
    ("targets/macrodetails/universal-male-young-averagemuscle-averageweight.target", 1.0),
    ("targets/expression/units/caucasian/eye-left-closure.target", 1.0),
    ("targets/expression/units/caucasian/eye-right-closure.target", 1.0),
]

# Unidades de MakeHuman: decímetros, Y arriba, Z al frente.
SCALE = 10 / 2.8  # dm → unidades de la escena
THYROID_MH = np.array([0.0, 6.66, 0.9])  # piel sobre la prominencia laríngea
THYROID_SCENE = np.array([0.0, 0.45, 0.97])
HEAD_PIVOT = np.array([0.0, 7.0, -0.3])  # cerca del atlas
HEAD_TILT = -0.38  # rad; negativo: el mentón sube
CHEST_CUT = 4.0  # dm
SHOULDER_CUT = 2.4  # dm


def fetch(path):
    os.makedirs(CACHE, exist_ok=True)
    local = os.path.join(CACHE, path.replace("/", "_"))
    if not os.path.exists(local):
        urllib.request.urlretrieve(f"{SOURCE}/{path}", local)
    return local


def load_base():
    verts, faces, groups, group = [], [], [], None
    with open(fetch("3dobjs/base.obj")) as handle:
        for line in handle:
            if line.startswith("v "):
                verts.append([float(x) for x in line.split()[1:4]])
            elif line.startswith("g "):
                group = line.split()[1]
            elif line.startswith("f "):
                faces.append([int(t.split("/")[0]) - 1 for t in line.split()[1:]])
                groups.append(group)
    return np.array(verts), faces, groups


def apply_target(verts, path, weight):
    with open(fetch(path)) as handle:
        for line in handle:
            if line.startswith("#") or not line.strip():
                continue
            index, dx, dy, dz = line.split()
            verts[int(index)] += weight * np.array([float(dx), float(dy), float(dz)])


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def tilt_head(verts):
    """Rota la cabeza alrededor del atlas, con un peso suave a lo largo del cuello."""
    weight = smoothstep(6.6, 7.35, verts[:, 1])
    angle = HEAD_TILT * weight
    y = verts[:, 1] - HEAD_PIVOT[1]
    z = verts[:, 2] - HEAD_PIVOT[2]
    c, s = np.cos(angle), np.sin(angle)
    verts[:, 1] = y * c - z * s + HEAD_PIVOT[1]
    verts[:, 2] = y * s + z * c + HEAD_PIVOT[2]


def main(output):
    verts, faces, groups = load_base()
    for path, weight in TARGETS:
        apply_target(verts, path, weight)
    tilt_head(verts)
    scene_verts = (verts - THYROID_MH) * SCALE + THYROID_SCENE

    body_faces = [f for f, g in zip(faces, groups) if g == "body"]
    used = sorted({i for f in body_faces for i in f})
    remap = {old: new for new, old in enumerate(used)}

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new("cuerpo")
    # Blender es Z arriba: (x, y, z) de la escena → (x, -z, y). El exportador de
    # glTF deshace el cambio.
    blender_verts = [(v[0], -v[2], v[1]) for v in scene_verts[used]]
    mesh.from_pydata(blender_verts, [], [[remap[i] for i in f] for f in body_faces])
    obj = bpy.data.objects.new("cuerpo", mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    bm.from_mesh(mesh)

    # Recortes: pecho y brazos. Coordenadas de Blender (z arriba).
    chest = (CHEST_CUT - THYROID_MH[1]) * SCALE + THYROID_SCENE[1]
    shoulder = SHOULDER_CUT * SCALE
    for co, no in [
        ((0, 0, chest), (0, 0, -1)),
        ((shoulder, 0, 0), (1, 0, 0)),
        ((-shoulder, 0, 0), (-1, 0, 0)),
    ]:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no, clear_outer=True)

    # Huecos de los ojos (y cualquier otro chico): se cierran con un abanico
    # cuyo centro se adelanta apenas, para que se lea como párpado.
    result = bmesh.ops.holes_fill(bm, edges=bm.edges[:], sides=48)
    # Los cortes de los brazos también son huecos: ésos quedan abiertos.
    cuts = [f for f in result["faces"] if f.calc_center_median().z < 2.5]
    bmesh.ops.delete(bm, geom=cuts, context="FACES_ONLY")
    for face in [f for f in result["faces"] if f.is_valid]:
        center = face.calc_center_median()
        normal = face.normal.copy()
        poked = bmesh.ops.poke(bm, faces=[face])
        for vert in poked["verts"]:
            vert.co = center + normal * 0.06
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    for polygon in mesh.polygons:
        polygon.use_smooth = True

    subsurf = obj.modifiers.new("subdivision", "SUBSURF")
    subsurf.levels = 2
    subsurf.render_levels = 2
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=subsurf.name)

    bpy.ops.export_scene.gltf(
        filepath=output,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=False,
        export_materials="NONE",
        export_yup=True,
    )
    print(f"{output}: {len(obj.data.polygons)} caras")


if __name__ == "__main__":
    main(os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "cuerpo-raw.glb"))
