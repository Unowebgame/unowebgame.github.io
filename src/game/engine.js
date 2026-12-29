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

import { COLORS, createDeck, shuffle, canPlayCard, parseCard, describeCard } from './deck.js';

function stepTurn(state, from) {
  const n = state.seats.length;
  return (from + state.dir + n * 4) % n;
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

export function createGame(seats, previous) {
  const deck = shuffle(createDeck());
  const hands = seats.map(() => []);
  for (let i = 0; i < 7; i++) {
    for (let s = 0; s < seats.length; s++) hands[s].push(deck.pop());
  }
  let top = deck.pop();
  while (parseCard(top).type !== 'number') {
    deck.unshift(top);
    top = deck.pop();
  }
  const sameSeats = !!previous && Array.isArray(previous.scores) && previous.scores.length === seats.length;
  const matchDone = !!previous && previous.matchWinner !== null && previous.matchWinner !== undefined;
  const carry = sameSeats && !matchDone;
  const round = carry ? (previous.round || 1) + 1 : 1;
  return {
    rev: 1,
    host: '',
    code: '',
    seats: seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot })),
    hands,
    deck,
    discard: [top],
    color: parseCard(top).color,
    turn: 0,
    dir: 1,
    drawn: null,
    called: seats.map(() => false),
    pending: null,
    scores: seats.map((s, i) => (carry ? previous.scores[i] || 0 : 0)),
    round,
    roundPoints: 0,
    matchWinner: null,
    status: 'playing',
    winner: null,
    log: carry
      ? `Round ${round} — first to ${MATCH_TARGET} points wins the match.`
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
  if (state.pending && state.pending.count > 0) {
    return parseCard(code).type === state.pending.type;
  }
  const top = state.discard.length ? state.discard[state.discard.length - 1] : null;
  return canPlayCard(code, top, state.color);
}

export const MATCH_TARGET = 500;

export function handPoints(cards) {
  let total = 0;
  for (const code of cards || []) {
    const card = parseCard(code);
    if (card.type === 'number') total += card.value;
    else if (card.type === 'wild' || card.type === 'wild4') total += 50;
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
    if (i !== winner) points += handPoints(state.hands[i]);
  }
  state.scores[winner] = (state.scores[winner] || 0) + points;
  state.roundPoints = points;
  if (state.scores[winner] >= MATCH_TARGET) state.matchWinner = winner;
  return points;
}

function endRound(state, seat, code) {
  const name = state.seats[seat].name;
  state.status = 'over';
  state.winner = seat;
  const points = scoreRound(state, seat);
  if (state.matchWinner === seat) {
    state.log = `${name} played ${describeCard(code)} and won the round for ${points} points — reaching ${MATCH_TARGET}!`;
  } else {
    state.log = `${name} played ${describeCard(code)} and won the round! +${points} points.`;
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

  if (action.type === 'uno') {
    if (hand.length !== 1) return 'Call UNO only when you hold one card.';
    if (state.called[seat]) return 'You already called UNO.';
    state.called[seat] = true;
    state.log = `${name} called UNO!`;
    state.updated = Date.now();
    return null;
  }

  if (seat !== state.turn) return 'It is not your turn.';
  const top = state.discard[state.discard.length - 1];

  if (action.type === 'play') {
    const index = action.index;
    if (typeof index !== 'number' || index < 0 || index >= hand.length) return 'No such card.';
    const code = hand[index];
    if (state.pending && state.pending.count > 0) {
      if (parseCard(code).type !== state.pending.type) {
        return 'Answer the Draw stack with a matching Draw card, or draw the pile.';
      }
    } else if (!canPlayCard(code, top, state.color)) {
      return 'That card does not match.';
    }
    const card = parseCard(code);
    if (card.color === 'wild' && !COLORS.includes(action.color)) return 'Pick a color.';

    const newColor = card.color === 'wild' ? action.color : card.color;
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
    if (card.type === 'reverse') {
      if (n === 2) skip = true;
      else state.dir *= -1;
    }

    let next = stepTurn(state, state.turn);
    const notes = [`${name} played ${describeCard(code)}.`];
    if (forgotUno) notes.push('Caught without calling UNO — draws 2 penalty cards!');
    if (botUno) notes.push(`${name} called UNO!`);
    if (card.type === 'wild' || card.type === 'wild4') {
      notes.push(`Color is now ${newColor}.`);
    }

    // Draw cards put a stack on the next player instead of resolving at once:
    // they answer with a matching Draw card or draw the whole pile.
    if (card.type === 'draw2' || card.type === 'wild4') {
      const add = card.type === 'draw2' ? 2 : 4;
      const owed = state.pending && state.pending.count > 0 ? state.pending.count : 0;
      state.pending = { count: owed + add, type: card.type };
      notes.push(`Pending draw is now ${state.pending.count}.`);
    }

    if (skip) {
      notes.push(`${state.seats[next].name} is skipped.`);
      next = stepTurn(state, next);
    }
    if (card.type === 'reverse' && n > 2) notes.push('Direction reversed.');
    state.turn = next;
    syncCalled(state);
    state.log = notes.join(' ');
    state.updated = Date.now();
    return null;
  }

  if (action.type === 'draw') {
    if (state.pending && state.pending.count > 0) {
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
    if (canPlayCard(code, top, state.color)) {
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

  return 'Unknown action.';
}

function bestColor(state, seat) {
  const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const code of state.hands[seat]) {
    const card = parseCard(code);
    if (card.color !== 'wild') counts[card.color] += 1;
  }
  let best = COLORS[0];
  for (const color of COLORS) {
    if (counts[color] > counts[best]) best = color;
  }
  return best;
}

function playActionFor(state, seat, index) {
  const code = state.hands[seat][index];
  const action = { type: 'play', index };
  if (code && code.startsWith('w:')) action.color = bestColor(state, seat);
  return action;
}

// A simple heuristic opponent: play a drawn card if it can, otherwise draw,
// and prefer action cards and high numbers over low ones.
export function aiAction(state, seat) {
  const hand = state.hands[seat];
  if (!hand || hand.length === 0) return { type: 'draw' };
  if (hand.length === 1 && !(state.called && state.called[seat])) {
    return { type: 'uno' };
  }
  if (state.pending && state.pending.count > 0) {
    for (let i = 0; i < hand.length; i++) {
      if (parseCard(hand[i]).type === state.pending.type) return playActionFor(state, seat, i);
    }
    return { type: 'draw' };
  }
  if (state.drawn && state.drawn.seat === seat) {
    const idx = hand.lastIndexOf(state.drawn.code);
    if (idx >= 0) return playActionFor(state, seat, idx);
    return { type: 'pass' };
  }
  const top = state.discard[state.discard.length - 1];
  let best = -1;
  let bestScore = -1;
  for (let i = 0; i < hand.length; i++) {
    if (!canPlayCard(hand[i], top, state.color)) continue;
    const card = parseCard(hand[i]);
    let score;
    if (card.type === 'draw2') score = 5;
    else if (card.type === 'skip' || card.type === 'reverse') score = 4;
    else if (card.color === 'wild') score = 3;
    else score = 2 + card.value / 10;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (best < 0) return { type: 'draw' };
  return playActionFor(state, seat, best);
}
