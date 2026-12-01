// Virtual Pip Hardware Simulator Engine (Svelte 5 runes ViewModel)
// Mirrors every subsystem of physical Pip:
// - Dual 240x240 GC9A01 round LCD eyes under 30mm glass domes (+ dual-eye QR codes)
// - 3-joint Feetech STS3215 neck servos (Yaw +-60, Pitch +-20, Roll +-20) + Arm/Release
// - 2x MG90S articulated ear servos
// - 12-LED WS2812B chest ring with audio-reactive speaking
// - OV5647 camera vision (pointer tracking, live webcam tracking, local face gallery)
// - Seeed reSpeaker mic ("Hey Pip" wake word, push-to-talk, VAD, barge-in, mute, sleep)

const PI = Math.PI;
const DEG = PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export type EmotionName =
  | "neutral"
  | "happy"
  | "curious"
  | "thinking"
  | "surprised"
  | "sad"
  | "angry"
  | "sleepy"
  | "love"
  | "asleep";

export type GestureName =
  | "blink"
  | "ear_wiggle"
  | "nod"
  | "shake"
  | "tilt"
  | "look_around"
  | "dance";

export type ColorwayId = "real" | "classic" | "glacier" | "racer";

export interface ExpressionCue {
  emotion: EmotionName;
  intensity?: number;
  gesture?: GestureName;
}

export interface GalleryPerson {
  name: string;
  samples: number;
  enrolledAt: number;
}

export interface ColorwaySpec {
  id: ColorwayId;
  label: string;
  head: number;
  body: number;
  base: number;
  visor: number;
  neck: number;
  accent: number;
}

export const COLORWAYS: Record<ColorwayId, ColorwaySpec> = {
  real: {
    id: "real",
    label: "Black & Orange",
    head: 0x16171b,
    body: 0x1b1c21,
    base: 0x101114,
    visor: 0x0b0c0f,
    neck: 0x141519,
    accent: 0xe85a1c,
  },
  classic: {
    id: "classic",
    label: "Navy & White",
    head: 0x1e2c52,
    body: 0xe6e7e4,
    base: 0x141518,
    visor: 0x0d0e12,
    neck: 0x16171b,
    accent: 0xc42926,
  },
  glacier: {
    id: "glacier",
    label: "Glacier",
    head: 0xedf4f8,
    body: 0x8bbad8,
    base: 0x262f3b,
    visor: 0x0a1324,
    neck: 0x335382,
    accent: 0x00a8b2,
  },
  racer: {
    id: "racer",
    label: "Racer",
    head: 0xecece8,
    body: 0xe6e6e2,
    base: 0x1d2b52,
    visor: 0x0d0e12,
    neck: 0xc42926,
    accent: 0xc42926,
  },
};

interface ExprSpec {
  top: number;
  bot: number;
  ang: number;
  irisL: number;
  irisR: number;
  pupil: number;
  rgb: [number, number, number];
  roll: number;
  pitch: number;
  ear: number;
  heart: number;
  lookX: number | null;
  lookY: number | null;
  wiggle: number;
}

const BASE_EXPR: ExprSpec = {
  top: 0.12,
  bot: 0.0,
  ang: 0.0,
  irisL: 1.0,
  irisR: 1.0,
  pupil: 0.92,
  rgb: [95, 212, 255],
  roll: 0.0,
  pitch: 0.0,
  ear: 0.0,
  heart: 0.0,
  lookX: null,
  lookY: null,
  wiggle: 0.0,
};

const EXPR: Record<EmotionName, ExprSpec> = {
  neutral: { ...BASE_EXPR },
  happy: {
    ...BASE_EXPR,
    top: 0.0,
    bot: 0.54,
    irisL: 1.06,
    irisR: 1.06,
    rgb: [111, 230, 255],
    pitch: 6,
    roll: -4,
    ear: 26,
  },
  curious: {
    ...BASE_EXPR,
    top: 0.04,
    irisL: 0.92,
    irisR: 1.18,
    roll: 13,
    ear: 14,
  },
  thinking: {
    ...BASE_EXPR,
    top: 0.24,
    bot: 0.1,
    lookX: 0.72,
    lookY: -0.68,
    roll: 7,
    ear: 6,
  },
  surprised: {
    ...BASE_EXPR,
    top: 0.0,
    irisL: 1.22,
    irisR: 1.22,
    pupil: 0.5,
    pitch: 12,
    ear: 40,
  },
  sad: {
    ...BASE_EXPR,
    top: 0.4,
    ang: -18,
    rgb: [123, 163, 255],
    pitch: -12,
    roll: -6,
    ear: -34,
    lookX: 0,
    lookY: 0.55,
    irisL: 0.92,
    irisR: 0.92,
  },
  angry: {
    ...BASE_EXPR,
    top: 0.44,
    ang: 22,
    rgb: [255, 107, 74],
    pitch: -3,
    ear: -14,
    pupil: 0.78,
  },
  sleepy: {
    ...BASE_EXPR,
    top: 0.74,
    bot: 0.1,
    rgb: [63, 163, 198],
    pitch: -15,
    roll: -9,
    ear: -26,
    lookX: 0,
    lookY: 0.5,
  },
  love: {
    ...BASE_EXPR,
    top: 0.04,
    heart: 1.0,
    rgb: [255, 111, 174],
    roll: 6,
    ear: 22,
  },
  asleep: {
    ...BASE_EXPR,
    top: 1.0,
    bot: 0.2,
    rgb: [36, 87, 122],
    pitch: -19.5,
    roll: -6,
    ear: -34,
    lookX: 0,
    lookY: 0.6,
  },
};

const MOOD_PRESET: Record<
  string,
  { led: string; emotion: EmotionName; intensity: number }
> = {
  offline: { led: "offline", emotion: "sleepy", intensity: 0.5 },
  wifi_setup: { led: "wifi_setup", emotion: "curious", intensity: 0.7 },
  idle: { led: "idle", emotion: "neutral", intensity: 0.5 },
  listening: { led: "listening", emotion: "curious", intensity: 0.85 },
  thinking: { led: "thinking", emotion: "thinking", intensity: 0.65 },
  speaking: { led: "speaking", emotion: "happy", intensity: 0.75 },
  muted: { led: "muted", emotion: "neutral", intensity: 0.3 },
  sorry: { led: "idle", emotion: "sad", intensity: 0.65 },
  confirming: { led: "confirming", emotion: "happy", intensity: 0.8 },
  resting: { led: "idle", emotion: "sleepy", intensity: 0.85 },
  asleep: { led: "asleep", emotion: "asleep", intensity: 1.0 },
};

type Pose3 = [number, number, number];
type Keyframe = [number, Pose3];

function interpKeys(keys: Keyframe[], t: number): Pose3 {
  for (let i = 0; i < keys.length - 1; i++) {
    const [s, from] = keys[i];
    const [e, to] = keys[i + 1];
    if (t < e) {
      const f = 0.5 * (1 - Math.cos(PI * clamp((t - s) / (e - s), 0, 1)));
      return [
        from[0] + (to[0] - from[0]) * f,
        from[1] + (to[1] - from[1]) * f,
        from[2] + (to[2] - from[2]) * f,
      ];
    }
  }
  return [0, 0, 0];
}

