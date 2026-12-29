// Realistic card faces and the card back, drawn in code onto high-resolution
// canvas textures at boot: card stock with a soft bevel, gradient faces, a
// gloss sweep, paper grain, an embossed oval ring and shaded symbols.

import { createDeck, cardTextureKey, parseCard } from '../game/deck.js';

export const CARD_TEXTURE_W = 256;
export const CARD_TEXTURE_H = 384;

const S = CARD_TEXTURE_W / 160;

const FACE = {
  red: { light: '#ff6a5c', main: '#e0352f', dark: '#a81e1c' },
  yellow: { light: '#ffe07a', main: '#f3bf1f', dark: '#c48a09' },
  green: { light: '#66da8c', main: '#2fa257', dark: '#1a6b39' },
  blue: { light: '#6ea3ff', main: '#2a66d9', dark: '#173f96' },
  teal: { light: '#63dcd8', main: '#129a9a', dark: '#0a5656' },
  orange: { light: '#ffb566', main: '#ef8517', dark: '#a3540a' },
  pink: { light: '#ff87b6', main: '#e04b88', dark: '#992a58' },
  purple: { light: '#b98af0', main: '#7b3cc7', dark: '#4a1f80' }
};

const WILD = { light: '#3a4070', main: '#1c2038', dark: '#0c0e1c' };

const GLYPH_FONT = '"Arial Rounded MT Bold", "Arial Black", "Helvetica Neue", Arial, sans-serif';

let noiseCanvas = null;

function noisePattern(ctx) {
  if (!noiseCanvas) {
    noiseCanvas = document.createElement('canvas');
    noiseCanvas.width = 96;
    noiseCanvas.height = 96;
    const nctx = noiseCanvas.getContext('2d');
    const img = nctx.createImageData(96, 96);
    for (let i = 0; i < img.data.length; i += 4) {
      const bright = Math.random() > 0.5;
      const v = bright ? 255 : 0;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = Math.floor(Math.random() * 44);
    }
    nctx.putImageData(img, 0, 0);
  }
  return ctx.createPattern(noiseCanvas, 'repeat');
}

function roundedPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

// Grain, a gloss sweep across the top-left corner and a soft vignette at the
// bottom, drawn inside whatever clip is active.
function glossAndGrain(ctx, x, y, w, h) {
  const pat = noisePattern(ctx);
  if (pat) {
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = pat;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }
  ctx.save();
  const gloss = ctx.createRadialGradient(x + w * 0.3, y + h * 0.16, 2, x + w * 0.34, y + h * 0.24, w * 1.05);
  gloss.addColorStop(0, 'rgba(255,255,255,0.30)');
  gloss.addColorStop(0.45, 'rgba(255,255,255,0.05)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(x, y, w, h);

  const vig = ctx.createLinearGradient(0, y + h * 0.55, 0, y + h);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.24)');
  ctx.fillStyle = vig;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function whiteFill(ctx, y0, y1) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.55, '#f8f6f0');
  g.addColorStop(1, '#d9d4c8');
  return g;
}

function colorWheel(ctx, radius) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.clip();
  const quads = [
    ['#ff6a5c', '#c0201c', -radius, -radius],
    ['#ffe07a', '#d19a0c', 0, -radius],
    ['#66da8c', '#1d7a41', -radius, 0],
    ['#6ea3ff', '#1a4bb5', 0, 0]
  ];
  for (const [light, dark, qx, qy] of quads) {
    const g = ctx.createLinearGradient(qx, qy, qx + radius, qy + radius);
    g.addColorStop(0, light);
    g.addColorStop(1, dark);
    ctx.fillStyle = g;
    ctx.fillRect(qx, qy, radius, radius);
  }
  const gl = ctx.createRadialGradient(-radius * 0.3, -radius * 0.35, 2, 0, 0, radius * 1.35);
  gl.addColorStop(0, 'rgba(255,255,255,0.4)');
  gl.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  gl.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = gl;
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
  ctx.restore();

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, radius - 1.2, 0, Math.PI * 2);
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#f8f6f0';
  ctx.stroke();
}

