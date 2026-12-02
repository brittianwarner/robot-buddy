//! Optional operator-only simulator. All chat calls use the real Rivet actors.
//!
//! Mounted only when `BUDDY_LAB_TOKEN` is set. Sessions live server-side: the
//! `buddy_lab` cookie carries only an opaque id, and logout deletes the session. Every
//! API route but login is checked from headers by [`guard`] (the cookie, and for a POST
//! the Origin and CSRF header) before its body is read; login checks Origin first.
use super::{App, Bot, Call, Command, enroll, limit::Admitted, speech, web};
use anyhow::{Context, Result};
use axum::{
    Extension, Json, Router,
    body::Body,
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, header},
    middleware::{Next, from_fn_with_state, map_response},
    response::{
        IntoResponse, Redirect, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use futures_util::stream::{self, Stream};
use hmac::{Hmac, Mac};
use rivetkit::{TypedClientExt, client::GetOptions};
use robot_buddy::{
    auth,
    protocol::{Bundle, EnrollmentRequest, OutputEvent},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use std::{
    collections::HashMap,
    convert::Infallible,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc};
use web::{ApiError, CookieSpec, Kind, Reject, Web, cookie, require, same_origin};

/// Lab sessions alive at once; a new login past this replaces the oldest.
const MAX_SESSIONS: usize = 32;
/// Concurrent live SSE event streams across lab sessions.
const MAX_EVENT_STREAMS: usize = 16;
const SESSION_TTL: i64 = 3600;
const EVENT_CHANNEL_CAPACITY: usize = 64;
const EVENT_KEEPALIVE: Duration = Duration::from_secs(15);
/// Maximum WAV clip accepted by `/lab/api/transcribe` (~60 s at 16 kHz mono PCM).
const MAX_TRANSCRIBE_BYTES: usize = 2 * 1024 * 1024;
const DEFAULT_STT_MODEL: &str = "google/gemini-3.1-flash-lite";

#[derive(Clone)]
struct LabSession {
    bot: Option<String>,
    bundle: Option<Bundle>,
    csrf: String,
    expires: i64,
    demo: bool,
    demo_turns: u32,
}

/// Lab sessions, keyed by the digest of their cookie id.
pub struct Sessions {
    map: Mutex<HashMap<String, LabSession>>,
    event_streams: Arc<Semaphore>,
}

impl Default for Sessions {
    fn default() -> Self {
        Self {
            map: Mutex::new(HashMap::new()),
            event_streams: Arc::new(Semaphore::new(MAX_EVENT_STREAMS)),
        }
    }
}

impl Sessions {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, LabSession>> {
        self.map
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    fn event_permit(&self) -> Option<OwnedSemaphorePermit> {
        self.event_streams.clone().try_acquire_owned().ok()
    }
    /// A new session and its cookie id.
    fn create(&self, now: i64) -> (String, LabSession) {
        let mut sessions = self.lock();
        sessions.retain(|_, s| s.expires > now);
        if sessions.len() >= MAX_SESSIONS {
            let oldest = sessions
                .iter()
                .min_by_key(|(_, s)| s.expires)
                .map(|(k, _)| k.clone());
            if let Some(key) = oldest {
                sessions.remove(&key);
            }
        }
        let id = format!("{}{}", auth::random(), auth::random()).replace('-', "");
        let session = LabSession {
            bot: None,
            bundle: None,
            csrf: auth::random(),
            expires: now + SESSION_TTL,
            demo: false,
            demo_turns: 0,
        };
        sessions.insert(auth::digest(&id), session.clone());
        (id, session)
    }
    /// A new isolated demo session already bound to a freshly provisioned demo bot.
    fn create_demo(&self, now: i64, bundle: Bundle) -> (String, LabSession) {
        let mut sessions = self.lock();
        sessions.retain(|_, s| s.expires > now);
        while sessions.len() >= MAX_SESSIONS {
            let Some(oldest) = sessions
                .iter()
                .min_by_key(|(_, s)| s.expires)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            sessions.remove(&oldest);
        }
        let id = format!("{}{}", auth::random(), auth::random()).replace('-', "");
        let session = LabSession {
            bot: Some(bundle.bot_id.clone()),
            bundle: Some(bundle),
            csrf: auth::random(),
            expires: now + SESSION_TTL,
            demo: true,
            demo_turns: 0,
        };
        sessions.insert(auth::digest(&id), session.clone());
        (id, session)
    }
    fn consume_demo_turn(&self, id: &str, max_turns: u32) -> bool {
        let mut sessions = self.lock();
        let Some(session) = sessions.get_mut(&auth::digest(id)) else {
            return false;
        };
        if !session.demo {
            return true;
        }
        if session.demo_turns >= max_turns {
            return false;
        }
        session.demo_turns += 1;
        true
    }
    fn get(&self, id: &str, now: i64) -> Option<LabSession> {
        let mut sessions = self.lock();
        let key = auth::digest(id);
        match sessions.get(&key) {
            Some(s) if s.expires > now => Some(s.clone()),
            Some(_) => {
                sessions.remove(&key);
                None
            }
            None => None,
        }
    }
    fn set_bundle(&self, id: &str, bundle: Bundle) {
        if let Some(session) = self.lock().get_mut(&auth::digest(id)) {
            session.bot = Some(bundle.bot_id.clone());
            session.bundle = Some(bundle);
        }
    }
    fn remove(&self, id: &str) {
        self.lock().remove(&auth::digest(id));
    }
}

/// The checked session of a lab API request, inserted by [`guard`].
#[derive(Clone)]
struct Current {
    id: String,
    session: LabSession,
}

#[derive(Deserialize)]
struct Login {
    token: String,
}
#[derive(Deserialize)]
struct DemoLogin {
    invite: String,
}
#[derive(Deserialize, Default)]
struct RootQuery {
    invite: Option<String>,
}
#[derive(Deserialize)]
struct Action {
    target: String,
    command: Command,
}

fn build_lab_csp(public_engine: &str) -> HeaderValue {
    let mut connect = String::from("'self'");
    if let Ok(parsed) = url::Url::parse(public_engine) {
        let http_origin = parsed.origin().ascii_serialization();
        if http_origin != "null" {
            connect.push(' ');
            connect.push_str(&http_origin);
            if let Some(rest) = http_origin.strip_prefix("https://") {
                connect.push_str(" wss://");
                connect.push_str(rest);
            } else if let Some(rest) = http_origin.strip_prefix("http://") {
                connect.push_str(" ws://");
                connect.push_str(rest);
            }
        }
    }
    let policy = format!(
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
         connect-src {connect}; img-src 'self' data: blob:; form-action 'self'; \
         frame-ancestors 'none'; base-uri 'none'"
    );
    HeaderValue::from_str(&policy).unwrap_or_else(|_| HeaderValue::from_static(FALLBACK_LAB_CSP))
}

const FALLBACK_LAB_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
    connect-src 'self'; img-src 'self' data: blob:; form-action 'self'; frame-ancestors 'none'; \
    base-uri 'none'";

pub fn routes(app: &Arc<App>) -> Router<Arc<App>> {
    let csp = build_lab_csp(&app.public_engine);
    let api = Router::new()
        .route("/lab/api/logout", post(logout))
        .route("/lab/api/state", get(state))
        .route("/lab/api/enroll", post(enroll_device))
        .route("/lab/api/action", post(action))
        .route("/lab/api/speech", post(speech))
        .route("/lab/api/transcribe", post(transcribe))
        .route("/lab/api/events", get(events))
        .route("/lab/api/wifi-qr", get(wifi_qr))
        .route_layer(from_fn_with_state(app.clone(), guard));
    Router::new()
        .route("/", get(root_redirect))
        .route("/demo", get(root_redirect))
        .route("/lab", get(index))
        .route("/lab/app.js", get(js))
        .route("/lab/voice.js", get(voice_js))
        .route("/lab/pip.glb", get(pip_glb))
        .route("/lab/style.css", get(css))
        .route("/lab/api/info", get(info))
        .route("/lab/api/login", post(login))
        .route("/lab/api/demo", post(demo_login))
        .merge(api)
        .layer(map_response(move |mut response: Response| {
            let csp = csp.clone();
            async move {
                response
                    .headers_mut()
                    .insert(header::CONTENT_SECURITY_POLICY, csp);
                response
            }
        }))
}

fn origin(app: &App, headers: &HeaderMap) -> Web<()> {
    require(same_origin(&app.public_origin, headers), Kind::Forbidden)
}

/// Checks the session from headers alone; a POST also needs Origin and the CSRF header.
fn check(app: &App, mutation: bool, headers: &HeaderMap) -> Web<Current> {
    let id = cookie(headers, "buddy_lab").reject(Kind::Unauthorized)?;
    let session = app
        .lab_sessions
        .get(id, auth::now())
        .reject(Kind::Unauthorized)?;
    if mutation {
        origin(app, headers)?;
        let supplied = headers
            .get("x-buddy-csrf")
            .map_or_default(HeaderValue::as_bytes);
        require(
            auth::ct_eq(supplied, session.csrf.as_bytes()),
            Kind::Forbidden,
        )?;
    }
    Ok(Current {
        id: id.to_owned(),
        session,
    })
}

async fn guard(State(app): State<Arc<App>>, mut request: Request, next: Next) -> Response {
    let mutation = request.method() != Method::GET && request.method() != Method::HEAD;
    match check(&app, mutation, request.headers()) {
        Ok(current) => {
            request.extensions_mut().insert(current);
            next.run(request).await
        }
        Err(error) => error.into_response(),
    }
}

fn lab_cookie(app: &App) -> CookieSpec {
    CookieSpec {
        name: "buddy_lab",
        path: "/lab",
        same_site: "Strict",
        max_age: SESSION_TTL,
        secure: app.secure_cookies(),
    }
}
/// Both tokens are run through HMAC under the server key, with the token as the message, and the
/// tags compared in constant time. (A token in the HMAC key position is zero-padded to the
/// block size, so `token` and `token\0` would collide.)
fn lab_token_matches(key: &[u8], expected: &str, supplied: &str) -> bool {
    let tag = |token: &str| {
        let mut mac = Hmac::<Sha256>::new_from_slice(key).ok()?;
        mac.update(b"lab-login.");
        mac.update(token.as_bytes());
        Some(mac)
    };
    let (Some(expected), Some(supplied)) = (tag(expected), tag(supplied)) else {
        return false;
    };
    supplied
        .verify_slice(&expected.finalize().into_bytes())
        .is_ok()
}
fn asset(content: &'static str, content_type: &'static str) -> Response {
    ([(header::CONTENT_TYPE, content_type)], content).into_response()
}
fn bytes_asset(content: &'static [u8], content_type: &'static str) -> Response {
    ([(header::CONTENT_TYPE, content_type)], content).into_response()
}
async fn index() -> Response {
    asset(include_str!("lab/index.html"), "text/html; charset=utf-8")
}
async fn js() -> Response {
    asset(include_str!("lab/app.js"), "text/javascript; charset=utf-8")
}
async fn pip_glb() -> Response {
    bytes_asset(include_bytes!("lab/pip.glb"), "model/gltf-binary")
}
async fn css() -> Response {
    asset(include_str!("lab/style.css"), "text/css; charset=utf-8")
}
fn root_redirect_target(invite: Option<&str>) -> String {
    match invite.map(str::trim).filter(|s| {
        !s.is_empty()
            && s.len() <= 128
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    }) {
        Some(code) => format!("/lab?invite={code}"),
        None => "/lab".into(),
    }
}

async fn root_redirect(Query(q): Query<RootQuery>) -> Redirect {
    Redirect::temporary(&root_redirect_target(q.invite.as_deref()))
}

async fn info(State(app): State<Arc<App>>) -> impl IntoResponse {
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "demo_enabled": app.demo_invite.is_some(),
            "operator_enabled": app.lab_token.is_some(),
        })),
    )
}

