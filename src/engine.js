// Rules of Basra. Shared by the browser game and the online server, so both play by the same code.

const SUITS = ["♠", "♥", "♦", "♣"];
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const RANK_VALUES = { A: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 11, Q: 12, K: 13 };

export const cardValue = (c) => RANK_VALUES[c.rank];
export const isJack = (c) => c.rank === "J";
export const is7Diamonds = (c) => c.rank === "7" && c.suit === "♦";
export const is2Spades = (c) => c.rank === "2" && c.suit === "♠";
export const is10Diamonds = (c) => c.rank === "10" && c.suit === "♦";
export const isAce = (c) => c.rank === "A";
const isSpecialClear = (c) => isJack(c) || is7Diamonds(c);

export function buildDeck() {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ rank, suit, id: `${rank}${suit}` });
  return deck;
}
// Unpredictable, unbiased integer in [0, n): seen cards must not reveal the next ones
export function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n, buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ═══════════════════════════════════════════════════════════════════════════════
// GAME LOGIC
// ═══════════════════════════════════════════════════════════════════════════════
// ─── Capture Logic ─────────────────────────────────────────────────────────────
// Returns the best set of table cards to capture with `card`.
// Rules: capture ALL cards matching by rank + ALL non-overlapping subsets summing to val.
// Example: table=[5,5,10], play 10 → captures [10] by rank + [5,5] by sum = all 3.

function getAllCaptureCombinations(card, tableCards) {
  if (isSpecialClear(card)) return tableCards.length > 0 ? [tableCards] : [];
  const val = cardValue(card);
  const isFaceCard = ["Q", "K"].includes(card.rank);

  // Step 1: byRank — all table cards matching value exactly
  const byRank = tableCards.filter(c => cardValue(c) === val);

  // Face cards (Q, K) can ONLY capture by rank — never by sum
  if (isFaceCard) {
    return byRank.length > 0 ? [byRank] : [];
  }

  const nonRank = tableCards.filter(c => cardValue(c) !== val);

  // Step 2: find all subsets of nonRank that sum to val
  const sumSubsets = [];
  const n = nonRank.length;
  for (let mask = 1; mask < (1 << n); mask++) {
    let sum = 0; const subset = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) { sum += cardValue(nonRank[i]); subset.push(nonRank[i]); }
    }
    if (sum === val) sumSubsets.push(subset);
  }

  // Step 3: find the maximum set of NON-OVERLAPPING sum subsets
  function maxNonOverlapping(subsets) {
    let best = [];
    function recurse(idx, usedIds, current) {
      if (idx === subsets.length) {
        if (current.length > best.length) best = [...current];
        return;
      }
      const sub = subsets[idx];
      const overlap = sub.some(c => usedIds.has(c.id));
      recurse(idx + 1, usedIds, current);
      if (!overlap) {
        sub.forEach(c => usedIds.add(c.id));
        recurse(idx + 1, usedIds, [...current, ...sub]);
        sub.forEach(c => usedIds.delete(c.id));
      }
    }
    recurse(0, new Set(), []);
    return best;
  }

  const bestSumCapture = maxNonOverlapping(sumSubsets);

  // Step 4: build result options
  const results = [];
  if (byRank.length > 0) results.push(byRank);
  if (bestSumCapture.length > 0) results.push(bestSumCapture);
  if (byRank.length > 0 && bestSumCapture.length > 0) {
    results.push([...byRank, ...bestSumCapture]);
  }

  return results;
}

export function canCapture(card, table) { return getAllCaptureCombinations(card, table).length > 0; }

export function bestCapture(card, table) {
  const sets = getAllCaptureCombinations(card, table);
  if (!sets.length) return null;
  // Prefer full table clear (basra), then largest capture
  const fullClear = sets.find(s => {
    const capturedIds = new Set(s.map(c => c.id));
    return table.every(c => capturedIds.has(c.id));
  });
  if (fullClear) return fullClear;
  return sets.reduce((a, b) => b.length > a.length ? b : a, sets[0]);
}

