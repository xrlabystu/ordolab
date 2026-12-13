export type LodLevel = 'far' | 'mid' | 'near';

export type ExportQuality = 'draft' | 'standard' | 'high' | 'archival';

export interface ViewerLodParams {
  mode: 'viewer';
  level: LodLevel;
  pxPerMm: number;
  mobileMode?: boolean;
  economyMode?: boolean;
  targetSegmentPxOverride?: number;
}

export interface ExportTessellationParams {
  mode: 'export';
  exportQuality: ExportQuality;
  chordErrorMm: number;
  minArcSegments: number;
  maxArcSegments: number;
  deterministic: true;
  texelDensityPxPerMeter?: number;
  includeUV?: boolean;
  includeTangents?: boolean;
  includeAO?: boolean;
}

export type TessellationModeParams = ViewerLodParams | ExportTessellationParams;

export interface ExportQualityPreset {
  quality: ExportQuality;
  label: string;
  chordErrorMm: number;
  minArcSegments: number;
  maxArcSegments: number;
  description: string;
}

export const EXPORT_QUALITY_PRESETS: Record<ExportQuality, ExportQualityPreset> = {
  draft: {
    quality: 'draft',
    label: 'Черновик (Draft)',
    chordErrorMm: 2.0,
    minArcSegments: 6,
    maxArcSegments: 32,
    description: 'Быстрый экспорт для предпросмотра (ошибка хорды 2.0 мм)',
  },
  standard: {
    quality: 'standard',
    label: 'Стандарт (Standard)',
    chordErrorMm: 1.0,
    minArcSegments: 10,
    maxArcSegments: 64,
    description: 'Сбалансированная сетка (ошибка хорды 1.0 мм)',
  },
  high: {
    quality: 'high',
    label: 'Высокое (High)',
    chordErrorMm: 0.5,
    minArcSegments: 14,
    maxArcSegments: 128,
    description: 'Высокая точность под текстурирование (0.5 мм)',
  },
  archival: {
    quality: 'archival',
    label: 'Архивное (Archival)',
    chordErrorMm: 0.15,
    minArcSegments: 20,
    maxArcSegments: 256,
    description: 'Максимальная точность обломов (ошибка хорды 0.15 мм)',
  },
};

export function createExportTessellationParams(
  quality: ExportQuality = 'high',
  overrides: Partial<Omit<ExportTessellationParams, 'mode' | 'deterministic'>> = {}
): ExportTessellationParams {
  const preset = EXPORT_QUALITY_PRESETS[quality] ?? EXPORT_QUALITY_PRESETS.high;
  const minArc = Math.max(
    4,
    Math.round(overrides.minArcSegments ?? preset.minArcSegments)
  );
  const maxArc = Math.max(
    minArc,
    Math.round(overrides.maxArcSegments ?? preset.maxArcSegments)
  );
  const chordErrorMm =
    typeof overrides.chordErrorMm === 'number' &&
    Number.isFinite(overrides.chordErrorMm) &&
    overrides.chordErrorMm > 0
      ? Math.max(0.02, Math.min(20, overrides.chordErrorMm))
      : preset.chordErrorMm;

  return {
    mode: 'export',
    exportQuality: quality,
    chordErrorMm,
    minArcSegments: minArc,
    maxArcSegments: maxArc,
    deterministic: true,
    texelDensityPxPerMeter: overrides.texelDensityPxPerMeter ?? 2048,
    includeUV: overrides.includeUV ?? true,
    includeTangents: overrides.includeTangents ?? true,
    includeAO: overrides.includeAO ?? false,
  };
}

export interface LodConfig {
  level: LodLevel;
  targetSegmentPx: number;
  minArcSegments: number;
  maxArcSegments: number;
  revolveSegments: number;
  loftStepsPerSpan: number;
  sweepPathSegmentsPerArc: number;
  splineSubdivisions: number;
  triangleBudget: number;
  maxChordErrorOverrideMm?: number;
  deterministicExport?: boolean;
}

