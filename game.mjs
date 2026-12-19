import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { getMission, getTrack, matchesMission, scenario } from "./scenario.mjs";

export const ROOM_LIFETIME = 12 * 60 * 60 * 1000;
const RECOVERY_LIFETIME = 15 * 60 * 1000;
const playing = ["RESEARCH", "FINAL_MISSION"];
const reviewStates = ["RESEARCH", "PAUSED"];

export class GameError extends Error {
  constructor(code, status = 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function requireThat(condition, code = "INVALID_STATE", status = 409) {
  if (!condition) throw new GameError(code, status);
}

export function token() {
  return randomBytes(24).toString("hex");
}

export function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

const activeTeams = room => room.teams.filter(team => team.active);
const phase = room => room.status === "PAUSED" ? room.pausedFrom : room.status;

function shuffled(values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1);
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

export function newPin(occupied) {
  let pin;
  do pin = String(randomInt(100000, 1000000));
  while (occupied.has(pin));
  return pin;
}

export function newRoom(pin, settings, now) {
  const { language = "en", maxTeams = 4, researchMinutes = 15, finalMinutes = 5 } = settings;
  requireThat(["en", "uk"].includes(language) && Number.isInteger(maxTeams) && maxTeams >= 2 && maxTeams <= 4
    && Number.isInteger(researchMinutes) && researchMinutes >= 1 && researchMinutes <= 90
    && Number.isInteger(finalMinutes) && finalMinutes >= 0 && finalMinutes <= 45, "VALIDATION_ERROR", 400);
  return {
    id: randomUUID(), pin, version: 1, status: "LOBBY", language, maxTeams, researchMinutes, finalMinutes,
    createdAt: now, expiresAt: now + ROOM_LIFETIME, closedAt: null, locked: false, teams: [],
    deadline: null, pausedFrom: null, remaining: null, captain: null, order: [], finalAnswers: [],
    displayToken: token()
  };
}

export function assertOpen(room, now) {
  requireThat(room.status !== "CLOSED" && room.expiresAt > now, "ROOM_EXPIRED", 410);
}

export function teamForToken(room, value) {
  if (!value) return undefined;
  const hash = digest(value);
  return room.teams.find(team => team.secret === hash);
}

function authenticatedTeam(room, teamId) {
  const team = room.teams.find(candidate => candidate.id === teamId);
  requireThat(team, "FORBIDDEN", 403);
  return team;
}

export function joinRoom(room, body, existing, now) {
  assertOpen(room, now);

  if (typeof body.recoveryCode === "string" && body.recoveryCode.trim()) {
    const hash = digest(body.recoveryCode.toUpperCase().replace(/[\s-]/g, ""));
    const team = room.teams.find(candidate => candidate.recovery?.hash === hash && candidate.recovery.expiresAt > now);
    requireThat(team, "RECOVERY_CODE_INVALID", 400);
    requireThat(!existing || existing.id === team.id, "ALREADY_IN_ROOM");
    const secret = token();
    team.recovery = null;
    team.secret = digest(secret);
    return { teamId: team.id, teamName: team.name, restored: true, secret };
  }

  if (existing) return { teamId: existing.id, teamName: existing.name, restored: true };
  requireThat(room.status === "LOBBY" && !room.locked, "ROOM_LOCKED", 423);
  requireThat(activeTeams(room).length < room.maxTeams && room.teams.length < 24, "ROOM_FULL");
  const name = typeof body.teamName === "string" ? body.teamName.normalize("NFC").trim().replace(/\s+/g, " ") : "";
  requireThat(/^[\p{L}\p{N} .!'’&-]{2,24}$/u.test(name) && /\p{L}/u.test(name)
    && name.replace(/\D/g, "").length < 7, "VALIDATION_ERROR", 400);
  requireThat(!room.teams.some(team => team.name.toLowerCase() === name.toLowerCase()), "TEAM_NAME_TAKEN");
  const secret = token();
  const team = {
    id: randomUUID(), name, secret: digest(secret), active: true, track: null, key: null,
    done: 0, hints: [], answers: [], recovery: null
  };
  room.teams.push(team);
  return { teamId: team.id, teamName: team.name, restored: false, secret };
}

function updateReadiness(room) {
  if (!activeTeams(room).every(team => team.done === 3)) return;
  if (room.status === "PAUSED") room.pausedFrom = "FINAL_READY";
  else room.status = "FINAL_READY";
  room.deadline = null;
  room.remaining = null;
}

function answerText(body, maximum) {
  requireThat(typeof body.answer === "string" && body.answer.trim().length > 0
    && body.answer.length <= maximum, "VALIDATION_ERROR", 400);
  return body.answer.trim();
}

function submissionId(value) {
  requireThat(typeof value === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value),
    "VALIDATION_ERROR", 400);
  return value;
}

function requireResearch(room, team, missionId, now) {
  requireThat(room.status === "RESEARCH");
  requireThat(team.active, "FORBIDDEN", 403);
  requireThat(room.deadline === null || room.deadline > now, "TIME_EXPIRED");
  requireThat(team.done < 3 && getMission(room.language, team.track, team.done).id === missionId, "MISSION_LOCKED");
  requireThat(!team.answers.some(row => row.status === "PENDING_REVIEW"), "ANSWER_PENDING_REVIEW");
}

function submitAnswer(room, team, body, now) {
  const id = submissionId(body.submissionId);
  const answer = answerText(body, 600);
  const previous = team.answers.find(row => row.id === id);
  if (previous) {
    requireThat(previous.missionId === body.missionId && previous.answer === answer, "SUBMISSION_ID_CONFLICT");
    return { submissionStatus: previous.initialStatus, duplicate: true };
  }

  requireResearch(room, team, body.missionId, now);
  const mission = getMission(room.language, team.track, team.done);
  const status = mission.format === "review" ? "PENDING_REVIEW"
    : matchesMission(team.track, team.done, answer) ? "CORRECT" : "INCORRECT";
  team.answers.push({ id, missionId: mission.id, status, initialStatus: status, answer, comment: "" });
  if (status === "CORRECT") {
    team.done += 1;
    updateReadiness(room);
  }
  return { submissionStatus: status, duplicate: false };
}

function submitFinal(room, team, body, now) {
  const id = submissionId(body.submissionId);
  const answer = answerText(body, 48).replace(/[\s,-]/g, "");
  const previous = room.finalAnswers.find(row => row.id === id);
  if (previous) {
    requireThat(previous.actor === (team?.id ?? "host") && previous.answer === answer, "SUBMISSION_ID_CONFLICT");
    return { correct: previous.correct, duplicate: true };
  }
  requireThat(room.status === "FINAL_MISSION");
  requireThat(!team || (team.active && team.id === room.captain), "NOT_CAPTAIN", 403);
  requireThat(room.deadline === null || room.deadline > now, "TIME_EXPIRED");
  requireThat(/^\d+$/u.test(answer) && answer.length === room.order.length * 2, "BAD_FINAL_CODE", 400);
  const expected = room.order.map(id => room.teams.find(candidate => candidate.id === id).key).join("");
  const correct = answer === expected;
  room.finalAnswers.push({ id, actor: team?.id ?? "host", answer, correct });
  if (correct) {
    room.status = "COMPLETED";
    room.deadline = null;
  }
  return { correct, duplicate: false };
}

function reviewAnswer(room, body) {
  requireThat(reviewStates.includes(room.status) && phase(room) === "RESEARCH");
  requireThat(["APPROVE", "REJECT"].includes(body.decision)
    && (body.comment === undefined || (typeof body.comment === "string" && body.comment.length <= 300)),
    "VALIDATION_ERROR", 400);
  const team = activeTeams(room).find(candidate => candidate.answers.some(item => item.id === body.submissionId));
  const row = team?.answers.find(item => item.id === body.submissionId);
  requireThat(row?.status === "PENDING_REVIEW", "ALREADY_REVIEWED");
  row.status = body.decision === "APPROVE" ? "APPROVED" : "REJECTED";
  row.comment = body.comment?.trim() ?? "";
  if (row.status === "APPROVED") {
    team.done += 1;
    updateReadiness(room);
  }
  return { submissionStatus: row.status };
}

const hostActions = {
  lock(room, body) {
    requireThat(room.status === "LOBBY");
    requireThat(typeof body.locked === "boolean", "VALIDATION_ERROR", 400);
    room.locked = body.locked;
  },
  start(room, body, now) {
    requireThat(room.status === "LOBBY");
    const teams = activeTeams(room);
    requireThat(teams.length === room.maxTeams, "NOT_ENOUGH_TEAMS");
    const keys = shuffled(Array.from({ length: 90 }, (_, index) => String(index + 10)));
    teams.forEach((team, index) => {
      team.track = index;
      team.key = keys[index];
    });
    room.status = "RESEARCH";
    room.locked = true;
    room.deadline = now + room.researchMinutes * 60_000;
  },
  pause(room, body, now) {
    requireThat([...playing, "FINAL_READY"].includes(room.status));
    room.pausedFrom = room.status;
    room.status = "PAUSED";
    room.remaining = room.deadline === null ? null : Math.max(0, room.deadline - now);
    room.deadline = null;
  },
  resume(room, body, now) {
    requireThat(room.status === "PAUSED");
    room.status = room.pausedFrom;
    room.pausedFrom = null;
    room.deadline = room.remaining === null ? null : now + room.remaining;
    room.remaining = null;
  },
  timer(room, body, now) {
    requireThat(playing.includes(phase(room)) && (room.deadline !== null || room.remaining !== null));
    requireThat(Number.isInteger(body.addSeconds) && Math.abs(body.addSeconds) <= 3600, "VALIDATION_ERROR", 400);
    const delta = body.addSeconds * 1000;
    if (room.status === "PAUSED") room.remaining = Math.max(0, room.remaining + delta);
    else room.deadline = now + Math.max(0, Math.max(0, room.deadline - now) + delta);
  },
  review: reviewAnswer,
  "team-status"(room, body) {
    requireThat(["LOBBY", "RESEARCH"].includes(phase(room)));
    const team = authenticatedTeam(room, body.teamId);
    requireThat(typeof body.active === "boolean", "VALIDATION_ERROR", 400);
    const count = activeTeams(room).length;
    if (team.active === body.active) return { duplicate: true };
    if (body.active) {
      requireThat(count < room.maxTeams && (room.status === "LOBBY" || team.track !== null), "ROOM_FULL");
    } else {
      requireThat(phase(room) === "LOBBY" || count > 1, "LAST_TEAM");
    }
    team.active = body.active;
    if (phase(room) === "RESEARCH") updateReadiness(room);
  },
  recovery(room, body, now) {
    const team = authenticatedTeam(room, body.teamId);
    const raw = randomBytes(5).toString("hex").toUpperCase();
    team.recovery = { hash: digest(raw), expiresAt: now + RECOVERY_LIFETIME };
    return { recoveryCode: raw.slice(0, 5) + "-" + raw.slice(5), expiresAt: team.recovery.expiresAt };
  },
  "final/start"(room, body, now) {
    requireThat(room.status === "FINAL_READY");
    const teams = activeTeams(room);
    const captain = body.captainTeamId || null;
    requireThat(!captain || teams.some(team => team.id === captain), "FORBIDDEN", 403);
    room.captain = captain;
    room.order = shuffled(teams.map(team => team.id));
    room.status = "FINAL_MISSION";
    room.deadline = room.finalMinutes === 0 ? null : now + room.finalMinutes * 60_000;
  },
  reflection(room) {
    requireThat(room.status === "COMPLETED");
    room.status = "REFLECTION";
  },
  close(room, body, now) {
    room.status = "CLOSED";
    room.closedAt = now;
    room.deadline = null;
    room.remaining = null;
    room.pausedFrom = null;
  }
};

export function act(room, role, teamId, action, body, now) {
  assertOpen(room, now);
  const team = role === "team" ? authenticatedTeam(room, teamId) : null;
  if (action === "final/submit") return submitFinal(room, team, body, now);
  if (role === "host") {
    requireThat(Object.hasOwn(hostActions, action), "FORBIDDEN", 403);
    return hostActions[action](room, body, now);
  }
  if (action === "answers") return submitAnswer(room, team, body, now);
  if (action === "hints") {
    requireResearch(room, team, body.missionId, now);
    const mission = getMission(room.language, team.track, team.done);
    if (team.hints.includes(mission.id)) return { hint: mission.hint, duplicate: true };
    team.hints.push(mission.id);
    return { hint: mission.hint };
  }
  throw new GameError("FORBIDDEN", 403);
}

function timerFor(room, now) {
  const currentPhase = phase(room);
  if (!playing.includes(currentPhase)) return null;
  if (room.status === "PAUSED") return { paused: true, remainingMs: room.remaining };
  if (room.deadline === null) return { unlimited: true };
  return { endsAt: room.deadline, remainingMs: Math.max(0, room.deadline - now) };
}

function teamProgress(room, team, now, seen) {
  return {
    id: team.id, name: team.name, active: team.active, progress: team.done,
    online: now - (seen.get(team.id) ?? 0) < 35_000,
    track: team.track === null ? null : getTrack(room.language, team.track).name
  };
}

function finalFor(room, role, team) {
  if (!room.order.length) return null;
  const solved = ["COMPLETED", "REFLECTION"].includes(room.status);
  const rows = room.order.map(id => room.teams.find(candidate => candidate.id === id));
  return {
    prompt: scenario.prompt[room.language],
    situations: rows.map(row => getTrack(room.language, row.track).situation),
    attempts: room.finalAnswers.length,
    canSubmit: room.status === "FINAL_MISSION" && (role === "host" || team?.id === room.captain),
    solution: solved ? rows.map(row => ({
      theme: getTrack(room.language, row.track).theme, key: row.key
    })) : null
  };
}

export function roomSummary(room, now) {
  return {
    pin: room.pin, status: room.expiresAt <= now ? "EXPIRED" : room.status, language: room.language,
    createdAt: room.createdAt, maxTeams: room.maxTeams, activeTeams: activeTeams(room).length
  };
}

export function snapshot(room, role, teamId, now, seen) {
  const summary = roomSummary(room, now);
  const team = role === "team" ? authenticatedTeam(room, teamId) : null;
  const base = {
    role, room: { ...summary, version: room.version, locked: room.locked, pausedFrom: room.pausedFrom,
      scenarioTitle: scenario.title[room.language] },
    serverNow: now, timer: timerFor(room, now), final: finalFor(room, role, team),
    reflection: room.status === "REFLECTION" ? scenario.reflection[room.language] : null
  };

  if (role === "team") {
    let mission = null;
    const track = team.track === null ? null : getTrack(room.language, team.track);
    const clues = track?.tasks.slice(0, team.done).map(task => task[6]) ?? [];
    if (track && team.done < 3 && team.active) {
      const { criteria, hint, clue, ...current } = getMission(room.language, team.track, team.done);
      const usedHint = team.hints.includes(current.id);
      const last = team.answers.findLast(row => row.missionId === current.id);
      mission = { ...current, hint: usedHint ? hint : null, last: last ? { status: last.status, comment: last.comment } : null };
    }
    return { ...base, team: { ...teamProgress(room, team, now, seen), key: team.done === 3 ? team.key : null,
      theme: team.done === 3 ? track.theme : null, clues }, mission };
  }

  const teams = (role === "host" ? room.teams : activeTeams(room)).map(row => {
    const progress = teamProgress(room, row, now, seen);
    if (role !== "host") {
      const { id, ...publicProgress } = progress;
      return { ...publicProgress, hasKey: row.done === 3 };
    }
    return { ...progress, key: row.done === 3 ? row.key : null, hintsUsed: row.hints.length,
      recoveryPending: row.recovery?.expiresAt > now };
  });

  if (role === "display") return { ...base, teams };
  const pendingReviews = activeTeams(room).flatMap(row => {
    const answer = row.answers.find(item => item.status === "PENDING_REVIEW");
    if (!answer) return [];
    const mission = getMission(room.language, row.track, row.done);
    return [{ id: answer.id, teamName: row.name, question: mission.question, reference: mission.scriptureReference,
      criteria: mission.criteria, answer: answer.answer }];
  });
  return { ...base, teams, pendingReviews, displayToken: room.displayToken };
}
