// Run against a local server:  npx wrangler dev --var ALLOWED_ORIGINS:http://localhost:4199 --var TURN_SECONDS:4 --var AWAY_SECONDS:6 --var SHORT_CODE_SECONDS:8
import WebSocket from "ws";
const BASE = "http://localhost:8787", ORIGIN = "http://localhost:4199";
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let failed = 0;
const ok = (name, cond, extra = "") => { if (!cond) failed++; console.log(cond ? "PASS" : "FAIL", name, extra); };
const create = async () => { // waits out the server's own rate limit
  for (;;) { const r = await fetch(BASE + "/rooms", { method: "POST", headers: { Origin: ORIGIN } }); if (r.status === 201) return (await r.json()).code; await sleep(3000); }
};
class P {
  constructor(code, token, origin = ORIGIN) {
    this.log = []; this.code = null; this.token = token;
    this.ws = new WebSocket(`${BASE.replace("http", "ws")}/rooms/${code}`, { headers: { Origin: origin } });
    this.ws.on("error", e => { this.err = e.message; });
    this.ws.on("close", c => { this.closed = c; });
    this.ws.on("message", d => { d = String(d); if (d === "pong") return; const m = JSON.parse(d); this.log.push(m); if (m.t === "state") this.s = m; if (m.t === "seat") this.token = m.token; if (m.t === "error") this.error = m.error; });
    this.open = new Promise(r => { this.ws.on("open", () => { this.ws.send("ping"); r(); }); this.ws.on("error", r); });
    this.beat = setInterval(() => this.ws.readyState === 1 && this.ws.send("ping"), 3000);
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(typeof o === "string" ? o : JSON.stringify(o)); }
  async join() { await this.open; this.send({ t: "join", token: this.token }); await sleep(150); return this; }
  kill() { clearInterval(this.beat); this.ws.terminate(); }
  get mine() { return this.s?.view?.phase === "player_turn"; }
}
const pair = async () => { const code = await create(); const a = await new P(code).join(), b = await new P(code).join(); return [code, a, b]; };

