export type GridUnit = 'parts' | 'mm';
export type GridStepMode = 'auto' | 'manual';

export const DEFAULT_CANVAS_FONT_SCALE = 100;
export const MIN_CANVAS_FONT_SCALE = 65;
export const MAX_CANVAS_FONT_SCALE = 180;

export const CANVAS_FONT_SCALE_PRESETS: ReadonlyArray<{
  label: string;
  value: number;
}> = [
  { label: 'Мельче', value: 75 },
  { label: 'Норма', value: 100 },
  { label: 'Крупнее', value: 130 },
  { label: 'Макс', value: 165 },
];

export function clampCanvasFontScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CANVAS_FONT_SCALE;
  return Math.round(
    Math.min(MAX_CANVAS_FONT_SCALE, Math.max(MIN_CANVAS_FONT_SCALE, value))
  );
}

export function scaleCanvasFontPx(
  basePx: number,
  fontScalePercent: number
): number {
  const safeBase = Number.isFinite(basePx) ? basePx : 10;
  return (safeBase * clampCanvasFontScale(fontScalePercent)) / 100;
}

export interface GridLevelConfig {
  minorStepMm: number;
  majorStepMm: number;
  superMajorStepMm: number | null;
  minorTierLabel: string;
  majorTierLabel: string;
  minorStepDisplay: string;
  majorStepDisplay: string;
  isAutoCoarsened: boolean;
}

export interface ChessboardConfig {
  cellMm: number;
  unitLabel: '1 п.' | '1 м.';
  cellPx: number;
}

export function computeChessboardConfig({
  zoom,
  partMm,
  moduleParts,
}: {
  zoom: number;
  partMm: number;
  moduleParts: 12 | 18;
}): ChessboardConfig {
  const safeZoom = Math.max(0.01, zoom);
  const safePartMm = Math.max(0.1, partMm);
  const partPx = safePartMm * safeZoom;
  const minPartCellPx = 8;

  if (partPx >= minPartCellPx) {
    return {
      cellMm: safePartMm,
      unitLabel: '1 п.',
      cellPx: partPx,
    };
  }

  const moduleMm = safePartMm * moduleParts;
  return {
    cellMm: moduleMm,
    unitLabel: '1 м.',
    cellPx: moduleMm * safeZoom,
  };
}

export function formatGridNum(val: number, decimals = 3): string {
  const rounded = Math.round(val * 1000) / 1000;
  if (Math.abs(rounded) < 1e-6) return '0';
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(decimals).replace(/\.?0+$/, '');
}

export function formatMetricStep(mm: number): string {
  if (mm >= 1000 && Math.abs(mm % 1000) < 1e-6) {
    return `${formatGridNum(mm / 1000)} м`;
  }
  if (mm >= 100 && Math.abs(mm % 100) < 1e-6) {
    return `${formatGridNum(mm / 100)} дм (${formatGridNum(mm)} мм)`;
  }
  return `${formatGridNum(mm)} мм`;
}

export function formatPartsStep(parts: number, moduleParts: 12 | 18): string {
  if (Math.abs(parts - moduleParts) < 1e-6) {
    return `${moduleParts} п. (1 м.)`;
  }
  if (parts > moduleParts && Math.abs(parts % moduleParts) < 1e-6) {
    return `${formatGridNum(parts / moduleParts)} м. (${formatGridNum(parts)} п.)`;
  }
  return `${formatGridNum(parts)} п.`;
}

export function formatGridAxisLabel(
  valueMm: number,
  stepMm: number,
  gridUnit: GridUnit,
  partMm: number,
  moduleParts: 12 | 18
): string {
  if (gridUnit === 'mm') {
    if (Math.abs(valueMm) < 1e-6) return '0';
    if (stepMm >= 1000 || (stepMm >= 500 && Math.abs(valueMm % 1000) < 1e-4)) {
      return `${formatGridNum(valueMm / 1000)}м`;
    }
    if (stepMm >= 100) {
      return `${formatGridNum(valueMm / 100)}дм`;
    }
    return `${formatGridNum(valueMm)}мм`;
  }

  const valueParts = valueMm / partMm;
  const stepParts = stepMm / partMm;
  if (Math.abs(valueParts) < 1e-5) return '0';
  if (
    stepParts >= moduleParts ||
    (stepParts >= moduleParts / 2 && Math.abs(valueParts % moduleParts) < 1e-4)
  ) {
    return `${formatGridNum(valueParts / moduleParts)}м`;
  }
  return `${formatGridNum(valueParts)}п`;
}

