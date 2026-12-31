import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from "react";
import { isNative, vibrate, shareInvite, onBack } from "./native.js";
import kingUrl from "./assets/king.svg";
import queenUrl from "./assets/queen.svg";
import jackUrl from "./assets/jack.svg";
import basraWordUrl from "./assets/basra-word.mp3";
import { motion, AnimatePresence, MotionConfig, useReducedMotion } from "framer-motion";
import "@fontsource/suez-one";
import "@fontsource-variable/assistant";
import { RefreshCw, Info, X, Flame, Eye, Users, ChevronLeft, Menu, SmilePlus, Timer, Volume2, VolumeX, Sparkles } from "lucide-react";
import {
  isJack, is7Diamonds, is2Spades, is10Diamonds, isAce, WIN_SCORE, PHASE, MODE, REACTIONS, randomInt,
  bestCapture, canCapture, cpuMove, bonusPoints, matchWinner, initGame, applyMove,
} from "./engine.js";
import { onlineReady, savedRoom, forgetRoom, invitedCode, inviteLink, createRoom, findRoom, connectRoom } from "./online.js";

// ═══════════════════════════════════════════════════════════════════════════════
// AUDIO ENGINE
// ═══════════════════════════════════════════════════════════════════════════════
function createAudioCtx() {
  try { return new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
}
function playCardRustle(ctx) {
  if (!ctx) return;
  try {
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.2) * 0.55;
    [0, 0.045, 0.095, 0.14].forEach(t => {
      const s = Math.floor(t * ctx.sampleRate);
      for (let i = s; i < Math.min(s + 900, d.length); i++) d[i] += (Math.random() * 2 - 1) * 0.85 * Math.exp(-(i - s) / 180);
    });
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 3000; f.Q.value = 0.9;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.85, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
    src.connect(f); f.connect(g); g.connect(ctx.destination); src.start();
  } catch {}
}
// The recorded word that is called out on every basra. Loaded once, on the first tap.
let basraWord = null;
async function loadBasraWord(ctx) {
  try { basraWord = await ctx.decodeAudioData(await (await fetch(basraWordUrl)).arrayBuffer()); } catch { /* the fanfare still plays */ }
}
function playBasraWord(ctx, isPlayer) {
  if (!ctx || !basraWord) return;
  try {
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = basraWord; g.gain.value = isPlayer ? 1 : 0.55; // quieter when the opponent makes one
    src.connect(g); g.connect(ctx.destination); src.start();
  } catch {}
}
function playBasraFanfare(ctx, streak) {
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const out = ctx.createGain(); out.gain.value = basraWord ? 0.45 : 1; out.connect(ctx.destination); // lower, so the word is heard over it
    const freqs = streak >= 2 ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
    freqs.forEach((freq, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = i % 2 === 0 ? "triangle" : "sine"; o.frequency.value = freq;
      const t = now + i * 0.1;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(streak >= 2 ? 0.38 : 0.26, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.45);
    });
    if (streak >= 2) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(2093, now + 0.42); o.frequency.exponentialRampToValueAtTime(2793, now + 0.78);
      g.gain.setValueAtTime(0.16, now + 0.42); g.gain.exponentialRampToValueAtTime(0.001, now + 0.82);
      o.connect(g); g.connect(out); o.start(now + 0.42); o.stop(now + 0.85);
    }
  } catch {}
}
function playWhoosh(ctx) {
  if (!ctx) return;
  try {
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / d.length) * 0.45;
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = "highpass";
    f.frequency.setValueAtTime(500, ctx.currentTime); f.frequency.exponentialRampToValueAtTime(3500, ctx.currentTime + 0.25);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.65, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
    src.connect(f); f.connect(g); g.connect(ctx.destination); src.start();
  } catch {}
}
function playTick(ctx, urgent) {
  if (!ctx) return;
  try {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.value = urgent ? 880 : 440;
    g.gain.setValueAtTime(urgent ? 0.18 : 0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.07);
  } catch {}
}
function playTimeoutBuzz(ctx) {
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    [0, 0.1, 0.2].forEach(off => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sawtooth"; o.frequency.value = 180;
      g.gain.setValueAtTime(0.3, now + off); g.gain.exponentialRampToValueAtTime(0.001, now + off + 0.09);
      o.connect(g); g.connect(ctx.destination); o.start(now + off); o.stop(now + off + 0.1);
    });
  } catch {}
}
function playPassDevice(ctx) {
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    [392, 523.25, 659.25].forEach((freq, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = freq;
      const t = now + i * 0.12;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.2, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.28);
    });
  } catch {}
}

// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTS & HELPERS
// ═══════════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════════
// VISUAL LANGUAGE — a mesob (woven Ethiopian table) and tibeb (woven dress borders)
// ═══════════════════════════════════════════════════════════════════════════════
const C = {
  night: "#1a080c", wine: "#3a1119", panel: "#2b0d14", straw: "#e3ad4a", strawDark: "#b57a28",
  thread: "#c22b38", leaf: "#17493a", linen: "#fbf5e6", ink: "#211820",
};
const DISPLAY = "'Suez One', 'Assistant Variable', serif";
const NUMBERS = "'Assistant Variable', 'Segoe UI', sans-serif"; // Suez One's zero reads as the letter samekh
const BODY = "'Assistant Variable', 'Segoe UI', Tahoma, sans-serif";
const SCREEN_BG = `radial-gradient(ellipse 120% 75% at 50% 45%, ${C.wine} 0%, ${C.night} 100%)`;

// Repeating woven diamond, used for borders and for the score strips
const tibebTile = (a, b, bg) => `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 12' preserveAspectRatio='none'><rect width='24' height='12' fill='${bg}'/><path d='M12 0L23 6L12 12L1 6Z' fill='${a}'/><path d='M12 3.2L17.5 6L12 8.8L6.5 6Z' fill='${b}'/><path d='M0 0H4L0 2.4ZM24 0H20L24 2.4ZM0 12H4L0 9.6ZM24 12H20L24 9.6Z' fill='${b}'/></svg>`)}")`;
const TIBEB = tibebTile(C.thread, C.straw, C.leaf);
const TIBEB_DIM = tibebTile("#54222a", "#3b1119", "#46181f");

function TibebBand({ height = 8 }) {
  return <div aria-hidden="true" className="w-full shrink-0" style={{ height, backgroundImage: TIBEB, backgroundSize: `${height * 2}px 100%` }} />;
}

// Woven table seen from above. Pure geometry, drawn once.
const MESOB = (() => {
  const pt = (r, a) => `${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`;
  const ring = (n, r1, r2, half) => Array.from({ length: n }, (_, i) => {
    const a = (i * 2 * Math.PI) / n, d = (Math.PI / n) * half;
    return { base: `M${pt(r1, a - d)}L${pt(r2, a)}L${pt(r1, a + d)}Z`, diamond: `M${pt(r1, a)}L${pt((r1 + r2) / 2, a + d)}L${pt(r2, a)}L${pt((r1 + r2) / 2, a - d)}Z` };
  });
  return {
    outer: ring(40, 190, 170, 0.95).map(x => x.base).join(""),
    mid: ring(32, 167, 141, 0.92).map(x => x.diamond).join(""),
    midIn: ring(32, 160, 148, 0.45).map(x => x.diamond).join(""),
    inner: ring(40, 121, 137, 0.95).map(x => x.base).join(""),
    star: ring(16, 26, 62, 0.8).map(x => x.diamond).join(""),
  };
})();
const MESOB_COILS = Array.from({ length: 38 }, (_, i) => 6 + i * 5);
function Mesob({ style }) {
  return (
    <svg aria-hidden="true" viewBox="-204 -204 408 408" className="pointer-events-none"
      style={{ filter: "drop-shadow(0 18px 30px rgba(0,0,0,.55))", ...style }}>
      <defs>
        <radialGradient id="mesobLight" cx="42%" cy="34%" r="75%">
          <stop offset="0" stopColor="#fff" stopOpacity=".13" /><stop offset=".6" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".42" />
        </radialGradient>
      </defs>
      <circle r="202" fill={C.strawDark} /><circle r="196" fill={C.straw} />
      <path d={MESOB.outer} fill={C.thread} />
      <circle r="169" fill={C.ink} /><circle r="167" fill={C.straw} />
      <path d={MESOB.mid} fill={C.leaf} /><path d={MESOB.midIn} fill={C.thread} />
      <circle r="141" fill={C.ink} /><circle r="139" fill={C.straw} />
      <path d={MESOB.inner} fill={C.thread} />
      <circle r="120" fill={C.leaf} />
      <path d={MESOB.star} fill={C.straw} opacity=".16" />
      <g fill="none" stroke="#000" strokeOpacity=".17" strokeWidth="1.1">{MESOB_COILS.map(r => <circle key={r} r={r} />)}</g>
      <circle r="202" fill="url(#mesobLight)" />
    </svg>
  );
}

// Buna: Ethiopian coffee in a sini (a small cup without a handle), seen from above like the table
const SINI_DIAMONDS = Array.from({ length: 14 }, (_, i) => (i * 360) / 14);
function BunaCup({ style, delay = 0 }) {
  const calm = useCalm();
  return (
    <svg aria-hidden="true" viewBox="-50 -50 100 100" className="absolute pointer-events-none"
      style={{ width: "clamp(42px, min(16vw, 9dvh), 76px)", overflow: "visible", ...style }}>
      <defs>
        <radialGradient id="buna" cx="40%" cy="36%" r="70%"><stop offset="0" stopColor="#3a1a0b" /><stop offset=".8" stopColor="#2a1006" /><stop offset="1" stopColor="#4a2410" /></radialGradient>
        <radialGradient id="saucer" cx="38%" cy="32%" r="78%"><stop offset="0" stopColor="#fffdf6" /><stop offset=".7" stopColor={C.linen} /><stop offset="1" stopColor="#d6c7a6" /></radialGradient>
        <radialGradient id="steam"><stop offset="0" stopColor="#fff" stopOpacity=".34" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      </defs>
      {/* saucer */}
      <circle cx="3" cy="5" r="47" fill="#000" opacity=".3" />
      <circle r="46" fill="url(#saucer)" /><circle r="44" fill="none" stroke={C.thread} strokeWidth="1.800" />
      {SINI_DIAMONDS.map((a, i) => <path key={a} d="M0-41.500L3.800-36.800L0-32.100L-3.800-36.800Z" transform={`rotate(${a})`} fill={i % 2 ? C.thread : C.leaf} />)}
      <circle r="30" fill="none" stroke={C.strawDark} strokeWidth="1" />
      {/* cup: shadow on the saucer, rim, inner wall, coffee */}
      <circle cx="2.500" cy="4" r="26.500" fill="#000" opacity=".28" />
      <circle r="25.500" fill="#fffdf6" /><circle r="24.300" fill="none" stroke={C.leaf} strokeWidth="1.600" />
      <circle r="22" fill="#d9ccb0" /><circle cx=".7" cy="1" r="20" fill="url(#buna)" />
      <circle cx=".7" cy="1" r="18.900" fill="none" stroke="#a8652f" strokeWidth="1.300" opacity=".75" />
      <path d="M-14.500-3A15 15 0 0 1-8.500-11.500" fill="none" stroke="#fff" strokeWidth="1.500" strokeLinecap="round" opacity=".45" />
      {/* steam rising towards the viewer */}
      {!calm && [[-3, 2, 0], [5, -3, 1.900]].map(([x, y, d]) => (
        <motion.circle key={x} cx={x} cy={y} r="13" fill="url(#steam)" initial={{ opacity: 0, scale: 0.4 }}
          animate={{ opacity: [0, 0.6, 0], scale: [0.4, 1.300, 2], x: [0, 3, 7], y: [0, -4, -9] }}
          transition={{ duration: 3.800, delay: d + delay, repeat: Infinity, ease: "easeOut" }} />
      ))}
    </svg>
  );
}

// Suits as shapes: phones may swap the text symbols for emoji
const SUIT_PATH = {
  "♥": "M12 21.5C5 15.6 2 12.3 2 8.3 2 5.2 4.4 3 7.2 3 9.2 3 11 4.1 12 6c1-1.9 2.8-3 4.8-3C19.6 3 22 5.2 22 8.3c0 4-3 7.3-10 13.2Z",
  "♦": "M12 1.5 20.5 12 12 22.5 3.5 12Z",
  "♠": "M12 1.8c1.3 3.4 9.5 7.3 9.5 12.6 0 2.8-2 4.6-4.4 4.6-1.6 0-2.9-.7-3.8-2 .2 2.2 1 3.8 2.6 5.2H8.100c1.600-1.400 2.400-3 2.600-5.200-.9 1.300-2.200 2-3.800 2-2.400 0-4.400-1.800-4.400-4.600C2.500 9.100 10.700 5.200 12 1.800Z",
  "♣": "M12 2a4.700 4.700 0 0 1 3.900 7.300 4.700 4.700 0 1 1-2.700 7.900c.2 2 1 3.600 2.600 5H8.200c1.600-1.400 2.400-3 2.600-5a4.700 4.700 0 1 1-2.700-7.900A4.700 4.700 0 0 1 12 2Z",
};
const redSuits = new Set(["♥", "♦"]);
const suitColor = (s) => (redSuits.has(s) ? "#bd1f2d" : C.ink);
function Suit({ suit, size, style }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" style={{ width: size, height: size, display: "block", ...style }}><path d={SUIT_PATH[suit]} fill={suitColor(suit)} /></svg>;
}

