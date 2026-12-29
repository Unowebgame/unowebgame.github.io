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

    this.bg = this.add.graphics().setDepth(0);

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
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layout, this);
      this.removeCodeEntry();
      this.removeNameEntry();
    });
    this.layout(this.scale.gameSize);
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
      'position:fixed;left:50%;top:24%;transform:translateX(-50%);z-index:20;display:flex;flex-direction:column;align-items:center;gap:12px;width:min(280px,82vw);';

    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 8;
    input.setAttribute('autocapitalize', 'characters');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocomplete', 'off');
    input.spellcheck = false;
    input.placeholder = 'ROOM CODE';
    input.style.cssText =
      'width:100%;padding:14px 12px;border-radius:16px;border:2px solid #f2c11b;background:#0b1f18;color:#fff7e0;font:800 22px -apple-system,system-ui,sans-serif;text-align:center;letter-spacing:4px;text-transform:uppercase;outline:none;box-sizing:border-box;';

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.textContent = 'Join';
    joinBtn.style.cssText =
      'width:100%;padding:13px 12px;border-radius:16px;border:none;background:#f2c11b;color:#14161c;font:800 18px -apple-system,system-ui,sans-serif;cursor:pointer;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText =
      'width:100%;padding:11px 12px;border-radius:16px;border:1px solid rgba(255,255,255,0.35);background:rgba(11,31,24,0.9);color:#fff7e0;font:700 15px -apple-system,system-ui,sans-serif;cursor:pointer;';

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
      'position:fixed;left:50%;top:24%;transform:translateX(-50%);z-index:20;display:flex;flex-direction:column;align-items:center;gap:12px;width:min(280px,82vw);';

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
      'width:100%;padding:14px 12px;border-radius:16px;border:2px solid #f2c11b;background:#0b1f18;color:#fff7e0;font:800 19px -apple-system,system-ui,sans-serif;text-align:center;outline:none;box-sizing:border-box;';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.textContent = host ? 'Create room' : 'Join room';
    okBtn.style.cssText =
      'width:100%;padding:13px 12px;border-radius:16px;border:none;background:#f2c11b;color:#14161c;font:800 18px -apple-system,system-ui,sans-serif;cursor:pointer;';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.textContent = 'Back';
    backBtn.style.cssText =
      'width:100%;padding:11px 12px;border-radius:16px;border:1px solid rgba(255,255,255,0.35);background:rgba(11,31,24,0.9);color:#fff7e0;font:700 15px -apple-system,system-ui,sans-serif;cursor:pointer;';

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

  layout(gameSize) {
    const w = gameSize.width;
    const h = gameSize.height;
    this.cameras.resize(w, h);

    const minSide = Math.min(w, h);
    const tight = h < 820;

    this.bg.clear();
    this.bg.fillStyle(0x0e3b2a, 1);
    this.bg.fillRect(0, 0, w, h);
    this.bg.fillStyle(0x125039, 0.55);
    this.bg.fillEllipse(w / 2, h * 0.42, minSide * 1.3, minSide * 1.3);
    this.bg.fillStyle(0x0a2e21, 0.35);
    this.bg.fillEllipse(w / 2, h * 0.42, minSide * 0.8, minSide * 0.8);

    const cardH = Phaser.Math.Clamp(
      tight ? Math.min(minSide * 0.2, h * 0.17) : Math.min(minSide * 0.26, h * 0.2),
      64,
      190
    );
    const scale = cardH / CARD_TEXTURE_H;
    const fanY = tight ? 22 : Math.min(h * 0.28, h * 0.5 - cardH * 0.4);
    const spread = cardH * 0.34;
    this.fan.forEach((img, i) => {
      img.setPosition(w / 2 + (i - 2) * spread, fanY + Math.abs(i - 2) * cardH * 0.04);
      img.setScale(scale);
    });

    const titleSize = Phaser.Math.Clamp(minSide * (tight ? 0.1 : 0.12), tight ? 38 : 44, 88);
    this.title.setFontSize(titleSize);
    this.title.setPosition(w / 2, fanY + cardH * 0.84);

    this.subtitle.setVisible(!tight);
    let cursor = this.title.y + titleSize * 0.5 + (tight ? 26 : 34);
    if (!tight) {
      const subY = cursor + 16;
      this.subtitle.setFontSize(Phaser.Math.Clamp(minSide * 0.04, 12, 15));
      this.subtitle.setPosition(w / 2, subY);
      cursor = subY + this.subtitle.height / 2 + 34;
    }

    const btnScale = tight ? 0.78 : 1;
    const scaleButton = (btn, s) => {
      btn.bg.setScale(s);
      btn.text.setScale(s);
      btn.hit.setScale(s);
    };

    const halfH = tight ? 18 : 20;
    const placePills = (buttons, active, y, gap) => {
      buttons.forEach((btn, i) => {
        const x = w / 2 + (i - (buttons.length - 1) / 2) * gap;
        const selected = btn.value === active;
        btn.bg.clear();
        btn.bg.setPosition(x, y);
        btn.bg.fillStyle(selected ? 0xf2c11b : 0x0b1f18, selected ? 1 : 0.92);
        btn.bg.fillRoundedRect(-43, -halfH, 86, halfH * 2, halfH);
        btn.bg.lineStyle(selected ? 2 : 1.5, 0xffffff, selected ? 0.85 : 0.32);
        btn.bg.strokeRoundedRect(-43, -halfH, 86, halfH * 2, halfH);
        btn.text.setColor(selected ? '#14161c' : '#fff7e0');
        btn.text.setPosition(x, y);
        btn.hit.setPosition(x, y);
      });
    };

    this.modeCaption.setVisible(!tight);
    if (!tight) {
      this.modeCaption.setPosition(w / 2, cursor + 7);
      cursor += 7 + 15;
    }
    const modeY = cursor + halfH;
    const modeGap = Math.min(118, (w - 60) / 2);
    placePills(this.modeButtons, this.gameMode, modeY, modeGap);
    cursor = modeY + halfH + (tight ? 12 : 18);

    const soloY = cursor + 29 * btnScale;
    this.soloButton.setPosition(w / 2, soloY);
    scaleButton(this.soloButton, btnScale);
    cursor = soloY + 29 * btnScale + (tight ? 14 : 24);

    this.diffCaption.setVisible(!tight);
    if (!tight) {
      this.diffCaption.setPosition(w / 2, cursor + 7);
      cursor += 7 + 15;
    }
    const diffY = cursor + halfH;
    const diffGap = Math.min(98, (w - 32) / 3);
    placePills(this.diffButtons, this.difficulty, diffY, diffGap);
    cursor = diffY + halfH + 10;

    this.playersCaption.setVisible(!tight);
    if (!tight) {
      this.playersCaption.setPosition(w / 2, cursor + 7);
      cursor += 7 + 15;
    }
    const playersY = cursor + halfH;
    const playersGap = Math.min(116, (w - 60) / 2);
    placePills(this.playerButtons, this.playerCount, playersY, playersGap);
    cursor = playersY + halfH + (tight ? 14 : 18);

    const createY = cursor + 26 * btnScale;
    this.createButton.setPosition(w / 2, createY);
    scaleButton(this.createButton, btnScale);
    cursor = createY + 26 * btnScale + (tight ? 10 : 14);

    const joinY = cursor + 26 * btnScale;
    this.joinButton.setPosition(w / 2, joinY);
    scaleButton(this.joinButton, btnScale);

    if (!this.codeEntryOpen) {
      this.hint.setText(this.coarse ? 'Tap a mode to start' : 'Click a mode — Enter plays vs computer');
    }
    this.hint.setPosition(w / 2, Math.min(h - 14, joinY + 26 * btnScale + (tight ? 16 : 22)));
  }
}
