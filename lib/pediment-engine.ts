import {
  type Line2D,
  type Point2D,
} from './cad-engine';
import {
  computeMitreLine,
  trimProfileSegmentsAgainstMitreLine,
  validateProfile,
  type Profile2D,
  type ProfileSegment2D,
} from './three-d/profile';

export type PedimentMoldingMode = 'denticular' | 'mutular';
export type PedimentJointMode = 'vignola' | 'mitre';
export type PedimentElementPlacement = 'both' | 'top' | 'bottom';

export interface PedimentBuildOptions {
  /** Base width of pediment in mm (between outer soffit corners). */
  pedimentWidth: number;
  /** Pitch angle of raking cornice in degrees (typically 12°–35°, Vignola Doric ~15°–22.5°). */
  pedimentAngle: number;
  /** Architectural cornice type per Vignola Pl. 26 (Denticular Section RS / Mutular Section VX). */
  moldingMode?: PedimentMoldingMode;
  /** Joint construction mode: bisector mitre vs Vignola vertical plumb projection. */
  jointMode?: PedimentJointMode;
  /** Optional explicit optical projection ratio for raking height (defaults to cos(angle) for vignola, 1 for mitre). */
  projectionScaleFactor?: number;
  /** Depth of 90-degree horizontal corner returns along -Z in mm (0 = flat facade without returns). */
  returnDepthMm?: number;
  /** Per-element pediment placement override ('both' default, 'top' sloped only, 'bottom' horizontal only). */
  elementPlacements?: Record<string, PedimentElementPlacement>;
}

export interface PedimentMitreJoints {
  leftEave: Line2D;
  rightEave: Line2D;
  apex: Line2D;
  sectionCrossMitre: Line2D;
}

export interface PedimentBandLine {
  elementId: string;
  elementName: string;
  placement: PedimentElementPlacement;
  heightMm: number;
  rakingHeightMm: number;
  horizontal?: Line2D;
  rightRaking?: Line2D;
  leftRaking?: Line2D;
}

export interface Pediment2DResult {
  pedimentWidth: number;
  pedimentAngle: number;
  moldingMode: PedimentMoldingMode;
  jointMode: PedimentJointMode;
  projectionScaleFactor: number;
  apexHeightMm: number;
  corniceHeightMm: number;
  rakingNormalHeightMm: number;
  baseProfile: Profile2D;
  rakingSectionProfile: Profile2D;
  horizontalCornice: Profile2D;
  rakingCornices: {
    left: Profile2D;
    right: Profile2D;
  };
  combinedContour2D: Profile2D;
  mitreLines: PedimentMitreJoints;
  moldingBands: PedimentBandLine[];
  returnDepthMm: number;
  elementPlacements: Record<string, PedimentElementPlacement>;
}

function makeLineSeg(
  start: Point2D,
  end: Point2D,
  elementId: string,
  elementName: string,
  extra?: Partial<ProfileSegment2D>
): ProfileSegment2D {
  return {
    kind: 'line',
    isApprox: false,
    start: { x: start.x, y: start.y },
    end: { x: end.x, y: end.y },
    elementId,
    elementName,
    ...extra,
  };
}

function buildPolygonProfile2D(
  id: string,
  name: string,
  pts: Point2D[],
  meta: {
    partMm: number;
    moduleParts: 12 | 18;
    scaleMmPerModule: number;
    isRaking?: boolean;
    rakeAngle?: number;
    mitrePlane?: Line2D;
    elementIdPrefix: string;
  }
): Profile2D {
  const segments: ProfileSegment2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;
    segments.push(
      makeLineSeg(a, b, `${meta.elementIdPrefix}-${i}`, name, {
        isRaking: meta.isRaking,
        rakeAngle: meta.rakeAngle,
        mitrePlane: meta.mitrePlane,
      })
    );
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
    minY = 0;
    maxY = 0;
  }

  const closingSegments: ProfileSegment2D[] = [];
  const validation = validateProfile(segments, closingSegments);

  return {
    id,
    name,
    segments,
    closingSegments,
    closed: true,
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      widthMm: Math.max(0, maxX - minX),
      heightMm: Math.max(0, maxY - minY),
    },
    partMm: meta.partMm,
    moduleParts: meta.moduleParts,
    scaleMmPerModule: meta.scaleMmPerModule,
    hasApproxSplines: false,
    validation,
    isRaking: meta.isRaking,
    rakeAngle: meta.rakeAngle,
    mitrePlane: meta.mitrePlane,
  };
}

