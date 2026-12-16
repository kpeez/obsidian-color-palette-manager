import { normalizeHex } from "./palettes";

export type WcagGrade = "AAA" | "AA" | "AA Large" | "Fail";

export interface BestTextContrast {
  onWhite: number;
  onBlack: number;
  bestOn: "white" | "black";
  bestRatio: number;
  grade: WcagGrade;
}

function linearize(channel8: number): number {
  const c = channel8 / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const normalized = normalizeHex(hex);
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function wcagGrade(ratio: number): WcagGrade {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3.0) return "AA Large";
  return "Fail";
}

export function bestTextContrast(hex: string): BestTextContrast {
  const onWhite = contrastRatio(hex, "#FFFFFF");
  const onBlack = contrastRatio(hex, "#000000");
  const bestOn: "white" | "black" = onWhite >= onBlack ? "white" : "black";
  const bestRatio = Math.max(onWhite, onBlack);
  return { onWhite, onBlack, bestOn, bestRatio, grade: wcagGrade(bestRatio) };
}