/// Starts an isolated Virtual Pip demo session using a shareable invite code.
async fn demo_login(State(app): State<Arc<App>>, headers: HeaderMap, body: Body) -> Web<Response> {
    origin(&app, &headers)?;
    let expected = app.demo_invite.as_ref().reject(Kind::NotFound)?;
    let body: DemoLogin = web::json(&headers, body).await?;
    require(
        (6..=128).contains(&body.invite.len())
            && lab_token_matches(app.key.expose(), expected.expose(), &body.invite),
        Kind::Unauthorized,
    )?;
    let demo_id = auth::random().replace('-', "");
    let short_id = &demo_id[..demo_id.len().min(12)];
    let bundle = enroll::provision_demo_bot(&app, short_id)
        .await
        .reject(Kind::BadGateway)?;
    let rivet_payload = rivet_bundle_json(&bundle);
    let bot_id = bundle.bot_id.clone();
    let (id, session) = app.lab_sessions.create_demo(auth::now(), bundle);
    let mut response = Json(json!({
        "csrf": session.csrf,
        "bot_id": bot_id,
        "demo": true,
        "demo_turns_remaining": app.demo_max_turns,
        "rivet": rivet_payload,
    }))
    .into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        lab_cookie(&app).set(&id).reject(Kind::Internal)?,
    );
    Ok(response)
}

