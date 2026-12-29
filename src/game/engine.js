// The game rules as a plain data state, so one authoritative copy can be
// rendered locally (solo) or shared over a room (multiplayer).
//
// state = {
//   rev, host, code,
//   seats: [{ id, name, bot? }],
//   hands: [[cardCode, ...], ...],
//   deck: [cardCode, ...],
//   discard: [cardCode, ...],
//   color, turn, dir, drawn: { seat, code } | null,
//   status: 'playing' | 'over', winner, log, updated
// }

import { COLORS, colorsFor, createDeck, shuffle, canPlayCard, parseCard, describeCard } from './deck.js';

// Which face of the cards is showing: UNO classic has only one, UNO Flip has a
// light and a dark side.
export function sideOf(state) {
  return state && state.mode === 'flip' && state.side === 'dark' ? 'dark' : 'light';
}

// A pending draw is either a stack of cards to answer with a matching Draw
// card, or a Wild Draw Color: draw cards until one of the named colour turns up.
export function hasPending(state) {
  return !!(state && state.pending && (state.pending.count > 0 || state.pending.type === 'wildColor'));
}

const ALL_COLORS_ZERO = () => ({ red: 0, yellow: 0, green: 0, blue: 0, teal: 0, orange: 0, pink: 0, purple: 0 });

// The next seat in play order, skipping anyone who has left the room.
function stepTurn(state, from) {
  const n = state.seats.length;
  let idx = from;
  for (let pass = 0; pass < n; pass++) {
    idx = (idx + state.dir + n * 4) % n;
    if (!state.seats[idx].left) return idx;
  }
  return from;
}

function drawFromDeck(state) {
  if (state.deck.length === 0) {
    if (state.discard.length <= 1) return null;
    const top = state.discard.pop();
    const recycle = state.discard;
    state.discard = [top];
    shuffle(recycle);
    state.deck = recycle;
  }
  return state.deck.pop() || null;
}

function drawCards(state, seat, count) {
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    const code = drawFromDeck(state);
    if (!code) break;
    state.hands[seat].push(code);
    drawn += 1;
  }
  return drawn;
}

export function createGame(seats, previous, gameMode) {
  const mode = gameMode === 'flip' || (previous && previous.mode === 'flip') ? 'flip' : 'classic';
  const deck = shuffle(createDeck(mode));
  const hands = seats.map(() => []);
  for (let i = 0; i < 7; i++) {
    for (let s = 0; s < seats.length; s++) {
      if (!seats[s].left) hands[s].push(deck.pop());
    }
  }
  let top = deck.pop();
  while (parseCard(top, 'light').type !== 'number') {
    deck.unshift(top);
    top = deck.pop();
  }
  const sameSeats = !!previous && Array.isArray(previous.scores) && previous.scores.length === seats.length;
  const matchDone = !!previous && previous.matchWinner !== null && previous.matchWinner !== undefined;
  const carry = sameSeats && !matchDone;
  const round = carry ? (previous.round || 1) + 1 : 1;
  const zeroTally = ALL_COLORS_ZERO;
  const carriedTally =
    carry && Array.isArray(previous.colorTally) && previous.colorTally.length === seats.length
      ? previous.colorTally.map((t) => Object.assign(zeroTally(), t))
      : seats.map(zeroTally);
  let firstTurn = seats.findIndex((s) => !s.left);
  if (firstTurn < 0) firstTurn = 0;
  const matchTarget = matchTargetOf(previous);
  return {
    rev: 1,
    host: '',
    code: '',
    mode,
    side: 'light',
    seats: seats.map((s) =>
      s.bot
        ? { id: s.id, name: s.name, bot: true, level: s.level || 'normal', left: !!s.left }
        : { id: s.id, name: s.name, bot: false, left: !!s.left }
    ),
    colorTally: carriedTally,
    hands,
    deck,
    discard: [top],
    color: parseCard(top, 'light').color,
    turn: firstTurn,
    dir: 1,
    drawn: null,
    called: seats.map(() => false),
    pending: null,
    doubt: null,
    doubtSeq: 0,
    rematch: [],
    roundHistory: carry && Array.isArray(previous.roundHistory)
      ? previous.roundHistory.map((row) => (Array.isArray(row) ? row.slice() : []))
      : [],
    scores: seats.map((s, i) => (carry ? previous.scores[i] || 0 : 0)),
    round,
    matchTarget,
    roundPoints: 0,
    matchWinner: null,
    status: 'playing',
    winner: null,
    log: carry
      ? `Round ${round} — first to ${matchTarget} points wins the match.`
      : 'Game started — match the color or the number.',
    updated: Date.now()
  };
}

