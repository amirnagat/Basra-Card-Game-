// Online rooms for Basra. One Durable Object = one room with two seats.
// The server deals, checks every move, and sends each player only what that player may see.
import { DurableObject } from "cloudflare:workers";
import { initGame, applyMove, viewFor, matchWinner, randomInt, REACTIONS, MODE, PHASE } from "../../src/engine.js";

const CODE = /^[a-z2-9]{12}$/;                       // ~59 random bits: a room cannot be guessed
const SHORT = /^[0-9]{6}$/;                         // easy to read out loud, so it is short-lived and rate limited
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";   // no look-alike characters
const MAX_MESSAGE = 300;            // characters
const MAX_SOCKETS = 6;              // per room
const FLOOD = { count: 25, ms: 5000 };
const REACTION_GAP_MS = 1000;       // one reaction per second
const MAX_IDLE_TURNS = 3;           // turns in a row that ran out of time
const STALE_MS = 25_000;            // no ping for this long = phone asleep or offline
const WAIT_MS = 60 * 60_000;        // an invitation lives one hour
const OVER_MS = 10 * 60_000;        // a finished room lives ten minutes

const newCode = () => Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const hash = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get("Origin") ?? "";
    const allowed = env.ALLOWED_ORIGINS.split(",").map(s => s.trim()).includes(origin);
    const headers = { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", Vary: "Origin", ...(allowed && { "Access-Control-Allow-Origin": origin }) };
    const reply = (status, body) => Response.json(body, { status, headers });

    if (url.pathname === "/health") return reply(200, { ok: true });
    if (!allowed) return reply(403, { error: "origin" });
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";

    if (url.pathname === "/rooms" && request.method === "POST") {
      if (!(await env.CREATE_LIMIT.limit({ key: ip })).success) return reply(429, { error: "busy" });
      const code = newCode();
      await env.ROOMS.get(env.ROOMS.idFromName(code)).create(code);
      return reply(201, { code });
    }

    // Six digits -> the real room code. Few tries per minute, so codes cannot be guessed one by one.
    const s = url.pathname.match(/^\/codes\/([^/]+)$/);
    if (s && request.method === "GET") {
      if (!(await env.GUESS_LIMIT.limit({ key: ip })).success) return reply(429, { error: "tries" });
      const code = SHORT.test(s[1]) ? await env.SHORT_CODES.get(env.SHORT_CODES.idFromName(s[1])).find() : null;
      return code ? reply(200, { code }) : reply(404, { error: "code" });
    }

    const m = url.pathname.match(/^\/rooms\/([^/]+)$/);
    if (m && request.method === "GET") {
      if (!CODE.test(m[1])) return reply(404, { error: "missing" });
      if (request.headers.get("Upgrade") !== "websocket") return reply(426, { error: "websocket" });
      if (!(await env.CONNECT_LIMIT.limit({ key: ip })).success) return reply(429, { error: "busy" });
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
    }
    return reply(404, { error: "missing" });
  },
};

