/** Rounded rectangular glass: a flat interior and a smooth, inward-refracting bevel. */
export function generateBevelMap(width: number, height: number, cornerRadius: number): { displacement: string; reflection: string } | undefined {
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!context) return undefined;
  const w = canvas.width; const h = canvas.height;
  const radius = Math.min(cornerRadius * scale, w / 2, h / 2);
  const bevel = Math.min(18 * scale, radius, w / 4, h / 4);
  const image = context.createImageData(w, h);
  const reflection = context.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const offset = (y * w + x) * 4;
    image.data[offset] = 128; image.data[offset + 2] = 128; image.data[offset + 3] = 255;
    if (!bevel || (x >= radius && x < w - radius && y >= bevel && y < h - bevel)
      || (y >= radius && y < h - radius && x >= bevel && x < w - bevel)) continue;
    const px = x + 0.5 - w / 2; const py = y + 0.5 - h / 2;
    const qx = Math.abs(px) - w / 2 + radius; const qy = Math.abs(py) - h / 2 + radius;
    const cx = Math.max(qx, 0); const cy = Math.max(qy, 0);
    const distance = radius - Math.min(Math.max(qx, qy), 0) - Math.hypot(cx, cy);
    if (distance < 0 || distance >= bevel) continue;
    const length = Math.hypot(cx, cy);
    const nx = length ? cx / length * Math.sign(px) : qx > qy ? Math.sign(px) : 0;
    const ny = length ? cy / length * Math.sign(py) : qy >= qx ? Math.sign(py) : 0;
    // Finite edge slope; both slope and curvature meet the flat window continuously.
    const u = 1 - distance / bevel;
    const slope = 1.2 * u * u * (3 - 2 * u);
    const thickness = 12 + bevel / scale * 1.2 * (0.5 - u ** 3 + 0.5 * u ** 4);
    const vertical = 1 / Math.hypot(1, slope);
    const normal = slope * vertical;
    const eta = 1 / 1.5;
    const refractedVertical = Math.sqrt(1 - eta * eta * normal * normal);
    const lateral = (refractedVertical - eta * vertical) * normal;
    // shortcut: one-entry refraction, use two interfaces if a background air gap is needed.
    const displacement = thickness * lateral / (eta + (refractedVertical - eta * vertical) * vertical);
    const inside = Math.min(1, (bevel - distance) / (2 * scale));
    // Blend only the inner join; the host's rounded clip already antialiases the outer contour.
    image.data[offset] = Math.round(255 * (0.5 - nx * displacement / 24));
    image.data[offset + 1] = Math.round(inside * inside * (3 - 2 * inside) * 255);
    image.data[offset + 2] = Math.round(255 * (0.5 - ny * displacement / 24));
    // The same normal lights the curved shoulder, so the highlight bends continuously around each corner.
    const facingLight = Math.max(0, -nx * 0.6 - ny * 0.8);
    const facingAway = Math.max(0, nx * 0.6 + ny * 0.8);
    const rim = Math.exp(-distance / (1.2 * scale));
    const reflectionStrength = normal * (0.13 * facingLight ** 2
      + 0.32 * rim * (0.55 + 0.45 * (facingLight - facingAway))
      + 0.85 * (1 - vertical) ** 5 - 0.085 * facingAway ** 2 - 0.045 * Math.exp(-distance / (2 * scale)));
    const tone = reflectionStrength >= 0 ? 255 : 0;
    reflection.data[offset] = tone; reflection.data[offset + 1] = tone; reflection.data[offset + 2] = tone;
    reflection.data[offset + 3] = Math.round(Math.abs(reflectionStrength) * 255);
  }
  context.putImageData(image, 0, 0);
  const displacement = canvas.toDataURL();
  context.putImageData(reflection, 0, 0);
  return { displacement, reflection: canvas.toDataURL() };
}
