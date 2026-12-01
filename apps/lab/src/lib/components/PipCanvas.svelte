<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import * as THREE from "three";
  import { Canvas } from "@threlte/core";
  import type { PipEngine } from "../pip-engine.svelte";
  import PipScene from "./PipScene.svelte";

  interface Props {
    pip: PipEngine;
    landing?: boolean;
  }

  let { pip, landing = false }: Props = $props();

  let stageEl = $state<HTMLDivElement | null>(null);
  let webglAvailable = $state(true);
  let loaded = $state(false);
  let eyeL = $state<HTMLCanvasElement | null>(null);
  let eyeR = $state<HTMLCanvasElement | null>(null);
  let rafId = 0;

  function updateFromViewport(clientX: number, clientY: number): void {
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    const nx = (clientX / w) * 2 - 1;
    const ny = (clientY / h) * 2 - 1;
    pip.setPointerTarget(nx, ny);
  }

  function updateFromStage(clientX: number, clientY: number): void {
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
    pip.setPointerTarget(nx, ny);
  }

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

  $effect(() => {
    if (!landing) return;
    const onPointer = (e: PointerEvent) => {
      updateFromViewport(e.clientX, e.clientY);
    };
    const onTouch = (e: TouchEvent) => {
      const t = e.touches[0];
      if (t) updateFromViewport(t.clientX, t.clientY);
    };
    const onLeave = () => {
      pip.setPointerTarget(null, null);
    };
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("pointerdown", onPointer, { passive: true });
    window.addEventListener("touchstart", onTouch, { passive: true });
    window.addEventListener("touchmove", onTouch, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("touchstart", onTouch);
      window.removeEventListener("touchmove", onTouch);
      document.removeEventListener("pointerleave", onLeave);
    };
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
    if (landing) return;
    updateFromStage(e.clientX, e.clientY);
  }

  function handleTouchMove(e: TouchEvent): void {
    if (landing) return;
    const t = e.touches[0];
    if (t) updateFromStage(t.clientX, t.clientY);
  }

  function handlePointerLeave(): void {
    if (landing) return;
    pip.setPointerTarget(null, null);
  }

  function handleDblClick(): void {
    if (landing) return;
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
  class:landing-canvas={landing}
  aria-label="Interactive 3D Virtual Pip"
  onpointermove={handlePointerMove}
  onpointerdown={handlePointerMove}
  ontouchstart={handleTouchMove}
  ontouchmove={handleTouchMove}
  onpointerleave={handlePointerLeave}
  ondblclick={handleDblClick}
>
  {#if webglAvailable}
    <Canvas shadows toneMapping={THREE.ACESFilmicToneMapping}>
      <PipScene
        {pip}
        {landing}
        onLoaded={() => {
          loaded = true;
        }}
        onError={handleModelError}
      />
    </Canvas>
    {#if !loaded}
      <div id="pip-loading-badge" class="stage-loading">Loading Pip…</div>
    {/if}
  {:else}
    <div class="pip-fallback-stage">
      <canvas bind:this={eyeL} width="240" height="240" class="pip-fallback-eye"></canvas>
      <canvas bind:this={eyeR} width="240" height="240" class="pip-fallback-eye"></canvas>
    </div>
  {/if}
</div>