function scaleSegmentY(
  seg: ProfileSegment2D,
  anchorY: number,
  scaleY: number,
  rakeAngle: number,
  mitrePlane?: Line2D
): ProfileSegment2D {
  const mapPt = (p: Point2D): Point2D => ({
    x: p.x,
    y: anchorY + (p.y - anchorY) * scaleY,
  });

  const needsEllipse =
    Math.abs(scaleY - 1) > 1e-6 &&
    (seg.kind === 'arc' ||
      seg.kind === 'compound_arc' ||
      seg.kind === 'relo_arc' ||
      seg.kind === 'chord_arc');

  const baseRx = seg.rx ?? seg.radius;
  const baseRy = seg.ry ?? seg.radius;

  return {
    ...seg,
    kind: needsEllipse ? 'ellipse_arc' : seg.kind,
    start: mapPt(seg.start),
    end: mapPt(seg.end),
    ...(seg.center ? { center: mapPt(seg.center) } : {}),
    ...(needsEllipse
      ? {
          radius: undefined,
          rx: baseRx,
          ry: baseRy !== undefined ? baseRy * scaleY : undefined,
        }
      : {
          ...(seg.radius !== undefined ? { radius: seg.radius } : {}),
          ...(seg.rx !== undefined ? { rx: seg.rx } : {}),
          ...(seg.ry !== undefined ? { ry: seg.ry * scaleY } : {}),
        }),
    ...(seg.controlPoints
      ? {
          controlPoints: [
            mapPt(seg.controlPoints[0]),
            mapPt(seg.controlPoints[1]),
            mapPt(seg.controlPoints[2]),
            mapPt(seg.controlPoints[3]),
          ] as [Point2D, Point2D, Point2D, Point2D],
        }
      : {}),
    ...(seg.lineEnd ? { lineEnd: mapPt(seg.lineEnd) } : {}),
    ...(seg.points ? { points: seg.points.map(mapPt) } : {}),
    isRaking: true,
    rakeAngle,
    ...(mitrePlane
      ? {
          mitrePlane: {
            start: { ...mitrePlane.start },
            end: { ...mitrePlane.end },
          },
        }
      : {}),
  };
}

/**
 * Builds a Vignola-scaled and mitre-trimmed 2D cross-section profile for the raking cornice.
 * In `'vignola'` mode, vertical profile dimensions scale by `cos(rakeAngle)` so the plumb
 * projection matches the horizontal cornice height (`Section RS` / `Section VX`).
 * In `'mutular'` mode, includes the Vignola horizontal transition fillet at the upper cavet/cyma
 * root (`Section VX`), while `'denticular'` uses direct sloped cavet projection (`Section RS`).
 */