function sampleDance(t: number): Pose3 {
  let start: number, end: number, pitch: number, roll: number, freq: number;
  if (t < 2) [start, end, pitch, roll, freq] = [0, 2, 18, 15, 0.5];
  else if (t < 4) [start, end, pitch, roll, freq] = [2, 4, 12, 0, 2.5];
  else if (t < 7) [start, end, pitch, roll, freq] = [4, 7, 5, 20, 0.5];
  else if (t < 11) [start, end, pitch, roll, freq] = [7, 11, 10, 18, 0.5];
  else if (t < 12.5) [start, end, pitch, roll, freq] = [11, 12.5, 8, 15, 2.0];
  else {
    return interpKeys(
      [
        [12.5, [0, 0, 0]],
        [13.0, [0, -18, 0]],
        [13.4, [0, -18, 0]],
        [14.0, [0, 0, 0]],
      ],
      t,
    );
  }
  const phase = t - start;
  const s = Math.sin((PI * phase) / (end - start));
  const strength = s * s;
  const yawGroove = strength * 14 * Math.sin(phase * 2 * PI * freq * 0.5);
  return [
    yawGroove,
    strength * pitch * Math.sin(phase * 4 * PI * freq),
    strength * roll * Math.sin(phase * 2 * PI * freq),
  ];
}

const GESTURE_DUR: Record<string, number> = {
  nod: 1.0,
  shake: 1.05,
  tilt: 1.5,
  look_around: 3.2,
  dance: 14.0,
};

function sampleGesture(name: string, t: number): Pose3 {
  if (name === "dance") return sampleDance(t);
  const table: Record<string, Keyframe[]> = {
    nod: [
      [0, [0, 0, 0]],
      [0.25, [0, -12, 0]],
      [0.5, [0, 4, 0]],
      [0.75, [0, -8, 0]],
      [1.0, [0, 0, 0]],
    ],
    shake: [
      [0, [0, 0, 0]],
      [0.25, [14, 0, 0]],
      [0.55, [-14, 0, 0]],
      [0.8, [9, 0, 0]],
      [1.05, [0, 0, 0]],
    ],
    tilt: [
      [0, [0, 0, 0]],
      [0.35, [0, 0, 18]],
      [1.1, [0, 0, 18]],
      [1.5, [0, 0, 0]],
    ],
    look_around: [
      [0, [0, 0, 0]],
      [0.6, [35, 5, 0]],
      [1.2, [35, 5, 0]],
      [2.0, [-35, 5, 0]],
      [2.6, [-35, 5, 0]],
      [3.2, [0, 0, 0]],
    ],
  };
  return table[name] ? interpKeys(table[name], t) : [0, 0, 0];
}

const GALLERY_KEY = "pip-virtual-face-gallery-v1";

export interface LedColor {
  r: number;
  g: number;
  b: number;
  intensity: number;
}

export class PipEngine {
  // Reactive Svelte 5 UI state
  mood = $state("offline");
  activeEmotion = $state<EmotionName>("sleepy");
  colorway = $state<ColorwayId>("real");
  showAntenna = $state(false);
  neckArmed = $state(true);
  muted = $state(false);
  asleep = $state(false);
  listening = $state(false);
  transcribing = $state(false);
  speaking = $state(false);
  thinking = $state(false);
  connected = $state(false);
  owned = $state(false);
  confirming = $state(false);
  wifiSetup = $state(false);
  wifiInfo = $state("");

  pointerTracking = $state(true);
  webcamActive = $state(false);
  recognizedPerson = $state<string | null>(null);
  gallery = $state<GalleryPerson[]>([]);

  wakeWordEnabled = $state(false);
  bargeInEnabled = $state(true);
  micLevel = $state(0);
  micStatus = $state('Wake word off · click "Hey Pip / Talk" to speak');
  intensity = $state(0.9);

  manualYaw = $state(0);
  manualPitch = $state(0);
  manualRoll = $state(0);

  hudYaw = $state(0);
  hudPitch = $state(0);
  hudRoll = $state(0);
  hudEar = $state(0);
  busLog = $state<string[]>([]);
  cameraResetNonce = $state(0);

  // High-frequency simulation state (mutated inside Threlte useTask at 60 fps)
  pose: Pose3 = [0, 0, 0];
  vel: Pose3 = [0, 0, 0];
  earDeg = 0;
  cameraTrackingActive = false;
  ledFrame: LedColor[] = Array.from({ length: 12 }, () => ({
    r: 0.37,
    g: 0.83,
    b: 1.0,
    intensity: 0.4,
  }));

  readonly eyeCanvases: [HTMLCanvasElement, HTMLCanvasElement];
  readonly eyeCtxs: [CanvasRenderingContext2D | null, CanvasRenderingContext2D | null];

  private activeIntensity = 0.5;
  private cue: { emotion: EmotionName; intensity: number; untilMs: number } | null = null;
  private overrideEmotion: {
    emotion: EmotionName;
    intensity: number;
    untilMs: number;
  } | null = null;
  private cur = {
    top: 0.74,
    bot: 0.1,
    ang: 0,
    irisL: 1,
    irisR: 1,
    pupil: 0.92,
    r: 63,
    g: 163,
    b: 198,
    ear: -26,
    heart: 0,
    wiggle: 0,
  };
  private gazeX = 0;
  private gazeY = 0;
  private wanderX = 0;
  private wanderY = 0;
  private nextWanderMs = 0;
  private blinkT = -1;
  private blinkVal = 0;
  private nextBlinkMs = 2200;
  private wiggleUntilMs = 0;
  private manualPose: { pose: Pose3; holdForever: boolean; untilMs: number } | null = null;
  private gesture: { name: string; startedMs: number; intensity: number } | null = null;
  private trackTarget: { x: number; y: number; seenMs: number; source: "pointer" | "webcam" } | null =
    null;
  private eyeQr: {
    leftImg: HTMLImageElement | null;
    rightImg: HTMLImageElement | null;
    leftLabel: string;
    rightLabel: string;
    mode: string;
  } | null = null;
  private lastHudMs = 0;

  // Mic / SpeechRecognition internals
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private recognition: any = null;
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micBuf: Uint8Array<ArrayBuffer> | null = null;
  private pendingTranscript = "";
  private speechPulseUntilMs = 0;
  // Real browser WAV recorder (works in Dia, Arc, Brave, Safari, Chrome, Firefox)
  private recStream: MediaStream | null = null;
  private recCtx: AudioContext | null = null;
  private recSource: MediaStreamAudioSourceNode | null = null;
  private recProc: ScriptProcessorNode | null = null;
  private recZeroGain: GainNode | null = null;
  private recChunks: Float32Array[] = [];
  private recSampleRate = 48000;
  private recStartedMs = 0;
  private recSpoke = false;
  private recPeakRms = 0;
  private recLastVoiceMs = 0;
  private recFinishing = false;

  // Webcam internals
  private camStream: MediaStream | null = null;
  private camWorkCanvas: HTMLCanvasElement | null = null;
  private camWorkCtx: CanvasRenderingContext2D | null = null;
  private prevLuma: Uint8Array | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private faceDetector: any = null;
  private visionTimer: ReturnType<typeof setInterval> | null = null;

  onSubmitUtterance: ((text: string) => void) | null = null;
  onBargeIn: (() => void) | null = null;
  onMicError: ((message: string) => void) | null = null;
  onTranscribeAudio: ((wav: Blob) => Promise<string>) | null = null;

  constructor() {
    const cL = document.createElement("canvas");
    const cR = document.createElement("canvas");
    cL.width = cR.width = 240;
    cL.height = cR.height = 240;
    this.eyeCanvases = [cL, cR];
    this.eyeCtxs = [cL.getContext("2d"), cR.getContext("2d")];
    this.loadGallery();
  }

  logBus(obj: unknown): void {
    const line = typeof obj === "string" ? obj : JSON.stringify(obj);
    const stamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    this.busLog = [`${stamp}  ${line}`, ...this.busLog].slice(0, 48);
  }