export function formatRulerSpanLabel(
  spanMm: number,
  gridUnit: GridUnit,
  partMm: number,
  moduleParts: 12 | 18
): string {
  if (gridUnit === 'mm') {
    const roundedMm = Math.round(Math.abs(spanMm) * 100) / 100;
    const str = formatGridNum(roundedMm, 2).replace('.', ',');
    return `${str}мм`;
  }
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
  const remStr = formatGridNum(rem, 2).replace('.', ',');
  if (m === 0) {
    return `${remStr}p`;
  }
  return `${m}m ${remStr}p`;
}

function getMetricTierLabel(mm: number): string {
  if (mm >= 1000) return 'Метры';
  if (mm >= 100) return 'Дециметры';
  return 'Миллиметры';
}

function getPartsTierLabel(parts: number, moduleParts: 12 | 18): string {
  if (Math.abs(parts - moduleParts) < 1e-5) return `${moduleParts} парт (1 м.)`;
  if (parts > moduleParts) return 'Модули';
  return 'Парты';
}

const METRIC_LADDER_MM = [
  0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000,
];

function getPartsLadder(moduleParts: 12 | 18): number[] {
  if (moduleParts === 18) {
    return [0.025, 0.05, 0.125, 0.25, 0.5, 1, 2, 3, 6, 9, 18, 36, 54, 90, 180, 360, 900, 1800];
  }
  return [0.025, 0.05, 0.125, 0.25, 0.5, 1, 2, 3, 6, 12, 24, 36, 60, 120, 240, 600, 1200];
}

export function computeGridConfig({
  zoom,
  partMm,
  moduleParts,
  gridUnit,
  gridStepMode,
  manualStep,
}: {
  zoom: number;
  partMm: number;
  moduleParts: 12 | 18;
  gridUnit: GridUnit;
  gridStepMode: GridStepMode;
  manualStep: number;
}): GridLevelConfig {
  const safeZoom = Math.max(0.01, zoom);
  const safePartMm = Math.max(0.1, partMm);
  const minMinorPx = 14;
  const minMajorPx = 64;

  if (gridUnit === 'mm') {
    let minorStepMm: number;
    let isAutoCoarsened = false;

    if (gridStepMode === 'manual' && manualStep > 0) {
      const desired = Math.max(0.1, manualStep);
      if (desired * safeZoom >= 9) {
        minorStepMm = desired;
      } else {
        isAutoCoarsened = true;
        const multipliers = [2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000];
        const mult =
          multipliers.find((m) => desired * m * safeZoom >= 12) ??
          Math.ceil(12 / (desired * safeZoom));
        minorStepMm = desired * mult;
      }
    } else {
      minorStepMm =
        METRIC_LADDER_MM.find((c) => c * safeZoom >= minMinorPx) ??
        METRIC_LADDER_MM[METRIC_LADDER_MM.length - 1];
    }

    let majorStepMm: number;
    if (gridStepMode === 'manual' && manualStep > 0 && !isAutoCoarsened) {
      if (
        minorStepMm < 100 &&
        Math.abs(100 % minorStepMm) < 1e-5 &&
        100 * safeZoom >= 48
      ) {
        majorStepMm = 100;
      } else if (
        minorStepMm < 1000 &&
        Math.abs(1000 % minorStepMm) < 1e-5 &&
        1000 * safeZoom >= 48
      ) {
        majorStepMm = 1000;
      } else {
        majorStepMm = minorStepMm * 5 * safeZoom >= 48 ? minorStepMm * 5 : minorStepMm * 10;
      }
    } else {
      const majorCandidates = METRIC_LADDER_MM.filter(
        (c) =>
          c > minorStepMm &&
          c * safeZoom >= minMajorPx &&
          Math.abs(c / minorStepMm - Math.round(c / minorStepMm)) < 1e-5
      );
      const preferredDecade = majorCandidates.find((c) =>
        [10, 100, 1000, 10000].includes(c)
      );
      majorStepMm =
        preferredDecade && preferredDecade * safeZoom <= 420
          ? preferredDecade
          : (majorCandidates[0] ?? minorStepMm * 10);
    }

    let superMajorStepMm: number | null = null;
    if (majorStepMm < 100 && 100 * safeZoom <= 2200) {
      superMajorStepMm = 100;
    } else if (majorStepMm < 1000 && 1000 * safeZoom <= 2200) {
      superMajorStepMm = 1000;
    }

    return {
      minorStepMm,
      majorStepMm,
      superMajorStepMm,
      minorTierLabel: getMetricTierLabel(minorStepMm),
      majorTierLabel: getMetricTierLabel(superMajorStepMm ?? majorStepMm),
      minorStepDisplay: formatMetricStep(minorStepMm),
      majorStepDisplay: formatMetricStep(majorStepMm),
      isAutoCoarsened,
    };
  }

  // Parts mode
  const ladder = getPartsLadder(moduleParts);
  let minorStepParts: number;
  let isAutoCoarsened = false;

  if (gridStepMode === 'manual' && manualStep > 0) {
    const desired = Math.max(0.05, manualStep);
    if (desired * safePartMm * safeZoom >= 9) {
      minorStepParts = desired;
    } else {
      isAutoCoarsened = true;
      const multipliers = [2, 3, 4, 6, moduleParts, moduleParts * 2, moduleParts * 5, moduleParts * 10];
      const mult =
        multipliers.find((m) => desired * m * safePartMm * safeZoom >= 12) ??
        Math.ceil(12 / (desired * safePartMm * safeZoom));
      minorStepParts = desired * mult;
    }
  } else {
    minorStepParts =
      ladder.find((c) => c * safePartMm * safeZoom >= minMinorPx) ??
      ladder[ladder.length - 1];
  }

  let majorStepParts: number;
  if (gridStepMode === 'manual' && manualStep > 0 && !isAutoCoarsened) {
    if (
      minorStepParts < moduleParts &&
      Math.abs(moduleParts / minorStepParts - Math.round(moduleParts / minorStepParts)) < 1e-5 &&
      moduleParts * safePartMm * safeZoom >= 48 &&
      moduleParts * safePartMm * safeZoom <= 480
    ) {
      majorStepParts = moduleParts;
    } else {
      majorStepParts =
        minorStepParts * 6 * safePartMm * safeZoom >= 48
          ? minorStepParts * 6
          : minorStepParts * 10;
    }
  } else {
    const majorCandidates = ladder.filter(
      (c) =>
        c > minorStepParts &&
        c * safePartMm * safeZoom >= minMajorPx &&
        Math.abs(c / minorStepParts - Math.round(c / minorStepParts)) < 1e-5
    );
    const preferredModule = majorCandidates.find(
      (c) => Math.abs(c - moduleParts) < 1e-5
    );
    majorStepParts =
      preferredModule && preferredModule * safePartMm * safeZoom <= 420
        ? preferredModule
        : (majorCandidates[0] ?? minorStepParts * 6);
  }

  const minorStepMm = minorStepParts * safePartMm;
  const majorStepMm = majorStepParts * safePartMm;
  const moduleMm = moduleParts * safePartMm;

  const superMajorStepMm =
    majorStepParts < moduleParts && moduleMm * safeZoom <= 2200 ? moduleMm : null;

  return {
    minorStepMm,
    majorStepMm,
    superMajorStepMm,
    minorTierLabel: getPartsTierLabel(minorStepParts, moduleParts),
    majorTierLabel: getPartsTierLabel(
      superMajorStepMm ? moduleParts : majorStepParts,
      moduleParts
    ),
    minorStepDisplay: formatPartsStep(minorStepParts, moduleParts),
    majorStepDisplay: formatPartsStep(majorStepParts, moduleParts),
    isAutoCoarsened,
  };
}

