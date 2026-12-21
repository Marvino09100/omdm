import type { Background, PolicyConfig } from './types';

/**
 * Vordefinierte Hintergründe: Grundfarbe plus weiche Farbflächen (x, y und Radius in Prozent).
 * Dieselben Werte nutzt der Android-Agent (Backgrounds.kt) – bei Änderungen beide anpassen.
 */
export interface Preset { id: string; name: string; base: string; light: boolean; blobs: [string, number, number, number][] }

export const PRESETS: Preset[] = [
  { id: 'aurora', name: 'Polarlicht', base: '#0B1026', light: false, blobs: [['#22D3EE', 15, 20, 55], ['#A855F7', 85, 25, 50], ['#10B981', 50, 95, 60]] },
  { id: 'ocean', name: 'Ozean', base: '#031B34', light: false, blobs: [['#0EA5E9', 20, 80, 60], ['#1E40AF', 80, 20, 55], ['#14B8A6', 90, 90, 45]] },
  { id: 'sunset', name: 'Sonnenuntergang', base: '#2A0A2E', light: false, blobs: [['#F97316', 20, 90, 60], ['#EC4899', 80, 30, 55], ['#FACC15', 50, 100, 40]] },
  { id: 'forest', name: 'Wald', base: '#052E16', light: false, blobs: [['#22C55E', 25, 25, 50], ['#065F46', 80, 70, 60], ['#84CC16', 90, 10, 35]] },
  { id: 'midnight', name: 'Mitternacht', base: '#020617', light: false, blobs: [['#1E3A8A', 30, 30, 55], ['#312E81', 80, 80, 55], ['#0F766E', 90, 10, 30]] },
  { id: 'lavender', name: 'Lavendel', base: '#2E1065', light: false, blobs: [['#C084FC', 20, 30, 55], ['#F0ABFC', 85, 70, 50], ['#818CF8', 50, 100, 50]] },
  { id: 'ember', name: 'Glut', base: '#1C0A00', light: false, blobs: [['#DC2626', 20, 30, 55], ['#F59E0B', 80, 80, 55], ['#7C2D12', 90, 10, 45]] },
  { id: 'graphite', name: 'Graphit', base: '#111827', light: false, blobs: [['#374151', 20, 20, 60], ['#4B5563', 80, 90, 55], ['#1F2937', 90, 10, 40]] },
  { id: 'rose', name: 'Rosé', base: '#4C0519', light: false, blobs: [['#FB7185', 20, 80, 55], ['#F472B6', 85, 25, 50], ['#FDA4AF', 50, 0, 40]] },
  { id: 'sand', name: 'Sand', base: '#FDF6E3', light: true, blobs: [['#FCD34D', 15, 20, 50], ['#FDBA74', 85, 80, 55], ['#FEF3C7', 60, 40, 50]] },
  { id: 'glacier', name: 'Gletscher', base: '#E0F2FE', light: true, blobs: [['#93C5FD', 20, 80, 55], ['#A5F3FC', 80, 20, 50], ['#FFFFFF', 50, 50, 40]] },
  { id: 'meadow', name: 'Frühling', base: '#ECFCCB', light: true, blobs: [['#86EFAC', 20, 30, 55], ['#FDE68A', 80, 80, 50], ['#A7F3D0', 90, 10, 45]] },
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];

export function presetCss(p: Preset): string {
  const layers = p.blobs.map(([c, x, y, r]) => `radial-gradient(${r}% ${r}% at ${x}% ${y}%, ${c} 0%, ${c}00 100%)`);
  return [...layers, p.base].join(', ');
}

/** CSS-Hintergrund für die Vorschau; Bilder liefert der Aufrufer als (Blob-)URL. */
export function backgroundCss(bg: Background, imageUrl?: string | null): string {
  switch (bg.type) {
    case 'color': return bg.color;
    case 'gradient': return `linear-gradient(${(bg.angle + 180) % 360}deg, ${bg.color}, ${bg.color2})`;
    case 'image': case 'slideshow': case 'daily':
      return imageUrl ? `center / cover no-repeat url("${imageUrl}"), #0f172a` : '#0f172a';
    default: return presetCss(presetById(bg.preset));
  }
}

export const FONT_CSS: Record<PolicyConfig['appearance']['font'], { fontFamily: string; fontWeight?: number; fontStretch?: string }> = {
  modern: { fontFamily: 'Roboto, "Segoe UI", system-ui, sans-serif' },
  light: { fontFamily: 'Roboto, "Segoe UI", system-ui, sans-serif', fontWeight: 300 },
  condensed: { fontFamily: '"Roboto Condensed", "Arial Narrow", "Segoe UI", sans-serif', fontStretch: 'condensed' },
  serif: { fontFamily: '"Noto Serif", Georgia, serif' },
  mono: { fontFamily: '"Roboto Mono", Consolas, monospace' },
};