export const DESKTOP_TRIANGLE_BUDGET = 500_000;
export const MOBILE_TRIANGLE_BUDGET = 150_000;

export const LOD_THRESHOLDS = {
  // Ratio = cameraDistanceMm / max(boundingRadiusMm, 1)
  nearEnterRatio: 1.75,
  nearExitRatio: 2.1,
  farEnterRatio: 4.8,
  farExitRatio: 4.1,
} as const;

export function getLodConfig(
  level: LodLevel,
  options: {
    mobileMode?: boolean;
    economyMode?: boolean;
    targetSegmentPxOverride?: number;
  } = {}
): LodConfig {
  const isMobile = Boolean(options.mobileMode);
  const isEconomy = Boolean(options.economyMode);
  const triangleBudget = isMobile
    ? MOBILE_TRIANGLE_BUDGET
    : DESKTOP_TRIANGLE_BUDGET;

  let baseTargetPx: number;
  let revolveSegments: number;
  let loftStepsPerSpan: number;
  let sweepPathSegmentsPerArc: number;
  let splineSubdivisions: number;

  switch (level) {
    case 'near':
      baseTargetPx = isMobile ? 5 : 3;
      revolveSegments = isMobile ? 48 : 88;
      loftStepsPerSpan = isMobile ? 16 : 28;
      sweepPathSegmentsPerArc = isMobile ? 28 : 56;
      splineSubdivisions = isMobile ? 24 : 44;
      break;
    case 'mid':
      baseTargetPx = isMobile ? 10 : 6;
      revolveSegments = isMobile ? 32 : 52;
      loftStepsPerSpan = isMobile ? 10 : 18;
      sweepPathSegmentsPerArc = isMobile ? 18 : 32;
      splineSubdivisions = isMobile ? 14 : 24;
      break;
    case 'far':
      baseTargetPx = isMobile ? 18 : 13;
      revolveSegments = isMobile ? 18 : 26;
      loftStepsPerSpan = isMobile ? 6 : 10;
      sweepPathSegmentsPerArc = isMobile ? 10 : 16;
      splineSubdivisions = isMobile ? 8 : 12;
      break;
  }

  if (isEconomy) {
    baseTargetPx = Math.round(baseTargetPx * 1.6);
    revolveSegments = Math.max(12, Math.round(revolveSegments * 0.6));
    loftStepsPerSpan = Math.max(4, Math.round(loftStepsPerSpan * 0.6));
    sweepPathSegmentsPerArc = Math.max(8, Math.round(sweepPathSegmentsPerArc * 0.6));
    splineSubdivisions = Math.max(6, Math.round(splineSubdivisions * 0.6));
  }

  if (
    typeof options.targetSegmentPxOverride === 'number' &&
    Number.isFinite(options.targetSegmentPxOverride) &&
    options.targetSegmentPxOverride > 0
  ) {
    baseTargetPx = options.targetSegmentPxOverride;
  }

  return {
    level,
    targetSegmentPx: baseTargetPx,
    minArcSegments: level === 'near' ? 8 : 4,
    maxArcSegments: isMobile ? 128 : 256,
    revolveSegments,
    loftStepsPerSpan,
    sweepPathSegmentsPerArc,
    splineSubdivisions,
    triangleBudget,
  };
}

/**
 * Deterministic chord-error arc segment count independent of camera distance / screen pxPerMm.
 */
