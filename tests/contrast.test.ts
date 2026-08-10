import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

function colorToken(name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
  expect(match, `CSS token --${name} must be defined as a six-digit hex color`).not.toBeNull();
  return match![1];
}

function linearChannel(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const values = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  return 0.2126 * linearChannel(values[0]) + 0.7152 * linearChannel(values[1]) + 0.0722 * linearChannel(values[2]);
}

function contrast(left: string, right: string): number {
  const [lighter, darker] = [luminance(left), luminance(right)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

test("focus ring has at least 3:1 contrast against adjacent dashboard backgrounds", () => {
  const focus = colorToken("focus-ring");
  expect(css).toMatch(/:focus-visible[^\{]*\{[^}]*var\(--focus-ring\)/s);
  for (const background of ["surface", "page-background", "accent-soft"]) {
    expect(contrast(focus, colorToken(background)), `${background} focus contrast`).toBeGreaterThanOrEqual(3);
  }
});

test("primary and secondary text meet WCAG contrast on dashboard surfaces", () => {
  for (const foreground of ["text", "muted"]) {
    expect(
      contrast(colorToken(foreground), colorToken("surface")),
      `${foreground} surface contrast`,
    ).toBeGreaterThanOrEqual(4.5);
  }
});

test("native control boundaries have at least 3:1 contrast on white", () => {
  const border = colorToken("control-border");
  expect(contrast(border, colorToken("surface"))).toBeGreaterThanOrEqual(3);
  expect(css).toMatch(/border:\s*1px solid var\(--control-border\)/);
});

test("responsive styles keep native controls touchable without page overflow", () => {
  expect(css).toMatch(/button\s*,\s*input\s*,\s*select\s*\{[^}]*font:\s*inherit/s);
  expect(css).toMatch(/button[^}]*min-height:\s*44px/s);
  expect(css).toMatch(/select:focus-visible/);
  expect(css).toMatch(/@media\s*\(max-width:\s*760px\)/);
  expect(css).toMatch(/\.summary-grid\s*\{[^}]*grid/s);
  expect(css).not.toMatch(/\.dashboard-section\s*\{[^}]*overflow:\s*clip/s);
});
