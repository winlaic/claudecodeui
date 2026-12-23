import { readFileSync, writeFileSync } from 'node:fs';

// Glisse 1.0.2 hardcodes segmented lens dispersion. Keep its optics and animation,
// exposing the same setting as Glass until upstream provides this control.
const replacements = [
  ['const dispersion = Number.isFinite(split) ? Math.max(0, split) : options.dispersion;',
    'const dispersion = Number.isFinite(split) ? Math.max(0, split) * (options.dispersionScale ?? 1) : options.dispersion;'],
  ['strengthProperty: "--lg-segment-bend",\n\tdispersion: .1,',
    'strengthProperty: "--lg-segment-bend",\n\tdispersion: .1,\n\tdispersionProperty: "--lg-glass-dispersion",\n\tdispersionScale: 1 / 6,'],
  ['function selectionMaps({ width, height, radius, exponent = 2 }) {',
    'function selectionMaps({ width, height, radius, exponent = 2 }, dispersion) {'],
  ['255 * (.65 + .35 * (peak ? bands[channel] / peak : 0))',
    '255 * (1 - Math.min(1, dispersion / .6) * .35 * (1 - (peak ? bands[channel] / peak : 0)))'],
  ['255 * (.85 + .15 * (top ? wide[channel] / top : 0))',
    '255 * (1 - Math.min(1, dispersion / .6) * .15 * (1 - (top ? wide[channel] / top : 0)))'],
  ['function selectionLens(shape) {', 'function selectionLens(shape, dispersion) {'],
  ['shape.exponent ?? 2\n\t].join("-");', 'shape.exponent ?? 2,\n\t\tdispersion\n\t].join("-");'],
  ['const { displacement, highlight, brightHighlight, scale } = selectionMaps(shape);',
    'const { displacement, highlight, brightHighlight, scale } = selectionMaps(shape, dispersion);'],
  ['\tfor (const [name, factor, values] of [\n\t\t[\n\t\t\t"r",\n\t\t\t1.035,',
    '\tif (dispersion === 0) filter.append(svg("feDisplacementMap", { in: "SourceGraphic", in2: "field", scale, xChannelSelector: "R", yChannelSelector: "G" }));\n\telse {\n\tfor (const [name, factor, values] of [\n\t\t[\n\t\t\t"r",\n\t\t\t1 + .035 * dispersion / .6,'],
  ['\t\t\t"b",\n\t\t\t.965,', '\t\t\t"b",\n\t\t\t1 - .035 * dispersion / .6,'],
  ['\tcontainer().append(filter);\n\tconst result = {\n\t\tfilter: `url("#${id}")`,',
    '\t}\n\tcontainer().append(filter);\n\tconst result = {\n\t\tfilter: `url("#${id}")`,'],
  ['const { filter, rim, brightRim } = selectionLens(shape);',
    'const split = parseFloat(getComputedStyle(element).getPropertyValue("--lg-glass-dispersion"));\n\tconst dispersion = Number.isFinite(split) ? Math.max(0, split) : .6;\n\tconst { filter, rim, brightRim } = selectionLens(shape, dispersion);'],
];

for (const file of ['index.js', 'index.cjs']) {
  const path = new URL(`../node_modules/glisse/dist/${file}`, import.meta.url);
  let source = readFileSync(path, 'utf8');
  for (const [before, after] of replacements) {
    if (source.includes(after)) continue;
    if (source.split(before).length !== 2) throw new Error(`Glisse patch no longer matches ${file}; review it before upgrading.`);
    source = source.replace(before, after);
  }
  writeFileSync(path, source);
}