export function computeExportArcSegments(
  arcLengthMm: number,
  radiusMm: number,
  totalAngleRad: number,
  params: Pick<ExportTessellationParams, 'chordErrorMm' | 'minArcSegments' | 'maxArcSegments'>
): number {
  const min = Math.max(2, params.minArcSegments);
  const max = Math.max(min, params.maxArcSegments);
  const eps = Math.max(0.01, params.chordErrorMm);

  let segments = min;
  if (radiusMm > eps && totalAngleRad > 0) {
    const cosArg = Math.max(-1, Math.min(1, 1 - eps / radiusMm));
    const maxStepTheta = 2 * Math.acos(cosArg);
    if (maxStepTheta > 1e-6) {
      segments = Math.max(segments, Math.ceil(totalAngleRad / maxStepTheta - 1e-9));
    }
  } else if (arcLengthMm > 0) {
    const metricStepMm = Math.max(0.5, eps * 3);
    segments = Math.max(segments, Math.ceil(arcLengthMm / metricStepMm - 1e-9));
  }

  return Math.min(max, Math.max(min, segments));
}

/**
 * Converts deterministic ExportTessellationParams into a LodConfig decoupled from any viewer LOD/budget.
 */
export function exportParamsToLodConfig(
  exportParams: ExportTessellationParams,
  referenceRadiusMm = 120
): LodConfig {
  const min = Math.max(4, exportParams.minArcSegments);
  const max = Math.max(min, exportParams.maxArcSegments);
  const eps = Math.max(0.02, exportParams.chordErrorMm);
  const safeRadius = Math.max(20, referenceRadiusMm);

  const sweep90 = computeExportArcSegments(
    safeRadius * (Math.PI * 0.5),
    safeRadius,
    Math.PI * 0.5,
    exportParams
  );
  const revolve360 = computeExportArcSegments(
    safeRadius * Math.PI * 2,
    safeRadius,
    Math.PI * 2,
    exportParams
  );
  const splineSegs = Math.min(
    max,
    Math.max(min, Math.ceil(16 / Math.sqrt(eps)))
  );
  const loftSteps = Math.min(
    max,
    Math.max(6, Math.ceil(14 / Math.sqrt(eps)))
  );

  return {
    level: 'near',
    targetSegmentPx: Math.max(0.5, eps * 4),
    minArcSegments: min,
    maxArcSegments: max,
    revolveSegments: Math.min(Math.max(max, 64), Math.max(16, revolve360)),
    loftStepsPerSpan: loftSteps,
    sweepPathSegmentsPerArc: sweep90,
    splineSubdivisions: splineSegs,
    triangleBudget: Number.POSITIVE_INFINITY,
    maxChordErrorOverrideMm: eps,
    deterministicExport: true,
  };
}

/**
 * Selects the next LOD level using hysteresis deadbands so camera zoom near a threshold does not flicker.
 */
export function selectLodWithHysteresis(
  currentLod: LodLevel,
  cameraDistanceMm: number,
  boundingRadiusMm: number
): LodLevel {
  const safeRadius = Math.max(boundingRadiusMm, 1);
  const ratio = Math.max(0.01, cameraDistanceMm / safeRadius);

  if (currentLod === 'near') {
    if (ratio >= LOD_THRESHOLDS.farEnterRatio) return 'far';
    if (ratio >= LOD_THRESHOLDS.nearExitRatio) return 'mid';
    return 'near';
  }

  if (currentLod === 'far') {
    if (ratio <= LOD_THRESHOLDS.nearEnterRatio) return 'near';
    if (ratio <= LOD_THRESHOLDS.farExitRatio) return 'mid';
    return 'far';
  }

  // currentLod === 'mid'
  if (ratio <= LOD_THRESHOLDS.nearEnterRatio) return 'near';
  if (ratio >= LOD_THRESHOLDS.farEnterRatio) return 'far';
  return 'mid';
}

export function estimatePxPerMm(
  cameraDistanceMm: number,
  fovDeg: number,
  viewportHeightPx: number
): number {
  const safeDist = Math.max(1, cameraDistanceMm);
  const halfFovRad = ((fovDeg || 45) * Math.PI) / 360;
  const visibleHeightMm = Math.max(1, 2 * safeDist * Math.tan(halfFovRad));
  return Math.max(0.05, (viewportHeightPx || 720) / visibleHeightMm);
}

