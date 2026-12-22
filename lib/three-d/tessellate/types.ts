import {
  type ExportQuality,
  type ExportTessellationParams,
  type LodLevel,
} from '../lod';
import {
  type CompositionPathCurveSpec,
} from '@/lib/composition';
import {
  type Profile2D,
} from '../profile';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type SemanticElementType =
  | 'horizontal_cornice'
  | 'window_sill'
  | 'raking_cornice_left'
  | 'raking_cornice_right'
  | 'mitre_joint'
  | 'tympanum'
  | 'window_frame'
  | 'profile_moldings'
  | 'caps';

export type MaterialZone = 'stone' | 'plaster' | 'metal';

export interface ElementTriangleRange {
  elementId: string;
  elementName: string;
  startIndex: number;
  count: number;
}

export interface SemanticTriangleRange {
  semanticType: SemanticElementType;
  materialZone: MaterialZone;
  tags: string[];
  startIndex: number;
  count: number;
  elementIds: string[];
}

export interface TessellationMeta {
  operator:
    | 'extrude'
    | 'sweep'
    | 'revolve'
    | 'loft'
    | 'hybrid'
    | 'square'
    | 'pediment'
    | 'opening';
  triangleCount: number;
  vertexCount: number;
  lodLevel: LodLevel;
  effectiveTargetSegmentPx: number;
  lodDowngraded: boolean;
  maxChordErrorMm: number;
  hasApproxSplines: boolean;
  elementRanges: ElementTriangleRange[];
  semanticRanges?: SemanticTriangleRange[];
  uvStrategy?: 'arc-length-parametric';
  texelDensityPxPerMeter?: number;
  uvReferenceTextureSizePx?: number;
  exportQuality?: ExportQuality;
  deterministic?: boolean;
  boundingBox: {
    min: Vec3;
    max: Vec3;
  };
  warnings: string[];
}

export interface TessellationResult {
  positions: Float32Array;
  normals: Float32Array;
  uvs?: Float32Array;
  uv1s?: Float32Array;
  tangents?: Float32Array;
  indices: Uint32Array;
  edgePositions?: Float32Array;
  meta: TessellationMeta;
}

export interface TessellationOptions {
  lodLevel?: LodLevel;
  pxPerMm?: number;
  mobileMode?: boolean;
  economyMode?: boolean;
  targetSegmentPxOverride?: number;
  exportParams?: ExportTessellationParams;
}

export interface ExtrudeParams extends TessellationOptions {
  depth_mm: number;
  direction?: 'positive' | 'negative' | 'both';
}

export interface SweepPathSpec {
  kind: 'line' | 'arc' | 'custom';
  length_mm?: number;
  radius_mm?: number;
  angleDeg?: number;
  points?: Vec3[];
  curveSpec?: CompositionPathCurveSpec;
  horizontal?: boolean;
  centered?: boolean;
  closed?: boolean;
}

export interface SweepParams extends TessellationOptions {
  path: SweepPathSpec;
  orient?: 'tangent' | 'fixed';
  alignPathToAnchor?: boolean;
  /** Local cross-section offset along frame right (X) axis in mm */
  profileOffsetXMm?: number;
  /** Local cross-section offset along frame up (Y) axis in mm */
  profileOffsetYMm?: number;
  /** Local cross-section rotation angle (degrees) in the (right, up) plane */
  profileAngleDeg?: number;
}

export interface MultiSweepPathItem {
  id: string;
  name: string;
  profile: Profile2D;
  points: Vec3[];
  curveSpec?: CompositionPathCurveSpec;
  closed?: boolean;
  orient?: 'tangent' | 'fixed';
  alignPathToAnchor?: boolean;
  offsetXMm?: number;
  offsetYMm?: number;
  angleDeg?: number;
}

export interface MultiSweepParams extends TessellationOptions {
  orient?: 'tangent' | 'fixed';
  alignPathToAnchor?: boolean;
}

export interface RevolveParams extends TessellationOptions {
  axisOrigin?: Vec3;
  axisDirection?: Vec3;
  angleDeg: number;
  closed?: boolean;
}

export interface LoftParams extends TessellationOptions {
  closed?: boolean;
  smooth?: boolean;
  axis?: 'z' | 'y';
  span_mm?: number;
}

export type HybridElementMode = 'revolve' | 'sweep' | 'square';

