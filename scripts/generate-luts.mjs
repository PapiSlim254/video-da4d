#!/usr/bin/env node
/**
 * Generates the built-in cinematic LUTs shipped with Video D4D.
 * Each look is a pure function over normalised RGB, sampled on a 33³ grid and
 * written as a Resolve-compatible 3D .cube (red varying fastest).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'assets', 'luts');
const SIZE = 33;

const clamp = (v) => Math.min(1, Math.max(0, v));
const smooth = (t) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (v, amount) => clamp((v - 0.5) * amount + 0.5);
const saturate = (r, g, b, amount) => {
  const l = luma(r, g, b);
  return [clamp(l + (r - l) * amount), clamp(l + (g - l) * amount), clamp(l + (b - l) * amount)];
};
const lift = (v, amount) => clamp(amount + v * (1 - amount));
const gain = (v, white) => clamp(v * white);

const looks = {
  'Teal & Orange': (r, g, b) => {
    [r, g, b] = saturate(r, g, b, 1.08);
    r = contrast(r, 1.12);
    g = contrast(g, 1.1);
    b = contrast(b, 1.12);
    const l = luma(r, g, b);
    const shadow = smooth(1 - l * 1.6);
    const highlight = smooth((l - 0.35) * 1.8);
    r = clamp(r - 0.035 * shadow + 0.07 * highlight);
    g = clamp(g + 0.03 * shadow + 0.025 * highlight);
    b = clamp(b + 0.055 * shadow - 0.045 * highlight);
    return [r, g, b];
  },
  'Warm Film': (r, g, b) => {
    r = lift(contrast(r, 1.05), 0.018);
    g = lift(contrast(g, 1.02), 0.014);
    b = lift(contrast(b, 1.0), 0.03);
    const l = luma(r, g, b);
    const warm = smooth((l - 0.25) * 1.5);
    r = clamp(r + 0.06 * warm);
    g = clamp(g + 0.022 * warm);
    b = clamp(b - 0.05 * warm);
    // gentle green in the mids, like print stock
    g = clamp(g + 0.012 * smooth(1 - Math.abs(l - 0.5) * 3));
    return [r, g, b];
  },
  'Bleach Bypass': (r, g, b) => {
    const l = luma(r, g, b);
    r = clamp(r * 0.55 + l * 0.45);
    g = clamp(g * 0.55 + l * 0.45);
    b = clamp(b * 0.55 + l * 0.45);
    r = contrast(r, 1.32);
    g = contrast(g, 1.3);
    b = contrast(b, 1.34);
    return [r, g, b];
  },
  'Faded Matte': (r, g, b) => {
    [r, g, b] = saturate(r, g, b, 0.82);
    r = lift(r, 0.075);
    g = lift(g, 0.07);
    b = lift(b, 0.085);
    r = gain(r, 0.96);
    g = gain(g, 0.955);
    b = gain(b, 0.94);
    const l = luma(r, g, b);
    const shadow = smooth(1 - l * 1.7);
    r = clamp(r - 0.02 * shadow);
    g = clamp(g + 0.012 * shadow);
    b = clamp(b + 0.03 * shadow);
    return [r, g, b];
  },
  Noir: (r, g, b) => {
    const l = luma(r, g, b);
    const v = contrast(l, 1.38);
    const cool = smooth((v - 0.45) * 1.6);
    return [clamp(v - 0.012 * (1 - cool)), clamp(v + 0.006 * cool), clamp(v + 0.028 * cool)];
  },
  'Kenya Gold': (r, g, b) => {
    [r, g, b] = saturate(r, g, b, 1.18);
    r = contrast(r, 1.08);
    g = contrast(g, 1.04);
    b = contrast(b, 1.02);
    const l = luma(r, g, b);
    const sun = smooth((l - 0.2) * 1.5);
    r = clamp(r + 0.1 * sun);
    g = clamp(g + 0.05 * sun);
    b = clamp(b - 0.075 * sun);
    r = lift(r, 0.01);
    g = lift(g, 0.012);
    b = lift(b, 0.02);
    return [r, g, b];
  },
  'Coastal': (r, g, b) => {
    r = contrast(r, 1.03);
    g = contrast(g, 1.06);
    b = contrast(b, 1.1);
    const l = luma(r, g, b);
    r = clamp(r - 0.05 * smooth(l));
    g = clamp(g + 0.028 * smooth(l));
    b = clamp(b + 0.06 * smooth(l));
    r = clamp(r * 0.96);
    g = clamp(g * 1.0);
    b = clamp(b * 1.05);
    return [r, g, b];
  },
  Punch: (r, g, b) => {
    [r, g, b] = saturate(r, g, b, 1.38);
    r = contrast(r, 1.16);
    g = contrast(g, 1.14);
    b = contrast(b, 1.16);
    r = lift(r, 0.005);
    g = lift(g, 0.005);
    b = lift(b, 0.008);
    const l = luma(r, g, b);
    const highlight = smooth((l - 0.5) * 2);
    r = clamp(r + 0.03 * highlight);
    g = clamp(g + 0.015 * highlight);
    b = clamp(b + 0.02 * highlight);
    return [r, g, b];
  },
};

const slug = (name) =>
  name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

mkdirSync(outDir, { recursive: true });

for (const [name, fn] of Object.entries(looks)) {
  const lines = [
    `# ${name} — built-in look for Video D4D`,
    `TITLE "${name}"`,
    `LUT_3D_SIZE ${SIZE}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    '',
  ];

  for (let bi = 0; bi < SIZE; bi++) {
    for (let gi = 0; gi < SIZE; gi++) {
      for (let ri = 0; ri < SIZE; ri++) {
        const r = ri / (SIZE - 1);
        const g = gi / (SIZE - 1);
        const b = bi / (SIZE - 1);
        const out = fn(r, g, b);
        lines.push(
          `${out[0].toFixed(5)} ${out[1].toFixed(5)} ${out[2].toFixed(5)}`
        );
      }
    }
  }

  const file = join(outDir, `${slug(name)}.cube`);
  writeFileSync(file, lines.join('\n') + '\n');
  console.log(`wrote ${file}`);
}
