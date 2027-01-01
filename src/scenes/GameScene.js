import { COLORS, COLOR_INT, cardTextureKey, colorsFor } from '../game/deck.js';
import {
  createGame,
  applyAction,
  applyLeave,
  aiAction,
  isPlayable,
  matchTargetOf,
  MATCH_TARGETS,
  hasPending
} from '../game/engine.js';
import {
  cleanName,
  loadDifficulty,
  loadPlayers,
  loadVoiceMuted,
  saveVoiceMuted,
  loadTarget,
  saveTarget
} from '../game/settings.js';
import { Room, makeRoomCode, MAX_PLAYERS } from '../net/room.js';
import { VoiceChat } from '../net/voice.js';
import { buildCardTextures, CARD_TEXTURE_W, CARD_TEXTURE_H } from '../art/cards.js';
import { buildEmojiTextures } from '../art/emoji.js';
import { Sfx } from '../audio/sfx.js';
import { haptic } from '../haptics.js';
import { registerIcons } from '../icons.js';
import { makeButton } from '../ui/button.js';

const FONT = '-apple-system, system-ui, sans-serif';
const TURN_MS = 10000;
const DOUBT_MS = 4000;
const CHAT_MAX = 60;
const REACTIONS = [
  { key: 'thumbs-up', emoji: 'emoji-thumbs-up' },
  { key: 'party', emoji: 'emoji-party' },
  { key: 'laugh', emoji: 'emoji-laugh' },
  { key: 'wow', emoji: 'emoji-wow' }
];

export class GameScene extends Phaser.Scene {
  constructor() {
    super('Game');
  }

  preload() {
    registerIcons(this, [
      'rotate-ccw',
      'log-out',
      'volume-2',
      'volume-x',
      'house',
      'message-circle',
      'pencil',
      'mic',
      'settings'
    ]);
  }

