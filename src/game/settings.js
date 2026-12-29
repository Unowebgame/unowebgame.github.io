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
