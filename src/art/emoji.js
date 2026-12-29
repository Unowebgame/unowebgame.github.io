// Reaction "emojis" taken from the device's own colour emoji font and baked
// into textures, so they look like the real emoji people know instead of flat
// drawn glyphs.

const EMOJI = {
  'emoji-thumbs-up': '👍',
  'emoji-party': '🎉',
  'emoji-laugh': '😂',
  'emoji-wow': '😮',
  'emoji-mic': '🎤'
};

const EMOJI_FONT = '"Apple Color Emoji", "Noto Color Emoji", "Segoe UI Emoji", "EmojiOne Color", sans-serif';

export function buildEmojiTextures(scene) {
  for (const key of Object.keys(EMOJI)) {
    if (scene.textures.exists(key)) continue;
    const glyph = EMOJI[key];
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 96, 96);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `72px ${EMOJI_FONT}`;
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 3;
    ctx.fillText(glyph, 48, 52);
    scene.textures.addCanvas(key, canvas);
  }
}