  init(data) {
    this.mode = data && data.mode ? data.mode : 'solo';
    this.gameMode = data && data.gameMode === 'flip' ? 'flip' : 'classic';
    this.code = data && data.code
      ? String(data.code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : '';
    this.myNameRaw = data && typeof data.name === 'string' ? data.name : '';
  }

  create() {
    if (!this.textures.exists('card-back-dark')) buildCardTextures(this);
    if (!this.textures.exists('emoji-thumbs-up')) buildEmojiTextures(this);

    this.coarse = window.matchMedia('(any-pointer: coarse)').matches;
    this.state = null;
    this.room = null;
    this.mySeat = -1;
    this.myId = 'me';
    this.rev = 0;
    this.selectedIndex = 0;
    this.colorIndex = 0;
    this.pickerOpen = false;
    this.pendingWildIndex = null;
    this.pendingAction = false;
    this.pendingTimer = null;
    this.helloSeated = false;
    this.helloEvent = null;
    this.botTimer = null;
    this.connecting = this.mode !== 'solo';
    this.connectionLabel = this.mode === 'solo' ? '' : 'Connecting…';
    this.prevStatus = '';
    this.prevTurn = -1;

    this.handImages = [];
    this.opponentViews = [];
    this.chipRects = [];
    this.pileScale = 0.4;
    this.pilePositions = { draw: { x: 0, y: 0 }, discard: { x: 0, y: 0 } };
    this.handMetrics = { cx: 0, margin: 0, handY: 0, handH: 100 };
    this.lobbyVisible = false;
    this.pickerVisible = false;
    this.endVisible = false;
    this.unoState = 'hidden';
    this.unoPulse = null;
    this.sfx = new Sfx(this);
    this.sfxPrev = null;
    this.leaving = false;
    this.animPrev = null;
    this.playAnim = null;
    this.playFlyer = null;
    this.playTween = null;
    this.lastPlayedFrom = null;
    this.flipAnim = false;
    this.flipTweens = [];
    this.flipBanner = null;
    this.flipBannerTimer = null;
    this.handDrag = null;
    this.turnDeadline = 0;
    this.turnKey = '';
    this.turnLeft = 0;
    this.lastTimerSecs = -1;
    this.doubtKey = '';
    this.doubtDeadline = 0;
    this.doubtFrozenMs = null;
    this.settingsOpen = false;
    this.settingsFrozenMs = null;
    this.settingsAnim = [];
    this.settingsBase = [];
    this.pillBaseLabel = '';
    this.pillBaseColor = '#ffd54a';
    this.maxPillW = 210;
    this.reactionsOpen = false;
    this.chatOpen = false;
    this.chatWrap = null;
    this.chatInput = null;
    this.chatDim = null;
    this.lastReactionAt = 0;
    this.voiceMuted = loadVoiceMuted();
    this.matchTarget = loadTarget();
    this.voice = null;
    this.voiceSeatsKey = '';

    this.pushGameHistory();
    this.buildScene();
    this.bindInput();
    this.timerTick = this.time.addEvent({
      delay: 200,
      loop: true,
      callback: () => {
        this.updateTurnTimer();
        this.updateDoubtWindow();
      }
    });
    this.setupMode();
  }

  // A history entry per screen, so the browser or Android back button returns
  // to the home screen instead of leaving the page.
  pushGameHistory() {
    try {
      if (!window.history || !window.history.pushState) return;
      if (window.history.state && window.history.state.screen === 'game') return;
      window.history.pushState({ screen: 'game' }, '', window.location.href);
    } catch (err) {
      /* ignore */
    }
  }

  // ---------- UNO Flip helpers ----------

  // Which face of the cards is showing ('light' or 'dark').
  side() {
    return this.state && this.state.mode === 'flip' && this.state.side === 'dark' ? 'dark' : 'light';
  }

  cardFaceKey(code) {
    return cardTextureKey(code, this.side());
  }

  backFaceKey() {
    return this.side() === 'dark' ? 'card-back-dark' : 'card-back';
  }

  palette() {
    return colorsFor(this.side());
  }

  pendingOn(state) {
    return hasPending(state);
  }

  // ---------- objects ----------

  buildScene() {
    this.bg = this.add.graphics().setDepth(0);
    this.tableGfx = this.add.graphics().setDepth(1);
    this.pileShadow = this.add.graphics().setDepth(8);
    this.colorRing = this.add.graphics().setDepth(9);
    this.chipsGfx = this.add.graphics().setDepth(38);

    this.drawImage = this.add
      .image(0, 0, 'card-back')
      .setDepth(10)
      .setInteractive({ useHandCursor: true });
    this.drawImage.on('pointerdown', () => this.onDraw());
    this.drawCaption = this.add
      .text(0, 0, 'Draw', { fontFamily: FONT, fontSize: '13px', fontStyle: '700', color: '#d7efe2' })
      .setOrigin(0.5)
      .setDepth(11);

    this.discardImage = this.add.image(0, 0, 'card-back').setDepth(12);

    this.pillGfx = this.add.graphics().setDepth(40);
    this.pillText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '14px', fontStyle: '700', color: '#fff7e0' })
      .setOrigin(0.5)
      .setDepth(41);
    this.topText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '12px', fontStyle: '700', color: '#bfe3d0' })
      .setOrigin(0, 0.5)
      .setDepth(41);

    this.topBtnBg = this.add.graphics().setDepth(42);
    this.topBtnIcon = this.add.image(0, 0, 'icon-rotate-ccw').setDepth(43).setScale(0.19);
    this.topBtnHit = this.add
      .rectangle(0, 0, 44, 44, 0, 0)
      .setDepth(44)
      .setInteractive({ useHandCursor: true });
    this.topBtnHit.on('pointerdown', () => this.onTopButton());

    this.homeBg = this.add.graphics().setDepth(42);
    this.homeIcon = this.add.image(0, 0, 'icon-house').setDepth(43).setScale(0.19);
    this.homeHit = this.add
      .rectangle(0, 0, 44, 44, 0, 0)
      .setDepth(44)
      .setInteractive({ useHandCursor: true });
    this.homeHit.on('pointerdown', () => this.goHome());

    this.reactBg = this.add.graphics().setDepth(42);
    this.reactIcon = this.add.image(0, 0, 'icon-message-circle').setDepth(43).setScale(0.19);
    this.reactHit = this.add
      .rectangle(0, 0, 44, 44, 0, 0)
      .setDepth(44)
      .setInteractive({ useHandCursor: true });
    this.reactHit.on('pointerdown', () => this.toggleReactions());

    this.reactionPanelBg = this.add.graphics().setDepth(51);
    this.reactionButtons = REACTIONS.map((def, i) => {
      const bg = this.add.graphics().setDepth(52);
      const icon = this.add.image(0, 0, def.emoji).setDepth(53).setScale(0.44);
      const hit = this.add
        .rectangle(0, 0, 48, 48, 0, 0)
        .setDepth(54)
        .setInteractive({ useHandCursor: true });
      hit.on('pointerdown', () => this.pickReaction(i));
      return { def, bg, icon, hit };
    });
    this.customButtonBg = this.add.graphics().setDepth(52);
    this.customButtonIcon = this.add.image(0, 0, 'icon-pencil').setDepth(53).setScale(0.22);
    this.customButtonHit = this.add
      .rectangle(0, 0, 48, 48, 0, 0)
      .setDepth(54)
      .setInteractive({ useHandCursor: true });
    this.customButtonHit.on('pointerdown', () => this.openChatInput());

    this.micBg = this.add.graphics().setDepth(52);
    this.micIcon = this.add.image(0, 0, 'icon-mic').setDepth(53).setScale(0.19);
    this.micText = this.add
      .text(0, 0, 'Talk', { fontFamily: FONT, fontSize: '13px', fontStyle: '800', color: '#fff7e0' })
      .setOrigin(0.5)
      .setDepth(53);
    this.micHit = this.add
      .rectangle(0, 0, 126, 42, 0, 0)
      .setDepth(54)
      .setInteractive({ useHandCursor: true });
    this.micHit.on('pointerdown', () => this.toggleMic());

    this.voiceBg = this.add.graphics().setDepth(52);
    this.voiceIcon = this.add
      .image(0, 0, this.voiceMuted ? 'icon-volume-x' : 'icon-volume-2')
      .setDepth(53)
      .setScale(0.18);
    this.voiceText = this.add
      .text(0, 0, this.voiceMuted ? 'Voice off' : 'Voice on', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: '800',
        color: '#fff7e0'
      })
      .setOrigin(0.5)
      .setDepth(53);
    this.voiceHit = this.add
      .rectangle(0, 0, 126, 42, 0, 0)
      .setDepth(54)
      .setInteractive({ useHandCursor: true });
    this.voiceHit.on('pointerdown', () => this.toggleVoice());

    this.reactionHitList = [
      ...this.reactionButtons.map((b) => b.hit),
      this.customButtonHit,
      this.micHit,
      this.voiceHit
    ];
    this.reactionItems = [
      this.reactionPanelBg,
      ...this.reactionButtons.flatMap((b) => [b.bg, b.icon, b.hit]),
      this.customButtonBg,
      this.customButtonIcon,
      this.customButtonHit,
      this.micBg,
      this.micIcon,
      this.micText,
      this.micHit,
      this.voiceBg,
      this.voiceIcon,
      this.voiceText,
      this.voiceHit
    ];
    this.reactionItems.forEach((item) => item.setVisible(false));

    this.muteBg = this.add.graphics().setDepth(42);
    this.muteIcon = this.add
      .image(0, 0, this.sfx.muted ? 'icon-volume-x' : 'icon-volume-2')
      .setDepth(43)
      .setScale(0.19);
    this.muteHit = this.add
      .rectangle(0, 0, 44, 44, 0, 0)
      .setDepth(44)
      .setInteractive({ useHandCursor: true });
    this.muteHit.on('pointerdown', () => this.toggleMute());

    this.gearBg = this.add.graphics().setDepth(42);
    this.gearIcon = this.add.image(0, 0, 'icon-settings').setDepth(43).setScale(0.19);
    this.gearHit = this.add
      .rectangle(0, 0, 44, 44, 0, 0)
      .setDepth(44)
      .setInteractive({ useHandCursor: true });
    this.gearHit.on('pointerdown', () => this.onGear());

    this.unoBg = this.add.graphics().setDepth(42);
    this.unoText = this.add
      .text(0, 0, 'UNO!', { fontFamily: FONT, fontSize: '19px', fontStyle: '800', color: '#14161c' })
      .setOrigin(0.5)
      .setDepth(43);
    this.unoHit = this.add
      .rectangle(0, 0, 136, 44, 0, 0)
      .setDepth(44)
      .setInteractive({ useHandCursor: true });
    this.unoHit.on('pointerdown', () => this.callUno());

    this.doubtBg = this.add.graphics().setDepth(42);
    this.doubtText = this.add
      .text(0, 0, 'Doubt!', { fontFamily: FONT, fontSize: '15px', fontStyle: '800', color: '#14161c' })
      .setOrigin(0.5)
      .setDepth(43);
    this.doubtHit = this.add
      .rectangle(0, 0, 88, 40, 0, 0)
      .setDepth(44)
      .setInteractive({ useHandCursor: true });
    this.doubtHit.on('pointerdown', () => this.onDoubt());
    this.doubtItems = [this.doubtBg, this.doubtText, this.doubtHit];
    this.doubtItems.forEach((item) => item.setVisible(false));

    this.myScoreText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '13px', fontStyle: '800', color: '#ffd54a' })
      .setOrigin(0, 0.5)
      .setDepth(42);

    this.messageText = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: '600',
        color: '#e9f5ee',
        align: 'center',
        wordWrap: { width: 300 }
      })
      .setOrigin(0.5)
      .setDepth(20);

    // lobby / waiting overlay
    this.lobbyDim = this.add.rectangle(0, 0, 100, 100, 0x000000, 0.55).setDepth(55).setInteractive();
    this.lobbyPanel = this.add.graphics().setDepth(56);
    this.lobbyTitle = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '26px', fontStyle: '800', color: '#ffd54a' })
      .setOrigin(0.5)
      .setDepth(59);
    this.lobbyInfo = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: '600',
        color: '#cfe3da',
        align: 'center',
        wordWrap: { width: 300 }
      })
      .setOrigin(0.5)
      .setDepth(59);
    this.lobbyPlayers = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '14px',
        fontStyle: '600',
        color: '#e9f5ee',
        align: 'center',
        lineSpacing: 3
      })
      .setOrigin(0.5)
      .setDepth(59);
    this.shareButton = makeButton(this, {
      width: 210,
      height: 46,
      label: 'Share invite link',
      fontSize: 15,
      depth: 58,
      onClick: () => this.shareLink()
    });
    this.startButton = makeButton(this, {
      width: 210,
      height: 48,
      label: 'Start game',
      fontSize: 17,
      depth: 58,
      onClick: () => this.hostStartGame()
    });
    this.leaveButton = makeButton(this, {
      width: 160,
      height: 38,
      label: 'Leave room',
      fontSize: 13,
      fill: 0x0b1f18,
      fillAlpha: 0.92,
      textColor: '#ffd7cf',
      stroke: 0xffffff,
      strokeAlpha: 0.35,
      radius: 14,
      depth: 58,
      onClick: () => this.goHome()
    });

    // match target picker (host only, in the lobby)
    this.targetLabel = this.add
      .text(0, 0, 'Match target', { fontFamily: FONT, fontSize: '12px', fontStyle: '700', color: '#9fb3c2' })
      .setOrigin(0.5)
      .setDepth(59);
    this.targetPills = MATCH_TARGETS.map((value) => {
      const rect = this.add
        .rectangle(0, 0, 56, 30, 0x0b1f18, 0.92)
        .setStrokeStyle(1.5, 0xffffff, 0.25)
        .setDepth(58)
        .setInteractive({ useHandCursor: true });
      rect.on('pointerdown', () => this.setLobbyTarget(value));
      const text = this.add
        .text(0, 0, String(value), { fontFamily: FONT, fontSize: '14px', fontStyle: '800', color: '#fff7e0' })
        .setOrigin(0.5)
        .setDepth(59);
      return { value, rect, text };
    });
    this.targetItems = [this.targetLabel, ...this.targetPills.flatMap((p) => [p.rect, p.text])];
    this.targetItems.forEach((item) => item.setVisible(false));

    // color picker
    this.pickDim = this.add.rectangle(0, 0, 100, 100, 0x000000, 0.6).setDepth(55).setInteractive();
    this.pickDim.on('pointerdown', () => this.closeColorPicker());
    this.pickPanel = this.add.graphics().setDepth(56);
    this.pickTitle = this.add
      .text(0, 0, 'Choose a color', { fontFamily: FONT, fontSize: '20px', fontStyle: '800', color: '#fff7e0' })
      .setOrigin(0.5)
      .setDepth(59);
    this.pickHint = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '12px', fontStyle: '600', color: '#b9c8d6' })
      .setOrigin(0.5)
      .setDepth(59);
    this.colorButtons = Array.from({ length: 4 }, () => {
      const rect = this.add
        .rectangle(0, 0, 62, 62, 0xffffff)
        .setDepth(58)
        .setInteractive({ useHandCursor: true });
      rect.on('pointerdown', () => this.chooseColor(this.palette()[this.colorButtons.indexOf(rect)]));
      return rect;
    });

    // end-of-round overlay
    this.endDim = this.add.rectangle(0, 0, 100, 100, 0x000000, 0.62).setDepth(55).setInteractive();
    this.endPanel = this.add.graphics().setDepth(56);
    this.endTitle = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '30px', fontStyle: '800', color: '#ffd54a' })
      .setOrigin(0.5)
      .setDepth(59);
    this.endSub = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '15px',
        fontStyle: '500',
        color: '#dbe7f0',
        align: 'center',
        wordWrap: { width: 260 }
      })
      .setOrigin(0.5)
      .setDepth(59);
    this.endHint = this.add
      .text(0, 0, '', {
        fontFamily: FONT,
        fontSize: '12px',
        fontStyle: '600',
        color: '#9fb3c2',
        align: 'center',
        wordWrap: { width: 270 }
      })
      .setOrigin(0.5)
      .setDepth(59);
    this.playAgainButton = makeButton(this, {
      width: 200,
      height: 50,
      label: 'Play again',
      fontSize: 17,
      depth: 58,
      onClick: () => this.again()
    });
    this.scoreButton = makeButton(this, {
      width: 164,
      height: 40,
      label: 'Scoreboard',
      fontSize: 13,
      fill: 0x0b1f18,
      fillAlpha: 0.92,
      textColor: '#fff7e0',
      stroke: 0xf2c11b,
      strokeAlpha: 0.6,
      radius: 14,
      depth: 58,
      onClick: () => this.openScoreboard()
    });
    this.lobbyButton = makeButton(this, {
      width: 138,
      height: 42,
      label: 'Back to lobby',
      fontSize: 13,
      fill: 0x0b1f18,
      fillAlpha: 0.92,
      textColor: '#fff7e0',
      stroke: 0xffffff,
      strokeAlpha: 0.4,
      depth: 58,
      onClick: () => this.hostBackToLobby()
    });
    this.endHomeButton = makeButton(this, {
      width: 126,
      height: 40,
      label: 'Home',
      fontSize: 13,
      fill: 0x0b1f18,
      fillAlpha: 0.92,
      textColor: '#fff7e0',
      stroke: 0xffffff,
      strokeAlpha: 0.4,
      radius: 14,
      depth: 58,
      onClick: () => this.goHome()
    });

    this.lobbyItems = [this.lobbyDim, this.lobbyPanel, this.lobbyTitle, this.lobbyInfo, this.lobbyPlayers];
    this.pickerItems = [this.pickDim, this.pickPanel, this.pickTitle, this.pickHint, ...this.colorButtons];
    this.endItems = [this.endDim, this.endPanel, this.endTitle, this.endSub, this.endHint];

    // scoreboard overlay (full screen)
    this.scoreDim = this.add.rectangle(0, 0, 100, 100, 0x000000, 0.9).setDepth(61).setInteractive();
    this.scoreDim.on('pointerdown', () => this.closeScoreboard());
    this.scorePanel = this.add.graphics().setDepth(62);
    this.scoreGfx = this.add.graphics().setDepth(63);
    this.scoreTitle = this.add
      .text(0, 0, 'Scores', {
        fontFamily: FONT,
        fontSize: '30px',
        fontStyle: '800',
        color: '#ffd54a'
      })
      .setOrigin(0.5)
      .setDepth(65);
    this.scoreTarget = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '12px', fontStyle: '700', color: '#9fb3c2' })
      .setOrigin(1, 0.5)
      .setDepth(65);
    this.scoreCloseButton = makeButton(this, {
      width: 170,
      height: 46,
      label: 'Close',
      fontSize: 16,
      depth: 66,
      onClick: () => this.closeScoreboard()
    });
    // settings sheet
    this.setDim = this.add.rectangle(0, 0, 100, 100, 0x000000, 0.62).setDepth(68).setInteractive();
    this.setDim.on('pointerdown', () => this.closeSettings());
    this.setPanel = this.add.graphics().setDepth(69);
    this.setTitle = this.add
      .text(0, 0, 'Settings', { fontFamily: FONT, fontSize: '24px', fontStyle: '800', color: '#ffd54a' })
      .setOrigin(0.5)
      .setDepth(71);
    this.setModeText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '13px', fontStyle: '600', color: '#9fb3c2' })
      .setOrigin(0.5)
      .setDepth(71);
    this.setTargetText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '13px', fontStyle: '600', color: '#9fb3c2' })
      .setOrigin(0.5)
      .setDepth(71);
    this.setRoundText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '13px', fontStyle: '600', color: '#9fb3c2' })
      .setOrigin(0.5)
      .setDepth(71);
    this.setSoundBg = this.add.graphics().setDepth(71);
    this.setSoundText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '15px', fontStyle: '800', color: '#fff7e0' })
      .setOrigin(0.5)
      .setDepth(72);
    this.setSoundLabel = this.add
      .text(0, 0, 'Sound effects', { fontFamily: FONT, fontSize: '13px', fontStyle: '600', color: '#9fb3c2' })
      .setOrigin(0.5)
      .setDepth(71);
    this.setSoundHit = this.add
      .rectangle(0, 0, 196, 50, 0, 0)
      .setDepth(73)
      .setInteractive({ useHandCursor: true });
    this.setSoundHit.on('pointerdown', () => {
      if (!this.settingsOpen) return;
      haptic('tick');
      this.toggleMute();
      this.updateSettingsUi();
    });
    this.setVoiceBg = this.add.graphics().setDepth(71);
    this.setVoiceText = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '15px', fontStyle: '800', color: '#fff7e0' })
      .setOrigin(0.5)
      .setDepth(72);
    this.setVoiceLabel = this.add
      .text(0, 0, 'Voice playback', { fontFamily: FONT, fontSize: '13px', fontStyle: '600', color: '#9fb3c2' })
      .setOrigin(0.5)
      .setDepth(71);
    this.setVoiceHit = this.add
      .rectangle(0, 0, 196, 50, 0, 0)
      .setDepth(73)
      .setInteractive({ useHandCursor: true });
    this.setVoiceHit.on('pointerdown', () => {
      if (!this.settingsOpen) return;
      haptic('tick');
      this.toggleVoice();
      this.updateSettingsUi();
    });
    this.setCloseButton = makeButton(this, {
      width: 190,
      height: 46,
      label: 'Close',
      fontSize: 16,
      depth: 74,
      onClick: () => this.closeSettings()
    });
    this.setLeaveButton = makeButton(this, {
      width: 190,
      height: 40,
      label: 'Leave room',
      fontSize: 14,
      fill: 0x3a1512,
      fillAlpha: 0.92,
      textColor: '#ffd7cf',
      stroke: 0xff9b8a,
      strokeAlpha: 0.35,
      radius: 14,
      depth: 74,
      onClick: () => this.goHome()
    });
    this.settingsItems = [
      this.setDim,
      this.setPanel,
      this.setTitle,
      this.setModeText,
      this.setTargetText,
      this.setRoundText,
      this.setSoundBg,
      this.setSoundText,
      this.setSoundLabel,
      this.setSoundHit,
      this.setVoiceBg,
      this.setVoiceText,
      this.setVoiceLabel,
      this.setVoiceHit
    ];
    [...this.settingsItems, this.setCloseButton.bg, this.setCloseButton.text, this.setCloseButton.hit, this.setLeaveButton.bg, this.setLeaveButton.text, this.setLeaveButton.hit].forEach(
      (item) => item.setVisible(false)
    );
    if (this.setDim.input) this.setDim.input.enabled = false;

    this.scoreItems = [this.scoreDim, this.scorePanel, this.scoreGfx, this.scoreTitle, this.scoreTarget];
    this.scoreTexts = [];
    this.scoreVisible = false;
    [...this.scoreItems, this.scoreCloseButton.bg, this.scoreCloseButton.text, this.scoreCloseButton.hit].forEach(
      (item) => item.setVisible(false)
    );
  }

  bindInput() {
    const kb = this.input.keyboard;
    kb.on('keydown-LEFT', () => this.moveSelection(-1));
    kb.on('keydown-A', () => this.moveSelection(-1));
    kb.on('keydown-RIGHT', () => this.moveSelection(1));
    kb.on('keydown-D', () => this.moveSelection(1));
    kb.on('keydown-UP', () => this.keyDraw());
    kb.on('keydown-W', () => this.keyDraw());
    kb.on('keydown-DOWN', () => this.keySecondary());
    kb.on('keydown-S', () => this.keySecondary());
    kb.on('keydown-SPACE', () => this.keyPrimary());
    kb.on('keydown-ENTER', () => this.keyPrimary());
    kb.on('keydown-R', () => {
      if (this.state && this.state.status === 'over') this.again();
    });
    kb.on('keydown-U', () => this.callUno());
    kb.on('keydown-ESC', () => this.onBack());
    kb.on('keydown', (event) => {
      if (event.key && event.key.length === 1 && event.key >= '1' && event.key <= '9') {
        this.keyNumber(Number(event.key));
      }
    });

    this.onPointerMove = (pointer) => this.onHandMove(pointer);
    this.onPointerUp = (pointer) => this.onHandUp(pointer);
    this.input.on('pointermove', this.onPointerMove);
    this.input.on('pointerup', this.onPointerUp);
    this.input.on('pointerupoutside', this.onPointerUp);

    this.scale.on('resize', this.onResize, this);
    this.onPopState = () => this.handlePopState();
    window.addEventListener('popstate', this.onPopState);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.onResize, this);
      window.removeEventListener('popstate', this.onPopState);
      this.input.off('pointermove', this.onPointerMove);
      this.input.off('pointerup', this.onPointerUp);
      this.input.off('pointerupoutside', this.onPointerUp);
      this.handDrag = null;
      if (this.timerTick) {
        this.timerTick.remove();
        this.timerTick = null;
      }
      if (this.botTimer) {
        this.botTimer.remove();
        this.botTimer = null;
      }
      if (this.pendingTimer) {
        this.pendingTimer.remove();
        this.pendingTimer = null;
      }
      if (this.helloEvent) {
        this.helloEvent.remove();
        this.helloEvent = null;
      }
      if (this.voice) {
        const voice = this.voice;
        this.voice = null;
        voice.destroy();
      }
      if (this.room) {
        const room = this.room;
        this.room = null;
        room.close(false);
      }
      if (this.chatWrap && this.chatWrap.parentNode) this.chatWrap.parentNode.removeChild(this.chatWrap);
      this.chatWrap = null;
      this.chatOpen = false;
      if (this.input.keyboard) this.input.keyboard.enabled = true;
    });
  }

  onResize(size) {
    this.relayout(size);
  }

  // ---------- modes ----------

  setupMode() {
    if (this.mode === 'solo') {
      this.myId = 'me';
      this.startSoloAgain();
      return;
    }

    if (!this.code) this.code = makeRoomCode();
    try {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}#room=${this.code}`
      );
    } catch (err) {
      /* ignore */
    }

    this.room = new Room(this.code);
    this.myId = this.room.id;
    this.room.onReact((from, payload) => this.onRemoteReaction(from, payload));
    this.room.onLeave((from) => this.onRemoteLeave(from));
    this.room.onHello((from, name) => this.onGuestHello(from, name));
    this.room.onAction((from, action) => this.onGuestAction(from, action));
    this.voice = new VoiceChat(this.room, this.myId, {
      muted: this.voiceMuted,
      onChange: () => this.onVoiceChange()
    });
    this.connecting = true;
    this.connectionLabel = 'Connecting…';

    this.room.onStatus((status) => {
      if (status === 'online') {
        this.connecting = false;
        this.connectionLabel = '';
        if (this.mode === 'host') {
          if (!this.state) this.openLobby();
          else this.publishState();
        } else if (!this.helloSeated) {
          this.sendHello();
        }
        this.render();
      } else if (status === 'offline') {
        this.connectionLabel = 'Reconnecting…';
        this.render();
      } else {
        this.connectionLabel = 'Connecting…';
        this.render();
      }
    });

    if (this.mode === 'host') {
      this.mySeat = 0;
      this.openLobby();
      this.room.connect().catch(() => {
        this.connectionLabel = 'Still connecting — check the internet.';
        this.render();
      });
      return;
    }

    // guest
    this.mySeat = -1;
    this.room.onState((state) => this.onGuestState(state));
    this.room.connect().then(() => {
      this.sendHello();
    }).catch(() => {
      this.connectionLabel = 'Still connecting — check the internet.';
      this.render();
    });
    this.helloEvent = this.time.addEvent({
      delay: 2500,
      loop: true,
      callback: () => {
        if (!this.helloSeated && this.room) this.sendHello();
      }
    });
    this.render();
  }

  sendHello() {
    if (!this.room || this.mode !== 'guest') return;
    this.room.sendHello(cleanName(this.myNameRaw, 'Guest'));
  }

  openLobby() {
    const seats = this.state && Array.isArray(this.state.seats) && this.state.seats.length
      ? this.state.seats.filter((s) => !s.left).map((s) => ({ id: s.id, name: s.name }))
      : [{ id: this.myId, name: cleanName(this.myNameRaw, 'Host') }];
    if (!seats.length) seats.push({ id: this.myId, name: cleanName(this.myNameRaw, 'Host') });
    if (this.state && MATCH_TARGETS.includes(this.state.matchTarget)) {
      this.matchTarget = this.state.matchTarget;
    } else if (!MATCH_TARGETS.includes(this.matchTarget)) {
      this.matchTarget = loadTarget();
    }
    this.state = {
      status: 'lobby',
      host: this.myId,
      code: this.code,
      seats,
      matchTarget: this.matchTarget,
      mode: (this.state && this.state.mode) || this.gameMode,
      hands: [],
      deck: [],
      discard: [],
      color: '',
      turn: -1,
      dir: 1,
      drawn: null,
      winner: null,
      rematch: [],
      roundHistory: [],
      log: ''
    };
    this.mySeat = seats.findIndex((s) => s.id === this.myId);
    this.publishState();
    this.render();
  }

  publishState() {
    if (this.mode !== 'host' || !this.room || !this.state) return;
    this.state.rev = ++this.rev;
    this.state.host = this.myId;
    this.state.code = this.code;
    this.room.publishState(this.state);
  }

  setLobbyTarget(points) {
    if (this.mode !== 'host' || !this.state || this.state.status !== 'lobby') return;
    if (!MATCH_TARGETS.includes(points) || points === this.matchTarget) return;
    this.matchTarget = points;
    saveTarget(points);
    this.state.matchTarget = points;
    haptic('tick');
    this.publishState();
    this.render();
  }

  onGuestHello(from, name) {
    if (this.mode !== 'host' || !this.state) return;
    const seats = this.state.seats || [];
    const existing = seats.findIndex((s) => s.id === from);
    if (existing >= 0) {
      const seat = seats[existing];
      if (seat.left && this.state.status === 'playing') {
        // A player who left earlier came back: seat them again with a fresh hand.
        seat.left = false;
        const hand = Array.isArray(this.state.hands) ? this.state.hands[existing] : null;
        if (hand && hand.length === 0 && Array.isArray(this.state.deck)) {
          for (let i = 0; i < 7; i++) {
            const card = this.state.deck.pop();
            if (card) hand.push(card);
          }
        }
        if (this.state.leftEnd && this.state.status === 'over') {
          this.state.status = 'playing';
          this.state.winner = null;
          this.state.matchWinner = null;
          this.state.leftEnd = false;
          if (!this.state.seats[this.state.turn] || this.state.seats[this.state.turn].left) {
            this.state.turn = existing;
          }
        }
        this.state.updated = Date.now();
        this.publishState();
        this.render();
        return;
      }
      this.publishState();
      return;
    }
    if (this.state.status === 'lobby' && seats.length < MAX_PLAYERS) {
      let label = cleanName(name, `Guest ${seats.length + 1}`);
      if (seats.some((s) => s.name.toLowerCase() === label.toLowerCase())) {
        label = `${label} ${seats.length + 1}`.slice(0, 14);
      }
      seats.push({ id: from, name: label });
      this.publishState();
      this.render();
      return;
    }
    // Not joinable right now: send the current table anyway so the guest sees
    // the lobby or the running game instead of waiting forever.
    this.publishState();
  }

  onGuestAction(from, action) {
    if (this.mode !== 'host' || !this.state || !action) return;
    const seats = this.state.seats || [];
    const seat = seats.findIndex((s) => s.id === from);
    if (seat < 0 || seats[seat].left) return;
    if (action.type === 'rematch') {
      if (this.state.status !== 'over') return;
      this.toggleRematch(from);
      return;
    }
    if (this.state.status !== 'playing') return;
    applyAction(this.state, seat, action);
    this.publishState();
    this.render();
  }

  // ---------- rematch ready-up in online rooms ----------

  activeSeats() {
    const seats = this.state && Array.isArray(this.state.seats) ? this.state.seats : [];
    return seats.filter((s) => !s.left);
  }

  readyIds() {
    return this.state && Array.isArray(this.state.rematch) ? this.state.rematch : [];
  }

  isRematchPhase() {
    const state = this.state;
    if (!state || state.status !== 'over' || this.mode === 'solo') return false;
    const matchOver = state.matchWinner !== null && state.matchWinner !== undefined;
    return matchOver && this.activeSeats().length >= 2;
  }

  allRematchReady() {
    const active = this.activeSeats();
    const ready = this.readyIds();
    return active.length >= 2 && active.every((s) => ready.includes(s.id));
  }

  toggleRematch(id) {
    if (this.mode !== 'host' || !this.state) return;
    if (!Array.isArray(this.state.rematch)) this.state.rematch = [];
    const i = this.state.rematch.indexOf(id);
    if (i >= 0) this.state.rematch.splice(i, 1);
    else this.state.rematch.push(id);
    haptic('tick');
    this.publishState();
    this.render();
  }

  onRematch() {
    const state = this.state;
    if (this.mode === 'solo' || !state || state.status !== 'over') return;
    if (this.mode === 'host') {
      if (this.allRematchReady()) {
        haptic('cardPlay');
        this.hostStartGame();
      } else {
        this.toggleRematch(this.myId);
      }
      return;
    }
    // Guest: ask the host to mark this seat ready.
    const now = Date.now();
    if (this.rematchSentAt && now - this.rematchSentAt < 600) return;
    this.rematchSentAt = now;
    haptic('tick');
    if (this.room) this.room.sendAction({ type: 'rematch' });
  }

  onGuestState(state) {
    if (this.mode !== 'guest') return;
    if (!state || !Array.isArray(state.seats)) return;
    if (typeof state.rev === 'number' && state.rev < this.rev) return;
    if (typeof state.rev === 'number') this.rev = state.rev;
    this.connecting = false;
    this.connectionLabel = '';
    this.pendingAction = false;
    if (this.pendingTimer) {
      this.pendingTimer.remove();
      this.pendingTimer = null;
    }
    this.state = state;
    const seat = state.seats.findIndex((s) => s.id === this.myId);
    if (seat >= 0) {
      this.mySeat = seat;
      this.helloSeated = true;
    } else {
      this.mySeat = -1;
      this.pickerOpen = false;
      this.pendingWildIndex = null;
    }
    if (state.status === 'lobby') {
      this.pickerOpen = false;
      this.pendingWildIndex = null;
    }
    this.render();
  }

  onRemoteLeave(from) {
    if (this.mode === 'solo' || !this.state) return;
    const seats = this.state.seats || [];
    const seat = seats.findIndex((s) => s.id === from);
    if (seat < 0) return;

    if (this.mode === 'host') {
      if (this.state.status === 'lobby') {
        seats.splice(seat, 1);
        if (seat < this.mySeat) this.mySeat -= 1;
        this.state.updated = Date.now();
        this.publishState();
        this.render();
        return;
      }
      applyLeave(this.state, seat);
      this.publishState();
      this.render();
      return;
    }

    // Guest: the host is the authority unless the host is the one who left.
    if (from !== this.state.host) {
      if (!seats[seat].left) {
        applyLeave(this.state, seat);
        this.render();
      }
      return;
    }

    // The host walked out: the remaining player with the lowest id takes the
    // room over so play can go on.
    const nextHost = seats
      .map((s, i) => ({ id: s.id, i, left: !!s.left }))
      .filter((s) => !s.left && s.i !== seat)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
    if (!nextHost) return;

    if (nextHost.id === this.myId) {
      this.mode = 'host';
      applyLeave(this.state, seat);
      this.state.host = this.myId;
      this.state.code = this.code;
      this.matchTarget = matchTargetOf(this.state);
      this.publishState();
      this.render();
      return;
    }

    applyLeave(this.state, seat);
    this.state.log = 'The host left — a new host is taking over.';
    this.render();
  }

  hostStartGame() {
    if (this.mode !== 'host' || !this.state) return;
    const seats = this.state.seats || [];
    const active = seats.filter((s) => !s.left);
    if (active.length < 2) {
      this.openLobby();
      return;
    }
    const previous = this.state;
    // Players who left keep their seat (and score) in place but are skipped.
    this.state = createGame(
      seats.map((s) => ({ id: s.id, name: s.name, left: !!s.left })),
      previous
    );
    this.mySeat = this.state.seats.findIndex((s) => s.id === this.myId);
    this.selectedIndex = 0;
    this.pickerOpen = false;
    this.pendingWildIndex = null;
    haptic('cardPlay');
    this.afterStateChange();
  }

  hostBackToLobby() {
    if (this.mode !== 'host' || !this.state) return;
    haptic('tick');
    this.openLobby();
  }

  soloSeats() {
    const level = loadDifficulty();
    const seats = [{ id: 'me', name: 'You' }];
    if (loadPlayers() >= 3) {
      seats.push({ id: 'bot1', name: 'Bot 1', bot: true, level });
      seats.push({ id: 'bot2', name: 'Bot 2', bot: true, level });
    } else {
      seats.push({ id: 'bot', name: 'Bot', bot: true, level });
    }
    return seats;
  }

  startSoloAgain() {
    const previous = this.state;
    const seats = this.state && Array.isArray(this.state.seats) && this.state.seats.length
      ? this.state.seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot, level: s.level }))
      : this.soloSeats();
    this.state = createGame(seats, previous, previous && previous.mode ? previous.mode : this.gameMode);
    this.mySeat = 0;
    this.selectedIndex = 0;
    this.pickerOpen = false;
    this.pendingWildIndex = null;
    this.afterStateChange();
  }

  again() {
    if (this.mode === 'solo') {
      haptic('cardPlay');
      this.startSoloAgain();
    } else if (this.mode === 'host') {
      if (this.isRematchPhase()) {
        if (this.allRematchReady()) {
          haptic('cardPlay');
          this.hostStartGame();
        } else {
          this.toggleRematch(this.myId);
        }
      } else {
        this.hostStartGame();
      }
    } else if (this.isRematchPhase()) {
      this.onRematch();
    }
  }

  leaveToMenu() {
    const room = this.room;
    this.room = null;
    if (room) {
      if (this.mode !== 'solo') room.sendLeave();
      room.close(this.mode === 'host');
    }
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch (err) {
      /* ignore */
    }
    this.scene.start('Boot');
  }

  onTopButton() {
    if (this.mode === 'solo') {
      haptic('cardPlay');
      this.startSoloAgain();
    } else {
      this.goHome();
    }
  }

  onBack() {
    if (this.settingsOpen) {
      this.closeSettings();
      return;
    }
    if (this.scoreVisible) {
      this.closeScoreboard();
      return;
    }
    if (this.pickerOpen) {
      this.closeColorPicker();
      return;
    }
    this.goHome();
  }

  openScoreboard() {
    if (!this.state || this.scoreVisible) return;
    this.scoreVisible = true;
    haptic('tick');
    this.render();
  }

  closeScoreboard() {
    if (!this.scoreVisible) return;
    this.scoreVisible = false;
    haptic('tick');
    this.render();
  }

  // ---------- in-game settings sheet ----------

  onGear() {
    if (this.settingsOpen) this.closeSettings();
    else this.openSettings();
  }

  openSettings() {
    if (this.settingsOpen) return;
    if (this.lobbyVisible || !this.state) return;
    this.settingsOpen = true;
    this.settingsFrozenMs = null;
    this.doubtFrozenMs = this.doubtKey ? Math.max(0, this.doubtDeadline - Date.now()) : null;
    if (this.botTimer) {
      this.botTimer.remove();
      this.botTimer = null;
    }
    haptic('tick');
    this.render();
    this.slideSettingsIn();
  }

  closeSettings() {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    for (const tw of this.settingsAnim) {
      try {
        tw.stop();
      } catch (err) {
        /* ignore */
      }
    }
    this.settingsAnim = [];
    haptic('tick');
    this.render();
  }

  // The panel rises from the bottom of the screen when the sheet opens.
  slideSettingsIn() {
    if (!this.settingsOpen || !this.settingsBase.length) return;
    const h = this.scale.gameSize.height;
    const offset = Math.max(160, h * 0.5);
    for (const entry of this.settingsBase) {
      const obj = entry.obj;
      obj.setPosition(entry.x, entry.y + offset);
      obj.setAlpha(0);
      const tw = this.tweens.add({
        targets: obj,
        y: entry.y,
        alpha: entry.alpha,
        duration: 280,
        ease: 'Back.easeOut'
      });
      this.settingsAnim.push(tw);
    }
  }

  // Keeps the settings sheet's text, switches and layout current; called from
  // relayout and after a switch changes.
  updateSettingsUi() {
    const show = this.settingsOpen;
    if (!show) return;
    const w = this.scale.gameSize.width;
    const h = this.scale.gameSize.height;
    const cx = w / 2;
    const state = this.state;
    const pw = Math.min(w * 0.88, 360);
    const ph = Math.min(h * 0.9, 430);
    const top = h / 2 - ph / 2;

    this.settingsBase = [];
    const base = (obj, x, y) => {
      obj.setPosition(x, y);
      this.settingsBase.push({ obj, x, y, alpha: 1 });
    };

    this.setDim.setPosition(cx, h / 2).setScale(w / 100, h / 100);

    this.setPanel.clear();
    this.setPanel.setPosition(cx, top);
    this.setPanel.fillStyle(0x13202b, 0.99);
    this.setPanel.fillRoundedRect(-pw / 2, 0, pw, ph, 26);
    this.setPanel.lineStyle(2, 0xffffff, 0.16);
    this.setPanel.strokeRoundedRect(-pw / 2, 0, pw, ph, 26);
    this.settingsBase.push({ obj: this.setPanel, x: cx, y: top, alpha: 1 });

    base(this.setTitle, cx, top + 36);
    const modeText = state && state.mode === 'flip' ? 'UNO Flip' : 'UNO';
    const target = state ? matchTargetOf(state) : 100;
    const round = state && state.round ? state.round : 1;
    this.setModeText.setText(`Mode: ${modeText}`);
    this.setTargetText.setText(`Match target: ${target} points`);
    this.setRoundText.setText(`Round: ${round}`);
    base(this.setModeText, cx, top + 72);
    base(this.setTargetText, cx, top + 96);
    base(this.setRoundText, cx, top + 120);

    const soundOn = !this.sfx.muted;
    const voiceOn = !this.voiceMuted;
    const switchY1 = top + 178;
    const switchY2 = top + 254;
    this.drawSettingSwitch(this.setSoundBg, this.setSoundText, cx, switchY1, soundOn);
    this.drawSettingSwitch(this.setVoiceBg, this.setVoiceText, cx, switchY2, voiceOn);
    this.settingsBase.push({ obj: this.setSoundBg, x: cx, y: switchY1, alpha: 1 });
    this.settingsBase.push({ obj: this.setVoiceBg, x: cx, y: switchY2, alpha: 1 });
    base(this.setSoundText, cx + (soundOn ? -14 : 14), switchY1);
    base(this.setSoundLabel, cx, switchY1 + 32);
    base(this.setVoiceText, cx + (voiceOn ? -14 : 14), switchY2);
    base(this.setVoiceLabel, cx, switchY2 + 32);
    this.setSoundHit.setPosition(cx, switchY1);
    this.setVoiceHit.setPosition(cx, switchY2);
    this.settingsBase.push({ obj: this.setSoundHit, x: cx, y: switchY1, alpha: 1 });
    this.settingsBase.push({ obj: this.setVoiceHit, x: cx, y: switchY2, alpha: 1 });

    const closeY = top + ph - 112;
    const leaveY = top + ph - 56;
    this.setCloseButton.setPosition(cx, closeY);
    this.setLeaveButton.setPosition(cx, leaveY);
    this.settingsBase.push({ obj: this.setCloseButton.bg, x: cx, y: closeY, alpha: 1 });
    this.settingsBase.push({ obj: this.setCloseButton.text, x: cx, y: this.setCloseButton.text.y, alpha: 1 });
    this.settingsBase.push({ obj: this.setCloseButton.hit, x: cx, y: closeY, alpha: 1 });
    this.settingsBase.push({ obj: this.setLeaveButton.bg, x: cx, y: leaveY, alpha: 1 });
    this.settingsBase.push({ obj: this.setLeaveButton.text, x: cx, y: this.setLeaveButton.text.y, alpha: 1 });
    this.settingsBase.push({ obj: this.setLeaveButton.hit, x: cx, y: leaveY, alpha: 1 });
  }

  drawSettingSwitch(gfx, text, cx, y, on) {
    const w = 190;
    const h = 44;
    gfx.clear();
    gfx.setPosition(cx, y);
    gfx.fillStyle(0x000000, 0.28);
    gfx.fillRoundedRect(-w / 2, -h / 2 + 4, w, h, h / 2);
    gfx.fillStyle(on ? 0x2fa257 : 0x0b1f18, 0.96);
    gfx.fillRoundedRect(-w / 2, -h / 2, w, h, h / 2);
    gfx.lineStyle(1.5, 0xffffff, on ? 0.5 : 0.25);
    gfx.strokeRoundedRect(-w / 2, -h / 2, w, h, h / 2);
    gfx.fillStyle(0xf8f6f0, 1);
    gfx.fillCircle(on ? w / 2 - 24 : -w / 2 + 24, 0, 16);
    text.setText(on ? 'On' : 'Off').setColor(on ? '#ffffff' : '#b9c8d6');
  }

  closeColorPicker() {
    if (!this.pickerOpen) return;
    this.pickerOpen = false;
    this.pendingWildIndex = null;
    haptic('tick');
    this.render();
  }

  handlePopState() {
    if (this.pickerOpen) {
      this.closeColorPicker();
      this.pushGameHistory();
      return;
    }
    this.leaving = false;
    this.leaveToMenu();
  }

  // Back to the home screen: steps back through the history entry pushed for
  // the game screen, falling back to a direct jump when there is none.
  goHome() {
    if (this.leaving) return;
    if (this.pickerOpen) {
      this.closeColorPicker();
      return;
    }
    this.leaving = true;
    let backed = false;
    try {
      if (window.history && window.history.state && window.history.state.screen === 'game') {
        window.history.back();
        backed = true;
      }
    } catch (err) {
      backed = false;
    }
    if (!backed) {
      this.leaving = false;
      this.leaveToMenu();
      return;
    }
    this.time.delayedCall(300, () => {
      if (this.leaving) {
        this.leaving = false;
        this.leaveToMenu();
      }
    });
  }

  shareLink() {
    // Inside FreeMilk's private preview only this device can open the page, so
    // invite links point at the public GitHub Pages copy instead.
    const preview = /--preview\.freemilk\.app$/i.test(window.location.hostname);
    const base = preview
      ? 'https://unowebgame.github.io/'
      : `${window.location.origin}${window.location.pathname}`;
    const link = `${base}?room=${this.code}`;
    if (navigator.share) {
      try {
        navigator.share({
          title: `UNO — room ${this.code}`,
          text: `Join my UNO game! Room code: ${this.code}`,
          url: link
        }).catch(() => {});
        return;
      } catch (err) {
        /* try clipboard below */
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(() => {
        this.shareButton.setLabel('Link copied!');
      }).catch(() => {});
    }
  }

  // ---------- rendering ----------

  render() {
    this.rebuildDynamic();
    this.applyOverlays();
    this.updateHud();
    this.relayout();
    this.syncVoicePeers();
    this.updateVoiceIndicators();
    this.updateUnoPulse();
    this.updateAnimations();

    const state = this.state;
    const status = state ? state.status : 'none';
    if (status === 'over' && this.prevStatus !== 'over') {
      const won = state.winner === this.mySeat;
      haptic(won ? 'win' : 'lose');
      if (won) this.sfx.fanfare();
      else this.sfx.thud();
    }
    if (status === 'playing' && state.turn === this.mySeat && this.prevTurn !== this.mySeat) {
      haptic('myTurn');
      this.sfx.chime();
    }
    this.updateSounds();
    this.prevStatus = status;
    this.prevTurn = state && status === 'playing' ? state.turn : -1;
    this.updateTurnTimer();
    this.scheduleBot();
  }

  rebuildDynamic() {
    this.cancelFlipAnim();
    for (const img of this.handImages) img.destroy();
    this.handImages = [];
    for (const view of this.opponentViews) {
      view.name.destroy();
      view.count.destroy();
      view.score.destroy();
      view.card.destroy();
      view.micIcon.destroy();
    }
    this.opponentViews = [];

    const state = this.state;
    if (!state || state.status === 'lobby' || !Array.isArray(state.hands)) return;

    if (this.mySeat >= 0 && state.hands[this.mySeat]) {
      const hand = state.hands[this.mySeat];
      if (this.selectedIndex >= hand.length) this.selectedIndex = Math.max(0, hand.length - 1);
      this.handImages = hand.map((code, index) => {
        const img = this.add.image(0, 0, this.cardFaceKey(code)).setDepth(20);
        img.handIndex = index;
        img.cardCode = code;
        img.setInteractive({ useHandCursor: true });
        img.on('pointerdown', (pointer) => this.onHandDown(index, pointer));
        return img;
      });
    }

    state.seats.forEach((seat, index) => {
      if (index === this.mySeat) return;
      const isLeft = !!seat.left;
      const cards = (state.hands[index] || []).length;
      const score = Array.isArray(state.scores) && state.scores[index] ? state.scores[index] : 0;
      const name = this.add
        .text(0, 0, isLeft ? `${seat.name} (left)` : seat.name, {
          fontFamily: FONT,
          fontSize: '11px',
          fontStyle: '700',
          color: '#dff0e6'
        })
        .setOrigin(0.5)
        .setDepth(45);
      const count = this.add
        .text(0, 0, isLeft ? 'left' : `${cards} cards`, {
          fontFamily: FONT,
          fontSize: '10px',
          fontStyle: '700',
          color: '#dff0e6'
        })
        .setOrigin(0.5)
        .setDepth(46);
      const scoreText = this.add
        .text(0, 0, `${score} pts`, { fontFamily: FONT, fontSize: '10px', fontStyle: '800', color: '#ffd54a' })
        .setOrigin(0.5)
        .setDepth(46);
      const card = this.add.image(0, 0, this.backFaceKey()).setDepth(44);
      const micIcon = this.add.image(0, 0, 'emoji-mic').setDepth(46).setScale(0.24).setVisible(false);
      this.opponentViews.push({ name, count, score: scoreText, card, micIcon, index, left: isLeft });
    });
  }

  computeLobbyVisible() {
    if (this.mode === 'solo') return false;
    if (!this.state) return true;
    if (this.state.status === 'lobby') return true;
    return this.mySeat < 0;
  }

  applyOverlays() {
    const state = this.state;
    this.lobbyVisible = this.computeLobbyVisible();
    this.pickerVisible = this.pickerOpen && !this.lobbyVisible;
    this.endVisible = !!(state && state.status === 'over') && !this.lobbyVisible;

    const endItemsVisible = this.endVisible;
    this.scoreButton.setVisible(endItemsVisible);
    this.lobbyItems.forEach((item) => item.setVisible(this.lobbyVisible));
    const lobbyReal = this.lobbyVisible && !!state && state.status === 'lobby';
    this.shareButton.setVisible(lobbyReal);
    this.startButton.setVisible(lobbyReal && this.mode === 'host');

    this.pickerItems.forEach((item) => item.setVisible(this.pickerVisible));
    this.colorButtons.forEach((rect) => {
      if (rect.input) rect.input.enabled = this.pickerVisible;
    });

    this.endItems.forEach((item) => item.setVisible(this.endVisible));
    const showTargets = lobbyReal && this.mode === 'host';
    this.targetItems.forEach((item) => item.setVisible(showTargets));
    this.targetPills.forEach((pill) => {
      if (pill.rect.input) pill.rect.input.enabled = showTargets;
    });
    const endActive = state && Array.isArray(state.seats) ? state.seats.filter((s) => !s.left).length : 0;
    const rematchPhase = this.isRematchPhase();
    this.playAgainButton.setVisible(
      this.endVisible &&
        (this.mode === 'solo' || rematchPhase || (this.mode === 'host' && endActive >= 2))
    );
    this.lobbyButton.setVisible(this.endVisible && this.mode === 'host');
    this.leaveButton.setVisible(this.lobbyVisible);
    this.endHomeButton.setVisible(this.endVisible);

    const doubtShown = !!(
      state &&
      state.status === 'playing' &&
      state.doubt &&
      state.doubt.target === this.mySeat &&
      !this.lobbyVisible
    );
    this.doubtItems.forEach((item) => item.setVisible(doubtShown));
    if (this.doubtHit.input) this.doubtHit.input.enabled = doubtShown;

    const settingsShown = this.settingsOpen;
    this.settingsItems.forEach((item) => item.setVisible(settingsShown));
    this.setCloseButton.setVisible(settingsShown);
    this.setLeaveButton.setVisible(settingsShown);
    if (this.setDim.input) this.setDim.input.enabled = settingsShown;

    if (this.lobbyVisible || this.endVisible || this.pickerVisible || this.chatOpen) {
      this.reactionsOpen = false;
    }
    const reactionShown = this.reactionsOpen;
    this.reactionItems.forEach((item) => item.setVisible(reactionShown));
    this.reactionHitList.forEach((hit) => {
      if (hit.input) hit.input.enabled = reactionShown;
    });

    let unoState = 'hidden';
    if (
      state &&
      state.status === 'playing' &&
      !this.lobbyVisible &&
      this.mySeat >= 0 &&
      Array.isArray(state.hands) &&
      state.hands[this.mySeat]
    ) {
      const hand = state.hands[this.mySeat];
      if (hand.length === 1) {
        const called = !!(state.called && state.called[this.mySeat]);
        unoState = called ? 'called' : 'lit';
      }
    }
    this.unoState = unoState;

    const showMyScore = !!(state && state.status !== 'lobby' && !this.lobbyVisible && this.mySeat >= 0);
    this.myScoreText.setVisible(showMyScore);

    [this.lobbyDim, this.pickDim, this.endDim].forEach((dim) => {
      if (dim.input) dim.input.enabled = dim.visible;
    });
  }

  updateHud() {
    const state = this.state;
    const online = this.mode !== 'solo';

    const playingNow = !!(state && state.status === 'playing');
    this.topText.setText(playingNow ? '' : this.mode === 'solo' ? 'Solo' : `Room ${this.code}`);
    this.topBtnIcon.setTexture(this.mode === 'solo' ? 'icon-rotate-ccw' : 'icon-log-out');
    this.endHomeButton.setLabel(this.mode === 'solo' ? 'Home' : 'Leave');

    if (state && Array.isArray(state.scores) && this.mySeat >= 0) {
      this.myScoreText.setText(`You · ${state.scores[this.mySeat] || 0} pts`);
    } else {
      this.myScoreText.setText('');
    }

    let label = '';
    let color = '#ffd54a';
    if (!state) {
      label = this.connectionLabel || 'Connecting…';
      color = '#dbe7f0';
    } else if (state.status === 'lobby') {
      label = 'Lobby';
      color = '#ffd54a';
    } else if (state.status === 'over') {
      const won = state.winner === this.mySeat;
      const winnerSeat = state.seats[state.winner];
      label = won ? 'You win!' : `${winnerSeat ? winnerSeat.name : 'Someone'} wins`;
      color = won ? '#ffd54a' : '#ff9b8a';
    } else if (state.turn === this.mySeat) {
      label = 'Your turn';
      color = '#ffd54a';
    } else {
      const turnSeat = state.seats[state.turn];
      label = `${turnSeat ? turnSeat.name : 'Player'}'s turn`;
      color = '#dbe7f0';
    }
    if (state && state.status === 'playing' && this.pendingOn(state)) {
      label = `${label} · ${state.pending.type === 'wildColor' ? 'Draw to ' + state.pending.color : '+' + state.pending.count}`;
    }
    if (state && state.mode === 'flip' && state.status === 'playing') {
      label = `${label} · ${state.side === 'dark' ? 'Dark' : 'Light'}`;
    }
    this.pillBaseLabel = label;
    this.pillBaseColor = color;
    this.drawPill();

    const playing = !!(state && state.status === 'playing' && Array.isArray(state.discard) && state.discard.length);
    if (playing) {
      const topCode = state.discard[state.discard.length - 1];
      const shownCode = this.playAnim && this.playAnim.from ? this.playAnim.from : topCode;
      this.discardImage.setTexture(this.cardFaceKey(shownCode));
      this.drawImage.setTexture(this.backFaceKey());
      const myDraw = state.drawn && state.drawn.seat === this.mySeat && state.turn === this.mySeat;
      const myPending = this.pendingOn(state) && state.turn === this.mySeat;
      let caption = `Draw · ${state.deck ? state.deck.length : 0}`;
      let captionColor = '#d7efe2';
      if (myPending) {
        caption = state.pending.type === 'wildColor' ? 'Take' : `Take +${state.pending.count}`;
        captionColor = '#ffb347';
      } else if (myDraw) {
        caption = 'Pass';
        captionColor = '#ffd54a';
      }
      this.drawCaption.setText(caption).setColor(captionColor);
    } else {
      this.drawCaption.setText('Draw').setColor('#d7efe2');
      this.drawImage.setTexture(this.backFaceKey());
    }

    let msg = '';
    if (online && this.connectionLabel) {
      msg = this.connectionLabel;
    } else if (state && state.status === 'playing') {
      const mine = state.turn === this.mySeat;
      if (state.doubt && state.doubt.target === this.mySeat) {
        const bySeat = state.seats[state.doubt.by];
        const col = state.doubt.color ? state.doubt.color[0].toUpperCase() + state.doubt.color.slice(1) : '';
        const byName = bySeat ? bySeat.name : 'they';
        msg = `Wild Draw! If ${byName} still had a ${col} card, tap Doubt!`;
      } else if (mine && state.pending && state.pending.type === 'wildColor') {
        msg = `Wild Draw Color — tap the deck and draw until a ${state.pending.color} card turns up.`;
      } else if (mine && state.pending && state.pending.count > 0) {
        const need = state.pending.type === 'draw2'
          ? 'Draw Two'
          : state.pending.type === 'draw1'
            ? 'Draw One'
            : state.pending.type === 'draw5'
              ? 'Draw Five'
              : state.pending.type === 'wild2'
                ? 'Wild Draw Two'
                : 'Wild Draw Four';
        msg = `Stack a ${need}, or tap the deck to take +${state.pending.count}.`;
      } else if (mine && state.drawn && state.drawn.seat === this.mySeat) {
        msg = 'You may play the card you drew, or tap the deck to pass.';
      } else {
        msg = state.log || (mine ? 'Your turn.' : '');
      }
    }
    this.messageText.setText(msg);

    if (this.lobbyVisible) {
      if (!state) {
        if (this.mode === 'guest') {
          this.lobbyTitle.setText(`Room ${this.code}`);
          this.lobbyInfo.setText(this.connectionLabel || 'Waiting for the host to open the room…');
        } else {
          this.lobbyTitle.setText(this.connectionLabel || 'Connecting…');
          this.lobbyInfo.setText('Opening a room…');
        }
        this.lobbyPlayers.setText('');
      } else if (state.status === 'lobby') {
        const seats = (state.seats || []).filter((s) => !s.left);
        const mine = seats.some((s) => s.id === this.myId);
        const target = matchTargetOf(state);
        const modeTag = state.mode === 'flip' ? 'UNO Flip — ' : '';
        this.lobbyTitle.setText(`Room ${this.code}`);
        if (this.mode === 'host') {
          this.lobbyInfo.setText(`${seats.length}/8 players — ${modeTag}first to ${target} pts — share the link, then start`);
        } else if (!mine) {
          this.lobbyInfo.setText(this.connectionLabel || 'Joining room…');
        } else {
          this.lobbyInfo.setText(`Waiting for host… (${seats.length}/8) — ${modeTag}first to ${target} pts`);
        }
        this.lobbyPlayers.setText(
          seats.map((s, i) => `${i + 1}. ${s.name}${s.id === this.myId ? '  (you)' : ''}`).join('\n')
        );
      } else {
        this.lobbyTitle.setText('Game in progress');
        this.lobbyInfo.setText("You'll join when the host goes back to the lobby.");
        this.lobbyPlayers.setText('');
      }
    }

    if (this.endVisible && state) {
      const won = state.winner === this.mySeat;
      const winnerSeat = state.seats[state.winner];
      const matchOver = state.matchWinner !== null && state.matchWinner !== undefined;
      const scores = state.scores || [];
      const rematchPhase = this.isRematchPhase();
      const readyList = this.readyIds();
      const allReady = this.allRematchReady();
      const iAmReady = readyList.includes(this.myId);
      const scoreLine = state.seats
        .map((s, i) =>
          s.left ? null : `${s.name} ${scores[i] || 0}${rematchPhase && readyList.includes(s.id) ? ' ✓' : ''}`
        )
        .filter(Boolean)
        .join(' · ');
      const pts = state.roundPoints || 0;
      const leftSeats = state.seats.filter((s) => s.left);
      const activeSeats = state.seats.filter((s) => !s.left);
      if (state.leftEnd) {
        this.endTitle
          .setText(won ? 'You win!' : `${winnerSeat ? winnerSeat.name : 'Someone'} wins!`)
          .setColor(won ? '#ffd54a' : '#ff9b8a');
        this.endSub.setText(
          leftSeats.length === 1
            ? `${leftSeats[0].name} left the game.`
            : `${leftSeats.map((s) => s.name).join(', ')} left the game.`
        );
        this.playAgainButton.setLabel('New match');
      } else if (matchOver) {
        const matchSeat = state.seats[state.matchWinner];
        const iWonMatch = state.matchWinner === this.mySeat;
        this.endTitle
          .setText(iWonMatch ? 'You win the match!' : `${matchSeat ? matchSeat.name : 'Someone'} wins the match!`)
          .setColor(iWonMatch ? '#ffd54a' : '#ff9b8a');
        this.endSub.setText(`Final score — ${scoreLine}`);
        if (rematchPhase) {
          if (this.mode === 'host' && allReady) this.playAgainButton.setLabel('Start rematch');
          else if (iAmReady) this.playAgainButton.setLabel('Ready ✓');
          else this.playAgainButton.setLabel('Rematch');
        } else {
          this.playAgainButton.setLabel('New match');
        }
      } else {
        this.endTitle
          .setText(won ? 'You win the round!' : `${winnerSeat ? winnerSeat.name : 'Someone'} wins the round`)
          .setColor(won ? '#ffd54a' : '#ff9b8a');
        this.endSub.setText(`+${pts} points — ${scoreLine}`);
        this.playAgainButton.setLabel('Next round');
      }
      if (state.leftEnd && activeSeats.length < 2) {
        if (this.mode === 'guest') {
          this.endHint.setText(state.log || 'Waiting for the host…');
        } else {
          this.endHint.setText('Everyone else left — go back to the lobby to invite new players.');
        }
      } else if (rematchPhase) {
        const pendingNames = activeSeats
          .filter((s) => !readyList.includes(s.id))
          .map((s) => (s.id === this.myId ? 'you' : s.name));
        if (pendingNames.length > 0) {
          const waitText =
            pendingNames.length === 1
              ? pendingNames[0]
              : pendingNames[0] === 'you'
                ? `you and ${pendingNames.slice(1).join(', ')}`
                : pendingNames.join(', ');
          this.endHint.setText(`Waiting for ${waitText} to be ready…`);
        } else if (this.mode === 'host') {
          this.endHint.setText('Everyone is ready — start the rematch!');
        } else {
          this.endHint.setText('Everyone is ready — waiting for the host to start…');
        }
      } else if (this.mode === 'guest') {
        this.endHint.setText(
          matchOver ? 'Waiting for the host to start a new match…' : 'Waiting for the host to start the next round…'
        );
      } else if (this.mode === 'host') {
        this.endHint.setText(
          matchOver
            ? 'Start a new match, or go back to the lobby for new players.'
            : `Next round keeps these scores. First to ${matchTargetOf(state)} wins.`
        );
      } else {
        this.endHint.setText(
          matchOver
            ? 'Start a new match to reset the scores.'
            : `Next round keeps these scores. First to ${matchTargetOf(state)} wins.`
        );
      }
    }

    if (this.pickerOpen) {
      this.pickHint.setText(this.coarse ? 'Tap a color' : 'Tap a color or press 1–4');
    }
  }

  drawRing() {
    const state = this.state;
    this.colorRing.clear();
    if (!state || !state.color) return;
    const p = this.pilePositions.discard;
    const pileW = CARD_TEXTURE_W * this.pileScale;
    const pileH = CARD_TEXTURE_H * this.pileScale;
    this.colorRing.lineStyle(5, COLOR_INT[state.color] ?? 0xffffff, 0.95);
    this.colorRing.strokeRoundedRect(
      p.x - pileW / 2 - 8,
      p.y - pileH / 2 - 8,
      pileW + 16,
      pileH + 16,
      pileW * 0.22
    );
  }

  // ---------- scoreboard ----------

  clearScoreTexts() {
    for (const t of this.scoreTexts) t.destroy();
    this.scoreTexts = [];
  }

  addScoreText(x, y, label, style) {
    const t = this.add
      .text(x, y, label, Object.assign({ fontFamily: FONT }, style))
      .setOrigin(0.5)
      .setDepth(65);
    this.scoreTexts.push(t);
    return t;
  }

  // Full-screen round-by-round scoreboard: a column per player (the current
  // player's column in gold), a numbered row per finished round and a bold
  // gold total row.
  updateScoreboard() {
    const show = this.scoreVisible;
    this.scoreItems.forEach((item) => item.setVisible(show));
    this.scoreCloseButton.setVisible(show);
    if (this.scoreDim.input) this.scoreDim.input.enabled = show;
    if (!show) {
      if (this.scoreTexts.length) this.clearScoreTexts();
      return;
    }
    const w = this.scale.gameSize.width;
    const h = this.scale.gameSize.height;
    const cx = w / 2;
    this.clearScoreTexts();
    this.scoreDim.setPosition(cx, h / 2).setScale(w / 100, h / 100);

    const g = this.scoreGfx;
    g.clear();
    this.scorePanel.clear();
    this.scorePanel.fillStyle(0x0c2a20, 1);
    this.scorePanel.fillRect(0, 0, w, h);
    this.scorePanel.fillStyle(0x104730, 0.6);
    this.scorePanel.fillEllipse(cx, h * 0.52, w * 1.5, h * 1.05);

    const state = this.state;
    this.scoreTitle.setPosition(cx, 40);
    this.scoreTarget.setText(state ? `First to ${matchTargetOf(state)}` : '');
    this.scoreTarget.setPosition(w - 14, 26);
    this.scoreCloseButton.setPosition(cx, h - 44);
    if (!state || !Array.isArray(state.seats)) return;

    const seats = state.seats;
    const history = Array.isArray(state.roundHistory) ? state.roundHistory : [];
    const scores = Array.isArray(state.scores) ? state.scores : [];
    const tableTop = 78;
    const tableBottom = h - 84;
    const tableW = Math.min(w - 24, 560);
    const left = cx - tableW / 2;
    const labelW = 54;
    const colW = (tableW - labelW) / Math.max(1, seats.length);
    const headerH = 30;
    const totalH = 34;
    const rounds = history.length;
    const rowArea = tableBottom - tableTop - headerH - totalH;
    const rowH = rounds > 0 ? Math.min(34, Math.max(13, rowArea / rounds)) : 24;
    const headerY = tableTop + headerH / 2;
    const bodyTop = tableTop + headerH;
    const totalY = tableBottom - totalH / 2;
    const tableH = headerH + rounds * rowH + totalH;

    g.fillStyle(0x0b1f18, 0.75);
    g.fillRoundedRect(left - 6, tableTop - 6, tableW + 12, tableH + 12, 16);
    g.lineStyle(1.5, 0xffffff, 0.18);
    g.strokeRoundedRect(left - 6, tableTop - 6, tableW + 12, tableH + 12, 16);

    const myCol = this.mySeat >= 0 && this.mySeat < seats.length ? this.mySeat : -1;
    if (myCol >= 0) {
      g.fillStyle(0xf2c11b, 0.1);
      g.fillRect(left + labelW + myCol * colW, tableTop - 6, colW, tableH + 12);
    }

    g.lineStyle(1, 0xffffff, 0.14);
    g.lineBetween(left, bodyTop, left + tableW, bodyTop);
    for (let r = 1; r < rounds; r++) {
      g.lineStyle(1, 0xffffff, 0.07);
      g.lineBetween(left, bodyTop + r * rowH, left + tableW, bodyTop + r * rowH);
    }
    g.lineStyle(1.5, 0xf2c11b, 0.55);
    g.lineBetween(left, tableBottom - totalH, left + tableW, tableBottom - totalH);

    const headerFs = colW < 48 ? 9 : colW < 70 ? 11 : 13;
    seats.forEach((seat, i) => {
      const x = left + labelW + (i + 0.5) * colW;
      const isMe = i === myCol;
      const maxChars = Math.max(3, Math.floor((colW - 4) / (headerFs * 0.62)));
      const name = seat.name.length > maxChars ? `${seat.name.slice(0, maxChars - 1)}…` : seat.name;
      this.addScoreText(x, headerY, name, {
        fontSize: `${headerFs}px`,
        fontStyle: '800',
        color: isMe ? '#ffd54a' : seat.left ? '#7e9488' : '#dff0e6'
      });
      this.addScoreText(x, totalY, String(scores[i] || 0), {
        fontSize: '15px',
        fontStyle: '800',
        color: isMe ? '#ffd54a' : '#f2c11b'
      });
      history.forEach((row, r) => {
        const pts = row && typeof row[i] === 'number' ? row[i] : 0;
        this.addScoreText(x, bodyTop + (r + 0.5) * rowH, String(pts), {
          fontSize: `${Math.max(9, Math.min(13, rowH - 10))}px`,
          fontStyle: pts > 0 ? '800' : '600',
          color: pts > 0 ? '#fff7e0' : '#5d7a6b'
        });
      });
    });

    this.addScoreText(left + labelW / 2, headerY, 'Round', {
      fontSize: '10px',
      fontStyle: '700',
      color: '#9fb3c2'
    });
    this.addScoreText(left + labelW / 2, totalY, 'Total', {
      fontSize: '12px',
      fontStyle: '800',
      color: '#ffd54a'
    });
    history.forEach((row, r) => {
      this.addScoreText(left + labelW / 2, bodyTop + (r + 0.5) * rowH, String(r + 1), {
        fontSize: `${Math.max(9, Math.min(12, rowH - 12))}px`,
        fontStyle: '700',
        color: '#9fb3c2'
      });
    });
    if (rounds === 0) {
      this.addScoreText(cx, bodyTop + 24, 'No rounds finished yet.', {
        fontSize: '13px',
        fontStyle: '600',
        color: '#9fb3c2'
      });
    }
  }

  relayout(size = this.scale.gameSize) {
    const w = size.width;
    const h = size.height;
    this.cameras.resize(w, h);

    const minSide = Math.min(w, h);
    const short = h < 560;
    const margin = Math.max(10, minSide * 0.035);
    const cx = w / 2;

    this.bg.clear();
    this.bg.fillStyle(0x0e3b2a, 1);
    this.bg.fillRect(0, 0, w, h);
    this.bg.fillStyle(0x104730, 0.7);
    this.bg.fillEllipse(cx, h * 0.46, minSide * 1.45, h * 0.9);

    // top bar
    const pillY = margin + 16;
    this.pillGfx.setPosition(cx, pillY);
    this.pillText.setPosition(cx, pillY);
    const hx = margin + 18;
    this.homeBg.clear();
    this.homeBg.setPosition(hx, pillY);
    this.homeBg.fillStyle(0x0b1f18, 0.85);
    this.homeBg.fillCircle(0, 0, 18);
    this.homeBg.lineStyle(1.5, 0xffffff, 0.25);
    this.homeBg.strokeCircle(0, 0, 18);
    this.homeIcon.setPosition(hx, pillY);
    this.homeHit.setPosition(hx, pillY);
    const rx = margin + 62;
    this.reactBg.clear();
    this.reactBg.setPosition(rx, pillY);
    this.reactBg.fillStyle(0x0b1f18, 0.85);
    this.reactBg.fillCircle(0, 0, 18);
    this.reactBg.lineStyle(1.5, 0xffffff, 0.25);
    this.reactBg.strokeCircle(0, 0, 18);
    this.reactIcon.setPosition(rx, pillY);
    this.reactHit.setPosition(rx, pillY);
    this.topText.setPosition(margin + 86, pillY);
    const tbX = w - margin - 18;
    this.topBtnBg.clear();
    this.topBtnBg.setPosition(tbX, pillY);
    this.topBtnBg.fillStyle(0x0b1f18, 0.85);
    this.topBtnBg.fillCircle(0, 0, 18);
    this.topBtnBg.lineStyle(1.5, 0xffffff, 0.25);
    this.topBtnBg.strokeCircle(0, 0, 18);
    this.topBtnIcon.setPosition(tbX, pillY);
    this.topBtnHit.setPosition(tbX, pillY);

    const mbX = tbX - 44;
    this.muteBg.clear();
    this.muteBg.setPosition(mbX, pillY);
    this.muteBg.fillStyle(0x0b1f18, 0.85);
    this.muteBg.fillCircle(0, 0, 18);
    this.muteBg.lineStyle(1.5, 0xffffff, this.sfx.muted ? 0.5 : 0.25);
    this.muteBg.strokeCircle(0, 0, 18);
    this.muteIcon.setPosition(mbX, pillY);
    this.muteHit.setPosition(mbX, pillY);
    const gbX = tbX - 88;
    this.gearBg.clear();
    this.gearBg.setPosition(gbX, pillY);
    this.gearBg.fillStyle(0x0b1f18, 0.85);
    this.gearBg.fillCircle(0, 0, 18);
    this.gearBg.lineStyle(1.5, 0xffffff, this.settingsOpen ? 0.6 : 0.25);
    this.gearBg.strokeCircle(0, 0, 18);
    this.gearIcon.setPosition(gbX, pillY);
    this.gearHit.setPosition(gbX, pillY);
    this.maxPillW = Math.max(100, tbX - 106 - (margin + 86) - 8);

    const panelTop = pillY + 22;
    const rSpacing = 52;
    const panelW = 5 * rSpacing + 16;
    const panelH = 124;
    const rowY = panelTop + 34;
    const row2Y = panelTop + 90;
    this.reactionPanelBg.clear();
    this.reactionPanelBg.fillStyle(0x13202b, 0.98);
    this.reactionPanelBg.fillRoundedRect(cx - panelW / 2, panelTop, panelW, panelH, 26);
    this.reactionPanelBg.lineStyle(2, 0xffffff, 0.16);
    this.reactionPanelBg.strokeRoundedRect(cx - panelW / 2, panelTop, panelW, panelH, 26);
    this.reactionButtons.forEach((btn, i) => {
      const bx = cx + (i - 2) * rSpacing;
      btn.bg.clear();
      btn.bg.setPosition(bx, rowY);
      btn.bg.fillStyle(0xffffff, 0.12);
      btn.bg.fillCircle(0, 0, 22);
      btn.bg.lineStyle(1.5, 0xffffff, 0.28);
      btn.bg.strokeCircle(0, 0, 22);
      btn.icon.setPosition(bx, rowY);
      btn.hit.setPosition(bx, rowY);
    });
    const customX = cx + 2 * rSpacing;
    this.customButtonBg.clear();
    this.customButtonBg.setPosition(customX, rowY);
    this.customButtonBg.fillStyle(0x24425a, 0.95);
    this.customButtonBg.fillCircle(0, 0, 22);
    this.customButtonBg.lineStyle(1.5, 0xffffff, 0.5);
    this.customButtonBg.strokeCircle(0, 0, 22);
    this.customButtonIcon.setPosition(customX, rowY);
    this.customButtonHit.setPosition(customX, rowY);

    const liveTalk = !!(this.voice && this.voice.active);
    const micX = cx - 66;
    this.micBg.clear();
    this.micBg.setPosition(micX, row2Y);
    this.micBg.fillStyle(liveTalk ? 0xc0392b : 0x24425a, 0.95);
    this.micBg.fillRoundedRect(-62, -20, 124, 40, 20);
    this.micBg.lineStyle(1.5, 0xffffff, liveTalk ? 0.8 : 0.45);
    this.micBg.strokeRoundedRect(-62, -20, 124, 40, 20);
    this.micIcon.setPosition(micX - 38, row2Y);
    this.micText.setText(liveTalk ? 'Live' : 'Talk').setPosition(micX + 12, row2Y);
    this.micHit.setPosition(micX, row2Y);

    const voiceX = cx + 66;
    this.voiceBg.clear();
    this.voiceBg.setPosition(voiceX, row2Y);
    this.voiceBg.fillStyle(0x0b1f18, 0.92);
    this.voiceBg.fillRoundedRect(-62, -20, 124, 40, 20);
    this.voiceBg.lineStyle(1.5, 0xffffff, this.voiceMuted ? 0.25 : 0.45);
    this.voiceBg.strokeRoundedRect(-62, -20, 124, 40, 20);
    this.voiceIcon.setPosition(voiceX - 40, row2Y);
    this.voiceText.setText(this.voiceMuted ? 'Voice off' : 'Voice on').setPosition(voiceX + 10, row2Y);
    this.voiceHit.setPosition(voiceX, row2Y);

    // sizes
    const pileH = Phaser.Math.Clamp(short ? h * 0.25 : minSide * 0.26, 68, 168);
    let handH = Phaser.Math.Clamp(short ? h * 0.22 : minSide * 0.22, 70, 150);
    const handCount = this.handImages.length;
    if (handCount > 11) handH *= 0.82;
    const pileW = pileH * (CARD_TEXTURE_W / CARD_TEXTURE_H);
    const handW = handH * (CARD_TEXTURE_W / CARD_TEXTURE_H);

    // opponent chips
    const opps = this.opponentViews;
    const cols = opps.length > 4 ? 4 : Math.max(1, opps.length);
    const rows = opps.length > 0 ? Math.ceil(opps.length / cols) : 0;
    const chipH = short ? 46 : 54;
    const chipGap = 6;
    const gridW = w - margin * 2;
    const chipW = cols > 0 ? Math.min(130, (gridW - chipGap * (cols - 1)) / cols) : 0;
    const gridTop = pillY + 24;
    this.chipRects = [];
    this.chipsGfx.clear();

    if (opps.length > 0) {
      const startX = cx - (cols * chipW + (cols - 1) * chipGap) / 2;
      opps.forEach((view, i) => {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const inRow = Math.min(cols, opps.length - r * cols);
        const rowOffset = ((cols - inRow) * (chipW + chipGap)) / 2;
        const x = startX + rowOffset + c * (chipW + chipGap);
        const y = gridTop + r * (chipH + chipGap);
        const isLeft = !!view.left;
        const active = !isLeft && this.state && this.state.status === 'playing' && this.state.turn === view.index;
        this.chipRects.push({ x, y, w: chipW, h: chipH, index: view.index, active });

        this.chipsGfx.fillStyle(active ? 0x1f5138 : 0x0b1f18, isLeft ? 0.4 : active ? 0.95 : 0.72);
        this.chipsGfx.fillRoundedRect(x, y, chipW, chipH, 12);
        this.chipsGfx.lineStyle(active ? 2.5 : 1.2, active ? 0xf2c11b : 0xffffff, isLeft ? 0.08 : active ? 0.95 : 0.16);
        this.chipsGfx.strokeRoundedRect(x, y, chipW, chipH, 12);

        const miniH = Math.min(chipH - 22, 30);
        view.card.setPosition(x + 18, y + chipH / 2).setScale(miniH / CARD_TEXTURE_H);
        view.card.setAlpha(isLeft ? 0.3 : 1);
        const textX = x + 32 + (chipW - 38) / 2;
        view.name.setPosition(textX, y + chipH / 2 - 14);
        view.count.setPosition(textX, y + chipH / 2);
        view.score.setPosition(textX, y + chipH / 2 + 13);
        view.micIcon.setPosition(x + chipW - 14, y + 14);
        const textAlpha = isLeft ? 0.55 : 1;
        view.name.setAlpha(textAlpha);
        view.count.setAlpha(textAlpha);
        view.score.setAlpha(textAlpha);
      });
    }
    const gridBottom = opps.length > 0 ? gridTop + rows * chipH + (rows - 1) * chipGap : pillY + 12;

    // middle row and hand
    const handY = h - margin - handH / 2 - Math.max(4, h * 0.015);
    const handTop = handY - handH / 2 - handH * 0.16;
    const regionTop = gridBottom + 10;
    const regionBottom = handTop - 54;
    let cy;
    if (regionBottom - regionTop < pileH) {
      cy = regionTop + pileH / 2;
    } else {
      cy = Phaser.Math.Clamp((regionTop + regionBottom) / 2, regionTop + pileH / 2, regionBottom - pileH / 2);
    }

    this.tableGfx.clear();
    this.tableGfx.lineStyle(3, 0x1d6a4a, 0.5);
    this.tableGfx.strokeEllipse(
      cx,
      cy,
      Math.min(w - margin * 2, minSide * 1.15),
      Math.min(h * 0.5, minSide * 0.95)
    );

    const sep = pileW * 1.8;
    this.pileScale = pileH / CARD_TEXTURE_H;
    this.pilePositions = { draw: { x: cx - sep / 2, y: cy }, discard: { x: cx + sep / 2, y: cy } };
    this.handMetrics = { cx, margin, handY, handH };

    this.pileShadow.clear();
    this.pileShadow.fillStyle(0x000000, 0.25);
    for (const p of [this.pilePositions.draw, this.pilePositions.discard]) {
      this.pileShadow.fillRoundedRect(
        p.x - pileW / 2 + 3,
        p.y - pileH / 2 + 5,
        pileW,
        pileH,
        pileW * 0.18
      );
    }

    this.drawImage.setPosition(this.pilePositions.draw.x, this.pilePositions.draw.y).setScale(this.pileScale);
    this.drawCaption.setPosition(this.pilePositions.draw.x, this.pilePositions.draw.y + pileH / 2 + 16);
    this.discardImage
      .setPosition(this.pilePositions.discard.x, this.pilePositions.discard.y)
      .setScale(this.pileScale);
    this.drawRing();

    // message
    let msgY = (cy + pileH / 2 + handTop) / 2 + 4;
    msgY = Math.max(cy + pileH / 2 + 26, Math.min(msgY, handTop - 52));
    this.messageText.setPosition(cx, msgY);
    this.messageText.setWordWrapWidth(Math.min(w - margin * 2, 400));

    // Doubt button: centred in the gap below the piles and above the message,
    // well clear of the draw pile so drawing never taps it by mistake.
    const doubtX = cx;
    const doubtY = Math.min(msgY - 24, Math.max(cy + pileH / 2 + 32, msgY - 42));
    this.doubtBg.clear();
    this.doubtBg.setPosition(doubtX, doubtY);
    this.doubtBg.fillStyle(0xffb347, 1);
    this.doubtBg.fillRoundedRect(-42, -18, 84, 36, 18);
    this.doubtBg.lineStyle(2, 0xffffff, 0.85);
    this.doubtBg.strokeRoundedRect(-42, -18, 84, 36, 18);
    this.doubtText.setPosition(doubtX, doubtY);
    this.doubtHit.setPosition(doubtX, doubtY);

    // hand
    const state = this.state;
    const n = this.handImages.length;
    const handScale = handH / CARD_TEXTURE_H;
    const spacing = n > 1 ? Math.min(handW * 0.8, (w - margin * 2 - handW) / (n - 1)) : 0;
    const myTurn = !!(state && state.status === 'playing' && state.turn === this.mySeat);
    this.handImages.forEach((img, i) => {
      const selected = myTurn && i === this.selectedIndex;
      const lifted = selected && this.handDrag && this.handDrag.lifted;
      const playable = myTurn && isPlayable(state, img.cardCode);
      const x = cx + (i - (n - 1) / 2) * spacing;
      let y = handY;
      let scale = handScale;
      if (selected) {
        y -= handH * (lifted ? 0.58 : 0.16);
        scale *= lifted ? 1.14 : 1.06;
      }
      img.setPosition(x, y).setScale(scale);
      img.setAlpha(myTurn ? (playable ? 1 : 0.55) : 0.9);
    });

    // UNO call button
    this.myScoreText.setPosition(margin, handTop - 26);
    const unoShown = this.unoState !== 'hidden';
    if (unoShown) {
      const ux = w - margin - 76;
      const uy = handTop - 26;
      this.unoBg.setPosition(ux, uy);
      this.unoText.setPosition(ux, uy);
      this.unoHit.setPosition(ux, uy);
      this.unoBg.clear();
      if (this.unoState === 'lit') {
        this.unoBg.fillStyle(0xf2c11b, 1);
        this.unoBg.fillRoundedRect(-68, -22, 136, 44, 22);
        this.unoBg.lineStyle(2, 0xffffff, 0.8);
        this.unoBg.strokeRoundedRect(-68, -22, 136, 44, 22);
        this.unoText.setText('UNO!').setColor('#14161c').setFontSize(19);
      } else {
        this.unoBg.fillStyle(0x0b1f18, 0.92);
        this.unoBg.fillRoundedRect(-68, -22, 136, 44, 22);
        this.unoBg.lineStyle(2, 0xf2c11b, 0.9);
        this.unoBg.strokeRoundedRect(-68, -22, 136, 44, 22);
        this.unoText.setText('UNO called').setColor('#ffd54a').setFontSize(14);
      }
    }
    this.unoBg.setVisible(unoShown);
    this.unoText.setVisible(unoShown);
    this.unoHit.setVisible(unoShown);
    if (this.unoHit.input) this.unoHit.input.enabled = unoShown && this.unoState === 'lit';

    // color picker overlay
    const pickW = Math.min(w * 0.88, 360);
    const pickH = 216;
    this.pickDim.setPosition(cx, h / 2).setScale(w / 100, h / 100);
    this.pickPanel.clear();
    this.pickPanel.fillStyle(0x13202b, 0.98);
    this.pickPanel.fillRoundedRect(cx - pickW / 2, h / 2 - pickH / 2, pickW, pickH, 24);
    this.pickPanel.lineStyle(2, 0xffffff, 0.16);
    this.pickPanel.strokeRoundedRect(cx - pickW / 2, h / 2 - pickH / 2, pickW, pickH, 24);
    this.pickTitle.setPosition(cx, h / 2 - pickH / 2 + 38);
    const btnBase = 62;
    const btnSize = Math.min(btnBase, (pickW - 88) / 4);
    const btnSep = btnSize + 14;
    this.colorButtons.forEach((rect, i) => {
      const selected = i === this.colorIndex;
      const color = this.palette()[i] || COLORS[i];
      rect.setFillStyle(COLOR_INT[color] ?? 0xffffff);
      rect.setPosition(cx + (i - 1.5) * btnSep, h / 2 + 4);
      rect.setScale((btnSize / btnBase) * (selected ? 1.1 : 1));
      rect.setStrokeStyle(selected ? 4 : 2, 0xffffff, selected ? 1 : 0.45);
    });
    this.pickHint.setPosition(cx, h / 2 + pickH / 2 - 26);

    // lobby overlay
    const lw = Math.min(w * 0.9, 380);
    const lh = Math.min(h * 0.86, 480);
    const lTop = h / 2 - lh / 2;
    this.lobbyDim.setPosition(cx, h / 2).setScale(w / 100, h / 100);
    this.lobbyPanel.clear();
    this.lobbyPanel.fillStyle(0x13202b, 0.98);
    this.lobbyPanel.fillRoundedRect(cx - lw / 2, lTop, lw, lh, 24);
    this.lobbyPanel.lineStyle(2, 0xffffff, 0.16);
    this.lobbyPanel.strokeRoundedRect(cx - lw / 2, lTop, lw, lh, 24);
    this.lobbyTitle.setPosition(cx, lTop + 38);
    this.lobbyInfo.setPosition(cx, lTop + 74);
    this.lobbyInfo.setWordWrapWidth(lw - 40);
    const shareY = lTop + lh - 148;
    const startY = lTop + lh - 88;
    const leaveY = lTop + lh - 34;
    this.shareButton.setPosition(cx, shareY);
    this.startButton.setPosition(cx, startY);
    this.leaveButton.setPosition(cx, leaveY);

    // match target picker (host lobby): a label over four pills
    const targetY = lTop + 144;
    this.targetLabel.setPosition(cx, lTop + 114);
    const pillW = Math.max(48, Math.min(62, (lw - 56) / 4 - 8));
    const pillStep = pillW + 8;
    const target = MATCH_TARGETS.includes(this.matchTarget) ? this.matchTarget : loadTarget();
    this.targetPills.forEach((pill, i) => {
      const px = cx + (i - 1.5) * pillStep;
      const selected = pill.value === target;
      pill.rect
        .setPosition(px, targetY)
        .setScale(pillW / 56, 1)
        .setFillStyle(selected ? 0xf2c11b : 0x0b1f18, selected ? 1 : 0.92)
        .setStrokeStyle(selected ? 2 : 1.5, 0xffffff, selected ? 0.85 : 0.25);
      pill.text.setPosition(px, targetY).setColor(selected ? '#14161c' : '#fff7e0');
    });

    const listTop = lTop + (this.mode === 'host' ? 170 : 102);
    const listBottom = shareY - 24;
    this.lobbyPlayers.setPosition(cx, (listTop + listBottom) / 2);

    // end overlay
    const ew = Math.min(w * 0.9, 360);
    const eh = 398;
    const eTop = h / 2 - eh / 2;
    this.endDim.setPosition(cx, h / 2).setScale(w / 100, h / 100);
    this.endPanel.clear();
    this.endPanel.fillStyle(0x13202b, 0.98);
    this.endPanel.fillRoundedRect(cx - ew / 2, eTop, ew, eh, 24);
    this.endPanel.lineStyle(2, 0xffffff, 0.16);
    this.endPanel.strokeRoundedRect(cx - ew / 2, eTop, ew, eh, 24);
    this.endTitle.setPosition(cx, eTop + 44);
    this.endSub.setPosition(cx, eTop + 96).setWordWrapWidth(ew - 48);
    this.endHint.setPosition(cx, eTop + 164).setWordWrapWidth(ew - 48);
    this.playAgainButton.setPosition(cx, eTop + 226);
    this.scoreButton.setPosition(cx, eTop + 286);
    const endHost = this.mode === 'host';
    this.lobbyButton.setPosition(endHost ? cx - 78 : cx, eTop + 346);
    this.endHomeButton.setPosition(endHost ? cx + 64 : cx, eTop + 346);
    this.updateScoreboard();
    this.updateSettingsUi();
  }

  // ---------- actions ----------

  canAct() {
    const state = this.state;
    if (!state || state.status !== 'playing') return false;
    if (this.settingsOpen) return false;
    if (state.turn !== this.mySeat) return false;
    if (this.mode === 'guest' && this.pendingAction) return false;
    return true;
  }

  toggleMute() {
    const muted = this.sfx.toggleMuted();
    this.muteIcon.setTexture(muted ? 'icon-volume-x' : 'icon-volume-2');
    haptic('tick');
    this.relayout();
  }

  // Listens for changes between two table states: a card landing, a draw.
  updateSounds() {
    const state = this.state;
    const status = state ? state.status : 'none';
    const current =
      state && Array.isArray(state.discard)
        ? {
            discard: state.discard.length,
            deck: Array.isArray(state.deck) ? state.deck.length : 0,
            status
          }
        : null;
    const prev = this.sfxPrev;
    this.sfxPrev = current;
    if (!current || !prev) return;
    if (current.status !== 'playing' || prev.status !== 'playing') return;
    if (current.discard > prev.discard) {
      // The snap plays when the played card actually lands, in finishPlayAnim().
    } else if (current.deck < prev.deck) {
      this.sfx.swoosh();
    }
  }

  // ---------- card animations ----------

  addedHandIndices(prevCodes, curCodes) {
    const counts = new Map();
    for (const code of prevCodes) counts.set(code, (counts.get(code) || 0) + 1);
    const added = [];
    curCodes.forEach((code, i) => {
      const n = counts.get(code) || 0;
      if (n > 0) counts.set(code, n - 1);
      else added.push(i);
    });
    return added;
  }

  cardTargetForSeat(seat) {
    const view = this.opponentViews.find((v) => v.index === seat);
    if (view) return { x: view.card.x, y: view.card.y, scale: view.card.scale };
    return { x: this.pilePositions.draw.x, y: this.pilePositions.draw.y, scale: this.pileScale };
  }

  cancelPlayAnim() {
    if (this.playTween) {
      this.playTween.stop();
      this.playTween = null;
    }
    if (this.playFlyer) {
      this.playFlyer.destroy();
      this.playFlyer = null;
    }
    this.playAnim = null;
  }

  animatePlayedCard(code, actorSeat, oldTopCode) {
    const target = this.pilePositions.discard;
    const pileScale = this.pileScale;
    let from;
    let faceDown = false;
    if (actorSeat === this.mySeat && this.lastPlayedFrom) {
      from = this.lastPlayedFrom;
    } else if (actorSeat >= 0 && actorSeat !== this.mySeat) {
      const pos = this.cardTargetForSeat(actorSeat);
      from = { x: pos.x, y: pos.y, scale: pos.scale * 0.9 };
      faceDown = true;
    } else if (this.lastPlayedFrom) {
      from = this.lastPlayedFrom;
    } else {
      from = { x: this.handMetrics.cx, y: this.handMetrics.handY, scale: pileScale * 0.9 };
    }
    this.lastPlayedFrom = null;

    this.cancelPlayAnim();
    this.playAnim = { code, from: oldTopCode };
    if (oldTopCode) this.discardImage.setTexture(this.cardFaceKey(oldTopCode));

    const img = this.add
      .image(from.x, from.y, faceDown ? this.backFaceKey() : this.cardFaceKey(code))
      .setDepth(48);
    const startScale = Math.max(0.12, from.scale * 0.92);
    img.setScale(startScale);
    const spin = faceDown ? Phaser.Math.DegToRad(Phaser.Math.Between(-16, 16)) : 0;
    img.setRotation(spin);

    const sx = from.x;
    const sy = from.y;
    const ex = target.x;
    const ey = target.y;
    const cxp = (sx + ex) / 2 + (faceDown ? 0 : 14);
    const cyp = Math.min(sy, ey) - Math.max(34, Math.abs(ey - sy) * 0.35);
    const proxy = { t: 0 };
    let revealed = !faceDown;

    this.playFlyer = img;
    this.playTween = this.tweens.add({
      targets: proxy,
      t: 1,
      duration: 250,
      ease: 'Cubic.easeIn',
      onUpdate: () => {
        const t = proxy.t;
        const it = 1 - t;
        img.setPosition(
          it * it * sx + 2 * it * t * cxp + t * t * ex,
          it * it * sy + 2 * it * t * cyp + t * t * ey
        );
        img.setScale(Phaser.Math.Linear(startScale, pileScale, t));
        img.setRotation(spin * (1 - t) + Math.sin(t * Math.PI) * (faceDown ? 0.4 : 0.07));
        if (!revealed && t > 0.42) {
          revealed = true;
          img.setTexture(this.cardFaceKey(code));
        }
      },
      onComplete: () => {
        if (this.playFlyer === img) {
          img.destroy();
          this.playFlyer = null;
          this.playTween = null;
          this.finishPlayAnim();
        }
      }
    });
  }

  finishPlayAnim() {
    if (!this.playAnim) return;
    this.playAnim = null;
    const state = this.state;
    if (state && Array.isArray(state.discard) && state.discard.length) {
      this.discardImage.setTexture(this.cardFaceKey(state.discard[state.discard.length - 1]));
    }
    this.sfx.snap();
    const targetScale = this.pileScale;
    this.discardImage.setScale(targetScale * 1.15);
    this.tweens.add({
      targets: this.discardImage,
      scale: targetScale,
      duration: 170,
      ease: 'Back.easeOut'
    });
  }

  animateHandCardIn(img, delay = 0) {
    if (!img) return;
    const tx = img.x;
    const ty = img.y;
    const ts = img.scale;
    const tr = img.rotation;
    const finalAlpha = img.alpha;
    const drawPos = this.pilePositions.draw;
    img.setDepth(47);
    img.setPosition(drawPos.x + Phaser.Math.Between(-5, 5), drawPos.y);
    img.setRotation(Phaser.Math.DegToRad(Phaser.Math.Between(-24, 24)));
    img.setScale(Math.max(0.12, this.pileScale * 0.95));
    img.setAlpha(0.98);
    this.tweens.add({
      targets: img,
      x: tx,
      y: ty,
      scale: ts,
      rotation: tr,
      delay,
      duration: 320,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        if (img.active) {
          img.setDepth(20);
          img.setAlpha(finalAlpha);
        }
      }
    });
  }

  animateOpponentDraw(seat, count) {
    const dest = this.cardTargetForSeat(seat);
    const drawPos = this.pilePositions.draw;
    const n = Math.max(1, Math.min(count, 6));
    for (let i = 0; i < n; i++) {
      const img = this.add
        .image(drawPos.x, drawPos.y, this.backFaceKey())
        .setDepth(47)
        .setScale(Math.max(0.12, this.pileScale * 0.9));
      img.setRotation(Phaser.Math.DegToRad(Phaser.Math.Between(-20, 20)));
      this.tweens.add({
        targets: img,
        x: dest.x,
        y: dest.y,
        scale: Math.max(0.1, dest.scale * 0.9),
        rotation: 0,
        delay: i * 70,
        duration: 280,
        ease: 'Cubic.easeOut',
        onComplete: () => {
          if (img.active) img.destroy();
        }
      });
    }
    const view = this.opponentViews.find((v) => v.index === seat);
    if (view) {
      const base = view.card.scale;
      this.tweens.add({
        targets: view.card,
        scale: base * 0.72,
        delay: (n - 1) * 70 + 190,
        duration: 90,
        yoyo: true,
        ease: 'Sine.easeInOut'
      });
    }
  }

  startDealAnimation() {
    this.cancelPlayAnim();
    this.sfx.swoosh();
    const hand = this.handImages;
    for (let i = 0; i < hand.length; i++) {
      this.animateHandCardIn(hand[i], i * 45);
    }
    this.opponentViews.forEach((view, i) => {
      const target = view.card.scale;
      view.card.setScale(0.001);
      this.tweens.add({
        targets: view.card,
        scale: target,
        delay: 180 + i * 40,
        duration: 220,
        ease: 'Back.easeOut'
      });
    });
    const pileScale = this.pileScale;
    this.discardImage.setScale(pileScale * 0.4);
    this.tweens.add({
      targets: this.discardImage,
      scale: pileScale,
      delay: 110,
      duration: 240,
      ease: 'Back.easeOut'
    });
  }

  // Compares each table state with the one before it to animate what happened:
  // cards dealt, cards played onto the pile and cards drawn into hands.
  updateAnimations() {
    const state = this.state;
    if (!state || state.status === 'lobby' || !Array.isArray(state.hands) || !Array.isArray(state.discard)) {
      this.animPrev = null;
      return;
    }
    const cur = {
      status: state.status,
      round: state.round || 1,
      side: state.mode === 'flip' ? state.side || 'light' : 'light',
      top: state.discard.length ? state.discard[state.discard.length - 1] : null,
      discardLen: state.discard.length,
      deckLen: Array.isArray(state.deck) ? state.deck.length : 0,
      hands: state.hands.map((h) => (Array.isArray(h) ? h.slice() : []))
    };
    const prev = this.animPrev;
    this.animPrev = cur;

    if (!prev) {
      if (cur.status === 'playing' && cur.discardLen === 1) this.startDealAnimation();
      return;
    }

    const newRound = cur.status === 'playing' && (prev.status !== 'playing' || prev.round !== cur.round);
    if (newRound) {
      this.startDealAnimation();
      return;
    }

    // A Flip card turned UNO Flip over: the whole table flips instead of the
    // usual play animation, unless another animation is still on its way.
    const sideFlipped =
      !!prev.side &&
      cur.status === 'playing' &&
      prev.status === 'playing' &&
      cur.round === prev.round &&
      cur.side !== prev.side;
    if (sideFlipped && !this.playTween && !this.flipAnim) {
      const topCode = cur.top || prev.top;
      if (topCode) {
        this.startFlipAnimation(prev.side, cur.side, cur.top, prev.top);
        return;
      }
    }

    if (cur.discardLen > prev.discardLen && cur.top) {
      const actor = prev.hands.findIndex((h, i) => (cur.hands[i] || []).length < h.length);
      this.animatePlayedCard(cur.top, actor, prev.top);
    }

    for (let i = 0; i < cur.hands.length; i++) {
      if (i === this.mySeat) {
        const added = this.addedHandIndices(prev.hands[i] || [], cur.hands[i] || []);
        added.forEach((idx, k) => this.animateHandCardIn(this.handImages[idx], k * 70));
      } else {
        const delta = (cur.hands[i] || []).length - (prev.hands[i] || []).length;
        if (delta > 0) this.animateOpponentDraw(i, delta);
      }
    }
  }

  // ---------- UNO Flip table-wide flip animation ----------

  cancelFlipAnim() {
    if (this.flipTweens && this.flipTweens.length) {
      for (const tw of this.flipTweens) {
        try {
          tw.stop();
        } catch (err) {
          /* ignore */
        }
      }
      this.flipTweens = [];
    }
    if (this.flipBannerTimer) {
      this.flipBannerTimer.remove();
      this.flipBannerTimer = null;
    }
    if (this.flipBanner) {
      for (const o of this.flipBanner) {
        try {
          if (o.active) o.destroy();
        } catch (err) {
          /* ignore */
        }
      }
      this.flipBanner = null;
    }
    if (this.flipAnim) {
      this.flipAnim = false;
      if (this.drawImage) this.drawImage.setScale(this.pileScale);
      if (this.discardImage) this.discardImage.setScale(this.pileScale);
    }
  }

  showFlipBanner(newSide) {
    const size = this.scale.gameSize;
    const dark = newSide === 'dark';
    const strip = this.add
      .rectangle(size.width / 2, size.height * 0.5, size.width, 58, 0x081410, 0.72)
      .setDepth(70)
      .setAlpha(0);
    const title = this.add
      .text(size.width / 2, size.height * 0.5, dark ? 'DARK SIDE' : 'LIGHT SIDE', {
        fontFamily: FONT,
        fontSize: '30px',
        fontStyle: '800',
        color: dark ? '#d9a6ff' : '#ffd54a',
        stroke: '#0b1f18',
        strokeThickness: 6
      })
      .setOrigin(0.5)
      .setDepth(71)
      .setAlpha(0);
    this.flipBanner = [strip, title];
    const openTween = this.tweens.add({
      targets: [strip, title],
      alpha: 1,
      duration: 120,
      ease: 'Quad.easeOut',
      onComplete: () => {
        this.flipBannerTimer = this.time.delayedCall(520, () => {
          this.flipBannerTimer = null;
          if (!this.flipBanner) return;
          this.tweens.add({
            targets: this.flipBanner,
            alpha: 0,
            duration: 280,
            ease: 'Quad.easeIn',
            onComplete: () => {
              if (this.flipBanner) {
                this.flipBanner.forEach((o) => {
                  if (o.active) o.destroy();
                });
                this.flipBanner = null;
              }
            }
          });
        });
      }
    });
    this.flipTweens.push(openTween);
  }

  // Every card squashes flat, turns over to the other side and springs back,
  // with the draw pile, the discard pile and the banner doing the same.
  startFlipAnimation(oldSide, newSide, topCode, oldTopCode) {
    const state = this.state;
    if (!state || !Array.isArray(state.hands) || this.flipAnim) return;
    this.flipAnim = true;
    const dark = newSide === 'dark';
    const oldDark = oldSide === 'dark';
    const newBack = dark ? 'card-back-dark' : 'card-back';
    const oldBack = oldDark ? 'card-back-dark' : 'card-back';
    const shownTop = topCode || oldTopCode;
    const entries = [];
    const addEntry = (obj, face) => {
      if (!obj || !obj.scene) return;
      entries.push({ obj, base: obj.scaleX || 1, face });
    };

    // Show the side that was in play before the flip went through.
    for (const img of this.handImages) {
      if (!img || !img.scene || !img.cardCode) continue;
      img.setTexture(cardTextureKey(img.cardCode, oldSide));
      addEntry(img, () => img.setTexture(cardTextureKey(img.cardCode, newSide)));
    }
    for (const view of this.opponentViews) {
      if (!view || !view.card || !view.card.scene) continue;
      view.card.setTexture(oldBack);
      addEntry(view.card, () => view.card.setTexture(newBack));
    }
    this.drawImage.setTexture(oldBack);
    addEntry(this.drawImage, () => this.drawImage.setTexture(newBack));
    if (shownTop) {
      this.discardImage.setTexture(cardTextureKey(shownTop, oldSide));
      addEntry(this.discardImage, () => this.discardImage.setTexture(cardTextureKey(shownTop, newSide)));
    }

    if (entries.length === 0) {
      this.flipAnim = false;
      return;
    }

    let remaining = entries.length;
    let swapped = false;
    const swap = () => {
      if (swapped) return;
      swapped = true;
      let rising = entries.length;
      const finishOne = () => {
        rising -= 1;
        if (rising <= 0) this.flipAnim = false;
      };
      for (const e of entries) {
        if (!e.obj || !e.obj.scene) {
          finishOne();
          continue;
        }
        e.obj.setScale(e.base);
        e.obj.scaleX = 0.001;
        e.face();
        const tw = this.tweens.add({
          targets: e.obj,
          scaleX: e.base,
          duration: 240,
          ease: 'Back.easeOut',
          onComplete: finishOne
        });
        this.flipTweens.push(tw);
      }
    };

    for (const e of entries) {
      if (!e.obj || !e.obj.scene) {
        remaining -= 1;
        continue;
      }
      const tw = this.tweens.add({
        targets: e.obj,
        scaleX: 0,
        duration: 140,
        ease: 'Quad.easeIn',
        onComplete: () => {
          remaining -= 1;
          if (remaining <= 0) swap();
        }
      });
      this.flipTweens.push(tw);
    }
    if (remaining <= 0) swap();
    this.showFlipBanner(newSide);
  }

  // ---------- turn timer ----------

  drawPill() {
    let label = this.pillBaseLabel || '';
    let color = this.pillBaseColor || '#ffd54a';
    if (this.turnKey) {
      label = `${label} · ${this.turnLeft}s`;
      if (this.turnLeft <= 3) color = '#ff7d6b';
    }
    const maxW = this.maxPillW || 210;
    this.pillText.setFontSize(14);
    this.pillText.setText(label).setColor(color);
    if (this.pillText.width + 30 > maxW) this.pillText.setFontSize(12);
    if (this.pillText.width + 30 > maxW) this.pillText.setFontSize(11);
    const pw = Math.max(104, this.pillText.width + 30);
    this.pillGfx.clear();
    this.pillGfx.fillStyle(0x0b1f18, 0.85);
    this.pillGfx.fillRoundedRect(-pw / 2, -15, pw, 30, 15);
    this.pillGfx.lineStyle(1.5, 0xffffff, 0.22);
    this.pillGfx.strokeRoundedRect(-pw / 2, -15, pw, 30, 15);
  }

  // Each turn gets ten seconds. The authoritative side (solo, or the room
  // host) enforces it: when the clock runs out the seat draws a card and the
  // turn passes on. Every client shows the same countdown by its own clock.
  updateTurnTimer() {
    const state = this.state;
    const active = !!(state && state.status === 'playing' && Array.isArray(state.hands));
    if (!active) {
      this.turnKey = '';
      this.turnDeadline = 0;
      this.lastTimerSecs = -1;
      if (this.turnLeft !== 0) {
        this.turnLeft = 0;
        this.drawPill();
      }
      return;
    }
    const key = `${state.round || 1}:${state.turn}`;
    const authoritative = this.mode === 'solo' || this.mode === 'host';
    if (key !== this.turnKey) {
      this.turnKey = key;
      this.turnDeadline = Date.now() + TURN_MS;
      this.lastTimerSecs = -1;
      this.settingsFrozenMs = null;
    } else if (this.pickerOpen && authoritative) {
      // Picking a wild colour holds the clock instead of losing the turn.
      this.turnDeadline = Date.now() + TURN_MS;
    } else if (this.settingsOpen) {
      // The settings sheet freezes the turn clock where it stood.
      if (this.settingsFrozenMs === null || this.settingsFrozenMs === undefined) {
        this.settingsFrozenMs = Math.max(0, this.turnDeadline - Date.now());
      }
      this.turnDeadline = Date.now() + this.settingsFrozenMs;
    } else if (this.settingsFrozenMs !== null && this.settingsFrozenMs !== undefined) {
      this.turnDeadline = Date.now() + this.settingsFrozenMs;
      this.settingsFrozenMs = null;
    }
    const remaining = Math.max(0, this.turnDeadline - Date.now());
    const secs = Math.max(0, Math.ceil(remaining / 1000));
    if (secs !== this.lastTimerSecs) {
      this.lastTimerSecs = secs;
      this.turnLeft = secs;
      this.drawPill();
    }
    if (authoritative && remaining <= 0 && !this.pickerOpen && !this.leaving && !this.settingsOpen) {
      this.fireTimeout(state.turn);
    }
  }

  fireTimeout(seat) {
    const state = this.state;
    if (!state || state.status !== 'playing' || state.turn !== seat) return;
    const err = applyAction(state, seat, { type: 'timeout' });
    if (err) return;
    if (seat === this.mySeat) haptic('cardError');
    this.afterStateChange();
  }

  // A Wild Draw card opens a short Doubt window for the next player. The
  // authoritative side (solo, or the room host) closes it when it runs out.
  updateDoubtWindow() {
    const state = this.state;
    const doubt = state && state.status === 'playing' ? state.doubt : null;
    if (!doubt) {
      this.doubtKey = '';
      this.doubtDeadline = 0;
      return;
    }
    const key = `${state.round || 1}:${doubt.seq || 0}:${doubt.by}:${doubt.target}`;
    if (key !== this.doubtKey) {
      this.doubtKey = key;
      this.doubtFrozenMs = null;
      this.doubtDeadline = Date.now() + DOUBT_MS;
      return;
    }
    if (this.settingsOpen) {
      if (this.doubtFrozenMs === null || this.doubtFrozenMs === undefined) {
        this.doubtFrozenMs = Math.max(0, this.doubtDeadline - Date.now());
      }
      this.doubtDeadline = Date.now() + this.doubtFrozenMs;
      return;
    }
    if (this.doubtFrozenMs !== null && this.doubtFrozenMs !== undefined) {
      this.doubtDeadline = Date.now() + this.doubtFrozenMs;
      this.doubtFrozenMs = null;
      return;
    }
    const authoritative = this.mode === 'solo' || this.mode === 'host';
    if (authoritative && Date.now() >= this.doubtDeadline && !this.leaving) {
      this.doubtDeadline = Date.now() + 1000;
      const err = applyAction(state, doubt.target, { type: 'doubtPass' });
      if (!err) this.afterStateChange();
    }
  }

  onDoubt() {
    const state = this.state;
    if (!state || state.status !== 'playing' || !state.doubt) return;
    if (state.doubt.target !== this.mySeat || this.pickerOpen) return;
    haptic('cardPlay');
    this.sendAction({ type: 'doubt' });
  }

  // ---------- reactions & quick messages ----------

  toggleReactions() {
    if (this.chatOpen) return;
    this.reactionsOpen = !this.reactionsOpen;
    haptic('tick');
    this.render();
  }

  pickReaction(index) {
    const def = REACTIONS[index];
    this.reactionsOpen = false;
    if (def) {
      haptic('tick');
      this.sendReaction({ kind: 'icon', value: def.key });
    }
    this.render();
  }

  sendReaction(payload, force = false) {
    const now = Date.now();
    if (!force && now - this.lastReactionAt < 350) return;
    this.lastReactionAt = now;
    if (this.mode !== 'solo' && this.room) this.room.sendReaction(payload);
    if (this.mySeat >= 0) this.showReaction(this.mySeat, payload);
  }

  onRemoteReaction(from, payload) {
    if (!this.state || !Array.isArray(this.state.seats)) return;
    const seat = this.state.seats.findIndex((s) => s.id === from);
    if (seat < 0) return;
    this.showReaction(seat, payload);
  }

  showReaction(seat, payload) {
    if (!payload || typeof payload !== 'object') return;
    const size = this.scale.gameSize;
    const W = size.width;
    const H = size.height;
    const margin = Math.max(10, Math.min(W, H) * 0.035);
    let x;
    let y;
    if (seat === this.mySeat) {
      x = this.handMetrics.cx;
      y = Math.max(150, this.handMetrics.handY - this.handMetrics.handH * 1.25);
    } else {
      const rect = this.chipRects.find((r) => r.index === seat);
      if (rect) {
        x = rect.x + rect.w / 2;
        y = rect.y + rect.h + 34;
      } else {
        x = this.handMetrics.cx;
        y = 140;
      }
    }
    x = Phaser.Math.Clamp(x, margin + 50, W - margin - 50);
    y = Phaser.Math.Clamp(y, 96, H - 170);

    const objs = [];
    if (payload.kind === 'icon') {
      const def = REACTIONS.find((r) => r.key === payload.value);
      if (!def) return;
      this.sfx.reaction(payload);
      const gfx = this.add.graphics().setDepth(60);
      gfx.fillStyle(0x0b1f18, 0.55);
      gfx.fillCircle(0, 4, 30);
      gfx.fillStyle(0xffffff, 0.18);
      gfx.fillCircle(0, 0, 28);
      gfx.lineStyle(2, 0xffffff, 0.55);
      gfx.strokeCircle(0, 0, 28);
      gfx.setPosition(x, y);
      const emoji = this.add.image(x, y, def.emoji).setDepth(61).setScale(0.62);
      objs.push(gfx, emoji);
    } else if (payload.kind === 'text') {
      const raw = typeof payload.value === 'string' ? payload.value : '';
      const text = raw.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
      if (!text) return;
      this.sfx.reaction(payload);
      const label = this.add
        .text(x, y, text, {
          fontFamily: FONT,
          fontSize: '14px',
          fontStyle: '700',
          color: '#14161c',
          align: 'center',
          wordWrap: { width: 170 }
        })
        .setOrigin(0.5)
        .setDepth(61);
      const bw = Math.min(216, Math.max(54, label.width + 26));
      const bh = Math.max(34, label.height + 18);
      const gfx = this.add.graphics().setDepth(60);
      gfx.fillStyle(0x000000, 0.22);
      gfx.fillRoundedRect(-bw / 2 + 1, -bh / 2 + 3, bw, bh, 14);
      gfx.fillStyle(0xfff7e0, 1);
      gfx.fillRoundedRect(-bw / 2, -bh / 2, bw, bh, 14);
      gfx.lineStyle(1.5, 0x14161c, 0.25);
      gfx.strokeRoundedRect(-bw / 2, -bh / 2, bw, bh, 14);
      gfx.fillStyle(0xfff7e0, 1);
      gfx.fillTriangle(-8, bh / 2 - 2, 8, bh / 2 - 2, 0, bh / 2 + 12);
      gfx.setPosition(x, y);
      objs.push(gfx, label);
    } else {
      return;
    }

    const bases = objs.map((o) => o.scaleX);
    objs.forEach((o, i) => {
      o.setAlpha(0);
      o.setScale(bases[i] * 0.4);
      this.tweens.add({ targets: o, scale: bases[i], duration: 200, ease: 'Back.easeOut' });
    });
    this.tweens.add({
      targets: objs,
      alpha: 1,
      y: '-=6',
      duration: 200,
      ease: 'Quad.easeOut',
      onComplete: () => {
        this.time.delayedCall(1500, () => {
          if (!objs.length || !objs[0].active) return;
          this.tweens.add({
            targets: objs,
            y: '-=26',
            alpha: 0,
            duration: 420,
            ease: 'Sine.easeIn',
            onComplete: () => objs.forEach((o) => o.destroy())
          });
        });
      }
    });
  }

  toggleVoice() {
    this.voiceMuted = !this.voiceMuted;
    saveVoiceMuted(this.voiceMuted);
    this.voiceIcon.setTexture(this.voiceMuted ? 'icon-volume-x' : 'icon-volume-2');
    this.voiceText.setText(this.voiceMuted ? 'Voice off' : 'Voice on');
    if (this.voice) this.voice.setMuted(this.voiceMuted);
    haptic('tick');
    this.relayout();
  }

  onVoiceChange() {
    if (!this.scene || !this.scene.isActive || !this.scene.isActive()) return;
    this.updateVoiceIndicators();
  }

  syncVoicePeers() {
    if (!this.voice) return;
    const seats = this.state && Array.isArray(this.state.seats) ? this.state.seats : [];
    const ids = seats.filter((s) => !s.left && s.id !== this.myId).map((s) => s.id);
    const key = ids.slice().sort().join(',');
    if (key === this.voiceSeatsKey) return;
    this.voiceSeatsKey = key;
    this.voice.syncPeers(ids);
  }

  updateVoiceIndicators() {
    const seats = this.state && Array.isArray(this.state.seats) ? this.state.seats : [];
    const voice = this.voice;
    this.opponentViews.forEach((view) => {
      const seat = seats[view.index];
      const live = !!(voice && seat && !seat.left && voice.hasPeer(seat.id));
      if (view.micIcon) view.micIcon.setVisible(live);
    });
  }

  updateVoiceUi() {
    if (!this.scene || !this.scene.isActive || !this.scene.isActive()) return;
    const live = !!(this.voice && this.voice.active);
    this.micText.setText(live ? 'Live' : 'Talk');
    if (live) this.reactionsOpen = false;
    this.render();
  }

  async toggleMic() {
    if (!this.voice) {
      this.flashNotice('Live talk works inside an online room.');
      return;
    }
    if (this.voice.busy) return;
    if (this.voice.active) {
      this.voice.stop();
      haptic('tick');
      this.updateVoiceUi();
      return;
    }
    haptic('cardPlay');
    const started = await this.voice.start();
    this.updateVoiceUi();
    if (started) this.flashNotice('Mic is live — the table can hear you.');
    else this.flashNotice('Allow microphone access to talk live.');
  }

  flashNotice(text) {
    const size = this.scale.gameSize;
    const notice = this.add
      .text(size.width / 2, Math.max(150, this.handMetrics.handY - this.handMetrics.handH * 2.1), text, {
        fontFamily: FONT,
        fontSize: '13px',
        fontStyle: '700',
        color: '#fff7e0',
        backgroundColor: '#13202b',
        padding: { x: 12, y: 8 },
        align: 'center',
        wordWrap: { width: Math.min(260, size.width - 60) }
      })
      .setOrigin(0.5)
      .setDepth(68);
    this.tweens.add({
      targets: notice,
      alpha: 0,
      delay: 1900,
      duration: 400,
      onComplete: () => notice.destroy()
    });
  }

  openChatInput() {
    if (this.chatOpen) return;
    this.reactionsOpen = false;
    this.chatOpen = true;
    haptic('tick');
    if (this.input.keyboard) this.input.keyboard.enabled = false;
    const size = this.scale.gameSize;
    this.chatDim = this.add.rectangle(0, 0, 100, 100, 0x000000, 0.55).setDepth(70).setInteractive();
    this.chatDim.setPosition(size.width / 2, size.height / 2).setScale(size.width / 100, size.height / 100);

    const wrap = document.createElement('div');
    wrap.style.cssText =
      'position:fixed;left:50%;top:30%;transform:translateX(-50%);z-index:30;display:flex;flex-direction:column;align-items:center;gap:10px;width:min(300px,84vw);';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = CHAT_MAX;
    input.placeholder = 'Say something…';
    input.setAttribute('autocomplete', 'off');
    input.style.cssText =
      'width:100%;padding:13px 14px;border-radius:16px;border:2px solid #f2c11b;background:#0b1f18;color:#fff7e0;font:700 17px -apple-system,system-ui,sans-serif;text-align:center;outline:none;box-sizing:border-box;';
    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.textContent = 'Send';
    sendBtn.style.cssText =
      'width:100%;padding:12px 12px;border-radius:16px;border:none;background:#f2c11b;color:#14161c;font:800 17px -apple-system,system-ui,sans-serif;cursor:pointer;';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText =
      'width:100%;padding:10px 12px;border-radius:16px;border:1px solid rgba(255,255,255,0.35);background:rgba(11,31,24,0.9);color:#fff7e0;font:700 14px -apple-system,system-ui,sans-serif;cursor:pointer;';
    wrap.appendChild(input);
    wrap.appendChild(sendBtn);
    wrap.appendChild(cancelBtn);
    document.body.appendChild(wrap);
    this.chatWrap = wrap;
    this.chatInput = input;

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submitChat();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.closeChatInput();
      }
    });
    sendBtn.addEventListener('click', () => this.submitChat());
    cancelBtn.addEventListener('click', () => this.closeChatInput());
    setTimeout(() => {
      try {
        input.focus();
      } catch (err) {
        /* ignore */
      }
    }, 80);
    this.render();
  }

  submitChat() {
    const raw = (this.chatInput && this.chatInput.value) || '';
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
    if (!text) {
      if (this.chatInput) {
        try {
          this.chatInput.focus();
        } catch (err) {
          /* ignore */
        }
      }
      return;
    }
    this.closeChatInput();
    this.sendReaction({ kind: 'text', value: text });
  }

  closeChatInput() {
    if (this.chatWrap && this.chatWrap.parentNode) this.chatWrap.parentNode.removeChild(this.chatWrap);
    this.chatWrap = null;
    this.chatInput = null;
    if (this.chatDim) {
      this.chatDim.destroy();
      this.chatDim = null;
    }
    this.chatOpen = false;
    if (this.input.keyboard) this.input.keyboard.enabled = true;
    if (this.scene && this.scene.isActive && this.scene.isActive()) this.render();
  }

  updateUnoPulse() {
    const lit = this.unoState === 'lit';
    if (lit && !this.unoPulse) {
      this.unoPulse = this.tweens.add({
        targets: [this.unoBg, this.unoText, this.unoHit],
        scale: 1.09,
        duration: 520,
        ease: 'Sine.easeInOut',
        yoyo: true,
        repeat: -1
      });
    } else if (!lit && this.unoPulse) {
      this.unoPulse.stop();
      this.unoPulse = null;
      this.unoBg.setScale(1);
      this.unoText.setScale(1);
      this.unoHit.setScale(1);
    }
  }

  callUno() {
    const state = this.state;
    if (!state || state.status !== 'playing' || this.mySeat < 0) return;
    if (this.settingsOpen || this.scoreVisible) return;
    if (!Array.isArray(state.hands) || !state.hands[this.mySeat]) return;
    if (state.hands[this.mySeat].length !== 1) return;
    if (state.called && state.called[this.mySeat]) return;
    if (this.mode === 'guest' && this.pendingAction) return;

    haptic('unoCall');

    if (this.mode === 'guest') {
      applyAction(this.state, this.mySeat, { type: 'uno' });
      this.pendingAction = true;
      if (this.pendingTimer) this.pendingTimer.remove();
      this.pendingTimer = this.time.delayedCall(1200, () => {
        this.pendingTimer = null;
        this.pendingAction = false;
        this.render();
      });
      if (this.room) this.room.sendAction({ type: 'uno' });
      this.render();
      return;
    }

    const err = applyAction(this.state, this.mySeat, { type: 'uno' });
    if (err) {
      this.messageText.setText(err);
      return;
    }
    this.afterStateChange();
  }

  sendAction(action) {
    if (!this.canAct()) return;
    if (this.mode === 'guest') {
      // Play the move on this device straight away so the table answers at
      // once; the host's next state is the official one and confirms it.
      const err = applyAction(this.state, this.mySeat, action);
      this.pendingAction = true;
      if (this.pendingTimer) this.pendingTimer.remove();
      this.pendingTimer = this.time.delayedCall(1200, () => {
        this.pendingTimer = null;
        this.pendingAction = false;
        this.render();
      });
      if (this.room) this.room.sendAction(action);
      if (err) {
        haptic('cardError');
        this.messageText.setText(err);
        return;
      }
      haptic(action.type === 'play' ? 'cardPlay' : 'cardDraw');
      this.render();
      return;
    }
    const err = applyAction(this.state, this.mySeat, action);
    if (err) {
      haptic('cardError');
      this.messageText.setText(err);
      return;
    }
    haptic(action.type === 'play' ? 'cardPlay' : 'cardDraw');
    this.afterStateChange();
  }

  afterStateChange() {
    if (this.mode === 'host') this.publishState();
    this.render();
  }

  // ---------- hand: tap to play, drag across the cards to pick one ----------

  onHandDown(index, pointer) {
    if (this.handDrag) return;
    const state = this.state;
    if (!state || state.status !== 'playing' || this.mySeat < 0) return;
    if (this.lobbyVisible || this.pickerOpen || this.scoreVisible || this.chatOpen) return;
    this.handDrag = {
      pointerId: pointer ? pointer.id : 0,
      startX: pointer ? pointer.x : 0,
      startY: pointer ? pointer.y : 0,
      moved: false,
      lifted: false
    };
    if (this.selectedIndex !== index) {
      this.selectedIndex = index;
      this.relayout();
    }
  }

  onHandMove(pointer) {
    const drag = this.handDrag;
    if (!drag || !pointer || !pointer.isDown) return;
    if (drag.pointerId !== pointer.id) return;
    const dx = pointer.x - drag.startX;
    const dy = pointer.y - drag.startY;
    if (!drag.moved && (Math.abs(dx) > 10 || Math.abs(dy) > 18)) drag.moved = true;
    if (!drag.moved) return;
    const m = this.handMetrics;
    // Swiping the card up out of the hand lifts it, ready to be played.
    const lifted = dy < -Math.max(34, m.handH * 0.5) || pointer.y < m.handY - m.handH * 0.85;
    let changed = false;
    if (!!drag.lifted !== lifted) {
      drag.lifted = lifted;
      changed = true;
    }
    if (pointer.y >= m.handY - m.handH * 1.5 && pointer.y <= m.handY + m.handH * 0.9) {
      const n = this.handImages.length;
      if (n > 0) {
        let best = this.selectedIndex;
        let bestD = Infinity;
        for (let i = 0; i < n; i++) {
          const img = this.handImages[i];
          const d = Math.abs(img.x - pointer.x);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        if (best !== this.selectedIndex) {
          this.selectedIndex = best;
          haptic('tick');
          changed = true;
        }
      }
    }
    if (changed) this.relayout();
  }

  onHandUp(pointer) {
    const drag = this.handDrag;
    if (!drag) return;
    if (pointer && drag.pointerId !== pointer.id) return;
    this.handDrag = null;
    if (!drag.moved || drag.lifted) {
      // A tap or a swipe up plays the picked card.
      this.relayout();
      this.onCardTapped(this.selectedIndex);
      return;
    }
    // A sideways drag only picks the card; it stays raised where the hand stopped.
    this.relayout();
  }

  onCardTapped(index) {
    const state = this.state;
    if (!state || state.status !== 'playing') return;
    if (state.turn !== this.mySeat) return;
    if (this.mode === 'guest' && this.pendingAction) return;
    const hand = state.hands[this.mySeat] || [];
    const code = hand[index];
    if (!code) return;
    this.selectedIndex = index;
    if (!isPlayable(state, code)) {
      haptic('cardError');
      const img = this.handImages[index];
      if (img) {
        this.tweens.add({
          targets: img,
          x: img.x + 8,
          duration: 55,
          yoyo: true,
          repeat: 1,
          ease: 'Sine.easeInOut'
        });
      }
      this.messageText.setText(
        this.pendingOn(state)
          ? 'Answer the Draw stack with a matching Draw card — or tap the deck to take it.'
          : 'That card does not match the color or number.'
      );
      return;
    }
    const imgFly = this.handImages[index];
    if (imgFly) this.lastPlayedFrom = { x: imgFly.x, y: imgFly.y, scale: imgFly.scale };
    if (code.startsWith('w:')) {
      this.pendingWildIndex = index;
      this.pickerOpen = true;
      this.colorIndex = 0;
      haptic('wild');
      this.render();
      return;
    }
    this.sendAction({ type: 'play', index });
  }

  chooseColor(color) {
    if (!this.pickerOpen || this.pendingWildIndex === null) return;
    const index = this.pendingWildIndex;
    const img = this.handImages[index];
    if (img) this.lastPlayedFrom = { x: img.x, y: img.y, scale: img.scale };
    this.pickerOpen = false;
    this.pendingWildIndex = null;
    this.sendAction({ type: 'play', index, color });
    this.render();
  }

  onDraw() {
    if (!this.canAct()) return;
    const state = this.state;
    if (this.pendingOn(state)) {
      this.sendAction({ type: 'draw' });
      return;
    }
    if (state.drawn && state.drawn.seat === this.mySeat) {
      this.sendAction({ type: 'pass' });
      return;
    }
    this.sendAction({ type: 'draw' });
  }

  moveSelection(dir) {
    if (this.pickerOpen) {
      const count = this.palette().length;
      this.colorIndex = (this.colorIndex + dir + count) % count;
      haptic('tick');
      this.render();
      return;
    }
    if (!this.canAct()) return;
    const hand = this.state.hands[this.mySeat] || [];
    if (hand.length === 0) return;
    this.selectedIndex = (this.selectedIndex + dir + hand.length) % hand.length;
    haptic('tick');
    this.render();
  }

  keyPrimary() {
    if (this.scoreVisible || this.settingsOpen) return;
    if (this.lobbyVisible) {
      if (this.mode === 'host' && this.state && this.state.status === 'lobby') this.hostStartGame();
      return;
    }
    if (this.state && this.state.status === 'over') {
      this.again();
      return;
    }
    if (this.pickerOpen) {
      this.chooseColor(this.palette()[this.colorIndex]);
      return;
    }
    if (!this.canAct()) return;
    const hand = this.state.hands[this.mySeat] || [];
    if (hand[this.selectedIndex]) this.onCardTapped(this.selectedIndex);
  }

  keySecondary() {
    if (!this.canAct()) return;
    if (this.pendingOn(this.state)) {
      this.sendAction({ type: 'draw' });
      return;
    }
    if (this.state.drawn && this.state.drawn.seat === this.mySeat) {
      this.sendAction({ type: 'pass' });
    }
  }

  keyDraw() {
    if (this.canAct()) this.onDraw();
  }

  keyNumber(n) {
    if (this.pickerOpen) {
      if (this.palette()[n - 1]) this.chooseColor(this.palette()[n - 1]);
      return;
    }
    if (!this.canAct()) return;
    const hand = this.state.hands[this.mySeat] || [];
    if (hand[n - 1]) {
      this.selectedIndex = n - 1;
      this.onCardTapped(n - 1);
    }
  }

  scheduleBot() {
    if (this.mode !== 'solo' || this.botTimer || this.settingsOpen) return;
    const state = this.state;
    if (!state || state.status !== 'playing') return;
    const seat = state.turn;
    if (!state.seats[seat] || !state.seats[seat].bot) return;
    this.botTimer = this.time.delayedCall(950, () => {
      this.botTimer = null;
      const s = this.state;
      if (!s || s.status !== 'playing' || s.turn !== seat) return;
      let action = aiAction(s, seat);
      let err = applyAction(s, seat, action);
      if (err) {
        action = { type: 'draw' };
        err = applyAction(s, seat, action);
      }
      haptic(action.type === 'play' ? 'cardPlay' : 'cardDraw');
      this.afterStateChange();
    });
  }
}