// One object per six-digit code: remembers which room it opens, until it expires or the friend has joined
export class ShortCode extends DurableObject {
  async find() {
    const c = await this.ctx.storage.get("code");
    return c && c.until > Date.now() ? c.room : null;
  }
  async claim(room, until) {
    if (await this.find()) return false; // in use by another room
    await this.ctx.storage.put("code", { room, until });
    await this.ctx.storage.setAlarm(until);
    return true;
  }
  async release(room) { if ((await this.find()) === room) await this.clear(); }
  async alarm() { if (!(await this.find())) await this.clear(); }
  async clear() { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.turnMs = Number(env.TURN_SECONDS) * 1000;
    this.awayMs = Number(env.AWAY_SECONDS) * 1000;
    this.shortMs = Number(env.SHORT_CODE_SECONDS) * 1000;
    // Answers heartbeats without waking the room
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // room = { status: waiting|playing|over, seats: [{hash, awayUntil, idle}], first, game, turnEndsAt, turnLeft, over, again, expires, code, short: {digits, until} }
  load() { return this.ctx.storage.get("room"); }

  async create(code) {
    if (await this.load()) return;
    await this.save({ code, short: null, status: "waiting", seats: [], first: 0, game: null, turnEndsAt: null, turnLeft: null, over: null, again: [false, false], expires: Date.now() + WAIT_MS });
  }

  async save(room) {
    await this.ctx.storage.put("room", room);
    const times = [room.expires];
    if (room.status === "playing") times.push(room.turnEndsAt, ...room.seats.map(s => s.awayUntil));
    if (room.status === "waiting") times.push(room.short?.until);
    await this.ctx.storage.setAlarm(Math.min(...times.filter(Boolean)));
  }

  async fetch() {
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat: null, since: Date.now(), n: 0 });
    if (!(await this.load())) this.end(server, "missing");
    else if (this.ctx.getWebSockets().length > MAX_SOCKETS) this.end(server, "full");
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws, data) { try { ws.send(JSON.stringify(data)); } catch { /* already closed */ } }
  end(ws, error) { this.send(ws, { t: "error", error }); try { ws.close(4000, error); } catch { /* already closed */ } }
  seatOf(ws) { return ws.deserializeAttachment()?.seat ?? null; }
  socketsOf(seat) { return this.ctx.getWebSockets().filter(ws => ws.readyState === WebSocket.OPEN && this.seatOf(ws) === seat); }
  side(room, seat) { return seat === room.first ? "player" : "cpu"; }
  mover(room) { return room.game?.phase === PHASE.PLAYER_TURN ? room.first : room.game?.phase === PHASE.CPU_TURN ? 1 - room.first : null; }

  async webSocketMessage(ws, raw) {
    // Flood guard, then strict parsing: anything unexpected closes the connection
    const at = ws.deserializeAttachment(), now = Date.now();
    if (now - at.since > FLOOD.ms) { at.since = now; at.n = 0; }
    at.n++; ws.serializeAttachment(at);
    if (at.n > FLOOD.count) return this.end(ws, "flood");
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return this.end(ws, "bad");
    let msg; try { msg = JSON.parse(raw); } catch { return this.end(ws, "bad"); }
    if (!msg || typeof msg !== "object" || typeof msg.t !== "string") return this.end(ws, "bad");

    const room = await this.load();
    if (!room) return this.end(ws, "missing");
    if (msg.t === "join") return this.join(ws, room, msg);
    if (at.seat === null) return this.end(ws, "bad");
    if (msg.t === "play") return this.play(ws, room, at.seat, msg);
    if (msg.t === "react") return this.react(ws, room, at, msg);
    if (msg.t === "again") return this.again(room, at.seat);
    if (msg.t === "leave") return this.leave(room, at.seat);
    return this.end(ws, "bad");
  }

  async join(ws, room, msg) {
    if (this.seatOf(ws) !== null) return;
    let seat = -1, token = null;
    if (typeof msg.token === "string" && msg.token.length === 64) {
      const h = await hash(msg.token);
      seat = room.seats.findIndex(s => s.hash === h);
    }
    if (seat === -1) {
      if (room.seats.length >= 2) return this.end(ws, "full");
      token = hex(crypto.getRandomValues(new Uint8Array(32)));
      seat = room.seats.push({ hash: await hash(token), awayUntil: null, idle: 0 }) - 1;
    }
    for (const old of this.socketsOf(seat)) this.end(old, "replaced"); // one connection per player
    ws.serializeAttachment({ ...ws.deserializeAttachment(), seat });
    if (token) this.send(ws, { t: "seat", token });

    room.seats[seat].awayUntil = null;
    if (room.status === "waiting" && this.socketsOf(0).length && this.socketsOf(1).length) this.deal(room);
    else if (room.status === "playing" && this.mover(room) === seat && room.turnLeft) {
      room.turnEndsAt = Date.now() + Math.max(room.turnLeft, 5000); // the clock stood still while away
      room.turnLeft = null;
    }
    const used = room.seats.length === 2 ? room.short : null;
    if (used) room.short = null;
    await this.commit(room);
    if (used) await this.release(room.code, used);
    else if (room.status === "waiting" && room.seats.length === 1) await this.issueShort();
  }

  codeObject(digits) { return this.env.SHORT_CODES.get(this.env.SHORT_CODES.idFromName(digits)); }
  async release(code, short) { try { await this.codeObject(short.digits).release(code); } catch { /* expires by itself */ } }

  // Gives a waiting room its six digits, and new ones when they expire
  async issueShort() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const room = await this.load();
      if (!room?.code || room.status !== "waiting" || room.seats.length !== 1 || room.short?.until > Date.now()) return;
      room.short = null;
      try {
        for (let i = 0; i < 5 && !room.short; i++) {
          const digits = String(randomInt(1_000_000)).padStart(6, "0"), until = Date.now() + this.shortMs;
          if (await this.codeObject(digits).claim(room.code, until)) room.short = { digits, until };
        }
      } catch { /* the link still works */ }
      await this.commit(room);
    });
  }

  deal(room) {
    room.status = "playing"; room.over = null; room.again = [false, false];
    room.game = initGame(MODE.ONLINE);
    room.seats.forEach(s => { s.idle = 0; });
    room.expires = Date.now() + 6 * WAIT_MS;
    this.startTurn(room);
  }

  startTurn(room) {
    const seat = this.mover(room);
    room.turnEndsAt = room.turnLeft = null;
    if (seat === null) return;
    if (room.seats[seat].awayUntil) room.turnLeft = this.turnMs;
    else room.turnEndsAt = Date.now() + this.turnMs;
  }

  move(room, seat, cardId) {
    const next = applyMove(room.game, cardId, this.side(room, seat) === "player");
    if (next === room.game) return false;
    room.game = next;
    if (next.phase === PHASE.GAME_END) {
      const side = matchWinner(next.playerScore, next.cpuScore);
      this.finish(room, side === "player" ? room.first : 1 - room.first, "score");
    } else this.startTurn(room);
    return true;
  }

  finish(room, winner, reason) {
    room.status = "over"; room.over = { winner, reason }; room.again = [false, false];
    room.turnEndsAt = room.turnLeft = null;
    room.expires = Date.now() + OVER_MS;
  }

  async play(ws, room, seat, msg) {
    if (room.status !== "playing" || this.mover(room) !== seat || typeof msg.card !== "string" || !this.move(room, seat, msg.card)) {
      return this.send(ws, this.stateFor(room, seat)); // not allowed: show the real state again
    }
    room.seats[seat].idle = 0;
    await this.commit(room);
  }

  // Passed on to the opponent and not stored
  react(ws, room, at, msg) {
    const now = Date.now();
    if (room.status === "waiting" || !Number.isInteger(msg.i) || !(msg.i in REACTIONS) || now - (at.reactedAt ?? 0) < REACTION_GAP_MS) return;
    ws.serializeAttachment({ ...at, reactedAt: now });
    for (const other of this.socketsOf(1 - at.seat)) this.send(other, { t: "react", i: msg.i });
  }

  async again(room, seat) {
    if (room.status !== "over" || room.over.reason === "left") return;
    room.again[seat] = true;
    if (room.again[0] && room.again[1] && this.socketsOf(0).length && this.socketsOf(1).length) {
      room.first = 1 - room.first; // the other player starts
      this.deal(room);
    }
    await this.commit(room);
  }

  async leave(room, seat) {
    if (room.status === "playing") this.finish(room, 1 - seat, "left");
    else if (room.status === "over") room.over = { ...room.over, gone: true };
    else return this.destroy("missing");
    for (const ws of this.socketsOf(seat)) { ws.serializeAttachment({ ...ws.deserializeAttachment(), seat: null }); ws.close(1000, "left"); }
    room.seats[seat].hash = "left";
    await this.commit(room);
  }

  async webSocketClose(ws) {
    const seat = this.seatOf(ws);
    ws.serializeAttachment({ ...ws.deserializeAttachment(), seat: null });
    if (seat === null || this.socketsOf(seat).length) return;
    const room = await this.load();
    if (!room) return;
    this.markAway(room, seat);
    await this.commit(room);
  }
  async webSocketError(ws) { await this.webSocketClose(ws); }

  markAway(room, seat) {
    if (room.status !== "playing" || room.seats[seat].awayUntil) return;
    room.seats[seat].awayUntil = Date.now() + this.awayMs;
    if (this.mover(room) === seat && room.turnEndsAt) {
      room.turnLeft = Math.max(room.turnEndsAt - Date.now(), 1000);
      room.turnEndsAt = null;
    }
  }

  async alarm() {
    const room = await this.load(), now = Date.now();
    if (!room) return;
    if (room.expires <= now) return this.destroy("missing");
    if (room.status === "waiting" && room.short && room.short.until <= now) {
      room.short = null;
      await this.commit(room);
      return this.socketsOf(0).length ? this.issueShort() : undefined; // otherwise when the player is back
    }
    if (room.status !== "playing") return this.save(room);

    const gone = room.seats.findIndex(s => s.awayUntil && s.awayUntil <= now);
    if (gone !== -1) {
      this.finish(room, room.seats[1 - gone].awayUntil ? null : 1 - gone, "away");
    } else if (room.turnEndsAt && room.turnEndsAt <= now) {
      const seat = this.mover(room), sockets = this.socketsOf(seat);
      const alive = sockets.some(ws => now - Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, ws.deserializeAttachment()?.since ?? 0) < STALE_MS);
      if (!alive) {
        this.markAway(room, seat);
        for (const ws of sockets) { ws.serializeAttachment({ ...ws.deserializeAttachment(), seat: null }); ws.close(4001, "stale"); }
      } else if (++room.seats[seat].idle >= MAX_IDLE_TURNS) {
        this.finish(room, 1 - seat, "idle");
      } else {
        const hand = room.game[`${this.side(room, seat)}Hand`];
        this.move(room, seat, hand[randomInt(hand.length)].id);
        for (const ws of sockets) this.send(ws, { t: "timeout" });
      }
    }
    await this.commit(room);
  }

  async destroy(error) {
    const room = await this.load();
    if (room?.short) await this.release(room.code, room.short);
    for (const ws of this.ctx.getWebSockets()) this.end(ws, error);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  stateFor(room, seat) {
    const now = Date.now(), other = room.seats[1 - seat];
    return {
      t: "state", status: room.status,
      short: room.status === "waiting" && seat === 0 ? room.short?.digits ?? null : null, seated: room.seats.length,
      view: room.game && viewFor(room.game, this.side(room, seat)),
      turnMs: room.turnEndsAt ? Math.max(0, room.turnEndsAt - now) : null,
      opponent: { here: this.socketsOf(1 - seat).length > 0, awayMs: other?.awayUntil ? Math.max(0, other.awayUntil - now) : null },
      over: room.over && { won: room.over.winner === null ? null : room.over.winner === seat, reason: room.over.reason, gone: !!room.over.gone },
      again: { me: room.again[seat], opponent: room.again[1 - seat] },
    };
  }

  async commit(room) {
    await this.save(room);
    for (const ws of this.ctx.getWebSockets()) {
      const seat = this.seatOf(ws);
      if (seat !== null && ws.readyState === WebSocket.OPEN) this.send(ws, this.stateFor(room, seat));
    }
  }
}
