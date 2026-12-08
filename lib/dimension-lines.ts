import type { CompiledItemResult } from './cad-engine';

export interface HudRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function splitPartsToModulesAndParts(
  totalParts: number,
  moduleParts: 12 | 18
): { modules: number; parts: number } {
  const safeTotal = Number.isFinite(totalParts) ? totalParts : 0;
  const rounded = Math.round(safeTotal * 10000) / 10000;
  if (Math.abs(rounded) < 1e-6) {
    return { modules: 0, parts: 0 };
  }
  const sign = rounded < 0 ? -1 : 1;
  const absTotal = Math.abs(rounded);
  let modules = Math.floor((absTotal + 1e-6) / moduleParts);
  let parts = Math.round((absTotal - modules * moduleParts) * 10000) / 10000;
  if (parts >= moduleParts - 1e-4) {
    modules += 1;
    parts = 0;
  }
  if (modules === 0) {
    return { modules: 0, parts: sign * parts };
  }
  return { modules: sign * modules, parts };
}

export function combineModulesAndParts(
  modules: number,
  parts: number,
  moduleParts: 12 | 18
): number {
  const safeM = Number.isFinite(modules) ? modules : 0;
  const safeP = Number.isFinite(parts) ? parts : 0;
  let total: number;
  if (safeM < 0 && safeP >= 0) {
    total = -(Math.abs(safeM) * moduleParts + safeP);
  } else {
    total = safeM * moduleParts + safeP;
  }
  const rounded = Math.round(total * 10000) / 10000;
  return Math.abs(rounded) < 1e-6 ? 0 : rounded;
}

export interface EndpointDimensionLine {
  id: 'start' | 'end';
  pointX: number;
  pointSvgY: number;
  dimSvgY: number;
  placement: 'above' | 'below';
  distanceMm: number;
  distanceParts: number;
  needsExtensionLine: boolean;
}

export interface DimensionLabelLayout {
  labelX: number;
  labelCenterY: number;
  rectX: number;
  rectY: number;
  rectW: number;
  rectH: number;
  textAnchor: 'middle';
  isPointInViewport: boolean;
}

export function computeEndpointDimensionLines({
  item,
  bounds,
  zoom,
  partMm,
}: {
  item: Pick<CompiledItemResult, 'start' | 'end'>;
  bounds: { minY: number; maxY: number } | null;
  zoom: number;
  partMm: number;
}): [EndpointDimensionLine, EndpointDimensionLine] {
  const safeZoom = Math.max(0.01, zoom);
  const safePartMm = Math.max(0.01, partMm);

  const p1SvgY = -item.start.y;
  const p2SvgY = -item.end.y;
  const sameHorizontal = Math.abs(item.start.y - item.end.y) < 1e-3;
  const offsetMm = 28 / safeZoom;

  let dim1Y: number;
  let dim2Y: number;
  let placement1: 'above' | 'below';
  let placement2: 'above' | 'below';

  if (sameHorizontal) {
    const topY = bounds ? Math.min(bounds.minY, p1SvgY) : p1SvgY;
    const bottomY = bounds ? Math.max(bounds.maxY, p2SvgY) : p2SvgY;
    dim1Y = topY - offsetMm;
    dim2Y = bottomY + offsetMm;
    placement1 = 'above';
    placement2 = 'below';
  } else {
    dim1Y = p1SvgY;
    dim2Y = p2SvgY;
    if (p1SvgY <= p2SvgY) {
      placement1 = 'above';
      placement2 = 'below';
    } else {
      placement1 = 'below';
      placement2 = 'above';
    }
  }

  const dist1Mm = Math.abs(item.start.x);
  const dist2Mm = Math.abs(item.end.x);

  return [
    {
      id: 'start',
      pointX: item.start.x,
      pointSvgY: p1SvgY,
      dimSvgY: dim1Y,
      placement: placement1,
      distanceMm: dist1Mm,
      distanceParts: dist1Mm / safePartMm,
      needsExtensionLine: sameHorizontal,
    },
    {
      id: 'end',
      pointX: item.end.x,
      pointSvgY: p2SvgY,
      dimSvgY: dim2Y,
      placement: placement2,
      distanceMm: dist2Mm,
      distanceParts: dist2Mm / safePartMm,
      needsExtensionLine: sameHorizontal,
    },
  ];
}

