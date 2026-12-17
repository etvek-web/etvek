"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { BODY_MODEL_URL, bodyGeometryFromGltf } from "./build-body";
import { buildLarynx, PALETTE, showThroughSkin } from "./build-larynx";

/**
 * Visor 3D de la laringe.
 *
 * Decisiones de costo: se renderiza al devicePixelRatio real (capado en 2) para
 * verse nítido en pantallas Retina y 4K sin rasterizar de más; el bucle se detiene
 * cuando el canvas sale de pantalla o la pestaña pasa a segundo plano; y con
 * `prefers-reduced-motion` la pieza se muestra quieta en lugar de girar.
 */
export default function LarynxCanvas({ modelUrl }: { modelUrl?: string | null }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch {
      return; // Sin WebGL no mostramos nada: el hero funciona igual.
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0.1, 6.1);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearAlpha(0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    host.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";

    // Luz: un key azul clínico y un rim dorado, coherentes con la paleta.
    scene.add(new THREE.AmbientLight(PALETTE.paper, 0.35));

    const key = new THREE.DirectionalLight(PALETTE.clinicLight, 2.6);
    key.position.set(2.4, 2.8, 3.2);
    scene.add(key);

    const rim = new THREE.DirectionalLight(PALETTE.gold, 1.9);
    rim.position.set(-2.8, 0.6, -2.4);
    scene.add(rim);

    const fill = new THREE.PointLight(PALETTE.clinic, 9, 14);
    fill.position.set(-1.6, -1.4, 2.2);
    scene.add(fill);

    const pivot = new THREE.Group();
    scene.add(pivot);

    // Cabeza, cuello y hombros translúcidos con la laringe adentro. Se encuadra
    // del pecho (y ≈ -5) a la coronilla (y ≈ 11,6) en las ~3,7 unidades visibles.
    const built = buildLarynx();
    built.group.scale.setScalar(0.212);
    built.group.position.y = -0.62;
    pivot.add(built.group);
    let disposeModel = built.disposeLarynx;
    setReady(true);

    let cancelled = false;
    let draco: import("three/examples/jsm/loaders/DRACOLoader.js").DRACOLoader | null = null;

    // El cargador de glTF se trae una sola vez y se comparte entre el cuerpo y
    // el modelo propio. Los modelos optimizados llegan comprimidos con meshopt o
    // con Draco, según la herramienta: se soportan los dos. El decodificador de
    // Draco se sirve desde /draco, no desde un CDN, y sólo se baja si hace falta.
    let loaderPromise: Promise<import("three/examples/jsm/loaders/GLTFLoader.js").GLTFLoader> | null = null;
    const getLoader = () => {
      loaderPromise ??= Promise.all([
        import("three/examples/jsm/loaders/GLTFLoader.js"),
        import("three/examples/jsm/loaders/DRACOLoader.js"),
        import("three/examples/jsm/libs/meshopt_decoder.module.js"),
      ]).then(([{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }]) => {
        draco = new DRACOLoader().setDecoderPath("/draco/");
        return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setDRACOLoader(draco);
      });
      return loaderPromise;
    };

    // Cabeza, cuello y hombros: un modelo liviano (~400 KB) que llega aparte.
    // Mientras tanto la laringe ya se ve sola.
    void (async () => {
      try {
        const gltf = await (await getLoader()).loadAsync(BODY_MODEL_URL);
        if (cancelled) return;
        built.setBody(bodyGeometryFromGltf(gltf.scene));
        gltf.scene.traverse((child) => (child as THREE.Mesh).geometry?.dispose());
      } catch (error) {
        console.error("[ETVEK] No se pudo cargar la silueta del cuerpo; se muestra sólo la laringe.", error);
      }
    })();

    // Si hay un modelo propio cargado desde /admin, reemplaza a la laringe procedimental.
    if (modelUrl) {
      void (async () => {
        try {
          const gltf = await (await getLoader()).loadAsync(modelUrl);
          if (cancelled) return;

          // Escala el modelo al tamaño de la laringe propia (del hioides al
          // cricoides, ~2,2 unidades) y lo centra a la altura del tiroides.
          const box = new THREE.Box3().setFromObject(gltf.scene);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);
          const scale = 2.2 / Math.max(size.x, size.y, size.z || 1);
          gltf.scene.scale.setScalar(scale);
          gltf.scene.position.sub(center.multiplyScalar(scale));

          built.anchor.remove(built.larynx);
          disposeModel();
          disposeModel = () => {
            gltf.scene.traverse((child) => {
              const mesh = child as THREE.Mesh;
              if (mesh.geometry) mesh.geometry.dispose();
              const material = mesh.material;
              if (Array.isArray(material)) material.forEach((m) => m.dispose());
              else if (material) (material as THREE.Material).dispose();
            });
          };
          showThroughSkin(gltf.scene);
          built.anchor.add(gltf.scene);
        } catch (error) {
          // El modelo propio falló: se queda la pieza procedimental, pero el motivo
          // tiene que quedar visible o el problema parece "no pasa nada".
          console.error(
            "[ETVEK] No se pudo cargar el modelo 3D del hero; se usa la pieza por defecto.",
            error,
          );
        }
      })();
    }

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    // Interacción: arrastrar para girar, sin secuestrar el scroll.
    let dragging = false;
    let lastX = 0;
    let velocity = 0;
    let manualY = 0;
    let swayY = 0;
    // Vista de tres cuartos desde abajo, como en una lámina de anatomía del cuello.
    const VIEW_ANGLE = -0.45;
    const VIEW_TILT = -0.14;
    pivot.rotation.set(VIEW_TILT, VIEW_ANGLE, 0);

    const onPointerDown = (event: PointerEvent) => {
      dragging = true;
      lastX = event.clientX;
      renderer.domElement.setPointerCapture(event.pointerId);
      renderer.domElement.style.cursor = "grabbing";
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      const delta = (event.clientX - lastX) / 180;
      lastX = event.clientX;
      manualY += delta;
      velocity = delta;
    };
    const onPointerUp = (event: PointerEvent) => {
      dragging = false;
      if (renderer.domElement.hasPointerCapture(event.pointerId)) {
        renderer.domElement.releasePointerCapture(event.pointerId);
      }
      renderer.domElement.style.cursor = "grab";
    };

    renderer.domElement.style.cursor = "grab";
    renderer.domElement.style.touchAction = "pan-y";
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointercancel", onPointerUp);

    const resize = () => {
      const { clientWidth, clientHeight } = host;
      if (!clientWidth || !clientHeight) return;
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight, false);
    };
    resize();

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host);

    // El bucle sólo corre si el canvas está a la vista y la pestaña está activa.
    let visible = true;
    let onScreen = true;
    let frame = 0;
    let elapsed = 0;
    const clock = new THREE.Clock();

    const renderFrame = () => {
      const delta = Math.min(clock.getDelta(), 0.05);
      elapsed += delta;

      if (!reduceMotion.matches) {
        if (!dragging) {
          manualY += velocity;
          velocity *= 0.94;
          manualY *= 0.995; // vuelve despacio a la vista de tres cuartos
        }
        // Vaivén entre tres cuartos y perfil: la cabeza nunca queda de espaldas.
        swayY = Math.sin(elapsed * 0.32) * 0.42;
        pivot.rotation.x = VIEW_TILT + Math.sin(elapsed * 0.35) * 0.03;
      }

      pivot.rotation.y = VIEW_ANGLE + swayY + manualY;
      renderer.render(scene, camera);
      frame = requestAnimationFrame(renderFrame);
    };

    const start = () => {
      if (frame) return;
      clock.getDelta();
      frame = requestAnimationFrame(renderFrame);
    };
    const stop = () => {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const sync = () => (visible && onScreen ? start() : stop());

    const intersectionObserver = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry.isIntersecting;
        sync();
      },
      { rootMargin: "120px" },
    );
    intersectionObserver.observe(host);

    const onVisibility = () => {
      visible = document.visibilityState === "visible";
      sync();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onMotionChange = () => renderer.render(scene, camera);
    reduceMotion.addEventListener("change", onMotionChange);

    sync();
    renderer.render(scene, camera);

    return () => {
      cancelled = true;
      stop();
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      reduceMotion.removeEventListener("change", onMotionChange);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerUp);
      disposeModel();
      built.dispose();
      draco?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [modelUrl]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className={`size-full transition-opacity duration-1000 ${ready ? "opacity-100" : "opacity-0"}`}
    />
  );
}