// ─── The computer player ───────────────────────────────────────────────────────
// It knows only what a person in its seat would know: its own hand, the table, the cards already
// captured and how many cards the opponent holds. It never looks at the opponent's hand.
export const LEVELS = ["easy", "normal", "hard"];

const isFace = (c) => ["J", "Q", "K"].includes(c.rank);
// Would playing this card on this table be a basra or a koma? (same conditions as applyMove)
export function isBasraMove(card, table) {
  if (!table.length || isJack(card)) return false;
  if (is7Diamonds(card)) {
    return (table.length === 1 && isFace(table[0])) ||
      (table.every(c => !isFace(c) && !is7Diamonds(c)) && table.reduce((n, c) => n + cardValue(c), 0) <= 10);
  }
  const cap = bestCapture(card, table);
  return !!cap && cap.length === table.length && !table.every(isSpecialClear);
}

// Points a captured card is worth, plus its share of the 6 points for having most cards
const worth = (c) => (isAce(c) || isJack(c) ? 1 : is2Spades(c) ? 2 : is10Diamonds(c) ? 3 : 0) + 0.25;
const sumWorth = (cards) => cards.reduce((n, c) => n + worth(c), 0);

// Chance that at least one of `threats` cards is among `held` cards drawn from `unseen`
function chanceHeld(threats, unseen, held) {
  let none = 1;
  for (let i = 0; i < held; i++) none *= Math.max(0, unseen - threats - i) / Math.max(1, unseen - i);
  return 1 - none;
}

export function cpuMove(g, level = "normal", random = Math.random) {
  const hand = g.cpuHand, table = g.tableCards, held = g.playerHand.length;
  if (level === "easy" && random() < 0.4) return hand[Math.floor(random() * hand.length)];

  const known = new Set([...hand, ...table, ...g.playerCaptured, ...g.cpuCaptured].map(c => c.id));
  const unseen = level === "hard" ? buildDeck().filter(c => !known.has(c.id)) : [];

  let best = null, bestValue = -Infinity;
  for (const card of hand) {
    const cap = bestCapture(card, table);
    let value = 0, after;
    if (cap) {
      const taken = new Set(cap.map(c => c.id));
      after = table.filter(c => !taken.has(c.id));
      value = sumWorth(cap) + worth(card) + (isBasraMove(card, table) ? 10 : 0);
      if (isSpecialClear(card) && table.length < 3 && value < 10) value -= is7Diamonds(card) ? 4 : 2; // worth keeping for later
    } else {
      after = [...table, card];
      value = -worth(card) - cardValue(card) / 100; // gives the card away; otherwise the lowest first
      if (isSpecialClear(card)) value -= is7Diamonds(card) ? 6 : 3;
    }
    if (level === "hard" && held > 0 && after.length) {
      const threats = unseen.filter(c => isBasraMove(c, after)).length;
      value -= 10 * chanceHeld(threats, unseen.length, held);
      const takers = unseen.filter(c => bestCapture(c, after)).length;
      value -= 0.5 * sumWorth(after) * chanceHeld(takers, unseen.length, held);
    }
    if (value > bestValue) { bestValue = value; best = card; }
  }
  return best;
}

// ─── Scoring ───────────────────────────────────────────────────────────────────
export const WIN_SCORE = 52;
const EMPTY_TOTALS = { aces: 0, jacks: 0, twoSpades: 0, tenDiamonds: 0, mostCards: 0, cards: 0 };

// Adds one finished deck to a player's running totals (used by the end-screen breakdown)
function addRoundTotals(totals, captured, opponentCaptured) {
  return {
    aces: totals.aces + captured.filter(isAce).length,
    jacks: totals.jacks + captured.filter(isJack).length,
    twoSpades: totals.twoSpades + (captured.some(is2Spades) ? 1 : 0),
    tenDiamonds: totals.tenDiamonds + (captured.some(is10Diamonds) ? 1 : 0),
    mostCards: totals.mostCards + (captured.length > opponentCaptured.length ? 1 : 0),
    cards: totals.cards + captured.length,
  };
}