// A UNO call only counts while the seat really holds exactly one card; any
// other hand size clears it so the next single-card moment needs a new call.
function syncCalled(state) {
  if (!Array.isArray(state.called)) {
    state.called = state.seats.map(() => false);
  }
  for (let i = 0; i < state.seats.length; i++) {
    if (!state.hands[i] || state.hands[i].length !== 1) state.called[i] = false;
  }
}

// Whether a card can be played right now. While a Draw stack is pending, only
// a matching Draw card can answer it; otherwise the usual color/number match.
export function isPlayable(state, code) {
  if (!state || !code) return false;
  const side = sideOf(state);
  const card = parseCard(code, side);
  if (hasPending(state)) {
    if (state.pending.type === 'wildColor') return false;
    return card.type === state.pending.type;
  }
  if (card.type === 'wild2' || card.type === 'wildColor') {
    const hand = (state.hands && state.hands[state.turn]) || [];
    if (hand.some((c) => parseCard(c, side).color === state.color)) return false;
  }
  const top = state.discard.length ? state.discard[state.discard.length - 1] : null;
  return canPlayCard(code, top, state.color, side);
}

export const MATCH_TARGETS = [100, 200, 300, 500];
export const MATCH_TARGET = MATCH_TARGETS[0];

// The points a match plays to: the room host picks one of MATCH_TARGETS.
export function matchTargetOf(state) {
  const value = state && state.matchTarget;
  return MATCH_TARGETS.includes(value) ? value : MATCH_TARGET;
}

export function handPoints(cards, side = 'light', mode = 'classic') {
  let total = 0;
  for (const code of cards || []) {
    const card = parseCard(code, side);
    if (card.type === 'number') total += card.value;
    else if (mode !== 'flip') total += card.type === 'wild' || card.type === 'wild4' ? 50 : 20;
    else if (card.type === 'draw1') total += 10;
    else if (card.type === 'skipall') total += 30;
    else if (card.type === 'wild') total += 40;
    else if (card.type === 'wild2') total += 50;
    else if (card.type === 'wildColor') total += 60;
    else total += 20;
  }
  return total;
}

function scoreRound(state, winner) {
  if (!Array.isArray(state.scores) || state.scores.length !== state.seats.length) {
    state.scores = state.seats.map(() => 0);
  }
  let points = 0;
  for (let i = 0; i < state.seats.length; i++) {
    if (i !== winner && !state.seats[i].left) {
      points += handPoints(state.hands[i], sideOf(state), state.mode || 'classic');
    }
  }
  state.scores[winner] = (state.scores[winner] || 0) + points;
  state.roundPoints = points;
  if (!Array.isArray(state.roundHistory)) state.roundHistory = [];
  const row = state.seats.map(() => 0);
  row[winner] = points;
  state.roundHistory.push(row);
  if (state.scores[winner] >= matchTargetOf(state)) state.matchWinner = winner;
  return points;
}

// Draws cards until a card of the named colour turns up (Wild Draw Color).
function drawUntilColor(state, seat, color) {
  const side = sideOf(state);
  const hand = state.hands[seat];
  let taken = 0;
  for (let i = 0; i < 80; i++) {
    const card = drawFromDeck(state);
    if (!card) break;
    hand.push(card);
    taken += 1;
    if (parseCard(card, side).color === color) break;
  }
  return taken;
}