/// Origin is checked from headers before the token body is read.
async fn login(State(app): State<Arc<App>>, headers: HeaderMap, body: Body) -> Web<Response> {
    origin(&app, &headers)?;
    let expected = app.lab_token.as_ref().reject(Kind::NotFound)?;
    let body: Login = web::json(&headers, body).await?;
    require(
        (32..=256).contains(&body.token.len())
            && lab_token_matches(app.key.expose(), expected.expose(), &body.token),
        Kind::Unauthorized,
    )?;
    let (id, session) = app.lab_sessions.create(auth::now());
    let mut response = Json(json!({"csrf":session.csrf})).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        lab_cookie(&app).set(&id).reject(Kind::Internal)?,
    );
    Ok(response)
}
/// Ends the session server-side, so the cookie is dead even if a copy survives.
async fn logout(
    State(app): State<Arc<App>>,
    Extension(current): Extension<Current>,
) -> Web<Response> {
    app.lab_sessions.remove(&current.id);
    let mut r = axum::http::StatusCode::NO_CONTENT.into_response();
    r.headers_mut().insert(
        header::SET_COOKIE,
        lab_cookie(&app).clear().reject(Kind::Internal)?,
    );
    Ok(r)
}
fn rivet_bundle_json(bundle: &Bundle) -> Value {
    json!({
        "bot_id": bundle.bot_id,
        "actor_id": bundle.actor_id,
        "conversation_actor_id": bundle.conversation_actor_id,
        "memory_actor_id": bundle.memory_actor_id,
        "endpoint": bundle.endpoint,
        "namespace": bundle.namespace,
        "gateway_token": bundle.gateway_token,
        "session": bundle.session,
        "expires": bundle.expires,
    })
}
async fn state(
    State(app): State<Arc<App>>,
    Extension(Current { session: s, .. }): Extension<Current>,
) -> Web<Json<Value>> {
    let bot = if let Some(bot) = s.bot.as_deref() {
        Some(
            device_call(&app, bot, "bot", Command::Snapshot)
                .await
                .reject(Kind::BadGateway)?,
        )
    } else {
        None
    };
    let now = auth::now();
    let rivet = s
        .bundle
        .as_ref()
        .filter(|b| b.expires > now + 30)
        .map(rivet_bundle_json);
    Ok(Json(json!({
        "csrf": s.csrf,
        "bot": bot,
        "rivet": rivet,
        "oidc_configured": app.oidc.is_some(),
        "provider": std::env::var("AI_PROVIDER").unwrap_or_else(|_| "openrouter".into()),
        "model": std::env::var("AI_MODEL").unwrap_or_default(),
        "speech_model": app.speech.as_ref().map(|s| s.model.as_str()),
        "reasoning_effort": std::env::var("AI_REASONING_EFFORT").unwrap_or_default(),
        "expires": s.expires,
        "demo": s.demo,
        "demo_turns_remaining": s.demo.then(|| app.demo_max_turns.saturating_sub(s.demo_turns)),
    })))
}
async fn enroll_device(
    State(app): State<Arc<App>>,
    Extension(current): Extension<Current>,
    headers: HeaderMap,
    body: Body,
) -> Web<Json<Value>> {
    require(!current.session.demo, Kind::Forbidden)?;
    let request: EnrollmentRequest = web::json(&headers, body).await?;
    let bundle = enroll::enroll_request(&app, request).await?;
    let payload = rivet_bundle_json(&bundle);
    app.lab_sessions.set_bundle(&current.id, bundle);
    Ok(Json(payload))
}
async fn action(
    State(app): State<Arc<App>>,
    Extension(Current { id, session: s }): Extension<Current>,
    headers: HeaderMap,
    body: Body,
) -> Web<Json<Value>> {
    let body: Action = web::json(&headers, body).await?;
    if s.demo {
        require(
            !matches!(
                body.command,
                Command::SetSystemPrompt { .. }
                    | Command::BeginClaim
                    | Command::ConfirmClaim { .. }
            ),
            Kind::Forbidden,
        )?;
        if matches!(body.command, Command::Submit { .. }) {
            require(
                app.lab_sessions.consume_demo_turn(&id, app.demo_max_turns),
                Kind::TooManyRequests,
            )?;
        }
    }
    if !matches!(
        (&*body.target, &body.command),
        (
            "bot",
            Command::Snapshot | Command::BeginClaim | Command::ConfirmClaim { .. }
        ) | (
            "conversation",
            Command::Snapshot
                | Command::History { .. }
                | Command::SearchHistory { .. }
                | Command::Submit { .. }
                | Command::Cancel { .. }
                | Command::Replay { .. }
                | Command::ListPersonas
                | Command::GetPersona { .. }
                | Command::GetVoiceConfig
                | Command::GetContextConfig
                | Command::GetSystemPrompt
                | Command::SystemPromptHistory
                | Command::SetSystemPrompt { .. }
        ) | (
            "memory",
            Command::Snapshot | Command::SearchMemory { .. } | Command::Forget { .. }
        )
    ) {
        return Err(ApiError(Kind::Forbidden));
    }
    let bot = s.bot.reject(Kind::BadRequest)?;
    let claim = matches!(body.command, Command::BeginClaim);
    let mut value = device_call(&app, &bot, &body.target, body.command)
        .await
        .reject(Kind::BadGateway)?;
    if claim {
        value = claim_qr(&app, &bot, &value).reject(Kind::Internal)?;
    }
    Ok(Json(value))
}
fn qr_svg(payload: &str) -> Result<String> {
    Ok(qrcode::QrCode::new(payload)?
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(220, 220)
        .build())
}
fn claim_qr(app: &App, bot: &str, claim: &Value) -> Result<Value> {
    let mut url = url::Url::parse(&format!("{}/claim", app.public_url.trim_end_matches('/')))?;
    url.query_pairs_mut()
        .append_pair("bot", bot)
        .append_pair("token", claim["token"].as_str().context("claim token")?);
    let qr = qr_svg(url.as_str())?;
    Ok(json!({"url":url.as_str(),"qr":qr,"expires":claim["expires"]}))
}
/// Simulated `SoftAP` Wi-Fi provisioning QR pair matching the physical robot's dual-eye display.
async fn wifi_qr() -> Web<Json<Value>> {
    const SSID: &str = "robot-buddy-setup";
    const PASSWORD: &str = "pip-demo-1234";
    const PORTAL: &str = "http://10.42.0.1";
    let wifi_payload = format!("WIFI:T:WPA;S:{SSID};P:{PASSWORD};;");
    let wifi_svg = qr_svg(&wifi_payload).reject(Kind::Internal)?;
    let portal_svg = qr_svg(PORTAL).reject(Kind::Internal)?;
    Ok(Json(json!({
        "ssid": SSID,
        "password": PASSWORD,
        "url": PORTAL,
        "wifi_qr": wifi_svg,
        "portal_qr": portal_svg,
    })))
}
/// Fallback SSE stream of live `OutputEvent`s (including transient `face.express` cues)
/// for deployments where direct browser-to-Rivet `WebSockets` are unavailable.
async fn events(
    State(app): State<Arc<App>>,
    Extension(Current { session: s, .. }): Extension<Current>,
) -> Web<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let bot = s.bot.reject(Kind::BadRequest)?;
    let permit = app
        .lab_sessions
        .event_permit()
        .reject(Kind::TooManyRequests)?;
    let session = app.session(&bot, "device").reject(Kind::Internal)?;
    let options = GetOptions {
        params: Some(json!({"session": session})),
    };
    let handle = app
        .client
        .get_typed::<robot_buddy::conversation::Conversation>("conversation", [&*bot], options)
        .reject(Kind::BadGateway)?;
    let connection = handle.connect();
    let (tx, rx) = mpsc::channel::<OutputEvent>(EVENT_CHANNEL_CAPACITY);
    let subscription = connection
        .on::<OutputEvent>(move |event| {
            let _ = tx.try_send(event);
        })
        .await;
    let stream = stream::unfold(
        (rx, connection, subscription, permit),
        |(mut rx, connection, subscription, permit)| async move {
            let event = rx.recv().await?;
            let data = serde_json::to_string(&event).ok()?;
            Some((
                Ok(Event::default().data(data)),
                (rx, connection, subscription, permit),
            ))
        },
    );
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(EVENT_KEEPALIVE).text("keepalive")))
}
async fn device_call(app: &App, bot: &str, target: &str, command: Command) -> Result<Value> {
    let session = app.session(bot, "device")?;
    let options = GetOptions {
        params: Some(json!({"session":session})),
    };
    let call = Call { session, command };
    let work = async {
        match target {
            "bot" => {
                app.client
                    .get_typed::<Bot>("bot", [bot], options)?
                    .send(call)
                    .await
            }
            "conversation" => {
                app.client
                    .get_typed::<robot_buddy::conversation::Conversation>(
                        "conversation",
                        [bot],
                        options,
                    )?
                    .send(call)
                    .await
            }
            "memory" => {
                app.client
                    .get_typed::<robot_buddy::memory::Memory>("memory", [bot], options)?
                    .send(call)
                    .await
            }
            _ => anyhow::bail!("unknown actor"),
        }
    };
    tokio::time::timeout(Duration::from_secs(20), work)
        .await
        .context("actor request timed out")?
}