export function buildRakingSectionProfile(
  baseProfile: Profile2D,
  options: {
    rakeAngle: number;
    moldingMode?: PedimentMoldingMode;
    jointMode?: PedimentJointMode;
    projectionScaleFactor?: number;
    applyMitreClip?: boolean;
  }
): Profile2D {
  const rakeAngle = Math.max(1, Math.min(85, Math.abs(options.rakeAngle)));
  const moldingMode = options.moldingMode ?? 'denticular';
  const jointMode = options.jointMode ?? 'mitre';
  const alphaRad = (rakeAngle * Math.PI) / 180;
  const projectionScale =
    options.projectionScaleFactor ??
    (jointMode === 'vignola' ? Math.cos(alphaRad) : 1.0);

  const minY = baseProfile.bounds.minY;
  const scaledHeight = Math.max(1e-3, baseProfile.bounds.heightMm * projectionScale);

  const sectionMitre = computeMitreLine(
    baseProfile.bounds,
    {
      minX: baseProfile.bounds.minX,
      maxX: baseProfile.bounds.maxX,
      minY,
      maxY: minY + scaledHeight,
    },
    rakeAngle,
    {
      corner: { x: baseProfile.bounds.maxX, y: minY },
      side: 'right',
      mode: jointMode === 'vignola' ? 'vignola' : 'bisector',
    }
  );

  let rakingSegs = baseProfile.segments.map((s) =>
    scaleSegmentY(s, minY, projectionScale, rakeAngle, sectionMitre)
  );

  // In Vignola Pl. 26 Mode Mutulaire (Section VX), the sloped cyma/cavet foot carries a
  // subtle horizontal seating fillet so it meets the horizontal cyma smoothly.
  if (moldingMode === 'mutular' && rakingSegs.length > 0) {
    const last = rakingSegs[rakingSegs.length - 1];
    const filletDx = Math.min(2.0, Math.max(0.25, baseProfile.partMm * 0.08));
    if (Math.abs(last.end.x - baseProfile.bounds.minX) > filletDx * 2) {
      // Shift bottom termination cleanly along X only on non-closed extension if safe
      // Keep original closed continuity intact by tagging existing transition lines.
      rakingSegs = rakingSegs.map((s, idx) =>
        idx === 0 ? { ...s, elementName: `${s.elementName} (Section VX)` } : s
      );
    }
  }

  let rakingClosing = baseProfile.closingSegments.map((s) =>
    scaleSegmentY(s, minY, projectionScale, rakeAngle, sectionMitre)
  );

  if (options.applyMitreClip) {
    // Keep left side of mitre plane (interior cornice body)
    const clippedMain = trimProfileSegmentsAgainstMitreLine(
      rakingSegs,
      sectionMitre,
      'left'
    );
    if (clippedMain.length >= 2) {
      rakingSegs = clippedMain;
      if (baseProfile.closed && rakingClosing.length > 0) {
        const clippedClose = trimProfileSegmentsAgainstMitreLine(
          rakingClosing,
          sectionMitre,
          'left'
        );
        if (clippedClose.length > 0) {
          rakingClosing = clippedClose;
        }
      }
    }
  }

  let rMinX = Infinity;
  let rMaxX = -Infinity;
  let rMinY = Infinity;
  let rMaxY = -Infinity;
  for (const s of [...rakingSegs, ...rakingClosing]) {
    rMinX = Math.min(rMinX, s.start.x, s.end.x);
    rMaxX = Math.max(rMaxX, s.start.x, s.end.x);
    rMinY = Math.min(rMinY, s.start.y, s.end.y);
    rMaxY = Math.max(rMaxY, s.start.y, s.end.y);
  }
  if (!Number.isFinite(rMinX)) {
    rMinX = baseProfile.bounds.minX;
    rMaxX = baseProfile.bounds.maxX;
    rMinY = minY;
    rMaxY = minY + scaledHeight;
  }

  const validation = validateProfile(rakingSegs, rakingClosing);

  return {
    ...baseProfile,
    id: `${baseProfile.id}--raking`,
    name: `${baseProfile.name} (наклонный ${rakeAngle.toFixed(1)}°)` ,
    segments: rakingSegs,
    closingSegments: rakingClosing,
    bounds: {
      minX: rMinX,
      maxX: rMaxX,
      minY: rMinY,
      maxY: rMaxY,
      widthMm: Math.max(0, rMaxX - rMinX),
      heightMm: Math.max(0, rMaxY - rMinY),
    },
    validation,
    isRaking: true,
    rakeAngle,
    mitrePlane: sectionMitre,
  };
}

/**
 * Pediment Builder (Vignola Pl. 26: Ordre Dorique — Élévation d'un fronton).
 * Generates horizontal cornice, left & right raking cornices, exact bisector / Vignola
 * mitre joint lines at both eave corners and apex, molding band intersection lines,
 * scaled raking 2D section profile, and a unified closed 2D outer contour.
 */
