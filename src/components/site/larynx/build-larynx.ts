import * as THREE from "three";
import { buildSpineGeometries } from "./build-body";

/**
 * Laringe 3D construida por código, con el look de lámina de rayos X:
 * cartílagos rosa translúcidos, borde iluminado (fresnel) y brillo especular.
 *
 * No es un escaneo médico, pero respeta la anatomía que la hace reconocible:
 * hueso hioides, cartílago tiroides (dos láminas en V con la escotadura y los
 * cuernos), epiglotis, cricoides en anillo de sello, aritenoides, pliegues
 * vocales y anillos traqueales en "C" que se desvanecen hacia abajo.
 *
 * La laringe va dentro de una silueta translúcida de cabeza, cuello y hombros
 * (ver build-body.ts) para que se entienda qué es y dónde está.
 *
 * Si se carga un modelo .glb desde /admin, reemplaza sólo a la laringe: el
 * cuerpo se mantiene.
 */

export const PALETTE = {
  ink: 0x111111,
  clinic: 0x005a9c,
  clinicLight: 0x2a7fc0,
  gold: 0xc5a059,
  paper: 0xffffff,
};

const PINK = {
  base: 0xd9339f,
  deep: 0x9c1f78,
  rim: 0xffb3ee,
  pearl: 0xffd9f3,
};

type Built = {
  /** Toda la escena: cuerpo translúcido + laringe. */
  group: THREE.Group;
  /** Lugar de la laringe dentro del cuello; un .glb propio se coloca acá. */
  anchor: THREE.Group;
  /** La laringe procedimental (hija de `anchor`). */
  larynx: THREE.Group;
  disposeLarynx: () => void;
  /** Coloca la silueta del cuerpo (llega aparte, desde public/models/cuerpo.glb). */
  setBody: (geometry: THREE.BufferGeometry) => void;
  dispose: () => void;
};
type SurfaceFn = (u: number, v: number, target: THREE.Vector3) => THREE.Vector3;

const smooth = (edge0: number, edge1: number, x: number) => THREE.MathUtils.smoothstep(x, edge0, edge1);

// ── Material: translúcido con borde brillante, como en una ilustración de rayos X.
const vertexShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vY;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = -mv.xyz;
    vY = position.y;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uDeep;
  uniform vec3 uRim;
  uniform float uOpacity;
  uniform vec2 uFade;
  uniform vec3 uAlpha; // base, fresnel, potencia del fresnel
  uniform float uSpec;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vY;
  void main() {
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(vView);
    float facing = clamp(dot(n, v), 0.0, 1.0);
    float fres = pow(1.0 - facing, uAlpha.z);

    vec3 lightDir = normalize(vec3(0.45, 0.75, 0.55));
    float diffuse = max(dot(n, lightDir), 0.0);
    vec3 halfDir = normalize(lightDir + v);
    float spec = pow(max(dot(n, halfDir), 0.0), 48.0);

    vec3 color = mix(uDeep, uColor, 0.35 + 0.65 * diffuse);
    color += uRim * fres * 1.1;
    spec *= uSpec;
    color += vec3(1.0, 0.92, 0.98) * spec * 0.9;

    float alpha = uOpacity * (uAlpha.x + uAlpha.y * fres + 0.6 * uAlpha.x * diffuse + spec * 0.5);
    alpha *= smoothstep(uFade.x, uFade.y, vY);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

function xrayMaterial({
  color = PINK.base,
  deep = PINK.deep,
  rim = PINK.rim,
  opacity = 1,
  fade = [-100, -99] as [number, number],
  alpha = [0.2, 0.78, 2.4] as [number, number, number],
  specular = 1,
  side = THREE.DoubleSide as THREE.Side,
} = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uDeep: { value: new THREE.Color(deep) },
      uRim: { value: new THREE.Color(rim) },
      uOpacity: { value: opacity },
      uFade: { value: new THREE.Vector2(fade[0], fade[1]) },
      uAlpha: { value: new THREE.Vector3(...alpha) },
      uSpec: { value: specular },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side,
  });
}

