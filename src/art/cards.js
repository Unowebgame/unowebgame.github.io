// Draws every card face and the card back once, onto canvas textures.
// Cards are 160x240 (2:3), drawn with the Canvas 2D API and handed to
// Phaser as textures, so each card in the scene is a simple Image.

import { createDeck, cardTextureKey, parseCard } from '../game/deck.js';

export const CARD_TEXTURE_W = 160;
export const CARD_TEXTURE_H = 240;

const FACE_COLORS = {
  red: '#e23b3b',
  yellow: '#f2c11b',
  green: '#35a35a',
  blue: '#2f6ede'
};

const GLYPH_FONT = '900 118px "Arial Rounded MT Bold", "Arial Black", "Helvetica Neue", Arial, sans-serif';

function roundedPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function colorWheel(ctx, radius) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.clip();
  const patches = [
    ['#e23b3b', -radius, -radius],
    ['#f2c11b', 0, -radius],
    ['#35a35a', -radius, 0],
    ['#2f6ede', 0, 0]
  ];
  for (const [color, x, y] of patches) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, radius, radius);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
}

function drawSymbol(ctx, card, scale) {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (card.type === 'number') {
    ctx.font = GLYPH_FONT;
    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(0,0,0,0.30)';
    ctx.strokeText(String(card.value), 0, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(card.value), 0, 4);
  } else if (card.type === 'skip') {
    ctx.lineWidth = 20;
    ctx.strokeStyle = 'rgba(0,0,0,0.30)';
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-32, -32);
    ctx.lineTo(32, 32);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-32, -32);
    ctx.lineTo(32, 32);
    ctx.stroke();
  } else if (card.type === 'reverse') {
    const arrows = () => {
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
    };
    arrows();
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0,0,0,0.30)';
    ctx.stroke();
    arrows();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else if (card.type === 'draw2') {
    ctx.font = '900 92px "Arial Rounded MT Bold", "Arial Black", "Helvetica Neue", Arial, sans-serif';
    ctx.lineWidth = 12;
    ctx.strokeStyle = 'rgba(0,0,0,0.30)';
    ctx.strokeText('+2', 0, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('+2', 0, 4);
  } else if (card.type === 'wild' || card.type === 'wild4') {
    colorWheel(ctx, card.type === 'wild4' ? 50 : 46);
    if (card.type === 'wild4') {
      ctx.font = '900 74px "Arial Rounded MT Bold", "Arial Black", "Helvetica Neue", Arial, sans-serif';
      ctx.lineWidth = 10;
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.strokeText('+4', 0, 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('+4', 0, 4);
    }
  }
  ctx.restore();
}

function drawCardFace(ctx, card) {
  const W = CARD_TEXTURE_W;
  const H = CARD_TEXTURE_H;
  ctx.clearRect(0, 0, W, H);

  roundedPath(ctx, 0, 0, W, H, 22);
  ctx.fillStyle = '#f7f4ec';
  ctx.fill();

  const fill = card.color === 'wild' ? '#191b30' : FACE_COLORS[card.color];
  roundedPath(ctx, 7, 7, W - 14, H - 14, 17);
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.5);
  ctx.beginPath();
  ctx.ellipse(0, 0, 46, 78, 0, 0, Math.PI * 2);
  ctx.lineWidth = 13;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(W / 2, H / 2);
  drawSymbol(ctx, card, 1);
  ctx.restore();

  if (card.color !== 'wild') {
    ctx.save();
    ctx.translate(28, 34);
    drawSymbol(ctx, card, 0.17);
    ctx.restore();
    ctx.save();
    ctx.translate(W - 28, H - 34);
    ctx.rotate(Math.PI);
    drawSymbol(ctx, card, 0.17);
    ctx.restore();
  }
}

function addCardTexture(scene, key, code) {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_TEXTURE_W;
  canvas.height = CARD_TEXTURE_H;
  drawCardFace(canvas.getContext('2d'), parseCard(code));
  scene.textures.addCanvas(key, canvas);
}

function addBackTexture(scene) {
  const W = CARD_TEXTURE_W;
  const H = CARD_TEXTURE_H;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  roundedPath(ctx, 0, 0, W, H, 22);
  ctx.fillStyle = '#f7f4ec';
  ctx.fill();

  roundedPath(ctx, 7, 7, W - 14, H - 14, 17);
  ctx.fillStyle = '#1a1f3d';
  ctx.fill();

  ctx.save();
  roundedPath(ctx, 14, 14, W - 28, H - 28, 12);
  ctx.clip();
  ctx.fillStyle = '#232a55';
  ctx.beginPath();
  ctx.ellipse(W / 2, H / 2, 124, 58, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(W / 2, H / 2, 124, 58, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.5);
  ctx.beginPath();
  ctx.ellipse(0, 0, 44, 76, 0, 0, Math.PI * 2);
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.font = '900 44px "Arial Rounded MT Bold", "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2c11b';
  ctx.fillText('UNO', 0, 4);
  ctx.restore();

  scene.textures.addCanvas('card-back', canvas);
}

export function buildCardTextures(scene) {
  const seen = new Set();
  for (const code of createDeck()) {
    const key = cardTextureKey(code);
    if (seen.has(key)) continue;
    seen.add(key);
    addCardTexture(scene, key, code);
  }
  addBackTexture(scene);
}
