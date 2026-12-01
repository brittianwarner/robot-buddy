<script lang="ts">
  import { onDestroy } from "svelte";
  import * as THREE from "three";
  import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
  import { T, useTask } from "@threlte/core";
  import { COLORWAYS, type PipEngine } from "../pip-engine.svelte";

  interface Props {
    pip: PipEngine;
    onLoaded?: () => void;
    onError?: () => void;
  }

  let { pip, onLoaded, onError }: Props = $props();

  const DEG = Math.PI / 180;

  let root = $state.raw<THREE.Group | null>(null);

  let yawPivot: THREE.Object3D | null = null;
  let rollPivot: THREE.Object3D | null = null;
  let pitchPivot: THREE.Object3D | null = null;
  let earPivotL: THREE.Object3D | null = null;
  let earPivotR: THREE.Object3D | null = null;
  let antennaNode: THREE.Object3D | null = null;

  const namedMaterials: Record<string, THREE.MeshStandardMaterial> = {};
  let chestLedMats: THREE.MeshStandardMaterial[] = [];
  let cameraLedMat: THREE.MeshStandardMaterial | null = null;

  // svelte-ignore state_referenced_locally
  const eyeTexL = new THREE.CanvasTexture(pip.eyeCanvases[0]);
  // svelte-ignore state_referenced_locally
  const eyeTexR = new THREE.CanvasTexture(pip.eyeCanvases[1]);
  for (const tex of [eyeTexL, eyeTexR]) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
  }

  const loader = new GLTFLoader();
  let disposed = false;

  loader.load(
    "/lab/pip.glb",
    (gltf) => {
      if (disposed) return;
      const sceneRoot = gltf.scene;
      const ledMap = new Map<number, THREE.MeshStandardMaterial>();

      sceneRoot.traverse((obj) => {
        if (obj.name === "YawPivot") yawPivot = obj;
        else if (obj.name === "RollPivot") rollPivot = obj;
        else if (obj.name === "PitchPivot") pitchPivot = obj;
        else if (obj.name === "EarPivot_L") earPivotL = obj;
        else if (obj.name === "EarPivot_R") earPivotR = obj;
        else if (obj.name === "Antenna") antennaNode = obj;

        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const mats = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
          for (const m of mats) {
            if (m && m.name) {
              namedMaterials[m.name] = m as THREE.MeshStandardMaterial;
            }
          }

          if (mesh.name === "EyeScreen_L" || mesh.name === "EyeScreen_R") {
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            mesh.material = new THREE.MeshBasicMaterial({
              map: mesh.name === "EyeScreen_L" ? eyeTexL : eyeTexR,
              toneMapped: false,
            });
          } else if (mesh.name === "EyeDome_L" || mesh.name === "EyeDome_R") {
            mesh.castShadow = false;
            mesh.renderOrder = 2;
            mesh.material = new THREE.MeshPhysicalMaterial({
              color: 0xeaf6ff,
              roughness: 0.04,
              metalness: 0.0,
              transparent: true,
              opacity: 0.14,
              clearcoat: 1.0,
              clearcoatRoughness: 0.03,
              ior: 1.5,
              depthWrite: false,
            });
          } else if (mesh.name.startsWith("ChestLed_")) {
            const idx = Number(mesh.name.slice("ChestLed_".length));
            mesh.castShadow = false;
            const mat = new THREE.MeshStandardMaterial({
              color: 0x5fd4ff,
              emissive: 0x5fd4ff,
              emissiveIntensity: 1.2,
              roughness: 0.2,
              metalness: 0.0,
            });
            mesh.material = mat;
            ledMap.set(idx, mat);
          } else if (mesh.name === "CameraLed") {
            mesh.castShadow = false;
            cameraLedMat = new THREE.MeshStandardMaterial({
              color: 0x104030,
              emissive: 0x18e080,
              emissiveIntensity: 0.4,
              roughness: 0.2,
            });
            mesh.material = cameraLedMat;
          }
        }
      });

      chestLedMats = [];
      for (let i = 0; i < 12; i++) {
        const m = ledMap.get(i);
        if (m) chestLedMats.push(m);
      }

      root = sceneRoot;
      applyColorwayNow();
      applyAntennaNow();
      onLoaded?.();
    },
    undefined,
    () => {
      if (!disposed) onError?.();
    },
  );

  function applyColorwayNow(): void {
    const scheme = COLORWAYS[pip.colorway] ?? COLORWAYS.real;
    const setHex = (name: string, hex: number, rough: number) => {
      const m = namedMaterials[name];
      if (!m || !m.color) return;
      m.color.setHex(hex);
      m.roughness = rough;
    };
    setHex("Mat_HeadShell", scheme.head, 0.62);
    setHex("Mat_BodyShell", scheme.body, 0.58);
    setHex("Mat_Base", scheme.base, 0.6);
    setHex("Mat_Visor", scheme.visor, 0.5);
    setHex("Mat_Neck", scheme.neck, 0.55);
    setHex("Mat_Accent", scheme.accent, 0.48);
  }

  function applyAntennaNow(): void {
    if (antennaNode) antennaNode.visible = pip.showAntenna;
  }

  $effect(() => {
    void pip.colorway;
    void root;
    applyColorwayNow();
  });

  $effect(() => {
    void pip.showAntenna;
    void root;
    applyAntennaNow();
  });

  // Threlte 60 fps robotics loop: drives neck joints, ears, 240x240 LCD eyes & 12 chest LEDs
  useTask((delta) => {
    pip.step(delta, performance.now());

    if (yawPivot) yawPivot.rotation.y = pip.pose[0] * DEG;
    if (rollPivot) rollPivot.rotation.z = -pip.pose[2] * DEG;
    if (pitchPivot) pitchPivot.rotation.x = -pip.pose[1] * DEG;
    if (earPivotL) earPivotL.rotation.x = pip.earDeg * DEG;
    if (earPivotR) earPivotR.rotation.x = pip.earDeg * DEG;

    eyeTexL.needsUpdate = true;
    eyeTexR.needsUpdate = true;

    for (let i = 0; i < chestLedMats.length; i++) {
      const frame = pip.ledFrame[i];
      const mat = chestLedMats[i];
      if (!frame || !mat) continue;
      mat.emissive.setRGB(frame.r, frame.g, frame.b);
      mat.emissiveIntensity = frame.intensity;
      const k = frame.intensity / 2.2;
      mat.color.setRGB(
        Math.min(1, 0.14 + frame.r * k * 0.86),
        Math.min(1, 0.14 + frame.g * k * 0.86),
        Math.min(1, 0.14 + frame.b * k * 0.86),
      );
    }

    if (cameraLedMat) {
      const active = pip.cameraTrackingActive;
      cameraLedMat.emissive.setRGB(
        active ? 0.1 : 0.05,
        active ? 0.95 : 0.3,
        active ? 0.55 : 0.2,
      );
      cameraLedMat.emissiveIntensity = active ? 2.4 : 0.25;
    }
  });

  onDestroy(() => {
    disposed = true;
    eyeTexL.dispose();
    eyeTexR.dispose();
  });
</script>

{#if root}
  <T is={root} />
{/if}
