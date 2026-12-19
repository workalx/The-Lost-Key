import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createGameServer } from "../server.mjs";
import { qrPng } from "../qr.mjs";

const hostCode = "test-host-482913";

async function start(directory, clock = Date.now, addresses = []) {
  const { server, closeStreams } = createGameServer({ dataDirectory: directory, hostCode, clock, addresses });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    base: "http://127.0.0.1:" + server.address().port,
    async close() {
      if (!server.listening) return;
      closeStreams();
      await new Promise(resolve => server.close(resolve));
    }
  };
}

function client(base) {
  const jar = new Map();
  return async (path, payload, expected = 200) => {
    const headers = { Cookie: [...jar].map(([key, value]) => key + "=" + value).join("; ") };
    const response = await fetch(base + path, payload === undefined ? { headers } : {
      headers: { ...headers, "Content-Type": "application/json" }, method: "POST", body: JSON.stringify(payload)
    });
    for (const received of response.headers.getSetCookie()) {
      const [key, value] = received.split(";")[0].split("=");
      if (value) jar.set(key, value);
      else jar.delete(key);
    }
    if (response.headers.get("content-type")?.includes("image/png")) {
      assert.equal(response.status, expected);
      return new Uint8Array(await response.arrayBuffer());
    }
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return body;
  };
}

async function setup(t, clock = Date.now, addresses = []) {
  const directory = await mkdtemp(join(tmpdir(), "lost-key-test-"));
  const service = await start(directory, clock, addresses);
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const host = client(service.base);
  await host("/api/host/session", { code: hostCode });
  return { ...service, directory, host };
}

function roomRoute(pin, action, role) {
  return "/api/rooms/" + pin + "/" + action + "?view=" + role;
}

async function current(team, pin) {
  return team(roomRoute(pin, "snapshot", "team"));
}

async function answer(team, pin, text, id = randomUUID()) {
  const { mission } = await current(team, pin);
  return team(roomRoute(pin, "answers", "team"), { missionId: mission.id, submissionId: id, answer: text });
}