// Court portraits, after the large-eyed figures of Ethiopian painting
// The king is drawn as a kes, holding the ceremonial umbrella of the Sigd holiday. The queen has braided hair and a netela shawl,
// and the jack plays the krar, an Ethiopian lyre
const COURT = { K: kingUrl, Q: queenUrl, J: jackUrl };
Object.values(COURT).forEach(url => { new Image().src = url; }); // ready before the first one is dealt
function Portrait({ rank }) {
  return <img src={COURT[rank]} alt="" draggable={false} className="absolute inset-0 w-full h-full pointer-events-none" />;
}

// Card widths fit both the screen's width and height; everything inside scales with the card
const CARD_W = {
  small: "clamp(26px, min(8.5vw, 5dvh), 44px)",
  crowded: "clamp(36px, min(13vw, 7dvh), 68px)",
  table: "clamp(42px, min(16vw, 8.8dvh), 82px)",
  hand: "clamp(54px, min(21vw, 12.2dvh), 108px)",
};
const cardW = (k) => `calc(var(--w) * ${k})`;
// What a card is worth, printed on the card itself
const cardTag = (c) => is7Diamonds(c) ? "קומא" : is10Diamonds(c) ? "+3" : is2Spades(c) ? "+2" : isAce(c) || isJack(c) ? "+1" : null;

const RANK_NAMES = { A: "אס", J: "ג'וקר", Q: "מלכה", K: "מלך" }, SUIT_NAMES = { "♥": "לב", "♦": "יהלום", "♠": "עלה", "♣": "תלתן" };
const cardName = (c) => `${RANK_NAMES[c.rank] ?? c.rank} ${SUIT_NAMES[c.suit]}`;

function CardFace({ card, size = "table", selected, onClick, highlight }) {
  const isCourt = ["J", "Q", "K"].includes(card.rank), tag = cardTag(card);
  return (
    <div onClick={onClick} role={onClick ? "button" : "img"} tabIndex={onClick ? 0 : undefined}
      aria-label={cardName(card) + (onClick && highlight ? ", אפשר ללכוד" : "")}
      onKeyDown={onClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } : undefined}
      className={`card-face relative select-none overflow-hidden ${onClick ? "cursor-pointer" : "cursor-default"}`}
      style={{
        "--w": CARD_W[size], width: "var(--w)", height: cardW(1.42), borderRadius: cardW(0.11),
        background: `linear-gradient(160deg, #fffdf6, ${C.linen} 60%, #efe4cb)`,
        boxShadow: selected || highlight
          ? `0 0 0 2.5px ${C.straw}, 0 6px 16px rgba(0,0,0,.5)`
          : "0 0 0 1px rgba(60,30,10,.35), 0 4px 10px rgba(0,0,0,.42)",
        transition: "box-shadow .15s",
      }}>
      {isCourt ? <Portrait rank={card.rank} />
        : <Suit suit={card.suit} size={cardW(0.56)} style={{ position: "absolute", left: cardW(0.09), bottom: cardW(0.09) }} />}
      <div className="absolute flex flex-col items-center" style={{ top: cardW(0.05), right: cardW(0.07) }}>
        <span style={{ fontFamily: NUMBERS, fontWeight: 800, fontSize: cardW(0.46), lineHeight: 0.9, color: suitColor(card.suit), letterSpacing: card.rank === "10" ? "-0.06em" : 0,
          textShadow: isCourt ? `0 0 3px ${C.linen}, 0 0 3px ${C.linen}` : "none" }}>{card.rank}</span>
        <Suit suit={card.suit} size={cardW(0.2)} />
      </div>
      {tag && <span dir="ltr" className="absolute font-extrabold" style={{ top: cardW(0.06), left: cardW(0.07), fontSize: cardW(0.2), lineHeight: 1.1, color: "#8a5510" }}>{tag}</span>}
    </div>
  );
}
function CardBack({ size = "hand" }) {
  return (
    <div style={{ "--w": CARD_W[size], width: "var(--w)", height: cardW(1.42), borderRadius: cardW(0.11), padding: cardW(0.07), background: C.linen, boxShadow: "0 3px 8px rgba(0,0,0,.45)" }}>
      <div className="w-full h-full" style={{ borderRadius: cardW(0.06), backgroundImage: TIBEB, backgroundSize: `${cardW(0.43)} ${cardW(0.215)}` }} />
    </div>
  );
}

