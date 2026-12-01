<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    COLORWAYS,
    PipEngine,
    type ColorwayId,
    type ExpressionCue,
  } from "./lib/pip-engine.svelte";
  import {
    PipRivetSession,
    type OutputEvent,
    type RivetBundle,
  } from "./lib/rivet.svelte";
  import PipCanvas from "./lib/components/PipCanvas.svelte";
  import HardwareDeck, { type DeckTab } from "./lib/components/HardwareDeck.svelte";

  interface Turn {
    id: string;
    text: string;
    answer: string;
    status: string;
    speech_ready?: boolean;
  }

  interface MemoryFact {
    key: string;
    value: string;
  }

  interface VoiceChoice {
    key: string;
    name: string;
  }

  interface PersonaSummary {
    name: string;
    latest_version: number;
  }

  interface PersonaVersion {
    version: number;
    reason: string;
    prompt?: string;
  }

  interface PromptHistoryEntry {
    revision: number;
    prompt: string;
    reason: string;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const getVoice = () => (window as any).BuddyVoice;

  const pip = new PipEngine();
  const rivet = new PipRivetSession();

  let loggedIn = $state(false);
  let demoEnabled = $state(false);
  let demoMode = $state(false);
  let demoTurnsRemaining = $state<number | null>(null);
  let inviteParam = $state("");
  let inviteInput = $state("");
  let startingDemo = $state(false);
  let showOperatorForm = $state(false);
  let operatorToken = $state("");
  let csrf = $state("");

  const DEMO_KICKOFF_PROMPT =
    "Hey Pip! A friend just woke you up to try out your live 3D simulator. Greet them warmly in 1-2 short, fun, punchy sentences, introduce yourself as Pip, and ask what they want to chat about or see you do (like a dance or a funny expression)!";
  let connectionLabel = $state("Disconnected");
  let modelLabel = $state("");
  let speechModel = $state<string | null>(null);
  let deckTab = $state<DeckTab>("setup");
  let noticeMsg = $state("");
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  let identity = $state<{
    certificate: { device_id: string; [k: string]: unknown };
    private_key: string;
  } | null>(null);
  let identityStatus = $state(
    "Use the device.identity.json created by the provisioning command.",
  );
  let enrolling = $state(false);
  let enrollLabel = $state("Connect robot");

  let bot = $state<string | null>(null);
  let owned = $state(false);
  let ownerLabel = $state("Not connected");
  let faceStatus = $state("Waiting for an identity");
  let claimCode = $state("");
  let claimUrl = $state("");
  let claimQrSrc = $state("");

  interface SyncEventRow {
    seq: number;
    kind: string;
    via: "WS" | "REPLAY";
    detail: string;
    at: string;
  }

  const turnsMap = new Map<string, Turn>();
  let turnsList = $state<Turn[]>([]);
  let cursor = 0;
  let liveSeq = $state(0);
  let lastSyncEvent = $state("Waiting for actor events…");
  let syncPulse = $state(false);
  let syncPulseTimer: ReturnType<typeof setTimeout> | null = null;
  let syncFeed = $state<SyncEventRow[]>([]);
  let active = $state<string | null>(null);
  let oldest = $state("");
  let polling = false;
  let messageText = $state("");
  let sending = $state(false);
  let voiceBusy = $state(false);

  let memories = $state<MemoryFact[]>([]);
  let activityLog = $state<string[]>(["Virtual Pip initialized"]);

  let activePrompt = $state("Connect a robot to load its persona.");
  let activePromptRevision = $state("Connect to inspect the saved persona.");
  let promptRevision = $state<number | null>(null);
  let editingPrompt = $state(false);
  let promptDraft = $state("");
  let savingPrompt = $state(false);
  let activeContextJson = $state("");

  let savedVoiceText = $state("Connect to read saved voice.");
  let voiceDirection = $state("");
  let voiceSettingsJson = $state("");
  let voiceChoices = $state<VoiceChoice[]>([]);
  let selectedVoice = $state("");
  let personas = $state<PersonaSummary[]>([]);
  let selectedPersona = $state("");
  let personaVersionsList = $state<PersonaVersion[]>([]);
  let selectedPersonaVersion = $state("");
  let robotContextText = $state("");

  let personaDialogEl = $state<HTMLDialogElement | null>(null);
  let personaVersionHeader = $state("");
  let promptRevisions = $state<PromptHistoryEntry[]>([]);
  let selectedPromptRevision = $state("");
  let inspectedPromptText = $state("");
  let inspectedPromptReason = $state("");

  let messagesEl = $state<HTMLDivElement | null>(null);

  let turnStatusText = $derived(
    active
      ? "Agent is working…"
      : bot
        ? "Enter to send · Shift + Enter for a new line · or say “Hey Pip”"
        : "Connect a robot to chat",
  );

  function showNotice(msg: string): void {
    noticeMsg = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeMsg = "";
    }, 9000);
  }

  function addActivity(msg: string): void {
    const stamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    activityLog = [`${stamp} · ${msg}`, ...activityLog].slice(0, 60);
  }

  function syncTurns(): void {
    const nearBottom = messagesEl
      ? messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 100
      : true;
    turnsList = [...turnsMap.values()].sort((a, b) => a.id.localeCompare(b.id));
    pip.setThinking(Boolean(active) && !voiceBusy);
    if (nearBottom && messagesEl) {
      tick().then(() => {
        if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight;
      });
    }
  }

  function handleSessionExpired(message?: string): void {
    const wasLoggedIn = loggedIn;
    const prevBot = bot;
    rivet.disconnect();
    getVoice()?.stop();
    if (prevBot) {
      try {
        sessionStorage.removeItem("buddy-pending:" + prevBot);
      } catch {}
    }
    loggedIn = false;
    demoMode = false;
    demoTurnsRemaining = null;
    csrf = "";
    bot = null;
    owned = false;
    active = null;
    ownerLabel = "Not connected";
    connectionLabel = "Session expired";
    deckTab = "setup";
    pip.setConnectionState({ connected: false, owned: false, confirming: false });
    if (wasLoggedIn) {
      showNotice(
        message ||
          "Your lab session expired (the server restarted). Enter your BUDDY_LAB_TOKEN to sign back in.",
      );
    }
  }

  async function api(path: string, body?: unknown): Promise<any> {
    const r = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      headers:
        body === undefined
          ? {}
          : { "content-type": "application/json", "x-buddy-csrf": csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) {
      const err = new Error(
        r.status === 401
          ? "Lab session expired. Please sign in again."
          : r.status === 429
            ? "The server is busy. Please retry."
            : "Request failed. Check your session, provider configuration, and server status.",
      ) as Error & { status?: number };
      err.status = r.status;
      throw err;
    }
    return r.status === 204 ? null : r.json();
  }

  const call = (target: string, command: Record<string, unknown>) =>
    api("/lab/api/action", { target, command });

  function applyEvent(e: OutputEvent, isLive: boolean): void {
    // Live transient expression cues from the AI agent (never replayed)
    if (isLive && e.kind === "face.express" && e.payload && e.payload.emotion) {
      const cue = e.payload as unknown as ExpressionCue;
      pip.applyCue(cue);
      addActivity(
        `face.express · ${cue.emotion}${cue.gesture ? " + " + cue.gesture : ""}`,
      );
    }

    const stamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const detail =
      e.kind === "face.express"
        ? `${String(e.payload?.emotion || "")}${e.payload?.gesture ? " + " + String(e.payload.gesture) : ""}`
        : e.kind.startsWith("tool.")
          ? String(e.payload?.name || "")
          : e.kind === "speech.ready"
            ? `chunk #${String(e.payload?.index ?? 0)}`
            : e.kind === "text.delta"
              ? `+${String(e.payload?.text || "").length} chars`
              : e.turn_id.slice(0, 8);
    if (isLive || e.sequence > cursor) {
      lastSyncEvent = `${isLive ? "⚡ WS" : "↻ Replay"} · ${e.kind}${detail ? " (" + detail + ")" : ""}`;
      syncPulse = true;
      if (syncPulseTimer) clearTimeout(syncPulseTimer);
      syncPulseTimer = setTimeout(() => (syncPulse = false), 420);
      if (e.kind !== "text.delta") {
        syncFeed = [
          { seq: e.sequence, kind: e.kind, via: isLive ? "WS" : "REPLAY", detail, at: stamp },
          ...syncFeed,
        ].slice(0, 12);
      }
    }

    if (e.sequence <= cursor) return;

    const t: Turn = turnsMap.get(e.turn_id) || {
      id: e.turn_id,
      text: "",
      answer: "",
      status: "running",
    };
    if (e.kind === "turn.started") {
      t.text = (e.payload.text as string) || t.text;
      t.status = "running";
      active = t.id;
    }
    if (e.kind === "speech.ready" && e.payload.index === 0) {
      getVoice()?.complete(e.turn_id);
    }
    if (e.kind === "text.delta") {
      t.answer += (e.payload.text as string) || "";
    }
    if (e.kind.startsWith("turn.") && e.kind !== "turn.started") {
      t.status = e.kind.slice(5);
      if (typeof e.payload.text === "string") t.answer = e.payload.text;
      if (active === t.id) active = null;
      addActivity("Turn " + t.status);
      if (["cancelled", "failed", "interrupted"].includes(t.status)) {
        getVoice()?.cancel(t.id);
        if (t.status === "failed" || t.status === "interrupted") {
          pip.onTurnSorry();
        }
      }
    }
    if (e.kind.startsWith("tool.")) {
      addActivity(`${e.kind.replace(".", " · ")} · ${String(e.payload.name || "")}`);
      if (e.kind === "tool.completed") {
        loadMemory().catch((err) => showNotice(err.message));
        loadSettings().catch((err) => showNotice(err.message));
      }
    }
    turnsMap.set(t.id, t);
    cursor = e.sequence;
    liveSeq = e.sequence;
    while (turnsMap.size > 200) {
      const firstKey = [...turnsMap.keys()].sort()[0];
      if (firstKey) turnsMap.delete(firstKey);
    }
  }

  async function loadHistory(): Promise<void> {
    const snap = await call("conversation", { type: "snapshot" });
    turnsMap.clear();
    for (const t of snap.turns as Turn[]) turnsMap.set(t.id, t);
    cursor = snap.last_sequence || 0;
    liveSeq = cursor;
    oldest = snap.turns.at(-1)?.id || "";
    for (const t of snap.turns as Turn[]) {
      if (t.speech_ready) getVoice()?.complete(t.id);
    }
    active =
      (snap.turns as Turn[]).find((t) =>
        ["queued", "running"].includes(t.status),
      )?.id || null;
    syncTurns();
  }

  async function loadMemory(): Promise<void> {
    const facts = await call("memory", { type: "snapshot" });
    memories = Array.isArray(facts) ? facts : [];
  }

  async function loadPersonaVersions(name: string): Promise<void> {
    if (!name) {
      personaVersionsList = [];
      selectedPersonaVersion = "";
      return;
    }
    const profile = await call("conversation", {
      type: "get_persona",
      name,
      version: 0,
    });
    personaVersionsList = profile.versions || [];
    selectedPersonaVersion = personaVersionsList[0]
      ? String(personaVersionsList[0].version)
      : "";
  }

  async function loadSettings(): Promise<void> {
    if (!bot) return;
    const [v, c, profiles, prompt] = await Promise.all([
      call("conversation", { type: "get_voice_config" }),
      call("conversation", { type: "get_context_config" }),
      call("conversation", { type: "list_personas" }),
      call("conversation", { type: "get_system_prompt" }),
    ]);
    activePrompt = prompt.prompt;
    promptRevision = prompt.revision;
    activePromptRevision = `Prompt revision ${prompt.revision} · Voice revision ${v.revision} · Location revision ${c.revision}`;
    activeContextJson = JSON.stringify(c, null, 2);

    personas = profiles || [];
    selectedPersona = personas[0]?.name || "";
    await loadPersonaVersions(selectedPersona);

    voiceSettingsJson = JSON.stringify(v.config, null, 2);
    savedVoiceText = `${v.name} · revision ${v.revision}`;
    voiceDirection = v.config?.delivery || "";
    voiceChoices = v.choices || [];
    selectedVoice = v.config?.voice || voiceChoices[0]?.key || "";

    const cfg = c.config || {};
    robotContextText = `${cfg.location || "Location not set"} · ${cfg.timezone || "UTC"} · revision ${c.revision}`;
  }

  async function refreshState(): Promise<void> {
    const s = await api("/lab/api/state");
    csrf = s.csrf;
    demoMode = Boolean(s.demo);
    demoTurnsRemaining =
      typeof s.demo_turns_remaining === "number" ? s.demo_turns_remaining : null;
    if (demoMode) deckTab = "face";
    loggedIn = true;
    await tick();
    bindVoiceBridge();
    speechModel = s.speech_model || null;
    getVoice()?.configure(s.speech_model);

    modelLabel =
      s.provider +
      " / " +
      s.model +
      (s.reasoning_effort ? " · " + s.reasoning_effort + " reasoning" : "");
    connectionLabel = "Lab connected";

    if (s.bot) {
      const changed = bot !== s.bot.bot_id;
      bot = s.bot.bot_id;
      owned = Boolean(s.bot.owner);
      ownerLabel = owned ? "Registered" : "Device connected · unclaimed";
      claimCode = s.bot.confirm_code || "";
      if (!voiceBusy) {
        faceStatus = !s.oidc_configured
          ? "Online · configure OIDC to test owner registration"
          : owned
            ? "I'm here."
            : "Online · ready to register";
      }
      if (owned) {
        claimQrSrc = "";
        pip.clearEyeQr("claim");
      } else if (claimCode && claimQrSrc) {
        pip.showEyeQr(claimQrSrc, null, "SCAN TO CLAIM", claimCode, "claim");
      }
      pip.setConnectionState({
        connected: true,
        owned,
        confirming: Boolean(claimCode),
      });

      const bundle = (s.rivet || null) as RivetBundle | null;
      rivet.connect(bundle, bot, (ev, live) => {
        applyEvent(ev, live);
        syncTurns();
      });

      if (changed) {
        const pending = JSON.parse(
          sessionStorage.getItem("buddy-pending:" + bot) || "null",
        );
        if (pending) messageText = pending.text;
        await loadHistory();
        await loadMemory();
        await loadSettings();
        addActivity("Connected to durable robot actors");
      }
    } else {
      pip.setConnectionState({ connected: false, owned: false, confirming: false });
    }
  }

  async function poll(): Promise<void> {
    if (polling || !bot || document.hidden) return;
    polling = true;
    try {
      for (let i = 0; i < 8; i++) {
        const events = (await call("conversation", {
          type: "replay",
          after: cursor,
        })) as OutputEvent[];
        if (!events.length) break;
        for (const e of events) if (e.sequence > cursor) applyEvent(e, false);
      }
      syncTurns();
      connectionLabel = "Connected · durable replay";
    } catch (err) {
      if ((err as { status?: number })?.status === 401) {
        handleSessionExpired();
        return;
      }
      getVoice()?.disconnected();
      connectionLabel = "Reconnecting…";
    } finally {
      polling = false;
    }
  }

  function bindVoiceBridge(): void {
    getVoice()?.bind?.({
      getCsrf: () => csrf,
      getActive: () => active,
      getTurns: () => turnsMap,
      controls: () => {
        voiceBusy = Boolean(getVoice()?.busy);
        pip.setThinking(Boolean(active) && !voiceBusy);
      },
      activity: (m: string) => addActivity(m),
      notice: (m: string) => showNotice(m),
      call: (target: string, command: Record<string, unknown>) =>
        call(target, command),
      poll: () => poll(),
      onSpeaking: (speaking: boolean, statusText: string) => {
        voiceBusy = speaking;
        pip.setSpeaking(speaking);
        if (speaking) faceStatus = statusText;
      },
    });
  }

  async function handleLogin(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    try {
      await api("/lab/api/login", { token: operatorToken });
      operatorToken = "";
      await refreshState();
      addActivity("Operator authenticated");
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function startDemoSession(code: string, withVoice = true): Promise<void> {
    const clean = code.trim();
    if (!clean || startingDemo) return;
    startingDemo = true;
    // Unlock Web Audio synchronously inside the user's click gesture so Pip's
    // instant spoken greeting plays automatically in Dia, Chrome, and Safari!
    if (withVoice) {
      getVoice()?.prepare?.().catch(() => {});
    }
    try {
      await api("/lab/api/demo", { invite: clean });
      inviteParam = "";
      inviteInput = "";
      if (window.location.search.includes("invite=")) {
        window.history.replaceState({}, "", "/lab");
      }
      await refreshState();
      await tick();
      if (withVoice && speechModel) {
        const cb = document.getElementById("voice-enabled") as HTMLInputElement | null;
        if (cb && !cb.disabled && !cb.checked) {
          cb.checked = true;
          cb.dispatchEvent(new Event("change"));
        }
      }
      pip.setAsleep(false);
      pip.applyCue({ emotion: "happy", intensity: 0.95, gesture: "ear_wiggle" });
      addActivity("Virtual Pip demo session started");
      // Kick off an immediate spoken greeting when this isolated Pip has no history yet!
      if (turnsMap.size === 0 && !active) {
        await submitMessage(DEMO_KICKOFF_PROMPT, false);
      }
    } catch (err) {
      showNotice(
        (err as { status?: number })?.status === 401
          ? "That invite code didn’t match. Double-check the link from Brittian."
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      startingDemo = false;
    }
  }

  async function handleLogout(): Promise<void> {
    getVoice()?.stop();
    rivet.disconnect();
    try {
      await api("/lab/api/logout", {});
    } finally {
      identity = null;
      location.reload();
    }
  }

  async function handleIdentityFile(e: Event): Promise<void> {
    try {
      const input = e.currentTarget as HTMLInputElement;
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 8192) throw new Error("Identity file is too large.");
      const value = JSON.parse(await file.text());
      if (!value.certificate || !value.private_key)
        throw new Error("Choose a provisioned device identity JSON file.");
      identity = value;
      identityStatus = `Identity loaded in memory · ${value.certificate.device_id}`;
    } catch (err) {
      identity = null;
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  function decodeB64Url(s: string): Uint8Array {
    return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
      c.charCodeAt(0),
    );
  }

  function encodeB64Url(a: ArrayBuffer): string {
    let s = "";
    for (const b of new Uint8Array(a)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function handleEnroll(): Promise<void> {
    if (!identity) return;
    enrolling = true;
    try {
      const seed = decodeB64Url(identity.private_key);
      if (seed.length !== 32) throw new Error("Invalid device private key.");
      const prefix = Uint8Array.from([
        48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32,
      ]);
      const pkcs8 = new Uint8Array(48);
      pkcs8.set(prefix);
      pkcs8.set(seed, 16);
      const key = await crypto.subtle.importKey(
        "pkcs8",
        pkcs8,
        { name: "Ed25519" },
        false,
        ["sign"],
      );
      const response = await api("/v1/challenge", identity.certificate);
      const proof = encodeB64Url(
        await crypto.subtle.sign(
          "Ed25519",
          key,
          new TextEncoder().encode(response.challenge),
        ),
      );
      const result = (await api("/lab/api/enroll", {
        certificate: identity.certificate,
        challenge: response.challenge,
        proof,
      })) as RivetBundle;
      addActivity(
        bot === result.bot_id
          ? "Reconnected to the same robot"
          : "First-boot enrollment complete",
      );
      await refreshState();
      pip.applyCue({ emotion: "happy", intensity: 0.85, gesture: "ear_wiggle" });
      enrollLabel = "Reconnect same robot";
    } catch (err) {
      showNotice(
        `${err instanceof Error ? err.message : String(err)} Use a current browser on HTTPS or localhost.`,
      );
    } finally {
      enrolling = false;
    }
  }

  async function handleClaim(): Promise<void> {
    try {
      const c = await call("bot", { type: "begin_claim" });
      claimQrSrc = "data:image/svg+xml;base64," + btoa(c.qr);
      claimUrl = c.url;
      pip.showEyeQr(
        claimQrSrc,
        null,
        "SCAN TO CLAIM",
        claimCode || "SIGN IN",
        "claim",
      );
      addActivity("Registration QR ready · projected onto Pip’s 3D eyes");
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleConfirm(): Promise<void> {
    try {
      await call("bot", { type: "confirm_claim", code: claimCode });
      pip.clearEyeQr("claim");
      pip.applyCue({ emotion: "love", intensity: 0.9, gesture: "nod" });
      await refreshState();
      addActivity("Ownership confirmed on virtual Pip");
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  function openRobotSetup(focusPicker = false): void {
    deckTab = "setup";
    tick().then(() => {
      const input = document.getElementById("identity-file") as HTMLInputElement | null;
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (focusPicker) input?.click();
    });
  }

  function handleVoiceGesture(): void {
    const v = getVoice();
    if (!v) return;
    v.prepare?.().catch(() => {});
    if (speechModel && !v.enabled) {
      const cb = document.getElementById("voice-enabled") as HTMLInputElement | null;
      if (cb && !cb.disabled && !cb.checked) {
        cb.checked = true;
        cb.dispatchEvent(new Event("change"));
      }
    }
  }

  async function submitMessage(textOverride?: string, fromVoice = false): Promise<void> {
    if (!bot) {
      deckTab = "setup";
      showNotice("Load your device.identity.json and click Connect robot in Connect Robot first.");
      return;
    }
    if (active) return;
    const text = (textOverride ?? messageText).trim();
    if (!text) return;
    if (getVoice()?.enabled) {
      getVoice().stop();
      if (fromVoice) {
        // Never block voice submission on Safari AudioContext.resume() outside a click gesture
        await Promise.race([
          getVoice().prepare().catch(() => {}),
          new Promise((r) => setTimeout(r, 250)),
        ]);
      } else {
        await getVoice().prepare().catch(() => {});
      }
    }
    const key = "buddy-pending:" + bot;
    let pending: { request_id: string; text: string } | null = null;
    try {
      pending = JSON.parse(sessionStorage.getItem(key) || "null");
      if (pending && pending.text !== text) {
        throw new Error(
          "An earlier send is unconfirmed. Retry its original message before sending a new one.",
        );
      }
      pending ||= { request_id: crypto.randomUUID(), text };
      sessionStorage.setItem(key, JSON.stringify(pending));
      sending = true;
      const result = await call("conversation", { type: "submit", ...pending });
      sessionStorage.removeItem(key);
      if (!result.duplicate) getVoice()?.watch(result.turn_id);
      turnsMap.set(result.turn_id, {
        id: result.turn_id,
        text,
        answer: turnsMap.get(result.turn_id)?.answer || "",
        status: "queued",
      });
      active = result.turn_id;
      messageText = "";
      await loadHistory();
      if (turnsMap.get(result.turn_id)?.status === "completed") {
        getVoice()?.complete(result.turn_id);
      }
      await poll();
    } catch (err) {
      if ((err as { status?: number })?.status === 401) {
        sessionStorage.removeItem(key);
        handleSessionExpired();
        return;
      }
      showNotice(
        `${err instanceof Error ? err.message : String(err)} Retry Send to use the same request ID.`,
      );
    } finally {
      sending = false;
    }
  }

  async function handleCancel(): Promise<void> {
    getVoice()?.stop();
    if (!active) return;
    try {
      await call("conversation", { type: "cancel", turn_id: active });
      await poll();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleOlder(): Promise<void> {
    try {
      const page = (await call("conversation", {
        type: "history",
        before: oldest,
      })) as Turn[];
      for (const t of page) turnsMap.set(t.id, t);
      oldest = page.at(-1)?.id || "";
      syncTurns();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleForget(key: string): Promise<void> {
    try {
      await call("memory", { type: "forget", key });
      await loadMemory();
      addActivity("Forgot a saved fact");
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleInspectPersona(): Promise<void> {
    if (!bot) return showNotice("Connect a robot first.");
    try {
      const [current, versions] = await Promise.all([
        call("conversation", { type: "get_system_prompt" }),
        call("conversation", { type: "system_prompt_history" }),
      ]);
      personaVersionHeader = `Current revision ${current.revision} · stored in this robot’s Conversation actor`;
      promptRevisions = versions || [];
      selectedPromptRevision = promptRevisions[0]
        ? String(promptRevisions[0].revision)
        : "";
      updateInspectedPrompt(current.prompt);
      personaDialogEl?.showModal();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    }
  }

  function updateInspectedPrompt(fallback = ""): void {
    const found = promptRevisions.find(
      (v) => String(v.revision) === selectedPromptRevision,
    );
    inspectedPromptText = found?.prompt || fallback;
    inspectedPromptReason = found?.reason || "";
  }

  async function handleSavePrompt(): Promise<void> {
    const prompt = promptDraft.trim();
    if (!prompt) return showNotice("The prompt cannot be empty.");
    savingPrompt = true;
    try {
      await call("conversation", {
        type: "set_system_prompt",
        expected_revision: promptRevision,
        prompt,
        reason: "Edited in the lab",
      });
      editingPrompt = false;
      await loadSettings();
      showNotice("Prompt saved. It applies from the next message.");
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    } finally {
      savingPrompt = false;
    }
  }

  function handleRequestVoice(): void {
    if (!bot) return showNotice("Connect a robot first.");
    const name =
      voiceChoices.find((c) => c.key === selectedVoice)?.name || selectedVoice;
    messageText = `Please switch your voice to ${name} and keep your current delivery style.`;
  }

  function handleRequestPersona(): void {
    if (!bot) return showNotice("Connect a robot first.");
    messageText = `Please switch to my saved persona ${selectedPersona} version ${selectedPersonaVersion}. Use its saved voice settings too.`;
  }

  // Wire voice-input callbacks into PipEngine
  pip.onSubmitUtterance = (spokenText) => {
    if (!bot) {
      deckTab = "setup";
      showNotice("Connect your robot identity first to talk to Pip.");
      return;
    }
    submitMessage(spokenText, true);
  };
  pip.onBargeIn = () => {
    handleCancel();
  };
  pip.onMicError = (msg) => {
    showNotice(msg);
  };
  pip.onTranscribeAudio = async (wav: Blob): Promise<string> => {
    const r = await fetch("/lab/api/transcribe", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "audio/wav",
        "x-buddy-csrf": csrf,
      },
      body: wav,
    });
    if (r.status === 401) {
      handleSessionExpired();
      throw new Error("Session expired. Sign in again.");
    }
    if (!r.ok) {
      throw new Error(`Transcription error (HTTP ${r.status}).`);
    }
    const data = await r.json();
    return typeof data?.text === "string" ? data.text.trim() : "";
  };

  let fastTimer: ReturnType<typeof setInterval> | null = null;
  let slowTimer: ReturnType<typeof setInterval> | null = null;
  let stateTimer: ReturnType<typeof setInterval> | null = null;

  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = (params.get("invite") || "").trim();
    if (inv) {
      inviteParam = inv;
      inviteInput = inv;
    }
    fetch("/lab/api/info", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.demo_enabled === "boolean") {
          demoEnabled = d.demo_enabled;
        }
      })
      .catch(() => {});
    refreshState().catch(() => {});
    fastTimer = setInterval(() => {
      if (active) poll();
    }, 200);
    slowTimer = setInterval(() => {
      poll();
    }, 1000);
    stateTimer = setInterval(() => {
      if (csrf && !document.hidden) {
        refreshState().catch((err) => {
          if ((err as { status?: number })?.status === 401) {
            handleSessionExpired();
            return;
          }
          getVoice()?.disconnected();
          connectionLabel = "Session unavailable";
        });
      }
    }, 5000);
  });

  onDestroy(() => {
    rivet.disconnect();
    if (fastTimer) clearInterval(fastTimer);
    if (slowTimer) clearInterval(slowTimer);
    if (stateTimer) clearInterval(stateTimer);
  });
</script>

<header>
  <a class="brand" href="/lab">
    <span class="bot-icon">◉ ◉</span> Robot Buddy
    <span class="tag">VIRTUAL PIP · SVELTE + THRELTE</span>
  </a>
  <div class="header-right">
    {#if demoMode}
      <span class="demo-badge">
        Interactive Demo{demoTurnsRemaining !== null ? ` · ${demoTurnsRemaining} left` : ""}
      </span>
    {/if}
    {#if bot}
      <span
        class="rt-badge"
        class:rt-live={rivet.isConnected}
        title="Real-time transport via @rivetkit/svelte"
      >
        {rivet.transport === "websocket"
          ? rivet.isConnected
            ? "⚡ Rivet WS Live"
            : `Rivet WS · ${rivet.status}`
          : rivet.transport === "sse"
            ? "SSE Live"
            : "Durable Replay"}
      </span>
    {/if}
    <span id="connection" class="status">{connectionLabel}</span>
    <button id="logout" class="quiet" hidden={!loggedIn} onclick={handleLogout}>
      Sign out
    </button>
  </div>
</header>

<main>
  <section id="login-panel" class="welcome" class:welcome-hero={Boolean(inviteParam)} hidden={loggedIn}>
    {#if inviteParam}
      <div class="demo-splash">
        <div class="demo-splash-stage">
          {#if !loggedIn}
            <PipCanvas {pip} />
          {/if}
        </div>
        <div class="demo-splash-copy">
          <p class="eyebrow">REAL-TIME 3D DESK ROBOT</p>
          <h1>Meet Pip.</h1>
          <p class="intro">
            You’ve been invited to your own live, interactive 3D Virtual Pip.
            Talk with your mic, hear Pip talk back, move its 3-axis neck &amp;
            orange ears, trigger dances, and test camera tracking — all in real time.
          </p>
          <div class="demo-splash-actions">
            <button
              id="wake-demo-btn"
              type="button"
              class="wake-cta"
              disabled={startingDemo}
              onclick={() => startDemoSession(inviteParam, true)}
            >
              {startingDemo ? "Waking Pip up…" : "⚡ Tap to wake Pip (with voice) →"}
            </button>
            <button
              type="button"
              class="quiet"
              disabled={startingDemo}
              onclick={() => startDemoSession(inviteParam, false)}
            >
              Start quietly (text only)
            </button>
          </div>
          <p class="hint">
            One tap unlocks browser audio so Pip can greet you out loud immediately.
          </p>
        </div>
      </div>
    {:else}
      <p class="eyebrow">REAL-TIME 3D VIRTUAL ROBOT</p>
      <h1>Meet Virtual Pip —<br />right in your browser.</h1>
      <p class="intro">
        Connect a virtual Pip backed by real Rivet actors via
        <code>@rivetkit/svelte</code> and rendered in 3D with Threlte. Control its
        3-joint neck, animated LCD eyes, articulated orange ears, 12-LED chest
        ring, mic, and camera vision in real time.
      </p>
      {#if demoEnabled}
        <form
          id="demo-invite-form"
          class="demo-invite-card"
          onsubmit={(e) => {
            e.preventDefault();
            startDemoSession(inviteInput, true);
          }}
        >
          <label for="demo-invite-input">Friend invite code (instant 3D demo)</label>
          <div class="inline">
            <input
              id="demo-invite-input"
              type="text"
              autocomplete="off"
              placeholder="Enter invite code…"
              bind:value={inviteInput}
            />
            <button type="submit" disabled={startingDemo || !inviteInput.trim()}>
              {startingDemo ? "Waking Pip…" : "⚡ Wake up Pip →"}
            </button>
          </div>
        </form>
      {/if}
    {/if}

    <div class="operator-login-wrap" hidden={Boolean(inviteParam) && !showOperatorForm}>
      <form id="login-form" onsubmit={handleLogin}>
        <label for="operator-token">Operator access token</label>
        <div class="inline">
          <input
            id="operator-token"
            type="password"
            required
            minlength="32"
            autocomplete="off"
            placeholder="BUDDY_LAB_TOKEN"
            bind:value={operatorToken}
          />
          <button type="submit">Open operator lab →</button>
        </div>
      </form>
      <p class="hint">
        The lab is an operator tool. Device private keys stay in this browser’s
        memory. No cloud credentials are entered here.
      </p>
    </div>
    {#if inviteParam && !showOperatorForm}
      <button
        type="button"
        class="quiet operator-toggle-link"
        onclick={() => (showOperatorForm = true)}
      >
        Operator sign-in
      </button>
    {/if}
  </section>

  <section id="workspace" hidden={!loggedIn}>
    <div class="title-row" class:demo-title-row={demoMode}>
      <div>
        <p class="eyebrow">
          {demoMode ? "VIRTUAL PIP · LIVE INTERACTIVE 3D ROBOT" : "VIRTUAL PIP · FULL HARDWARE SIMULATOR"}
        </p>
        <h1>{demoMode ? "Talk to Pip & control every joint live." : "Real-time interactive desk robot."}</h1>
      </div>
      <span id="model" class="model" hidden={demoMode}>{modelLabel}</span>
    </div>

    <div class="layout" class:demo-layout={demoMode}>
      <!-- Left Column: Threlte 3D Virtual Pip Stage + Hardware Simulator Deck -->
      <section class="pip-column">
        <div class="panel pip-stage-panel">
          <div class="stage-topbar">
            <div class="stage-badges">
              <span id="hud-mood" class="pill pill-mood" data-mood={pip.mood}>
                {pip.mood.replace("_", " ")}
              </span>
              <span id="hud-emotion" class="pill">{pip.activeEmotion}</span>
              <span id="hud-torque" class="pill">
                {pip.neckArmed ? "Armed" : "Released"}
              </span>
              <span id="hud-person" class="pill">
                {pip.recognizedPerson || "No face"}
              </span>
            </div>
            <div class="stage-actions">
              <select
                id="pip-colorway"
                aria-label="Shell colorway"
                bind:value={pip.colorway}
              >
                {#each Object.values(COLORWAYS) as cw (cw.id)}
                  <option value={cw.id as ColorwayId}>{cw.label}</option>
                {/each}
              </select>
              <label class="mini-check">
                <input
                  id="pip-antenna-toggle"
                  type="checkbox"
                  bind:checked={pip.showAntenna}
                />
                Antenna
              </label>
              <button
                id="pip-reset-cam"
                type="button"
                class="quiet mini-btn"
                onclick={() => pip.resetCamera()}
              >
                Reset view
              </button>
            </div>
          </div>

          <div class="face pip-stage-wrap" data-speaking={String(voiceBusy)}>
            {#if loggedIn}
              <PipCanvas {pip} />
            {/if}
            <div class="stage-telemetry">
              <span>Y <strong id="hud-yaw">{pip.hudYaw}°</strong></span>
              <span>P <strong id="hud-pitch">{pip.hudPitch}°</strong></span>
              <span>R <strong id="hud-roll">{pip.hudRoll}°</strong></span>
              <span>Ears <strong id="hud-ear">{pip.hudEar}°</strong></span>
            </div>
            <div class="stage-status-bar">
              <p id="face-status">{pip.listening || pip.transcribing ? pip.micStatus : faceStatus}</p>
              <strong id="claim-code">{claimCode}</strong>
            </div>
          </div>

          {#if bot}
            <div class="sync-strip" class:sync-pulse={syncPulse}>
              <div class="sync-strip-top">
                <span class="sync-dot" class:live={rivet.isConnected}></span>
                <span class="sync-label">
                  <strong>Rivet Actor Sync</strong> ·
                  <code>{bot.slice(0, 14)}</code> ·
                  seq <strong>#{liveSeq}</strong> ·
                  <strong>{memories.length}</strong> {memories.length === 1 ? "memory" : "memories"}
                </span>
                <span class="sync-latest">{lastSyncEvent}</span>
              </div>
              {#if syncFeed.length > 0}
                <details class="sync-details">
                  <summary>Live server → client sync stream ({syncFeed.length})</summary>
                  <ul class="sync-feed-list">
                    {#each syncFeed as row, idx (idx)}
                      <li>
                        <span class="sync-via" class:ws={row.via === "WS"}>{row.via}</span>
                        <code>#{row.seq}</code>
                        <strong>{row.kind}</strong>
                        <span class="hint">{row.detail}</span>
                        <span class="sync-time">{row.at}</span>
                      </li>
                    {/each}
                  </ul>
                </details>
              {/if}
            </div>
          {/if}

          <HardwareDeck
            {pip}
            botId={bot}
            {ownerLabel}
            {identityStatus}
            identityReady={Boolean(identity) && !enrolling}
            {enrollLabel}
            {claimUrl}
            {claimQrSrc}
            {claimCode}
            {owned}
            {demoMode}
            bind:activeTab={deckTab}
            onIdentityFile={handleIdentityFile}
            onEnroll={handleEnroll}
            onClaim={handleClaim}
            onConfirm={handleConfirm}
            onRequireConnect={() =>
              showNotice("Load your device.identity.json and click Connect robot to talk to Pip.")
            }
            onVoiceGesture={handleVoiceGesture}
          />
        </div>
      </section>

      <!-- Center Column: Conversation & Editable Persona -->
      <div class="conversation-column">
        <section class="panel chat-panel">
          <div class="panel-heading">
            <div>
              <h2>Conversation</h2>
              <p class="hint">
                Same Rig harness · live @rivetkit/svelte WebSocket · durable replay
              </p>
            </div>
            <button
              id="older"
              class="quiet"
              disabled={!bot || !oldest}
              onclick={handleOlder}
            >
              Load earlier
            </button>
          </div>
          <div
            bind:this={messagesEl}
            id="messages"
            class="messages"
            role="log"
            aria-live="polite"
          >
            {#if turnsList.length === 0}
              <div class="empty">
                <span>✦</span>
                <h3>{bot ? "Talk to Virtual Pip." : "Step 1: Connect your robot identity"}</h3>
                {#if bot}
                  <p>
                    Type a message below or click <strong>🎙 Hey Pip / Talk</strong> to speak.
                  </p>
                {:else}
                  <p>
                    Choose your provisioned <code>device.identity.json</code> file and click
                    <strong>Connect robot</strong> to unlock live chat and voice.
                  </p>
                  <button
                    type="button"
                    class="connect-cta"
                    onclick={() => openRobotSetup(true)}
                  >
                    Load device.identity.json →
                  </button>
                {/if}
              </div>
            {:else}
              {#each turnsList as t (t.id)}
                {#if t.text}
                  <article class="bubble user">
                    <span class="who">{t.text === DEMO_KICKOFF_PROMPT ? "Session" : "You"}</span>
                    <span>{t.text === DEMO_KICKOFF_PROMPT ? "Woke up Pip ✨" : t.text}</span>
                  </article>
                {/if}
                <article class="bubble assistant">
                  <span class="who">Pip</span>
                  <span>
                    {t.answer ||
                      (t.status === "running" || t.status === "queued"
                        ? "Thinking…"
                        : "No response text")}
                  </span>
                  {#if !["running", "queued", "completed"].includes(t.status)}
                    <span class="state">{t.status}</span>
                  {/if}
                </article>
              {/each}
            {/if}
          </div>

          <div class="suggestions">
            <button
              type="button"
              onclick={() => {
                messageText =
                  "Do a happy victory dance and tell me one fun fact about robotics!";
              }}
            >
              Victory dance
            </button>
            <button
              type="button"
              onclick={() => {
                messageText = "Remember my favorite color is orange.";
              }}
            >
              Remember a fact
            </button>
            <button
              type="button"
              onclick={() => {
                messageText =
                  "Act surprised and curious, then ask me a short riddle.";
              }}
            >
              Expressive riddle
            </button>
            <button
              type="button"
              onclick={() => {
                messageText =
                  "Set your timezone to America/New_York. What time is it?";
              }}
            >
              Set timezone
            </button>
          </div>

          {#if !bot}
            <div class="connect-banner">
              <span>
                <strong>Robot not connected yet.</strong> Load <code>device.identity.json</code> in
                <strong>● Connect Robot</strong> (left panel) and click <strong>Connect robot</strong>.
              </span>
              <button
                type="button"
                class="secondary"
                onclick={() => openRobotSetup(true)}
              >
                Choose file
              </button>
            </div>
          {/if}

          <form
            id="chat-form"
            class="composer"
            onsubmit={(e) => {
              e.preventDefault();
              submitMessage();
            }}
          >
            <label class="sr-only" for="message">Message your robot</label>
            <textarea
              id="message"
              rows="2"
              disabled={!bot}
              placeholder="Say something to Pip…"
              bind:value={messageText}
              onkeydown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submitMessage();
                }
              }}
            ></textarea>
            <div class="composer-actions">
              <span id="turn-status" class="hint">{turnStatusText}</span>
              <div>
                <button
                  id="cancel"
                  type="button"
                  class="secondary"
                  hidden={!active && !voiceBusy}
                  onclick={handleCancel}
                >
                  Stop
                </button>
                <button id="send" type="submit" disabled={!bot || !!active || sending}>
                  Send →
                </button>
              </div>
            </div>
          </form>
        </section>

        <section class="panel prompt-panel" hidden={demoMode}>
          <div class="panel-heading">
            <div>
              <h2>Current robot prompt</h2>
              <p id="active-prompt-revision" class="hint">
                {activePromptRevision}
              </p>
            </div>
            <button
              id="refresh-settings"
              class="quiet"
              onclick={() =>
                loadSettings().catch((e) => showNotice(e.message))}
            >
              Refresh
            </button>
          </div>
          <pre id="active-prompt" hidden={editingPrompt}>{activePrompt}</pre>
          <div id="prompt-editor" hidden={!editingPrompt}>
            <label for="prompt-edit">Edit the robot prompt</label>
            <textarea id="prompt-edit" rows="10" bind:value={promptDraft}></textarea>
            <div class="prompt-actions">
              <button
                id="save-prompt"
                disabled={savingPrompt}
                onclick={handleSavePrompt}
              >
                Save prompt
              </button>
              <button
                id="cancel-prompt"
                class="quiet"
                onclick={() => (editingPrompt = false)}
              >
                Cancel
              </button>
            </div>
          </div>
          <button
            id="edit-prompt"
            class="quiet"
            hidden={editingPrompt}
            onclick={() => {
              if (!bot || promptRevision === null)
                return showNotice("Connect a robot first.");
              promptDraft = activePrompt;
              editingPrompt = true;
            }}
          >
            Edit prompt
          </button>
          <details>
            <summary>Current date, time and location settings</summary>
            <pre id="active-context">{activeContextJson}</pre>
          </details>
        </section>
      </div>

      <!-- Right Column: Voice Output, Memory & Activity Inspector -->
      <aside class="inspector" class:demo-inspector={demoMode}>
        <section class="panel voice-panel">
          <div class="panel-heading">
            <h2>Robot voice</h2>
            <span class="live-dot"></span>
          </div>
          <div class="voice-controls">
            <div hidden={demoMode}>
              <p id="speech-model" class="hint">Loading speech settings…</p>
              <p id="saved-voice" class="hint">{savedVoiceText}</p>
              <details>
                <summary>Delivery direction</summary>
                <p id="voice-direction" class="hint">{voiceDirection}</p>
              </details>
              <select
                id="voice-choice"
                aria-label="Voice choice"
                bind:value={selectedVoice}
              >
                {#each voiceChoices as choice (choice.key)}
                  <option value={choice.key}>{choice.name}</option>
                {/each}
              </select>
              <button
                id="request-voice"
                class="quiet"
                onclick={handleRequestVoice}
              >
                Ask Buddy to use this voice
              </button>
              <details>
                <summary>Voice synthesis settings</summary>
                <pre id="voice-settings">{voiceSettingsJson}</pre>
              </details>
              <select
                id="persona-choice"
                aria-label="Saved persona"
                bind:value={selectedPersona}
                onchange={() =>
                  loadPersonaVersions(selectedPersona).catch((e) =>
                    showNotice(e.message),
                  )}
              >
                {#each personas as profile (profile.name)}
                  <option value={profile.name}>
                    {profile.name} · v{profile.latest_version}
                  </option>
                {/each}
              </select>
              <select
                id="persona-saved-version"
                aria-label="Saved persona version"
                bind:value={selectedPersonaVersion}
              >
                {#each personaVersionsList as v (v.version)}
                  <option value={String(v.version)}>
                    Version {v.version} · {v.reason}
                  </option>
                {/each}
              </select>
              <button
                id="request-persona"
                class="quiet"
                onclick={handleRequestPersona}
              >
                Ask Buddy to switch persona
              </button>
              <p id="robot-context" class="hint">{robotContextText}</p>
            </div>
            <label class="voice-toggle">
              <input id="voice-enabled" type="checkbox" /> Speak new replies
            </label>
            <p id="voice-status" role="status">Voice off</p>
            <div class="voice-buttons">
              <button id="voice-replay" class="secondary">
                Replay last answer
              </button>
              <button id="voice-stop" class="quiet">Stop voice</button>
            </div>
            <dl hidden={demoMode}>
              <dt>First audio from speech request</dt>
              <dd id="first-audio">—</dd>
              <dt>Playback buffer</dt>
              <dd id="audio-buffer">0 ms</dd>
              <dt>Audio format</dt>
              <dd id="audio-format">Streaming PCM</dd>
            </dl>
          </div>
        </section>

        <section class="panel">
          <div class="panel-heading">
            <h2>Memory</h2>
            <button
              id="refresh-memory"
              class="quiet"
              disabled={!bot}
              onclick={() => loadMemory().catch((e) => showNotice(e.message))}
            >
              Refresh
            </button>
          </div>
          {#if demoMode}
            <p class="hint sync-memory-note">
              Durable Rivet Memory actor — tell Pip to remember something, then reload this page to see it stay synced!
            </p>
          {/if}
          <div id="memories" class="memory-list">
            {#if memories.length === 0}
              <p class="hint">
                No saved facts yet. Try “Remember my favorite color is orange.”
              </p>
            {:else}
              {#each memories as f (f.key)}
                <div class="memory-item">
                  <strong>{f.key}</strong>
                  <p>{f.value}</p>
                  <button
                    class="quiet"
                    onclick={() => handleForget(f.key)}
                  >
                    Forget
                  </button>
                </div>
              {/each}
            {/if}
          </div>
        </section>

        <section class="panel" hidden={demoMode}>
          <div class="panel-heading">
            <h2>Activity</h2>
            <button
              id="inspect-persona"
              class="quiet"
              onclick={handleInspectPersona}
            >
              Inspect persona
            </button>
          </div>
          <ol id="activity" class="activity">
            {#each activityLog as item, idx (idx)}
              <li>{item}</li>
            {/each}
          </ol>
        </section>
      </aside>
    </div>
  </section>

  <dialog bind:this={personaDialogEl} id="persona-dialog">
    <form method="dialog"><button class="quiet">Close</button></form>
    <p class="eyebrow">ACTOR-OWNED SYSTEM PROMPT</p>
    <h2>Buddy’s evolving persona</h2>
    <p id="persona-version" class="hint">{personaVersionHeader}</p>
    <label for="persona-revisions">Saved revision</label>
    <select
      id="persona-revisions"
      bind:value={selectedPromptRevision}
      onchange={() => updateInspectedPrompt()}
    >
      {#each promptRevisions as v (v.revision)}
        <option value={String(v.revision)}>Revision {v.revision}</option>
      {/each}
    </select>
    <p id="persona-reason" class="hint">{inspectedPromptReason}</p>
    <textarea
      id="persona-text"
      readonly
      rows="16"
      aria-label="System prompt"
      value={inspectedPromptText}
    ></textarea>
    <p class="hint">
      Buddy can rewrite this prompt through its tools. Changes apply when the
      spoken response begins. The last 16 revisions are retained. Authentication
      and audio delivery are enforced separately.
    </p>
  </dialog>

  <div id="notice" role="alert" hidden={!noticeMsg}>{noticeMsg}</div>
</main>

<footer>
  Robot Buddy · Virtual Pip Simulator
  <span>Rust · Rivet · Rig · Svelte 5 · Threlte · @rivetkit/svelte · Blender</span>
</footer>