  recomputeMood(): void {
    let next = "idle";
    if (this.wifiSetup) next = "wifi_setup";
    else if (this.asleep) next = "asleep";
    else if (this.muted) next = "muted";
    else if (this.listening) next = "listening";
    else if (this.speaking) next = "speaking";
    else if (this.thinking) next = "thinking";
    else if (this.confirming) next = "confirming";
    else if (!this.connected) next = "offline";

    if (next !== this.mood) {
      this.mood = next;
      const preset = MOOD_PRESET[next] ?? MOOD_PRESET.idle;
      this.logBus({ led: preset.led });
      if (!this.cue && !this.overrideEmotion) {
        this.logBus({ e: preset.emotion, i: Number(preset.intensity.toFixed(2)) });
      }
    }
  }

  setConnectionState(opts: {
    connected: boolean;
    owned: boolean;
    confirming: boolean;
  }): void {
    this.connected = opts.connected;
    this.owned = opts.owned;
    this.confirming = opts.confirming;
    this.recomputeMood();
  }

  setThinking(val: boolean): void {
    this.thinking = val;
    if (val) this.overrideEmotion = null;
    this.recomputeMood();
  }

  setSpeaking(val: boolean): void {
    this.speaking = val;
    this.recomputeMood();
  }

  onTurnSorry(): void {
    this.cue = { emotion: "sad", intensity: 0.65, untilMs: performance.now() + 2000 };
    this.logBus({ e: "sad", i: 0.65, reason: "sorry" });
    this.recomputeMood();
  }

  applyCue(cue: ExpressionCue): void {
    if (!cue || !cue.emotion || cue.emotion === "asleep") return;
    const emotion: EmotionName = EXPR[cue.emotion] ? cue.emotion : "neutral";
    const intensity = clamp(Number(cue.intensity ?? 0.8), 0, 1);
    this.cue = { emotion, intensity, untilMs: performance.now() + 4500 };
    this.logBus({ e: emotion, i: Number(intensity.toFixed(2)) });
    if (cue.gesture) this.triggerGesture(cue.gesture, intensity);
  }

  setEmotion(emotion: EmotionName, intensity = this.intensity, durationMs = 8000): void {
    if (!EXPR[emotion]) return;
    if (emotion === "asleep") {
      this.setAsleep(true);
      return;
    }
    this.asleep = false;
    this.overrideEmotion = {
      emotion,
      intensity: clamp(intensity, 0, 1),
      untilMs: performance.now() + durationMs,
    };
    this.logBus({ e: emotion, i: Number(intensity.toFixed(2)) });
    this.recomputeMood();
  }

  triggerGesture(name: GestureName, intensity = 1.0): void {
    if (name === "blink") {
      this.blinkT = performance.now();
      this.logBus({ g: "blink" });
      return;
    }
    if (name === "ear_wiggle") {
      this.wiggleUntilMs = performance.now() + 1400;
      this.logBus({ g: "ear_wiggle" });
      return;
    }
    if (!GESTURE_DUR[name]) return;
    if (!this.neckArmed) {
      this.logBus(`neck disarmed — ignored gesture "${name}"`);
      return;
    }
    this.manualPose = null;
    this.gesture = { name, startedMs: performance.now(), intensity: clamp(intensity, 0.2, 1) };
    this.logBus({ motion: "gesture", g: name, i: Number(intensity.toFixed(2)) });
  }

  setManualPose(yaw: number, pitch: number, roll: number): void {
    this.manualYaw = yaw;
    this.manualPitch = pitch;
    this.manualRoll = roll;
    if (!this.neckArmed) return;
    const pose: Pose3 = [clamp(yaw, -60, 60), clamp(pitch, -20, 20), clamp(roll, -20, 20)];
    this.manualPose = { pose, holdForever: true, untilMs: performance.now() + 8000 };
    this.logBus({ servo_goal_deg: { yaw: pose[0], pitch: pose[1], roll: pose[2] } });
  }

  centerNeck(): void {
    this.manualPose = null;
    this.gesture = null;
    this.manualYaw = 0;
    this.manualPitch = 0;
    this.manualRoll = 0;
    this.logBus({ servo_goal_deg: { yaw: 0, pitch: 0, roll: 0 } });
  }