// Settles a Doubt on a Wild Draw card: a player who still held a card of the
// colour that was in play before was not allowed to play the Wild Draw, so
// they take the penalty themselves; a wrong doubter draws the penalty and two
// more.
function resolveDoubt(state, challenger) {
  const doubt = state.doubt;
  const by = doubt.by;
  const byName = state.seats[by] ? state.seats[by].name : 'Player';
  const chName = state.seats[challenger] ? state.seats[challenger].name : 'Player';
  const side = sideOf(state);
  const guilty = (state.hands[by] || []).some((code) => parseCard(code, side).color === doubt.color);
  const pending = state.pending || { count: 0, type: '' };
  const isColor = pending.type === 'wildColor';
  const amount = isColor ? 0 : pending.count || 0;
  state.doubt = null;
  state.pending = null;
  state.drawn = null;
  if (guilty) {
    const taken = isColor ? drawUntilColor(state, by, state.color) : drawCards(state, by, amount);
    syncCalled(state);
    state.log = `${chName} doubted ${byName} — guilty! ${byName} drew ${taken} instead.`;
  } else {
    let taken;
    if (isColor) {
      taken = drawUntilColor(state, challenger, state.color);
      taken += drawCards(state, challenger, 2);
    } else {
      taken = drawCards(state, challenger, amount + 2);
    }
    state.turn = stepTurn(state, challenger);
    syncCalled(state);
    state.log = `${chName} doubted ${byName} — wrong! ${chName} drew ${taken} cards.`;
  }
  state.updated = Date.now();
  return null;
}

function endRound(state, seat, code) {
  const name = state.seats[seat].name;
  state.status = 'over';
  state.winner = seat;
  const points = scoreRound(state, seat);
  if (state.matchWinner === seat) {
    state.log = `${name} played ${describeCard(code, sideOf(state))} and won the round for ${points} points — reaching ${matchTargetOf(state)}!`;
  } else {
    state.log = `${name} played ${describeCard(code, sideOf(state))} and won the round! +${points} points.`;
  }
  state.updated = Date.now();
  return null;
}