// One marker for each basra, on its player's side of the table: the card that made it, with a card turned over across it
const BASRA_W = "clamp(25px, min(8vw, 4.6dvh), 40px)";
function BasraMarks({ count, cards = [], side, style }) {
  const missing = count - cards.length; // a game saved before the cards were kept
  const step = `min(${cardW(1.18)}, calc((${side === "bottom" ? "min(48vw, 230px)" : "min(50vw - 76px, 230px)"} - ${cardW(1.5)}) / ${Math.max(1, count - 1)}))`;
  return (
    <div aria-hidden="true" className="absolute flex pointer-events-none" style={{ "--w": BASRA_W, flexDirection: side === "bottom" ? "row-reverse" : "row", ...style }}>
      <AnimatePresence>
        {Array.from({ length: count }, (_, i) => {
          const card = cards[i - missing];
          const corner = card && <span className="flex items-center" style={{ gap: cardW(0.04), fontFamily: NUMBERS, fontWeight: 800, fontSize: cardW(0.42), lineHeight: 0.75, color: suitColor(card.suit) }}>{card.rank}<Suit suit={card.suit} size={cardW(0.28)} /></span>;
          return (
            <motion.div key={i} data-basra={card?.id} className="relative shrink-0" style={{ width: cardW(1.5), height: cardW(1.5), [side === "bottom" ? "marginLeft" : "marginRight"]: i ? `calc(${step} - ${cardW(1.5)})` : 0 }}
              initial={{ opacity: 0, scale: 1.8, y: side === "bottom" ? -50 : 50 }} animate={{ opacity: 1, scale: 1, y: 0, rotate: [-4, 3, -2, 5][i % 4], transition: { delay: 0.5, type: "spring", stiffness: 240, damping: 20 } }}
              exit={{ opacity: 0, transition: { duration: 0.15 } }}>
              <div dir="ltr" className="absolute flex flex-col justify-between" style={{ left: cardW(0.25), top: 0, width: "var(--w)", height: cardW(1.5), padding: cardW(0.05), borderRadius: cardW(0.11), background: C.linen, boxShadow: "0 0 0 1px rgba(60,30,10,.4), 0 2px 5px rgba(0,0,0,.4)" }}>
                {corner}<span className="self-end" style={{ transform: "rotate(180deg)" }}>{corner}</span>
              </div>
              <div className="absolute" style={{ left: 0, top: cardW(0.38), width: cardW(1.5), height: cardW(0.74), padding: cardW(0.07), borderRadius: cardW(0.11), background: C.linen, boxShadow: "0 0 0 1px rgba(60,30,10,.45), 0 2px 5px rgba(0,0,0,.45)" }}>
                <div className="w-full h-full" style={{ borderRadius: cardW(0.05), backgroundImage: TIBEB, backgroundSize: `${cardW(0.43)} ${cardW(0.215)}` }} />
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

// ─── Player panel: score, progress to 52, turn and clock ───────────────────────
function PlayerPanel({ label, score, captured, opponentCards, basras, streak, active, status, timeLeft, showTime }) {
  const aces = captured.filter(isAce).length, jacks = captured.filter(isJack).length;
  const extras = [basras > 0 && `בסרה ‎×${basras}`, aces > 0 && `A×${aces}`, jacks > 0 && `J×${jacks}`,
    captured.some(is2Spades) && "2♠", captured.some(is10Diamonds) && "10♦"].filter(Boolean);
  const left = 100 - Math.min(100, (score / WIN_SCORE) * 100);
  return (
    <div data-panel className="w-full mx-auto flex items-center gap-3 px-3 py-1.5 transition-all duration-300"
      style={{ maxWidth: 620, borderRadius: 14, background: active ? "#4d2019" : C.panel, boxShadow: active ? `inset 0 0 0 1.5px ${C.straw}` : "inset 0 0 0 1px rgba(255,255,255,.07)" }}>
      <motion.div key={score} initial={{ scale: 1.35 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 14 }}
        className="text-center shrink-0" style={{ fontFamily: NUMBERS, fontWeight: 800, fontSize: 36, lineHeight: 1, minWidth: 42, color: active ? C.straw : C.linen }}>{score}</motion.div>
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 whitespace-nowrap" style={{ color: C.linen }}>
          <span className="text-sm font-bold">{label}</span>
          {status && <span className="text-sm font-bold" style={{ color: C.straw }}>{status}</span>}
          {streak >= 2 && <StreakMeter streak={streak} small />}
          <span className="mr-auto text-xs" style={{ color: captured.length > opponentCards ? "#8fd6ae" : "rgba(251,245,230,.7)" }}>
            {captured.length} קלפים{captured.length > opponentCards && " (מוביל ‎+6)"}
          </span>
        </div>
        <div className="relative my-1" role="progressbar" aria-label={`${label}: ניקוד`} aria-valuenow={score} aria-valuemax={WIN_SCORE}
          style={{ height: 11, borderRadius: 3, overflow: "hidden", backgroundImage: TIBEB_DIM, backgroundSize: `${100 / 13}% 100%` }}>
          <div className="absolute inset-0" style={{ backgroundImage: TIBEB, backgroundSize: `${100 / 13}% 100%`, clipPath: `inset(0 0 0 ${left}%)`, transition: "clip-path .7s cubic-bezier(.2,.8,.2,1)" }} />
        </div>
        <div className="flex justify-between text-xs leading-none" style={{ color: "rgba(251,245,230,.62)", minHeight: 12 }}>
          <span dir="rtl">{extras.map(x => <bdi key={x} style={{ marginInlineEnd: 8 }}>{x}</bdi>)}</span><span>יעד 52</span>
        </div>
      </div>
      <div className="shrink-0" style={{ width: 42 }}>{showTime && <CountdownRing timeLeft={timeLeft} total={30} />}</div>
    </div>
  );
}

// ─── Reactions between two online players ──────────────────────────────────────
const REACTION_NAMES = ["צוחק", "כל הכבוד", "אש", "וואו", "עצוב", "כועס", "בונה", "שלום"];

function ReactionRow({ onReact, disabled, className = "", style }) {
  return (
    <div dir="ltr" className={`grid ${className}`} style={style}>
      {REACTIONS.map((r, i) => (
        <button key={r} onClick={() => onReact(i)} disabled={disabled} aria-label={REACTION_NAMES[i]}
          className="flex items-center justify-center leading-none transition active:scale-90 disabled:opacity-40" style={{ height: 48, minWidth: 0, fontSize: "inherit" }}>{r}</button>
      ))}
    </div>
  );
}

function ReactionPicker({ onReact, disabled }) {
  const [open, setOpen] = useState(false);
  useBack(open, () => setOpen(false));
  return (
    <>
      {open && <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />}
      <div className="absolute z-40" style={{ left: 12, bottom: 6 }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
        {open && (
          <motion.div initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1, transition: { duration: 0.13 } }} className="absolute"
            style={{ bottom: 54, left: 0, transformOrigin: "0% 100%" }}>
            <ReactionRow onReact={(i) => { setOpen(false); onReact(i); }} disabled={disabled} className="grid-cols-4 p-1.5 text-3xl"
              style={{ width: 236, background: C.night, borderRadius: 14, boxShadow: `0 0 0 1.5px ${C.straw}, 0 10px 30px rgba(0,0,0,.6)` }} />
          </motion.div>
        )}
        <button onClick={() => setOpen(o => !o)} aria-label="לשלוח אימוג'י" aria-expanded={open} className="flex items-center justify-center"
          style={{ width: 46, height: 46, borderRadius: 14, background: open ? C.straw : C.night, color: open ? C.night : C.straw, boxShadow: `0 0 0 1.5px ${C.straw}, 0 4px 12px rgba(0,0,0,.45)` }}>
          <SmilePlus size={24} />
        </button>
      </div>
    </>
  );
}

// Appears next to whoever sent it, above everything else, and never blocks a tap
function ReactionBubble({ reaction, mine }) {
  return (
    <div className="fixed inset-x-0 z-[70] flex justify-center pointer-events-none" role="status" style={mine ? { bottom: "31dvh" } : { top: "15dvh" }}>
      <AnimatePresence mode="popLayout">
        {reaction && (
          <motion.div key={reaction.id} initial={{ scale: 0.2, opacity: 0, y: mine ? 30 : -30 }}
            animate={{ scale: 1, opacity: 1, y: 0, transition: { type: "spring", stiffness: 380, damping: 15 } }}
            exit={{ scale: 0.6, opacity: 0, transition: { duration: 0.25 } }}
            className="flex items-center justify-center" aria-label={`${mine ? "שלחת" : "היריב"}: ${REACTION_NAMES[reaction.i]}`}
            style={{ width: 84, height: 84, fontSize: 50, lineHeight: 1, borderRadius: "50%", background: C.linen, boxShadow: `0 0 0 3px ${mine ? C.straw : C.thread}, 0 10px 26px rgba(0,0,0,.55)` }}>
            {REACTIONS[reaction.i]}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── Someone lost the connection ───────────────────────────────────────────────
function ConnectionNotice({ connected, awayUntil }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 500); return () => clearInterval(t); }, []);
  if (connected && !awayUntil) return null;
  const left = Math.max(0, Math.ceil(((awayUntil ?? 0) - Date.now()) / 1000));
  return (
    <div role="status" className="absolute z-30 inset-x-0 mx-auto w-fit max-w-[92%] px-4 py-2.5 text-center text-base font-bold"
      style={{ top: "50%", transform: "translateY(-50%)", background: C.night, color: C.linen, borderRadius: 12, boxShadow: `0 0 0 1.5px ${C.straw}, 0 10px 30px rgba(0,0,0,.6)` }}>
      {!connected ? "אין חיבור. מתחברים מחדש..." : <>היריב התנתק. מחכים לו עוד <bdi>{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</bdi></>}
    </div>
  );
}

// ─── Shows what was just played and what it took, then sends it to the winner ──
function PlayedOverlay({ play }) {
  return (
    <AnimatePresence>
      {play && (
        <motion.div key={play.id} className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 pointer-events-none"
          initial={{ opacity: 0, scale: 0.85, y: play.isPlayer ? 70 : -70 }} animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0.22 } }}
          exit={{ opacity: 0, scale: 0.35, y: play.isPlayer ? 190 : -190, transition: { duration: 0.32, ease: "easeIn" } }}>
          <div className="flex items-center justify-center">
            {play.captured.slice(0, 7).map((c, i) => (
              <div key={c.id} style={{ marginInlineStart: i ? "-22px" : 0, transform: `rotate(${(i - (Math.min(play.captured.length, 7) - 1) / 2) * 5}deg)` }}><CardFace card={c} size="crowded" /></div>
            ))}
            <div style={{ marginInlineStart: 10 }}><CardFace card={play.card} size="table" highlight /></div>
          </div>
          <div className="px-3 py-1 text-sm font-bold" style={{ background: C.night, color: C.linen, borderRadius: 8 }}>
            {play.label} {play.captured.length === 1 ? "קלף אחד" : `${play.captured.length} קלפים`} עם <bdi>{play.card.rank}</bdi>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// VISUAL COMPONENTS
// ═══════════════════════════════════════════════════════════════════════════════

// Fire particles
const FIRE_COLORS = ["#ff9500", "#ff6000", "#ff3d00", "#ffcc00", "#ff4500"];
// "Fewer effects": chosen in the game menu, or by the device's reduce-motion setting
const calmChoice = {
  on: (() => { try { return localStorage.getItem("basra-effects") === "off"; } catch { return false; } })(),
  listeners: new Set(),
  subscribe: (f) => { calmChoice.listeners.add(f); return () => calmChoice.listeners.delete(f); },
  get: () => calmChoice.on,
  toggle: () => {
    calmChoice.on = !calmChoice.on;
    try { calmChoice.on ? localStorage.setItem("basra-effects", "off") : localStorage.removeItem("basra-effects"); } catch { /* private mode */ }
    calmChoice.listeners.forEach(f => f());
  },
};
const useCalmChoice = () => useSyncExternalStore(calmChoice.subscribe, calmChoice.get);
function useCalm() { const chosen = useCalmChoice(), device = useReducedMotion(); return chosen || device; }

function FireParticle({ x, y, delay, size, color, drift, dist }) {
  return (
    <motion.div
      initial={{ x, y, opacity: 0.9, scale: 1 }}
      animate={{ x: x + drift, y: y - dist, opacity: 0, scale: 0.15 }}
      transition={{ duration: 0.8 + Math.random() * 0.4, delay, ease: "easeOut" }}
      className="absolute rounded-full pointer-events-none"
      style={{ width: size, height: size, background: `radial-gradient(circle, ${color}, transparent)`, filter: "blur(3px)" }}
    />
  );
}
function FireOverlay({ active, streak }) {
  const calm = useCalm();
  if (!active || calm) return null;
  const count = streak >= 3 ? 42 : 28;
  const w = typeof window !== "undefined" ? window.innerWidth : 400;
  const h = typeof window !== "undefined" ? window.innerHeight : 700;
  const particles = Array.from({ length: count }, (_, i) => ({
    id: i, x: Math.random() * w, y: h - Math.random() * 100,
    delay: Math.random() * 0.45, size: 10 + Math.random() * 28,
    color: FIRE_COLORS[Math.floor(Math.random() * FIRE_COLORS.length)],
    drift: (Math.random() - 0.5) * 80, dist: 100 + Math.random() * 140,
  }));
  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden z-40">
      {particles.map(p => <FireParticle key={p.id} {...p} />)}
    </div>
  );
}

function GoldFlash({ show, double: dbl }) {
  const calm = useCalm(); // no flashing for people who asked their device for less motion
  if (calm) return null;
  return (
    <AnimatePresence>
      {show && (
        <motion.div key="flash"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, dbl ? 0.75 : 0.5, 0.2, dbl ? 0.6 : 0.4, 0] }}
          transition={{ duration: 1.0, times: [0, 0.12, 0.38, 0.62, 1] }}
          className="fixed inset-0 pointer-events-none z-30"
          style={{ background: dbl
            ? "radial-gradient(ellipse at center, rgba(255,100,0,0.7) 0%, rgba(255,215,0,0.5) 40%, transparent 75%)"
            : "radial-gradient(ellipse at center, rgba(255,215,0,0.65) 0%, rgba(212,120,0,0.3) 55%, transparent 80%)" }}
        />
      )}
    </AnimatePresence>
  );
}

// ─── Screen Shake ─────────────────────────────────────────────────────────────
// Wraps children and shakes the entire view on demand via shakeKey prop
function ScreenShake({ shake: asked, children }) {
  const calm = useCalm();
  const shake = !calm && asked;
  const shakeAnim = shake ? {
    x: [0, -8, 10, -10, 8, -6, 6, -4, 3, -2, 0],
    y: [0, 4, -6, 5, -4, 3, -3, 2, -1, 1, 0],
  } : { x: 0, y: 0 };
  return (
    <motion.div
      animate={shakeAnim}
      transition={shake ? { duration: 0.55, ease: "easeOut" } : { duration: 0 }}
      className="flex flex-col flex-1 min-h-0 w-full">
      {children}
    </motion.div>
  );
}

// ─── Basra Pop Announcement ───────────────────────────────────────────────────
function BasraPopup({ show, isPlayer, streak, is7D, p2Label }) {
  const double = streak >= 2;
  const mainWord = is7D ? "קומא!" : (double ? `בסרה ‎×${streak}!` : "בסרה!");
  const color = is7D ? "#fbf5e6" : (double ? "#ff6000" : "#e3ad4a");
  const shadow = is7D
    ? "0 0 34px rgba(194,43,56,0.95), 0 5px 0 #6d0f1a, 0 8px 20px rgba(0,0,0,0.7)"
    : double
    ? "0 0 40px rgba(255,96,0,0.9), 0 4px 0 #7a2d00, 0 8px 20px rgba(0,0,0,0.7)"
    : "0 0 30px rgba(212,175,55,0.9), 0 4px 0 #7a5c00, 0 8px 20px rgba(0,0,0,0.7)";
  const stroke = is7D ? "3px #c22b38" : (double ? "2px #ff3d00" : "2px #a87d00");

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="basra-pop"
          initial={{ opacity: 0, scale: 0.2, y: 40 }}
          animate={{ opacity: 1, scale: 1, y: 0,
            transition: { type: "spring", stiffness: 420, damping: 18 } }}
          exit={{ opacity: 0, scale: 1.6, y: -60,
            transition: { duration: 0.45, ease: [0.4, 0, 0.2, 1] } }}
          className="fixed inset-0 flex items-center justify-center pointer-events-none z-50">
          <div style={{ textAlign: "center" }}>
            {/* Who made it */}
            {!isPlayer && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0, transition: { delay: 0.05 } }}
                style={{ fontSize: 20, color: "#fbf5e6", textShadow: "0 2px 6px #000", marginBottom: 6, fontWeight: 600, letterSpacing: "0.08em" }}>
                {p2Label === "מחשב" || !p2Label ? "המחשב" : p2Label} עשה
              </motion.div>
            )}
            <motion.div
              animate={{ rotate: [-3, 3, -2, 2, 0] }}
              transition={{ duration: 0.4, delay: 0.05 }}
              style={{
                fontFamily: "'Suez One', serif",
                fontSize: (double || is7D) ? "clamp(64px, 18vw, 96px)" : "clamp(52px, 15vw, 80px)",
                fontWeight: 900,
                letterSpacing: "0.04em",
                lineHeight: 1,
                color,
                textShadow: shadow,
                WebkitTextStroke: stroke,
              }}>
              {mainWord}
            </motion.div>
            {is7D && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { delay: 0.18 } }}
                style={{ fontSize: 22, marginTop: 6 }}>
                ♦ 7
              </motion.div>
            )}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: { delay: 0.22 } }}
              style={{ fontSize: 20, color: "#fbf5e6", textShadow: "0 2px 6px #000", marginTop: 8, fontWeight: 600 }}>
              ‎+10 נקודות
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ─── Dealing animation: cards fly from deck position ─────────────────────────
// Each card in the hand receives a staggered "fly-in from deck" animation
// The deck is visually at bottom-left of the table area; we simulate origin from there


function StreakMeter({ streak, small }) {
  const max = 5, active = Math.min(streak, max);
  if (streak === 0 && small) return null;
  return (
    <div className="flex flex-col items-center gap-0.5">
      {!small && <div className="text-xs text-white/40 mb-0.5">רצף</div>}
      <div className="flex gap-0.5 items-end">
        {Array.from({ length: max }).map((_, i) => {
          const lit = i < active, isTop = i === active - 1;
          return (
            <motion.div key={i} initial={false}
              animate={lit ? { scale: isTop ? [1, 1.4, 1] : 1, opacity: 1 } : { scale: 0.65, opacity: 0.15 }}
              transition={lit && isTop ? { duration: 0.35 } : {}}>
              <Flame size={isTop && lit ? (small ? 18 : 20) : (small ? 13 : 15)}
                style={{ color: lit ? (streak >= 3 ? "#ff3d00" : streak >= 2 ? "#ff7700" : "#fbbf24") : "#ffffff33",
                  filter: lit && streak >= 2 ? `drop-shadow(0 0 ${streak >= 3 ? 6 : 3}px orange)` : "none", transition: "all 0.3s" }} />
            </motion.div>
          );
        })}
        {streak > max && <span className="text-xs text-orange-400 font-bold">×{streak}</span>}
      </div>
    </div>
  );
}



function Toast({ message, emoji, big }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -50, scale: 0.65 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 320, damping: 17 } }}
      exit={{ opacity: 0, y: -30, scale: 0.8, transition: { duration: 0.22 } }}
      className={`fixed top-6 inset-x-0 mx-auto w-fit max-w-[92vw] z-50 flex items-center gap-2 px-5 py-3 rounded-2xl shadow-2xl font-bold ${big ? "text-xl" : "text-base"}`}
      style={{
        background: big ? "linear-gradient(135deg,#ff6000,#ffaa00,#ff6000)" : "linear-gradient(135deg,#e3ad4a,#f5d16e,#e3ad4a)",
        color: "#1a1a1a",
        boxShadow: big ? "0 0 50px rgba(255,120,0,0.9),0 4px 24px rgba(0,0,0,0.5)" : "0 4px 20px rgba(0,0,0,0.4)",
      }}>
      <span className={big ? "text-3xl" : "text-xl"}>{emoji}</span>
      <span>{message}</span>
    </motion.div>
  );
}

function CountdownRing({ timeLeft, total = 30 }) {
  const r = 22, circ = 2 * Math.PI * r;
  const progress = Math.max(0, timeLeft / total);
  const offset = circ * (1 - progress);
  const critical = timeLeft <= 5, urgent = timeLeft <= 10;
  const color = critical ? "#ef4444" : urgent ? "#f97316" : "#e3ad4a";
  return (
    <motion.div animate={critical ? { scale: [1, 1.08, 1] } : { scale: 1 }}
      transition={critical ? { repeat: Infinity, duration: 0.6 } : {}}
      className="relative flex items-center justify-center" style={{ width: 42, height: 42 }}>
      <svg width="42" height="42" viewBox="0 0 56 56" className="absolute" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="28" cy="28" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="3.5" />
        <motion.circle cx="28" cy="28" r={r} fill="none" stroke={color} strokeWidth="3.5" strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={offset}
          animate={{ strokeDashoffset: offset, stroke: color }}
          transition={{ duration: 0.4, ease: "linear" }}
          style={{ filter: critical ? `drop-shadow(0 0 4px ${color})` : "none" }} />
      </svg>
      <motion.span key={timeLeft}
        initial={{ scale: urgent ? 1.25 : 1, opacity: 0.7 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.2 }}
        className="font-bold text-sm relative z-10" style={{ color, fontVariantNumeric: "tabular-nums" }}>
        {timeLeft}
      </motion.span>
    </motion.div>
  );
}

// What the phone's back button does while `active`. The last one to become active wins
function useBack(active, handler) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => active ? onBack(() => latest.current()) : undefined, [active]);
}

