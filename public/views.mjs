import { dictionaries } from "./i18n.mjs";

export function escape(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

const button = (action, label, options = {}) => '<button type="button" data-action="' + action + '"'
  + (options.value === undefined ? "" : ' data-value="' + escape(options.value) + '"')
  + (options.className ? ' class="' + options.className + '"' : "") + (options.disabled ? " disabled" : "")
  + ">" + escape(label) + "</button>";

const link = (href, label, className = "", newTab = false) => '<a class="button ' + className + '" href="' + escape(href) + '"'
  + (newTab ? ' target="_blank" rel="noopener"' : "") + ">"
  + escape(label) + "</a>";

const submit = (text, className = "primary") => '<button type="submit" class="' + className + '">' + escape(text) + "</button>";
const heading = (level, text) => "<h" + level + ">" + escape(text) + "</h" + level + ">";
const para = (text, className = "") => '<p class="' + className + '">' + escape(text) + "</p>";
const kicker = text => para(text, "kicker");
const badge = (value, style = "") => '<span class="badge ' + style + '">' + escape(value) + "</span>";
const titleWith = (title, right) => '<div class="line">' + heading(2, title) + right + "</div>";
const panel = (contents, className = "") => '<section class="panel stack ' + className + '">' + contents + "</section>";
const actions = contents => '<div class="actions">' + contents + "</div>";

function label(name, contents, className = "") {
  return '<label class="' + className + '">' + escape(name) + contents + "</label>";
}

function field(id, attributes = "") {
  return '<input id="' + id + '" name="' + id + '" ' + attributes + ">";
}

const option = (value, description, selected = false) => '<option value="' + escape(value) + '"'
  + (selected ? " selected" : "") + ">" + escape(description) + "</option>";
const list = (values, className = "clues") => '<ol class="' + className + '">'
  + values.map(value => "<li>" + escape(value) + "</li>").join("") + "</ol>";

function selectLanguage(t, current, id, inline = false) {
  return label(t.language, '<select name="language" id="' + id + '"' + (inline ? ' class="inline" data-language' : "") + ">"
    + option("uk", "Українська", current === "uk") + option("en", "English", current === "en") + "</select>");
}

export function clockText(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
}

function clock(t, timer) {
  if (!timer) return "";
  if (timer.unlimited || (timer.paused && timer.remainingMs === null)) return badge(t.noTimeLimit);
  return '<div class="clock-box tight">' + kicker(t.timeLeft)
    + '<div class="clock" data-clock>' + clockText(timer.remainingMs) + "</div></div>";
}

function hero(title, detail = "", aside = "", style = "") {
  return '<section class="hero ' + style + '"><div class="tight">' + heading(1, title)
    + (detail ? para(detail, "lead") : "") + "</div>" + aside + "</section>";
}

function topbar(state, t) {
  const role = state.role === "home" ? "" : badge(t[state.role], "role");
  const status = state.data && state.role !== "display"
    ? badge(state.connected ? t.connected : t.disconnected, state.connected ? "on" : "off") : "";
  const language = !state.data && state.role !== "display" ? selectLanguage(t, state.lang, "language-switch", true) : "";
  return '<header class="topbar"><div class="topbar-inner"><a href="/" class="brand"><span class="emblem" aria-hidden="true"></span>'
    + escape(t.brand) + '</a><div class="top-controls">' + role + status + language + "</div></div></header>";
}

function alert(state, t) {
  if (!state.notice) return "";
  const { key, type } = state.notice;
  return '<div class="band ' + (type === "error" ? "error" : "") + '" role="' + (type === "error" ? "alert" : "status") + '">'
    + escape(t[key] ?? key) + "</div>";
}

function roomList(state, t) {
  const summaries = state.rooms ?? [];
  const rows = summaries.length ? '<div class="stack">' + summaries.map(room =>
    '<article class="card line"><div class="tight">' + heading(3, t.room + " " + formatPin(room.pin))
    + para(room.activeTeams + "/" + room.maxTeams + " · " + t[room.status], "muted") + "</div>"
    + link("/host?pin=" + room.pin, t.open, "small") + "</article>"
  ).join("") + "</div>" : para(t.noRooms, "muted");

  const setup = '<form data-form="create" class="stack">' + selectLanguage(t, state.lang, "room-language")
    + label(t.teamCount, '<select id="maxTeams" name="maxTeams">' + option("4", "4") + option("3", "3") + option("2", "2") + "</select>")
    + '<div class="form-row">' + label(t.researchTime, field("researchMinutes", 'type="number" min="1" max="90" required value="15"'))
    + label(t.finalTime, field("finalMinutes", 'type="number" min="0" max="45" required value="5"')) + "</div>"
    + para(t.unlimitedNote, "muted") + actions(submit(t.create)) + "</form>";

  return hero(t.host) + '<div class="cols">' + panel(heading(2, t.setup) + setup)
    + panel(heading(2, t.rooms) + rows + actions(button("logout", t.signOut, { className: "small" }))) + "</div>";
}

function login(t) {
  return hero(t.host) + panel(para(t.hostLoginNote, "lead")
    + '<form data-form="login" class="stack">' + label(t.hostCode,
      field("code", 'type="password" maxlength="256" autocomplete="current-password" required'))
    + actions(submit(t.enterHost)) + "</form>");
}

function formatPin(pin) {
  return String(pin).slice(0, 3) + " " + String(pin).slice(3);
}

function joinForm(state, t) {
  const pinField = id => field(id, 'type="text" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="off" required value="'
    + escape(state.pin) + '"');
  return hero(t.joinHeading, t.joinNote) + panel('<form data-form="join" class="stack">'
    + label(t.pin, pinField("pin")) + label(t.name, field("teamName", 'maxlength="24" minlength="2" required autocomplete="off"'))
    + actions(submit(t.join)) + '</form><details' + (state.recovering ? " open" : "") + ' data-restore><summary>'
    + escape(t.restore) + '</summary><form data-form="recover" class="stack">' + para(t.recoveryNote, "muted")
    + label(t.pin, pinField("recoveryPin"))
    + label(t.recoveryCode, field("recoveryCode", 'maxlength="11" required autocomplete="off" autocapitalize="characters"'))
    + actions(submit(t.recover, "accent")) + "</form></details>");
}

function invite(t, data) {
  const mark = data.links && !data.room.locked ? '<img class="qr" src="' + escape(data.links.qrUrl)
    + '" alt="' + escape(t.qrAlt) + '" width="328" height="328">' : "";
  const address = data.links && !data.room.locked && data.role === "display"
    ? para(new URL(data.links.joinUrl).origin, "text-link") : "";
  return panel('<div class="invite"><div class="stack">' + '<div class="tight">' + kicker(t.pin)
    + para(formatPin(data.room.pin), "pin") + "</div>" + para(data.room.locked ? t.lockNote : t.scan, "muted")
    + address + "</div>" + mark + "</div>"
    + (data.links && !data.room.locked && data.role === "host" ? actions(link(data.links.joinUrl, t.openJoin, "small", true)) : ""));
}

function teamCard(team, t, host, canChangeStatus) {
  const progress = team.progress ?? 0;
  const name = heading(3, team.name);
  const state = !team.active ? badge(t.inactive, "off") : team.online ? badge(t.online, "on") : badge(t.offline, "off");
  const reviewInfo = host && team.track ? para(t.hintsUsed + " · " + team.hintsUsed, "muted") : "";
  const key = host && team.key ? badge(t.keyFound + " · " + team.key, "on") : team.hasKey ? badge(t.keyFound, "on") : "";
  const title = '<div class="line">' + name + state + "</div>";
  const track = team.track ? para(team.track, "muted") : "";
  const hostActions = host ? actions(
    (canChangeStatus ? button("team-status", team.active ? t.deactivate : t.reactivate, {
      value: team.id + ":" + !team.active, className: "small"
    }) : "") + button("recovery", t.newRecovery, { value: team.id, className: "small" })
  ) : "";
  return '<article class="card stack">' + title + track + (team.track ? '<div class="tight">'
    + para(t.missions + " " + progress + "/3", "kicker") + '<progress aria-label="' + escape(t.progress)
    + '" max="3" value="' + progress + '"></progress></div>' : "") + reviewInfo + key + hostActions + "</article>";
}

function teams(t, data) {
  const host = data.role === "host";
  const canChange = ["LOBBY", "RESEARCH"].includes(data.room.status) || data.room.pausedFrom === "RESEARCH";
  return panel(titleWith(t.participants, badge(data.room.activeTeams + "/" + data.room.maxTeams + " " + t.occupied))
    + (data.teams.length ? '<div class="cards">' + data.teams.map(team => teamCard(team, t, host, canChange)).join("") + "</div>"
      : para(t.notJoined, "muted")));
}

function reviews(t, pending) {
  const contents = pending.length ? pending.map(item => '<article class="review card stack">'
    + heading(3, item.teamName) + para(item.reference, "reference") + para(item.question)
    + "<blockquote>" + escape(item.answer) + "</blockquote>" + para(item.criteria, "muted")
    + '<form class="stack" data-form="review" data-id="' + escape(item.id) + '">'
    + label(t.note, '<input name="comment" id="comment-' + escape(item.id) + '" maxlength="300" autocomplete="off">')
    + actions('<button class="primary" name="decision" value="APPROVE">' + escape(t.approve)
      + '</button><button class="accent" name="decision" value="REJECT">' + escape(t.reject) + "</button>")
    + "</form></article>").join("") : para(t.noReviews, "muted");
  return panel(titleWith(t.reviews, badge(String(pending.length), pending.length ? "on" : "")) + contents);
}

function reflection(t, questions) {
  return panel(heading(2, t.reflection) + list(questions), "violet");
}

function finalPanel(t, data) {
  const { final } = data;
  const fields = final.canSubmit ? '<form data-form="final" class="stack">'
    + label(t.finalCode, field("finalAnswer", 'maxlength="48" inputmode="numeric" autocomplete="off" required placeholder="'
      + final.situations.map(() => "00").join("-") + '"'))
    + actions(submit(t.enterFinal)) + "</form>" : "";
  const solved = final.solution ? '<div class="actions">' + final.solution.map(row => badge(row.theme + " · " + row.key, "on")).join("") + "</div>" : "";
  return panel(titleWith(t.finalTitle, badge(t.attempts + " · " + final.attempts))
    + para(final.prompt) + list(final.situations, "situations") + solved + fields
    + (data.role === "team" && !fields && data.room.status === "FINAL_MISSION" ? para(t.noSubmit, "muted") : ""), "violet");
}

function networkControl(t, links) {
  const network = links?.network;
  if (!network) return "";
  if (network.addresses.length === 0) return para(t.noNetwork, "band subtle");
  if (network.addresses.length === 1) return "";
  const choices = [option("", t.networkAuto, network.selected === null),
    ...network.addresses.map(address => option(address, address, network.selected === address))];
  return '<form data-form="network" class="stack">' + label(t.networkAddress,
    '<select id="network-address" name="address">' + choices.join("") + '</select>')
    + actions(submit(t.applyNetwork, "accent")) + '</form>';
}

function hostRoom(state, t) {
  const data = state.data;
  const { room } = data;
  const status = room.status;
  if (["CLOSED", "EXPIRED"].includes(status)) {
    return hero(t[status], t.closedDetail) + actions(link("/host", t.back, "primary"));
  }

  const lobby = status === "LOBBY";
  let controls = "";
  if (lobby) {
    controls = actions(button("lock", room.locked ? t.unlock : t.lock, { value: !room.locked, className: "accent" })
      + button("start", t.start, { className: "primary", disabled: room.activeTeams !== room.maxTeams }));
  } else if (["RESEARCH", "FINAL_MISSION", "FINAL_READY", "PAUSED"].includes(status)) {
    controls = actions(button(status === "PAUSED" ? "resume" : "pause", status === "PAUSED" ? t.resume : t.pause, { className: "accent" })
      + (data.timer && !data.timer.unlimited && data.timer.remainingMs !== null
        ? button("timer", t.addTime, { value: 120 }) + button("timer", t.subtractTime, { value: -60 }) : ""));
  }
  if (status === "FINAL_READY") {
    controls += '<form data-form="start-final" class="stack">' + para(t.readyDetail)
      + label(t.captain, '<select name="captainTeamId" id="captainTeamId">' + option("", t.hostOnly)
        + data.teams.filter(team => team.active).map(team => option(team.id, t.hostAnd + " " + team.name)).join("") + "</select>")
      + actions(submit(t.openFinal)) + "</form>";
  }
  if (status === "COMPLETED") controls = actions(button("reflection", t.openReflection, { className: "primary" }));

  const path = "/display?pin=" + room.pin;
  const tools = panel(heading(2, t.controls) + controls + actions(link(path, t.showDisplay, "small accent", true)
    + button("share-display", t.shareDisplay, { className: "small" })
    + button("cards", t.printCards, { className: "small" })) + networkControl(t, data.links));
  const share = state.share ? panel(para(t.projectorCopyNote) + label(t.projectorLink,
    field("share-url", 'readonly value="' + escape(state.share) + '"')) + actions(button("hide-share", t.goBack, { className: "small" })), "gold") : "";
  const recovery = state.recovery ? panel(heading(2, t.recoveryCode) + para(state.recovery, "pin") + para(t.recoveryResult)
    + actions(button("hide-recovery", t.goBack, { className: "small" })), "lime") : "";
  const reviewing = ["RESEARCH", "PAUSED"].includes(status) && (!room.pausedFrom || room.pausedFrom === "RESEARCH");
  const info = '<div class="stack">' + (lobby ? invite(t, data) : "") + tools + share + recovery
    + (reviewing ? reviews(t, data.pendingReviews) : "") + "</div>";
  const right = '<div class="stack">' + teams(t, data)
    + (data.final && status !== "PAUSED" ? finalPanel(t, data) : "")
    + (data.reflection ? reflection(t, data.reflection) : "") + "</div>";
  const finish = '<div class="actions foot-controls no-print">' + link("/host", t.back, "small")
    + button("close", t.close, { className: "small danger" }) + "</div>";
  return hero(status === "FINAL_READY" ? t.ready : t[status], room.scenarioTitle, clock(t, data.timer))
    + '<div class="cols">' + info + right + "</div>" + finish;
}

function missionPanel(t, data) {
  const mission = data.mission;
  const pending = mission.last?.status === "PENDING_REVIEW";
  const rejected = mission.last?.status === "REJECTED";
  const isExpired = data.timer?.endsAt && data.timer.remainingMs === 0;
  const input = mission.format === "review"
    ? '<textarea name="answer" id="answer" maxlength="600" required></textarea>'
    : field("answer", 'maxlength="160" autocomplete="off" required placeholder="'
      + escape(mission.format === "reference" ? t.bookExample : t.textExample) + '"');
  const form = '<form class="stack" data-form="answer" data-id="' + escape(mission.id) + '">' + label(t.answer, input)
    + actions(submit(t.submit) + button("hint", t.hint, { value: mission.id, className: "accent", disabled: Boolean(mission.hint) })) + "</form>";
  const current = pending ? para(t.pending, "band subtle") : isExpired ? para(t.timeUp, "band error") : form;
  const comment = rejected ? '<div class="band error tight">' + para(t.rejected)
    + (mission.last.comment ? "<blockquote>" + escape(mission.last.comment) + "</blockquote>" : "") + "</div>" : "";
  return panel('<div class="line">' + badge(t.mission + " " + (data.team.progress + 1) + "/3", "on")
    + badge(mission.scriptureReference) + "</div>" + heading(2, mission.title)
    + para(mission.question, "question") + comment + current
    + (mission.hint ? '<div class="band subtle tight">' + kicker(t.hintLabel) + para(mission.hint) + "</div>" : ""));
}

function teamRoom(t, data) {
  const status = data.room.status;
  const title = data.team.name;
  const head = hero(title, data.team.track ?? data.room.scenarioTitle, clock(t, data.timer));
  if (!data.team.active) return head + panel(para(t.inactiveNote, "lead"));
  if (status === "LOBBY") return head + panel(heading(2, t.lobby) + para(t.wait, "lead") + badge(formatPin(data.room.pin)));
  if (status === "PAUSED") return head + panel(heading(2, t.paused) + para(t.askPause));
  const key = data.team.key ? panel('<div class="line"><div class="tight">' + kicker(data.team.theme) + heading(2, t.yourKey)
    + "</div>" + para(data.team.key, "key") + "</div>" + para(t.shareKey), "lime") : "";
  const clues = data.team.clues.length ? panel(heading(2, t.clue) + list(data.team.clues)) : "";
  const success = ["COMPLETED", "REFLECTION"].includes(status) ? panel(heading(2, t.done) + para(t.doneDetail), "lime") : "";
  return head + (status === "RESEARCH" && data.mission ? missionPanel(t, data) : "")
    + success + (data.reflection ? reflection(t, data.reflection) : "") + key
    + (data.final && status !== "REFLECTION" ? finalPanel(t, data) : "") + clues;
}

function displayRoom(t, data) {
  const { status, scenarioTitle, maxTeams } = data.room;
  if (status === "LOBBY") {
    return hero(t.gameTitle, scenarioTitle) + invite(t, data) + teams(t, data);
  }
  if (status === "REFLECTION") return hero(t.reflection, scenarioTitle) + panel(list(data.reflection), "violet");
  if (status === "COMPLETED") return hero(t.done, t.doneDetail, "", "victory") + finalPanel(t, data);
  if (status === "FINAL_MISSION") return hero(t.final, scenarioTitle, clock(t, data.timer)) + finalPanel(t, data);

  const done = data.teams.reduce((total, team) => total + team.progress, 0);
  const statusTitle = status === "FINAL_READY" ? t.ready : t[status];
  return hero(statusTitle, scenarioTitle, clock(t, data.timer))
    + panel(heading(2, done + "/" + (data.teams.length || maxTeams) * 3 + " " + t.missionsDone)
      + (status === "RESEARCH" ? para(t.finalLocked, "muted") : ""), "violet") + teams(t, data);
}

function printCards(t, pack) {
  const cards = pack.cards.map(card => '<article class="panel stack print-card">'
    + kicker(card.theme) + heading(2, card.track) + para(t.cardsNote) + list(card.references) + "</article>").join("");
  return hero(t.cards, pack.title) + '<div class="cards">' + cards + "</div>"
    + '<div class="actions no-print">' + button("print", t.print, { className: "primary" }) + button("hide-cards", t.goBack) + "</div>";
}

export function renderScreen(state) {
  const t = dictionaries[state.lang];
  let content;
  if (state.cards) content = printCards(t, state.cards);
  else if (state.loading) content = hero(t.loading);
  else if (state.ended) content = hero(t.closed, t.closedDetail) + actions(link(state.role === "team" ? "/join" : "/host", t.goBack));
  else if (state.role === "home") content = hero(t.gameTitle, t.homeLead)
    + panel(actions(link("/host", t.homeHost, "primary") + link("/join", t.homeJoin, "accent")));
  else if (state.role === "host") content = state.data ? hostRoom(state, t) : state.rooms ? roomList(state, t) : login(t);
  else if (state.role === "team") content = state.data ? teamRoom(t, state.data) : joinForm(state, t);
  else content = state.data ? displayRoom(t, state.data) : hero(t.waitingDisplay, t.displayAuth);

  const layout = state.role === "display" || state.role === "team" ? state.role
    : state.role === "home" || (state.role === "host" && !state.data && !state.rooms) ? "entry" : "host";
  return (state.cards ? "" : topbar(state, t)) + '<main id="main" class="content stack ' + layout + '">'
    + alert(state, t) + content + "</main>";
}
