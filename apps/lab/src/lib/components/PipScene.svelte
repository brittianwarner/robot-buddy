<script lang="ts">
  import { onDestroy } from "svelte";
  import * as THREE from "three";
  import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
  import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
  import { T, useTask, useThrelte } from "@threlte/core";
  import type { PipEngine } from "../pip-engine.svelte";
  import PipModel from "./PipModel.svelte";

  interface Props {
    pip: PipEngine;
    landing?: boolean;
    onLoaded?: () => void;
    onError?: () => void;
  }

  let { pip, landing = false, onLoaded, onError }: Props = $props();

  const { renderer, scene } = useThrelte();

  // Studio RoomEnvironment PMREM for lifelike glass cabochon domes & brushed metal servo horns
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.65;
  pmrem.dispose();

  let cameraRef = $state.raw<THREE.PerspectiveCamera | undefined>(undefined);
  let controls: OrbitControls | null = null;

  $effect(() => {
    const cam = cameraRef;
    if (!cam) return;
    const ctrl = new OrbitControls(cam, renderer.domElement);
    if (landing) {
      cam.position.set(0, 0.19, 0.45);
      ctrl.target.set(0, 0.145, 0);
      ctrl.enableRotate = false;
      ctrl.enableZoom = false;
    } else {
      cam.position.set(-0.14, 0.195, 0.46);
      ctrl.target.set(0, 0.155, 0);
      ctrl.enableRotate = true;
      ctrl.enableZoom = true;
    }
    ctrl.enableDamping = true;
    ctrl.dampingFactor = 0.08;
    ctrl.enablePan = false;
    ctrl.minDistance = 0.30;
    ctrl.maxDistance = 1.15;
    ctrl.minPolarAngle = 0.35;
    ctrl.maxPolarAngle = Math.PI * 0.52;
    ctrl.update();
    controls = ctrl;
    return () => {
      ctrl.dispose();
      if (controls === ctrl) controls = null;
    };
  });

  useTask(() => {
    controls?.update();
  });

  $effect(() => {
    const nonce = pip.cameraResetNonce;
    if (nonce > 0 && cameraRef && controls) {
      if (landing) {
        cameraRef.position.set(0, 0.19, 0.45);
        controls.target.set(0, 0.145, 0);
      } else {
        cameraRef.position.set(-0.14, 0.195, 0.46);
        controls.target.set(0, 0.155, 0);
      }
      controls.update();
    }
  });

  onDestroy(() => {
    if (scene.environment === envTarget.texture) {
      scene.environment = null;
    }
    envTarget.dispose();
  });
</script>

<T.PerspectiveCamera
  bind:ref={cameraRef}
  makeDefault
  position={landing ? [0, 0.19, 0.45] : [-0.14, 0.195, 0.46]}
  fov={30}
  near={0.05}
  far={10}
/>

<!-- Studio 3-point lighting tailored for matte black PLA + bright orange ears + glowing eyes -->
<T.DirectionalLight
  color={0xfff6ea}
  intensity={2.05}
  position={[-0.65, 1.1, 0.9]}
  castShadow
  shadow.mapSize={[1024, 1024]}
  shadow.bias={-0.0005}
  shadow.camera.near={0.2}
  shadow.camera.far={3.0}
  shadow.camera.left={-0.35}
  shadow.camera.right={0.35}
  shadow.camera.top={0.35}
  shadow.camera.bottom={-0.35}
/>
<T.DirectionalLight color={0xcbe2ff} intensity={0.85} position={[0.75, 0.55, 0.6]} />
<T.DirectionalLight color={0x88cfff} intensity={1.25} position={[0.15, 0.75, -0.85]} />
<T.HemisphereLight args={[0xdbe8f5, 0x20252e, 0.55]} />

<!-- Matte shadow-catching desk surface -->
<T.Mesh rotation.x={-Math.PI / 2} position.y={0.0005} receiveShadow>
  <T.CircleGeometry args={[0.45, 64]} />
  <T.ShadowMaterial opacity={0.34} />
</T.Mesh>

<!-- Subtle glowing cyan desk perimeter accent ring -->
<T.Mesh rotation.x={-Math.PI / 2} position.y={0.001}>
  <T.RingGeometry args={[0.105, 0.108, 64]} />
  <T.MeshBasicMaterial color={0x5fd4ff} transparent opacity={0.18} />
</T.Mesh>

<PipModel {pip} {onLoaded} {onError} />
