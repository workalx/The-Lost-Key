import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  GameError, ROOM_LIFETIME, act, assertOpen, digest, joinRoom, newPin, newRoom, roomSummary, snapshot,
  teamForToken, token
} from "./game.mjs";
import { getMission, getTrack, scenario } from "./scenario.mjs";
import { qrPng } from "./qr.mjs";

const projectDirectory = fileURLToPath(new URL(".", import.meta.url));
const publicDirectory = join(projectDirectory, "public");
const pages = new Set(["/", "/host", "/join", "/display"]);
const assets = new Map([
  ["/styles.css", "text/css; charset=utf-8"],
  ["/app.mjs", "text/javascript; charset=utf-8"],
  ["/i18n.mjs", "text/javascript; charset=utf-8"],
  ["/views.mjs", "text/javascript; charset=utf-8"]
]);
const { version: appVersion } = JSON.parse(readFileSync(join(projectDirectory, "package.json"), "utf8"));

function locations() {
  let interfaces;
  try {
    interfaces = networkInterfaces();
  } catch (error) {
    if (error.code === "ERR_SYSTEM_ERROR") return [];
    throw error;
  }
  return [...new Set(Object.values(interfaces).flatMap(addresses => addresses ?? [])
    .filter(address => address.family === "IPv4" && !address.internal && !address.address.startsWith("169.254."))
    .map(address => address.address))].sort((a, b) => Number(b.startsWith("192.168.")) - Number(a.startsWith("192.168.")));
}

function loadStore(dataDirectory) {
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const path = join(dataDirectory, "rooms.json");
  const stored = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { schema: 1, rooms: [] };
  if (stored.schema !== 1 || !Array.isArray(stored.rooms)) throw new Error("Unrecognized room database");
  const rooms = new Map(stored.rooms.map(room => [room.pin, room]));
  return {
    rooms,
    commit(next) {
      const values = new Map(rooms).set(next.pin, next);
      const temporary = path + "." + randomUUID() + ".tmp";
      try {
        writeFileSync(temporary, JSON.stringify({ schema: 1, rooms: [...values.values()] }), {
          flag: "wx", mode: 0o600, flush: true
        });
        renameSync(temporary, path);
      } catch (error) {
        rmSync(temporary, { force: true });
        throw error;
      }
      rooms.set(next.pin, next);
    }
  };
}

function json(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new GameError("VALIDATION_ERROR", 400);
  if (Number(req.headers["content-length"]) > 16_384) throw new GameError("BODY_TOO_LARGE", 413);
  let size = 0;
  const parts = [];
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > 16_384) {
      req.resume();
      throw new GameError("BODY_TOO_LARGE", 413);
    }
    parts.push(part);
  }
  try {
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Expected object");
    return body;
  } catch {
    throw new GameError("VALIDATION_ERROR", 400);
  }
}

function cookie(req, name) {
  return (req.headers.cookie ?? "").split(";").map(part => part.trim())
    .find(part => part.startsWith(name + "="))?.slice(name.length + 1);
}

function sessionCookie(name, value, secure, age = ROOM_LIFETIME / 1000) {
  return name + "=" + value + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + age + (secure ? "; Secure" : "");
}

function equalSecret(left, right) {
  return typeof left === "string" && timingSafeEqual(Buffer.from(digest(left), "hex"), Buffer.from(digest(right), "hex"));
}

function normalizeOrigin(baseUrl) {
  if (!baseUrl) return null;
  const url = new URL(baseUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || Buffer.byteLength(url.origin + "/join?pin=000000") > 78) {
    throw new Error("GAME_BASE_URL must be an HTTP(S) origin short enough for the room QR code");
  }
  return url;
}