// Points for the bonus cards captured so far in the current deck
export function bonusPoints(captured) {
  return (captured.some(is2Spades) ? 2 : 0) + (captured.some(is10Diamonds) ? 3 : 0)
    + captured.filter(isAce).length + captured.filter(isJack).length;
}

// Winner once a deck is finished. null = play another deck (nobody at 52, or a tie)
export function matchWinner(playerScore, cpuScore) {
  if (Math.max(playerScore, cpuScore) < WIN_SCORE || playerScore === cpuScore) return null;
  return playerScore > cpuScore ? "player" : "cpu";
}

// ═══════════════════════════════════════════════════════════════════════════════
// GAME PHASES
// ═══════════════════════════════════════════════════════════════════════════════
// Reactions in online games. Only the position in this list travels, never free text.
export const REACTIONS = ["😂", "👏", "🔥", "😮", "😢", "😡", "☕", "👋"];

export const PHASE = {
  PLAYER_TURN: "player_turn",
  CPU_TURN: "cpu_turn",
  P2_TURN: "p2_turn",
  PASS_SCREEN: "pass_screen", // show "pass device" overlay in local MP
  GAME_END: "game_end",
};
export const MODE = { VS_CPU: "vs_cpu", LOCAL_MP: "local_mp", ONLINE: "online" };

export function initGame(mode) {
  let deck = shuffle(buildDeck());
  let tableCards = [];
  let attempts = 0;
  while (tableCards.length < 4 && attempts < 100) {
    attempts++;
    const card = deck.shift();
    if (isSpecialClear(card)) { deck.push(card); deck = shuffle(deck); }
    else tableCards.push(card);
  }
  return {
    mode,
    deck, tableCards,
    playerHand: deck.splice(0, 4),   // P1 always
    cpuHand: deck.splice(0, 4),       // P2 or CPU
    playerCaptured: [], cpuCaptured: [],
    playerScore: 0, cpuScore: 0,
    playerBasras: 0, cpuBasras: 0,
    playerTotals: EMPTY_TOTALS, cpuTotals: EMPTY_TOTALS,
    playerStreak: 0, cpuStreak: 0,
    lastCaptor: null,
    phase: PHASE.PLAYER_TURN,
    selectedCard: null,
  };
}

function computeFinalScore(g) {
  let ps = g.playerScore, cs = g.cpuScore;
  if (g.playerCaptured.some(is2Spades)) ps += 2;
  if (g.cpuCaptured.some(is2Spades)) cs += 2;
  if (g.playerCaptured.some(is10Diamonds)) ps += 3;
  if (g.cpuCaptured.some(is10Diamonds)) cs += 3;
  ps += g.playerCaptured.filter(isAce).length;
  cs += g.cpuCaptured.filter(isAce).length;
  ps += g.playerCaptured.filter(isJack).length;
  cs += g.cpuCaptured.filter(isJack).length;
  if (g.playerCaptured.length > g.cpuCaptured.length) ps += 6;
  else if (g.cpuCaptured.length > g.playerCaptured.length) cs += 6;
  return { playerScore: ps, cpuScore: cs };
}

