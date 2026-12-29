// Card decks on compact card codes.
// Classic: "r:7", "g:S", "w:W4" — colour letter (r/y/g/b/w) + ":" + value.
// UNO Flip: every card is double-sided, written "lightFace|darkFace" e.g.
// "r:5|t:5". Light colours are r/y/g/b; dark colours are t/o/k/p.
// Values: 0-9, S=Skip, R=Reverse, D2=Draw Two, D1=Draw One, D5=Draw Five,
// SE=Skip Everyone, F=Flip, W=Wild, W2=Wild Draw Two, W4=Wild Draw Four,
// WC=Wild Draw Color.

export const COLORS = ['red', 'yellow', 'green', 'blue'];
export const DARK_COLORS = ['teal', 'orange', 'pink', 'purple'];

export const COLOR_INT = {
  red: 0xe23b3b,
  yellow: 0xf2c11b,
  green: 0x35a35a,
  blue: 0x2f6ede,
  teal: 0x17a2a2,
  orange: 0xf28b1b,
  pink: 0xe8528f,
  purple: 0x8a3fd1
};

const SHORT_COLOR = {
  r: 'red',
  y: 'yellow',
  g: 'green',
  b: 'blue',
  t: 'teal',
  o: 'orange',
  k: 'pink',
  p: 'purple',
  w: 'wild'
};

const TYPE_BY_SHORT = {
  S: 'skip',
  R: 'reverse',
  D2: 'draw2',
  D1: 'draw1',
  D5: 'draw5',
  SE: 'skipall',
  F: 'flip',
  W: 'wild',
  W2: 'wild2',
  W4: 'wild4',
  WC: 'wildColor'
};

export function colorsFor(side) {
  return side === 'dark' ? DARK_COLORS : COLORS;
}

export function createDeck(mode) {
  if (mode === 'flip') return createFlipDeck();
  const deck = [];
  for (const c of ['r', 'y', 'g', 'b']) {
    deck.push(`${c}:0`);
    for (let v = 1; v <= 9; v++) {
      deck.push(`${c}:${v}`);
      deck.push(`${c}:${v}`);
    }
    for (const s of ['S', 'R', 'D2']) {
      deck.push(`${c}:${s}`);
      deck.push(`${c}:${s}`);
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push('w:W');
    deck.push('w:W4');
  }
  return deck;
}

// A small deterministic generator: the double-sided deck is always the same
// set of cards (the art for every face is drawn once at boot), while the two
// sides still carry unrelated faces.
function seededShuffle(items, seed) {
  const out = items.slice();
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

// 112 double-sided cards: coloured light faces are paired with a mixed set of
// dark faces so both sides differ (a number never sits opposite the same
// number), Flip cards stay Flip on both sides and Wilds pair with Wilds.
function createFlipDeck() {
  const lightColors = ['r', 'y', 'g', 'b'];
  const darkColors = ['t', 'o', 'k', 'p'];
  const lightColored = [];
  const darkColored = [];
  for (let ci = 0; ci < 4; ci++) {
    const lc = lightColors[ci];
    const dc = darkColors[ci];
    for (let v = 1; v <= 9; v++) {
      lightColored.push(`${lc}:${v}`, `${lc}:${v}`);
      darkColored.push(`${dc}:${v}`, `${dc}:${v}`);
    }
    for (let i = 0; i < 2; i++) {
      lightColored.push(`${lc}:S`, `${lc}:R`, `${lc}:D1`);
      darkColored.push(`${dc}:SE`, `${dc}:R`, `${dc}:D5`);
    }
  }
  const lightFaces = seededShuffle(lightColored, 9713);
  const darkFaces = seededShuffle(darkColored, 4421);
  const numberOn = (face) => {
    const bits = face.split(':');
    return /^[1-9]$/.test(bits[1]) ? bits[1] : '';
  };
  for (let i = 0; i < lightFaces.length; i++) {
    const ln = numberOn(lightFaces[i]);
    if (!ln || ln !== numberOn(darkFaces[i])) continue;
    for (let j = i + 1; j < lightFaces.length; j++) {
      const okJ = numberOn(lightFaces[j]) !== ln;
      const okI = ln !== numberOn(darkFaces[j]);
      if (okJ && okI) {
        const tmp = darkFaces[i];
        darkFaces[i] = darkFaces[j];
        darkFaces[j] = tmp;
        break;
      }
    }
  }
  const cards = [];
  for (let i = 0; i < lightFaces.length; i++) cards.push(`${lightFaces[i]}|${darkFaces[i]}`);
  for (let ci = 0; ci < 4; ci++) {
    const pair = `${lightColors[ci]}:F|${darkColors[ci]}:F`;
    cards.push(pair, pair);
  }
  for (let i = 0; i < 4; i++) {
    cards.push('w:W|w:W');
    cards.push('w:W2|w:WC');
  }
  return cards;
}

export function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

export function isFlipCard(code) {
  return String(code).includes('|');
}

export function parseCard(code, side = 'light') {
  let text = String(code);
  if (text.includes('|')) {
    const parts = text.split('|');
    text = side === 'dark' ? parts[1] : parts[0];
  }
  const bits = text.split(':');
  const color = SHORT_COLOR[bits[0]] || 'wild';
  const s = bits[1];
  const type = TYPE_BY_SHORT[s] || 'number';
  return { color, type, value: type === 'number' ? Number(s) : undefined };
}

export function cardTextureKey(code, side = 'light') {
  const card = parseCard(code, side);
  const suffix = card.type === 'number' ? card.value : card.type;
  const prefix = isFlipCard(code) ? `cardf-${side}` : 'card';
  return `${prefix}-${card.color}-${suffix}`;
}

export function canPlayCard(code, topCode, activeColor, side = 'light') {
  const card = parseCard(code, side);
  if (card.color === 'wild') return true;
  if (card.color === activeColor) return true;
  const top = topCode ? parseCard(topCode, side) : null;
  if (!top || top.color === 'wild') return false;
  if (card.type !== top.type) return false;
  if (card.type === 'number') return card.value === top.value;
  return true;
}

const NAMES = {
  skip: 'Skip',
  reverse: 'Reverse',
  draw2: 'Draw Two',
  draw1: 'Draw One',
  draw5: 'Draw Five',
  skipall: 'Skip Everyone',
  flip: 'Flip',
  wild: 'Wild',
  wild2: 'Wild Draw Two',
  wild4: 'Wild Draw Four',
  wildColor: 'Wild Draw Color'
};

export function describeCard(code, side = 'light') {
  const card = parseCard(code, side);
  const color =
    card.color === 'wild' ? '' : `${card.color[0].toUpperCase()}${card.color.slice(1)} `;
  if (card.type === 'number') return `${color}${card.value}`;
  return `${color}${NAMES[card.type] || 'Card'}`;
}
