export type LodLevel = 'far' | 'mid' | 'near';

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
  } = {}
): number {
  const min = Math.max(2, options.min ?? 4);
  const max = Math.max(min, options.max ?? 256);
  const safeTargetPx = Math.max(0.5, targetSegmentPx || 6);
  const arcLengthPx = Math.max(0, arcLengthMm) * Math.max(0.01, pxPerMm);
  let segments = Math.ceil(arcLengthPx / safeTargetPx);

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
      const chordMinSegs = Math.ceil(options.totalAngleRad / maxStepTheta);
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