export function subtractBlockedIntervals(
  rangeStart: number,
  rangeEnd: number,
  blocked: ReadonlyArray<[number, number]>
): Array<[number, number]> {
  if (rangeEnd <= rangeStart) return [];
  const clipped = blocked
    .map(
      ([a, b]) =>
        [Math.max(rangeStart, a), Math.min(rangeEnd, b)] as [number, number]
    )
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);

  const merged: Array<[number, number]> = [];
  for (const [s, e] of clipped) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }

  const free: Array<[number, number]> = [];
  let cursor = rangeStart;
  for (const [s, e] of merged) {
    if (s > cursor) {
      free.push([cursor, s]);
    }
    cursor = Math.max(cursor, e);
  }
  if (cursor < rangeEnd) {
    free.push([cursor, rangeEnd]);
  }
  return free;
}

export function pickNearestHorizontalCenter(
  rangeStart: number,
  rangeEnd: number,
  pillWidth: number,
  targetCenter: number,
  blockedX: ReadonlyArray<[number, number]>
): number | null {
  const free = subtractBlockedIntervals(rangeStart, rangeEnd, blockedX);
  let bestCenter: number | null = null;
  let bestDist = Infinity;

  for (const [segStart, segEnd] of free) {
    if (segEnd - segStart < pillWidth) continue;
    const minC = segStart + pillWidth / 2;
    const maxC = segEnd - pillWidth / 2;
    const clamped = Math.min(maxC, Math.max(minC, targetCenter));
    const dist = Math.abs(clamped - targetCenter);
    if (dist < bestDist) {
      bestDist = dist;
      bestCenter = clamped;
    }
  }

  return bestCenter;
}

export function computeSafeFitRect({
  viewportSize,
  obstacles,
  contentW,
  contentH,
  padding = 0.72,
}: {
  viewportSize: { w: number; h: number };
  obstacles: ReadonlyArray<HudRect>;
  contentW: number;
  contentH: number;
  padding?: number;
}): HudRect {
  const viewW = Math.max(300, viewportSize.w);
  const viewH = Math.max(300, viewportSize.h);

  let topEdge = 24;
  let bottomEdge = viewH - 24;
  let leftEdge = 24;
  let rightEdge = viewW - 24;

  const largeBottomLeftObstacles: HudRect[] = [];
  const topRightObstacles: HudRect[] = [];

  for (const obs of obstacles) {
    const obsW = obs.right - obs.left;
    const obsH = obs.bottom - obs.top;
    if (obsW <= 0 || obsH <= 0) continue;

    // Small top HUD bars (legend / settings button)
    if (obs.top < viewH * 0.25 && obs.bottom < viewH * 0.45) {
      if (obs.left > viewW * 0.5 && obsW > 180) {
        topRightObstacles.push(obs);
      } else {
        topEdge = Math.max(topEdge, obs.bottom + 14);
      }
      continue;
    }

    // Bottom HUD controls / fullscreen card
    if (obs.bottom > viewH * 0.55) {
      if (obsH > 90 && obs.left < viewW * 0.45) {
        largeBottomLeftObstacles.push(obs);
      } else {
        bottomEdge = Math.min(bottomEdge, obs.top - 14);
      }
    }
  }

  if (bottomEdge - topEdge < 120) {
    topEdge = 24;
    bottomEdge = viewH - 24;
  }

  const baseRect: HudRect = {
    left: leftEdge,
    top: topEdge,
    right: rightEdge,
    bottom: bottomEdge,
  };

  if (largeBottomLeftObstacles.length === 0 && topRightObstacles.length === 0) {
    return baseRect;
  }

  const candidates: HudRect[] = [];
  const cardRight = largeBottomLeftObstacles.reduce(
    (m, o) => Math.max(m, o.right),
    leftEdge
  );
  const cardTop = largeBottomLeftObstacles.reduce(
    (m, o) => Math.min(m, o.top),
    bottomEdge
  );

  if (largeBottomLeftObstacles.length > 0) {
    // Candidate 1: to the right of the floating card
    candidates.push({
      left: cardRight + 20,
      top: topEdge,
      right: rightEdge,
      bottom: bottomEdge,
    });
    // Candidate 2: above the floating card
    candidates.push({
      left: leftEdge,
      top: topEdge,
      right: rightEdge,
      bottom: cardTop - 20,
    });
  } else {
    candidates.push(baseRect);
  }

  // If a top-right settings popover is open, also trim candidates cleanly
  const trimmedCandidates: HudRect[] = [];
  for (const cand of candidates) {
    if (topRightObstacles.length === 0) {
      trimmedCandidates.push(cand);
      continue;
    }
    const trLeft = topRightObstacles.reduce((m, o) => Math.min(m, o.left), cand.right);
    const trBottom = topRightObstacles.reduce(
      (m, o) => Math.max(m, o.bottom),
      cand.top
    );
    trimmedCandidates.push({ ...cand, right: Math.min(cand.right, trLeft - 16) });
    trimmedCandidates.push({ ...cand, top: Math.max(cand.top, trBottom + 16) });
  }

  const safeW = Math.max(0.1, contentW);
  const safeH = Math.max(0.1, contentH);
  let bestRect: HudRect = baseRect;
  let bestScale = -1;

  for (const cand of trimmedCandidates) {
    const w = cand.right - cand.left;
    const h = cand.bottom - cand.top;
    if (w < 120 || h < 100) continue;
    const scale = Math.min((w * padding) / safeW, (h * padding) / safeH);
    if (scale > bestScale) {
      bestScale = scale;
      bestRect = cand;
    }
  }

  return bestRect;
}