/**
 * Maximum chord-to-arc sagitta error: R * (1 - cos(theta / 2)).
 */
export function computeMaxChordError(radiusMm: number, thetaRad: number): number {
  if (!(radiusMm > 0) || !(thetaRad > 0)) return 0;
  return radiusMm * (1 - Math.cos(thetaRad / 2));
}

export function computeArcSegments(
  arcLengthMm: number,
  pxPerMm: number,
  targetSegmentPx: number,
  options: {
    min?: number;
    max?: number;
    radiusMm?: number;
    totalAngleRad?: number;
    maxChordErrorMm?: number;
    deterministicExport?: boolean;
  } = {}
): number {
  const min = Math.max(2, options.min ?? 4);
  const max = Math.max(min, options.max ?? 256);

  if (options.deterministicExport && options.maxChordErrorMm && options.maxChordErrorMm > 0) {
    return computeExportArcSegments(
      arcLengthMm,
      options.radiusMm ?? 0,
      options.totalAngleRad ?? 0,
      {
        chordErrorMm: options.maxChordErrorMm,
        minArcSegments: min,
        maxArcSegments: max,
      }
    );
  }

  const safeTargetPx = Math.max(0.5, targetSegmentPx || 6);
  const arcLengthPx = Math.max(0, arcLengthMm) * Math.max(0.01, pxPerMm);
  let segments = Math.ceil(arcLengthPx / safeTargetPx - 1e-9);

  if (
    options.maxChordErrorMm &&
    options.maxChordErrorMm > 0 &&
    options.radiusMm &&
    options.radiusMm > options.maxChordErrorMm &&
    options.totalAngleRad &&
    options.totalAngleRad > 0
  ) {
    // R * (1 - cos(theta / (2 * N))) <= eps  =>  cos(...) >= 1 - eps / R
    const cosArg = Math.max(-1, Math.min(1, 1 - options.maxChordErrorMm / options.radiusMm));
    const maxStepTheta = 2 * Math.acos(cosArg);
    if (maxStepTheta > 1e-6) {
      const chordMinSegs = Math.ceil(options.totalAngleRad / maxStepTheta - 1e-9);
      segments = Math.max(segments, chordMinSegs);
    }
  }

  return Math.min(max, Math.max(min, segments));
}

export function downgradeLodLevel(level: LodLevel): LodLevel {
  if (level === 'near') return 'mid';
  if (level === 'mid') return 'far';
  return 'far';
}

export interface AutoLodSample {
  fps: number;
  timestampMs: number;
}

/**
 * Tracks rolling frame rate and recommends LOD downgrade if FPS drops below threshold for >= 2000ms.
 */
export class AutoLodMonitor {
  private lowFpsStartMs: number | null = null;
  private readonly fpsThreshold: number;
  private readonly sustainDurationMs: number;

  constructor(fpsThreshold = 45, sustainDurationMs = 2000) {
    this.fpsThreshold = fpsThreshold;
    this.sustainDurationMs = sustainDurationMs;
  }

  public reset(): void {
    this.lowFpsStartMs = null;
  }

  public evaluate(fps: number, nowMs: number): { shouldDowngrade: boolean } {
    if (!Number.isFinite(fps) || fps <= 0) {
      return { shouldDowngrade: false };
    }
    if (fps < this.fpsThreshold) {
      if (this.lowFpsStartMs === null) {
        this.lowFpsStartMs = nowMs;
        return { shouldDowngrade: false };
      }
      if (nowMs - this.lowFpsStartMs >= this.sustainDurationMs) {
        this.lowFpsStartMs = nowMs;
        return { shouldDowngrade: true };
      }
      return { shouldDowngrade: false };
    }
    this.lowFpsStartMs = null;
    return { shouldDowngrade: false };
  }
}