// Keyboard and screen readers: moves focus into a dialog, keeps Tab inside, closes on Escape, then gives focus back
function useDialog(label, onClose) {
  const ref = useRef(null);
  useBack(!!onClose, onClose);
  useEffect(() => {
    const before = document.activeElement;
    ref.current?.focus({ preventScroll: true });
    return () => before?.isConnected && before.focus?.({ preventScroll: true });
  }, []);
  const onKeyDown = (e) => {
    if (e.key === "Escape" && onClose) { e.stopPropagation(); onClose(); }
    if (e.key !== "Tab") return;
    const items = [...ref.current.querySelectorAll("button:not(:disabled), a[href], [tabindex='0']")];
    const first = items[0], last = items[items.length - 1], at = document.activeElement;
    if (!first) return e.preventDefault();
    if (e.shiftKey ? at === first || at === ref.current : at === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  };
  return { ref, role: "dialog", "aria-modal": true, "aria-label": label, tabIndex: -1, onKeyDown };
}

function ConfirmRestartModal({ onConfirm, onCancel }) {
  const dialog = useDialog("להתחיל משחק חדש?", onCancel);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onCancel}>
      <motion.div {...dialog}
        initial={{ scale: 0.8, y: 30 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.85, y: 20 }}
        transition={{ type: "spring", stiffness: 320, damping: 22 }}
        className="relative bg-[#2b0d14] border border-white/10 rounded-2xl p-6 max-w-xs w-full max-h-full overflow-y-auto text-right shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="text-3xl mb-3 text-center">🔄</div>
        <h2 className="text-lg font-bold text-white mb-2 text-center">להתחיל משחק חדש?</h2>
        <p className="text-sm text-white/75 text-center mb-5">המשחק הנוכחי לא יישמר.</p>
        <div className="flex gap-3">
          <button onClick={onCancel}
            className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white/70 border border-white/15 hover:bg-white/8 transition-all">
            המשך לשחק
          </button>
          <button onClick={onConfirm}
            className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all"
            style={{ background: "#e3ad4a", color: "#1a1a1a" }}>
            כן, משחק חדש
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

function ConfirmQuitModal({ onConfirm, onCancel, online }) {
  const dialog = useDialog("לצאת מהמשחק?", onCancel);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onCancel}>
      <motion.div {...dialog}
        initial={{ scale: 0.8, y: 30 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.85, y: 20 }}
        transition={{ type: "spring", stiffness: 320, damping: 22 }}
        className="relative bg-[#2b0d14] border border-white/10 rounded-2xl p-6 max-w-xs w-full max-h-full overflow-y-auto text-right shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="text-3xl mb-3 text-center">🚪</div>
        <h2 className="text-lg font-bold text-white mb-2 text-center">לצאת מהמשחק?</h2>
        <p className="text-sm text-white/75 text-center mb-5">{online ? "היריב ינצח במשחק." : "המשחק נשמר, ואפשר להמשיך אותו מדף הבית."}</p>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white/70 border border-white/15 hover:bg-white/8 transition-all">
            המשך לשחק
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all"
            style={{ background: "linear-gradient(135deg,#ef4444,#dc2626)", color: "#fff", boxShadow: "0 4px 14px rgba(239,68,68,0.35)" }}>
            כן, לצאת
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

function InfoModal({ onClose }) {
  const dialog = useDialog("חוקי המשחק", onClose);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}>
      <motion.div {...dialog}
        initial={{ scale: 0.82, y: 40 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.82, y: 40 }}
        className="relative bg-[#2b0d14] border border-white/10 rounded-2xl max-w-sm w-full shadow-2xl text-right overflow-hidden"
        style={{ maxHeight: "85vh" }}
        onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-white/10">
          <button onClick={onClose} aria-label="לסגור" className="-m-2 p-2 text-white/70 hover:text-white transition-colors"><X size={22} /></button>
          <h2 className="text-lg font-bold text-[#e3ad4a]">חוקי המשחק</h2>
        </div>

        {/* Scrollable content */}
        <div tabIndex={0} role="region" aria-label="טקסט החוקים" className="overflow-y-auto px-5 py-4 space-y-5" style={{ maxHeight: "calc(85vh - 64px)" }}>

          {/* Goal */}
          <section>
            <h3 className="text-[#e3ad4a] font-bold text-sm mb-1.5 flex items-center gap-1.5">מטרת המשחק</h3>
            <p className="text-white/85 text-sm leading-relaxed">
              להגיע ל-<span className="text-white font-semibold">52 נקודות</span>. משחקים חפיסה אחרי חפיסה, והניקוד מצטבר עד שיש מנצח.
            </p>
          </section>

          {/* How to play */}
          <section>
            <h3 className="text-[#e3ad4a] font-bold text-sm mb-1.5 flex items-center gap-1.5">איך משחקים?</h3>
            <div className="space-y-2 text-sm text-white/85 leading-relaxed">
              <p>• כל שחקן מקבל <span className="text-white font-semibold">4 קלפים</span> ביד, ו-4 קלפים מונחים על השולחן.</p>
              <p>• בכל תור שחקן <span className="text-white font-semibold">זורק קלף אחד</span> מהיד שלו.</p>
              <p>• אם הקלף <span className="text-white font-semibold">תואם בערך</span> לקלף על השולחן — הוא לוכד אותו.</p>
              <p>• אם הקלף <span className="text-white font-semibold">שווה לסכום</span> של כמה קלפים על השולחן — הוא לוכד את כולם. לדוגמה: 9 לוכד 5 ו-4.</p>
              <p>• אפשר ללכוד בבת אחת גם לפי ערך וגם לפי סכום. לדוגמה: 10 לוכד 10, 5 ו-5.</p>
              <p>• <span className="text-white font-semibold">מלכה ומלך</span> (Q, K) לוכדים רק קלף זהה, לא סכום.</p>
              <p>• אם אין לכידה — הקלף נשאר על השולחן.</p>
              <p>• כשהחפיסה נגמרת, הקלפים שנשארו על השולחן עוברים למי שלכד אחרון.</p>
            </div>
          </section>

          {/* Basra */}
          <section>
            <h3 className="text-[#e3ad4a] font-bold text-sm mb-1.5 flex items-center gap-1.5">בסרה</h3>
            <p className="text-white/85 text-sm leading-relaxed">
              אם לכדת את <span className="text-white font-semibold">כל הקלפים על השולחן</span> בבת אחת, לפי ערך או לפי סכום — זה <span className="text-[#e3ad4a] font-semibold">בסרה</span>! מקבלים ‎+10 נקודות מיד. מלכה ומלך לא מנקים את השולחן, אבל אם יש על השולחן רק מלכה ולקחת אותה עם מלכה, או רק מלך ולקחת אותו עם מלך — זו בסרה. ג'וקר אף פעם לא עושה בסרה. שתי בסרות ברצף מדליקות אש על המסך. כל בסרה מסומנת על השולחן, בצד של מי שעשה אותה, בקלף הפוך שמונח לרוחב.
            </p>
          </section>

          {/* Special cards */}
          <section>
            <h3 className="text-[#e3ad4a] font-bold text-sm mb-1.5 flex items-center gap-1.5">קלפים מיוחדים</h3>
            <div className="space-y-2 text-sm">
              <div className="flex items-start gap-2 bg-white/5 rounded-xl p-2.5">
                <span className="text-[#e3ad4a] font-bold w-12 shrink-0">J (ג'וקר)</span>
                <span className="text-white/85">מנקה את כל השולחן אוטומטית — אבל <span className="text-white">לא</span> נחשב בסרה. שווה נקודה אחת.</span>
              </div>
              <div className="flex items-start gap-2 bg-white/5 rounded-xl p-2.5">
                <span className="text-[#e3ad4a] font-bold w-12 shrink-0">7 ♦</span>
                <span className="text-white/85"><span className="text-[#e3ad4a] font-semibold">קומא</span> — מנקה כמו ג'וקר, אבל נחשב קומא (‎+10) אם על השולחן יש: ציור בודד, או קלפי ספרות שסכומם עד 10.</span>
              </div>
              <div className="flex items-start gap-2 bg-white/5 rounded-xl p-2.5">
                <span className="text-[#e3ad4a] font-bold w-12 shrink-0">A (אס)</span>
                <span className="text-white/85">כל אס שאספת שווה נקודה אחת.</span>
              </div>
              <div className="flex items-start gap-2 bg-white/5 rounded-xl p-2.5">
                <span className="text-[#e3ad4a] font-bold w-12 shrink-0">2 ♠</span>
                <span className="text-white/85">שווה 2 נקודות.</span>
              </div>
              <div className="flex items-start gap-2 bg-white/5 rounded-xl p-2.5">
                <span className="text-[#e3ad4a] font-bold w-12 shrink-0">10 ♦</span>
                <span className="text-white/85">שווה 3 נקודות.</span>
              </div>
            </div>
          </section>

          {/* Scoring summary */}
          <section>
            <h3 className="text-[#e3ad4a] font-bold text-sm mb-1.5 flex items-center gap-1.5">ניקוד וניצחון</h3>
            <div className="grid grid-cols-2 gap-1.5 text-sm mb-3">
              {[
                ["בסרה / קומא", "‎+10 נקודות"],
                ["ג'וקר (J)", "‎+1 לכל אחד"],
                ["אס (A)", "‎+1 לכל אחד"],
                ["2 ♠", "‎+2 נקודות"],
                ["10 ♦", "‎+3 נקודות"],
                ["רוב הקלפים בחפיסה", "‎+6 נקודות"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between bg-white/5 rounded-lg px-2.5 py-1.5">
                  <span className="text-white/60">{k}</span>
                  <span className="text-[#e3ad4a] font-semibold">{v}</span>
                </div>
              ))}
            </div>
            <div className="bg-yellow-400/10 border border-yellow-400/25 rounded-xl p-3 text-sm">
              <div className="text-[#e3ad4a] font-bold mb-1">איך מנצחים?</div>
              <p className="text-white/85 leading-relaxed">
                בסוף כל חפיסה בודקים את הניקוד: <span className="text-white font-semibold">מי שהגיע ל-52 נקודות מנצח.</span> אם שניכם הגעתם, מנצח מי שיש לו יותר. אם אף אחד לא הגיע, או שיש תיקו, מערבבים חפיסה חדשה והניקוד נשמר.
              </p>
            </div>
          </section>

          {/* Timer */}
          <section className="pb-1">
            <h3 className="text-[#e3ad4a] font-bold text-sm mb-1.5 flex items-center gap-1.5">טיימר</h3>
            <p className="text-white/85 text-sm leading-relaxed">
              יש לך <span className="text-white font-semibold">30 שניות</span> לכל תור. אם הזמן נגמר — קלף אקראי מהיד שלך ישוחק אוטומטית. נגד המחשב, פתיחת התפריט עוצרת את השעון, ואפשר גם לשחק בלי שעון דרך התפריט. נגד חבר השעון ממשיך.
            </p>
          </section>

        </div>
      </motion.div>
    </motion.div>
  );
}

