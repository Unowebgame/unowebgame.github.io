// A rounded 3D button: a raised face with a darker lip underneath, a soft
// drop shadow, a glossy top and a slim highlight rim, plus an invisible
// interactive Rectangle on top (rectangles keep reliable bounds).

function shade(color, factor) {
  const r = Math.min(255, Math.max(0, Math.round(((color >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((color >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((color & 255) * factor)));
  return (r << 16) | (g << 8) | b;
}

export function makeButton(scene, config) {
  const {
    x = 0,
    y = 0,
    width = 180,
    height = 50,
    label = '',
    fontSize = 18,
    fill = 0xf2c11b,
    fillAlpha = 1,
    textColor = '#14161c',
    stroke = 0xffffff,
    strokeAlpha = 0,
    radius = 14,
    depth = 40,
    onClick
  } = config;

  const bg = scene.add.graphics().setDepth(depth);
  const lipH = Math.max(3, Math.round(height * 0.1));
  const lipColor = shade(fill, 0.5);
  bg.fillStyle(0x000000, 0.3);
  bg.fillRoundedRect(-width / 2, -height / 2 + lipH + 3, width, height, radius);
  bg.fillStyle(lipColor, fillAlpha);
  bg.fillRoundedRect(-width / 2, -height / 2 + lipH, width, height, radius);
  bg.fillStyle(fill, fillAlpha);
  bg.fillRoundedRect(-width / 2, -height / 2, width, height - lipH + 1, radius);
  bg.fillStyle(0xffffff, fill === 0xf2c11b ? 0.32 : 0.14);
  bg.fillRoundedRect(
    -width / 2 + 4,
    -height / 2 + 3,
    width - 8,
    Math.max(6, (height - lipH) * 0.42),
    Math.max(4, radius - 3)
  );
  bg.lineStyle(1.5, 0xffffff, 0.34);
  bg.strokeRoundedRect(-width / 2 + 0.75, -height / 2 + 0.75, width - 1.5, height - lipH, Math.max(4, radius - 0.75));
  if (strokeAlpha > 0) {
    bg.lineStyle(2, stroke, strokeAlpha);
    bg.strokeRoundedRect(-width / 2, -height / 2, width, height - lipH, radius);
  }
  bg.setPosition(x, y);

  const text = scene.add
    .text(x, y - lipH * 0.35, label, {
      fontFamily: '-apple-system, system-ui, sans-serif',
      fontSize: `${fontSize}px`,
      fontStyle: '800',
      color: textColor
    })
    .setOrigin(0.5)
    .setDepth(depth + 1);
  if (text.setShadow) text.setShadow(0, 2, 'rgba(0,0,0,0.35)', 2);

  const hit = scene.add
    .rectangle(x, y, width, height, 0x000000, 0)
    .setDepth(depth + 2)
    .setInteractive({ useHandCursor: true });

  hit.on('pointerdown', () => {
    if (onClick) onClick();
  });

  const textOffset = -lipH * 0.35;
  return {
    bg,
    text,
    hit,
    setPosition(nx, ny) {
      bg.setPosition(nx, ny);
      text.setPosition(nx, ny + textOffset);
      hit.setPosition(nx, ny);
      return this;
    },
    setLabel(value) {
      text.setText(value);
      return this;
    },
    setVisible(visible) {
      bg.setVisible(visible);
      text.setVisible(visible);
      hit.setVisible(visible);
      if (hit.input) hit.input.enabled = visible;
      return this;
    }
  };
}