test("four separate teams and the projector finish the game, with synchronized role views", async t => {
  let time = Date.now();
  const { base, host } = await setup(t, () => time);
  const anonymous = client(base);
  const display = client(base);
  const { pin, joinUrl } = await host("/api/rooms", { language: "uk", researchMinutes: 1 }, 201);
  const hr = (action, payload, status) => host(roomRoute(pin, action, "host"), payload, status);

  assert.match(joinUrl, /^http:\/\/127\.0\.0\.1:\d+\/join\?pin=\d{6}$/);
  assert.equal((await anonymous(roomRoute(pin, "snapshot", "display"), undefined, 403)).error.code, "FORBIDDEN");
  const lobbyHost = await hr("snapshot");
  assert.equal(lobbyHost.room.language, "uk");
  await display(roomRoute(pin, "display-session", "display"), { code: lobbyHost.displayToken });
  const displayPath = roomRoute(pin, "snapshot", "display");
  const lobbyDisplay = await display(displayPath);
  assert.equal(lobbyDisplay.links.joinUrl, joinUrl);
  assert.equal(lobbyDisplay.displayToken, undefined);
  const qr = await anonymous("/api/rooms/" + pin + "/qr.png");
  assert.deepEqual([...qr.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal((await hr("start", {}, 409)).error.code, "NOT_ENOUGH_TEAMS");

  await hr("lock", { locked: true });
  await anonymous("/api/rooms/join", { pin, teamName: "Another Team" }, 423);
  await hr("lock", { locked: false });
  const teams = names().map(() => client(base));
  const members = await Promise.all(teams.map((team, index) => team("/api/rooms/join", {
    pin, teamName: names()[index]
  }, 201)));
  await anonymous("/api/rooms/join", { pin, teamName: "Another Team" }, 409);
  assert.equal((await hr("snapshot")).teams.length, 4);

  // An independent authenticated display receives a version notification on mutation.
  const displaySession = await fetch(base + roomRoute(pin, "display-session", "display"), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: lobbyHost.displayToken })
  });
  assert.equal(displaySession.status, 200);
  const events = await fetch(base + roomRoute(pin, "events", "display"), {
    headers: { Cookie: displaySession.headers.getSetCookie()[0].split(";")[0] }
  });
  const reader = events.body.getReader();
  t.after(() => reader.cancel().catch(() => {}));
  const decoder = new TextDecoder();
  assert.match(decoder.decode((await reader.read()).value), /event: version/);
  await hr("start", {});
  assert.match(decoder.decode((await reader.read()).value), /event: version/);
  await reader.cancel();

  const first = await current(teams[0], pin);
  assert.equal(first.mission.hint, null);
  assert.equal(first.team.key, null);
  assert.equal(first.mission.criteria, undefined);
  assert.equal(first.teams, undefined);
  assert.equal(first.mission.clue, undefined);
  assert.equal((await display(displayPath)).links, undefined);
  assert.equal((await teams[0](displayPath, undefined, 403)).error.code, "FORBIDDEN");
  await teams[0](roomRoute(pin, "hints", "team"), { missionId: first.mission.id });
  assert.match((await current(teams[0], pin)).mission.hint, /вірша/);

  await hr("pause", {});
  const remaining = (await current(teams[0], pin)).timer.remainingMs;
  time += 180_000;
  assert.equal((await current(teams[0], pin)).timer.remainingMs, remaining);
  await hr("resume", {});
  time += 61_000;
  const expired = await teams[0](roomRoute(pin, "answers", "team"), {
    missionId: first.mission.id, submissionId: randomUUID(), answer: "твоє слово"
  }, 409);
  assert.equal(expired.error.code, "TIME_EXPIRED");
  await hr("timer", { addSeconds: 120 });

  const initial = { missionId: first.mission.id, submissionId: randomUUID(), answer: "Твоє слово!" };
  const delivered = await Promise.all([0, 1].map(() => teams[0](roomRoute(pin, "answers", "team"), initial)));
  assert.deepEqual(delivered.map(item => item.duplicate).sort(), [false, true]);
  assert.equal((await current(teams[0], pin)).team.progress, 1);

  await answer(teams[0], pin, "на камені");
  const firstReviewId = randomUUID();
  assert.equal((await answer(teams[0], pin, "Перша відповідь", firstReviewId)).submissionStatus, "PENDING_REVIEW");
  assert.equal((await hr("snapshot")).pendingReviews[0].answer, "Перша відповідь");
  assert.equal((await display(displayPath)).pendingReviews, undefined);
  await hr("review", { submissionId: firstReviewId, decision: "REJECT", comment: "Наведіть конкретну дію." });
  assert.equal((await current(teams[0], pin)).mission.last.comment, "Наведіть конкретну дію.");
  const secondReviewId = randomUUID();
  await answer(teams[0], pin, "Допоможу однокласнику.", secondReviewId);
  await hr("review", { submissionId: secondReviewId, decision: "APPROVE" });

  await answer(teams[1], pin, "усе писання");
  await answer(teams[1], pin, "виконавцем слова");
  const thirdReviewId = randomUUID();
  await answer(teams[1], pin, "Думки та наміри серця", thirdReviewId);
  await hr("review", { submissionId: thirdReviewId, decision: "APPROVE" });

  await answer(teams[2], pin, "твоє слово");
  await answer(teams[2], pin, "Мт. 4:4");
  await answer(teams[2], pin, "меч духовний");

  await answer(teams[3], pin, "надію");
  await answer(teams[3], pin, "істина");
  await answer(teams[3], pin, "про Ісуса Христа");
  assert.equal((await hr("snapshot")).room.status, "FINAL_READY");
  assert.equal((await display(displayPath)).teams.every(team => team.hasKey && team.key === undefined), true);

  await hr("final/start", { captainTeamId: members[0].teamId });
  const final = await display(displayPath);
  assert.equal(final.final.canSubmit, false);
  assert.equal(final.final.solution, null);
  const teamStates = await Promise.all(teams.map(team => current(team, pin)));
  assert.equal(teamStates[0].final.canSubmit, true);
  assert.equal(teamStates[1].final.canSubmit, false);
  const finalCode = final.final.situations.map(situation => {
    const matching = [
      ["складне рішення", 0], ["жити мудро", 1], ["тиснуть", 2], ["підбадьорення", 3]
    ].find(([fragment]) => situation.includes(fragment));
    return teamStates[matching[1]].team.key;
  }).join("-");
  await teams[1](roomRoute(pin, "final/submit", "team"), { answer: finalCode, submissionId: randomUUID() }, 403);
  const failed = await teams[0](roomRoute(pin, "final/submit", "team"), {
    answer: "00-00-00-00", submissionId: randomUUID()
  });
  assert.equal(failed.correct, false);
  const finalSubmission = { answer: finalCode, submissionId: randomUUID() };
  assert.equal((await teams[0](roomRoute(pin, "final/submit", "team"), finalSubmission)).correct, true);
  assert.equal((await teams[0](roomRoute(pin, "final/submit", "team"), finalSubmission)).duplicate, true);
  assert.equal((await display(displayPath)).final.solution.length, 4);
  await hr("reflection", {});
  assert.equal((await display(displayPath)).reflection.length, 3);
  await hr("close", {});
  assert.equal((await display(displayPath, undefined, 410)).error.code, "ROOM_EXPIRED");
});

function names() {
  return ["Navigators", "Readers", "Guardians", "Seekers"];
}