function EndScreen({ result, playerScore, cpuScore, playerBasras, cpuBasras, mode, onRestart, onMenu, playerTotals, cpuTotals, online, reactions }) {
  const isMP = mode === MODE.LOCAL_MP;
  const p1Label = isMP ? "שחקן 1" : "אתה";
  const p2Label = isMP ? "שחקן 2" : online ? "היריב" : "מחשב";
  const won = result === "player";
  const dialog = useDialog("סוף המשחק");
  const lost = result === "cpu";

  const reason = online?.over?.reason;
  const note = !reason || reason === "score" ? null
    : reason === "left" ? (won ? "היריב יצא מהמשחק." : null)
    : reason === "away" ? (won ? "היריב התנתק ולא חזר תוך 2 דקות." : "החיבור שלך נותק ליותר מ-2 דקות.")
    : won ? "היריב לא שיחק שלושה תורות ברצף." : "לא שיחקת שלושה תורות ברצף.";
  const gone = online && (reason === "left" || online.over?.gone);
  const asked = online?.again?.me, invited = online?.again?.opponent;
  const emoji = won ? "🏆" : "😔";
  const titleColor = won ? "#e3ad4a" : "#ef4444";
  const borderColor = titleColor;
  const titleText = won
    ? (isMP ? "שחקן 1 ניצח!" : "ניצחת!")
    : (isMP ? "שחקן 2 ניצח!" : online ? (result === "none" ? "המשחק הופסק" : "היריב ניצח!") : "המחשב ניצח!");

  // Score breakdown across every deck played in the match
  const breakdown = (t, basras) => [
    { label: `בסרה/קומא ‎×${basras}`, pts: basras * 10 },
    { label: `אס ‎×${t.aces}`, pts: t.aces },
    { label: `ג'וקר ‎×${t.jacks}`, pts: t.jacks },
    { label: `‎2♠ ×${t.twoSpades}`, pts: t.twoSpades * 2 },
    { label: `‎10♦ ×${t.tenDiamonds}`, pts: t.tenDiamonds * 3 },
    { label: `רוב הקלפים ‎×${t.mostCards}`, pts: t.mostCards * 6 },
  ].filter(item => item.pts > 0);

  const pBreak = breakdown(playerTotals, playerBasras);
  const cBreak = breakdown(cpuTotals, cpuBasras);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <motion.div {...dialog} initial={{ scale: 0.6, y: 60 }} animate={{ scale: 1, y: 0, transition: { type: "spring", stiffness: 200, damping: 18 } }}
        className="text-center rounded-3xl border shadow-2xl w-full mx-auto overflow-x-hidden overflow-y-auto max-h-full"
        style={{ maxWidth: 340, background: "#2b0d14", borderColor }}>

        {/* Result header */}
        <div className="px-6 pt-6 pb-4">
          <div className="text-5xl mb-3">{emoji}</div>
          <h2 className="text-3xl" style={{ color: titleColor, fontFamily: DISPLAY }}>{titleText}</h2>
          {note && <p className="text-sm mt-2" style={{ color: C.linen }}>{note}</p>}
          {online && !gone && (asked || invited) && <p className="text-sm mt-2 font-bold" role="status" style={{ color: C.straw }}>{asked ? "מחכים שהיריב יסכים..." : "היריב רוצה עוד משחק!"}</p>}
          {online?.over?.gone && <p className="text-sm mt-2" style={{ color: C.linen }}>היריב יצא.</p>}
        </div>
        {online && !gone && reactions}

        {/* Score columns */}
        <div className="flex gap-3 px-4 pb-4 text-right">
          {/* Player 1 */}
          <div className="flex-1 rounded-2xl p-3" style={{ background: "rgba(255,255,255,0.05)", border: won ? "1px solid rgba(212,175,55,0.3)" : "1px solid rgba(255,255,255,0.06)" }}>
            <div className="text-xs text-white/75 mb-1">{p1Label}</div>
            <div className="text-2xl font-bold text-white mb-2">{playerScore}</div>
            {pBreak.length > 0 ? (
              <div className="space-y-1">
                {pBreak.map((item, i) => (
                  <div key={i} className="flex justify-between text-xs">
                    <span dir="ltr" className="text-[#e3ad4a]">+{item.pts}</span>
                    <span className="text-white/75">{item.label}</span>
                  </div>
                ))}
              </div>
            ) : <div className="text-xs text-white/70">—</div>}
            <div className="mt-2 pt-2 border-t border-white/10 text-xs text-white/70">
              {playerTotals.cards} קלפים
            </div>
          </div>

          {/* Player 2 / CPU */}
          <div className="flex-1 rounded-2xl p-3" style={{ background: "rgba(255,255,255,0.05)", border: lost ? "1px solid rgba(239,68,68,0.3)" : "1px solid rgba(255,255,255,0.06)" }}>
            <div className="text-xs text-white/75 mb-1">{p2Label}</div>
            <div className="text-2xl font-bold text-white mb-2">{cpuScore}</div>
            {cBreak.length > 0 ? (
              <div className="space-y-1">
                {cBreak.map((item, i) => (
                  <div key={i} className="flex justify-between text-xs">
                    <span dir="ltr" className="text-[#e3ad4a]">+{item.pts}</span>
                    <span className="text-white/75">{item.label}</span>
                  </div>
                ))}
              </div>
            ) : <div className="text-xs text-white/70">—</div>}
            <div className="mt-2 pt-2 border-t border-white/10 text-xs text-white/70">
              {cpuTotals.cards} קלפים
            </div>
          </div>
        </div>

        {/* Buttons */}
        <div className="flex gap-2 px-4 pb-5">
          <button onClick={onMenu} className="flex-1 py-2.5 rounded-xl font-bold text-white/70 border border-white/20 hover:bg-white/10 transition-all text-sm flex items-center justify-center gap-1">
            <ChevronLeft size={14} /> תפריט
          </button>
          {!gone && <button onClick={onRestart} disabled={!!asked}
            className="disabled:opacity-60 flex-1 py-2.5 rounded-xl font-bold text-slate-900 flex items-center justify-center gap-2"
            style={{ background: "#e3ad4a" }}>
            <RefreshCw size={14} /> שוב
          </button>}
        </div>
      </motion.div>
    </motion.div>
  );
}

// ─── Pass-Device Screen (Local MP) ─────────────────────────────────────────────
function PassDeviceScreen({ toPlayer, onReveal }) {
  return (
    <motion.div
      key="pass-screen"
      initial={{ opacity: 0, scale: 1.05 }}
      animate={{ opacity: 1, scale: 1, transition: { duration: 0.4 } }}
      exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.35 } }}
      className="fixed inset-0 z-40 flex flex-col items-center justify-center"
      style={{ background: "radial-gradient(ellipse at center, #0a1628 0%, #040d07 100%)" }}>

      <div className="relative z-10 flex flex-col items-center">
      {/* Animated divider lines */}
      <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.15, duration: 0.5 }}
        className="w-24 h-0.5 mb-8 rounded-full" style={{ background: "linear-gradient(90deg,transparent,#e3ad4a,transparent)" }} />

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}
        className="text-center px-8">
        <div className="text-5xl mb-4">🔄</div>
        <h2 className="text-2xl font-bold mb-2" style={{ color: "#e3ad4a" }}>
          תור {toPlayer}!
        </h2>
        <p className="text-white/50 text-sm mb-8">
          העבירו את המכשיר אל {toPlayer}.<br />לחץ "חשוף קלפים" כשמוכנים.
        </p>

        <motion.button
          onClick={onReveal}
          whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.97 }}
          className="flex items-center gap-2 mx-auto px-8 py-4 rounded-2xl font-bold text-slate-900 text-lg shadow-2xl"
          style={{ background: "#e3ad4a", boxShadow: "0 0 30px rgba(212,175,55,0.4)" }}>
          <Eye size={20} />
          חשוף קלפים
        </motion.button>
      </motion.div>

      <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.15, duration: 0.5 }}
        className="w-24 h-0.5 mt-8 rounded-full" style={{ background: "linear-gradient(90deg,transparent,#e3ad4a,transparent)" }} />
      </div>
    </motion.div>
  );
}

// ─── Mode Selector Screen ──────────────────────────────────────────────────────
function ModeSelector({ onSelect, saved, onContinue, onDiscard, onFriend, onCode, onResume, creating }) {
  const [showInfo, setShowInfo] = useState(false);
  const fan = [{ rank: "J", suit: "♣" }, { rank: "Q", suit: "♥" }, { rank: "K", suit: "♠" }, { rank: "7", suit: "♦" }];
  return (
    <div dir="rtl" lang="he" className="relative h-dvh flex flex-col items-center overflow-x-hidden overflow-y-auto"
      style={{ background: SCREEN_BG, fontFamily: BODY, color: C.linen }}>
      <TibebBand height={12} />
      <AnimatePresence>
        {showInfo && <InfoModal onClose={() => setShowInfo(false)} />}
      </AnimatePresence>

      <h1 className="relative z-10 shrink-0" style={{ fontFamily: DISPLAY, color: C.straw, fontSize: "clamp(46px, min(17vw, 11dvh), 108px)", lineHeight: 1, marginTop: "5dvh", whiteSpace: "nowrap" }}>מלך הבסרה</h1>
      <p className="relative z-10 text-base sm:text-lg shrink-0" style={{ color: "rgba(251,245,230,.82)" }}>מי ינקה את השולחן?</p>

      {/* The table, with a hand of cards on it */}
      <div className="relative flex-1 w-full flex items-center justify-center" style={{ minHeight: 130 }}>
        <Mesob style={{ position: "absolute", top: 12, height: "calc(100% + 24px)", maxWidth: "106vw" }} />
        <div className="relative flex justify-center" dir="ltr">
          {fan.map((c, i) => (
            <motion.div key={c.rank} style={{ marginLeft: i ? "-14px" : 0, transformOrigin: "50% 130%" }}
              initial={{ rotate: 0, y: 40, opacity: 0 }} animate={{ rotate: (i - 1.5) * 9, y: Math.abs(i - 1.5) * 7, opacity: 1 }}
              transition={{ delay: 0.15 + i * 0.07, type: "spring", stiffness: 170, damping: 17 }}>
              <CardFace card={{ ...c, id: c.rank }} size="hand" />
            </motion.div>
          ))}
        </div>
      </div>

      <div className="relative z-10 w-full max-w-sm px-6 flex flex-col items-center gap-2.5 shrink-0" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
        <motion.button onClick={() => saved ? onContinue() : onSelect(MODE.VS_CPU)} whileTap={{ scale: 0.97, y: 3 }}
          className="w-full py-3.5 text-xl" style={{ fontFamily: DISPLAY, background: C.straw, color: C.night, borderRadius: 14, boxShadow: `0 5px 0 ${C.strawDark}, 0 12px 24px rgba(0,0,0,.4)` }}>
          {saved ? "להמשיך את המשחק" : "שחק נגד המחשב"}
        </motion.button>
        {saved && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 w-full mt-1.5 text-base" style={{ color: "rgba(251,245,230,.85)" }}>
            <p className="leading-snug">
              <span className="block font-bold" style={{ color: C.linen }}>יש לך משחק שלא הסתיים</span>
              <span className="block">נקודות: אתה {totalOf(saved.playerScore, saved.playerCaptured)}, המחשב {totalOf(saved.cpuScore, saved.cpuCaptured)}</span>
            </p>
            <button onClick={onDiscard} className="py-1.5 font-bold underline underline-offset-4" style={{ color: C.straw }}>משחק חדש</button>
          </div>
        )}
        <div className="flex flex-wrap gap-2.5 w-full mt-1.5">
        <button onClick={onFriend} disabled={!onlineReady || creating}
          className="flex items-center justify-center gap-2 flex-auto px-3 py-3 text-lg font-bold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60"
          style={{ borderRadius: 14, border: `1.5px solid ${C.straw}`, color: C.linen }}>
          <Users size={18} className="shrink-0" />{creating ? "פותחים..." : onlineReady ? "הזמן חבר" : "הזמן חבר (בקרוב)"}
        </button>
        {onlineReady && <button onClick={onCode} className="flex-auto px-3 py-3 text-lg font-bold whitespace-nowrap"
          style={{ borderRadius: 14, border: "1.5px solid rgba(251,245,230,.45)", color: C.linen }}>יש לי קוד</button>}
        </div>
        {onResume && (
          <button onClick={onResume} className="text-base font-bold underline underline-offset-4 py-1" style={{ color: C.straw }}>חזרה למשחק עם החבר</button>
        )}
        <button onClick={() => setShowInfo(true)} className="flex items-center gap-2 px-4 py-2 text-base font-bold" style={{ color: C.linen }}>
          <Info size={16} />חוקי המשחק
        </button>
        <p className="text-sm" style={{ color: "rgba(251,245,230,.7)" }}>נוצר ע"י <span className="font-bold" style={{ color: C.straw }}>אמיר נגט</span></p>
        <nav aria-label="מידע משפטי" className="flex flex-wrap justify-center gap-x-4 text-sm -mt-1.5" style={{ color: "rgba(251,245,230,.7)" }}>
          {[["privacy", "פרטיות"], ["terms", "תנאי שימוש"], ["accessibility", "נגישות"], ["support", "תמיכה"]].map(([to, text]) => <a key={to} href={`/${to}.html`} className="underline underline-offset-4 py-1">{text}</a>)}
        </nav>
      </div>
      <TibebBand height={12} />
    </div>
  );
}

// ─── Game against the computer: an unfinished game kept on this device ──
try { localStorage.removeItem("basra-level"); } catch { /* private mode */ } // left by versions that had difficulty levels
const clearSavedGame = () => { try { localStorage.removeItem("basra-game"); } catch { /* private mode */ } };
function saveGame(g) {
  const { _pendingFX, ...rest } = g; // effects are not replayed when the game is opened again
  try { localStorage.setItem("basra-game", JSON.stringify({ v: 1, game: { ...rest, selectedCard: null } })); } catch { /* private mode or full */ }
}
function loadGame() {
  try {
    const { v, game: g } = JSON.parse(localStorage.getItem("basra-game"));
    const cards = [g.deck, g.playerHand, g.cpuHand, g.tableCards, g.playerCaptured, g.cpuCaptured].flat();
    const whole = cards.length === 52 && new Set(cards.map(c => c.id)).size === 52;
    const turn = g.phase === PHASE.PLAYER_TURN ? g.playerHand : g.phase === PHASE.CPU_TURN ? g.cpuHand : [];
    if (v === 1 && g.mode === MODE.VS_CPU && whole && turn.length && Number.isFinite(g.playerScore + g.cpuScore)) return g;
  } catch { /* nothing saved, or not readable */ }
  return null;
}
const totalOf = (score, captured) => score + bonusPoints(captured);

// Short vibration on phones that allow it. Off together with the other effects
const buzz = (kind) => { if (!calmChoice.on) vibrate(kind); };

// ═══════════════════════════════════════════════════════════════════════════════
// GAME STATE INIT
// ═══════════════════════════════════════════════════════════════════════════════
const ONLINE_ERRORS = {
  missing: "השולחן כבר לא קיים. בקשו מהחבר קישור או קוד חדש.",
  full: "כבר יושבים שני שחקנים בשולחן הזה.",
  replaced: "המשחק נפתח במכשיר או בחלון אחר.",
  busy: "נפתחו יותר מדי שולחנות. נסו שוב בעוד דקה.",
  server: "לא הצלחנו להתחבר לשרת. בדקו את האינטרנט ונסו שוב.",
};

const CODE_ERRORS = {
  code: "הקוד לא נמצא. בדקו את הספרות, או בקשו מהחבר קוד חדש.",
  tries: "יותר מדי ניסיונות. נסו שוב בעוד דקה.",
  server: ONLINE_ERRORS.server,
};