// Applies one action for a seat, mutating the state. Returns null on success
// or a short reason string on failure.
export function applyAction(state, seat, action) {
  if (!state || state.status !== 'playing') return 'The game has ended.';
  const n = state.seats.length;
  if (!action || typeof action.type !== 'string') return 'Unknown action.';
  if (!Array.isArray(state.called)) state.called = state.seats.map(() => false);
  const hand = state.hands[seat];
  if (!hand) return 'Unknown player.';
  const name = state.seats[seat].name;
  const side = sideOf(state);

  if (action.type === 'uno') {
    if (hand.length !== 1) return 'Call UNO only when you hold one card.';
    if (state.called[seat]) return 'You already called UNO.';
    state.called[seat] = true;
    state.log = `${name} called UNO!`;
    state.updated = Date.now();
    return null;
  }

  if (seat !== state.turn) return 'It is not your turn.';

  if (action.type === 'doubt' || action.type === 'doubtPass') {
    if (!state.doubt) return action.type === 'doubt' ? 'There is nothing to doubt.' : null;
    if (action.type === 'doubtPass') {
      state.doubt = null;
      state.updated = Date.now();
      return null;
    }
    if (seat !== state.doubt.target) return 'Only the next player can doubt.';
    return resolveDoubt(state, seat);
  }
  // Any other move by the next player lets the short doubt window go by.
  if (state.doubt) state.doubt = null;

  const top = state.discard[state.discard.length - 1];

  if (action.type === 'play') {
    const index = action.index;
    if (typeof index !== 'number' || index < 0 || index >= hand.length) return 'No such card.';
    const code = hand[index];
    if (hasPending(state)) {
      if (state.pending.type === 'wildColor' || parseCard(code, side).type !== state.pending.type) {
        return 'Answer the Draw stack with a matching Draw card, or draw the pile.';
      }
    } else if (!canPlayCard(code, top, state.color, side)) {
      return 'That card does not match.';
    }
    const card = parseCard(code, side);
    if (card.color === 'wild' && !colorsFor(side).includes(action.color)) return 'Pick a color.';
    if (
      (card.type === 'wild2' || card.type === 'wildColor') &&
      hand.some((c) => parseCard(c, side).color === state.color)
    ) {
      return `${card.type === 'wild2' ? 'Wild Draw Two' : 'Wild Draw Color'} only works with no ${state.color} card in hand.`;
    }

    const colorBefore = state.color;
    const newColor = card.color === 'wild' ? action.color : card.color;
    if (!Array.isArray(state.colorTally) || state.colorTally.length !== state.seats.length) {
      state.colorTally = state.seats.map(ALL_COLORS_ZERO);
    }
    if (card.color !== 'wild' && state.colorTally[seat]) {
      state.colorTally[seat][card.color] = (state.colorTally[seat][card.color] || 0) + 1;
    }
    hand.splice(index, 1);
    state.discard.push(code);
    state.color = newColor;
    state.drawn = null;

    let forgotUno = false;
    if (hand.length === 0) {
      if (state.called[seat]) {
        state.called[seat] = false;
        return endRound(state, seat, code);
      }
      // Forgetting to call UNO is caught by the opponent: two penalty cards,
      // and the round goes on.
      const penalty = drawCards(state, seat, 2);
      if (penalty === 0) {
        return endRound(state, seat, code);
      }
      forgotUno = true;
    }

    let botUno = false;
    if (hand.length === 1 && state.seats[seat].bot && !state.called[seat]) {
      state.called[seat] = true;
      botUno = true;
    }

    let skip = false;
    if (card.type === 'skip') skip = true;
    const activeCount = state.seats.filter((s) => !s.left).length;
    if (card.type === 'reverse') {
      if (activeCount <= 2) skip = true;
      else state.dir *= -1;
    }

    let next = stepTurn(state, state.turn);
    const notes = [`${name} played ${describeCard(code, side)}.`];
    if (forgotUno) notes.push('Caught without calling UNO — draws 2 penalty cards!');
    if (botUno) notes.push(`${name} called UNO!`);
    if (card.type === 'wild' || card.type === 'wild4') {
      notes.push(`Color is now ${newColor}.`);
    }

    // Draw cards put a stack on the next player instead of resolving at once:
    // they answer with a matching Draw card or draw the whole pile.
    const drawAdds = { draw2: 2, draw1: 1, draw5: 5, wild4: 4, wild2: 2 };
    if (drawAdds[card.type]) {
      const owed = state.pending && state.pending.count > 0 ? state.pending.count : 0;
      state.pending = { count: owed + drawAdds[card.type], type: card.type };
      notes.push(`Pending draw is now ${state.pending.count}.`);
    } else if (card.type === 'wildColor') {
      state.pending = { count: 0, type: 'wildColor', color: newColor };
      notes.push(`${newColor[0].toUpperCase()}${newColor.slice(1)} — draw until one turns up!`);
    } else if (card.type === 'flip') {
      state.side = state.side === 'dark' ? 'light' : 'dark';
      state.pending = null;
      const flipped = parseCard(code, state.side);
      state.color = flipped.color === 'wild' ? newColor : flipped.color;
      notes.push(`Everything turns over — ${state.side === 'dark' ? 'Dark' : 'Light'} side in play!`);
    }
    if (card.color === 'wild' && (card.type === 'wild2' || card.type === 'wild4' || card.type === 'wildColor')) {
      state.doubtSeq = (state.doubtSeq || 0) + 1;
      state.doubt = { by: seat, target: next, color: colorBefore, seq: state.doubtSeq };
      notes.push(next === seat ? 'The table may doubt it.' : `${state.seats[next].name} may doubt it.`);
    }

    if (skip) {
      const victim = state.seats[next].name;
      notes.push(victim === 'You' ? 'You are skipped.' : `${victim} is skipped.`);
      next = stepTurn(state, next);
    }
    if (card.type === 'reverse' && activeCount > 2) notes.push('Direction reversed.');
    state.turn = next;
    syncCalled(state);
    state.log = notes.join(' ');
    state.updated = Date.now();
    return null;
  }

  if (action.type === 'draw') {
    if (hasPending(state)) {
      if (state.pending.type === 'wildColor') {
        const want = state.pending.color;
        let taken = 0;
        for (let i = 0; i < 60; i++) {
          const card = drawFromDeck(state);
          if (!card) break;
          hand.push(card);
          taken += 1;
          if (parseCard(card, side).color === want) break;
        }
        state.pending = null;
        state.drawn = null;
        state.turn = stepTurn(state, state.turn);
        syncCalled(state);
        state.log = `${name} drew ${taken} card${taken === 1 ? '' : 's'} — Wild Draw Color.`;
        state.updated = Date.now();
        return null;
      }
      const owed = state.pending.count;
      state.pending = null;
      state.drawn = null;
      const taken = drawCards(state, seat, owed);
      state.turn = stepTurn(state, state.turn);
      syncCalled(state);
      state.log = `${name} ${name === 'You' ? 'draw' : 'draws'} ${taken} cards.`;
      state.updated = Date.now();
      return null;
    }
    if (state.drawn && state.drawn.seat === seat) return 'You already drew — play it or pass.';
    const code = drawFromDeck(state);
    if (!code) {
      state.turn = stepTurn(state, state.turn);
      state.log = 'The deck is empty.';
      state.updated = Date.now();
      return null;
    }
    hand.push(code);
    if (canPlayCard(code, top, state.color, side)) {
      state.drawn = { seat, code };
      state.log = `${name} drew a playable card.`;
    } else {
      state.turn = stepTurn(state, state.turn);
      state.log = `${name} drew a card.`;
    }
    syncCalled(state);
    state.updated = Date.now();
    return null;
  }

  if (action.type === 'pass') {
    if (!state.drawn || state.drawn.seat !== seat) return 'You have not drawn a playable card.';
    state.drawn = null;
    state.turn = stepTurn(state, state.turn);
    state.log = `${name} passed.`;
    state.updated = Date.now();
    return null;
  }

  // The turn clock ran out: draw a card (or take a pending Draw pile) and
  // hand the turn to the next player.
  if (action.type === 'timeout') {
    if (hasPending(state)) {
      if (state.pending.type === 'wildColor') {
        const want = state.pending.color;
        let taken = 0;
        for (let i = 0; i < 60; i++) {
          const card = drawFromDeck(state);
          if (!card) break;
          hand.push(card);
          taken += 1;
          if (parseCard(card, side).color === want) break;
        }
        state.pending = null;
        state.drawn = null;
        state.turn = stepTurn(state, state.turn);
        syncCalled(state);
        state.log = `${name} ran out of time and drew ${taken} cards.`;
        state.updated = Date.now();
        return null;
      }
      const owed = state.pending.count;
      state.pending = null;
      state.drawn = null;
      const taken = drawCards(state, seat, owed);
      state.turn = stepTurn(state, state.turn);
      syncCalled(state);
      state.log = `${name} ran out of time and took ${taken} cards.`;
      state.updated = Date.now();
      return null;
    }
    if (state.drawn && state.drawn.seat === seat) {
      state.drawn = null;
      state.turn = stepTurn(state, state.turn);
      state.log = `${name} ran out of time and passed.`;
      state.updated = Date.now();
      return null;
    }
    const code = drawFromDeck(state);
    if (code) hand.push(code);
    state.drawn = null;
    state.pending = null;
    state.turn = stepTurn(state, state.turn);
    syncCalled(state);
    state.log = code
      ? `${name} ran out of time and drew a card.`
      : `${name} ran out of time — the deck is empty.`;
    state.updated = Date.now();
    return null;
  }

  return 'Unknown action.';
}

