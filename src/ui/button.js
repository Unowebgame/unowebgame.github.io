// A rounded button built from a Graphics face, a Text label and an
// invisible interactive Rectangle on top (rectangles keep reliable bounds).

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
  bg.fillStyle(fill, fillAlpha);
  bg.fillRoundedRect(-width / 2, -height / 2, width, height, radius);
  if (strokeAlpha > 0) {
    bg.lineStyle(2, stroke, strokeAlpha);
    bg.strokeRoundedRect(-width / 2, -height / 2, width, height, radius);
  }
  bg.setPosition(x, y);

  const text = scene.add
    .text(x, y, label, {
      fontFamily: '-apple-system, system-ui, sans-serif',
      fontSize: `${fontSize}px`,
      fontStyle: '700',
      color: textColor
    })
    .setOrigin(0.5)
    .setDepth(depth + 1);

  const hit = scene.add
    .rectangle(x, y, width, height, 0x000000, 0)
    .setDepth(depth + 2)
    .setInteractive({ useHandCursor: true });

  hit.on('pointerdown', () => {
    if (onClick) onClick();
  });

  return {
    bg,
    text,
    hit,
    setPosition(nx, ny) {
      bg.setPosition(nx, ny);
      text.setPosition(nx, ny);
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