test("recovery codes rotate access, preserving progress across restart and deactivation", async t => {
  const { base, host, close, directory } = await setup(t);
  const { pin } = await host("/api/rooms", { maxTeams: 2, finalMinutes: 0 }, 201);
  const first = client(base);
  const second = client(base);
  const firstMember = await first("/api/rooms/join", { pin, teamName: "First Team" }, 201);
  const secondMember = await second("/api/rooms/join", { pin, teamName: "Second Team" }, 201);
  await host(roomRoute(pin, "start", "host"), {});
  await answer(first, pin, "God's word");
  const issued = await host(roomRoute(pin, "recovery", "host"), { teamId: firstMember.teamId });
  const collision = await second("/api/rooms/join", { pin, recoveryCode: issued.recoveryCode }, 409);
  assert.equal(collision.error.code, "ALREADY_IN_ROOM");
  assert.equal((await current(second, pin)).team.name, secondMember.teamName);
  const replacement = client(base);
  await replacement("/api/rooms/join", { pin, recoveryCode: issued.recoveryCode });
  await first(roomRoute(pin, "snapshot", "team"), undefined, 403);
  assert.equal((await current(replacement, pin)).team.progress, 1);
  await client(base)("/api/rooms/join", { pin, recoveryCode: issued.recoveryCode }, 400);

  await close();
  const restarted = await start(directory);
  t.after(restarted.close);
  const restoredHost = client(restarted.base);
  await restoredHost("/api/host/session", { code: hostCode });
  const stored = await restoredHost(roomRoute(pin, "snapshot", "host"));
  assert.equal(stored.room.status, "RESEARCH");
  assert.equal(stored.teams[0].progress, 1);
  await restoredHost(roomRoute(pin, "team-status", "host"), { teamId: secondMember.teamId, active: false });
  const recoveredAgain = await restoredHost(roomRoute(pin, "recovery", "host"), { teamId: firstMember.teamId });
  const returning = client(restarted.base);
  await returning("/api/rooms/join", { pin, recoveryCode: recoveredAgain.recoveryCode });
  await answer(returning, pin, "rock");
  const id = randomUUID();
  await answer(returning, pin, "Help a new student.", id);
  await restoredHost(roomRoute(pin, "review", "host"), { submissionId: id, decision: "APPROVE" });
  await restoredHost(roomRoute(pin, "final/start", "host"), {});
  assert.deepEqual((await current(returning, pin)).timer, { unlimited: true });
  const key = (await current(returning, pin)).team.key;
  const solved = await restoredHost(roomRoute(pin, "final/submit", "host"), { answer: key, submissionId: randomUUID() });
  assert.equal(solved.correct, true);
});

test("the selected LAN address stays in sync across the host, projector, and QR and survives restart", async t => {
  const addresses = ["192.168.4.12", "10.16.1.20"];
  const { host, base, close, directory } = await setup(t, Date.now, addresses);
  const display = client(base);
  const created = await host("/api/rooms", {}, 201);
  const pin = created.pin;
  const hostPath = roomRoute(pin, "snapshot", "host");
  const displayPath = roomRoute(pin, "snapshot", "display");
  const networkPath = roomRoute(pin, "network", "host");
  assert.deepEqual(created.network, { addresses, selected: null });
  assert.equal(new URL(created.joinUrl).hostname, addresses[0]);

  const original = await host(hostPath);
  await display(roomRoute(pin, "display-session", "display"), { code: original.displayToken });
  assert.equal((await display(networkPath, { address: addresses[1] }, 403)).error.code, "FORBIDDEN");
  assert.equal((await host(networkPath, { address: "203.0.113.10" }, 400)).error.code, "NETWORK_ADDRESS_INVALID");
  const selected = await host(networkPath, { address: addresses[1] });
  assert.equal(new URL(selected.joinUrl).hostname, addresses[1]);
  const projected = await display(displayPath);
  assert.equal(projected.links.joinUrl, selected.joinUrl);
  assert.equal(projected.links.network, undefined);
  assert.deepEqual(await display(projected.links.qrUrl), new Uint8Array(qrPng(selected.joinUrl)));
  assert.notEqual(projected.links.qrUrl, original.links.qrUrl);

  await close();
  const restarted = await start(directory, Date.now, addresses);
  t.after(restarted.close);
  const restored = client(restarted.base);
  await restored("/api/host/session", { code: hostCode });
  assert.equal((await restored(hostPath)).links.network.selected, addresses[1]);
  const disconnected = addresses.pop();
  const fallback = await restored(hostPath);
  assert.equal(fallback.links.network.selected, null);
  assert.equal(new URL(fallback.links.joinUrl).hostname, addresses[0]);
  assert.equal((await restored(networkPath, { address: disconnected }, 400)).error.code, "NETWORK_ADDRESS_INVALID");
});