// A player left the room. Their hand leaves the table; if that leaves fewer
// than two players the remaining one wins, otherwise play carries on without
// them and their turns are skipped.
export function applyLeave(state, seat) {
  if (!state || !state.seats || !state.seats[seat]) return;
  const leaver = state.seats[seat];
  if (leaver.left) return;
  leaver.left = true;
  if (Array.isArray(state.hands) && state.hands[seat]) state.hands[seat] = [];
  if (state.status === 'lobby') {
    state.updated = Date.now();
    return;
  }
  let activeCount = 0;
  let soleActive = -1;
  for (let i = 0; i < state.seats.length; i++) {
    if (!state.seats[i].left) {
      activeCount += 1;
      soleActive = i;
    }
  }
  if (state.status === 'playing') {
    state.doubt = null;
    if (state.turn === seat || (state.seats[state.turn] && state.seats[state.turn].left)) {
      state.drawn = null;
      state.pending = null;
      state.turn = stepTurn(state, seat);
    }
    if (activeCount <= 1) {
      state.status = 'over';
      state.winner = soleActive >= 0 ? soleActive : null;
      state.matchWinner = soleActive >= 0 ? soleActive : null;
      state.roundPoints = 0;
      state.leftEnd = true;
      state.log =
        soleActive >= 0 ? `${leaver.name} left — ${state.seats[soleActive].name} wins!` : `${leaver.name} left the game.`;
    } else {
      state.log = `${leaver.name} left the game.`;
    }
  } else if (state.status === 'over') {
    state.log = `${leaver.name} left the game.`;
  }
  syncCalled(state);
  state.updated = Date.now();
}