export function createGameServer(options = {}) {
  const clock = options.clock ?? Date.now;
  const configuredOrigin = normalizeOrigin(options.baseUrl);
  const availableAddresses = () => options.addresses ?? locations();
  const hostCode = options.hostCode ?? randomBytes(5).toString("hex").toUpperCase();
  if (hostCode.trim().length < 8) throw new Error("GAME_HOST_CODE must have at least 8 characters");
  const hostSession = token();
  const store = loadStore(options.dataDirectory ?? join(projectDirectory, "data"));
  const seen = new Map();
  const subscriptions = new Map();
  const limits = new Map();
  let sweepAt = 0;

  function checkRate(key, maximum, interval = 60_000) {
    const now = clock();
    if (now >= sweepAt) {
      for (const [id, window] of limits) if (window.expires <= now) limits.delete(id);
      for (const [id, at] of seen) if (at + 120_000 <= now) seen.delete(id);
      sweepAt = now + 60_000;
    }
    const window = limits.get(key);
    if (!window || window.expires <= now) {
      limits.set(key, { count: 1, expires: now + interval });
      return;
    }
    if (window.count >= maximum) throw new GameError("RATE_LIMITED", 429);
    window.count += 1;
  }

  function roomByPin(pin) {
    const room = store.rooms.get(pin);
    if (!room) throw new GameError("ROOM_NOT_FOUND", 404);
    return room;
  }

  function secureCookie(req) {
    return configuredOrigin?.protocol === "https:" && configuredOrigin.host === req.headers.host;
  }

  function publicOrigin(room, req, addresses) {
    if (configuredOrigin) return configuredOrigin.origin;
    const port = server.address().port;
    if (addresses.includes(room.joinAddress)) return "http://" + room.joinAddress + ":" + port;
    const requested = req.headers.host?.split(":")[0];
    const address = addresses.includes(requested) ? requested : addresses[0] ?? "127.0.0.1";
    return "http://" + address + ":" + port;
  }

  function decorate(room, req, host = false) {
    const addresses = availableAddresses();
    const origin = publicOrigin(room, req, addresses);
    return {
      joinUrl: origin + "/join?pin=" + room.pin,
      qrUrl: "/api/rooms/" + room.pin + "/qr.png?origin=" + encodeURIComponent(origin),
      ...(host && !configuredOrigin ? {
        network: { addresses, selected: addresses.includes(room.joinAddress) ? room.joinAddress : null }
      } : {})
    };
  }

  function rememberTeam(req, room) {
    return teamForToken(room, cookie(req, "lk_team_" + room.pin));
  }

  function authorize(req, room, role) {
    const host = equalSecret(cookie(req, "lk_host"), hostSession);
    if (role === "host" && host) return { role };
    if (role === "display" && (host || equalSecret(cookie(req, "lk_display_" + room.pin), room.displayToken))) {
      return { role };
    }
    if (role === "team") {
      const team = rememberTeam(req, room);
      if (team) return { role, teamId: team.id };
    }
    throw new GameError("FORBIDDEN", 403);
  }

  function publish(room) {
    for (const subscriber of subscriptions.get(room.pin) ?? []) {
      subscriber.res.write("event: version\ndata: " + room.version + "\n\n");
      try {
        if (subscriber.role !== "host") assertOpen(room, clock());
        authorize(subscriber.req, room, subscriber.role);
      } catch {
        subscriber.res.end();
      }
    }
  }

  function stream(req, res, room, role) {
    const group = subscriptions.get(room.pin) ?? new Set();
    if (group.size >= 60) throw new GameError("RATE_LIMITED", 429);
    subscriptions.set(room.pin, group);
    res.writeHead(200, {
      "Content-Type": "text/event-stream", "Connection": "keep-alive", "X-Accel-Buffering": "no"
    });
    res.write("retry: 2000\nevent: version\ndata: " + room.version + "\n\n");
    const subscriber = { req, res, role };
    group.add(subscriber);
    const interval = setInterval(() => {
      if (room.expiresAt <= clock()) {
        res.end();
        return;
      }
      res.write(": heartbeat\n\n");
    }, 15_000);
    res.on("close", () => {
      clearInterval(interval);
      group.delete(subscriber);
      if (group.size === 0) subscriptions.delete(room.pin);
    });
  }

  async function route(req, res) {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    const method = req.method;
    const ip = req.socket.remoteAddress ?? "local";
    if (method === "POST") {
      const origin = req.headers.origin;
      if (origin && !["http://" + req.headers.host, "https://" + req.headers.host, configuredOrigin?.origin].includes(origin)) {
        throw new GameError("FORBIDDEN", 403);
      }
      if (req.headers["sec-fetch-site"] === "cross-site") throw new GameError("FORBIDDEN", 403);
    }

    if (method === "GET" && pages.has(path)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(readFileSync(join(publicDirectory, "index.html")));
      return;
    }
    if (method === "GET" && assets.has(path)) {
      res.writeHead(200, { "Content-Type": assets.get(path) });
      res.end(readFileSync(join(publicDirectory, path.slice(1))));
      return;
    }
    if (method === "GET" && path === "/api/health") {
      json(res, 200, { ok: true, version: appVersion, storage: "local" });
      return;
    }

    if (method === "POST" && path === "/api/host/session") {
      checkRate("login:" + ip, 20);
      const { code } = await readJson(req);
      if (!equalSecret(typeof code === "string" ? code.trim() : "", hostCode)) throw new GameError("LOGIN_INVALID", 401);
      json(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("lk_host", hostSession, secureCookie(req)) });
      return;
    }
    if (method === "POST" && path === "/api/host/logout") {
      json(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("lk_host", "", secureCookie(req), 0) });
      return;
    }

    if (path === "/api/rooms" && ["GET", "POST"].includes(method)) {
      authorize(req, null, "host");
      if (method === "GET") {
        const now = clock();
        const rooms = [...store.rooms.values()].reverse().map(room => roomSummary(room, now))
          .filter(room => !["CLOSED", "EXPIRED"].includes(room.status));
        json(res, 200, { rooms });
        return;
      }
      checkRate("create:" + ip, 20);
      const body = await readJson(req);
      const pin = newPin(store.rooms);
      const room = newRoom(pin, body, clock());
      store.commit(room);
      json(res, 201, { pin, ...decorate(room, req, true) });
      return;
    }
    if (method === "POST" && path === "/api/rooms/join") {
      checkRate("join:" + ip, 40);
      const body = await readJson(req);
      if (typeof body.pin !== "string" || !/^\d{6}$/.test(body.pin)) throw new GameError("VALIDATION_ERROR", 400);
      const current = roomByPin(body.pin);
      const room = structuredClone(current);
      const { secret, ...result } = joinRoom(room, body, rememberTeam(req, current), clock());
      if (secret) {
        room.version += 1;
        store.commit(room);
        publish(room);
      }
      seen.set(result.teamId, clock());
      const headers = secret ? { "Set-Cookie": sessionCookie("lk_team_" + room.pin, secret, secureCookie(req)) } : {};
      json(res, result.restored ? 200 : 201, { ...result, pin: room.pin, language: room.language }, headers);
      return;
    }

    const match = /^\/api\/rooms\/(\d{6})\/([a-z.-]+(?:\/[a-z]+)?)$/.exec(path);
    if (!match) throw new GameError("NOT_FOUND", 404);
    const [, pin, action] = match;
    let room = roomByPin(pin);
    const now = clock();

    if (method === "GET" && action === "qr.png") {
      checkRate("qr:" + ip, 120);
      assertOpen(room, now);
      if (room.status !== "LOBBY" || room.locked) throw new GameError("ROOM_LOCKED", 423);
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(qrPng(decorate(room, req).joinUrl));
      return;
    }
    if (method === "POST" && action === "display-session") {
      checkRate("display:" + ip, 30);
      const body = await readJson(req);
      room = roomByPin(pin);
      assertOpen(room, clock());
      if (!equalSecret(body.code, room.displayToken)) throw new GameError("FORBIDDEN", 403);
      json(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("lk_display_" + pin, room.displayToken, secureCookie(req)) });
      return;
    }
    if (method === "POST" && action === "network") {
      authorize(req, room, "host");
      checkRate("network:" + ip, 30);
      const { address } = await readJson(req);
      room = roomByPin(pin);
      assertOpen(room, clock());
      if (configuredOrigin || (address !== null && !availableAddresses().includes(address))) {
        throw new GameError("NETWORK_ADDRESS_INVALID", 400);
      }
      if ((room.joinAddress ?? null) !== address) {
        room = { ...room, joinAddress: address, version: room.version + 1 };
        store.commit(room);
        publish(room);
      }
      json(res, 200, { version: room.version, ...decorate(room, req, true) });
      return;
    }
    if (method === "GET" && action === "cards") {
      authorize(req, room, "host");
      const cards = Array.from({ length: room.maxTeams }, (_, index) => ({
        track: getTrack(room.language, index).name, theme: getTrack(room.language, index).theme,
        references: Array.from({ length: 3 }, (_, number) => getMission(room.language, index, number).scriptureReference)
      }));
      json(res, 200, { language: room.language, title: scenario.title[room.language], cards });
      return;
    }

    const role = url.searchParams.get("view") ?? "team";
    if (role !== "host") assertOpen(room, now);
    const access = authorize(req, room, role);
    const identity = access.teamId ?? ip + ":" + role;
    if (method === "GET" && action === "events") {
      checkRate("stream:" + identity, 75);
      if (access.teamId) seen.set(access.teamId, now);
      stream(req, res, room, role);
      return;
    }
    if (method === "GET" && action === "snapshot") {
      checkRate("snapshot:" + identity + ":" + pin, 180);
      if (access.teamId) seen.set(access.teamId, now);
      const value = snapshot(room, role, access.teamId, now, seen);
      if (role === "host" || (role === "display" && room.status === "LOBBY" && !room.locked)) {
        value.links = decorate(room, req, role === "host");
      }
      json(res, 200, value);
      return;
    }
    if (method === "POST" && role !== "display") {
      const maximum = role === "host" ? 160 : action === "answers" ? 30 : 50;
      checkRate("action:" + identity + ":" + action + ":" + pin, maximum);
      const body = await readJson(req);
      // Read and authorize again after awaiting the body, then commit synchronously as one operation.
      room = structuredClone(roomByPin(pin));
      const currentAccess = authorize(req, room, role);
      const result = act(room, role, currentAccess.teamId, action, body, clock()) ?? {};
      if (!result.duplicate) {
        room.version += 1;
        store.commit(room);
        publish(room);
      }
      json(res, 200, { ...result, version: room.version, status: room.status });
      return;
    }
    throw new GameError("NOT_FOUND", 404);
  }

  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader("X-Frame-Options", "DENY");
    const requestId = randomUUID();
    res.setHeader("X-Request-Id", requestId);
    route(req, res).catch(error => {
      if (res.destroyed || res.headersSent) {
        res.end();
        return;
      }
      const known = error instanceof GameError;
      if (!known) console.error(requestId, error);
      const headers = error.status === 429 ? { "Retry-After": "60" } : {};
      json(res, known ? error.status : 500, { error: {
        code: known ? error.code : "INTERNAL_ERROR", requestId
      } }, headers);
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 20_000;

  function closeStreams() {
    for (const group of subscriptions.values()) for (const subscriber of group) subscriber.res.end();
  }
  return { server, hostCode, addresses: availableAddresses(), closeStreams };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const port = Number(process.env.PORT ?? 8080);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 to 65535");
    const instance = createGameServer({
      dataDirectory: process.env.GAME_DATA_DIR,
      baseUrl: process.env.GAME_BASE_URL,
      hostCode: process.env.GAME_HOST_CODE
    });
    instance.server.on("error", error => {
      console.error("Could not start The Lost Key.", error.message);
      process.exitCode = 1;
    });
    instance.server.listen(port, process.env.HOST ?? "0.0.0.0", () => {
      console.log("\nThe Lost Key / Загублений ключ\n");
      console.log("Host / Ведучий: http://localhost:" + port + "/host");
      for (const address of instance.addresses) console.log("Wi-Fi: http://" + address + ":" + port);
      console.log("Host code / Код ведучого: " + (process.env.GAME_HOST_CODE ? "(GAME_HOST_CODE)" : instance.hostCode) + "\n");
      if (process.platform === "win32" && process.argv.includes("--open")) {
        execFile("rundll32.exe", ["url.dll,FileProtocolHandler", "http://localhost:" + port + "/host"], error => {
          if (error) console.log("Open the host link manually. / Відкрийте посилання ведучого вручну.");
        });
      }
    });
    const stop = () => {
      instance.closeStreams();
      instance.server.close();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
