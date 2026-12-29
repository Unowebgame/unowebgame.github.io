// Player preferences kept between sessions on this device.

const DIFFICULTY_KEY = 'uno-difficulty';

export const DIFFICULTIES = ['easy', 'normal', 'hard'];

export const DIFFICULTY_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

export function loadDifficulty() {
  try {
    const value = window.localStorage.getItem(DIFFICULTY_KEY);
    if (DIFFICULTIES.includes(value)) return value;
  } catch (err) {
    /* storage can be blocked in some webviews */
  }
  return 'normal';
}

export function saveDifficulty(level) {
  if (!DIFFICULTIES.includes(level)) return;
  try {
    window.localStorage.setItem(DIFFICULTY_KEY, level);
  } catch (err) {
    /* ignore */
  }
}

const PLAYERS_KEY = 'uno-players';

export const PLAYER_COUNTS = [2, 3];

export const PLAYER_LABELS = { 2: '2 players', 3: '3 players' };

export function loadPlayers() {
  try {
    const value = Number(window.localStorage.getItem(PLAYERS_KEY));
    if (PLAYER_COUNTS.includes(value)) return value;
  } catch (err) {
    /* ignore */
  }
  return 2;
}

export function savePlayers(count) {
  if (!PLAYER_COUNTS.includes(count)) return;
  try {
    window.localStorage.setItem(PLAYERS_KEY, String(count));
  } catch (err) {
    /* ignore */
  }
}

const MODE_KEY = 'uno-mode';

export const GAME_MODES = ['classic', 'flip'];

export const MODE_LABELS = { classic: 'UNO', flip: 'UNO Flip' };

export function loadGameMode() {
  try {
    const value = window.localStorage.getItem(MODE_KEY);
    if (GAME_MODES.includes(value)) return value;
  } catch (err) {
    /* ignore */
  }
  return 'classic';
}

export function saveGameMode(mode) {
  if (!GAME_MODES.includes(mode)) return;
  try {
    window.localStorage.setItem(MODE_KEY, mode);
  } catch (err) {
    /* ignore */
  }
}

const TARGET_KEY = 'uno-target';

export const TARGET_POINTS = [100, 200, 300, 500];

export function loadTarget() {
  try {
    const value = Number(window.localStorage.getItem(TARGET_KEY));
    if (TARGET_POINTS.includes(value)) return value;
  } catch (err) {
    /* ignore */
  }
  return 100;
}

export function saveTarget(points) {
  if (!TARGET_POINTS.includes(points)) return;
  try {
    window.localStorage.setItem(TARGET_KEY, String(points));
  } catch (err) {
    /* ignore */
  }
}

const VOICE_KEY = 'uno-voice-muted';

export function loadVoiceMuted() {
  try {
    return window.localStorage.getItem(VOICE_KEY) === '1';
  } catch (err) {
    return false;
  }
}

export function saveVoiceMuted(muted) {
  try {
    window.localStorage.setItem(VOICE_KEY, muted ? '1' : '0');
  } catch (err) {
    /* ignore */
  }
}

const NAME_KEY = 'uno-name';

export function cleanName(raw, fallback) {
  const text = String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14);
  return text || fallback || 'Player';
}

export function loadName() {
  try {
    const value = window.localStorage.getItem(NAME_KEY);
    if (typeof value === 'string') return cleanName(value, '');
  } catch (err) {
    /* ignore */
  }
  return '';
}

export function saveName(name) {
  const clean = cleanName(name, '');
  if (!clean) return;
  try {
    window.localStorage.setItem(NAME_KEY, clean);
  } catch (err) {
    /* ignore */
  }
}