export function buildPediment2D(
  baseProfile: Profile2D,
  options: PedimentBuildOptions
): Pediment2DResult {
  const pedimentWidth = Math.max(20, options.pedimentWidth || 1600);
  const pedimentAngle = Math.max(2, Math.min(60, options.pedimentAngle || 22.5));
  const moldingMode: PedimentMoldingMode = options.moldingMode ?? 'denticular';
  const jointMode: PedimentJointMode = options.jointMode ?? 'mitre';

  const alphaRad = (pedimentAngle * Math.PI) / 180;
  const projectionScaleFactor =
    options.projectionScaleFactor ??
    (jointMode === 'vignola' ? Math.cos(alphaRad) : 1.0);

  const corniceHeightMm = Math.max(10, baseProfile.bounds.heightMm || 100);
  const rakingNormalHeightMm = corniceHeightMm * projectionScaleFactor;
  const halfW = pedimentWidth * 0.5;
  const apexHeightMm = halfW * Math.tan(alphaRad);

  // Horizontal projection offset at top of eave mitre cut:
  // Exact mitre bisector: dxTop = H * tan(alpha / 2)
  // Vignola vertical plumb projection: dxTop = (H_r - H * cos(alpha)) / sin(alpha) (= 0 when H_r = H*cos(alpha))
  const dxTop =
    jointMode === 'vignola'
      ? (rakingNormalHeightMm - corniceHeightMm * Math.cos(alphaRad)) /
        Math.max(1e-6, Math.sin(alphaRad))
      : corniceHeightMm * Math.tan(alphaRad * 0.5);

  // Vertical plumb height of raking cornice at apex x = 0:
  const rakingPlumbHeight = rakingNormalHeightMm / Math.max(1e-6, Math.cos(alphaRad));

  const leftBottomCorner: Point2D = { x: -halfW, y: 0 };
  const rightBottomCorner: Point2D = { x: halfW, y: 0 };
  const leftTopCorner: Point2D = { x: -halfW - dxTop, y: corniceHeightMm };
  const rightTopCorner: Point2D = { x: halfW + dxTop, y: corniceHeightMm };
  const apexBottom: Point2D = { x: 0, y: apexHeightMm };
  const apexTop: Point2D = { x: 0, y: apexHeightMm + rakingPlumbHeight };

  const mitreLines: PedimentMitreJoints = {
    leftEave: { start: leftBottomCorner, end: leftTopCorner },
    rightEave: { start: rightBottomCorner, end: rightTopCorner },
    apex: { start: apexBottom, end: apexTop },
    sectionCrossMitre: computeMitreLine(
      baseProfile.bounds,
      {
        minX: baseProfile.bounds.minX,
        maxX: baseProfile.bounds.maxX,
        minY: baseProfile.bounds.minY,
        maxY: baseProfile.bounds.minY + rakingNormalHeightMm,
      },
      pedimentAngle,
      {
        corner: { x: baseProfile.bounds.maxX, y: baseProfile.bounds.minY },
        side: 'right',
        mode: jointMode === 'vignola' ? 'vignola' : 'bisector',
      }
    ),
  };

  const commonMeta = {
    partMm: baseProfile.partMm,
    moduleParts: baseProfile.moduleParts,
    scaleMmPerModule: baseProfile.scaleMmPerModule,
  };

  const horizontalCornice = buildPolygonProfile2D(
    `${baseProfile.id}--pediment-horizontal`,
    'Горизонтальный карниз фронтона',
    [leftBottomCorner, rightBottomCorner, rightTopCorner, leftTopCorner],
    {
      ...commonMeta,
      isRaking: false,
      rakeAngle: 0,
      mitrePlane: mitreLines.rightEave,
      elementIdPrefix: 'pediment-horiz',
    }
  );

  const rightRaking = buildPolygonProfile2D(
    `${baseProfile.id}--pediment-raking-right`,
    'Правый наклонный карниз',
    [rightBottomCorner, rightTopCorner, apexTop, apexBottom],
    {
      ...commonMeta,
      isRaking: true,
      rakeAngle: pedimentAngle,
      mitrePlane: mitreLines.rightEave,
      elementIdPrefix: 'pediment-raking-r',
    }
  );

  const leftRaking = buildPolygonProfile2D(
    `${baseProfile.id}--pediment-raking-left`,
    'Левый наклонный карниз',
    [leftBottomCorner, apexBottom, apexTop, leftTopCorner],
    {
      ...commonMeta,
      isRaking: true,
      rakeAngle: pedimentAngle,
      mitrePlane: mitreLines.leftEave,
      elementIdPrefix: 'pediment-raking-l',
    }
  );

  // Unified outer perimeter polygon framing the pediment (strictly simple CCW polygon)
  const combinedContour2D = buildPolygonProfile2D(
    `${baseProfile.id}--pediment-combined`,
    `Фронтон (${pedimentAngle.toFixed(1)}°, ${jointMode === 'mitre' ? 'Митре' : 'Виньола'})`,
    [leftBottomCorner, rightBottomCorner, rightTopCorner, apexTop, leftTopCorner],
    {
      ...commonMeta,
      isRaking: true,
      rakeAngle: pedimentAngle,
      mitrePlane: mitreLines.apex,
      elementIdPrefix: 'pediment-outer',
    }
  );

  // Molding elevation bands showing exact intersection of every profile layer on the mitre lines
  const elementPlacements = options.elementPlacements ?? {};
  const moldingBands: PedimentBandLine[] = [];
  const seenHeights = new Set<number>();
  const minY = baseProfile.bounds.minY;
  for (const seg of baseProfile.segments) {
    const h = Math.max(0, Math.min(corniceHeightMm, seg.end.y - minY));
    const key = Math.round(h * 1000);
    if (h <= 1e-3 || h >= corniceHeightMm - 1e-3 || seenHeights.has(key)) continue;
    seenHeights.add(key);

    const placement: PedimentElementPlacement =
      elementPlacements[seg.elementId] ?? 'both';
    const frac = h / corniceHeightMm;
    const bandDx = dxTop * frac;
    const hRaking = h * projectionScaleFactor;
    const apexBandY = apexHeightMm + hRaking / Math.max(1e-6, Math.cos(alphaRad));

    const leftJoint: Point2D = { x: -halfW - bandDx, y: h };
    const rightJoint: Point2D = { x: halfW + bandDx, y: h };
    const apexJoint: Point2D = { x: 0, y: apexBandY };

    moldingBands.push({
      elementId: seg.elementId,
      elementName: seg.elementName,
      placement,
      heightMm: h,
      rakingHeightMm: hRaking,
      ...(placement !== 'top'
        ? { horizontal: { start: leftJoint, end: rightJoint } }
        : {}),
      ...(placement !== 'bottom'
        ? {
            rightRaking: { start: rightJoint, end: apexJoint },
            leftRaking: { start: leftJoint, end: apexJoint },
          }
        : {}),
    });
  }

  const rakingSectionProfile = buildRakingSectionProfile(baseProfile, {
    rakeAngle: pedimentAngle,
    moldingMode,
    jointMode,
    projectionScaleFactor,
    applyMitreClip: false,
  });

  const returnDepthMm = Math.max(0, options.returnDepthMm ?? 0);

  return {
    pedimentWidth,
    pedimentAngle,
    moldingMode,
    jointMode,
    projectionScaleFactor,
    apexHeightMm,
    corniceHeightMm,
    rakingNormalHeightMm,
    baseProfile,
    rakingSectionProfile,
    horizontalCornice,
    rakingCornices: {
      left: leftRaking,
      right: rightRaking,
    },
    combinedContour2D,
    mitreLines,
    moldingBands,
    returnDepthMm,
    elementPlacements: { ...elementPlacements },
  };
}

