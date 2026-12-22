import type { ParamExpr } from '@/lib/parts-library';
import {
  decodeParam,
  type CompiledItemResult,
  type ConstructorElement,
} from '@/lib/cad-engine';
import { findElementById } from '@/lib/element-tree';
import { getCompiledTreeBoundsSvg } from '@/lib/marquee-selection';

export const MAX_HISTORY_STEPS = 100;
export const COALESCE_WINDOW_MS = 800;

export const DIMENSIONLESS_KEYS = new Set(['quarter', 'd', 'left']);
export const IS_STATIC_EXPORT = process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true';

export function makeId(): string {
  return `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getArgMultiplier(expr: ParamExpr | boolean | undefined): number {
  if (typeof expr === 'number') return expr;
  if (typeof expr === 'boolean') return expr ? 1 : 0;
  if (expr === 'part') return 1;
  return decodeParam(expr ?? 0, { part: 1 });
}

export function makePartExpr(coeff: number): ParamExpr {
  const rounded = Math.round(coeff * 10000) / 10000;
  if (rounded === 0) return 0;
  if (rounded === 1) return 'part';
  return ['part', '*', rounded];
}

export function formatNum(val: number, decimals = 2): string {
  const rounded = Math.round(val * 1000) / 1000;
  if (Math.abs(rounded) < 1e-6) return '0';
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(decimals).replace(/\.?0+$/, '');
}

export function formatModulesAndParts(
  totalParts: number,
  moduleParts: 12 | 18
): string {
  const absP = Math.abs(totalParts);
  const m = Math.floor(absP / moduleParts);
  const rem = absP - m * moduleParts;
  if (m === 0) return `${formatNum(totalParts)} п.`;
  return `${m} м. ${formatNum(rem)} п.`;
}

export function formatRulerModulesAndParts(
  spanMm: number,
  partMm: number,
  moduleParts: 12 | 18
): string {
  const safePart = Math.max(0.01, partMm);
  const totalParts = Math.abs(spanMm) / safePart;
  const rounded = Math.round(totalParts * 1000) / 1000;
  const snapped =
    Math.abs(rounded - Math.round(rounded)) < 1e-4
      ? Math.round(rounded)
      : rounded;
  let m = Math.floor((snapped + 1e-6) / moduleParts);
  let rem = Math.max(0, Math.round((snapped - m * moduleParts) * 1000) / 1000);
  if (rem >= moduleParts - 1e-4) {
    m += 1;
    rem = 0;
  }
  const remStr = formatNum(rem).replace('.', ',');
  if (m === 0) {
    return `${remStr}p`;
  }
  return `${m}m ${remStr}p`;
}

export function lerpHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const parse = (hex: string) => {
    const h = hex.replace('#', '');
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const r = Math.round(r1 + (r2 - r1) * clamped);
  const g = Math.round(g1 + (g2 - g1) * clamped);
  const b = Math.round(b1 + (b2 - b1) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
}

export function getGridPalette(isDark: boolean, brightnessPct: number) {
  const clamped = Math.max(0, Math.min(200, brightnessPct));
  const opacity = clamped <= 100 ? clamped / 100 : 1;
  const boost = clamped > 100 ? (clamped - 100) / 100 : 0;

  if (isDark) {
    return {
      opacity,
      minor: lerpHexColor('#171717', '#333333', boost),
      major: lerpHexColor('#262626', '#525252', boost),
      superMajor: lerpHexColor('#3A3A3A', '#737373', boost),
      baseline: lerpHexColor('#525252', '#A3A3A3', boost),
      label: lerpHexColor('#A3A3A3', '#F5F5F5', boost),
      labelOpacity: clamped === 0 ? 0 : clamped <= 100 ? Math.max(0.2, opacity) : 1,
    };
  }

  return {
    opacity,
    minor: lerpHexColor('#EEF2F6', '#CBD5E1', boost),
    major: lerpHexColor('#CBD5E1', '#94A3B8', boost),
    superMajor: lerpHexColor('#94A3B8', '#475569', boost),
    baseline: lerpHexColor('#94A3B8', '#334155', boost),
    label: lerpHexColor('#64748B', '#1E293B', boost),
    labelOpacity: clamped === 0 ? 0 : clamped <= 100 ? Math.max(0.25, opacity) : 1,
  };
}

export function parseNumericInput(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
    return null;
  }
  const n = Number(trimmed);
  if (Number.isFinite(n)) return n;
  const frac = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac && Number(frac[2]) !== 0) {
    return Number(frac[1]) / Number(frac[2]);
  }
  return null;
}

export function findCompiledById(
  items: CompiledItemResult[],
  targetId: string | null
): CompiledItemResult | undefined {
  if (!targetId) return undefined;
  for (const item of items) {
    if (item.instanceId === targetId) return item;
    if (item.children) {
      const found = findCompiledById(item.children, targetId);
      if (found) return found;
    }
  }
  return undefined;
}

export interface ElementRenderContext {
  el: ConstructorElement;
  index: number;
  parentId: string | null;
  siblingsLength: number;
  compiledItem: CompiledItemResult | undefined;
}

export function findElementRenderContext(
  list: ConstructorElement[],
  compiledList: CompiledItemResult[],
  targetId: string | null,
  parentId: string | null = null
): ElementRenderContext | null {
  if (!targetId) return null;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const compiledItem = compiledList[i];
    if (item.id === targetId) {
      return {
        el: item,
        index: i,
        parentId,
        siblingsLength: list.length,
        compiledItem,
      };
    }
    if (item.isGroup && item.children && item.children.length > 0) {
      const nested = findElementRenderContext(
        item.children,
        compiledItem?.children ?? [],
        targetId,
        item.id
      );
      if (nested) return nested;
    }
  }
  return null;
}

export function getCompiledItemBoundsSvg(item: CompiledItemResult): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} | null {
  return getCompiledTreeBoundsSvg(item);
}

export function expandAncestorsInTree(
  items: ConstructorElement[],
  targetId: string
): { items: ConstructorElement[]; changed: boolean } {
  let anyChanged = false;
  const next = items.map((item) => {
    if (item.id === targetId) {
      return item;
    }
    if (item.isGroup && item.children) {
      const childRes = expandAncestorsInTree(item.children, targetId);
      const containsTarget =
        childRes.changed || Boolean(findElementById(item.children, targetId));
      if (containsTarget && (item.collapsed || childRes.changed)) {
        anyChanged = true;
        return {
          ...item,
          collapsed: false,
          children: childRes.items,
        };
      }
    }
    return item;
  });
  return { items: anyChanged ? next : items, changed: anyChanged };
}
