<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import * as THREE from "three";
  import { Canvas } from "@threlte/core";
  import type { PipEngine } from "../pip-engine.svelte";
  import PipScene from "./PipScene.svelte";

  interface Props {
    pip: PipEngine;
  }

  let { pip }: Props = $props();

  let stageEl = $state<HTMLDivElement | null>(null);
  let webglAvailable = $state(true);
  let loaded = $state(false);
  let eyeL = $state<HTMLCanvasElement | null>(null);
  let eyeR = $state<HTMLCanvasElement | null>(null);
  let rafId = 0;

  onMount(() => {
    try {
      const test = document.createElement("canvas");
      const gl =
        test.getContext("webgl2", { antialias: true }) ||
        test.getContext("webgl", { antialias: true });
      webglAvailable = !!gl;
    } catch {
      webglAvailable = false;
    }

    if (!webglAvailable) {
      startFallbackLoop();
    }
  });

  function startFallbackLoop(): void {
    let last = performance.now();
    const loop = (now: number) => {
      pip.step((now - last) / 1000, now);
      last = now;
      if (eyeL) {
        const ctx = eyeL.getContext("2d");
        if (ctx) pip.drawEye(ctx, true, now);
      }
      if (eyeR) {
        const ctx = eyeR.getContext("2d");
        if (ctx) pip.drawEye(ctx, false, now);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }

  function handlePointerMove(e: PointerEvent): void {
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    pip.setPointerTarget(nx, ny);
  }

  function handlePointerLeave(): void {
    pip.setPointerTarget(null, null);
  }

  function handleDblClick(): void {
    pip.resetCamera();
  }

  function handleModelError(): void {
    webglAvailable = false;
    loaded = true;
    startFallbackLoop();
  }

  onDestroy(() => {
    if (rafId) cancelAnimationFrame(rafId);
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={stageEl}
  id="pip-stage"
  class="pip-stage"
  aria-label="Interactive 3D Virtual Pip"
  onpointermove={handlePointerMove}
  onpointerleave={handlePointerLeave}
  ondblclick={handleDblClick}
>
  {#if webglAvailable}
    <Canvas shadows toneMapping={THREE.ACESFilmicToneMapping}>
      <PipScene
        {pip}
        onLoaded={() => {
          loaded = true;
        }}
        onError={handleModelError}
      />
    </Canvas>
    {#if !loaded}
      <div id="pip-loading-badge" class="stage-loading">Loading 3D Pip…</div>
    {/if}
  {:else}
    <div class="pip-fallback-stage">
      <canvas bind:this={eyeL} width="240" height="240" class="pip-fallback-eye"></canvas>
      <canvas bind:this={eyeR} width="240" height="240" class="pip-fallback-eye"></canvas>
    </div>
  {/if}
</div>