/**
 * Convierte una superficie paramétrica en un sólido delgado (dos caras más los
 * bordes), para que los cartílagos tengan espesor real y el fresnel marque el canto.
 */
function thickSurface(
  fn: SurfaceFn,
  uSeg: number,
  vSeg: number,
  thickness: number | ((u: number, v: number) => number),
  closedU = false,
) {
  const front: THREE.Vector3[] = [];
  const back: THREE.Vector3[] = [];
  const p = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const du = new THREE.Vector3();
  const dv = new THREE.Vector3();
  const n = new THREE.Vector3();
  const lastNormal = new THREE.Vector3(0, 0, 1);
  const e = 1e-3;

  for (let j = 0; j <= vSeg; j += 1) {
    for (let i = 0; i <= uSeg; i += 1) {
      const u = i / uSeg;
      const v = j / vSeg;
      fn(u, v, p);

      const u0 = closedU ? (u - e + 1) % 1 : Math.max(u - e, 0);
      const u1 = closedU ? (u + e) % 1 : Math.min(u + e, 1);
      du.subVectors(fn(u1, v, a), fn(u0, v, b));
      dv.subVectors(fn(u, Math.min(v + e, 1), a), fn(u, Math.max(v - e, 0), b));
      n.crossVectors(du, dv);
      if (n.lengthSq() < 1e-14) n.copy(lastNormal);
      else n.normalize();
      lastNormal.copy(n);

      const t = (typeof thickness === "number" ? thickness : thickness(u, v)) / 2;
      front.push(p.clone().addScaledVector(n, t));
      back.push(p.clone().addScaledVector(n, -t));
    }
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const push = (vec: THREE.Vector3) => {
    positions.push(vec.x, vec.y, vec.z);
    return positions.length / 3 - 1;
  };

  const row = uSeg + 1;
  const frontStart = 0;
  front.forEach(push);
  const backStart = positions.length / 3;
  back.forEach(push);

  for (let j = 0; j < vSeg; j += 1) {
    for (let i = 0; i < uSeg; i += 1) {
      const q0 = j * row + i;
      const q1 = q0 + 1;
      const q2 = q0 + row + 1;
      const q3 = q0 + row;
      indices.push(frontStart + q0, frontStart + q1, frontStart + q3, frontStart + q1, frontStart + q2, frontStart + q3);
      indices.push(backStart + q0, backStart + q3, backStart + q1, backStart + q1, backStart + q3, backStart + q2);
    }
  }

  // Cantos: cada borde de la grilla se cierra con una tira propia (vértices
  // duplicados para que las normales no se mezclen con las caras).
  const borders: number[][] = [];
  borders.push(Array.from({ length: row }, (_, i) => i));
  borders.push(Array.from({ length: row }, (_, i) => vSeg * row + i));
  if (!closedU) {
    borders.push(Array.from({ length: vSeg + 1 }, (_, j) => j * row));
    borders.push(Array.from({ length: vSeg + 1 }, (_, j) => j * row + uSeg));
  }
  for (const border of borders) {
    const start = positions.length / 3;
    for (const index of border) {
      push(front[index]);
      push(back[index]);
    }
    for (let k = 0; k < border.length - 1; k += 1) {
      const f0 = start + k * 2;
      const b0 = f0 + 1;
      const f1 = f0 + 2;
      const b1 = f0 + 3;
      indices.push(f0, b0, f1, f1, b0, b1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Cilindro cónico entre dos puntos, con la punta redondeada. */
function rod(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number) {
  const dir = new THREE.Vector3().subVectors(to, from);
  const length = dir.length();
  const geometry = new THREE.CylinderGeometry(r1, r0, length, 14, 1, false);
  geometry.translate(0, length / 2, 0);
  const tip = new THREE.SphereGeometry(r1, 14, 8);
  tip.translate(0, length, 0);

  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const matrix = new THREE.Matrix4().compose(from, quaternion, new THREE.Vector3(1, 1, 1));
  geometry.applyMatrix4(matrix);
  tip.applyMatrix4(matrix);
  return [geometry, tip];
}

/** Halo rosa detrás de la pieza, como el resplandor de la imagen de referencia. */
function glowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255, 90, 205, 0.55)");
    gradient.addColorStop(0.4, "rgba(220, 60, 180, 0.18)");
    gradient.addColorStop(1, "rgba(120, 40, 160, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildProceduralLarynx() {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, order: number) => {
    const mesh = new THREE.Mesh(track(geometry), material);
    mesh.renderOrder = order;
    group.add(mesh);
    return mesh;
  };

  const cartilage = track(xrayMaterial());
  const inner = track(xrayMaterial({ color: 0xf06ac4, rim: PINK.pearl, opacity: 0.9 }));
  const pearl = track(xrayMaterial({ color: PINK.pearl, deep: 0xe27ac8, rim: 0xffffff, opacity: 1 }));
  const membrane = track(xrayMaterial({ color: 0xc23a99, opacity: 0.35 }));
  const trachea = track(xrayMaterial({ fade: [-2.2, -1.25] }));
  const tracheaWall = track(xrayMaterial({ color: 0xc23a99, opacity: 0.32, fade: [-2.2, -1.25] }));

  // ── Halo ─────────────────────────────────────────────────────────────────
  const glow = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: track(glowTexture()),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ),
  );
  glow.scale.set(5.2, 5.2, 1);
  glow.position.set(0, -0.15, -0.6);
  glow.renderOrder = 0;
  group.add(glow);

  // ── Cricoides: anillo de sello, bajo adelante y alto atrás ────────────────
  const CRICOID_Z = -0.2;
  const cricoid: SurfaceFn = (u, v, target) => {
    const theta = u * Math.PI * 2; // 0 = frente
    const back = Math.pow((1 - Math.cos(theta)) / 2, 2.4);
    const yBottom = -1.0 + back * 0.04;
    const yTop = -0.8 + back * 0.46;
    const y = THREE.MathUtils.lerp(yBottom, yTop, v);
    return target.set(Math.sin(theta) * 0.5, y, CRICOID_Z + Math.cos(theta) * 0.47);
  };
  add(thickSurface(cricoid, 72, 10, 0.075, true), cartilage, 4);

  // Membrana cricotiroidea: une el cricoides con el borde inferior del tiroides.
  const cricothyroid: SurfaceFn = (u, v, target) => {
    const theta = (u - 0.5) * 1.5;
    const x = Math.sin(theta) * 0.5;
    const z = CRICOID_Z + Math.cos(theta) * 0.47 + v * 0.18;
    return target.set(x, THREE.MathUtils.lerp(-0.79, -0.56, v), z);
  };
  add(thickSurface(cricothyroid, 20, 4, 0.02), membrane, 3);

  // ── Tráquea: anillos en "C" abiertos atrás, que se apagan hacia abajo ──────
  for (let k = 0; k < 6; k += 1) {
    const top = -1.1 - k * 0.19;
    const ring: SurfaceFn = (u, v, target) => {
      const theta = (u - 0.5) * Math.PI * 1.62;
      return target.set(Math.sin(theta) * 0.47, top - v * 0.11, CRICOID_Z + Math.cos(theta) * 0.44);
    };
    add(thickSurface(ring, 48, 3, 0.06), trachea, 3);
  }
  const tracheaTube: SurfaceFn = (u, v, target) => {
    const theta = u * Math.PI * 2;
    // Atrás la pared es membranosa y algo aplanada.
    const flatten = Math.cos(theta) < 0 ? 1 - 0.18 * Math.pow(-Math.cos(theta), 2) : 1;
    return target.set(
      Math.sin(theta) * 0.45,
      THREE.MathUtils.lerp(-2.25, -1.0, v),
      CRICOID_Z + Math.cos(theta) * 0.42 * flatten,
    );
  };
  add(thickSurface(tracheaTube, 56, 12, 0.015, true), tracheaWall, 2);

  // ── Tiroides: dos láminas en V con la escotadura, la prominencia y los cuernos ──
  const HALF_ANGLE = 1.0;
  const WIDTH = 0.9;
  for (const side of [1, -1]) {
    const lamina: SurfaceFn = (u, v, target) => {
      const yBottom = -0.56 - 0.05 * (1 - u) + 0.07 * Math.sin(Math.PI * u) * smooth(0.2, 0.8, u);
      const notch = 0.34 * Math.exp(-Math.pow(u / 0.17, 2));
      const yTop = 0.5 + 0.14 * u - notch;
      const y = THREE.MathUtils.lerp(yBottom, yTop, v);

      const along = u * WIDTH;
      const bulge = 0.07 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      // La prominencia laríngea se adelanta arriba, junto a la escotadura.
      const zFront = 0.56 + 0.16 * smooth(0, 1, v);
      // Las láminas se abren hacia arriba, como un escudo.
      const flare = 0.1 * v * u;
      const x = side * (along * Math.sin(HALF_ANGLE) + bulge * Math.cos(HALF_ANGLE) + flare);
      const z = zFront - along * Math.cos(HALF_ANGLE) - 0.22 * u * u + bulge * Math.sin(HALF_ANGLE);
      return target.set(x, y, z);
    };
    add(thickSurface(lamina, 36, 24, (u) => 0.06 + 0.02 * (1 - u)), cartilage, 6);

    // Cuernos: el superior sube hacia el hioides; el inferior articula con el cricoides.
    const topBack = lamina(1, 1, new THREE.Vector3());
    const bottomBack = lamina(1, 0, new THREE.Vector3());
    for (const geometry of rod(topBack, topBack.clone().add(new THREE.Vector3(-side * 0.04, 0.4, -0.08)), 0.05, 0.032)) {
      add(geometry, cartilage, 6);
    }
    for (const geometry of rod(
      bottomBack,
      bottomBack.clone().add(new THREE.Vector3(-side * 0.13, -0.27, -0.03)),
      0.05,
      0.035,
    )) {
      add(geometry, cartilage, 6);
    }
  }

  // ── Hioides: herradura abierta hacia atrás, por encima del tiroides ───────
  const hyoidCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.7, 1.02, -0.42),
    new THREE.Vector3(-0.62, 0.98, 0.02),
    new THREE.Vector3(-0.38, 0.94, 0.42),
    new THREE.Vector3(0, 0.93, 0.6),
    new THREE.Vector3(0.38, 0.94, 0.42),
    new THREE.Vector3(0.62, 0.98, 0.02),
    new THREE.Vector3(0.7, 1.02, -0.42),
  ]);
  add(new THREE.TubeGeometry(hyoidCurve, 72, 0.06, 12, false), cartilage, 5);
  for (const end of [hyoidCurve.getPoint(0), hyoidCurve.getPoint(1)]) {
    add(new THREE.SphereGeometry(0.07, 14, 10).translate(end.x, end.y, end.z), cartilage, 5);
  }

  // Membrana tirohioidea: el velo que cuelga del hioides al borde del tiroides.
  const thyrohyoid: SurfaceFn = (u, v, target) => {
    const theta = (u - 0.5) * 2.1;
    const x = Math.sin(theta) * 0.62;
    const z = Math.cos(theta) * 0.62 - 0.08;
    return target.set(x, THREE.MathUtils.lerp(0.4, 0.92, v), z);
  };
  add(thickSurface(thyrohyoid, 28, 4, 0.015), membrane, 2);

  // ── Epiglotis: hoja que nace en el ángulo del tiroides y sube por detrás ──
  const epiglottis: SurfaceFn = (u, v, target) => {
    const across = u * 2 - 1;
    const halfWidth = 0.05 + 0.3 * smooth(0, 0.5, v) * (1 - 0.35 * smooth(0.75, 1, v));
    const x = across * halfWidth;
    const y = 0.05 + v * 1.12 - across * across * 0.14 * smooth(0.7, 1, v);
    const z = 0.42 - v * 0.55 + v * v * 0.12 + across * across * 0.1;
    return target.set(x, y, z);
  };
  add(thickSurface(epiglottis, 20, 24, 0.045), inner, 3);

  // ── Aritenoides, sobre la lámina posterior del cricoides ─────────────────
  for (const side of [1, -1]) {
    const geometry = new THREE.ConeGeometry(0.09, 0.24, 5, 1);
    geometry.rotateZ(side * 0.12);
    geometry.translate(side * 0.15, -0.24, -0.5);
    add(geometry, inner, 1);
  }

  // ── Pliegues vocales: dos cuñas nacaradas con la glotis abierta ──────────
  for (const side of [1, -1]) {
    const fold = new THREE.Shape();
    fold.moveTo(0.02, 0.5);
    fold.lineTo(0.08, 0.52);
    fold.lineTo(0.3, -0.36);
    fold.lineTo(0.15, -0.36);
    fold.lineTo(0.02, 0.5);
    const geometry = new THREE.ExtrudeGeometry(fold, {
      depth: 0.05,
      bevelEnabled: true,
      bevelSize: 0.015,
      bevelThickness: 0.015,
      bevelSegments: 2,
      curveSegments: 4,
    });
    geometry.rotateX(Math.PI / 2);
    geometry.scale(side, 1, 1);
    geometry.translate(0, -0.18, 0);
    add(geometry, pearl, 1);
  }

  return {
    group,
    dispose: () => {
      for (const item of disposables) item.dispose();
    },
  };
}

