import { buildCardTextures, CARD_TEXTURE_H } from '../art/cards.js';
import { buildEmojiTextures } from '../art/emoji.js';
import { haptic } from '../haptics.js';
import { makeButton } from '../ui/button.js';
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  GAME_MODES,
  MODE_LABELS,
  PLAYER_COUNTS,
  PLAYER_LABELS,
  cleanName,
  loadDifficulty,
  loadGameMode,
  loadName,
  loadPlayers,
  saveDifficulty,
  saveGameMode,
  saveName,
  savePlayers
} from '../game/settings.js';

const FONT = '-apple-system, system-ui, sans-serif';

function shadeHex(color, factor) {
  const r = Math.min(255, Math.max(0, Math.round(((color >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((color >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((color & 255) * factor)));
  return (r << 16) | (g << 8) | b;
}

// The room code can arrive as ?room=CODE (the shared link) or #room=CODE.
function readRoomFromUrl() {
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('room');
    if (fromQuery) {
      const clean = fromQuery.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (clean.length >= 4) return clean;
    }
  } catch (err) {
    /* fall through to the hash */
  }
  const hash = window.location.hash || '';
  const match = hash.match(/room=([A-Za-z0-9]{3,8})/);
  return match ? match[1].toUpperCase() : '';
}

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  create() {
    buildCardTextures(this);
    buildEmojiTextures(this);

    const linkedRoom = readRoomFromUrl();
    this.pendingJoin = linkedRoom ? { mode: 'guest', code: linkedRoom } : null;

    this.starting = false;
    this.codeEntryOpen = false;
    this.nameEntryOpen = false;
    this.nameWrap = null;
    this.nameInputEl = null;
    this.nameTarget = null;
    this.difficulty = loadDifficulty();
    this.playerCount = loadPlayers();
    this.gameMode = loadGameMode();
    this.codeWrap = null;
    this.coarse = window.matchMedia('(any-pointer: coarse)').matches;

    if (!this.textures.exists('menu-bg')) this.buildMenuBackground();
    this.bg = this.add.graphics().setDepth(0);
    this.bgImage = this.add.image(0, 0, 'menu-bg').setDepth(0);
    // Scattered UNO cards in the corners, faded into the felt behind the menu.
    this.bgDeco = [];
    const decoSpec = [
      ['card-red-7', 0.1, 0.14, -0.5, 0.21, 0.2],
      ['card-blue-skip', 0.9, 0.11, 0.44, 0.17, 0.19],
      ['card-wild-wild4', 0.06, 0.56, 0.34, 0.14, 0.22],
      ['card-green-reverse', 0.94, 0.52, -0.36, 0.16, 0.18],
      ['card-yellow-draw2', 0.13, 0.9, 0.5, 0.19, 0.18],
      ['cardf-dark-purple-flip', 0.87, 0.88, -0.46, 0.18, 0.17],
      ['card-wild-wild', 0.52, 0.98, 0.12, 0.1, 0.14],
      ['cardf-dark-teal-draw5', 0.5, 0.04, -0.14, 0.11, 0.14]
    ];
    decoSpec.forEach(([key, fx, fy, rot, fs, alpha]) => {
      if (!this.textures.exists(key)) return;
      const img = this.add.image(0, 0, key).setDepth(1).setRotation(rot).setAlpha(alpha);
      this.bgDeco.push({ img, fx, fy, fs });
    });

    this.fan = [];
    const fanSpec = [
      ['card-blue-skip', -0.42],
      ['card-green-reverse', -0.21],
      ['card-wild-wild4', 0],
      ['card-red-draw2', 0.21],
      ['card-yellow-7', 0.42]
    ];
    fanSpec.forEach(([key, rot], i) => {
      const img = this.add.image(0, 0, key).setRotation(rot);
      img.setDepth(2 + (2 - Math.abs(i - 2)));
      this.fan.push(img);
    });

    this.title = this.add
      .text(0, 0, 'UNO', {
        fontFamily: FONT,
        fontSize: '72px',
        fontStyle: '800',
        color: '#fff7e0',
        stroke: '#0b1f18',
        strokeThickness: 10
      })
      .setOrigin(0.5)
      .setDepth(6);

    this.subtitle = this.add
      .text(0, 0, 'Match the color or the number.\nPlay solo, or share a room with 2–8 friends.', {
        fontFamily: FONT,
        fontSize: '15px',
        fontStyle: '600',
        color: '#bfe3d0',
        align: 'center'
      })
      .setOrigin(0.5)
      .setDepth(6);

    this.soloButton = makeButton(this, {
      width: 250,
      height: 58,
      label: 'Play vs Computer',
      fontSize: 20,
      depth: 6,
      onClick: () => this.startWith({ mode: 'solo' })
    });

    this.createButton = makeButton(this, {
      width: 250,
      height: 52,
      label: 'Create Room',
      fontSize: 18,
      fill: 0x0b1f18,
      fillAlpha: 0.92,
      textColor: '#fff7e0',
      stroke: 0xf2c11b,
      strokeAlpha: 0.8,
      radius: 16,
      depth: 6,
      onClick: () => this.openNameEntry({ mode: 'host' })
    });

    this.joinButton = makeButton(this, {
      width: 250,
      height: 52,
      label: 'Join with Code',
      fontSize: 18,
      fill: 0x0b1f18,
      fillAlpha: 0.92,
      textColor: '#fff7e0',
      stroke: 0xffffff,
      strokeAlpha: 0.35,
      radius: 16,
      depth: 6,
      onClick: () => this.openCodeEntry()
    });

    this.diffCaption = this.add
      .text(0, 0, 'Opponent level', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: '700',
        color: '#8fb7a3'
      })
      .setOrigin(0.5)
      .setDepth(6);
    this.diffButtons = DIFFICULTIES.map((level) => {
      const bg = this.add.graphics().setDepth(6);
      const text = this.add
        .text(0, 0, DIFFICULTY_LABELS[level], {
          fontFamily: FONT,
          fontSize: '15px',
          fontStyle: '800',
          color: '#fff7e0'
        })
        .setOrigin(0.5)
        .setDepth(7);
      const hit = this.add.rectangle(0, 0, 88, 44, 0, 0).setDepth(8).setInteractive({ useHandCursor: true });
      hit.on('pointerdown', () => this.setDifficulty(level));
      return { value: level, bg, text, hit };
    });

    this.playersCaption = this.add
      .text(0, 0, 'Players', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: '700',
        color: '#8fb7a3'
      })
      .setOrigin(0.5)
      .setDepth(6);
    this.playerButtons = PLAYER_COUNTS.map((count) => {
      const bg = this.add.graphics().setDepth(6);
      const text = this.add
        .text(0, 0, PLAYER_LABELS[count], {
          fontFamily: FONT,
          fontSize: '15px',
          fontStyle: '800',
          color: '#fff7e0'
        })
        .setOrigin(0.5)
        .setDepth(7);
      const hit = this.add.rectangle(0, 0, 88, 44, 0, 0).setDepth(8).setInteractive({ useHandCursor: true });
      hit.on('pointerdown', () => this.setPlayers(count));
      return { value: count, bg, text, hit };
    });

    this.modeCaption = this.add
      .text(0, 0, 'Mode', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: '700',
        color: '#8fb7a3'
      })
      .setOrigin(0.5)
      .setDepth(6);
    this.modeButtons = GAME_MODES.map((gm) => {
      const bg = this.add.graphics().setDepth(6);
      const text = this.add
        .text(0, 0, MODE_LABELS[gm], {
          fontFamily: FONT,
          fontSize: '15px',
          fontStyle: '800',
          color: '#fff7e0'
        })
        .setOrigin(0.5)
        .setDepth(7);
      const hit = this.add.rectangle(0, 0, 112, 44, 0, 0).setDepth(8).setInteractive({ useHandCursor: true });
      hit.on('pointerdown', () => this.setGameMode(gm));
      return { value: gm, bg, text, hit };
    });

    this.hint = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: '600',
        color: '#8fb7a3',
        align: 'center'
      })
      .setOrigin(0.5)
      .setDepth(6);

    this.input.keyboard.on('keydown-ENTER', () => {
      if (!this.codeEntryOpen && !this.nameEntryOpen) this.startWith({ mode: 'solo' });
    });
    this.input.keyboard.on('keydown-SPACE', () => {
      if (!this.codeEntryOpen && !this.nameEntryOpen) this.startWith({ mode: 'solo' });
    });

    this.scale.on('resize', this.layout, this);
    this.onWinResize = () => this.layout(this.scale.gameSize);
    window.addEventListener('resize', this.onWinResize);
    window.addEventListener('orientationchange', this.onWinResize);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layout, this);
      window.removeEventListener('resize', this.onWinResize);
      window.removeEventListener('orientationchange', this.onWinResize);
      this.removeCodeEntry();
      this.removeNameEntry();
    });
    this.layout(this.scale.gameSize);
    // Browser chrome can settle a moment after the menu opens (especially when
    // coming back from a game), so fit the menu again once things are still.
    const refit = () => {
      if (this.scene && this.scene.isActive && this.scene.isActive()) this.layout(this.scale.gameSize);
    };
    this.time.delayedCall(60, refit);
    this.time.delayedCall(400, refit);
    if (this.pendingJoin) this.openNameEntry(this.pendingJoin);
  }

  setMenuButtonsVisible(visible) {
    this.soloButton.setVisible(visible);
    this.createButton.setVisible(visible);
    this.joinButton.setVisible(visible);
  }

  startWith(data) {
    if (this.starting) return;
    this.starting = true;
    haptic('cardPlay');
    this.removeCodeEntry();
    this.removeNameEntry();
    const payload = Object.assign({ gameMode: this.gameMode }, data);
    this.time.delayedCall(50, () => this.scene.start('Game', payload));
  }

  setGameMode(mode) {
    if (!GAME_MODES.includes(mode) || mode === this.gameMode) return;
    this.gameMode = mode;
    saveGameMode(mode);
    haptic('tick');
    this.layout(this.scale.gameSize);
  }

  setDifficulty(level) {
    if (!DIFFICULTIES.includes(level) || level === this.difficulty) return;
    this.difficulty = level;
    saveDifficulty(level);
    haptic('tick');
    this.layout(this.scale.gameSize);
  }

  setPlayers(count) {
    if (!PLAYER_COUNTS.includes(count) || count === this.playerCount) return;
    this.playerCount = count;
    savePlayers(count);
    haptic('tick');
    this.layout(this.scale.gameSize);
  }

  // A real text field over the canvas, because Android browsers and in-app
  // browsers often block window.prompt, and the soft keyboard needs a focused
  // input to open at all.
  openCodeEntry() {
    if (this.starting || this.codeEntryOpen || this.nameEntryOpen) return;
    this.codeEntryOpen = true;
    this.soloButton.setVisible(false);
    this.createButton.setVisible(false);
    this.joinButton.setVisible(false);
    this.hint.setText('Type the room code to join');

    const wrap = document.createElement('div');
    wrap.style.cssText =
      'position:fixed;inset:0;z-index:20;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;box-sizing:border-box;background:radial-gradient(circle at 50% 38%, #104a34 0%, #082419 62%, #061a12 100%);';

    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 8;
    input.setAttribute('autocapitalize', 'characters');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocomplete', 'off');
    input.spellcheck = false;
    input.placeholder = 'ROOM CODE';
    input.style.cssText =
      'width:min(280px,82vw);padding:14px 12px;border-radius:16px;border:2px solid #f2c11b;background:#0b1f18;color:#fff7e0;font:800 22px -apple-system,system-ui,sans-serif;text-align:center;letter-spacing:4px;text-transform:uppercase;outline:none;box-sizing:border-box;';

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.textContent = 'Join';
    joinBtn.style.cssText =
      'width:min(280px,82vw);padding:13px 12px;border-radius:16px;border:none;background:#f2c11b;color:#14161c;font:800 18px -apple-system,system-ui,sans-serif;cursor:pointer;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText =
      'width:min(280px,82vw);padding:11px 12px;border-radius:16px;border:1px solid rgba(255,255,255,0.35);background:rgba(11,31,24,0.9);color:#fff7e0;font:700 15px -apple-system,system-ui,sans-serif;cursor:pointer;';

    wrap.appendChild(input);
    wrap.appendChild(joinBtn);
    wrap.appendChild(cancelBtn);
    document.body.appendChild(wrap);
    this.codeWrap = wrap;
    this.codeInputEl = input;

    input.addEventListener('input', () => {
      input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      input.style.borderColor = '#f2c11b';
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitCode();
      }
    });
    joinBtn.addEventListener('click', () => this.submitCode());
    cancelBtn.addEventListener('click', () => this.closeCodeEntry());

    setTimeout(() => {
      try {
        input.focus();
      } catch (err) {
        /* ignore */
      }
    }, 80);
  }

  submitCode() {
    const raw = (this.codeInputEl && this.codeInputEl.value) || '';
    const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (code.length < 4) {
      if (this.codeInputEl) {
        this.codeInputEl.style.borderColor = '#ff9b8a';
        try {
          this.codeInputEl.focus();
        } catch (err) {
          /* ignore */
        }
      }
      return;
    }
    this.removeCodeEntry();
    this.openNameEntry({ mode: 'guest', code });
  }

  closeCodeEntry() {
    this.removeCodeEntry();
    this.setMenuButtonsVisible(true);
    this.hint.setText(this.coarse ? 'Tap a mode to start' : 'Click a mode — Enter plays vs computer');
  }

  removeCodeEntry() {
    this.codeEntryOpen = false;
    if (this.codeWrap && this.codeWrap.parentNode) this.codeWrap.parentNode.removeChild(this.codeWrap);
    this.codeWrap = null;
    this.codeInputEl = null;
  }

  // Every player names themselves before entering a room: the host when they
  // create one, a guest when they join by link or by code.
  openNameEntry(target) {
    if (this.starting || this.nameEntryOpen || this.codeEntryOpen) return;
    this.nameEntryOpen = true;
    this.nameTarget = target || { mode: 'host' };
    this.setMenuButtonsVisible(false);
    const host = this.nameTarget.mode === 'host';
    this.hint.setText(host ? 'Name for your table' : `Joining room ${this.nameTarget.code} — your name`);

    const wrap = document.createElement('div');
    wrap.style.cssText =
      'position:fixed;inset:0;z-index:20;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;box-sizing:border-box;background:radial-gradient(circle at 50% 38%, #104a34 0%, #082419 62%, #061a12 100%);';

    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 14;
    input.setAttribute('autocapitalize', 'words');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocomplete', 'off');
    input.spellcheck = false;
    input.placeholder = 'Your name';
    input.value = loadName();
    input.style.cssText =
      'width:min(280px,82vw);padding:14px 12px;border-radius:16px;border:2px solid #f2c11b;background:#0b1f18;color:#fff7e0;font:800 19px -apple-system,system-ui,sans-serif;text-align:center;outline:none;box-sizing:border-box;';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.textContent = host ? 'Create room' : 'Join room';
    okBtn.style.cssText =
      'width:min(280px,82vw);padding:13px 12px;border-radius:16px;border:none;background:#f2c11b;color:#14161c;font:800 18px -apple-system,system-ui,sans-serif;cursor:pointer;';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.textContent = 'Back';
    backBtn.style.cssText =
      'width:min(280px,82vw);padding:11px 12px;border-radius:16px;border:1px solid rgba(255,255,255,0.35);background:rgba(11,31,24,0.9);color:#fff7e0;font:700 15px -apple-system,system-ui,sans-serif;cursor:pointer;';

    wrap.appendChild(input);
    wrap.appendChild(okBtn);
    wrap.appendChild(backBtn);
    document.body.appendChild(wrap);
    this.nameWrap = wrap;
    this.nameInputEl = input;

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitName();
      }
    });
    okBtn.addEventListener('click', () => this.submitName());
    backBtn.addEventListener('click', () => this.closeNameEntry());

    setTimeout(() => {
      try {
        input.focus();
      } catch (err) {
        /* ignore */
      }
    }, 80);
  }

  submitName() {
    const raw = (this.nameInputEl && this.nameInputEl.value) || '';
    const target = this.nameTarget || { mode: 'host' };
    const fallback = target.mode === 'host' ? 'Host' : 'Guest';
    const name = cleanName(raw, fallback);
    if (String(raw).trim()) saveName(name);
    this.removeNameEntry();
    this.startWith({ mode: target.mode, name, code: target.code });
  }

  closeNameEntry() {
    this.removeNameEntry();
    this.setMenuButtonsVisible(true);
    this.hint.setText(this.coarse ? 'Tap a mode to start' : 'Click a mode — Enter plays vs computer');
  }

  removeNameEntry() {
    this.nameEntryOpen = false;
    if (this.nameWrap && this.nameWrap.parentNode) this.nameWrap.parentNode.removeChild(this.nameWrap);
    this.nameWrap = null;
    this.nameInputEl = null;
    this.nameTarget = null;
  }

  // A UNO-flavoured felt backdrop drawn once onto a canvas: deep green cloth
  // with a warm spotlight up top, faint colour washes in the four corner
  // colours, a card-back lattice, paper grain and darkened corners.
  buildMenuBackground() {
    const W = 512;
    const H = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const base = ctx.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, '#0e3f2e');
    base.addColorStop(0.45, '#0a2c21');
    base.addColorStop(1, '#051710');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);

    const blobs = [
      ['rgba(226,59,59,0.15)', 30, 100, 240],
      ['rgba(242,193,27,0.15)', W - 20, 210, 250],
      ['rgba(53,163,90,0.15)', 60, H - 170, 270],
      ['rgba(47,110,222,0.15)', W - 30, H - 120, 250]
    ];
    for (const [color, x, y, r] of blobs) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    const spot = ctx.createRadialGradient(W / 2, H * 0.24, 10, W / 2, H * 0.24, W * 0.82);
    spot.addColorStop(0, 'rgba(255,236,170,0.2)');
    spot.addColorStop(0.55, 'rgba(255,236,170,0.05)');
    spot.addColorStop(1, 'rgba(255,236,170,0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.strokeStyle = 'rgba(180,255,220,0.05)';
    ctx.lineWidth = 2;
    for (let d = -H; d < W + H; d += 36) {
      ctx.beginPath();
      ctx.moveTo(d, 0);
      ctx.lineTo(d + H, H);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(d, 0);
      ctx.lineTo(d - H, H);
      ctx.stroke();
    }
    ctx.restore();

    const img = ctx.getImageData(0, 0, W, H);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const n = (Math.random() - 0.5) * 16;
      data[i] = Math.min(255, Math.max(0, data[i] + n));
      data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + n));
      data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + n));
    }
    ctx.putImageData(img, 0, 0);

    const vig = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.22, W / 2, H * 0.5, H * 0.78);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);

    this.textures.addCanvas('menu-bg', canvas);
  }

  layout(gameSize) {
    const w = gameSize.width;
    const h = gameSize.height;
    this.cameras.resize(w, h);

    const minSide = Math.min(w, h);
    const tight = h < 820;

    this.bg.clear();
    this.bgImage.setPosition(w / 2, h / 2).setScale(Math.max(w / 512, h / 1024));
    for (const d of this.bgDeco) {
      d.img.setPosition(w * d.fx, h * d.fy).setScale((minSide * d.fs) / CARD_TEXTURE_H);
    }

    // Lay the menu out from y = 0, then shrink it when the screen is too short
    // and centre whatever height it needs in the window.
    const build = (k) => {
      const placed = [];
      const place = (obj, x, y) => {
        obj.setPosition(x, y);
        placed.push({ obj, x, y });
      };
      const placeButton = (btn, x, y) => {
        btn.setPosition(x, y);
        placed.push({ obj: btn.bg, x, y });
        placed.push({ obj: btn.text, x, y: btn.text.y });
        placed.push({ obj: btn.hit, x, y });
      };

      const baseCard = tight
        ? Math.min(minSide * 0.2, h * 0.17)
        : Math.min(minSide * 0.26, h * 0.2);
      const cardH = Math.max(42, Phaser.Math.Clamp(baseCard, 64, 190) * k);
      const scale = cardH / CARD_TEXTURE_H;
      // Extra headroom above the fan so the tilted corner cards never clip.
      const fanY = cardH * 0.62;
      const spread = cardH * 0.34;
      this.fan.forEach((img, i) => {
        img.setScale(scale);
        place(img, w / 2 + (i - 2) * spread, fanY + Math.abs(i - 2) * cardH * 0.04);
      });

      const baseTitle = Phaser.Math.Clamp(minSide * (tight ? 0.1 : 0.12), tight ? 38 : 44, 88);
      const titleSize = Math.max(28, baseTitle * k);
      this.title.setFontSize(titleSize);
      const titleY = fanY + cardH * 0.84;
      place(this.title, w / 2, titleY);

      this.subtitle.setVisible(!tight);
      let cursor = titleY + titleSize * 0.5 + (tight ? 24 : 32) * k;
      if (!tight) {
        this.subtitle.setFontSize(Math.max(10, Phaser.Math.Clamp(minSide * 0.04, 12, 15) * k));
        const subY = cursor + 14 * k;
        place(this.subtitle, w / 2, subY);
        cursor = subY + this.subtitle.height / 2 + 32 * k;
      }

      const btnScale = (tight ? 0.78 : 1) * k;
      const scaleButton = (btn, s) => {
        btn.bg.setScale(s);
        btn.text.setScale(s);
        btn.hit.setScale(s);
      };

      const halfH = (tight ? 18 : 20) * k;
      const placePills = (buttons, active, y, gap) => {
        buttons.forEach((btn, i) => {
          const x = w / 2 + (i - (buttons.length - 1) / 2) * gap;
          const selected = btn.value === active;
          btn.bg.clear();
          btn.bg.fillStyle(0x000000, 0.25);
          btn.bg.fillRoundedRect(-43, -halfH + 3, 86, halfH * 2, halfH);
          btn.bg.fillStyle(selected ? shadeHex(0xf2c11b, 0.55) : 0x061310, selected ? 1 : 0.92);
          btn.bg.fillRoundedRect(-43, -halfH + 2, 86, halfH * 2, halfH);
          btn.bg.fillStyle(selected ? 0xf2c11b : 0x0b1f18, selected ? 1 : 0.92);
          btn.bg.fillRoundedRect(-43, -halfH, 86, halfH * 2 - 2, halfH);
          btn.bg.fillStyle(0xffffff, selected ? 0.3 : 0.1);
          btn.bg.fillRoundedRect(-39, -halfH + 2, 78, halfH * 0.8, halfH * 0.5);
          btn.bg.lineStyle(selected ? 2 : 1.5, 0xffffff, selected ? 0.85 : 0.32);
          btn.bg.strokeRoundedRect(-43, -halfH, 86, halfH * 2 - 2, halfH);
          btn.text.setFontSize(Math.max(10, 15 * k));
          btn.text.setColor(selected ? '#14161c' : '#fff7e0');
          const textY = y - halfH * 0.12;
          btn.bg.setPosition(x, y);
          btn.text.setPosition(x, textY);
          btn.hit.setPosition(x, y);
          placed.push({ obj: btn.bg, x, y });
          placed.push({ obj: btn.text, x, y: textY });
          placed.push({ obj: btn.hit, x, y });
        });
      };

      this.modeCaption.setVisible(!tight);
      if (!tight) {
        this.modeCaption.setFontSize(Math.max(9, 12 * k));
        place(this.modeCaption, w / 2, cursor + 7 * k);
        cursor += 15 * k;
      }
      const modeY = cursor + halfH;
      const modeGap = Math.min(118, (w - 60) / 2);
      placePills(this.modeButtons, this.gameMode, modeY, modeGap);
      cursor = modeY + halfH + (tight ? 12 : 18) * k;

      const soloY = cursor + 29 * btnScale;
      scaleButton(this.soloButton, btnScale);
      placeButton(this.soloButton, w / 2, soloY);
      cursor = soloY + 29 * btnScale + (tight ? 14 : 24) * k;

      this.diffCaption.setVisible(!tight);
      if (!tight) {
        this.diffCaption.setFontSize(Math.max(9, 12 * k));
        place(this.diffCaption, w / 2, cursor + 7 * k);
        cursor += 15 * k;
      }
      const diffY = cursor + halfH;
      const diffGap = Math.min(98, (w - 32) / 3);
      placePills(this.diffButtons, this.difficulty, diffY, diffGap);
      cursor = diffY + halfH + 10 * k;

      this.playersCaption.setVisible(!tight);
      if (!tight) {
        this.playersCaption.setFontSize(Math.max(9, 12 * k));
        place(this.playersCaption, w / 2, cursor + 7 * k);
        cursor += 15 * k;
      }
      const playersY = cursor + halfH;
      const playersGap = Math.min(116, (w - 60) / 2);
      placePills(this.playerButtons, this.playerCount, playersY, playersGap);
      cursor = playersY + halfH + (tight ? 14 : 18) * k;

      const createY = cursor + 26 * btnScale;
      scaleButton(this.createButton, btnScale);
      placeButton(this.createButton, w / 2, createY);
      cursor = createY + 26 * btnScale + (tight ? 10 : 14) * k;

      const joinY = cursor + 26 * btnScale;
      scaleButton(this.joinButton, btnScale);
      placeButton(this.joinButton, w / 2, joinY);

      if (!this.codeEntryOpen) {
        this.hint.setText(this.coarse ? 'Tap a mode to start' : 'Click a mode — Enter plays vs computer');
      }
      const hintY = joinY + 26 * btnScale + (tight ? 16 : 22) * k;
      place(this.hint, w / 2, hintY);
      this._placed = placed;
      return hintY + 10 * k;
    };

    let total = build(1);
    if (total > h - 16) {
      const k = Math.max(0.42, (h - 16) / total);
      total = build(k);
    }
    const placed = this._placed;
    this._placed = null;
    const dy = total < h - 16 ? (h - total) / 2 : 8;
    for (const p of placed) p.obj.setPosition(p.x, p.y + dy);
  }
}