export interface HybridParams extends TessellationOptions {
  defaultMode?: HybridElementMode;
  elementModes: Record<string, HybridElementMode>;
  revolve: {
    axisOrigin?: Vec3;
    axisDirection?: Vec3;
    angleDeg: number;
    closed?: boolean;
  };
  sweep: {
    path: SweepPathSpec;
    orient?: 'tangent' | 'fixed';
    profileOffsetXMm?: number;
    profileOffsetYMm?: number;
    profileAngleDeg?: number;
  };
  square?: {
    axisOrigin?: Vec3;
    closed?: boolean;
  };
}

export interface SquareParams extends TessellationOptions {
  axisOrigin?: Vec3;
  closed?: boolean;
}

export type PedimentElementPlacement = 'both' | 'top' | 'bottom';

export interface Vec3Segment {
  a: Vec3;
  b: Vec3;
}

export interface PedimentTympanumSpec {
  id: string;
  edgeA: Vec3Segment;
  edgeB: Vec3Segment;
}

export type TympanumComputationResult =
  | {
      valid: true;
      polygon: Vec3[];
      normal: Vec3;
      uAxis: Vec3;
      vAxis: Vec3;
      origin: Vec3;
      areaMm2: number;
    }
  | {
      valid: false;
      reason: string;
    };

export interface PedimentSlopedDripSpec {
  id: string;
  edge: Vec3Segment;
  distanceMm: number;
  angleDeg: number;
  flipSide?: boolean;
}

export type SlopedDripComputationResult =
  | {
      valid: true;
      offsetEdge: Vec3Segment;
      polygon: [Vec3, Vec3, Vec3, Vec3];
      normal: Vec3;
      uAxis: Vec3;
      vAxis: Vec3;
      origin: Vec3;
      areaMm2: number;
    }
  | {
      valid: false;
      reason: string;
    };

export interface PedimentParams extends TessellationOptions {
  pedimentWidth: number;
  pedimentAngle: number;
  moldingMode?: 'denticular' | 'mutular';
  jointMode?: 'vignola' | 'mitre';
  returnDepthMm?: number;
  elementPlacements?: Record<string, PedimentElementPlacement>;
  tympanums?: PedimentTympanumSpec[];
  slopedDrips?: PedimentSlopedDripSpec[];
}

export type OpeningPathKind = 'u_vertical' | 'closed_rect' | 'arched' | 'custom';
export type OpeningAnchorMode = 'inner' | 'center' | 'outer';

export interface OpeningParams extends TessellationOptions {
  pathKind: OpeningPathKind;
  widthMm: number;
  heightMm: number;
  archRiseMm?: number;
  customPoints?: Vec3[];
  closedPath?: boolean;
  profileDepthMm?: number | null;
  profileWidthMm?: number | null;
  rotationDeg?: number;
  mirrorProfile?: boolean;
  anchorMode?: OpeningAnchorMode;
  alignPathToAnchor?: boolean;
  offsetOutwardMm?: number;
  offsetZMm?: number;
  sandrikElementIds?: string[];
  sillElementIds?: string[];
  sillOverhangMm?: number;
  sillOffsetYMm?: number;
}

export interface SweepMitreOptions extends TessellationOptions {
  operator?: TessellationMeta['operator'];
  closedPath?: boolean;
  orient?: 'tangent' | 'fixed';
  planarXY?: boolean;
  alignProfileSpineToPath?: boolean;
  frameSemantics?: SemanticElementType[];
  capSemantic?: SemanticElementType;
  uvVOffset?: number;
  customFrames?: Array<{
    origin: Vec3;
    right: Vec3;
    up: Vec3;
    tangent: Vec3;
    segRightOut?: Vec3;
    segUpOut?: Vec3;
  }>;
}

export interface UV2 {
  u: number;
  v: number;
}

export const DEFAULT_EXPORT_TEXEL_DENSITY = 2048;
export const UV_REFERENCE_TEXTURE_SIZE_PX = 1024;

export function getTexelDensityPxPerMeter(options?: TessellationOptions): number {
  const raw = options?.exportParams?.texelDensityPxPerMeter;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  return DEFAULT_EXPORT_TEXEL_DENSITY;
}

export function getUvScalePerMm(options?: TessellationOptions): number {
  const density = getTexelDensityPxPerMeter(options);
  return (density / UV_REFERENCE_TEXTURE_SIZE_PX) * 0.001;
}