// Plays one card. Returns a new state, or the same object when the move is not allowed.
// The card is looked up in the hand by id; nothing else about it is trusted.
export function applyMove(prev, cardId, isPlayer) {
  if (!prev) return prev;
  const expectedPhase = isPlayer ? PHASE.PLAYER_TURN : (prev.mode === MODE.LOCAL_MP ? PHASE.P2_TURN : PHASE.CPU_TURN);
  if (prev.phase !== expectedPhase) return prev;

  const g = { ...prev, deck: [...prev.deck] }; // copy the deck: splice below must not touch prev
  const hand = isPlayer ? [...g.playerHand] : [...g.cpuHand];
  const idx = hand.findIndex(c => c.id === cardId);
  if (idx === -1) return prev;
  const [card] = hand.splice(idx, 1);

  const capture = bestCapture(card, g.tableCards);
  let newTable = [...g.tableCards];
  let captured = [];
  // Compute all flags right here, synchronously, in the updater
  const didCapture = !!capture;
  const didJack = isJack(card);
  const did7D = is7Diamonds(card);
  let didBasra = false;

  if (capture) {
    captured = [...capture, card];
    const ids = new Set(capture.map(c => c.id));
    newTable = newTable.filter(c => !ids.has(c.id));
    // Basra: cleared whole table, not with Jack/7D (a queen or king taking its match counts), AND the table didn't consist only of Jacks/7D
    const tableWasOnlySpecial = prev.tableCards.length > 0 &&
      prev.tableCards.every(c => isSpecialClear(c));
    if (!didJack && !did7D && newTable.length === 0 && !tableWasOnlySpecial) didBasra = true;
    // Koma (7♦): valid only if table has cards AND:
    //   - exactly one face card (J/Q/K) alone, OR
    //   - all cards are number cards (A-10, not 7♦) with total sum ≤ 10
    if (did7D && capture.length > 0) {
      const tableBefore = prev.tableCards;
      const isFaceCard = (c) => ["J", "Q", "K"].includes(c.rank);
      const tableHas7D = tableBefore.some(is7Diamonds);
      const faceCount = tableBefore.filter(isFaceCard).length;
      const allNumbers = tableBefore.every(c => !isFaceCard(c)) && !tableHas7D;
      const tableSum = tableBefore.reduce((s, c) => s + cardValue(c), 0);
      const validKoma =
        (faceCount === 1 && tableBefore.length === 1) || // single face card alone
        (allNumbers && tableSum <= 10);                   // all numbers (no 7♦) summing ≤10
      if (validKoma) didBasra = true;
    }
  } else {
    newTable = [...newTable, card];
  }

  if (isPlayer) {
    g.playerHand = hand;
    if (!didBasra) g.playerStreak = 0;
    if (capture) {
      g.playerCaptured = [...g.playerCaptured, ...captured];
      g.lastCaptor = "player";
      if (didBasra) {
        g.playerScore += 10; g.playerBasras++;
        g.playerStreak = prev.playerStreak + 1; g.cpuStreak = 0;
      }
    }
  } else {
    g.cpuHand = hand;
    if (!didBasra) g.cpuStreak = 0;
    if (capture) {
      g.cpuCaptured = [...g.cpuCaptured, ...captured];
      g.lastCaptor = "cpu";
      if (didBasra) {
        g.cpuScore += 10; g.cpuBasras++;
        g.cpuStreak = prev.cpuStreak + 1; g.playerStreak = 0;
      }
    }
  }

  g.tableCards = newTable;
  g.selectedCard = null;

  // Next phase / dealing
  const p1Empty = g.playerHand.length === 0, p2Empty = g.cpuHand.length === 0;
  const dealNew = !!(p1Empty && p2Empty && g.deck.length > 0);

  // Attach FX metadata to state — useEffect will read it and fire effects
  const streak = isPlayer ? g.playerStreak : g.cpuStreak;
  g._pendingFX = { didBasra, didCapture, didJack, did7D, isPlayer, streak, dealNew,
    p2Label: prev.mode === MODE.LOCAL_MP ? "שחקן 2" : prev.mode === MODE.ONLINE ? "היריב" : "מחשב",
    card, captured: capture ?? [],
    _id: (prev._pendingFX?._id ?? 0) + 1 };

  if (p1Empty && p2Empty) {
    if (g.deck.length >= 8) {
      g.playerHand = g.deck.splice(0, 4);
      g.cpuHand = g.deck.splice(0, 4);
      if (g.mode === MODE.LOCAL_MP) {
        g._nextPhaseAfterPass = PHASE.PLAYER_TURN;
        g.phase = PHASE.PASS_SCREEN;
      } else {
        g.phase = PHASE.PLAYER_TURN;
      }
    } else if (g.deck.length > 0 && g.deck.length < 8) {
      // Deal remaining cards evenly (up to 4 each)
      g.playerHand = g.deck.splice(0, Math.min(4, g.deck.length));
      if (g.deck.length > 0) g.cpuHand = g.deck.splice(0, Math.min(4, g.deck.length));
      if (g.mode === MODE.LOCAL_MP) {
        g._nextPhaseAfterPass = PHASE.PLAYER_TURN;
        g.phase = PHASE.PASS_SCREEN;
      } else {
        g.phase = PHASE.PLAYER_TURN;
      }
    } else {
      // No cards left — give remaining table cards to last captor
      if (g.lastCaptor === "player") g.playerCaptured = [...g.playerCaptured, ...g.tableCards];
      else if (g.lastCaptor === "cpu") g.cpuCaptured = [...g.cpuCaptured, ...g.tableCards];
      g.tableCards = [];
      const final = computeFinalScore(g);
      g.playerScore = final.playerScore; g.cpuScore = final.cpuScore;

      g.playerTotals = addRoundTotals(g.playerTotals, g.playerCaptured, g.cpuCaptured);
      g.cpuTotals = addRoundTotals(g.cpuTotals, g.cpuCaptured, g.playerCaptured);
      // This deck is now part of the score, so clear it — otherwise it would be counted twice
      g.playerCaptured = []; g.cpuCaptured = [];

      if (matchWinner(g.playerScore, g.cpuScore)) {
        g.phase = PHASE.GAME_END;
      } else {
        // Nobody reached 52, or both did with the same score — shuffle new deck, keep scores, continue
        let newDeck = shuffle(buildDeck());
        let newTable = [];
        let attempts = 0;
        while (newTable.length < 4 && attempts < 100) {
          attempts++;
          const card = newDeck.shift();
          if (isSpecialClear(card)) { newDeck.push(card); newDeck = shuffle(newDeck); }
          else newTable.push(card);
        }
        g.deck = newDeck;
        g.tableCards = newTable;
        g.playerHand = newDeck.splice(0, 4);
        g.cpuHand = newDeck.splice(0, 4);
        g.lastCaptor = null;
        g.playerStreak = 0; g.cpuStreak = 0;
        g._pendingFX = { ...(g._pendingFX ?? {}), dealNew: true, newDeck: true, tieBreak: g.playerScore >= WIN_SCORE, _id: (g._pendingFX?._id ?? 0) + 1 };
        if (g.mode === MODE.LOCAL_MP) {
          g._nextPhaseAfterPass = PHASE.PLAYER_TURN;
          g.phase = PHASE.PASS_SCREEN;
        } else {
          g.phase = PHASE.PLAYER_TURN;
        }
      }
    }
  } else {
    if (g.mode === MODE.LOCAL_MP) {
      g._nextPhaseAfterPass = isPlayer ? PHASE.P2_TURN : PHASE.PLAYER_TURN;
      g.phase = PHASE.PASS_SCREEN;
    } else {
      g.phase = isPlayer ? PHASE.CPU_TURN : PHASE.PLAYER_TURN;
    }
  }

  return g;
}

// What one side of an online game may see. The viewer is always "player".
// Hidden cards (the deck and the opponent's hand) leave the server only as counts.
export function viewFor(g, side) {
  const me = side, op = side === "player" ? "cpu" : "player";
  const mine = { player_turn: "player", cpu_turn: "cpu" }[g.phase];
  const fx = g._pendingFX;
  return {
    mode: MODE.ONLINE,
    deckCount: g.deck.length, tableCards: g.tableCards,
    playerHand: g[`${me}Hand`], opponentCount: g[`${op}Hand`].length,
    playerCaptured: g[`${me}Captured`], cpuCaptured: g[`${op}Captured`],
    playerScore: g[`${me}Score`], cpuScore: g[`${op}Score`],
    playerBasras: g[`${me}Basras`], cpuBasras: g[`${op}Basras`],
    playerTotals: g[`${me}Totals`], cpuTotals: g[`${op}Totals`],
    playerStreak: g[`${me}Streak`], cpuStreak: g[`${op}Streak`],
    phase: !mine ? PHASE.GAME_END : mine === me ? PHASE.PLAYER_TURN : PHASE.CPU_TURN,
    _pendingFX: fx ? { ...fx, isPlayer: fx.isPlayer === (me === "player") } : null,
  };
}
