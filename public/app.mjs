import { dictionaries } from "./i18n.mjs";
import { clockText, renderScreen } from "./views.mjs";

const app = document.getElementById("app");
const parameters = new URLSearchParams(location.search);
const views = { "/host": "host", "/join": "team", "/display": "display" };
const pin = parameters.get("pin") ?? "";
const state = {
  role: views[location.pathname] ?? "home", pin: /^\d{6}$/.test(pin) ? pin : "",
  lang: readLanguage(), loading: true, connected: false, rooms: null, data: null,
  notice: null, share: "", recovery: "", cards: null, recovering: false, ended: false
};

let eventStream = null;
let streamHealthy = false;
let refreshTask = null;
let refreshQueued = false;
let refreshTimer = null;
let liveGeneration = 0;
let lastSignature = "";
let clockAnchor = null;
let busy = false;
let retry = null;
const drafts = new Map();

function readLanguage() {
  try { return localStorage.getItem("lost-key-language") === "en" ? "en" : "uk"; }
  catch { return "uk"; }
}

function setLanguage(value) {
  if (!Object.hasOwn(dictionaries, value)) return;
  state.lang = value;
  try { localStorage.setItem("lost-key-language", value); } catch { /* private browsing */ }
}

function saveFormState() {
  return [...app.querySelectorAll("input[id], textarea[id], select[id]")].map(field => ({
    id: field.id, value: field.value,
    start: field === document.activeElement ? field.selectionStart : null,
    end: field === document.activeElement ? field.selectionEnd : null
  }));
}

function render({ keepFields = true } = {}) {
  const fields = keepFields ? saveFormState() : [];
  const focusedId = keepFields ? document.activeElement?.id : "";
  const oldView = state.recovering || Boolean(app.querySelector("details[data-restore][open]"));
  state.recovering = oldView;
  document.documentElement.lang = state.lang;
  document.title = dictionaries[state.lang].brand + " · " + (dictionaries[state.lang][state.role] ?? dictionaries[state.lang].gameTitle);
  app.innerHTML = renderScreen(state);
  for (const previous of fields) {
    const target = document.getElementById(previous.id);
    if (!target || target.readOnly || target.hasAttribute("data-language")) continue;
    if (target.tagName === "SELECT" && ![...target.options].some(item => item.value === previous.value)) continue;
    target.value = previous.value;
    if (target.id === focusedId) {
      target.focus({ preventScroll: true });
      if (previous.start !== null && previous.start !== undefined) target.setSelectionRange(previous.start, previous.end);
    }
  }
  for (const field of app.querySelectorAll("#answer, #finalAnswer")) {
    const key = draftKey(field);
    if (drafts.has(key) && field.value !== drafts.get(key)) field.value = drafts.get(key);
  }
  if (busy) app.querySelectorAll('button[type="submit"]').forEach(button => { button.disabled = true; });
  updateClock();
}

function updateClock() {
  if (!clockAnchor) return;
  const remaining = Math.max(0, clockAnchor.remaining - (performance.now() - clockAnchor.local));
  for (const el of app.querySelectorAll("[data-clock]")) {
    const value = clockText(remaining);
    if (el.textContent !== value) el.textContent = value;
  }
}

class RequestError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function request(path, payload) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 9500);
  try {
    const options = payload === undefined ? {} : {
      method: "POST", body: JSON.stringify(payload), headers: { "Content-Type": "application/json" }
    };
    const response = await fetch(path, { ...options, signal: abort.signal, cache: "no-store" });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new RequestError(result?.error?.code ?? "INTERNAL_ERROR", response.status);
    return result;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("NETWORK_ERROR");
  } finally {
    clearTimeout(timeout);
  }
}

function roomRoute(action) {
  return "/api/rooms/" + state.pin + "/" + action + "?view=" + state.role;
}

function draftKey(field) {
  return field.id === "answer" ? field.form.dataset.id : "final";
}

function flash(key, type = "success") {
  state.notice = { key, type };
  render();
}

function acceptSnapshot(data) {
  if (state.data && data.room.version < state.data.room.version) return;
  const showingReturn = !state.connected;
  state.connected = true;
  state.ended = false;
  state.loading = false;
  state.lang = data.room.language;
  const { timer, serverNow, ...rest } = data;
  const fingerprint = JSON.stringify([rest, timer?.paused, timer?.unlimited, timer?.endsAt,
    timer?.remainingMs === 0, timer?.paused ? timer.remainingMs : null]);
  clockAnchor = timer?.endsAt ? { remaining: Math.max(0, timer.endsAt - serverNow), local: performance.now() } : null;
  const switchedMission = state.data?.mission?.id && state.data.mission.id !== data.mission?.id;
  if (switchedMission) {
    const field = document.getElementById("answer");
    if (field) field.value = "";
  }
  state.data = data;
  if (state.notice?.key === "NETWORK_ERROR") state.notice = null;
  if (lastSignature !== fingerprint || showingReturn) {
    lastSignature = fingerprint;
    render();
  }
}