function ownColorCounts(state, seat) {
  const counts = ALL_COLORS_ZERO();
  const side = sideOf(state);
  for (const code of state.hands[seat] || []) {
    const card = parseCard(code, side);
    if (card.color !== 'wild' && counts[card.color] !== undefined) counts[card.color] += 1;
  }
  return counts;
}

// Normal names the colour it holds most, Easy picks at random, and Hard
// watches which colours the opponents keep discarding and names the one they
// are shortest of, breaking ties with its own hand.
function chooseWildColor(state, seat, level) {
  const palette = colorsFor(sideOf(state));
  if (level === 'easy') {
    return palette[Math.floor(Math.random() * palette.length)];
  }
  const own = ownColorCounts(state, seat);
  if (level === 'hard') {
    const tally = Array.isArray(state.colorTally) ? state.colorTally : [];
    let best = palette[0];
    let bestOpp = Infinity;
    let bestOwn = -1;
    for (const color of palette) {
      let opp = 0;
      for (let i = 0; i < state.seats.length; i++) {
        if (i === seat) continue;
        const t = tally[i];
        if (t && t[color]) opp += t[color];
      }
      if (opp < bestOpp || (opp === bestOpp && own[color] > bestOwn)) {
        best = color;
        bestOpp = opp;
        bestOwn = own[color];
      }
    }
    return best;
  }
  let best = palette[0];
  for (const color of palette) {
    if (own[color] > own[best]) best = color;
  }
  return best;
}

function playActionFor(state, seat, index, level) {
  const code = state.hands[seat][index];
  const action = { type: 'play', index };
  if (code && parseCard(code, sideOf(state)).color === 'wild') action.color = chooseWildColor(state, seat, level);
  return action;
}

function pickEasy(cards) {
  return cards[Math.floor(Math.random() * cards.length)];
}