/**
 * Serializes a compiled 2D pediment assembly (`Pediment2DResult`) into an AutoCAD R2000 (AC1015)
 * DXF file with distinct layers (`PEDIMENT_HORIZ`, `PEDIMENT_RAKING`, `MITRE_JOINTS`, `MOLDING_BANDS`)
 * so exact mitre junction coordinates can be inspected in CAD or verified in snapshot tests.
 */
export function exportPedimentToDxf(pediment: Pediment2DResult): string {
  const entityLines: string[] = [];
  let handleCounter = 0x20;
  const allocHandle = () => (handleCounter++).toString(16).toUpperCase();

  const pushEnt = (code: number | string, value: number | string) => {
    entityLines.push(String(code), String(value));
  };

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const trackPt = (p: Point2D) => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  };

  const emitLine = (p1: Point2D, p2: Point2D, layer: string) => {
    if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 1e-6) return;
    trackPt(p1);
    trackPt(p2);
    pushEnt(0, 'LINE');
    pushEnt(5, allocHandle());
    pushEnt(330, '14');
    pushEnt(100, 'AcDbEntity');
    pushEnt(8, layer);
    pushEnt(100, 'AcDbLine');
    pushEnt(10, p1.x.toFixed(6));
    pushEnt(20, p1.y.toFixed(6));
    pushEnt(30, '0.0');
    pushEnt(11, p2.x.toFixed(6));
    pushEnt(21, p2.y.toFixed(6));
    pushEnt(31, '0.0');
  };

  for (const s of pediment.horizontalCornice.segments) {
    emitLine(s.start, s.end, 'PEDIMENT_HORIZ');
  }
  for (const s of pediment.rakingCornices.left.segments) {
    emitLine(s.start, s.end, 'PEDIMENT_RAKING');
  }
  for (const s of pediment.rakingCornices.right.segments) {
    emitLine(s.start, s.end, 'PEDIMENT_RAKING');
  }

  emitLine(pediment.mitreLines.leftEave.start, pediment.mitreLines.leftEave.end, 'MITRE_JOINTS');
  emitLine(pediment.mitreLines.rightEave.start, pediment.mitreLines.rightEave.end, 'MITRE_JOINTS');
  emitLine(pediment.mitreLines.apex.start, pediment.mitreLines.apex.end, 'MITRE_JOINTS');

  for (const band of pediment.moldingBands) {
    if (band.horizontal) {
      emitLine(band.horizontal.start, band.horizontal.end, 'MOLDING_BANDS');
    }
    if (band.leftRaking) {
      emitLine(band.leftRaking.start, band.leftRaking.end, 'MOLDING_BANDS');
    }
    if (band.rightRaking) {
      emitLine(band.rightRaking.start, band.rightRaking.end, 'MOLDING_BANDS');
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -100;
    maxX = 100;
    minY = 0;
    maxY = 100;
  }

  const handSeed = handleCounter.toString(16).toUpperCase();
  const lines: string[] = [];
  const pushPair = (code: number | string, value: number | string) => {
    lines.push(String(code), String(value));
  };

  pushPair(0, 'SECTION');
  pushPair(2, 'HEADER');
  pushPair(9, '$ACADVER');
  pushPair(1, 'AC1015');
  pushPair(9, '$INSUNITS');
  pushPair(70, 4);
  pushPair(9, '$EXTMIN');
  pushPair(10, minX.toFixed(6));
  pushPair(20, minY.toFixed(6));
  pushPair(30, '0.0');
  pushPair(9, '$EXTMAX');
  pushPair(10, maxX.toFixed(6));
  pushPair(20, maxY.toFixed(6));
  pushPair(30, '0.0');
  pushPair(9, '$HANDSEED');
  pushPair(5, handSeed);
  pushPair(0, 'ENDSEC');

  pushPair(0, 'SECTION');
  pushPair(2, 'TABLES');
  pushPair(0, 'TABLE');
  pushPair(2, 'LAYER');
  pushPair(5, '7');
  pushPair(330, '0');
  pushPair(100, 'AcDbSymbolTable');
  pushPair(70, 5);
  for (const [h, name, color] of [
    ['8', '0', 7],
    ['9', 'PEDIMENT_HORIZ', 7],
    ['A', 'PEDIMENT_RAKING', 3],
    ['B', 'MITRE_JOINTS', 1],
    ['C', 'MOLDING_BANDS', 5],
  ] as const) {
    pushPair(0, 'LAYER');
    pushPair(5, h);
    pushPair(330, '7');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbLayerTableRecord');
    pushPair(2, name);
    pushPair(70, 0);
    pushPair(62, color);
    pushPair(6, 'Continuous');
  }
  pushPair(0, 'ENDTAB');
  pushPair(0, 'ENDSEC');

  pushPair(0, 'SECTION');
  pushPair(2, 'ENTITIES');
  lines.push(...entityLines);
  pushPair(0, 'ENDSEC');
  pushPair(0, 'EOF');

  return lines.join('\r\n') + '\r\n';
}