export function snapPointToGridNode(
  pt: { x: number; y: number },
  stepMm: number
): { x: number; y: number } {
  const safeStep = Math.max(1e-4, stepMm);
  const clean = (v: number) => {
    const snapped = Math.round(v / safeStep) * safeStep;
    const rounded = Math.round(snapped * 1e6) / 1e6;
    return Object.is(rounded, -0) ? 0 : rounded;
  };
  return {
    x: clean(pt.x),
    y: clean(pt.y),
  };
}

export interface RulerBounds2D {
  minX: number;
  maxX: number;
  /** Minimum SVG Y (= -CAD_Y) */
  minY: number;
  /** Maximum SVG Y (= -CAD_Y) */
  maxY: number;
  snappedCursor: { x: number; y: number } | null;
}

export function computeCurveRulerBounds({
  anchorPoints,
  densePoints,
  cursorWorld,
  minorStepMm,
  includeCursor,
}: {
  anchorPoints: ReadonlyArray<{ x: number; y: number }>;
  densePoints: ReadonlyArray<{ x: number; y: number }>;
  cursorWorld: { x: number; y: number } | null;
  minorStepMm: number;
  includeCursor: boolean;
}): RulerBounds2D | null {
  if (anchorPoints.length === 0) return null;

  const snappedCursor =
    includeCursor && cursorWorld
      ? snapPointToGridNode(cursorWorld, minorStepMm)
      : null;

  if (anchorPoints.length < 2 && !snappedCursor) return null;

  const basePts =
    anchorPoints.length >= 2 && densePoints.length > 0
      ? densePoints
      : anchorPoints;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const expand = (p: { x: number; y: number }) => {
    const px = p.x === 0 ? 0 : p.x;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    const sy = p.y === 0 ? 0 : -p.y;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  };

  for (const p of basePts) {
    expand(p);
  }
  if (snappedCursor) {
    expand(snappedCursor);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { minX, maxX, minY, maxY, snappedCursor };
}
