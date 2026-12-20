/** Rounded rectangular glass: a flat interior and a smooth, inward-refracting bevel. */
export function generateBevelMap(width: number, height: number, cornerRadius: number): string | undefined {
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const w = canvas.width; const h = canvas.height;
  const radius = Math.min(cornerRadius * scale, w / 2, h / 2);
  const bevel = Math.min(14 * scale, radius, w / 4, h / 4);
  const image = context.createImageData(w, h);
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
    const weight = Math.sin((1 - distance / bevel) * Math.PI / 2) ** 2;
    // Red/blue encode the inward normal; green is an independent edge-only alpha mask.
    image.data[offset] = Math.round(127.5 - nx * weight * 127.5);
    image.data[offset + 1] = Math.round(weight * 255);
    image.data[offset + 2] = Math.round(127.5 - ny * weight * 127.5);
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}