// Typing a friend's six digits. The field is at the top, so the phone keyboard does not cover it.
function CodeEntry({ onFound, onBack }) {
  const [digits, setDigits] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const submit = async (value) => {
    if (busy || value.length !== 6) return;
    setBusy(true); setError(null);
    try { onFound(await findRoom(value)); }
    catch (e) { setError(CODE_ERRORS[e.message] ?? CODE_ERRORS.server); setBusy(false); }
  };
  const change = (e) => {
    const value = e.target.value.replace(/\D/g, "").slice(0, 6);
    setDigits(value); setError(null);
    if (value.length === 6 && value !== digits) submit(value);
  };
  return (
    <div dir="rtl" lang="he" className="relative h-dvh flex flex-col items-center overflow-x-hidden overflow-y-auto" style={{ background: SCREEN_BG, fontFamily: BODY, color: C.linen }}>
      <TibebBand height={12} />
      <form onSubmit={(e) => { e.preventDefault(); submit(digits); }} className="relative z-10 w-full max-w-sm px-6 flex flex-col items-center gap-3 text-center shrink-0" style={{ marginTop: "5dvh" }}>
        <label htmlFor="room-code" style={{ fontFamily: DISPLAY, color: C.straw, fontSize: 34, lineHeight: 1.15 }}>מה הקוד של החבר?</label>
        <input id="room-code" dir="ltr" value={digits} onChange={change} readOnly={busy} autoFocus inputMode="numeric" autoComplete="off" placeholder="000000"
          aria-invalid={!!error} aria-describedby="room-code-note"
          className="w-full py-3 text-center outline-none placeholder:opacity-25 focus:ring-2"
          style={{ "--tw-ring-color": C.straw, fontFamily: NUMBERS, fontWeight: 800, fontSize: 40, letterSpacing: ".18em", textIndent: ".18em", color: C.ink, background: C.linen, borderRadius: 14 }} />
        <p id="room-code-note" role="status" className="text-base" style={{ minHeight: 48, color: error ? "#ffb3a8" : "rgba(251,245,230,.85)" }}>
          {error ?? (busy ? "מחפשים את השולחן..." : "6 ספרות שמופיעות במסך של החבר.")}
        </p>
        <button type="submit" disabled={busy || digits.length !== 6} className="w-full py-3.5 text-xl disabled:opacity-50"
          style={{ fontFamily: DISPLAY, background: C.straw, color: C.night, borderRadius: 14, boxShadow: `0 5px 0 ${C.strawDark}, 0 12px 24px rgba(0,0,0,.4)` }}>להצטרף למשחק</button>
        <button type="button" onClick={onBack} className="py-2 text-base font-bold" style={{ color: "rgba(251,245,230,.85)" }}>ביטול</button>
      </form>
      <div className="relative flex-1 w-full min-h-0" aria-hidden="true">
        <Mesob style={{ position: "absolute", top: 24, left: "50%", transform: "translateX(-50%)", width: "min(120vw, 560px)" }} />
      </div>
      <TibebBand height={12} />
    </div>
  );
}

