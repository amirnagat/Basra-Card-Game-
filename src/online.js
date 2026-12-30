// Connection to an online room: joins, keeps alive, and reconnects by itself.
import { isNative, SITE_URL } from "./native.js";

export const SERVER_URL = (import.meta.env.VITE_SERVER_URL ?? "").replace(/\/$/, "");
export const onlineReady = SERVER_URL !== "";

const KEY = "basra-room", CODE = /^[a-z2-9]{12}$/;
export function savedRoom() {
  try {
    const r = JSON.parse(localStorage.getItem(KEY));
    return r && CODE.test(r.code) && Date.now() - r.at < 60 * 60_000 ? r : null;
  } catch { return null; }
}
const saveRoom = (r) => { try { localStorage.setItem(KEY, JSON.stringify({ ...r, at: Date.now() })); } catch { /* private mode */ } };
export const forgetRoom = () => { try { localStorage.removeItem(KEY); } catch { /* private mode */ } };

// An invitation arrives as #code. Read it once and take it out of the address,
// so it is not kept in history or sent to analytics.
export const invitedCode = (() => {
  const code = window.location.hash.slice(1);
  if (!CODE.test(code)) return null;
  window.history.replaceState(null, "", window.location.pathname);
  return code;
})();
export const inviteLink = (code) => `${isNative ? `${SITE_URL}/` : `${window.location.origin}${window.location.pathname}`}#${code}`;

export async function createRoom() {
  const res = await fetch(`${SERVER_URL}/rooms`, { method: "POST" });
  if (!res.ok) throw new Error(res.status === 429 ? "busy" : "server");
  return (await res.json()).code;
}

// Six digits read out by the friend -> the room they open
export async function findRoom(digits) {
  let res;
  try { res = await fetch(`${SERVER_URL}/codes/${digits}`); } catch { throw new Error("server"); }
  if (!res.ok) throw new Error(res.status === 404 ? "code" : res.status === 429 ? "tries" : "server");
  return (await res.json()).code;
}

export function connectRoom(code, { onState, onError, onLink, onTimeout, onReact }) {
  let ws = null, done = false, tries = 0, retry = null, beat = null, lastPong = 0;
  const open = () => {
    clearTimeout(retry); clearInterval(beat);
    if (done) return;
    const mine = ws = new WebSocket(`${SERVER_URL.replace(/^http/, "ws")}/rooms/${code}`);
    mine.onopen = () => {
      const saved = savedRoom();
      mine.send("ping"); lastPong = Date.now();
      mine.send(JSON.stringify({ t: "join", token: saved?.code === code ? saved.token : undefined }));
      beat = setInterval(() => {
        if (Date.now() - lastPong > 35_000) return mine.close();
        if (mine.readyState === WebSocket.OPEN) mine.send("ping");
      }, 12_000);
    };
    mine.onmessage = (e) => {
      if (mine !== ws) return;
      if (e.data === "pong") { lastPong = Date.now(); return; }
      const m = JSON.parse(e.data);
      if (m.t === "seat") saveRoom({ code, token: m.token });
      else if (m.t === "timeout") onTimeout();
      else if (m.t === "react") onReact(m.i);
      else if (m.t === "state") { tries = 0; onLink(true); onState(m); }
      else if (m.t === "error") { done = true; if (m.error !== "replaced") forgetRoom(); onError(m.error); }
    };
    mine.onclose = () => {
      if (mine !== ws || done) return;
      clearInterval(beat); onLink(false);
      retry = setTimeout(open, Math.min(500 * 2 ** tries++, 5000));
    };
  };
  // Phones drop the connection in the background: reconnect as soon as the page is back
  const wake = () => {
    if (done || document.visibilityState !== "visible") return;
    if (ws?.readyState === WebSocket.OPEN && Date.now() - lastPong < 15_000) return ws.send("ping");
    tries = 0; const old = ws; ws = null; try { old?.close(); } catch { /* closed */ } open();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  open();
  const send = (m) => { if (ws?.readyState !== WebSocket.OPEN) return false; ws.send(JSON.stringify(m)); return true; };
  return {
    play: (cardId) => send({ t: "play", card: cardId }),
    react: (i) => send({ t: "react", i }),
    again: () => send({ t: "again" }),
    leave() { send({ t: "leave" }); forgetRoom(); this.stop(); },
    stop() {
      done = true; clearTimeout(retry); clearInterval(beat);
      document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake);
      try { ws?.close(); } catch { /* closed */ }
    },
  };
}
