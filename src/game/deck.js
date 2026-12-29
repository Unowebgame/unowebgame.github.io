// UNO-style deck on compact card codes like "r:7", "g:S", "w:W4".
// A code: colour letter (r/y/g/b/w) + ":" + value (0-9, S=Skip, R=Reverse, D2=Draw Two, W=Wild, W4=Wild Draw Four).

export const COLORS = ['red', 'yellow', 'green', 'blue'];

export const COLOR_INT = {
  red: 0xe23b3b,
  yellow: 0xf2c11b,
  green: 0x35a35a,
  blue: 0x2f6ede
};

const SHORT_COLOR = { r: 'red', y: 'yellow', g: 'green', b: 'blue', w: 'wild' };

export function createDeck() {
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

export function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

export function parseCard(code) {
  const parts = String(code).split(':');
  const color = SHORT_COLOR[parts[0]] || 'wild';
  const s = parts[1];
  const type =
    s === 'S' ? 'skip' :
    s === 'R' ? 'reverse' :
    s === 'D2' ? 'draw2' :
    s === 'W' ? 'wild' :
    s === 'W4' ? 'wild4' :
    'number';
  return { color, type, value: type === 'number' ? Number(s) : undefined };
}

export function cardTextureKey(code) {
  const card = parseCard(code);
  return card.type === 'number'
    ? `card-${card.color}-${card.value}`
    : `card-${card.color}-${card.type}`;
}

export function canPlayCard(code, topCode, activeColor) {
  const card = parseCard(code);
  if (card.color === 'wild') return true;
  if (card.color === activeColor) return true;
  const top = topCode ? parseCard(topCode) : null;
  if (!top || top.color === 'wild') return false;
  if (card.type !== top.type) return false;
  if (card.type === 'number') return card.value === top.value;
  return true;
}

export function describeCard(code) {
  const card = parseCard(code);
  const color = card.color === 'wild'
    ? ''
    : `${card.color[0].toUpperCase()}${card.color.slice(1)} `;
  if (card.type === 'number') return `${color}${card.value}`;
  const names = {
    skip: 'Skip',
    reverse: 'Reverse',
    draw2: 'Draw Two',
    wild: 'Wild',
    wild4: 'Wild Draw Four'
  };
  return `${color}${names[card.type]}`;
}