export const LARYNX_SCALE = 1.45;

/**
 * La laringe se dibuja después de la piel y sin prueba de profundidad: así el
 * rosa queda vivo por encima del velo azul, como en una imagen de rayos X,
 * en lugar de apagarse detrás del cuello. Sirve también para un .glb propio.
 */
export function showThroughSkin(root: THREE.Object3D) {
  root.traverse((child) => {
    const object = child as THREE.Mesh;
    if (!object.material) return;
    object.renderOrder += 20;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      material.depthTest = false;
      material.depthWrite = false;
      material.transparent = true;
    }
  });
}

export function buildLarynx(): Built {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // ── Cuerpo: cabeza, cuello y hombros en azul translúcido, como en rayos X.
  const skin = track(
    xrayMaterial({
      color: 0x3470d8,
      deep: 0x0d2260,
      rim: 0xa9d4ff,
      alpha: [0.2, 0.8, 2.6],
      fade: [-7.0, -3.6],
      specular: 0.55,
      side: THREE.FrontSide,
    }),
  );

  const depthOnly = track(
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, transparent: true, side: THREE.FrontSide }),
  );

  const bone = track(
    xrayMaterial({ color: 0x3a6fd0, deep: 0x10265e, rim: 0x8fc3ff, alpha: [0.02, 0.2, 2.0], fade: [-4.2, -2.4], specular: 0.2 }),
  );
  for (const geometry of buildSpineGeometries()) {
    const vertebra = new THREE.Mesh(track(geometry), bone);
    vertebra.renderOrder = 1;
    group.add(vertebra);
  }

  // ── Laringe, en su lugar dentro del cuello.
  const anchor = new THREE.Group();
  group.add(anchor);
  // Más grande que en la realidad, como en las láminas: es la protagonista.
  anchor.scale.setScalar(LARYNX_SCALE);
  anchor.position.y = 0.45;
  const larynx = buildProceduralLarynx();
  showThroughSkin(larynx.group);
  anchor.add(larynx.group);

  return {
    group,
    anchor,
    larynx: larynx.group,
    disposeLarynx: larynx.dispose,
    setBody: (geometry) => {
      track(geometry);
      // Primero sólo profundidad, después color: así se ve únicamente la capa
      // de piel más cercana (como en la referencia) y no los pliegues de atrás
      // cruzándose. Va después de la laringe, que queda visible bajo el velo.
      const depth = new THREE.Mesh(geometry, depthOnly);
      depth.renderOrder = 9;
      const body = new THREE.Mesh(geometry, skin);
      body.renderOrder = 10;
      group.add(depth, body);
    },
    // Sólo el cuerpo: la laringe se libera con `disposeLarynx` (puede haber sido reemplazada).
    dispose: () => {
      for (const item of disposables) item.dispose();
    },
  };
}
