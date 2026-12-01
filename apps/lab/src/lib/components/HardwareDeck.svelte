<script lang="ts">
  import type {
    EmotionName,
    GestureName,
    PipEngine,
  } from "../pip-engine.svelte";

  export type DeckTab = "face" | "neck" | "voice-in" | "vision" | "setup";

  interface Props {
    pip: PipEngine;
    botId: string | null;
    ownerLabel: string;
    identityStatus: string;
    identityReady: boolean;
    enrollLabel: string;
    claimUrl: string;
    claimQrSrc: string;
    claimCode: string;
    owned: boolean;
    demoMode?: boolean;
    activeTab?: DeckTab;
    onIdentityFile: (e: Event) => void;
    onEnroll: () => void;
    onClaim: () => void;
    onConfirm: () => void;
    onRequireConnect?: () => void;
    onVoiceGesture?: () => void;
  }

  let {
    pip,
    botId,
    ownerLabel,
    identityStatus,
    identityReady,
    enrollLabel,
    claimUrl,
    claimQrSrc,
    claimCode,
    owned,
    demoMode = false,
    activeTab = $bindable<DeckTab>("setup"),
    onIdentityFile,
    onEnroll,
    onClaim,
    onConfirm,
    onRequireConnect,
    onVoiceGesture,
  }: Props = $props();

  let prevConnected = false;
  $effect(() => {
    const isConnected = Boolean(botId);
    if (demoMode) {
      if (activeTab === "setup" && !isConnected) activeTab = "face";
    } else if (!isConnected && !prevConnected) {
      activeTab = "setup";
    } else if (isConnected && !prevConnected && activeTab === "setup") {
      activeTab = "face";
    }
    prevConnected = isConnected;
  });
  let enrollName = $state("");
  let videoEl = $state<HTMLVideoElement | null>(null);
  let overlayEl = $state<HTMLCanvasElement | null>(null);

  const EMOTIONS: { id: EmotionName; label: string }[] = [
    { id: "neutral", label: "Neutral" },
    { id: "happy", label: "Happy" },
    { id: "curious", label: "Curious" },
    { id: "thinking", label: "Thinking" },
    { id: "surprised", label: "Surprised" },
    { id: "sad", label: "Sad" },
    { id: "angry", label: "Angry" },
    { id: "sleepy", label: "Sleepy" },
    { id: "love", label: "Love ♥" },
    { id: "asleep", label: "Asleep" },
  ];

  const GESTURES: { id: GestureName; label: string }[] = [
    { id: "blink", label: "Blink" },
    { id: "ear_wiggle", label: "Ear Wiggle" },
    { id: "nod", label: "Nod" },
    { id: "shake", label: "Shake" },
    { id: "tilt", label: "Tilt" },
    { id: "look_around", label: "Look Around" },
    { id: "dance", label: "14s Dance" },
  ];

  function handleEnrollPerson(e: SubmitEvent): void {
    e.preventDefault();
    if (pip.enrollPerson(enrollName)) {
      enrollName = "";
    }
  }
</script>

<!-- Quick Hardware Action Strip -->
<div class="quick-bar">
  <button
    id="pip-ptt-btn"
    type="button"
    class="ptt-btn"
    disabled={pip.transcribing}
    onclick={() => {
      if (!botId) {
        activeTab = "setup";
        onRequireConnect?.();
        return;
      }
      if (pip.listening) {
        pip.stopMicListening(true);
      } else {
        onVoiceGesture?.();
        pip.startVoiceCapture("ptt");
      }
    }}
  >
    {pip.transcribing ? "⏳ Transcribing…" : pip.listening ? "⏹ Stop & send" : "🎙 Hey Pip / Talk"}
  </button>
  <button
    id="pip-mute-btn"
    type="button"
    class="secondary"
    class:active-danger={pip.muted}
    onclick={() => pip.toggleMute()}
  >
    {pip.muted ? "🔇 Unmute mic" : "🔇 Mute"}
  </button>
  <button
    id="pip-sleep-btn"
    type="button"
    class="secondary"
    class:active-state={pip.asleep}
    onclick={() => pip.setAsleep(!pip.asleep)}
  >
    {pip.asleep ? "☀️ Wake Pip" : "🌙 Sleep"}
  </button>
  <button
    type="button"
    class="secondary"
    onclick={() => pip.triggerGesture("dance", 1)}
  >
    🕺 Dance
  </button>
  <button
    type="button"
    class="secondary"
    onclick={() => pip.triggerGesture("ear_wiggle", 1)}
  >
    👂 Wiggle
  </button>
</div>

<div class="mic-bar-row">
  <span id="pip-mic-status" class="hint">{pip.micStatus}</span>
  <div class="mic-meter-track">
    <div
      id="pip-mic-meter"
      class="mic-meter-fill"
      style:width="{Math.round(pip.micLevel * 100)}%"
    ></div>
  </div>
</div>