  toggleNeckTorque(): void {
    this.neckArmed = !this.neckArmed;
    if (!this.neckArmed) {
      this.manualPose = null;
      this.gesture = null;
    }
    this.logBus({ sts3215_torque: this.neckArmed ? "armed" : "released" });
  }

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.muted && this.listening) this.stopMicListening();
    this.logBus({ mute: this.muted });
    this.recomputeMood();
  }

  setAsleep(val: boolean): void {
    this.asleep = val;
    if (val) {
      this.overrideEmotion = null;
      this.cue = null;
      this.gesture = null;
      if (this.listening) this.stopMicListening();
    }
    this.logBus({ sleep: val });
    this.recomputeMood();
  }

  setPointerTarget(nx: number | null, ny: number | null): void {
    if (!this.pointerTracking || this.webcamActive) return;
    if (nx === null || ny === null) {
      if (this.trackTarget?.source === "pointer") this.trackTarget = null;
      return;
    }
    this.trackTarget = {
      x: clamp(nx, -1, 1),
      y: clamp(ny, -1, 1),
      seenMs: performance.now(),
      source: "pointer",
    };
  }

  resetCamera(): void {
    this.cameraResetNonce += 1;
  }

  private loadImg(src: string | null): HTMLImageElement | null {
    if (!src) return null;
    const img = new Image();
    img.src = src;
    return img;
  }

  showEyeQr(
    leftSrc: string | null,
    rightSrc: string | null,
    leftLabel = "",
    rightLabel = "",
    mode = "qr",
  ): void {
    this.eyeQr = {
      leftImg: this.loadImg(leftSrc),
      rightImg: this.loadImg(rightSrc),
      leftLabel,
      rightLabel,
      mode,
    };
    this.logBus({ qr: mode, left: leftLabel || "qr", right: rightLabel || "qr" });
  }

  clearEyeQr(mode?: string): void {
    if (mode && this.eyeQr && this.eyeQr.mode !== mode) return;
    this.eyeQr = null;
  }

  async toggleWifiSetup(): Promise<void> {
    if (this.wifiSetup) {
      this.wifiSetup = false;
      this.wifiInfo = "";
      this.clearEyeQr("wifi");
      this.recomputeMood();
      return;
    }
    try {
      const r = await fetch("/lab/api/wifi-qr", { credentials: "same-origin" });
      if (!r.ok) throw new Error("Wi-Fi QR unavailable");
      const data = await r.json();
      const leftUrl = "data:image/svg+xml;base64," + btoa(data.wifi_qr);
      const rightUrl = "data:image/svg+xml;base64," + btoa(data.portal_qr);
      this.wifiSetup = true;
      this.wifiInfo = `SoftAP active · SSID: ${data.ssid} · Pass: ${data.password} · Portal: ${data.url}`;
      this.showEyeQr(leftUrl, rightUrl, "1. JOIN WI-FI", "2. 10.42.0.1", "wifi");
      this.recomputeMood();
    } catch (e) {
      this.wifiSetup = false;
      this.logBus(`wifi setup error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // --- Local Face Recognition Gallery -----------------------------------------
  private loadGallery(): void {
    try {
      const raw = JSON.parse(localStorage.getItem(GALLERY_KEY) || "[]");
      this.gallery = Array.isArray(raw) ? raw.slice(0, 64) : [];
    } catch {
      this.gallery = [];
    }
  }

  private saveGallery(): void {
    try {
      localStorage.setItem(GALLERY_KEY, JSON.stringify(this.gallery));
    } catch {}
  }

  enrollPerson(name: string): boolean {
    const clean = name.trim().slice(0, 32);
    if (!clean) return false;
    const existing = this.gallery.find((p) => p.name.toLowerCase() === clean.toLowerCase());
    if (existing) {
      this.gallery = this.gallery.map((p) =>
        p.name === existing.name ? { ...p, samples: Math.min(8, p.samples + 1) } : p,
      );
      this.recognizedPerson = existing.name;
    } else {
      if (this.gallery.length >= 64) return false;
      this.gallery = [...this.gallery, { name: clean, samples: 1, enrolledAt: Date.now() }];
      this.recognizedPerson = clean;
    }
    this.saveGallery();
    this.applyCue({ emotion: "happy", intensity: 0.85, gesture: "nod" });
    this.logBus({ vision_enroll: clean });
    return true;
  }

  toggleRecognized(name: string): void {
    this.recognizedPerson = this.recognizedPerson === name ? null : name;
    this.logBus({ vision_recognized: this.recognizedPerson || "unknown" });
    if (this.recognizedPerson) {
      this.applyCue({ emotion: "happy", intensity: 0.75, gesture: "ear_wiggle" });
    }
  }

  forgetPerson(name: string): void {
    this.gallery = this.gallery.filter((p) => p.name !== name);
    if (this.recognizedPerson === name) this.recognizedPerson = null;
    this.saveGallery();
    this.logBus({ vision_forget: name });
  }

  // --- Webcam Vision Tracking -------------------------------------------------
  async toggleWebcam(
    video: HTMLVideoElement | null,
    overlay: HTMLCanvasElement | null,
  ): Promise<void> {
    if (this.webcamActive) {
      this.stopWebcam(video);
      return;
    }
    if (!video || !navigator.mediaDevices?.getUserMedia) {
      this.logBus("webcam unavailable in this browser");
      return;
    }
    try {
      this.camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240, facingMode: "user" },
        audio: false,
      });
      video.srcObject = this.camStream;
      await video.play();
      this.webcamActive = true;
      this.logBus({ camera: "active", resolution: "320x240" });

      if (!this.camWorkCanvas) {
        this.camWorkCanvas = document.createElement("canvas");
        this.camWorkCanvas.width = 96;
        this.camWorkCanvas.height = 72;
        this.camWorkCtx = this.camWorkCanvas.getContext("2d", {
          willReadFrequently: true,
        });
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const FD = (window as any).FaceDetector;
      if (typeof FD === "function" && !this.faceDetector) {
        try {
          this.faceDetector = new FD({ fastMode: true, maxDetectedFaces: 1 });
        } catch {
          this.faceDetector = null;
        }
      }
      this.prevLuma = null;

      this.visionTimer = setInterval(async () => {
        if (!this.webcamActive || video.readyState < 2) return;
        let target: { x: number; y: number } | null = null;
        let bbox: { x: number; y: number; w: number; h: number } | null = null;

        if (this.faceDetector) {
          try {
            const faces = await this.faceDetector.detect(video);
            if (faces.length) {
              const b = faces[0].boundingBox;
              const cx = (b.x + b.width / 2) / video.videoWidth;
              const cy = (b.y + b.height / 2) / video.videoHeight;
              target = {
                x: clamp((0.5 - cx) * 2, -1, 1),
                y: clamp((cy - 0.5) * 2, -1, 1),
              };
              bbox = {
                x: b.x / video.videoWidth,
                y: b.y / video.videoHeight,
                w: b.width / video.videoWidth,
                h: b.height / video.videoHeight,
              };
            }
          } catch {
            this.faceDetector = null;
          }
        }

        if (!target && this.camWorkCtx) {
          const W = 96,
            H = 72;
          this.camWorkCtx.drawImage(video, 0, 0, W, H);
          const img = this.camWorkCtx.getImageData(0, 0, W, H).data;
          const luma = new Uint8Array(W * H);
          let sx = 0,
            sy = 0,
            wt = 0,
            minX = W,
            maxX = 0,
            minY = H,
            maxY = 0;
          for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
              const idx = (y * W + x) * 4;
              const R = img[idx],
                G = img[idx + 1],
                B = img[idx + 2];
              const Y = (0.299 * R + 0.587 * G + 0.114 * B) | 0;
              luma[y * W + x] = Y;
              const cb = 128 - 0.1687 * R - 0.3313 * G + 0.5 * B;
              const cr = 128 + 0.5 * R - 0.4187 * G - 0.0813 * B;
              const skin = cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && Y > 45;
              const motion = this.prevLuma
                ? Math.abs(Y - this.prevLuma[y * W + x]) > 18
                : false;
              const w = (skin ? 1.5 : 0) + (motion ? 2.0 : 0);
              if (w > 1.2) {
                sx += x * w;
                sy += y * w;
                wt += w;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          this.prevLuma = luma;
          if (wt > 40) {
            const cx = sx / wt / W;
            const cy = sy / wt / H;
            target = {
              x: clamp((0.5 - cx) * 2, -1, 1),
              y: clamp((cy - 0.5) * 2, -1, 1),
            };
            bbox = {
              x: minX / W,
              y: minY / H,
              w: (maxX - minX) / W,
              h: (maxY - minY) / H,
            };
          }
        }

        if (target) {
          this.trackTarget = {
            x: target.x,
            y: target.y,
            seenMs: performance.now(),
            source: "webcam",
          };
          if (!this.recognizedPerson && this.gallery.length) {
            this.recognizedPerson = this.gallery[0].name;
          }
        }

        if (overlay) {
          const octx = overlay.getContext("2d");
          if (octx) {
            octx.clearRect(0, 0, overlay.width, overlay.height);
            if (bbox) {
              octx.strokeStyle = "#5fd4ff";
              octx.lineWidth = 2;
              octx.strokeRect(
                bbox.x * overlay.width,
                bbox.y * overlay.height,
                bbox.w * overlay.width,
                bbox.h * overlay.height,
              );
            }
          }
        }
      }, 90);
    } catch (e) {
      this.logBus(`webcam error: ${e instanceof Error ? e.message : String(e)}`);
      this.stopWebcam(video);
    }
  }

  stopWebcam(video: HTMLVideoElement | null): void {
    if (this.visionTimer) {
      clearInterval(this.visionTimer);
      this.visionTimer = null;
    }
    if (this.camStream) {
      this.camStream.getTracks().forEach((t) => t.stop());
      this.camStream = null;
    }
    if (video) video.srcObject = null;
    this.webcamActive = false;
    if (this.trackTarget?.source === "webcam") this.trackTarget = null;
    this.logBus({ camera: "off" });
  }

  // --- Mic / "Hey Pip" Wake Word / Push-to-Talk / Barge-In --------------------
  private async ensureMicMeter(): Promise<void> {
    if (this.micStream || !navigator.mediaDevices?.getUserMedia) return;
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      this.micCtx = new AudioContext();
      const src = this.micCtx.createMediaStreamSource(this.micStream);
      this.micAnalyser = this.micCtx.createAnalyser();
      this.micAnalyser.fftSize = 256;
      this.micBuf = new Uint8Array(new ArrayBuffer(this.micAnalyser.fftSize));
      src.connect(this.micAnalyser);
    } catch {}
  }

  private stopMicMeter(): void {
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.micCtx) {
      this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }
    this.micAnalyser = null;
    this.micBuf = null;
    this.micLevel = 0;
  }

  private cleanUtterance(raw: string): string {
    const trimmed = raw.trim();
    return trimmed.replace(/^(?:hey\s+pip|ok\s+pip|pip)[,\s]*/i, "").trim() || trimmed;
  }

  private encodeWav16k(chunks: Float32Array[], inRate: number): Blob {
    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    const merged = new Float32Array(totalLen);
    let pos = 0;
    for (const c of chunks) {
      merged.set(c, pos);
      pos += c.length;
    }
    const outRate = 16000;
    const ratio = inRate / outRate;
    const outLen = Math.max(1, Math.floor(merged.length / ratio));
    const buf = new ArrayBuffer(44 + outLen * 2);
    const view = new DataView(buf);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + outLen * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, outRate, true);
    view.setUint32(28, outRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, outLen * 2, true);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(merged.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += merged[j];
      const sample = clamp(sum / (end - start), -1, 1);
      view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  private cleanupRecorder(): void {
    try {
      if (this.recProc) this.recProc.onaudioprocess = null;
      this.recSource?.disconnect();
      this.recProc?.disconnect();
      this.recZeroGain?.disconnect();
    } catch {}
    if (this.recStream) {
      this.recStream.getTracks().forEach((t) => t.stop());
      this.recStream = null;
    }
    if (this.recCtx) {
      this.recCtx.close().catch(() => {});
      this.recCtx = null;
    }
    this.recSource = null;
    this.recProc = null;
    this.recZeroGain = null;
    this.micLevel = 0;
  }

  private async finishAudioRecording(submit: boolean): Promise<void> {
    if (this.recFinishing) return;
    this.recFinishing = true;
    const chunks = this.recChunks;
    const rate = this.recSampleRate;
    const peak = this.recPeakRms;
    const spoke = this.recSpoke;
    this.recChunks = [];
    this.listening = false;
    this.cleanupRecorder();
    this.recomputeMood();

    try {
      if (!submit || chunks.length === 0) {
        this.micStatus = 'Mic ready · click "Hey Pip / Talk" to speak';
        return;
      }
      let totalSamples = 0;
      for (const c of chunks) totalSamples += c.length;
      const durSec = totalSamples / Math.max(1, rate);
      if (durSec < 0.25 || (!spoke && peak < 0.008)) {
        this.micStatus = "Didn’t hear any speech — check your mic input and try again.";
        this.logBus({ mic: "silence_ignored", peak: Number(peak.toFixed(4)) });
        return;
      }
      if (!this.onTranscribeAudio) {
        this.onMicError?.("Transcription handler unavailable.");
        return;
      }
      const wav = this.encodeWav16k(chunks, rate);
      this.transcribing = true;
      this.micStatus = "Transcribing your voice…";
      this.logBus({ stt: "transcribing", wav_bytes: wav.size, sec: Number(durSec.toFixed(2)) });

      const rawText = await this.onTranscribeAudio(wav);
      const cleaned = this.cleanUtterance(rawText || "");
      if (!cleaned) {
        this.micStatus = "Couldn’t catch that — click Hey Pip / Talk and try again.";
        this.logBus({ stt: "empty" });
        return;
      }
      this.micStatus = `Heard: “${cleaned}”`;
      this.logBus({ stt: "ok", text: cleaned });
      this.onSubmitUtterance?.(cleaned);
    } catch (e) {
      const msg = `Voice transcription failed: ${e instanceof Error ? e.message : String(e)}`;
      this.micStatus = msg;
      this.logBus({ stt_error: msg });
      this.onMicError?.(msg);
    } finally {
      this.transcribing = false;
      this.recFinishing = false;
    }
  }

  private async startAudioRecording(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = "Microphone access is unavailable in this browser context.";
      this.micStatus = msg;
      this.onMicError?.(msg);
      return;
    }
    this.stopMicListening(false);
    this.stopMicMeter();
    this.recFinishing = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      const ctx = new AudioContext();
      await ctx.resume().catch(() => {});
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;

      this.recStream = stream;
      this.recCtx = ctx;
      this.recSource = source;
      this.recProc = proc;
      this.recZeroGain = zeroGain;
      this.recSampleRate = ctx.sampleRate || 48000;
      this.recChunks = [];
      this.recStartedMs = performance.now();
      this.recLastVoiceMs = this.recStartedMs;
      this.recSpoke = false;
      this.recPeakRms = 0;

      this.listening = true;
      this.recomputeMood();
      this.micStatus = "Listening… speak now (auto-sends on pause or click Stop)";
      this.logBus({ wake: "push_to_talk", mode: "wav_stt", rate: this.recSampleRate });

      proc.onaudioprocess = (ev) => {
        if (!this.listening || this.recFinishing) return;
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        let sum = 0;
        for (let i = 0; i < input.length; i++) {
          const v = input[i];
          copy[i] = v;
          sum += v * v;
        }
        this.recChunks.push(copy);

        const rms = Math.sqrt(sum / input.length);
        if (rms > this.recPeakRms) this.recPeakRms = rms;
        this.micLevel = clamp(rms * 6.5, 0, 1);

        const now = performance.now();
        const elapsedSec = (now - this.recStartedMs) / 1000;
        if (rms > 0.022) {
          this.recSpoke = true;
          this.recLastVoiceMs = now;
        }
        const silenceMs = now - this.recLastVoiceMs;
        if (this.recSpoke) {
          this.micStatus = `Listening… ${elapsedSec.toFixed(1)}s (auto-sends when you pause)`;
        } else {
          this.micStatus = `Listening… speak now (${elapsedSec.toFixed(1)}s)`;
        }

        // Auto-stop 1.35s after speech ends, or after 20s max clip, or 7s of pure silence
        if (
          (this.recSpoke && silenceMs > 1350 && elapsedSec > 0.6) ||
          elapsedSec >= 20 ||
          (!this.recSpoke && elapsedSec >= 7)
        ) {
          void this.finishAudioRecording(true);
        }
      };

      source.connect(proc);
      proc.connect(zeroGain);
      zeroGain.connect(ctx.destination);
    } catch (e) {
      this.cleanupRecorder();
      this.listening = false;
      this.recomputeMood();
      const errName = e instanceof Error ? e.name : "";
      const msg =
        errName === "NotAllowedError"
          ? "Microphone permission was denied — allow mic access for 127.0.0.1 in your browser settings."
          : errName === "NotFoundError"
            ? "No microphone was found. Check your macOS audio input."
            : `Could not open microphone: ${e instanceof Error ? e.message : String(e)}`;
      this.micStatus = msg;
      this.logBus({ mic_error: errName || msg });
      this.onMicError?.(msg);
    }
  }

  stopMicListening(submitPending = false): void {
    if (this.recStream || this.recProc) {
      void this.finishAudioRecording(submitPending);
      return;
    }
    const pending = submitPending ? this.pendingTranscript.trim() : "";
    this.pendingTranscript = "";
    this.listening = false;
    this.speechPulseUntilMs = 0;
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.onerror = null;
        this.recognition.stop();
      } catch {}
      this.recognition = null;
    }
    if (!this.wakeWordEnabled) this.stopMicMeter();
    this.recomputeMood();
    if (pending) {
      const cleaned = this.cleanUtterance(pending);
      this.micStatus = `Sent: “${cleaned}”`;
      this.onSubmitUtterance?.(cleaned);
    }
  }

  startVoiceCapture(mode: "ptt" | "wake" = "ptt"): void {
    if (this.muted) {
      const msg = "Mic is muted — click Unmute mic to talk to Pip.";
      this.micStatus = msg;
      this.logBus("mic ignored — robot is muted");
      this.onMicError?.(msg);
      return;
    }
    if (this.asleep) this.setAsleep(false);
    if (mode === "ptt" && this.bargeInEnabled && (this.speaking || this.thinking)) {
      this.onBargeIn?.();
    }

    // For push-to-talk ("Hey Pip / Talk"), always use real browser WAV mic recording
    // + server-side transcription so it works reliably in Dia, Arc, Brave, Safari, Chrome & Firefox!
    if (mode === "ptt" && this.onTranscribeAudio) {
      void this.startAudioRecording();
      return;
    }

    // Continuous wake-word mode uses Web Speech API where supported
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      const msg =
        'Wake-word listening isn’t supported in this browser — click "🎙 Hey Pip / Talk" to speak directly!';
      this.micStatus = msg;
      this.logBus("SpeechRecognition API unavailable for wake word");
      this.onMicError?.(msg);
      return;
    }

    this.stopMicListening(false);
    this.stopMicMeter();

    const rec = new SR();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = mode === "wake";
    this.recognition = rec;
    this.pendingTranscript = "";

    let submitted = false;

    if (mode === "ptt") {
      this.listening = true;
      this.recomputeMood();
      this.micStatus = "Listening… speak now (or click Stop to send)";
      this.logBus({ wake: "push_to_talk" });
    } else {
      this.micStatus = 'Listening for wake word "Hey Pip"…';
      this.logBus({ wake: "armed", phrase: "hey pip" });
    }

    rec.onsoundstart = () => {
      this.speechPulseUntilMs = performance.now() + 900;
    };
    rec.onspeechstart = () => {
      this.speechPulseUntilMs = performance.now() + 1400;
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (event: any) => {
      this.speechPulseUntilMs = performance.now() + 1200;
      let interim = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += chunk;
        else interim += chunk;
      }
      const heard = (finalText || interim).trim();
      if (!heard) return;
      this.pendingTranscript = heard;
      this.micStatus = `Heard: “${heard}”`;

      if (mode === "wake") {
        const lower = heard.toLowerCase();
        const wakeMatch = lower.match(/\b(?:hey\s+pip|ok\s+pip|pip)\b[,\s]*(.*)/i);
        if (wakeMatch) {
          if (this.asleep) this.setAsleep(false);
          if (!this.listening) {
            this.listening = true;
            if (this.bargeInEnabled && (this.speaking || this.thinking)) {
              this.onBargeIn?.();
            }
            this.recomputeMood();
            this.logBus({ wake: "detected", phrase: "hey_pip" });
          }
          const cmd = (wakeMatch[1] || "").trim();
          if (finalText && cmd) {
            this.pendingTranscript = "";
            this.listening = false;
            this.recomputeMood();
            this.onSubmitUtterance?.(cmd);
          }
        } else if (this.listening && finalText) {
          this.pendingTranscript = "";
          this.listening = false;
          this.recomputeMood();
          this.onSubmitUtterance?.(finalText.trim());
        }
      } else if (finalText && !submitted) {
        submitted = true;
        const cleaned = this.cleanUtterance(finalText);
        this.pendingTranscript = "";
        this.stopMicListening(false);
        this.micStatus = `Sent: “${cleaned}”`;
        this.onSubmitUtterance?.(cleaned);
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onerror = (e: any) => {
      const code = String(e?.error || "unknown");
      let msg = `Mic error: ${code}`;
      if (code === "not-allowed" || code === "service-not-allowed") {
        msg =
          "Microphone or speech recognition permission was denied. Allow mic access for this site in your browser settings, or type in the chat box.";
      } else if (code === "audio-capture") {
        msg = "No microphone was found on this machine. Check your audio input or type in the chat box.";
      } else if (code === "no-speech") {
        msg = "Didn’t hear any speech — click Hey Pip / Talk and try again.";
      } else if (code === "network") {
        msg = "Browser speech service hit a network error — type in the chat box below.";
      }
      this.micStatus = msg;
      this.logBus({ mic_error: code });
      if (code !== "aborted") {
        this.onMicError?.(msg);
      }
      if (mode === "ptt") this.stopMicListening(false);
    };

    rec.onend = () => {
      if (mode === "wake" && this.wakeWordEnabled && !this.muted) {
        try {
          rec.start();
        } catch {}
      } else if (this.recognition === rec) {
        // In Safari/WebKit, recognition can end with interim text and no final event.
        const shouldSubmit = mode === "ptt" && !submitted && Boolean(this.pendingTranscript.trim());
        submitted = true;
        this.stopMicListening(shouldSubmit);
      }
    };

    try {
      rec.start();
    } catch (e) {
      const msg = `Could not start microphone: ${e instanceof Error ? e.message : String(e)}`;
      this.micStatus = msg;
      this.onMicError?.(msg);
      this.stopMicListening(false);
    }
  }

  setWakeWordEnabled(enabled: boolean): void {
    this.wakeWordEnabled = enabled;
    if (enabled) {
      this.startVoiceCapture("wake");
    } else {
      this.stopMicListening();
      this.stopMicMeter();
      this.micStatus = 'Wake word off · click "Hey Pip / Talk" to speak';
    }
  }

  // --- 60 fps Step called by Threlte useTask (or fallback RAF) ----------------
  step(rawDt: number, nowMs: number): void {
    const dt = clamp(rawDt, 0.001, 0.05);

    // Sample mic RMS (or smooth speech-activity meter during Web Speech capture)
    if (this.micAnalyser && this.micBuf) {
      this.micAnalyser.getByteTimeDomainData(this.micBuf);
      let sum = 0;
      for (let i = 0; i < this.micBuf.length; i++) {
        const v = (this.micBuf[i] - 128) / 128;
        sum += v * v;
      }
      this.micLevel = clamp(Math.sqrt(sum / this.micBuf.length) * 4.0, 0, 1);
    } else if (this.listening && !this.recProc) {
      const activeSpeech = nowMs < this.speechPulseUntilMs;
      const target = activeSpeech
        ? 0.45 + 0.35 * Math.abs(Math.sin(nowMs * 0.014)) + 0.15 * Math.sin(nowMs * 0.031)
        : 0.12 + 0.05 * Math.sin(nowMs * 0.005);
      this.micLevel = lerp(this.micLevel, clamp(target, 0, 1), clamp(dt * 12, 0, 1));
    } else if (this.micLevel !== 0) {
      this.micLevel = 0;
    }

    // 1. Resolve target expression
    const preset = MOOD_PRESET[this.mood] ?? MOOD_PRESET.idle;
    let emoName: EmotionName = preset.emotion;
    let emoInt = preset.intensity;
    if (this.overrideEmotion && nowMs < this.overrideEmotion.untilMs) {
      emoName = this.overrideEmotion.emotion;
      emoInt = this.overrideEmotion.intensity;
    } else if (this.cue && nowMs < this.cue.untilMs) {
      emoName = this.cue.emotion;
      emoInt = this.cue.intensity;
    }
    if (this.activeEmotion !== emoName) this.activeEmotion = emoName;
    this.activeIntensity = emoInt;

    const E = EXPR[emoName] ?? EXPR.neutral;
    const B = EXPR.neutral;
    const ci = clamp(emoInt, 0, 1);
    const tgt = {
      top: lerp(B.top, E.top, ci),
      bot: lerp(B.bot, E.bot, ci),
      ang: lerp(B.ang, E.ang, ci),
      irisL: lerp(B.irisL, E.irisL, ci),
      irisR: lerp(B.irisR, E.irisR, ci),
      pupil: lerp(B.pupil, E.pupil, ci),
      r: lerp(B.rgb[0], E.rgb[0], ci),
      g: lerp(B.rgb[1], E.rgb[1], ci),
      b: lerp(B.rgb[2], E.rgb[2], ci),
      pitch: lerp(B.pitch, E.pitch, ci),
      roll: lerp(B.roll, E.roll, ci),
      ear: lerp(B.ear, E.ear, ci),
      heart: lerp(B.heart, E.heart, ci),
      wiggle: lerp(B.wiggle, E.wiggle, ci),
      hasLook: E.lookX !== null && E.lookY !== null,
      lookX: E.lookX !== null ? E.lookX * ci : 0,
      lookY: E.lookY !== null ? E.lookY * ci : 0,
    };

    const k = 1 - Math.pow(0.001, dt * 1.4);
    const c = this.cur;
    c.top += (tgt.top - c.top) * k;
    c.bot += (tgt.bot - c.bot) * k;
    c.ang += (tgt.ang - c.ang) * k;
    c.irisL += (tgt.irisL - c.irisL) * k;
    c.irisR += (tgt.irisR - c.irisR) * k;
    c.pupil += (tgt.pupil - c.pupil) * k;
    c.r += (tgt.r - c.r) * k;
    c.g += (tgt.g - c.g) * k;
    c.b += (tgt.b - c.b) * k;
    c.ear += (tgt.ear - c.ear) * k;
    c.heart += (tgt.heart - c.heart) * k;
    c.wiggle += (tgt.wiggle - c.wiggle) * k;

    // 2. Gaze target
    const hasFreshTrack = Boolean(
      this.trackTarget && nowMs - this.trackTarget.seenMs < 1800 && !this.asleep,
    );
    this.cameraTrackingActive = this.webcamActive || hasFreshTrack;
    let gx = 0,
      gy = 0;
    if (tgt.hasLook) {
      gx = tgt.lookX;
      gy = tgt.lookY;
    } else if (hasFreshTrack && this.trackTarget) {
      gx = this.trackTarget.x;
      gy = this.trackTarget.y;
    } else {
      if (nowMs > this.nextWanderMs) {
        this.wanderX = (Math.random() * 2 - 1) * 0.65;
        this.wanderY = (Math.random() * 2 - 1) * 0.35;
        this.nextWanderMs = nowMs + 1600 + Math.random() * 2600;
      }
      gx = this.wanderX;
      gy = this.wanderY;
    }
    const kg = Math.min(1, k * 2.1);
    this.gazeX += (gx - this.gazeX) * kg;
    this.gazeY += (gy - this.gazeY) * kg;

    // 3. Natural blinking
    if (this.blinkT < 0 && nowMs >= this.nextBlinkMs) this.blinkT = nowMs;
    if (this.blinkT >= 0) {
      const p = (nowMs - this.blinkT) / 170;
      this.blinkVal = p < 1 ? Math.sin(p * PI) : 0;
      if (p >= 1) {
        this.blinkT = -1;
        this.nextBlinkMs = nowMs + 2400 + Math.random() * 3800;
      }
    }

    // 4. 3-Joint STS3215 Neck Planner
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const voiceLvl = Number((window as any).BuddyVoice?.level || 0);
    let targetPose: Pose3 = [0, 0, 0];
    if (!this.neckArmed) {
      targetPose = [0, -14, 0];
    } else if (
      this.manualPose &&
      (this.manualPose.holdForever || nowMs < this.manualPose.untilMs)
    ) {
      targetPose = [...this.manualPose.pose];
    } else {
      const tSec = nowMs / 1000;
      let yaw = 0,
        pitch = tgt.pitch,
        roll = tgt.roll;
      if (!this.asleep) {
        pitch += Math.sin(tSec * 1.1) * 1.4;
        roll += Math.sin(tSec * 0.72) * 1.1;
      }
      if (hasFreshTrack && this.trackTarget) {
        yaw += clamp(this.trackTarget.x * 28, -45, 45);
        pitch += clamp(-this.trackTarget.y * 14, -15, 15);
      }
      if (this.speaking) {
        const bob = voiceLvl > 0.02 ? voiceLvl * 7.5 : Math.sin(tSec * 7.0) * 2.8;
        pitch += bob * Math.sin(tSec * 9.0);
        roll += Math.sin(tSec * 3.1) * 2.5;
      }
      if (this.gesture) {
        const elapsed = (nowMs - this.gesture.startedMs) / 1000;
        const dur = GESTURE_DUR[this.gesture.name] || 1.0;
        if (elapsed >= dur) {
          this.gesture = null;
        } else {
          const gPose = sampleGesture(this.gesture.name, elapsed);
          const s = this.gesture.intensity;
          yaw += gPose[0] * s;
          pitch += gPose[1] * s;
          roll += gPose[2] * s;
        }
      }
      targetPose = [clamp(yaw, -60, 60), clamp(pitch, -20, 20), clamp(roll, -20, 20)];
    }

    const stiffness = this.neckArmed ? 42 : 12;
    const damping = this.neckArmed ? 11.5 : 7.0;
    for (let i = 0; i < 3; i++) {
      const acc = (targetPose[i] - this.pose[i]) * stiffness - this.vel[i] * damping;
      this.vel[i] += acc * dt;
      this.pose[i] += this.vel[i] * dt;
    }

    // 5. Articulated Ears (2x MG90S)
    let wig = c.wiggle;
    if (nowMs < this.wiggleUntilMs) wig = Math.max(wig, 1.0);
    if (this.gesture?.name === "dance") wig = Math.max(wig, 0.8);
    this.earDeg = c.ear + Math.sin((nowMs / 1000) * 16.0) * 24.0 * wig;

    // 6. Redraw 240x240 LCD eye canvases
    if (this.eyeCtxs[0]) this.drawEye(this.eyeCtxs[0], true, nowMs);
    if (this.eyeCtxs[1]) this.drawEye(this.eyeCtxs[1], false, nowMs);

    // 7. Compute 12-LED WS2812B chest ring frame
    this.computeLeds(nowMs, voiceLvl);

    // 8. Throttled reactive HUD readouts (~10 Hz)
    if (nowMs - this.lastHudMs > 100) {
      this.lastHudMs = nowMs;
      this.hudYaw = Math.round(this.pose[0]);
      this.hudPitch = Math.round(this.pose[1]);
      this.hudRoll = Math.round(this.pose[2]);
      this.hudEar = Math.round(this.earDeg);
    }
  }

  private computeLeds(nowMs: number, voiceLvl: number): void {
    const t = nowMs / 1000;
    const ledMode = (MOOD_PRESET[this.mood] ?? MOOD_PRESET.idle).led;
    const c = this.cur;
    for (let i = 0; i < 12; i++) {
      let r = c.r / 255,
        g = c.g / 255,
        b = c.b / 255,
        k = 0.25;
      if (ledMode === "offline") {
        r = 1.0;
        g = 0.55;
        b = 0.08;
        k = 0.28 + 0.22 * Math.sin(t * 1.8);
      } else if (ledMode === "wifi_setup") {
        const phase = (Math.floor(nowMs / 120) + i) % 12;
        if (phase < 4) {
          r = 0.2;
          g = 0.85;
          b = 1.0;
          k = 1.2 - phase * 0.22;
        } else if (phase >= 6 && phase < 10) {
          r = 1.0;
          g = 0.52;
          b = 0.08;
          k = 1.1 - (phase - 6) * 0.22;
        } else {
          k = 0.08;
        }
      } else if (ledMode === "listening") {
        r = 1.0;
        g = 0.37;
        b = 0.0;
        k = 1.25 + this.micLevel * 1.1;
      } else if (ledMode === "confirming") {
        r = 1.0;
        g = 0.56;
        b = 0.05;
        k = 0.55 + 0.65 * Math.abs(Math.sin(t * 3.5));
      } else if (ledMode === "thinking") {
        const head = (nowMs / 78) % 12;
        const d = (head - i + 12) % 12;
        k = d < 1 ? 1.55 : d < 2 ? 0.72 : d < 3 ? 0.28 : 0.06;
      } else if (ledMode === "speaking") {
        k =
          voiceLvl > 0.02
            ? 0.35 + voiceLvl * 1.55
            : 0.38 + 0.78 * Math.abs(Math.sin(t * 7.5 + i * 0.2));
      } else if (ledMode === "muted") {
        r = 1.0;
        g = 0.06;
        b = 0.04;
        k = i % 3 === 0 ? 0.85 : 0.02;
      } else if (ledMode === "asleep") {
        r = 0.15;
        g = 0.38;
        b = 0.6;
        k = 0.08 + 0.06 * Math.sin(t * 0.8);
      } else {
        k = 0.28 + 0.16 * Math.sin(t * 1.35);
      }
      this.ledFrame[i] = { r, g, b, intensity: k * 2.2 };
    }
  }

  private drawQrEye(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement | null,
    caption: string,
  ): void {
    const W = 240,
      H = 240,
      cx = 120,
      cy = 120;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    if (img && img.complete && img.naturalWidth > 0) {
      const size = 148;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, cx - size / 2, cy - size / 2 - 4, size, size);
      ctx.imageSmoothingEnabled = true;
    } else {
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 22px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(caption || "QR", cx, cy);
    }
    if (caption) {
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 15px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(caption, cx, 206);
    }
    const vig = ctx.createRadialGradient(cx, cy, 98, cx, cy, 122);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.45)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  }

  private drawHeart(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    color: string,
    alpha: number,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0.32);
    ctx.bezierCurveTo(-0.55, -0.05, -0.58, -0.55, -0.25, -0.55);
    ctx.bezierCurveTo(-0.08, -0.55, 0, -0.38, 0, -0.26);
    ctx.bezierCurveTo(0, -0.38, 0.08, -0.55, 0.25, -0.55);
    ctx.bezierCurveTo(0.58, -0.55, 0.55, -0.05, 0, 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.beginPath();
    ctx.ellipse(-0.2, -0.3, 0.12, 0.07, -0.5, 0, PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawEye(ctx: CanvasRenderingContext2D, isLeft: boolean, nowMs: number): void {
    if (this.eyeQr) {
      const img = isLeft ? this.eyeQr.leftImg : this.eyeQr.rightImg;
      const cap = isLeft ? this.eyeQr.leftLabel : this.eyeQr.rightLabel;
      if (img || cap) {
        this.drawQrEye(ctx, img, cap);
        return;
      }
    }

    const W = 240,
      H = 240,
      cx = 120,
      cy = 120;
    const c = this.cur;
    const r = Math.round(clamp(c.r, 0, 255));
    const g = Math.round(clamp(c.g, 0, 255));
    const b = Math.round(clamp(c.b, 0, 255));
    const col = `rgb(${r},${g},${b})`;
    const breathe = Math.sin((nowMs / 1000) * 1.6);

    ctx.fillStyle = "#030508";
    ctx.fillRect(0, 0, W, H);

    // Optical rim glow from glass cabochon dome (matches real Pip desk photos!)
    const rimGlow = ctx.createRadialGradient(cx, cy, 62, cx, cy, 118);
    const rimAlpha = (1 - clamp(c.top, 0, 1) * 0.85) * 0.44;
    rimGlow.addColorStop(0, "rgba(0,0,0,0)");
    rimGlow.addColorStop(0.72, `rgba(${r},${g},${b},${(rimAlpha * 0.45).toFixed(3)})`);
    rimGlow.addColorStop(0.95, `rgba(${r},${g},${b},${rimAlpha.toFixed(3)})`);
    rimGlow.addColorStop(1, "rgba(0,0,0,0.85)");
    ctx.fillStyle = rimGlow;
    ctx.fillRect(0, 0, W, H);

    const ix = cx + this.gazeX * 26;
    const iy = cy + this.gazeY * 22 + breathe * 1.4;
    const scaleBase = isLeft ? c.irisL : c.irisR;
    const irisScale = Math.max(0, scaleBase * (1 - c.heart)) * (1 + 0.018 * breathe);

    if (irisScale > 0.02) {
      const outerR = 60 * irisScale;
      const halo = ctx.createRadialGradient(ix, iy, outerR * 0.52, ix, iy, outerR * 1.65);
      halo.addColorStop(0, `rgba(${r},${g},${b},0.85)`);
      halo.addColorStop(0.55, `rgba(${r},${g},${b},0.32)`);
      halo.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(ix, iy, outerR * 1.65, 0, PI * 2);
      ctx.fill();

      const grad = ctx.createRadialGradient(ix, iy, outerR * 0.28, ix, iy, outerR);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(
        0.62,
        `rgb(${Math.min(255, r + 125)},${Math.min(255, g + 95)},${Math.min(255, b + 55)})`,
      );
      grad.addColorStop(0.92, col);
      grad.addColorStop(1, `rgba(${r},${g},${b},0.22)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(ix, iy, outerR, 0, PI * 2);
      ctx.fill();

      const pupilR = Math.max(6, 21 * c.pupil * irisScale);
      ctx.fillStyle = "#040810";
      ctx.beginPath();
      ctx.arc(ix, iy, pupilR, 0, PI * 2);
      ctx.fill();

      // Pixar-style bright catchlight overlapping upper-left pupil edge
      ctx.fillStyle = "rgba(255,255,255,0.98)";
      ctx.beginPath();
      ctx.arc(ix - pupilR * 0.5, iy - pupilR * 0.5, pupilR * 0.46, 0, PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(255,255,255,0.6)";
      ctx.beginPath();
      ctx.arc(ix + pupilR * 0.65, iy + pupilR * 0.55, pupilR * 0.18, 0, PI * 2);
      ctx.fill();
    }

    if (c.heart > 0.02) {
      const hScale = 104 * (0.68 + c.heart * 0.42 + Math.sin(nowMs / 180) * 0.05 * c.heart);
      this.drawHeart(ctx, cx + this.gazeX * 18, cy + this.gazeY * 14 + 12, hScale, col, c.heart);
    }

    const curiousExtra =
      this.activeEmotion === "curious" && isLeft ? 0.18 * this.activeIntensity : 0;
    const topAmt = Math.max(c.top + curiousExtra, this.blinkVal);
    if (topAmt > 0.005) {
      const lidY = -6 + topAmt * 148;
      const slant = c.ang * (isLeft ? 1 : -1) * DEG;
      ctx.save();
      ctx.translate(cx, lidY);
      ctx.rotate(slant);
      ctx.fillStyle = "#030508";
      ctx.fillRect(-180, -240, 360, 240);
      ctx.restore();
    }

    if (c.bot > 0.01) {
      const botY = 264 - c.bot * 116;
      ctx.fillStyle = "#030508";
      ctx.beginPath();
      ctx.arc(cx, botY + 122, 142, 0, PI * 2);
      ctx.fill();
    }

    if (topAmt > 0.92 && this.activeEmotion === "asleep") {
      ctx.strokeStyle = `rgba(${r},${g},${b},0.45)`;
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(cx, cy + 8, 36, 0.2 * PI, 0.8 * PI);
      ctx.stroke();
    }
  }
}
