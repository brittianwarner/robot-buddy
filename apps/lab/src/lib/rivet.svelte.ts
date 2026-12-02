import {
  createClient,
  createReactiveConnection,
  type ReactiveConnection,
} from "@rivetkit/svelte";

export interface RivetBundle {
  bot_id: string;
  actor_id: string;
  conversation_actor_id: string;
  memory_actor_id: string;
  endpoint: string;
  namespace: string;
  gateway_token: string;
  session: string;
  expires: number;
}

export interface OutputEvent {
  sequence: number;
  turn_id: string;
  kind: string;
  payload: Record<string, unknown>;
}

/**
 * Real-time Rivet WebSocket controller built on `@rivetkit/svelte` (`createClient` +
 * `createReactiveConnection`) connecting directly to Robot Buddy's Rust Rivet
 * Conversation actor over WebSocket — the exact same transport the physical Pi 5 uses.
 */
export class PipRivetSession {
  status = $state<string>("idle");
  isConnected = $state(false);
  transport = $state<"websocket" | "sse" | "polling">("polling");
  lastError = $state<string | null>(null);

  private reactiveConn: ReactiveConnection | null = null;
  private sse: EventSource | null = null;
  private unsubEvent: (() => void) | null = null;
  private statusPoll: ReturnType<typeof setInterval> | null = null;
  private activeKey = "";

  connect(
    bundle: RivetBundle | null,
    botId: string | null,
    onEvent: (event: OutputEvent, live: boolean) => void,
  ): void {
    const key = bundle
      ? `ws:${bundle.conversation_actor_id}:${bundle.gateway_token.slice(0, 12)}`
      : botId
        ? `sse:${botId}`
        : "";
    if (key === this.activeKey) return;
    this.disconnect();
    this.activeKey = key;

    if (!botId) return;

    // 1. Primary path: Direct native Rivet WebSocket via @rivetkit/svelte
    if (bundle && bundle.endpoint && bundle.gateway_token && bundle.conversation_actor_id) {
      try {
        const client = createClient({
          endpoint: bundle.endpoint,
          namespace: bundle.namespace,
          token: bundle.gateway_token,
          disableMetadataLookup: true,
          devtools: false,
        } as Parameters<typeof createClient>[0]);

        const conversation = (
          client as unknown as {
            conversation: {
              getForId: (
                actorId: string,
                opts: { params: { session: string } },
              ) => { connect: () => ReturnType<ReactiveConnection["connect"]> };
            };
          }
        ).conversation.getForId(bundle.conversation_actor_id, {
          params: { session: bundle.session },
        });

        const reactive = createReactiveConnection(conversation);
        this.reactiveConn = reactive;

        this.unsubEvent = reactive.onEvent("output", (raw: unknown) => {
          const ev = raw as OutputEvent;
          if (ev && typeof ev.sequence === "number") {
            onEvent(ev, true);
          }
        });

        reactive.connect();
        this.transport = "websocket";

        this.statusPoll = setInterval(() => {
          if (!this.reactiveConn) return;
          this.status = this.reactiveConn.connStatus;
          this.isConnected = this.reactiveConn.isConnected;
          if (this.reactiveConn.error) {
            this.lastError = this.reactiveConn.error.message;
          }
        }, 250);
        return;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      }
    }

    // 2. Automatic fallback: authenticated SSE stream from server
    if (typeof EventSource === "function") {
      try {
        const es = new EventSource("/lab/api/events", { withCredentials: true });
        this.sse = es;
        this.transport = "sse";
        es.onopen = () => {
          this.status = "connected";
          this.isConnected = true;
          this.lastError = null;
        };
        es.onmessage = (msg) => {
          try {
            const ev = JSON.parse(msg.data) as OutputEvent;
            if (ev && typeof ev.sequence === "number") {
              onEvent(ev, true);
            }
          } catch {}
        };
        es.onerror = () => {
          this.isConnected = false;
          this.status = "reconnecting";
        };
      } catch {
        this.transport = "polling";
      }
    }
  }

  disconnect(): void {
    this.activeKey = "";
    if (this.statusPoll) {
      clearInterval(this.statusPoll);
      this.statusPoll = null;
    }
    this.unsubEvent?.();
    this.unsubEvent = null;
    if (this.reactiveConn) {
      this.reactiveConn.disconnect().catch(() => {});
      this.reactiveConn = null;
    }
    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }
    this.status = "idle";
    this.isConnected = false;
    this.transport = "polling";
  }
}