{ // full matches
  for (let i = 0; i < 3; i++) {
    const [, a, b] = await pair(); let leak = 0, moves = 0; const played = new Set();
    while (a.s.status === "playing" && moves < 2000) {
      const p = a.mine ? a : b, q = p === a ? b : a, card = p.s.view.playerHand[0].id;
      // the opponent's hand must never appear in what the other side receives
      const hidden = p.s.view.playerHand.map(c => c.id), { playerBasraCards: m1, cpuBasraCards: m2, ...rest } = q.s.view, seen = JSON.stringify(rest._pendingFX?.newDeck ? { ...rest, _pendingFX: { ...rest._pendingFX, card: null, captured: null } } : rest); // a new deck: the last play was from the old one
      if ([...m1, ...m2].some(c => !played.has(c.id))) leak++; // basra markers from an earlier deck may repeat a card now in hand, but only ever show cards that were played
      if (hidden.some(id => seen.includes(`"${id}"`)) || seen.includes("cpuHand") || seen.includes('"deck"')) leak++;
      played.add(card); const n = q.log.length; p.send({ t: "play", card }); while (q.log.length === n) await sleep(5); await sleep(135); moves++; // under the flood limit
    }
    await sleep(50);
    if (i === 0) {
      ok("no hidden cards sent in a full match", leak === 0, `${moves} moves`);
      a.send({ t: "again" }); await sleep(100); ok("rematch waits for both", a.s.status === "over" && b.s.again.opponent);
      b.send({ t: "again" }); await sleep(100); ok("rematch starts, other player first", a.s.status === "playing" && b.mine && !a.mine);
    }
    const x = a.s.status === "over" ? a.s : null;
    if (x) ok(`match ${i} has one winner and mirrored scores`, a.s.over.won !== b.s.over.won && a.s.view.playerScore === b.s.view.cpuScore && Math.max(a.s.view.playerScore, a.s.view.cpuScore) >= 52, `${a.s.view.playerScore}-${a.s.view.cpuScore}`);
    a.kill(); b.kill();
  }
}
{ // cheating
  const [code, a, b] = await pair(), before = JSON.stringify(a.s.view);
  b.send({ t: "play", card: b.s.view.playerHand[0].id }); await sleep(80); ok("playing out of turn is ignored", JSON.stringify(a.s.view) === before);
  const inHand = new Set(a.s.view.playerHand.map(c => c.id)), fake = ["J♠", "J♥", "J♦", "J♣", "7♦"].find(x => !inHand.has(x));
  a.send({ t: "play", card: fake }); await sleep(80); ok("playing a card not in hand is ignored", JSON.stringify(a.s.view) === before, fake);
  a.send({ t: "play", card: { id: fake } }); a.send({ t: "play", card: "__proto__" }); await sleep(80); ok("odd card values are ignored", JSON.stringify(a.s.view) === before && a.ws.readyState === 1);
  const c = a.s.view.playerHand[0].id; a.send({ t: "play", card: c }); a.send({ t: "play", card: a.s.view.playerHand[1].id }); await sleep(100); ok("two quick plays count as one", a.s.view.playerHand.length === 3 && b.mine);
  const spy = await new P(code).join(); ok("a third person cannot join or see the game", spy.error === "full" && !spy.s, spy.error);
  const thief = await new P(code, "f".repeat(64)).join(); ok("a wrong token gets no seat", thief.error === "full" && !thief.s);
  const n = await new P(code); await n.open; n.send({ t: "play", card: c }); await sleep(80); ok("playing without joining is closed", n.error === "bad");
  for (const [name, m] of [["broken JSON", "{x"], ["too long", "x".repeat(400)], ["null", "null"], ["unknown type", { t: "admin" }]]) { const z = new P(await create()); await z.join(); z.send(m); await sleep(80); ok(`${name} closes the connection`, z.error === "bad"); }
  const f = new P(await create()); await f.join(); for (let i = 0; i < 60; i++) f.send({ t: "again" }); await sleep(200); ok("flooding closes the connection", f.error === "flood");
  a.kill(); b.kill();
}
{ // reactions
  const [code, a, b] = await pair(), got = (p) => p.log.filter(m => m.t === "react"), before = JSON.stringify(b.s);
  a.send({ t: "react", i: 2 }); await sleep(100); ok("a reaction reaches only the opponent", got(b).length === 1 && got(b)[0].i === 2 && got(a).length === 0);
  a.send({ t: "react", i: 3 }); a.send({ t: "react", i: 4 }); await sleep(100); ok("reactions sent too fast are dropped", got(b).length === 1);
  await sleep(1000); for (const i of [99, -1, 1.5, "0", "<b>", null, "length", { a: 1 }]) a.send({ t: "react", i }); await sleep(150);
  ok("only reactions from the list pass", got(b).length === 1 && a.ws.readyState === 1);
  a.send({ t: "react", i: 0 }); await sleep(100); ok("the next reaction passes, game unchanged", got(b).length === 2 && JSON.stringify(b.s) === before);
  const x = await new P(code); await x.open; x.send({ t: "react", i: 1 }); await sleep(100); ok("a stranger cannot react", x.error === "bad" && got(a).length === 0);
  a.kill(); b.kill();
}
{ // six-digit codes (SHORT_CODE_SECONDS:8)
  const look = (d, origin = ORIGIN) => fetch(`${BASE}/codes/${d}`, { headers: { Origin: origin } });
  const code = await create(), a = await new P(code).join(); await sleep(200); const first = a.s.short;
  ok("the host gets six digits", /^[0-9]{6}$/.test(first ?? ""), first);
  const r = await look(first); ok("the digits lead to the room", r.status === 200 && (await r.json()).code === code);
  ok("another site cannot look up codes", (await look(first, "https://evil.example")).status === 403);
  ok("malformed digits are refused", (await look("12345x")).status === 404);
  await sleep(8600); const second = a.s.short;
  ok("the digits are replaced when they expire", /^[0-9]{6}$/.test(second ?? "") && second !== first, second);
  ok("expired digits stop working", (await look(first)).status === 404);
  a.kill(); await sleep(100); const b = await new P(code).join(); // host is in WhatsApp when the friend arrives
  ok("friend waits for an absent host, sees no digits", b.s.status === "waiting" && b.s.seated === 2 && b.s.short === null);
  ok("digits stop working once the friend joined", (await look(second)).status === 404);
  const a2 = await new P(code, a.token).join(); ok("game starts when the host is back", a2.s.status === "playing" && b.s.status === "playing");
  const c = await new P(await create()).join(); await sleep(200); const d = c.s.short; c.send({ t: "leave" }); await sleep(200);
  ok("digits stop working when the host cancels", (await look(d)).status === 404);
  let refused = 0; for (let i = 0; i < 14; i++) if ((await look(String(100000 + i))).status === 429) refused++;
  ok("guessing digits is rate limited", refused > 0, `${refused} of 14 refused`);
  [a2, b, c].forEach(p => p.kill());
}
{ // other sites, unknown rooms
  ok("another site cannot create rooms", (await fetch(BASE + "/rooms", { method: "POST", headers: { Origin: "https://evil.example" } })).status === 403);
  const e = new P(await create(), null, "https://evil.example"); await e.open; await sleep(50); ok("another site cannot connect", /403/.test(e.err ?? ""), e.err);
  const m = await new P("aaaaaaaaaaaa").join(); ok("an unknown room is refused", m.error === "missing");
  ok("a malformed room code is refused", (await fetch(BASE + "/rooms/..%2f..%2fx", { headers: { Origin: ORIGIN } })).status === 404);
}
{ // disconnects (AWAY_SECONDS:6, TURN_SECONDS:4)
  const [code, a, b] = await pair(), t = a.token, hand = JSON.stringify(a.s.view.playerHand);
  a.kill(); await sleep(200); ok("opponent is told, with time left", !b.s.opponent.here && b.s.opponent.awayMs > 5000, b.s.opponent.awayMs);
  await sleep(4300); ok("no card is played for a player who is away", b.s.view.opponentCount === 4 && b.s.status === "playing");
  const a2 = await new P(code, t).join(); ok("coming back restores the same hand", JSON.stringify(a2.s.view.playerHand) === hand && b.s.opponent.here && a2.s.turnMs > 0);
  a2.kill(); await sleep(6400); ok("too long away loses", b.s.status === "over" && b.s.over.won === true && b.s.over.reason === "away");
  b.kill();
}
{ // running out of time, leaving
  const [, a, b] = await pair(); await sleep(4300); ok("time out plays a random card", a.s.view.playerHand.length === 3 && a.log.some(m => m.t === "timeout"));
  for (let i = 0; i < 40 && a.s.status === "playing"; i++) { if (b.mine) b.send({ t: "play", card: b.s.view.playerHand[0].id }); await sleep(300); }
  ok("three idle turns in a row lose", b.s.over?.reason === "idle" && b.s.over.won);
  const [, c, d] = await pair(); c.send({ t: "leave" }); await sleep(100); ok("leaving gives the win to the other", d.s.over?.won && d.s.over.reason === "left");
  [a, b, c, d].forEach(p => p.kill());
}
{ let codes = new Set(); let limited = 0; for (let i = 0; i < 14; i++) { const r = await fetch(BASE + "/rooms", { method: "POST", headers: { Origin: ORIGIN } }); r.status === 429 ? limited++ : codes.add((await r.json()).code); } ok("creating rooms is rate limited", limited > 0, `${limited} of 14 refused`); }
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