async function fetchSnapshot() {
  try {
    acceptSnapshot(await request(roomRoute("snapshot")));
  } catch (error) {
    const hadData = Boolean(state.data);
    state.loading = false;
    state.connected = false;
    if (error.code === "ROOM_EXPIRED") {
      state.data = null;
      state.ended = true;
      state.notice = null;
      stopLive();
    } else if (error.code === "FORBIDDEN" || error.code === "ROOM_NOT_FOUND") {
      state.data = null;
      lastSignature = "";
      if (hadData || state.role === "display" || error.code === "ROOM_NOT_FOUND") {
        state.notice = { key: error.code, type: "error" };
      }
      stopLive();
    } else {
      state.notice = { key: error.code, type: "error" };
    }
    render();
  }
}

async function refresh() {
  if (refreshTask) {
    refreshQueued = true;
    return refreshTask;
  }
  refreshTask = (async () => {
    do {
      refreshQueued = false;
      await fetchSnapshot();
    } while (refreshQueued);
  })();
  try { await refreshTask; }
  finally { refreshTask = null; }
}

function stopLive() {
  liveGeneration += 1;
  eventStream?.close();
  eventStream = null;
  streamHealthy = false;
  clearTimeout(refreshTimer);
  refreshTimer = null;
}

function schedulePoll(sooner = false) {
  if (refreshTimer !== null) {
    if (!sooner) return;
    clearTimeout(refreshTimer);
  }
  const generation = liveGeneration;
  refreshTimer = setTimeout(async () => {
    refreshTimer = null;
    await refresh();
    if (generation === liveGeneration) schedulePoll();
  }, streamHealthy ? 10_000 : 2500);
}

function startLive() {
  stopLive();
  if (typeof EventSource === "function") {
    eventStream = new EventSource(roomRoute("events"));
    eventStream.addEventListener("version", event => {
      streamHealthy = true;
      if (Number(event.data) !== state.data?.room.version) void refresh();
      schedulePoll();
    });
    eventStream.addEventListener("error", () => {
      const wasHealthy = streamHealthy;
      streamHealthy = false;
      schedulePoll(wasHealthy);
    });
  }
  schedulePoll();
}

async function initialise() {
  render();
  if (state.role === "host" && !state.pin) {
    try { state.rooms = (await request("/api/rooms")).rooms; }
    catch (error) {
      if (error.code !== "FORBIDDEN") state.notice = { key: error.code, type: "error" };
    }
  }
  if (state.role === "display" && state.pin && location.hash) {
    try {
      await request(roomRoute("display-session"), { code: location.hash.slice(1) });
      history.replaceState(null, "", location.pathname + location.search);
    } catch (error) {
      state.notice = { key: error.code, type: "error" };
    }
  }
  if (state.pin && state.role !== "home") {
    await refresh();
    if (state.data || state.notice?.key === "NETWORK_ERROR") startLive();
  } else if (state.role === "display") {
    state.notice = { key: "ROOM_NOT_FOUND", type: "error" };
  }
  state.loading = false;
  render();
}

function submissionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function sendSubmission(action, content) {
  const key = action + JSON.stringify(content);
  const id = retry?.key === key ? retry.id : submissionId();
  retry = { key, id };
  try {
    const result = await request(roomRoute(action), { ...content, submissionId: id });
    retry = null;
    return result;
  } catch (error) {
    if (error.code !== "NETWORK_ERROR" && error.code !== "INTERNAL_ERROR") retry = null;
    throw error;
  }
}

