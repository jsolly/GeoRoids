type Vec2 = { x: number; y: number };

export function thrusterFlameGeometry(
  x: number,
  y: number,
  angle: number,
  radius: number,
  lengthRatio: number,
  coreRatio: number,
  rearOverride?: Vec2
): {
  rear: Vec2;
  left: Vec2;
  right: Vec2;
  tip: Vec2;
  coreLeft: Vec2;
  coreRight: Vec2;
  coreTip: Vec2;
} {
  const rear = rearOverride ?? {
    x: x - radius * 0.8 * Math.cos(angle),
    y: y + radius * 0.8 * Math.sin(angle),
  };
  const flameLength = radius * lengthRatio;
  const coreLength = flameLength * coreRatio;
  const halfWidth = radius * 0.2;
  const coreHalf = halfWidth * 0.55;
  return {
    rear,
    left: {
      x: rear.x + Math.sin(angle) * halfWidth,
      y: rear.y + Math.cos(angle) * halfWidth,
    },
    right: {
      x: rear.x - Math.sin(angle) * halfWidth,
      y: rear.y - Math.cos(angle) * halfWidth,
    },
    tip: {
      x: rear.x - Math.cos(angle) * flameLength,
      y: rear.y + Math.sin(angle) * flameLength,
    },
    coreLeft: {
      x: rear.x + Math.sin(angle) * coreHalf,
      y: rear.y + Math.cos(angle) * coreHalf,
    },
    coreRight: {
      x: rear.x - Math.sin(angle) * coreHalf,
      y: rear.y - Math.cos(angle) * coreHalf,
    },
    coreTip: {
      x: rear.x - Math.cos(angle) * coreLength,
      y: rear.y + Math.sin(angle) * coreLength,
    },
  };
}
