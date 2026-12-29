import { buildCardTextures, CARD_TEXTURE_H } from '../art/cards.js';
import { haptic } from '../haptics.js';
import { makeButton } from '../ui/button.js';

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

    const linkedRoom = readRoomFromUrl();
    if (linkedRoom) {
      this.scene.start('Game', { mode: 'guest', code: linkedRoom });
      return;
    }

    this.starting = false;
    this.codeEntryOpen = false;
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
      onClick: () => this.startWith({ mode: 'host' })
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
      if (!this.codeEntryOpen) this.startWith({ mode: 'solo' });
    });
    this.input.keyboard.on('keydown-SPACE', () => {
      if (!this.codeEntryOpen) this.startWith({ mode: 'solo' });
    });

    this.scale.on('resize', this.layout, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layout, this);
      this.removeCodeEntry();
    });
    this.layout(this.scale.gameSize);
  }

  startWith(data) {
    if (this.starting) return;
    this.starting = true;
    haptic('cardPlay');
    this.removeCodeEntry();
    this.time.delayedCall(50, () => this.scene.start('Game', data));
  }

  // A real text field over the canvas, because Android browsers and in-app
  // browsers often block window.prompt, and the soft keyboard needs a focused
  // input to open at all.
  openCodeEntry() {
    if (this.starting || this.codeEntryOpen) return;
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
    this.startWith({ mode: 'guest', code });
  }

  closeCodeEntry() {
    this.removeCodeEntry();
    this.soloButton.setVisible(true);
    this.createButton.setVisible(true);
    this.joinButton.setVisible(true);
    this.hint.setText(this.coarse ? 'Tap a mode to start' : 'Click a mode — Enter plays vs computer');
  }

  removeCodeEntry() {
    this.codeEntryOpen = false;
    if (this.codeWrap && this.codeWrap.parentNode) this.codeWrap.parentNode.removeChild(this.codeWrap);
    this.codeWrap = null;
    this.codeInputEl = null;
  }

  layout(gameSize) {
    const w = gameSize.width;
    const h = gameSize.height;
    this.cameras.resize(w, h);

    const minSide = Math.min(w, h);

    this.bg.clear();
    this.bg.fillStyle(0x0e3b2a, 1);
    this.bg.fillRect(0, 0, w, h);
    this.bg.fillStyle(0x125039, 0.55);
    this.bg.fillEllipse(w / 2, h * 0.42, minSide * 1.3, minSide * 1.3);
    this.bg.fillStyle(0x0a2e21, 0.35);
    this.bg.fillEllipse(w / 2, h * 0.42, minSide * 0.8, minSide * 0.8);

    const cardH = Phaser.Math.Clamp(minSide * 0.26, 100, 190);
    const scale = cardH / CARD_TEXTURE_H;
    const fanY = Math.min(h * 0.3, h * 0.5 - cardH * 0.4);
    const spread = cardH * 0.34;
    this.fan.forEach((img, i) => {
      img.setPosition(w / 2 + (i - 2) * spread, fanY + Math.abs(i - 2) * cardH * 0.04);
      img.setScale(scale);
    });

    const titleSize = Phaser.Math.Clamp(minSide * 0.125, 46, 88);
    this.title.setFontSize(titleSize);
    this.title.setPosition(w / 2, fanY + cardH * 0.84);

    const subY = this.title.y + titleSize * 0.72 + 26;
    this.subtitle.setFontSize(Phaser.Math.Clamp(minSide * 0.04, 12, 15));
    this.subtitle.setPosition(w / 2, subY);

    const soloY = subY + this.subtitle.height / 2 + 74;
    const createY = soloY + 68;
    const joinY = createY + 60;
    this.soloButton.setPosition(w / 2, soloY);
    this.createButton.setPosition(w / 2, createY);
    this.joinButton.setPosition(w / 2, joinY);

    if (!this.codeEntryOpen) {
      this.hint.setText(this.coarse ? 'Tap a mode to start' : 'Click a mode — Enter plays vs computer');
    }
    this.hint.setPosition(w / 2, Math.min(h - 22, joinY + 48));
  }
}