<!-- Tabbed Full Real-Life Hardware Deck -->
<div class="deck-tabs" role="tablist">
  <button
    type="button"
    class="deck-tab"
    class:active={activeTab === "face"}
    onclick={() => (activeTab = "face")}
  >
    Face &amp; Gestures
  </button>
  <button
    type="button"
    class="deck-tab"
    class:active={activeTab === "neck"}
    onclick={() => (activeTab = "neck")}
  >
    3-Axis Neck
  </button>
  <button
    type="button"
    class="deck-tab"
    class:active={activeTab === "voice-in"}
    onclick={() => (activeTab = "voice-in")}
  >
    Mic &amp; Wake
  </button>
  <button
    type="button"
    class="deck-tab"
    class:active={activeTab === "vision"}
    onclick={() => (activeTab = "vision")}
  >
    Camera &amp; Vision
  </button>
  <button
    type="button"
    class="deck-tab"
    class:active={activeTab === "setup"}
    class:needs-setup={!botId && !demoMode}
    onclick={() => (activeTab = "setup")}
  >
    {demoMode ? "Wi-Fi & Bus" : botId ? "Setup & Bus" : "● Connect Robot"}
  </button>
</div>

<div class="deck-body">
  <!-- Pane 1: Face Expressions & Gestures -->
  <div class="deck-pane" hidden={activeTab !== "face"}>
    <div class="slider-row">
      <label for="pip-intensity">Expression intensity ({pip.intensity.toFixed(2)})</label>
      <input
        id="pip-intensity"
        type="range"
        min="0.2"
        max="1"
        step="0.05"
        bind:value={pip.intensity}
      />
    </div>
    <p class="deck-label">10 ESP32-S3 LCD Emotions</p>
    <div class="chip-grid">
      {#each EMOTIONS as emo (emo.id)}
        <button
          type="button"
          class="chip"
          class:chip-active={pip.activeEmotion === emo.id}
          onclick={() => pip.setEmotion(emo.id, pip.intensity, 8000)}
        >
          {emo.label}
        </button>
      {/each}
    </div>
    <p class="deck-label">7 Hardware Gestures</p>
    <div class="chip-grid">
      {#each GESTURES as g (g.id)}
        <button
          type="button"
          class="chip"
          onclick={() => pip.triggerGesture(g.id, pip.intensity)}
        >
          {g.label}
        </button>
      {/each}
    </div>
  </div>

  <!-- Pane 2: 3-Joint STS3215 Neck Servos -->
  <div class="deck-pane" hidden={activeTab !== "neck"}>
    <div class="slider-row">
      <label for="neck-yaw">Yaw (Lazy-Susan ±60°)</label>
      <input
        id="neck-yaw"
        type="range"
        min="-60"
        max="60"
        step="1"
        value={pip.manualYaw}
        oninput={(e) =>
          pip.setManualPose(
            Number((e.currentTarget as HTMLInputElement).value),
            pip.manualPitch,
            pip.manualRoll,
          )}
      />
    </div>
    <div class="slider-row">
      <label for="neck-pitch">Pitch (Head Up/Down ±20°)</label>
      <input
        id="neck-pitch"
        type="range"
        min="-20"
        max="20"
        step="1"
        value={pip.manualPitch}
        oninput={(e) =>
          pip.setManualPose(
            pip.manualYaw,
            Number((e.currentTarget as HTMLInputElement).value),
            pip.manualRoll,
          )}
      />
    </div>
    <div class="slider-row">
      <label for="neck-roll">Roll (Head Tilt ±20°)</label>
      <input
        id="neck-roll"
        type="range"
        min="-20"
        max="20"
        step="1"
        value={pip.manualRoll}
        oninput={(e) =>
          pip.setManualPose(
            pip.manualYaw,
            pip.manualPitch,
            Number((e.currentTarget as HTMLInputElement).value),
          )}
      />
    </div>
    <div class="inline-actions">
      <button id="neck-center" type="button" class="secondary" onclick={() => pip.centerNeck()}>
        Center neck
      </button>
      <button
        id="neck-torque"
        type="button"
        class="secondary"
        onclick={() => pip.toggleNeckTorque()}
      >
        {pip.neckArmed ? "Release torque" : "Arm servos"}
      </button>
    </div>
    <p class="hint">
      Commands the 3 virtual Feetech STS3215 serial bus servos with critically-damped
      smoothing. Release torque to see Pip sag gently like unpowered hardware.
    </p>
  </div>

  <!-- Pane 3: reSpeaker Mic, Wake Word & Barge-In -->
  <div class="deck-pane" hidden={activeTab !== "voice-in"}>
    <label class="toggle-line">
      <input
        id="pip-wake-toggle"
        type="checkbox"
        checked={pip.wakeWordEnabled}
        onchange={(e) =>
          pip.setWakeWordEnabled((e.currentTarget as HTMLInputElement).checked)}
      />
      Always-on “Hey Pip” wake word (browser mic)
    </label>
    <label class="toggle-line">
      <input
        id="pip-barge-toggle"
        type="checkbox"
        bind:checked={pip.bargeInEnabled}
      />
      Barge-in (interrupt speech when you wake Pip)
    </label>
    <p class="hint">
      Simulates Pip’s Seeed reSpeaker XVF3800 ring mic, openWakeWord “Hey Pip”
      trigger, bright orange listening chest ring, and barge-in cancellation.
    </p>
  </div>

  <!-- Pane 4: OV5647 Camera Vision & Local Face Gallery -->
  <div class="deck-pane" hidden={activeTab !== "vision"}>
    <div class="inline-actions">
      <label class="toggle-line">
        <input
          id="vision-pointer-toggle"
          type="checkbox"
          bind:checked={pip.pointerTracking}
        />
        Track pointer on 3D stage
      </label>
      <button
        id="vision-webcam-btn"
        type="button"
        class="secondary"
        onclick={() => pip.toggleWebcam(videoEl, overlayEl)}
      >
        {pip.webcamActive ? "Stop webcam" : "Start webcam"}
      </button>
    </div>
    <div id="vision-preview-wrap" class="vision-preview" hidden={!pip.webcamActive}>
      <video bind:this={videoEl} id="vision-video" playsinline muted></video>
      <canvas bind:this={overlayEl} id="vision-overlay" width="320" height="240"></canvas>
    </div>
    <form id="vision-enroll-form" class="inline enroll-row" onsubmit={handleEnrollPerson}>
      <input
        id="vision-enroll-name"
        type="text"
        maxlength="32"
        bind:value={enrollName}
        placeholder="Enroll person name (e.g. Brittian)"
      />
      <button type="submit" class="secondary">Enroll face</button>
    </form>
    <div id="vision-gallery" class="gallery-list">
      {#if pip.gallery.length === 0}
        <p class="hint">No faces enrolled yet. Local-only browser gallery (max 64 people).</p>
      {:else}
        {#each pip.gallery as person (person.name)}
          <div class="gallery-item">
            <button
              type="button"
              class="gallery-name"
              class:active={pip.recognizedPerson === person.name}
              title="Simulate Pip recognizing this person"
              onclick={() => pip.toggleRecognized(person.name)}
            >
              {pip.recognizedPerson === person.name ? "● " : ""}{person.name} ({person.samples})
            </button>
            <button
              type="button"
              class="quiet"
              onclick={() => pip.forgetPerson(person.name)}
            >
              Forget
            </button>
          </div>
        {/each}
      {/if}
    </div>
  </div>

  <!-- Pane 5: Setup, Identity, Claim QR, SoftAP Wi-Fi & Hardware Bus -->
  <!-- Keep Setup controls mounted in DOM (hidden via CSS when inactive) so Playwright tests can always access #identity-file, #enroll, #claim, #confirm, #bot-id, #owner -->
  <div class="deck-pane" hidden={activeTab !== "setup"}>
    <div class="setup-controls">
      <div hidden={demoMode}>
      <div id="claim-qr" class="claim-qr-box" hidden={!claimQrSrc || owned}>
        <img id="qr" src={claimQrSrc} alt="Owner registration QR code" />
        <a id="claim-link" href={claimUrl} target="_blank" rel="noopener noreferrer">
          Open registration ↗
        </a>
      </div>
      <label class="file-label">
        Load provisioned identity
        <input
          id="identity-file"
          type="file"
          accept=".json,application/json"
          onchange={onIdentityFile}
        />
      </label>
      <p id="identity-status" class="hint">{identityStatus}</p>
      <div class="setup-btn-grid">
        <button id="enroll" disabled={!identityReady} onclick={onEnroll}>
          {enrollLabel}
        </button>
        <button
          id="claim"
          class="secondary"
          disabled={!botId}
          hidden={owned}
          onclick={onClaim}
        >
          Create registration QR
        </button>
        <button
          id="confirm"
          class="secondary"
          hidden={!claimCode}
          onclick={onConfirm}
        >
          Confirm matching code on robot
        </button>
      </div>
      </div>
      <div class="setup-btn-grid">
        <button
          id="wifi-sim-btn"
          type="button"
          class="secondary"
          class:active-state={pip.wifiSetup}
          onclick={() => pip.toggleWifiSetup()}
        >
          {pip.wifiSetup ? "Exit SoftAP Wi-Fi" : "Simulate Wi-Fi SoftAP"}
        </button>
      </div>
      {#if pip.wifiSetup && pip.wifiInfo}
        <div id="wifi-sim-panel" class="wifi-sim-box">
          <p id="wifi-sim-info" class="hint">{pip.wifiInfo}</p>
        </div>
      {/if}
      <dl class="setup-meta" hidden={demoMode}>
        <dt>Bot ID</dt>
        <dd id="bot-id">{botId || "—"}</dd>
        <dt>Ownership</dt>
        <dd id="owner">{ownerLabel}</dd>
      </dl>
    </div>
    <details open>
      <summary>ESP32-S3 / STS3215 Live Hardware Bus</summary>
      <pre id="hw-bus-log" class="bus-log">{pip.busLog.length ? pip.busLog.join("\n") : "Waiting for hardware events…"}</pre>
    </details>
  </div>
</div>