async function submitForm(form, submitter) {
  const payload = Object.fromEntries(new FormData(form));
  switch (form.dataset.form) {
    case "login":
      await request("/api/host/session", payload);
      location.assign(state.pin ? "/host?pin=" + state.pin : "/host");
      break;
    case "create": {
      const room = await request("/api/rooms", {
        language: payload.language, maxTeams: Number(payload.maxTeams), researchMinutes: Number(payload.researchMinutes),
        finalMinutes: Number(payload.finalMinutes)
      });
      location.assign("/host?pin=" + room.pin);
      break;
    }
    case "join":
    case "recover": {
      const recovering = form.dataset.form === "recover";
      state.recovering = recovering;
      const result = await request("/api/rooms/join", recovering
        ? { pin: payload.recoveryPin, recoveryCode: payload.recoveryCode }
        : { pin: payload.pin, teamName: payload.teamName });
      location.assign("/join?pin=" + result.pin);
      break;
    }
    case "answer": {
      const result = await sendSubmission("answers", { missionId: form.dataset.id, answer: payload.answer });
      if (result.submissionStatus !== "PENDING_REVIEW") {
        flash(result.submissionStatus === "CORRECT" ? "correct" : "incorrect",
          result.submissionStatus === "INCORRECT" ? "error" : "success");
      }
      if (result.submissionStatus !== "INCORRECT") {
        drafts.delete(form.dataset.id);
        const answer = document.getElementById("answer");
        if (answer) answer.value = "";
      }
      await refresh();
      break;
    }
    case "review":
      await request(roomRoute("review"), { submissionId: form.dataset.id, decision: submitter?.value ?? "APPROVE", comment: payload.comment });
      flash("reviewDone");
      await refresh();
      break;
    case "start-final":
      await request(roomRoute("final/start"), { captainTeamId: payload.captainTeamId || null });
      await refresh();
      break;
    case "network":
      await request(roomRoute("network"), { address: payload.address || null });
      state.share = "";
      await refresh();
      break;
    case "final": {
      const result = await sendSubmission("final/submit", { answer: payload.finalAnswer });
      if (!result.correct) flash("wrongCode", "error");
      else drafts.delete("final");
      await refresh();
      break;
    }
  }
}

async function handleAction(action, value) {
  switch (action) {
    case "logout":
      await request("/api/host/logout", {});
      location.assign("/host");
      return;
    case "share-display": {
      const relative = "/display?pin=" + state.pin + "#" + state.data.displayToken;
      state.share = new URL(relative, state.data.links.joinUrl).href;
      render();
      if (navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(state.share);
          flash("copied");
        } catch { document.getElementById("share-url").select(); }
      } else document.getElementById("share-url").select();
      return;
    }
    case "hide-share":
      state.share = "";
      render();
      return;
    case "hide-recovery":
      state.recovery = "";
      render();
      return;
    case "cards":
      state.cards = await request(roomRoute("cards"));
      render();
      return;
    case "print":
      window.print();
      return;
    case "hide-cards":
      state.cards = null;
      render();
      return;
  }

  const body = {};
  if (action === "close" && !window.confirm(dictionaries[state.lang].confirmClose)) return;
  if (action === "lock") body.locked = value === "true";
  if (action === "timer") body.addSeconds = Number(value);
  if (action === "hint") body.missionId = value;
  if (action === "recovery") body.teamId = value;
  if (action === "team-status") {
    const [teamId, active] = value.split(":");
    Object.assign(body, { teamId, active: active === "true" });
  }
  const result = await request(roomRoute(action === "hint" ? "hints" : action), body);
  if (action === "recovery") {
    state.recovery = result.recoveryCode;
    render();
  }
  await refresh();
}

async function perform(action) {
  if (busy) return;
  busy = true;
  state.notice = null;
  const actions = [...app.querySelectorAll('button[type="submit"]')].filter(button => !button.disabled);
  actions.forEach(button => { button.disabled = true; });
  try { await action(); }
  catch (error) {
    flash(error.code ?? "INTERNAL_ERROR", "error");
    if (state.data && ["TIME_EXPIRED", "INVALID_STATE", "FORBIDDEN", "ALREADY_REVIEWED"].includes(error.code)) await refresh();
  } finally {
    busy = false;
    app.querySelectorAll('button[type="submit"]').forEach(button => { button.disabled = false; });
  }
}

app.addEventListener("submit", event => {
  event.preventDefault();
  if (event.target.dataset.form) void perform(() => submitForm(event.target, event.submitter));
});
app.addEventListener("click", event => {
  const control = event.target.closest("[data-action]");
  if (control && !control.disabled) void perform(() => handleAction(control.dataset.action, control.dataset.value));
});
app.addEventListener("change", event => {
  if (event.target.hasAttribute("data-language")) {
    setLanguage(event.target.value);
    const roomLanguage = document.getElementById("room-language");
    if (roomLanguage) roomLanguage.value = state.lang;
    render();
  }
});
app.addEventListener("input", event => {
  if (event.target.matches("#answer, #finalAnswer")) drafts.set(draftKey(event.target), event.target.value);
});
window.addEventListener("online", () => {
  if (state.pin && !state.ended) void refresh();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.pin && !state.ended && state.data) void refresh();
});
window.addEventListener("pagehide", stopLive);
window.addEventListener("pageshow", event => {
  if (event.persisted && state.data && state.pin && !state.ended) {
    startLive();
    void refresh();
  }
});
setInterval(updateClock, 250);
void initialise();