export function computeDimensionLabelLayout({
  dim,
  labelWidthPx,
  labelHeightPx = 32,
  pan,
  zoom,
  viewportSize,
  obstacles = [],
}: {
  dim: EndpointDimensionLine;
  labelWidthPx: number;
  labelHeightPx?: number;
  pan: { x: number; y: number };
  zoom: number;
  viewportSize: { w: number; h: number };
  obstacles?: ReadonlyArray<HudRect>;
}): DimensionLabelLayout {
  const safeZoom = Math.max(0.01, zoom);
  const sxAxis = pan.x;
  const sxPt = pan.x + dim.pointX * safeZoom;
  const syPt = pan.y + dim.pointSvgY * safeZoom;
  const syDim = pan.y + dim.dimSvgY * safeZoom;

  const segLeftPx = Math.min(sxAxis, sxPt);
  const segRightPx = Math.max(sxAxis, sxPt);
  const spanPx = segRightPx - segLeftPx;

  const isPointInViewport =
    viewportSize.w > 0 &&
    viewportSize.h > 0 &&
    sxPt >= 0 &&
    sxPt <= viewportSize.w &&
    syPt >= 0 &&
    syPt <= viewportSize.h;

  const padX = 8;
  const padY = 6;
  const arrowClearance = 20;
  const outsideGap = 20;
  const fitsBetweenArrows = spanPx >= labelWidthPx + arrowClearance * 2;

  const defaultOffsetAbove = -(labelHeightPx / 2 + 4);
  const defaultOffsetBelow = labelHeightPx / 2 + 5;
  const defaultOffsetPx =
    dim.placement === 'above' ? defaultOffsetAbove : defaultOffsetBelow;

  if (!isPointInViewport) {
    const staticCenterX = fitsBetweenArrows
      ? (segLeftPx + segRightPx) / 2
      : segRightPx + outsideGap + labelWidthPx / 2;
    const staticCenterY = syDim + defaultOffsetPx;
    const labelX = (staticCenterX - pan.x) / safeZoom;
    const labelCenterY = (staticCenterY - pan.y) / safeZoom;
    const rectW = labelWidthPx / safeZoom;
    const rectH = labelHeightPx / safeZoom;
    return {
      labelX,
      labelCenterY,
      rectX: labelX - rectW / 2,
      rectY: labelCenterY - rectH / 2,
      rectW,
      rectH,
      textAnchor: 'middle',
      isPointInViewport,
    };
  }

  const viewMinC = Math.min(viewportSize.w / 2, padX + labelWidthPx / 2);
  const viewMaxC = Math.max(
    viewMinC,
    viewportSize.w - padX - labelWidthPx / 2
  );
  const clampToViewX = (c: number) => Math.min(viewMaxC, Math.max(viewMinC, c));

  const viewMinY = Math.min(viewportSize.h / 2, padY + labelHeightPx / 2);
  const viewMaxY = Math.max(
    viewMinY,
    viewportSize.h - padY - labelHeightPx / 2
  );
  const clampToViewY = (y: number) => Math.min(viewMaxY, Math.max(viewMinY, y));

  let idealCenterX: number;
  let preferredRangeStart = padX;
  let preferredRangeEnd = viewportSize.w - padX;

  if (fitsBetweenArrows) {
    const leftBound = segLeftPx >= padX ? segLeftPx + arrowClearance : padX;
    const rightBound =
      segRightPx <= viewportSize.w - padX
        ? segRightPx - arrowClearance
        : viewportSize.w - padX;

    if (rightBound - leftBound >= labelWidthPx) {
      preferredRangeStart = leftBound;
      preferredRangeEnd = rightBound;
      idealCenterX = clampToViewX((leftBound + rightBound) / 2);
    } else {
      const visLeft = Math.max(padX, segLeftPx);
      const visRight = Math.min(viewportSize.w - padX, segRightPx);
      idealCenterX = clampToViewX((visLeft + visRight) / 2);
    }
  } else {
    const rightOutsideCenter = segRightPx + outsideGap + labelWidthPx / 2;
    const leftOutsideCenter = segLeftPx - outsideGap - labelWidthPx / 2;
    if (rightOutsideCenter <= viewMaxC) {
      idealCenterX = Math.max(viewMinC, rightOutsideCenter);
    } else if (leftOutsideCenter >= viewMinC) {
      idealCenterX = Math.min(viewMaxC, leftOutsideCenter);
    } else {
      idealCenterX = clampToViewX(rightOutsideCenter);
    }
  }

  // Build ordered Y candidates: primary placement -> flipped side -> above/below blocking HUD obstacles
  const rawPrimaryY = syDim + defaultOffsetPx;
  const rawFlippedY =
    syDim +
    (dim.placement === 'above' ? defaultOffsetBelow : defaultOffsetAbove);

  const yCandidates: number[] = [];
  const pushY = (y: number) => {
    const cy = clampToViewY(y);
    if (!yCandidates.some((existing) => Math.abs(existing - cy) < 1)) {
      yCandidates.push(cy);
    }
  };

  if (
    (rawPrimaryY < viewMinY && dim.placement === 'above') ||
    (rawPrimaryY > viewMaxY && dim.placement === 'below')
  ) {
    pushY(rawFlippedY);
    pushY(rawPrimaryY);
  } else {
    pushY(rawPrimaryY);
    pushY(rawFlippedY);
  }

  for (const obs of obstacles) {
    pushY(obs.top - 6 - labelHeightPx / 2);
    pushY(obs.bottom + 6 + labelHeightPx / 2);
  }

  let chosenCenterX: number | null = null;
  let chosenCenterY: number = yCandidates[0] ?? clampToViewY(rawPrimaryY);

  for (const candY of yCandidates) {
    const top = candY - labelHeightPx / 2;
    const bottom = candY + labelHeightPx / 2;
    const blockedX = obstacles
      .filter((o) => o.bottom + 6 > top && o.top - 6 < bottom)
      .map((o) => [o.left - 6, o.right + 6] as [number, number]);

    // First try within the visible dimension line span (keeps label directly on the line!)
    const onLineX = pickNearestHorizontalCenter(
      preferredRangeStart,
      preferredRangeEnd,
      labelWidthPx,
      idealCenterX,
      blockedX
    );
    if (onLineX !== null) {
      chosenCenterX = onLineX;
      chosenCenterY = candY;
      break;
    }

    // Fallback: anywhere inside full viewport width avoiding obstacles
    const inViewX = pickNearestHorizontalCenter(
      padX,
      viewportSize.w - padX,
      labelWidthPx,
      idealCenterX,
      blockedX
    );
    if (inViewX !== null) {
      chosenCenterX = inViewX;
      chosenCenterY = candY;
      break;
    }
  }

  if (chosenCenterX === null) {
    chosenCenterX = idealCenterX;
  }

  const labelX = (chosenCenterX - pan.x) / safeZoom;
  const labelCenterY = (chosenCenterY - pan.y) / safeZoom;
  const rectW = labelWidthPx / safeZoom;
  const rectH = labelHeightPx / safeZoom;

  return {
    labelX,
    labelCenterY,
    rectX: labelX - rectW / 2,
    rectY: labelCenterY - rectH / 2,
    rectW,
    rectH,
    textAnchor: 'middle',
    isPointInViewport,
  };
}