/// Transcribes a short 16 kHz mono WAV clip captured from the browser microphone.
/// The session, Origin, and CSRF were checked by [`guard`] before the body is read.
async fn transcribe(
    State(app): State<Arc<App>>,
    Extension(Current { session: s, .. }): Extension<Current>,
    body: Body,
) -> Web<Json<Value>> {
    let _bot = s.bot.reject(Kind::BadRequest)?;
    let api_key = std::env::var("AI_API_KEY")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .reject(Kind::Unavailable)?;
    let bytes = web::read_body(body, MAX_TRANSCRIBE_BYTES).await?;
    require(
        bytes.len() >= 44 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE",
        Kind::BadRequest,
    )?;
    let base_url = std::env::var("AI_BASE_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "https://openrouter.ai/api/v1".into());
    let model = std::env::var("STT_MODEL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_STT_MODEL.into());
    let endpoint = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let encoded = BASE64.encode(&bytes);
    let payload = json!({
        "model": model,
        "temperature": 0,
        "max_tokens": 200,
        "messages": [{
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": "Transcribe the spoken audio verbatim. Return ONLY the exact spoken words with no quotes, timestamps, or commentary. If there is only silence or background noise, return an empty string."
                },
                {
                    "type": "input_audio",
                    "input_audio": {
                        "data": encoded,
                        "format": "wav"
                    }
                }
            ]
        }]
    });
    let response = app
        .http
        .post(&endpoint)
        .bearer_auth(api_key)
        .timeout(Duration::from_secs(20))
        .json(&payload)
        .send()
        .await
        .reject(Kind::BadGateway)?;
    if !response.status().is_success() {
        tracing::warn!(
            status = response.status().as_u16(),
            "lab transcribe provider rejected request"
        );
        return Err(ApiError(Kind::BadGateway));
    }
    let data: Value = response.json().await.reject(Kind::BadGateway)?;
    let text = data["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_owned();
    Ok(Json(json!({ "text": text })))
}

/// The session, Origin and CSRF were checked by [`guard`] before the body is read.
async fn speech(
    State(app): State<Arc<App>>,
    Extension(Current { session: s, .. }): Extension<Current>,
    admitted: Option<Extension<Admitted>>,
    body: Body,
) -> Web<Response> {
    let bot = s.bot.reject(Kind::BadRequest)?;
    require(app.speech.is_some(), Kind::Unavailable)?;
    let body = speech::read(body).await?;
    let admitted = admitted.map(|Extension(admitted)| admitted);
    speech::stream(&app, admitted.as_ref(), &bot, body).await
}

async fn voice_js() -> Response {
    asset(
        include_str!("lab/voice.js"),
        "text/javascript; charset=utf-8",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn root_redirect_sanitizes_invite() {
        assert_eq!(
            root_redirect_target(Some("heypip-2026")),
            "/lab?invite=heypip-2026"
        );
        assert_eq!(root_redirect_target(Some("bad/../../path")), "/lab");
        assert_eq!(root_redirect_target(Some("")), "/lab");
        assert_eq!(root_redirect_target(None), "/lab");
    }

    #[test]
    fn lab_token_rejects_nul_padding() {
        let key = [7u8; 32];
        let token = "a".repeat(40);
        assert!(lab_token_matches(&key, &token, &token));
        assert!(!lab_token_matches(&key, &token, &format!("{token}\0")));
        assert!(!lab_token_matches(&key, &token, &format!("{token}\0\0\0")));
        assert!(!lab_token_matches(&key, &token, &"a".repeat(41)));
    }
}