function drawSymbol(ctx, card, scale) {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 2;

  if (card.type === 'number') {
    ctx.font = `900 118px ${GLYPH_FONT}`;
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(20,16,12,0.45)';
    ctx.strokeText(String(card.value), 0, 4);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = whiteFill(ctx, -58, 62);
    ctx.fillText(String(card.value), 0, 4);
  } else if (card.type === 'skip') {
    ctx.lineWidth = 20;
    ctx.strokeStyle = whiteFill(ctx, -52, 52);
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-32, -32);
    ctx.lineTo(32, 32);
    ctx.stroke();
  } else if (card.type === 'skipall') {
    ctx.lineWidth = 20;
    ctx.strokeStyle = whiteFill(ctx, -52, 52);
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-32, -32);
    ctx.lineTo(32, 32);
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    ctx.font = `900 30px ${GLYPH_FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('ALL', 0, 66);
  } else if (card.type === 'flip') {
    ctx.shadowColor = 'transparent';
    ctx.font = `900 56px ${GLYPH_FONT}`;
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(20,16,12,0.45)';
    ctx.strokeText('FLIP', 0, 4);
    ctx.fillStyle = whiteFill(ctx, -30, 34);
    ctx.fillText('FLIP', 0, 4);
  } else if (card.type === 'reverse') {
    ctx.beginPath();
    ctx.moveTo(-56, -40);
    ctx.lineTo(14, -40);
    ctx.lineTo(14, -54);
    ctx.lineTo(58, -27);
    ctx.lineTo(14, 0);
    ctx.lineTo(14, -14);
    ctx.lineTo(-56, -14);
    ctx.closePath();
    ctx.moveTo(56, 14);
    ctx.lineTo(-14, 14);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-58, 27);
    ctx.lineTo(-14, 54);
    ctx.lineTo(-14, 40);
    ctx.lineTo(56, 40);
    ctx.closePath();
    ctx.fillStyle = whiteFill(ctx, -54, 54);
    ctx.fill();
  } else if (card.type === 'draw2' || card.type === 'draw1' || card.type === 'draw5') {
    const label = card.type === 'draw2' ? '+2' : card.type === 'draw1' ? '+1' : '+5';
    ctx.font = `900 92px ${GLYPH_FONT}`;
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(20,16,12,0.45)';
    ctx.strokeText(label, 0, 4);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = whiteFill(ctx, -46, 50);
    ctx.fillText(label, 0, 4);
  } else if (card.type === 'wild' || card.type === 'wild4' || card.type === 'wild2' || card.type === 'wildColor') {
    colorWheel(ctx, card.type === 'wild' ? 46 : 50);
    const mark = card.type === 'wild4' ? '+4' : card.type === 'wild2' ? '+2' : card.type === 'wildColor' ? '?' : '';
    if (mark) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 2;
      ctx.font = `900 74px ${GLYPH_FONT}`;
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(10,10,18,0.65)';
      ctx.strokeText(mark, 0, 4);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = whiteFill(ctx, -36, 42);
      ctx.fillText(mark, 0, 4);
    }
  }
  ctx.restore();
}

function drawStock(ctx) {
  const W = CARD_TEXTURE_W;
  const H = CARD_TEXTURE_H;
  roundedPath(ctx, 0, 0, W, H, 20 * S);
  const stock = ctx.createLinearGradient(0, 0, W * 0.3, H);
  stock.addColorStop(0, '#ffffff');
  stock.addColorStop(0.5, '#f7f3e9');
  stock.addColorStop(1, '#e1dbcd');
  ctx.fillStyle = stock;
  ctx.fill();
  ctx.lineWidth = 1.4 * S;
  ctx.strokeStyle = 'rgba(25,28,35,0.38)';
  ctx.stroke();
}

function drawCardFace(ctx, card) {
  const W = CARD_TEXTURE_W;
  const H = CARD_TEXTURE_H;
  ctx.clearRect(0, 0, W, H);

  drawStock(ctx);

  const inset = 6 * S;
  const fw = W - inset * 2;
  const fh = H - inset * 2;
  const rad = 15 * S;
  const f = card.color === 'wild' ? WILD : FACE[card.color];

  roundedPath(ctx, inset, inset, fw, fh, rad);
  const faceGrad = ctx.createLinearGradient(0, inset, 0, H - inset);
  faceGrad.addColorStop(0, f.light);
  faceGrad.addColorStop(0.4, f.main);
  faceGrad.addColorStop(1, f.dark);
  ctx.fillStyle = faceGrad;
  ctx.fill();

  ctx.save();
  roundedPath(ctx, inset, inset, fw, fh, rad);
  ctx.clip();
  glossAndGrain(ctx, inset, inset, fw, fh);
  ctx.restore();

  roundedPath(ctx, inset + 0.7 * S, inset + 0.7 * S, fw - 1.4 * S, fh - 1.4 * S, rad - 0.7 * S);
  const rim = ctx.createLinearGradient(0, inset, 0, H - inset);
  rim.addColorStop(0, 'rgba(255,255,255,0.55)');
  rim.addColorStop(0.4, 'rgba(255,255,255,0.08)');
  rim.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.lineWidth = 1.5 * S;
  ctx.strokeStyle = rim;
  ctx.stroke();

  // embossed oval ring
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.5);
  ctx.beginPath();
  ctx.ellipse(1.8 * S, 2.4 * S, 46 * S, 78 * S, 0, 0, Math.PI * 2);
  ctx.lineWidth = 13 * S;
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 46 * S, 78 * S, 0, 0, Math.PI * 2);
  const ringGrad = ctx.createLinearGradient(0, -78 * S, 0, 78 * S);
  ringGrad.addColorStop(0, '#ffffff');
  ringGrad.addColorStop(0.5, '#f6f3ea');
  ringGrad.addColorStop(1, '#d6d0c1');
  ctx.lineWidth = 13 * S;
  ctx.strokeStyle = ringGrad;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 40 * S, 72 * S, 0, 0, Math.PI * 2);
  ctx.lineWidth = 1.1 * S;
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(W / 2, H / 2);
  drawSymbol(ctx, card, S);
  ctx.restore();

  if (card.color !== 'wild') {
    ctx.save();
    ctx.translate(29 * S, 35 * S);
    drawSymbol(ctx, card, 0.17 * S);
    ctx.restore();
    ctx.save();
    ctx.translate(W - 29 * S, H - 35 * S);
    ctx.rotate(Math.PI);
    drawSymbol(ctx, card, 0.17 * S);
    ctx.restore();
  } else {
    const dots = [
      ['#e0352f', 27 * S, 30 * S],
      ['#f3bf1f', W - 27 * S, 30 * S],
      ['#2fa257', 27 * S, H - 30 * S],
      ['#2a66d9', W - 27 * S, H - 30 * S]
    ];
    for (const [color, dx, dy] of dots) {
      ctx.beginPath();
      ctx.arc(dx, dy, 4.6 * S, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.4 * S;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.stroke();
    }
  }
}

function addCardTexture(scene, key, code, side = 'light') {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_TEXTURE_W;
  canvas.height = CARD_TEXTURE_H;
  drawCardFace(canvas.getContext('2d'), parseCard(code, side));
  scene.textures.addCanvas(key, canvas);
}

function addBackTexture(scene, key = 'card-back', palette = ['#2b3166', '#1a1f45', '#0d1030', 'rgba(140,160,255,0.10)']) {
  const W = CARD_TEXTURE_W;
  const H = CARD_TEXTURE_H;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  drawStock(ctx);

  const inset = 6 * S;
  const fw = W - inset * 2;
  const fh = H - inset * 2;
  const rad = 15 * S;

  roundedPath(ctx, inset, inset, fw, fh, rad);
  const bg = ctx.createLinearGradient(0, inset, 0, H - inset);
  bg.addColorStop(0, palette[0]);
  bg.addColorStop(0.45, palette[1]);
  bg.addColorStop(1, palette[2]);
  ctx.fillStyle = bg;
  ctx.fill();

  ctx.save();
  roundedPath(ctx, inset, inset, fw, fh, rad);
  ctx.clip();
  ctx.strokeStyle = palette[3];
  ctx.lineWidth = 1.2 * S;
  const step = 16 * S;
  for (let d = -H; d < W + H; d += step) {
    ctx.beginPath();
    ctx.moveTo(d, 0);
    ctx.lineTo(d + H, H);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(d, 0);
    ctx.lineTo(d - H, H);
    ctx.stroke();
  }
  glossAndGrain(ctx, inset, inset, fw, fh);
  ctx.restore();

  roundedPath(ctx, inset + 5 * S, inset + 5 * S, fw - 10 * S, fh - 10 * S, rad - 4 * S);
  ctx.lineWidth = 1.6 * S;
  ctx.strokeStyle = 'rgba(242,193,27,0.75)';
  ctx.stroke();

  roundedPath(ctx, inset + 0.7 * S, inset + 0.7 * S, fw - 1.4 * S, fh - 1.4 * S, rad - 0.7 * S);
  const rim = ctx.createLinearGradient(0, inset, 0, H - inset);
  rim.addColorStop(0, 'rgba(255,255,255,0.45)');
  rim.addColorStop(0.4, 'rgba(255,255,255,0.06)');
  rim.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.lineWidth = 1.5 * S;
  ctx.strokeStyle = rim;
  ctx.stroke();

  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.5);
  ctx.beginPath();
  ctx.ellipse(1.8 * S, 2.4 * S, 44 * S, 76 * S, 0, 0, Math.PI * 2);
  ctx.lineWidth = 10 * S;
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 44 * S, 76 * S, 0, 0, Math.PI * 2);
  const ring = ctx.createLinearGradient(0, -76 * S, 0, 76 * S);
  ring.addColorStop(0, '#ffffff');
  ring.addColorStop(0.55, '#f1ede1');
  ring.addColorStop(1, '#cfc8b8');
  ctx.lineWidth = 10 * S;
  ctx.strokeStyle = ring;
  ctx.stroke();

  ctx.font = `900 ${44 * S}px ${GLYPH_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const gold = ctx.createLinearGradient(0, -24 * S, 0, 24 * S);
  gold.addColorStop(0, '#ffe680');
  gold.addColorStop(0.5, '#f2c11b');
  gold.addColorStop(1, '#c98f0a');
  ctx.lineWidth = 3 * S;
  ctx.strokeStyle = 'rgba(10,10,20,0.7)';
  ctx.strokeText('UNO', 0, 4 * S);
  ctx.fillStyle = gold;
  ctx.fillText('UNO', 0, 4 * S);
  ctx.restore();

  scene.textures.addCanvas(key, canvas);
}

export function buildCardTextures(scene) {
  const seen = new Set();
  for (const code of createDeck('classic')) {
    const key = cardTextureKey(code, 'light');
    if (seen.has(key)) continue;
    seen.add(key);
    addCardTexture(scene, key, code, 'light');
  }
  for (const side of ['light', 'dark']) {
    for (const code of createDeck('flip')) {
      const key = cardTextureKey(code, side);
      if (seen.has(key)) continue;
      seen.add(key);
      addCardTexture(scene, key, code, side);
    }
  }
  addBackTexture(scene, 'card-back');
  addBackTexture(scene, 'card-back-dark', ['#5b1b4a', '#38102f', '#1e0719', 'rgba(255,150,220,0.12)']);
}