// Invitation, waiting and connection problems, before the cards are dealt
function Lobby({ code, short, seated, invited, error, connected, onJoin, onBack }) {
  const [copied, setCopied] = useState(false);
  const link = inviteLink(code ?? "");
  const text = `בואו לשחק איתי בסרה! ${link}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  const primary = { fontFamily: DISPLAY, background: C.straw, color: C.night, borderRadius: 14, boxShadow: `0 5px 0 ${C.strawDark}, 0 12px 24px rgba(0,0,0,.4)` };
  return (
    <div dir="rtl" lang="he" className="relative h-dvh flex flex-col items-center overflow-x-hidden overflow-y-auto" style={{ background: SCREEN_BG, fontFamily: BODY, color: C.linen }}>
      <TibebBand height={12} />
      <div className="relative flex-1 w-full flex items-center justify-center" style={{ minHeight: 60 }} aria-hidden="true">
        <Mesob style={{ position: "absolute", height: "88%", maxWidth: "92vw" }} />
        <BunaCup style={{ top: "20%", left: "calc(50% - 20dvh)", transform: "translateX(-50%)" }} />
        {!error && !invited && <BunaCup delay={0.6} style={{ bottom: "20%", right: "calc(50% - 20dvh)", transform: "translateX(50%)", opacity: 0.35 }} />}
      </div>
      <div className="relative z-10 w-full max-w-sm px-6 pb-8 flex flex-col items-center gap-3 text-center shrink-0" role="status">
        <h1 style={{ fontFamily: DISPLAY, color: C.straw, fontSize: 34, lineHeight: 1.15 }}>
          {error ? "אי אפשר להיכנס לשולחן" : invited ? "חבר הזמין אותך לבסרה" : seated ? "הצטרפת לשולחן" : "השולחן מוכן"}
        </h1>
        <p className="text-base" style={{ color: "rgba(251,245,230,.85)" }}>
          {error ? ONLINE_ERRORS[error] ?? ONLINE_ERRORS.server
            : invited ? "שני שחקנים, 30 שניות לכל תור. הראשון ל-52 מנצח."
            : !connected ? "מתחברים..." : seated ? "מחכים שהחבר יחזור למשחק, ואז מתחילים." : "שלחו לחבר את הקישור. המשחק יתחיל כששניכם בשולחן."}
        </p>
        {!error && invited && <button onClick={onJoin} className="w-full py-3.5 text-xl" style={primary}>להצטרף למשחק</button>}
        {!error && !invited && !seated && <>
          <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className="w-full py-3.5 text-xl" style={primary}>לשלוח בוואטסאפ</a>
          {isNative
            ? <button onClick={() => shareInvite("בואו לשחק איתי בסרה!", link)} className="w-full py-3 text-lg font-bold" style={{ borderRadius: 14, border: `1.5px solid ${C.straw}` }}>לשתף בדרך אחרת</button>
            : <button onClick={copy} className="w-full py-3 text-lg font-bold" style={{ borderRadius: 14, border: `1.5px solid ${C.straw}` }}>{copied ? "הקישור הועתק" : "להעתיק קישור"}</button>}
          {short && <div className="w-full pt-1">
            <p className="text-base" style={{ color: "rgba(251,245,230,.85)" }}>או שהחבר ילחץ "יש לי קוד" ויקליד:</p>
            <p dir="ltr" aria-label={short.split("").join(" ")} style={{ fontFamily: NUMBERS, fontWeight: 800, fontSize: 40, lineHeight: 1.2, letterSpacing: ".08em", color: C.straw, userSelect: "text" }}>{short.slice(0, 3)} {short.slice(3)}</p>
          </div>}
        </>}
        <button onClick={onBack} className="py-2 text-base font-bold" style={{ color: "rgba(251,245,230,.85)" }}>{error ? "לדף הבית" : "ביטול"}</button>
      </div>
      <TibebBand height={12} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════════
function Game() {
  const fewerEffects = useCalmChoice();
  const [screen, setScreen] = useState(invitedCode && onlineReady ? "lobby" : "menu"); // "menu" | "lobby" | "game"
  const [mode, setMode] = useState(null);
  const [game, setGame] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [goldFlash, setGoldFlash] = useState(false);
  const [fireActive, setFireActive] = useState(false);
  const [fireKey, setFireKey] = useState(0);
  const [currentStreak, setCurrentStreak] = useState(0);
  const [timeLeft, setTimeLeft] = useState(30);
  // Local MP: whether the current player's cards are revealed
  const [cardsRevealed, setCardsRevealed] = useState(true);
  // New animation states
  const [screenShake, setScreenShake] = useState(false);
  const [basraPopup, setBasraPopup] = useState({ show: false, isPlayer: true, streak: 1 });
  const [play, setPlay] = useState(null);          // capture being shown on the table
  const [hoverCard, setHoverCard] = useState(null); // hand card whose capture is previewed
  const playTimer = useRef(null);
  const fxTimer = useRef(null);
  const [, setMenuKey] = useState(0); // redraws the home screen after a saved game is dropped
  const [dealKey, setDealKey] = useState(0); // bumped on each new deal to retrigger fly-in
  const TURN_SECONDS = 30;
  const [news, setNews] = useState(""); // last move in words, for screen readers
  const [timerOn, setTimerOn] = useState(() => { try { return localStorage.getItem("basra-timer") !== "off"; } catch { return true; } });
  const toggleTimer = () => {
    const on = !timerOn;
    try { on ? localStorage.removeItem("basra-timer") : localStorage.setItem("basra-timer", "off"); } catch { /* private mode */ }
    timeLeftRef.current = TURN_SECONDS; setTimeLeft(TURN_SECONDS); setTimerOn(on);
  };

  // Online game against a friend. The server holds the real game; this is only what it shows us
  const [reactions, setReactions] = useState({ me: null, opponent: null });
  const [reactWait, setReactWait] = useState(false); // short pause between reactions
  const [online, setOnline] = useState({ code: invitedCode, invited: !!invitedCode, connected: false, error: null, opponent: null, awayUntil: null, over: null, again: null });
  const [creating, setCreating] = useState(false);
  const room = useRef(null);

  const cpuTimer = useRef(null);
  const countdownRef = useRef(null);
  const timeLeftRef = useRef(30);
  const audioCtx = useRef(null);
  const [soundOn, setSoundOn] = useState(() => { try { return localStorage.getItem("basra-sound") !== "off"; } catch { return true; } });
  const soundRef = useRef(soundOn); // delayed sounds must see the current choice
  const toggleSound = () => {
    const on = !soundOn;
    try { on ? localStorage.removeItem("basra-sound") : localStorage.setItem("basra-sound", "off"); } catch { /* private mode */ }
    soundRef.current = on; setSoundOn(on);
    if (on) playCardRustle(audio()); // so it is clear that the sound is back
    else audioCtx.current?.suspend().catch(() => {});
  };

  const audio = () => {
    if (!soundRef.current) return null; // muted: every sound checks for this
    if (!audioCtx.current && (audioCtx.current = createAudioCtx())) loadBasraWord(audioCtx.current);
    try { if (audioCtx.current?.state === "suspended") audioCtx.current.resume(); } catch {}
    return audioCtx.current;
  };

  const addToast = useCallback((msg, emoji, big = false) => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t, { id, message: msg, emoji, big }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), big ? 2800 : 2100);
  }, []);

  const triggerBasraFX = useCallback((streak, isPlayer, did7D = false, p2Lbl = "מחשב") => {
    buzz(isPlayer ? "basra" : "theirBasra");
    playBasraFanfare(audio(), streak);
    playBasraWord(audio(), isPlayer);
    setGoldFlash(true); setTimeout(() => setGoldFlash(false), 1050);
    setCurrentStreak(streak);
    setScreenShake(false);
    setTimeout(() => setScreenShake(true), 20);
    setTimeout(() => setScreenShake(false), 600);
    setBasraPopup({ show: true, isPlayer, streak, is7D: did7D, p2Label: p2Lbl });
    setTimeout(() => setBasraPopup(p => ({ ...p, show: false })), 1200);
    if (streak >= 2) {
      setFireKey(k => k + 1); setFireActive(true); setTimeout(() => setFireActive(false), 1500);
    }
  }, [addToast]);


  const playCardMove = useCallback((card, isPlayer) => {
    if (room.current) { if (isPlayer) room.current.play(card.id); return; } // the server decides
    setGame(prev => (prev ? applyMove(prev, card.id, isPlayer) : prev));
  }, []);

  // Opening the menu, the rules or a confirmation dialog pauses the game
  const isOnline = mode === MODE.ONLINE;
  const paused = !isOnline && (showInfo || confirmQuit || confirmRestart || menuOpen); // a friend is waiting: no pausing online

  // Keep an unfinished game against the computer, also if the app is closed in the middle
  useEffect(() => {
    if (game?.mode !== MODE.VS_CPU) return;
    if (game.phase === PHASE.GAME_END) clearSavedGame(); else saveGame(game);
  }, [game]);

  // CPU turn
  useEffect(() => {
    if (!game || isOnline || paused || game.phase !== PHASE.CPU_TURN) return;
    cpuTimer.current = setTimeout(() => {
      playCardMove(cpuMove(game), false);
    }, 1700);
    return () => clearTimeout(cpuTimer.current);
  }, [game?.phase, game?.cpuHand, game?.tableCards, paused, isOnline, playCardMove]);

  // Fire all sound/animation effects based on _pendingFX stored in state
  const lastFXRef = useRef(null);
  useEffect(() => {
    if (!game?._pendingFX) return;
    const fx = game._pendingFX;
    if (lastFXRef.current === fx._id) return;
    lastFXRef.current = fx._id;

    const { didBasra, didCapture, didJack, did7D, isPlayer, streak, dealNew } = fx;

    const who = isPlayer ? (fx.p2Label === "שחקן 2" ? "שחקן 1" : "אתה") : fx.p2Label ?? "המחשב";
    if (fx.card) setNews(`${who === "מחשב" ? "המחשב" : who}: ${cardName(fx.card)}. ${didCapture ? `נלקחו ${fx.captured.map(cardName).join(", ")}.` : "הקלף נשאר על השולחן."}${didBasra ? (did7D ? " קומא!" : " בסרה!") : ""}`);

    if (isPlayer && !didBasra) buzz(didCapture ? "capture" : "play");

    if (didCapture) {
      setPlay({ id: fx._id, card: fx.card, captured: fx.captured, isPlayer,
        label: isPlayer && fx.p2Label !== "שחקן 2" ? "לקחת" : isPlayer ? "שחקן 1 לקח" : fx.p2Label === "מחשב" ? "המחשב לקח" : fx.p2Label === "היריב" ? "היריב לקח" : `${fx.p2Label} לקח` });
      clearTimeout(playTimer.current);
      playTimer.current = setTimeout(() => setPlay(null), didBasra ? 750 : isPlayer ? 900 : 1300);
    }
    if (didBasra) {
      const p2Lbl = fx.p2Label || "מחשב";
      fxTimer.current = setTimeout(() => triggerBasraFX(streak, isPlayer, did7D, p2Lbl), 900);
    } else if (didCapture) {
      if (didJack || did7D) {
        setTimeout(() => playWhoosh(audio()), 30);
      } else {
        setTimeout(() => playWhoosh(audio()), 60);
      }
    } else {
      setTimeout(() => playCardRustle(audio()), 60);
    }

    if (dealNew) {
      setTimeout(() => { playCardRustle(audio()); setDealKey(k => k + 1); }, 300);
      // If no one reached 52, show a toast that a new deck started
      if (fx.newDeck) {
        setTimeout(() => addToast(fx.tieBreak ? "תיקו! חפיסה מכריעה 🃏" : "אף אחד לא הגיע ל-52 — חפיסה חדשה! 🃏", "🔄", true), 500);
      }
    }
  }, [game?._pendingFX, triggerBasraFX, addToast]);

  // Countdown — runs for PLAYER_TURN and P2_TURN in local MP (when cardsRevealed)
  const activePlayerPhase = game?.phase === PHASE.PLAYER_TURN || game?.phase === PHASE.P2_TURN;
  // Full time at the start of every turn (closing a dialog must not refill it)
  useEffect(() => {
    if (isOnline) return; // online, the server's clock is used
    timeLeftRef.current = TURN_SECONDS;
    setTimeLeft(TURN_SECONDS);
  }, [game?.phase, cardsRevealed, isOnline]);

  const gameRef = useRef(null);
  gameRef.current = game;
  useEffect(() => {
    clearInterval(countdownRef.current);
    if (!activePlayerPhase || !cardsRevealed || paused || (!isOnline && !timerOn) || (isOnline && !online.connected)) return;
    countdownRef.current = setInterval(() => {
      timeLeftRef.current = Math.max(0, timeLeftRef.current - 1);
      setTimeLeft(timeLeftRef.current);
      if (timeLeftRef.current <= 10 && timeLeftRef.current > 0) playTick(audio(), timeLeftRef.current <= 5);
      if (timeLeftRef.current <= 0) {
        clearInterval(countdownRef.current);
        if (isOnline) return;
        const g = gameRef.current;
        const isP1 = g?.phase === PHASE.PLAYER_TURN;
        const hand = isP1 ? g.playerHand : g?.cpuHand;
        if (!hand?.length) return;
        playTimeoutBuzz(audio());
        addToast("הזמן נגמר! שוחק קלף אקראי", "⏱️");
        playCardMove(hand[randomInt(hand.length)], isP1);
      }
    }, 1000);
    return () => clearInterval(countdownRef.current);
  }, [game?.phase, cardsRevealed, activePlayerPhase, paused, isOnline, timerOn, online.connected, game?.turnKey, playCardMove, addToast]);

  // When pass screen appears, hide cards
  useEffect(() => {
    if (game?.phase === PHASE.PASS_SCREEN) {
      setCardsRevealed(false);
    }
  }, [game?.phase]);

  const handleReveal = () => {
    setCardsRevealed(true);
    playPassDevice(audio());
    // Transition from pass screen to actual turn
    setGame(g => {
      if (!g || g.phase !== PHASE.PASS_SCREEN) return g;
      return { ...g, phase: g._nextPhaseAfterPass || PHASE.PLAYER_TURN };
    });
  };

  const startGame = (selectedMode, saved = null) => {
    setMode(selectedMode);
    setGame(saved ?? initGame(selectedMode));
    setScreen("game");
    setCardsRevealed(true);
    setToasts([]);
    setGoldFlash(false); setFireActive(false); setCurrentStreak(0); setTimeLeft(30); timeLeftRef.current = 30;
    setScreenShake(false); setBasraPopup({ show: false, isPlayer: true, streak: 1 });
    clearTimeout(playTimer.current); clearTimeout(fxTimer.current); setPlay(null); setHoverCard(null);
    lastFXRef.current = null;
    setTimeout(() => { playCardRustle(audio()); setDealKey(k => k + 1); }, 200);
  };

  const restart = () => {
    clearTimeout(cpuTimer.current); clearInterval(countdownRef.current);
    setGame(initGame(mode));
    setCardsRevealed(true);
    setToasts([]); setGoldFlash(false); setFireActive(false); setCurrentStreak(0); setTimeLeft(30); timeLeftRef.current = 30;
    setScreenShake(false); setBasraPopup({ show: false, isPlayer: true, streak: 1 });
    clearTimeout(playTimer.current); clearTimeout(fxTimer.current); setPlay(null); setHoverCard(null);
    lastFXRef.current = null;
    setTimeout(() => { playCardRustle(audio()); setDealKey(k => k + 1); }, 200);
  };

  // ── Online ──
  const showReaction = (who, i) => {
    if (!(i in REACTIONS)) return;
    const id = Date.now();
    setReactions(r => ({ ...r, [who]: { i, id } }));
    setTimeout(() => setReactions(r => r[who]?.id === id ? { ...r, [who]: null } : r), 2600);
  };
  const react = (i) => {
    if (reactWait || !room.current?.react(i)) return;
    showReaction("me", i); setReactWait(true); setTimeout(() => setReactWait(false), 1200);
  };
  const resetEffects = () => {
    setReactions({ me: null, opponent: null });
    setToasts([]); setGoldFlash(false); setFireActive(false); setCurrentStreak(0);
    setScreenShake(false); setBasraPopup({ show: false, isPlayer: true, streak: 1 });
    clearTimeout(playTimer.current); clearTimeout(fxTimer.current); setPlay(null); setHoverCard(null);
  };
  const enterRoom = (code) => {
    room.current?.stop();
    let fresh = true, shown = null; // fresh: first state after a (re)connection
    setOnline({ code, short: null, seated: false, invited: false, connected: false, error: null, opponent: null, awayUntil: null, over: null, again: null });
    setMode(MODE.ONLINE); setScreen("lobby"); setCardsRevealed(true); resetEffects();
    room.current = connectRoom(code, {
      onLink: (connected) => { if (!connected) fresh = true; setOnline(o => ({ ...o, connected })); },
      onError: (error) => { room.current = null; setGame(null); setMode(null); setScreen("lobby"); setOnline(o => ({ ...o, error, invited: false })); },
      onTimeout: () => { playTimeoutBuzz(audio()); addToast("הזמן נגמר! שוחק קלף אקראי", "⏱️"); },
      onReact: (i) => showReaction("opponent", i),
      onState: (m) => {
        setOnline(o => ({ ...o, connected: true, opponent: m.opponent, over: m.over, again: m.again,
          short: m.short ?? null, seated: m.status === "waiting" && m.seated === 2,
          awayUntil: m.opponent.awayMs === null ? null : Date.now() + m.opponent.awayMs }));
        if (m.status === "waiting" || !m.view) return;
        const v = m.view, started = shown !== "playing" && m.status === "playing";
        if (started) { resetEffects(); setTimeout(() => { playCardRustle(audio()); setDealKey(k => k + 1); }, 200); }
        if (fresh || started) lastFXRef.current = v._pendingFX?._id ?? null; // do not replay old effects
        fresh = false; shown = m.status;
        timeLeftRef.current = Math.ceil((m.turnMs ?? TURN_SECONDS * 1000) / 1000);
        setTimeLeft(timeLeftRef.current);
        setGame({
          ...v, selectedCard: null, turnKey: Date.now(),
          phase: m.status === "over" ? PHASE.GAME_END : v.phase,
          deck: { length: v.deckCount },
          cpuHand: Array.from({ length: v.opponentCount }, (_, i) => ({ id: `hidden${i}` })),
        });
        setScreen("game");
      },
    });
  };
  const playWithFriend = async () => {
    if (creating) return;
    audio(); setCreating(true);
    try { enterRoom(await createRoom()); }
    catch (e) { setOnline(o => ({ ...o, code: null, invited: false, error: e.message === "busy" ? "busy" : "server" })); setScreen("lobby"); }
    setCreating(false);
  };
  const leaveRoom = () => {
    if (room.current) room.current.leave(); else forgetRoom();
    room.current = null; resetEffects();
    setScreen("menu"); setGame(null); setMode(null);
    setOnline(o => ({ ...o, code: null, invited: false, error: null }));
  };
  useEffect(() => {
    if (onlineReady && invitedCode && savedRoom()?.code === invitedCode) enterRoom(invitedCode); // already seated there
    const newInvite = () => { if (/^#[a-z2-9]{12}$/.test(window.location.hash)) window.location.reload(); };
    window.addEventListener("hashchange", newInvite);
    return () => { window.removeEventListener("hashchange", newInvite); room.current?.stop(); };
  }, []);

  const goMenu = () => setConfirmQuit(true);

  const handleConfirmQuit = () => {
    clearTimeout(cpuTimer.current); clearInterval(countdownRef.current);
    setConfirmQuit(false);
    if (isOnline) return leaveRoom();
    setScreen("menu"); setGame(null); setMode(null);
  };

  // From EndScreen — no confirmation needed, game is already over
  const goMenuDirect = () => {
    clearTimeout(cpuTimer.current); clearInterval(countdownRef.current);
    if (isOnline) return leaveRoom();
    setScreen("menu"); setGame(null); setMode(null);
  };

  useBack(screen !== "menu", () => {
    if (screen === "code") setScreen("menu");
    else if (screen === "lobby") leaveRoom();
    else if (game?.phase === PHASE.GAME_END) goMenuDirect();
    else goMenu();
  });
  useBack(menuOpen, () => setMenuOpen(false));

  if (screen === "menu") {
    const saved = onlineReady ? savedRoom() : null, unfinished = loadGame();
    return <ModeSelector onSelect={startGame} saved={unfinished} onContinue={() => startGame(MODE.VS_CPU, unfinished)} onDiscard={() => { clearSavedGame(); setMenuKey(k => k + 1); }} onFriend={playWithFriend} onCode={() => { audio(); setScreen("code"); }} creating={creating} onResume={saved ? () => { audio(); enterRoom(saved.code); } : null} />;
  }
  if (screen === "code") return <CodeEntry onFound={enterRoom} onBack={() => setScreen("menu")} />;
  if (screen === "lobby") {
    return <Lobby code={online.code} short={online.short} seated={online.seated} invited={online.invited} error={online.error} connected={online.connected}
      onJoin={() => { audio(); enterRoom(online.code); }} onBack={leaveRoom} />;
  }
  if (!game) return null;

  const isMP = mode === MODE.LOCAL_MP;
  const isP1Turn = game.phase === PHASE.PLAYER_TURN;
  const isP2Turn = game.phase === PHASE.P2_TURN;
  const isCpuTurn = game.phase === PHASE.CPU_TURN;
  const isPassScreen = game.phase === PHASE.PASS_SCREEN;
  const activeIsPlayer = isP1Turn; // "player" side is always P1
  const showCountdown = (isP1Turn || isP2Turn) && cardsRevealed;

  // Labels
  const p1Label = isMP ? "שחקן 1" : "אתה";
  const p2Label = isMP ? "שחקן 2" : isOnline ? "היריב" : "מחשב";

  // Which hand is "active" (bottom = current player)
  // In VS CPU: P1 always bottom, CPU always top
  // In Local MP: rotate — P1 turn → P1 bottom, P2 turn → P2 bottom
  const bottomHand = isMP
    ? (isP2Turn ? game.cpuHand : game.playerHand)
    : game.playerHand;
  const topHand = isMP
    ? (isP2Turn ? game.playerHand : game.cpuHand)
    : game.cpuHand;
  const bottomLabel = isMP ? (isP2Turn ? p2Label : p1Label) : p1Label;
  const topLabel = isMP ? (isP2Turn ? p1Label : p2Label) : p2Label;
  const bottomIsP1 = !isMP || !isP2Turn; // is the bottom hand P1's hand?

  const result = game.phase !== PHASE.GAME_END ? null
    : isOnline ? (online.over?.won === null ? "none" : online.over?.won ? "player" : "cpu")
    : matchWinner(game.playerScore, game.cpuScore);

  const timeCritical = timeLeft <= 5, timeUrgent = timeLeft <= 10;

  const previewCards = hoverCard && !play ? bestCapture(hoverCard, game.tableCards) : null;
  const preview = previewCards ? new Set(previewCards.map(c => c.id)) : null;
  const p1Panel = { score: game.playerScore + bonusPoints(game.playerCaptured), captured: game.playerCaptured, opponentCards: game.cpuCaptured.length, basras: game.playerBasras, streak: game.playerStreak };
  const p1Marks = { count: game.playerBasras, cards: game.playerBasraCards }, p2Marks = { count: game.cpuBasras, cards: game.cpuBasraCards };
  const p2Panel = { score: game.cpuScore + bonusPoints(game.cpuCaptured), captured: game.cpuCaptured, opponentCards: game.playerCaptured.length, basras: game.cpuBasras, streak: game.cpuStreak };

  return (
    <>
    <div dir="rtl" lang="he"
      className="game-screen relative h-dvh flex flex-col items-stretch select-none"
      style={{ background: SCREEN_BG, fontFamily: BODY, color: C.linen }}
      onClick={() => { audio(); }}>

      <p className="sr-only" role="status">{news}{showCountdown && game.phase !== PHASE.GAME_END ? " תורך." : ""}</p>
      <TibebBand height={8} />
      <div className="game-table relative z-10 flex flex-col flex-1">
      <GoldFlash show={goldFlash} double={currentStreak >= 2} />
      <AnimatePresence>
        {fireActive && <FireOverlay key={fireKey} active streak={currentStreak} />}
      </AnimatePresence>
      <AnimatePresence mode="sync">
        {toasts.map(t => <Toast key={t.id} message={t.message} emoji={t.emoji} big={t.big} />)}
      </AnimatePresence>

      {/* Basra Impact Pop */}
      <BasraPopup show={basraPopup.show} isPlayer={basraPopup.isPlayer} streak={basraPopup.streak} is7D={basraPopup.is7D} p2Label={basraPopup.p2Label} />

      <AnimatePresence>
        {showInfo && <InfoModal onClose={() => setShowInfo(false)} />}
      </AnimatePresence>
      <AnimatePresence>
        {confirmQuit && (
          <ConfirmQuitModal online={isOnline} onConfirm={handleConfirmQuit} onCancel={() => setConfirmQuit(false)} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {confirmRestart && (
          <ConfirmRestartModal
            onConfirm={() => { setConfirmRestart(false); restart(); }}
            onCancel={() => setConfirmRestart(false)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {game.phase === PHASE.GAME_END && (
          <EndScreen result={result} playerScore={game.playerScore} cpuScore={game.cpuScore}
            playerBasras={game.playerBasras} cpuBasras={game.cpuBasras}
            playerTotals={game.playerTotals} cpuTotals={game.cpuTotals}
            mode={mode} online={isOnline ? online : null} onRestart={isOnline ? () => { audio(); room.current?.again(); } : restart} onMenu={goMenuDirect}
            reactions={<ReactionRow onReact={react} disabled={reactWait || !online.connected} className="grid-cols-8 px-3 pb-3 text-2xl" />} />
        )}
      </AnimatePresence>
      {isOnline && <><ReactionBubble reaction={reactions.opponent} /><ReactionBubble reaction={reactions.me} mine /></>}

      {/* Pass-device overlay */}
      <AnimatePresence>
        {isPassScreen && (
          <PassDeviceScreen
            toPlayer={game._nextPhaseAfterPass === PHASE.P2_TURN ? p2Label : p1Label}
            onReveal={handleReveal}
          />
        )}
      </AnimatePresence>

      <ScreenShake shake={screenShake}>
      {/* Menu backdrop */}
      {menuOpen && <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />}

      {/* ── Header ── */}
      <div className="relative flex items-center justify-between px-3 py-1.5 shrink-0">
        {/* Hamburger menu */}
        <div className="relative z-50" onKeyDown={(e) => { if (e.key === "Escape") setMenuOpen(false); }}>
          <button
            onClick={() => setMenuOpen(o => !o)} aria-label={menuOpen ? "לסגור תפריט" : "תפריט"} aria-expanded={menuOpen}
            className="p-1.5 sm:p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/60 hover:text-white transition-all">
            {menuOpen ? <X size={16} /> : <Menu size={16} />}
          </button>

          {/* Dropdown */}
          <AnimatePresence>
            {menuOpen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: -8 }}
                animate={{ opacity: 1, scale: 1, y: 0, transition: { type: "spring", stiffness: 320, damping: 22 } }}
                exit={{ opacity: 0, scale: 0.9, y: -8, transition: { duration: 0.15 } }}
                className="absolute top-full mt-2 right-0 flex flex-col overflow-x-hidden overflow-y-auto whitespace-nowrap rounded-2xl [&_svg]:shrink-0 border border-white/10 shadow-2xl"
                style={{ background: C.panel, minWidth: 160, maxWidth: "86vw", maxHeight: "calc(100dvh - 90px)", zIndex: 9999 }}>
                <button onClick={() => { setMenuOpen(false); goMenu(); }}
                  className="flex items-center gap-3 px-4 py-3 text-sm text-white/70 hover:bg-white/10 hover:text-white transition-all text-right w-full">
                  <ChevronLeft size={15} className="text-white/40" />
                  חזרה לתפריט
                </button>
                <div className="h-px mx-3" style={{ background: "rgba(255,255,255,0.06)" }} />
                {!isOnline && <>
                <button onClick={() => { setMenuOpen(false); setConfirmRestart(true); }}
                  className="flex items-center gap-3 px-4 py-3 text-sm text-white/70 hover:bg-white/10 hover:text-white transition-all text-right w-full">
                  <RefreshCw size={15} className="text-white/40" />
                  משחק חדש
                </button>
                <div className="h-px mx-3" style={{ background: "rgba(255,255,255,0.06)" }} />
                <button onClick={() => { setMenuOpen(false); toggleTimer(); }}
                  className="flex items-center gap-3 px-4 py-3 text-sm text-white/70 hover:bg-white/10 hover:text-white transition-all text-right w-full">
                  <Timer size={15} className="text-white/40" />
                  {timerOn ? "לשחק בלי שעון" : "להחזיר את השעון"}
                </button>
                <div className="h-px mx-3" style={{ background: "rgba(255,255,255,0.06)" }} />
                </>}
                <button onClick={() => { setMenuOpen(false); toggleSound(); }}
                  className="flex items-center gap-3 px-4 py-3 text-sm text-white/70 hover:bg-white/10 hover:text-white transition-all text-right w-full">
                  {soundOn ? <VolumeX size={15} className="text-white/40" /> : <Volume2 size={15} className="text-white/40" />}
                  {soundOn ? "להשתיק צלילים" : "להחזיר צלילים"}
                </button>
                <div className="h-px mx-3" style={{ background: "rgba(255,255,255,0.06)" }} />
                <button onClick={() => { setMenuOpen(false); calmChoice.toggle(); }}
                  className="flex items-center gap-3 px-4 py-3 text-sm text-white/70 hover:bg-white/10 hover:text-white transition-all text-right w-full">
                  <Sparkles size={15} className="text-white/40" />
                  {fewerEffects ? "להחזיר אפקטים" : "פחות אפקטים"}
                </button>
                <div className="h-px mx-3" style={{ background: "rgba(255,255,255,0.06)" }} />
                <button onClick={() => { setMenuOpen(false); setShowInfo(true); }}
                  className="flex items-center gap-3 px-4 py-3 text-sm text-white/70 hover:bg-white/10 hover:text-white transition-all text-right w-full">
                  <Info size={15} className="text-white/40" />
                  חוקי המשחק
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <h1 className="absolute inset-x-0 text-center pointer-events-none" style={{ fontFamily: DISPLAY, fontSize: 22, color: C.straw }}>מלך הבסרה</h1>
        <div role="img" className="flex items-center gap-1.5 text-sm font-bold" style={{ color: C.linen, "--w": "22px" }} aria-label={`${game.deck.length} קלפים בקופה`}>
          <span>{game.deck.length}</span>
          <div style={{ width: 22, height: 31, borderRadius: 3, padding: 2, background: C.linen, boxShadow: `-2px 2px 0 #cdbf9d` }}>
            <div className="w-full h-full" style={{ backgroundImage: TIBEB, backgroundSize: "9px 4.500px" }} />
          </div>
        </div>
      </div>

      {/* ── Opponent ── */}
      <div className="px-3 relative z-10 shrink-0">
        <PlayerPanel label={topLabel} {...(bottomIsP1 ? p2Panel : p1Panel)}
          active={isCpuTurn} status={isCpuTurn ? (isOnline ? "בתור" : "חושב...") : null} />
        <div className="flex justify-center mt-1.5" style={{ minHeight: `calc(${CARD_W.small} * 1.42)` }}>
          <AnimatePresence>
            {topHand.map((c, i) => (
              <motion.div key={`${c.id}-${dealKey}`} style={{ marginInlineStart: i ? -6 : 0 }}
                initial={{ opacity: 0, y: -40 }}
                animate={{ opacity: 1, y: 0, rotate: ((topHand.length - 1) / 2 - i) * -5, transition: { delay: i * 0.07, type: "spring", stiffness: 300, damping: 24 } }}
                exit={{ opacity: 0, y: 60, transition: { duration: 0.2 } }}>
                <CardBack size="small" />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>

      {/* ── Table ── */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center px-3">
        <div className="absolute pointer-events-none" style={{ width: "min(116vw, 66dvh)", height: "min(116vw, 66dvh)", left: "50%", top: "50%", transform: "translate(-50%,-50%)" }}>
          <Mesob style={{ width: "100%", height: "100%" }} />
        </div>
        {/* One cup of buna on each player's side */}
        <BunaCup style={{ top: "clamp(-22px, -2.500dvh, -12px)", left: "calc(50% - min(116vw, 66dvh) * .33)" }} />
        <BunaCup delay={0.6} style={{ bottom: 2, right: "calc(50% - min(116vw, 66dvh) * .33)" }} />
        <BasraMarks key={`top-${bottomIsP1}`} side="top" {...(bottomIsP1 ? p2Marks : p1Marks)} style={{ top: "clamp(-22px, -2.5dvh, -12px)", right: "max(10px, calc(50% - min(116vw, 66dvh) * .42))" }} />
        <BasraMarks key={`bottom-${bottomIsP1}`} side="bottom" {...(bottomIsP1 ? p1Marks : p2Marks)} style={{ bottom: 4, left: `max(${isOnline ? 68 : 10}px, calc(50% - min(116vw, 66dvh) * .42))` }} />
        <motion.div animate={{ opacity: play || basraPopup.show ? 0.12 : 1 }} transition={{ duration: 0.15 }}
          role="group" aria-label="הקלפים על השולחן" className="relative flex flex-wrap gap-1.5 sm:gap-2.5 justify-center items-center" style={{ maxWidth: 560 }}>
          {game.tableCards.length === 0 && !play && <div className="text-sm font-bold" style={{ color: "rgba(251,245,230,.75)" }}>השולחן ריק</div>}
          <AnimatePresence mode="popLayout">
            {game.tableCards.map((card, i) => (
              <motion.div key={card.id} layout
                initial={{ opacity: 0, scale: 0.6, y: 40 }}
                animate={{ opacity: preview && !preview.has(card.id) ? 0.55 : 1, scale: preview?.has(card.id) ? 1.07 : 1, y: 0, rotate: [-3, 2, -1.5, 3.5][i % 4], transition: { type: "spring", stiffness: 260, damping: 22 } }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}>
                <CardFace card={card} size={game.tableCards.length > 8 ? "crowded" : "table"} highlight={preview?.has(card.id)} />
              </motion.div>
            ))}
          </AnimatePresence>
        </motion.div>
        <PlayedOverlay play={play} />
        {isOnline && game.phase !== PHASE.GAME_END && <ReactionPicker onReact={react} disabled={reactWait || !online.connected} />}
        {isOnline && game.phase !== PHASE.GAME_END && <ConnectionNotice connected={online.connected} awayUntil={online.awayUntil} />}
      </div>

      {/* ── You ── */}
      <div className="px-3 pt-1 relative z-10 shrink-0" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
        <PlayerPanel label={bottomLabel} {...(bottomIsP1 ? p1Panel : p2Panel)}
          active={showCountdown} showTime={showCountdown && (isOnline || timerOn)} timeLeft={timeLeft}
          status={!showCountdown ? null : timeCritical ? "שחק עכשיו!" : "תורך!"} />
        <div role="group" aria-label="הקלפים שלך" className="flex justify-center gap-1.5 mt-3" style={{ minHeight: `calc(${CARD_W.hand} * 1.42)` }}>
          {isMP && !cardsRevealed ? bottomHand.map(c => <CardBack key={c.id} />) : (
            <AnimatePresence mode="popLayout">
              {bottomHand.map((card, i) => {
                const isMyTurn = (bottomIsP1 ? isP1Turn : isP2Turn) && (!isOnline || online.connected);
                const mid = (bottomHand.length - 1) / 2;
                return (
                  <motion.div key={`${card.id}-${dealKey}`} layout
                    initial={{ opacity: 0, y: 90 }}
                    animate={{ opacity: 1, filter: isMyTurn ? "brightness(1)" : "brightness(.72)", y: Math.abs(i - mid) * 4, rotate: (i - mid) * -2.5, transition: { delay: i * 0.05, type: "spring", stiffness: 280, damping: 22 } }}
                    exit={{ opacity: 0, y: -110, transition: { duration: 0.18 } }}
                    onHoverStart={() => isMyTurn && setHoverCard(card)} onHoverEnd={() => setHoverCard(null)}
                    whileHover={isMyTurn ? { y: -14, transition: { duration: 0.12 } } : {}}
                    whileTap={isMyTurn ? { y: -18 } : {}}>
                    <CardFace card={card} size="hand"
                      onClick={isMyTurn ? () => {
                        setHoverCard(null);
                        setGame(g => g ? { ...g, selectedCard: card } : g);
                        setTimeout(() => playCardMove(card, bottomIsP1), 110);
                      } : undefined}
                      selected={game.selectedCard?.id === card.id}
                      highlight={isMyTurn && canCapture(card, game.tableCards)} />
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}
        </div>
      </div>
      </ScreenShake>
      <TibebBand height={8} />
      </div>
    </div>
    </>
  );
}

export default function BasraGame() {
  const calm = useCalm();
  return <MotionConfig reducedMotion={calm ? "always" : "user"}><Game /></MotionConfig>;
}