// The opponent's brain, by difficulty:
//   easy   — any legal card, chosen at random
//   normal — prefers action cards and high numbers
//   hard   — like normal, but holds its wild cards back until they hurt most
//            (an opponent about to go out) and reads opponents' discards to
//            pick the weakest colour for them
export function aiAction(state, seat) {
  const hand = state.hands[seat];
  if (!hand || hand.length === 0) return { type: 'draw' };
  const info = state.seats[seat] || {};
  const level = info.level === 'easy' || info.level === 'hard' ? info.level : 'normal';
  if (state.doubt && state.doubt.target === seat) {
    // The bot has to guess without seeing the hand: a small chance by level.
    const chance = level === 'hard' ? 0.55 : level === 'easy' ? 0.15 : 0.35;
    return Math.random() < chance ? { type: 'doubt' } : { type: 'doubtPass' };
  }
  if (hand.length === 1 && !(state.called && state.called[seat])) {
    return { type: 'uno' };
  }
  const side = sideOf(state);
  if (hasPending(state)) {
    if (state.pending.type === 'wildColor') return { type: 'draw' };
    const options = [];
    for (let i = 0; i < hand.length; i++) {
      if (parseCard(hand[i], side).type === state.pending.type) options.push(i);
    }
    if (options.length === 0) return { type: 'draw' };
    const idx = level === 'easy' ? pickEasy(options) : options[0];
    return playActionFor(state, seat, idx, level);
  }
  if (state.drawn && state.drawn.seat === seat) {
    if (level === 'easy') {
      const options = [];
      for (let i = 0; i < hand.length; i++) if (isPlayable(state, hand[i])) options.push(i);
      if (options.length > 0) return playActionFor(state, seat, pickEasy(options), level);
      return { type: 'pass' };
    }
    const idx = hand.lastIndexOf(state.drawn.code);
    if (idx >= 0) return playActionFor(state, seat, idx, level);
    return { type: 'pass' };
  }

  const options = [];
  for (let i = 0; i < hand.length; i++) {
    if (isPlayable(state, hand[i])) options.push(i);
  }
  if (options.length === 0) return { type: 'draw' };
  if (level === 'easy') {
    return playActionFor(state, seat, pickEasy(options), level);
  }

  const parsed = options.map((i) => ({ i, card: parseCard(hand[i], side) }));

  if (level === 'hard') {
    const oppLow = state.seats.some(
      (s, idx) =>
        idx !== seat &&
        Array.isArray(state.hands[idx]) &&
        state.hands[idx].length > 0 &&
        state.hands[idx].length <= 2
    );
    const wild4 = parsed.find((c) => c.card.type === 'wild4' || c.card.type === 'wild2' || c.card.type === 'wildColor');
    if (oppLow && wild4) return playActionFor(state, seat, wild4.i, level);
    const plain = parsed.filter((c) => c.card.color !== 'wild');
    const pool = plain.length > 0 ? plain : parsed;
    let best = pool[0];
    let bestScore = -1;
    for (const c of pool) {
      let score;
      if (c.card.type === 'draw2' || c.card.type === 'draw1' || c.card.type === 'draw5') score = oppLow ? 9 : 5;
      else if (c.card.type === 'skip' || c.card.type === 'reverse' || c.card.type === 'skipall') score = oppLow ? 8 : 4;
      else if (c.card.color === 'wild') score = 2;
      else if (c.card.type === 'flip') score = 3;
      else score = 2 + c.card.value / 10;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return playActionFor(state, seat, best.i, level);
  }

  let best = parsed[0];
  let bestScore = -1;
  for (const c of parsed) {
    let score;
    if (c.card.type === 'draw2' || c.card.type === 'draw1' || c.card.type === 'draw5') score = 5;
    else if (c.card.type === 'skip' || c.card.type === 'reverse' || c.card.type === 'skipall') score = 4;
    else if (c.card.color === 'wild') score = 3;
    else if (c.card.type === 'flip') score = 3;
    else score = 2 + c.card.value / 10;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return playActionFor(state, seat, best.i, level);
}
