"use strict";
// Same PCM contract as the Linux player: one turn, bounded buffering, explicit cancellation.
// Works both standalone (tests/early-player.mjs) and bound to the Svelte 5 Virtual Pip app.
window.BuddyVoice = (() => {
  let context = null,
    analyser = null,
    analyserBuf = null,
    controller = null,
    generation = 0,
    nextTime = 0,
    busy = false,
    enabled = false,
    domBound = false;
  const sources = new Set(),
    watched = new Set(),
    played = new Set();
  let currentTurn = null;

  let hooks = {
    getCsrf: () => (typeof csrf !== "undefined" ? csrf : window.__BUDDY_CSRF || ""),
    getActive: () => (typeof active !== "undefined" ? active : window.__BUDDY_ACTIVE || null),
    getTurns: () => (typeof turns !== "undefined" ? turns : window.__BUDDY_TURNS || new Map()),
    controls: () => (typeof controls === "function" ? controls() : window.__BUDDY_CONTROLS?.()),
    activity: (m) => (typeof activity === "function" ? activity(m) : window.__BUDDY_ACTIVITY?.(m)),
    notice: (m) => (typeof notice === "function" ? notice(m) : window.__BUDDY_NOTICE?.(m)),
    call: (t, c) => (typeof call === "function" ? call(t, c) : window.__BUDDY_CALL?.(t, c)),
    poll: () => (typeof poll === "function" ? poll() : window.__BUDDY_POLL?.()),
    onSpeaking: (speaking, text) => window.__BUDDY_SPEAKING?.(speaking, text),
  };

  const el = (id) => document.getElementById(id);

  function status(text) {
    const voiceStatus = el("voice-status");
    if (voiceStatus) voiceStatus.textContent = text;
    const face = document.querySelector(".face");
    if (face) face.dataset.speaking = String(busy);
    const faceStatus = el("face-status");
    if (faceStatus) faceStatus.textContent = busy ? text : "I'm here.";
    hooks.onSpeaking?.(busy, text);
    hooks.controls?.();
  }

  async function prepare() {
    if (!context) {
      context = new AudioContext();
      if (typeof context.createAnalyser === "function") {
        analyser = context.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.6;
        analyser.connect(context.destination);
        analyserBuf = new Uint8Array(analyser.fftSize);
      }
    }
    await context.resume();
  }

  function audioLevel() {
    if (!busy || !analyser || !analyserBuf) return 0;
    analyser.getByteTimeDomainData(analyserBuf);
    let sum = 0;
    for (let i = 0; i < analyserBuf.length; i++) {
      const v = (analyserBuf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / analyserBuf.length) * 3.2);
  }

  function stop() {
    currentTurn = null;
    watched.clear();
    generation++;
    controller?.abort();
    controller = null;
    for (const source of sources) {
      try {
        source.stop();
      } catch {}
    }
    sources.clear();
    busy = false;
    nextTime = 0;
    const buf = el("audio-buffer");
    if (buf) buf.textContent = "0 ms";
    status("Voice stopped");
  }

  async function speak(turnId, stream = false) {
    stop();
    const firstAudioEl = el("first-audio");
    if (firstAudioEl) {
      firstAudioEl.textContent = "—";
      delete firstAudioEl.dataset.beforeCompletion;
    }
    currentTurn = turnId;
    const mine = generation;
    const started = performance.now();
    busy = true;
    status("Preparing voice…");
    const abort = new AbortController();
    controller = abort;
    try {
      await prepare();
      if (mine !== generation) return;
      const response = await fetch("/lab/api/speech", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-buddy-csrf": hooks.getCsrf(),
        },
        body: JSON.stringify({ turn_id: turnId, stream }),
        signal: abort.signal,
      });
      if (!response.ok)
        throw new Error("Speech unavailable. Check the speech model and key.");
      if (
        response.headers.get("x-audio-turn-id") !== turnId ||
        response.headers.get("x-audio-encoding") !== "pcm_s16le"
      )
        throw new Error("Unexpected audio contract.");
      const type = response.headers.get("content-type") || "",
        rate = Number(type.match(/rate=(\d+)/)?.[1]),
        channels = Number(type.match(/channels=(\d+)/)?.[1]);
      if (
        !type.startsWith("audio/pcm") ||
        rate < 8000 ||
        rate > 96000 ||
        ![1, 2].includes(channels)
      )
        throw new Error("Unsupported audio format.");
      const fmtEl = el("audio-format");
      if (fmtEl)
        fmtEl.textContent = `PCM 16-bit · ${rate / 1000} kHz · ${channels === 1 ? "mono" : "stereo"}`;
      const reader = response.body.getReader();
      let remainder = new Uint8Array(0),
        total = 0,
        first = true;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (mine !== generation) return;
        total += value.byteLength;
        if (total > 16 * 1024 * 1024)
          throw new Error("Audio exceeded its size budget.");
        const data = new Uint8Array(remainder.length + value.length);
        data.set(remainder);
        data.set(value, remainder.length);
        const frameBytes = channels * 2,
          usable = data.length - (data.length % frameBytes);
        remainder = data.slice(usable);
        for (let offset = 0; offset < usable; ) {
          while (nextTime - context.currentTime > 0.5) {
            if (mine !== generation) return;
            await new Promise((r) => setTimeout(r, 20));
          }
          if (mine !== generation) return;
          const frames = Math.min(2048, (usable - offset) / frameBytes),
            buffer = context.createBuffer(channels, frames, rate),
            view = new DataView(
              data.buffer,
              data.byteOffset + offset,
              frames * frameBytes,
            );
          for (let ch = 0; ch < channels; ch++) {
            const samples = buffer.getChannelData(ch);
            for (let i = 0; i < frames; i++)
              samples[i] = view.getInt16((i * channels + ch) * 2, true) / 32768;
          }
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(analyser || context.destination);
          sources.add(source);
          source.onended = () => {
            sources.delete(source);
            source.disconnect();
          };
          nextTime = Math.max(nextTime, context.currentTime + 0.04);
          source.start(nextTime);
          nextTime += frames / rate;
          offset += frames * frameBytes;
          if (first) {
            first = false;
            const isBefore = hooks.getActive() === turnId;
            if (firstAudioEl) {
              firstAudioEl.dataset.beforeCompletion = String(isBefore);
              firstAudioEl.textContent =
                ((performance.now() - started) / 1000).toFixed(2) + " s";
            }
            if (isBefore)
              hooks.activity?.("Speech began before the reply finished generating");
            status("Speaking…");
            hooks.activity?.("Voice playback started · " + turnId.slice(0, 8));
          }
          const bufEl = el("audio-buffer");
          if (bufEl)
            bufEl.textContent =
              Math.max(0, (nextTime - context.currentTime) * 1000).toFixed(0) +
              " ms";
        }
      }
      if (remainder.length || first)
        throw new Error("Incomplete or empty audio stream.");
      while (mine === generation && sources.size)
        await new Promise((r) => setTimeout(r, 30));
      if (mine === generation) {
        busy = false;
        controller = null;
        const bufEl = el("audio-buffer");
        if (bufEl) bufEl.textContent = "0 ms";
        status("Voice ready");
        hooks.activity?.("Speech finished");
      }
    } catch (e) {
      if (mine === generation) {
        stop();
        if (e.name !== "AbortError") {
          status("Voice error");
          hooks.notice?.(e.message);
        }
      }
    }
  }

  function complete(id) {
    if (enabled && watched.has(id) && !played.has(id)) {
      played.add(id);
      if (played.size > 200) played.delete(played.values().next().value);
      watched.delete(id);
      speak(id, true);
    }
  }

  function bindDom() {
    const enabledEl = el("voice-enabled");
    const stopEl = el("voice-stop");
    const replayEl = el("voice-replay");
    if (!enabledEl || !stopEl || !replayEl) return;
    if (domBound && enabledEl.dataset.voiceBound === "1") return;
    domBound = true;
    enabledEl.dataset.voiceBound = "1";

    enabledEl.onchange = async (e) => {
      enabled = e.target.checked;
      if (enabled) {
        try {
          await prepare();
          status("Voice enabled for new replies");
        } catch {
          enabled = false;
          e.target.checked = false;
          hooks.notice?.("Audio permission was not granted.");
        }
      } else stop();
    };
    stopEl.onclick = async () => {
      stop();
      const activeTurn = hooks.getActive();
      if (activeTurn) {
        try {
          await hooks.call?.("conversation", { type: "cancel", turn_id: activeTurn });
          await hooks.poll?.();
        } catch (e) {
          hooks.notice?.(e.message);
        }
      }
    };
    replayEl.onclick = async () => {
      const turnMap = hooks.getTurns();
      const turn = [...turnMap.values()]
        .filter((t) => t.status === "completed" && t.answer)
        .sort((a, b) => b.id.localeCompare(a.id))[0];
      if (!turn) return hooks.notice?.("Send a message first.");
      await prepare();
      speak(turn.id);
    };
  }

  bindDom();

  return {
    prepare,
    stop,
    complete,
    bind: (customHooks = {}) => {
      hooks = { ...hooks, ...customHooks };
      bindDom();
    },
    cancel: (id) => {
      if (currentTurn === id) stop();
    },
    watch: (id) => {
      watched.clear();
      watched.add(id);
    },
    // A lost connection ends automatic playback: a reply that completes while
    // disconnected is not spoken when catch-up events arrive. Replay still works.
    disconnected: () => watched.clear(),
    get busy() {
      return busy;
    },
    get enabled() {
      return enabled;
    },
    get level() {
      return audioLevel();
    },
    configure: (model) => {
      const mEl = el("speech-model");
      if (mEl) mEl.textContent = model || "Speech not configured";
      const enEl = el("voice-enabled");
      if (enEl) enEl.disabled = !model;
      const repEl = el("voice-replay");
      if (repEl) repEl.disabled = !model;
    },
  };
})();
