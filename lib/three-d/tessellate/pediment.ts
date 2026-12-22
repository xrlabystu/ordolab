import type { Line2D, Point2D } from '@/lib/cad-engine';
import {
  getLodConfig,
  type ExportTessellationParams,
  type LodConfig,
} from '../lod';
import {
  trimProfileSegmentsAgainstMitreLine,
  validateProfile,
  type Profile2D,
  type ProfileSegment2D,
} from '../profile';
import {
  type Vec3,
  type SemanticElementType,
  type TessellationResult,
  type TessellationOptions,
  type PedimentElementPlacement,
  type Vec3Segment,
  type PedimentTympanumSpec,
  type TympanumComputationResult,
  type PedimentSlopedDripSpec,
  type SlopedDripComputationResult,
  type PedimentParams,
  type UV2,
  getUvScalePerMm,
} from './types';
import {
  v3,
  v3Sub,
  v3Add,
  v3Scale,
  v3Dot,
  v3Cross,
  v3Len,
  v3Norm,
  buildSampledProfile,
  signedArea2D,
  triangulatePolygon2D,
  triangulatePolygonStrict2D,
  buildSegmentCreaseTable,
  MeshAccumulator,
  buildAdaptiveLodWithBudget,
  buildEmptyResult,
} from './math-and-uv';
import {
  buildSubProfileForBlock,
  mergeTessellationResults,
  sweepMitreProfile,
} from './core-operators';

function buildPedimentRoofWithWedges(
  halfW: number,
  actualProfWidth: number,
  yEave: number,
  alphaRad: number,
  returnDepth: number,
  lod: LodConfig,
  hasApproxSplines: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult {
  const mesh = new MeshAccumulator('pediment', exportParams);
  const uvScale = getUvScalePerMm({ exportParams });
  const halfWOuter = halfW + actualProfWidth;
  const tanA = Math.tan(alphaRad);
  const yApex = yEave + halfWOuter * tanA;
  const yShoulder = yEave + actualProfWidth * tanA;

  const blOut = v3(-halfWOuter, yEave, -returnDepth);
  const brOut = v3(halfWOuter, yEave, -returnDepth);
  const bApex = v3(0, yApex, -returnDepth);
  const flOut = v3(-halfWOuter, yEave, actualProfWidth);
  const frOut = v3(halfWOuter, yEave, actualProfWidth);
  const flIn = v3(-halfW, yEave, 0);
  const flTop = v3(-halfW, yShoulder, 0);
  const frIn = v3(halfW, yEave, 0);
  const frTop = v3(halfW, yShoulder, 0);
  const fApex = v3(0, yApex, 0);

  const id = '__pediment_roof__';
  const name = 'Скат крыши фронтона';

  const emitTri = (
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    n: Vec3,
    uv0: UV2,
    uv1: UV2,
    uv2: UV2,
    semantic: SemanticElementType = 'tympanum'
  ) => {
    mesh.addTriangle(
      mesh.addVertex(p0, n, uv0),
      mesh.addVertex(p1, n, uv1),
      mesh.addVertex(p2, n, uv2),
      id,
      name,
      1e-6,
      semantic
    );
  };

  const frontUv = (p: Vec3, offsetU: number): UV2 => ({
    u: offsetU + (p.x + halfWOuter) * uvScale,
    v: (p.y - yEave) * uvScale,
  });
  const spanWUv = (halfWOuter * 2 + 20) * uvScale;

  // Front tympanum face at z = 0 (+Z)
  const nFront = v3(0, 0, 1);
  emitTri(flIn, frIn, frTop, nFront, frontUv(flIn, 0), frontUv(frIn, 0), frontUv(frTop, 0));
  emitTri(flIn, frTop, flTop, nFront, frontUv(flIn, 0), frontUv(frTop, 0), frontUv(flTop, 0));
  emitTri(flTop, frTop, fApex, nFront, frontUv(flTop, 0), frontUv(frTop, 0), frontUv(fApex, 0));

  // Back tympanum face at z = -returnDepth (-Z)
  const nBack = v3(0, 0, -1);
  emitTri(
    brOut,
    blOut,
    bApex,
    nBack,
    frontUv(brOut, spanWUv),
    frontUv(blOut, spanWUv),
    frontUv(bApex, spanWUv)
  );

  // Left roof slope
  const nLeftSlope = v3(-Math.sin(alphaRad), Math.cos(alphaRad), 0);
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const slopeUv = (p: Vec3, slopeSign: number, offsetU: number): UV2 => ({
    u: offsetU + (p.z + returnDepth) * uvScale,
    v:
      ((p.x * slopeSign * cosA + (p.y - yEave) * sinA) + halfWOuter) * uvScale,
  });
  const leftSlopeU = spanWUv * 2;
  emitTri(
    flTop,
    fApex,
    bApex,
    nLeftSlope,
    slopeUv(flTop, 1, leftSlopeU),
    slopeUv(fApex, 1, leftSlopeU),
    slopeUv(bApex, 1, leftSlopeU)
  );
  emitTri(
    flTop,
    bApex,
    blOut,
    nLeftSlope,
    slopeUv(flTop, 1, leftSlopeU),
    slopeUv(bApex, 1, leftSlopeU),
    slopeUv(blOut, 1, leftSlopeU)
  );
  emitTri(
    flTop,
    blOut,
    flOut,
    nLeftSlope,
    slopeUv(flTop, 1, leftSlopeU),
    slopeUv(blOut, 1, leftSlopeU),
    slopeUv(flOut, 1, leftSlopeU)
  );

  // Right roof slope
  const nRightSlope = v3(Math.sin(alphaRad), Math.cos(alphaRad), 0);
  const rightSlopeU = leftSlopeU + (returnDepth + actualProfWidth + 20) * uvScale;
  emitTri(
    frTop,
    bApex,
    fApex,
    nRightSlope,
    slopeUv(frTop, -1, rightSlopeU),
    slopeUv(bApex, -1, rightSlopeU),
    slopeUv(fApex, -1, rightSlopeU)
  );
  emitTri(
    frTop,
    brOut,
    bApex,
    nRightSlope,
    slopeUv(frTop, -1, rightSlopeU),
    slopeUv(brOut, -1, rightSlopeU),
    slopeUv(bApex, -1, rightSlopeU)
  );
  emitTri(
    frTop,
    frOut,
    brOut,
    nRightSlope,
    slopeUv(frTop, -1, rightSlopeU),
    slopeUv(frOut, -1, rightSlopeU),
    slopeUv(brOut, -1, rightSlopeU)
  );

  // Bottom soffit at y = yEave (-Y)
  const nBottom = v3(0, -1, 0);
  const soffitU = rightSlopeU + (returnDepth + actualProfWidth + 20) * uvScale;
  const soffitUv = (p: Vec3): UV2 => ({
    u: soffitU + (p.x + halfWOuter) * uvScale,
    v: (p.z + returnDepth) * uvScale,
  });
  emitTri(flOut, blOut, flIn, nBottom, soffitUv(flOut), soffitUv(blOut), soffitUv(flIn));
  emitTri(flIn, blOut, brOut, nBottom, soffitUv(flIn), soffitUv(blOut), soffitUv(brOut));
  emitTri(flIn, brOut, frIn, nBottom, soffitUv(flIn), soffitUv(brOut), soffitUv(frIn));
  emitTri(frIn, brOut, frOut, nBottom, soffitUv(frIn), soffitUv(brOut), soffitUv(frOut));

  // Left & right 45-degree corner wedge miter caps
  const invSqrt2 = 1 / Math.SQRT2;
  const wedgeU = soffitU + spanWUv;
  const wedgeUvL = (p: Vec3): UV2 => ({
    u: wedgeU + (p.z - 0) * Math.SQRT2 * uvScale,
    v: (p.y - yEave) * uvScale,
  });
  const wedgeU2 = wedgeU + (actualProfWidth * 2 + 20) * uvScale;
  const wedgeUvR = (p: Vec3): UV2 => ({
    u: wedgeU2 + (p.z - 0) * Math.SQRT2 * uvScale,
    v: (p.y - yEave) * uvScale,
  });
  emitTri(
    flOut,
    flIn,
    flTop,
    v3(invSqrt2, 0, invSqrt2),
    wedgeUvL(flOut),
    wedgeUvL(flIn),
    wedgeUvL(flTop),
    'mitre_joint'
  );
  emitTri(
    frIn,
    frOut,
    frTop,
    v3(-invSqrt2, 0, invSqrt2),
    wedgeUvR(frIn),
    wedgeUvR(frOut),
    wedgeUvR(frTop),
    'mitre_joint'
  );

  mesh.addEdge(fApex, bApex);
  mesh.addEdge(flOut, blOut);
  mesh.addEdge(frOut, brOut);
  mesh.addEdge(flOut, flTop);
  mesh.addEdge(flTop, fApex);
  mesh.addEdge(fApex, frTop);
  mesh.addEdge(frTop, frOut);
  mesh.addEdge(blOut, bApex);
  mesh.addEdge(bApex, brOut);
  mesh.addEdge(blOut, brOut);
  mesh.addEdge(flOut, flIn);
  mesh.addEdge(flIn, frIn);
  mesh.addEdge(frIn, frOut);

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: false,
    maxChordErrorMm: 0,
    hasApproxSplines,
    warnings,
  });
}

interface RawMeshTri {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  uva: UV2;
  uvb: UV2;
  uvc: UV2;
  n: Vec3;
  elementId: string;
  elementName: string;
  semanticType?: SemanticElementType;
}

function quantKey3D(p: Vec3): string {
  return `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)},${Math.round(p.z * 1000)}`;
}

function intersectEdgeAtY(p: Vec3, q: Vec3, targetY: number): Vec3 {
  const low = p.y <= q.y ? p : q;
  const high = p.y <= q.y ? q : p;
  const dy = high.y - low.y;
  if (dy < 1e-9) return { x: low.x, y: targetY, z: low.z };
  const t = (targetY - low.y) / dy;
  return {
    x: low.x + (high.x - low.x) * t,
    y: targetY,
    z: low.z + (high.z - low.z) * t,
  };
}

function intersectVertexAtY(
  p: Vec3,
  uvP: UV2,
  q: Vec3,
  uvQ: UV2,
  targetY: number
): { pos: Vec3; uv: UV2 } {
  const lowFirst = p.y <= q.y;
  const low = lowFirst ? p : q;
  const high = lowFirst ? q : p;
  const uvLow = lowFirst ? uvP : uvQ;
  const uvHigh = lowFirst ? uvQ : uvP;
  const dy = high.y - low.y;
  if (dy < 1e-9) return { pos: { x: low.x, y: targetY, z: low.z }, uv: uvLow };
  const t = (targetY - low.y) / dy;
  return {
    pos: {
      x: low.x + (high.x - low.x) * t,
      y: targetY,
      z: low.z + (high.z - low.z) * t,
    },
    uv: {
      u: uvLow.u + (uvHigh.u - uvLow.u) * t,
      v: uvLow.v + (uvHigh.v - uvLow.v) * t,
    },
  };
}

function clipClosedTrisAboveY(
  tris: RawMeshTri[],
  clipY: number,
  uvScale: number
): RawMeshTri[] {
  const snapY = (p: Vec3): Vec3 =>
    Math.abs(p.y - clipY) < 1e-3 ? { x: p.x, y: clipY, z: p.z } : p;

  let hasAnyBelow = false;
  for (const t of tris) {
    if (
      t.a.y < clipY - 1e-3 ||
      t.b.y < clipY - 1e-3 ||
      t.c.y < clipY - 1e-3
    ) {
      hasAnyBelow = true;
      break;
    }
  }
  if (!hasAnyBelow) {
    return tris;
  }

  const candidateTris: RawMeshTri[] = [];
  for (const t of tris) {
    const a = snapY(t.a);
    const b = snapY(t.b);
    const c = snapY(t.c);

    const verts: Array<{ pos: Vec3; uv: UV2 }> = [
      { pos: a, uv: t.uva },
      { pos: b, uv: t.uvb },
      { pos: c, uv: t.uvc },
    ];
    const aboveCount =
      (a.y > clipY ? 1 : 0) + (b.y > clipY ? 1 : 0) + (c.y > clipY ? 1 : 0);

    if (aboveCount === 0) continue;

    if (a.y >= clipY && b.y >= clipY && c.y >= clipY) {
      candidateTris.push({ ...t, a, b, c });
      continue;
    }

    const polyOut: Array<{ pos: Vec3; uv: UV2 }> = [];
    for (let i = 0; i < 3; i++) {
      const curr = verts[i];
      const next = verts[(i + 1) % 3];
      const currIn = curr.pos.y >= clipY;
      const nextIn = next.pos.y >= clipY;
      if (currIn && nextIn) {
        polyOut.push(next);
      } else if (currIn && !nextIn) {
        polyOut.push(intersectVertexAtY(curr.pos, curr.uv, next.pos, next.uv, clipY));
      } else if (!currIn && nextIn) {
        polyOut.push(intersectVertexAtY(curr.pos, curr.uv, next.pos, next.uv, clipY));
        polyOut.push(next);
      }
    }

    if (polyOut.length === 3) {
      candidateTris.push({
        ...t,
        a: polyOut[0].pos,
        b: polyOut[1].pos,
        c: polyOut[2].pos,
        uva: polyOut[0].uv,
        uvb: polyOut[1].uv,
        uvc: polyOut[2].uv,
      });
    } else if (polyOut.length === 4) {
      candidateTris.push({
        ...t,
        a: polyOut[0].pos,
        b: polyOut[1].pos,
        c: polyOut[2].pos,
        uva: polyOut[0].uv,
        uvb: polyOut[1].uv,
        uvc: polyOut[2].uv,
      });
      candidateTris.push({
        ...t,
        a: polyOut[0].pos,
        b: polyOut[2].pos,
        c: polyOut[3].pos,
        uva: polyOut[0].uv,
        uvb: polyOut[2].uv,
        uvc: polyOut[3].uv,
      });
    }
  }

  const keyToVec = new Map<string, Vec3>();
  const canon = (p: Vec3): { key: string; vec: Vec3 } => {
    const key = quantKey3D(p);
    let vec = keyToVec.get(key);
    if (!vec) {
      vec = p;
      keyToVec.set(key, vec);
    }
    return { key, vec };
  };

  let maxKeptU = 0;
  let minKeptX = Infinity;
  let minKeptZ = Infinity;
  const keptTris: RawMeshTri[] = [];
  const directedEdges = new Map<string, { u: string; v: string; count: number }>();

  const addDirected = (u: string, v: string) => {
    const ek = `${u}->${v}`;
    const existing = directedEdges.get(ek);
    if (existing) {
      existing.count++;
    } else {
      directedEdges.set(ek, { u, v, count: 1 });
    }
  };

  for (const t of candidateTris) {
    const ca = canon(t.a);
    const cb = canon(t.b);
    const cc = canon(t.c);
    if (ca.key === cb.key || cb.key === cc.key || cc.key === ca.key) continue;

    const ux = cb.vec.x - ca.vec.x;
    const uy = cb.vec.y - ca.vec.y;
    const uz = cb.vec.z - ca.vec.z;
    const vx = cc.vec.x - ca.vec.x;
    const vy = cc.vec.y - ca.vec.y;
    const vz = cc.vec.z - ca.vec.z;
    const area =
      0.5 *
      Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (area < 1e-6) continue;

    if (t.uva.u > maxKeptU) maxKeptU = t.uva.u;
    if (t.uvb.u > maxKeptU) maxKeptU = t.uvb.u;
    if (t.uvc.u > maxKeptU) maxKeptU = t.uvc.u;
    minKeptX = Math.min(minKeptX, ca.vec.x, cb.vec.x, cc.vec.x);
    minKeptZ = Math.min(minKeptZ, ca.vec.z, cb.vec.z, cc.vec.z);

    keptTris.push({ ...t, a: ca.vec, b: cb.vec, c: cc.vec });
    addDirected(ca.key, cb.key);
    addDirected(cb.key, cc.key);
    addDirected(cc.key, ca.key);
  }

  if (keptTris.length === 0) return [];

  const revAdj = new Map<string, string[]>();
  for (const entry of directedEdges.values()) {
    const opp = directedEdges.get(`${entry.v}->${entry.u}`);
    const oppCount = opp ? opp.count : 0;
    const diff = entry.count - oppCount;
    for (let k = 0; k < diff; k++) {
      const list = revAdj.get(entry.v) ?? [];
      list.push(entry.u);
      revAdj.set(entry.v, list);
    }
  }

  const nBottom = v3(0, -1, 0);
  const capOffsetU = maxKeptU + 0.05;
  const baseMinX = Number.isFinite(minKeptX) ? minKeptX : 0;
  const baseMinZ = Number.isFinite(minKeptZ) ? minKeptZ : 0;
  const capUvOf = (p: Vec3): UV2 => ({
    u: capOffsetU + (p.x - baseMinX) * uvScale,
    v: (p.z - baseMinZ) * uvScale,
  });

  while (true) {
    let startNode: string | null = null;
    for (const [k, nexts] of revAdj.entries()) {
      if (nexts.length > 0) {
        startNode = k;
        break;
      }
    }
    if (!startNode) break;

    const loopKeys: string[] = [startNode];
    let curr = startNode;
    while (true) {
      const nexts = revAdj.get(curr);
      if (!nexts || nexts.length === 0) break;
      const next = nexts.pop()!;
      if (next === startNode) break;
      loopKeys.push(next);
      curr = next;
      if (loopKeys.length > 20000) break;
    }

    if (loopKeys.length < 3) continue;
    const pts2D: Point2D[] = loopKeys.map((k) => {
      const pv = keyToVec.get(k)!;
      return { x: pv.x, y: pv.z };
    });
    const tri2D = triangulatePolygonStrict2D(pts2D);
    if (tri2D.triangles.length < 3) continue;

    const ptByKey = new Map<string, Vec3>();
    for (const k of loopKeys) {
      ptByKey.set(k, keyToVec.get(k)!);
    }
    const resolve3D = (pt: Point2D): Vec3 => {
      const exactKey = `${Math.round(pt.x * 1000)},${Math.round(clipY * 1000)},${Math.round(pt.y * 1000)}`;
      return ptByKey.get(exactKey) ?? v3(pt.x, clipY, pt.y);
    };

    const pts3D = tri2D.points.map(resolve3D);
    for (let i = 0; i < tri2D.triangles.length; i += 3) {
      const p0 = pts3D[tri2D.triangles[i]];
      const p1 = pts3D[tri2D.triangles[i + 1]];
      const p2 = pts3D[tri2D.triangles[i + 2]];
      const uv0 = capUvOf(p0);
      const uv1 = capUvOf(p1);
      const uv2 = capUvOf(p2);
      const crY =
        (p1.z - p0.z) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.z - p0.z);
      if (crY <= 0) {
        keptTris.push({
          a: p0,
          b: p1,
          c: p2,
          uva: uv0,
          uvb: uv1,
          uvc: uv2,
          n: nBottom,
          elementId: '__cap__',
          elementName: 'Торцевая грань',
          semanticType: 'caps',
        });
      } else {
        keptTris.push({
          a: p0,
          b: p2,
          c: p1,
          uva: uv0,
          uvb: uv2,
          uvc: uv1,
          n: nBottom,
          elementId: '__cap__',
          elementName: 'Торцевая грань',
          semanticType: 'caps',
        });
      }
    }
  }

  return keptTris;
}

function buildSlopedGableArmMesh(
  sub: Profile2D,
  side: 'left' | 'right',
  halfW: number,
  axisMinX: number,
  actualProfWidth: number,
  fullHeight: number,
  rakingMaxPy: number,
  topSlopeYAtApex: number,
  alphaRad: number,
  clipY: number,
  lod: LodConfig,
  pxPerMm: number,
  downgraded: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult {
  const uvScale = getUvScalePerMm({ exportParams });
  const signX = side === 'left' ? -1 : 1;
  const tanA = Math.tan(alphaRad);
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const slopeUpDir = v3(signX * -cosA, sinA, 0);
  const armSemantic: SemanticElementType =
    side === 'left' ? 'raking_cornice_left' : 'raking_cornice_right';
  const armVOffset = (side === 'left' ? 0 : (halfW + actualProfWidth) * 1.5 + 100) * uvScale;

  const sampled = buildSampledProfile(sub, pxPerMm, lod, false);
  const isClosed = sub.closed && sampled.closedLoop.length >= 3;
  const loopArea = isClosed ? signedArea2D(sampled.closedLoop) : -1;
  const normalSign = loopArea >= 0 ? 1 : -1;

  const mapCorner = (rawX: number, localPy: number): Vec3 => {
    const localX = rawX - axisMinX;
    const y =
      localPy >= rakingMaxPy - 1e-4
        ? fullHeight + Math.max(0, actualProfWidth - localX) * tanA
        : localPy;
    return v3(signX * (halfW + localX), y, localX);
  };

  const mapApex = (rawX: number, localPy: number): Vec3 => {
    const localX = rawX - axisMinX;
    const y =
      localPy >= rakingMaxPy - 1e-4
        ? topSlopeYAtApex
        : localPy + (halfW + localX) * tanA;
    return v3(0, y, localX);
  };

  const mapLeftEnd = side === 'left' ? mapCorner : mapApex;
  const mapRightEnd = side === 'left' ? mapApex : mapCorner;

  const slopeVOf = (p: Vec3): number =>
    armVOffset +
    (v3Dot(v3Sub(p, v3(signX * (halfW + actualProfWidth), 0, 0)), slopeUpDir) +
      actualProfWidth * 2) *
      uvScale;

  const rawTris: RawMeshTri[] = [];
  const allSegs = [...sub.segments, ...sub.closingSegments];
  const creaseTable = buildSegmentCreaseTable(
    allSegs,
    sub.bounds.minY,
    pxPerMm,
    lod,
    isClosed
  );

  let maxWallUMm = 0;
  for (const entry of creaseTable) {
    const { seg, pts, uMm } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      const a = pts[p];
      const b = pts[p + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;

      const uA = (uMm[p] ?? 0) * uvScale;
      const uB = (uMm[p + 1] ?? uMm[p] ?? 0) * uvScale;
      if ((uMm[p + 1] ?? 0) > maxWallUMm) maxWallUMm = uMm[p + 1] ?? 0;

      const p00 = mapLeftEnd(a.x, a.y);
      const p10 = mapLeftEnd(b.x, b.y);
      const p11 = mapRightEnd(b.x, b.y);
      const p01 = mapRightEnd(a.x, a.y);

      const uv00: UV2 = { u: uA, v: slopeVOf(p00) };
      const uv10: UV2 = { u: uB, v: slopeVOf(p10) };
      const uv11: UV2 = { u: uB, v: slopeVOf(p11) };
      const uv01: UV2 = { u: uA, v: slopeVOf(p01) };

      const q00 = p00;
      const q10 = normalSign >= 0 ? p01 : p10;
      const q11 = p11;
      const q01 = normalSign >= 0 ? p10 : p01;

      const quv00 = uv00;
      const quv10 = normalSign >= 0 ? uv01 : uv10;
      const quv11 = uv11;
      const quv01 = normalSign >= 0 ? uv10 : uv01;

      const addQuadFace = (
        v0: Vec3,
        v1: Vec3,
        v2: Vec3,
        v3p: Vec3,
        q0: UV2,
        q1: UV2,
        q2: UV2,
        q3: UV2
      ) => {
        const computeTriN = (t0: Vec3, t1: Vec3, t2: Vec3) =>
          v3Norm(v3Cross(v3Sub(t1, t0), v3Sub(t2, t0)));
        rawTris.push({
          a: v0,
          b: v1,
          c: v2,
          uva: q0,
          uvb: q1,
          uvc: q2,
          n: computeTriN(v0, v1, v2),
          elementId: seg.elementId,
          elementName: seg.elementName,
          semanticType: armSemantic,
        });
        rawTris.push({
          a: v0,
          b: v2,
          c: v3p,
          uva: q0,
          uvb: q2,
          uvc: q3,
          n: computeTriN(v0, v2, v3p),
          elementId: seg.elementId,
          elementName: seg.elementName,
          semanticType: armSemantic,
        });
      };

      addQuadFace(q00, q10, q11, q01, quv00, quv10, quv11, quv01);
    }
  }

  if (isClosed) {
    let capCursorU = maxWallUMm * uvScale + 0.05;
    const emitCap = (
      mapFn: (rawX: number, localPy: number) => Vec3,
      desiredNorm: Vec3,
      capSemantic: SemanticElementType
    ) => {
      const cap2D = sampled.closedLoop.map((pt) => {
        const p3 = mapFn(pt.x, pt.y);
        return { x: pt.x - axisMinX, y: p3.y, p3 };
      });
      const tri = triangulatePolygonStrict2D(
        cap2D.map((d) => ({ x: d.x, y: d.y }))
      );
      if (tri.triangles.length < 3) return;
      const pts3D = tri.points.map((pt) => {
        const found = cap2D.find(
          (d) => Math.hypot(d.x - pt.x, d.y - pt.y) < 1e-4
        );
        return found ? found.p3 : mapFn(pt.x + axisMinX, pt.y);
      });
      let minCX = Infinity;
      let maxCX = -Infinity;
      let minCY = Infinity;
      for (const pt of tri.points) {
        if (pt.x < minCX) minCX = pt.x;
        if (pt.x > maxCX) maxCX = pt.x;
        if (pt.y < minCY) minCY = pt.y;
      }
      const capUOff = capCursorU;
      capCursorU += Math.max(0.01, (maxCX - minCX) * uvScale) + 0.05;
      const capUvAt = (idxPt: Point2D): UV2 => ({
        u: capUOff + (idxPt.x - minCX) * uvScale,
        v: (idxPt.y - minCY) * uvScale,
      });

      const nCap = v3Norm(desiredNorm);
      for (let i = 0; i < tri.triangles.length; i += 3) {
        const idx0 = tri.triangles[i];
        const idx1 = tri.triangles[i + 1];
        const idx2 = tri.triangles[i + 2];
        const p0 = pts3D[idx0];
        const p1 = pts3D[idx1];
        const p2 = pts3D[idx2];
        const u0 = capUvAt(tri.points[idx0]);
        const u1 = capUvAt(tri.points[idx1]);
        const u2 = capUvAt(tri.points[idx2]);
        const cr = v3Cross(v3Sub(p1, p0), v3Sub(p2, p0));
        if (v3Dot(cr, nCap) >= 0) {
          rawTris.push({
            a: p0,
            b: p1,
            c: p2,
            uva: u0,
            uvb: u1,
            uvc: u2,
            n: nCap,
            elementId: '__cap__',
            elementName: 'Торцевая грань',
            semanticType: capSemantic,
          });
        } else {
          rawTris.push({
            a: p0,
            b: p2,
            c: p1,
            uva: u0,
            uvb: u2,
            uvc: u1,
            n: nCap,
            elementId: '__cap__',
            elementName: 'Торцевая грань',
            semanticType: capSemantic,
          });
        }
      }
    };

    const invSqrt2 = 1 / Math.SQRT2;
    if (side === 'left') {
      emitCap(mapCorner, v3(-invSqrt2, 0, -invSqrt2), 'mitre_joint');
      emitCap(mapApex, v3(1, 0, 0), 'caps');
    } else {
      emitCap(mapApex, v3(-1, 0, 0), 'caps');
      emitCap(mapCorner, v3(invSqrt2, 0, -invSqrt2), 'mitre_joint');
    }
  }

  const clippedTris = clipClosedTrisAboveY(rawTris, clipY, uvScale);
  const mesh = new MeshAccumulator('pediment', exportParams);
  for (const t of clippedTris) {
    mesh.addTriangle(
      mesh.addVertex(t.a, t.n, t.uva),
      mesh.addVertex(t.b, t.n, t.uvb),
      mesh.addVertex(t.c, t.n, t.uvc),
      t.elementId,
      t.elementName,
      1e-6,
      t.semanticType
    );
  }

  const clipLineAboveY = (p0: Vec3, p1: Vec3) => {
    const a = Math.abs(p0.y - clipY) < 1e-3 ? v3(p0.x, clipY, p0.z) : p0;
    const b = Math.abs(p1.y - clipY) < 1e-3 ? v3(p1.x, clipY, p1.z) : p1;
    if (a.y < clipY && b.y < clipY) return;
    if (a.y >= clipY && b.y >= clipY) {
      mesh.addEdge(a, b);
      return;
    }
    const mid = intersectEdgeAtY(a, b, clipY);
    if (a.y >= clipY) mesh.addEdge(a, mid);
    else mesh.addEdge(mid, b);
  };

  for (const entry of creaseTable) {
    const { pts, isCrease } = entry;
    for (let p = 0; p < pts.length - 1; p++) {
      clipLineAboveY(
        mapLeftEnd(pts[p].x, pts[p].y),
        mapLeftEnd(pts[p + 1].x, pts[p + 1].y)
      );
      clipLineAboveY(
        mapRightEnd(pts[p].x, pts[p].y),
        mapRightEnd(pts[p + 1].x, pts[p + 1].y)
      );
    }
    for (let p = 0; p < pts.length; p++) {
      if (!isCrease[p]) continue;
      clipLineAboveY(
        mapLeftEnd(pts[p].x, pts[p].y),
        mapRightEnd(pts[p].x, pts[p].y)
      );
    }
  }

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    maxChordErrorMm: sampled.maxChordErrorMm,
    hasApproxSplines: sub.hasApproxSplines,
    warnings,
  });
}

function cross2D(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function segmentsProperlyIntersect2D(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D
): boolean {
  const eps = 1e-4;
  const d1 = cross2D(c, d, a);
  const d2 = cross2D(c, d, b);
  const d3 = cross2D(a, b, c);
  const d4 = cross2D(a, b, d);
  return (
    ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
    ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
  );
}

function onSegment2D(a: Point2D, b: Point2D, p: Point2D, tol = 1e-3): boolean {
  const len = dist2D(a, b);
  if (len < 1e-6) return dist2D(a, p) <= tol;
  const area2 = Math.abs(cross2D(a, b, p));
  if (area2 > tol * len) return false;
  const minX = Math.min(a.x, b.x) - tol;
  const maxX = Math.max(a.x, b.x) + tol;
  const minY = Math.min(a.y, b.y) - tol;
  const maxY = Math.max(a.y, b.y) + tol;
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

function segmentsIntersectInclusive2D(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D
): boolean {
  if (segmentsProperlyIntersect2D(a, b, c, d)) return true;
  return (
    onSegment2D(c, d, a) ||
    onSegment2D(c, d, b) ||
    onSegment2D(a, b, c) ||
    onSegment2D(a, b, d)
  );
}

function signedPolyArea2D(pts: Point2D[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % pts.length];
    s += p0.x * p1.y - p1.x * p0.y;
  }
  return s * 0.5;
}

/**
 * Validates that two 3D line segments lie in a common plane and computes the simple
 * planar polygon (triangle or quadrilateral) bounded between them.
 */
export function computeTympanumFromEdges(
  edgeA: Vec3Segment,
  edgeB: Vec3Segment
): TympanumComputationResult {
  const d1 = v3Sub(edgeA.b, edgeA.a);
  const d2 = v3Sub(edgeB.b, edgeB.a);
  const len1 = v3Len(d1);
  const len2 = v3Len(d2);
  if (len1 < 1e-2 || len2 < 1e-2) {
    return { valid: false, reason: 'Выбранное ребро слишком короткое.' };
  }

  const sameDir =
    v3Len(v3Sub(edgeA.a, edgeB.a)) < 0.05 &&
    v3Len(v3Sub(edgeA.b, edgeB.b)) < 0.05;
  const revDir =
    v3Len(v3Sub(edgeA.a, edgeB.b)) < 0.05 &&
    v3Len(v3Sub(edgeA.b, edgeB.a)) < 0.05;
  if (sameDir || revDir) {
    return { valid: false, reason: 'Выберите два разных ребра.' };
  }

  const u1 = v3Scale(d1, 1 / len1);
  const u2 = v3Scale(d2, 1 / len2);
  const cross = v3Cross(u1, u2);
  const crossLen = v3Len(cross);
  const coplanarTol = Math.max(0.25, Math.min(1.0, 1e-3 * Math.max(len1, len2)));

  let normal: Vec3;
  let origin: Vec3;

  if (crossLen > 1e-3) {
    normal = v3Scale(cross, 1 / crossLen);
    const planeDist = Math.abs(v3Dot(v3Sub(edgeB.a, edgeA.a), normal));
    if (planeDist > coplanarTol) {
      return {
        valid: false,
        reason: 'Выбранные рёбра не лежат в одной плоскости.',
      };
    }
    origin = v3Scale(v3Add(edgeA.a, edgeB.a), 0.5);
  } else {
    const diff = v3Sub(edgeB.a, edgeA.a);
    const perp = v3Sub(diff, v3Scale(u1, v3Dot(diff, u1)));
    const perpLen = v3Len(perp);
    if (perpLen <= 0.1) {
      return {
        valid: false,
        reason: 'Выбранные рёбра лежат на одной прямой и не образуют плоскость.',
      };
    }
    normal = v3Norm(v3Cross(u1, perp));
    const endDist = Math.abs(v3Dot(v3Sub(edgeB.b, edgeA.a), normal));
    if (endDist > coplanarTol) {
      return {
        valid: false,
        reason: 'Выбранные рёбра не лежат в одной плоскости.',
      };
    }
    origin = edgeA.a;
  }

  // Canonicalize normal sign (+Z > +Y > +X preference)
  if (
    (Math.abs(normal.z) >= 0.4 && normal.z < 0) ||
    (Math.abs(normal.z) < 0.4 &&
      Math.abs(normal.y) >= 0.4 &&
      normal.y < 0) ||
    (Math.abs(normal.z) < 0.4 &&
      Math.abs(normal.y) < 0.4 &&
      normal.x < 0)
  ) {
    normal = v3Scale(normal, -1);
  }

  const uAxis = u1;
  const vAxis = v3Norm(v3Cross(normal, uAxis));

  const project2D = (p: Vec3): Point2D => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  };
  const lift3D = (pt: Point2D): Vec3 =>
    v3Add(origin, v3Add(v3Scale(uAxis, pt.x), v3Scale(vAxis, pt.y)));

  const pA1 = project2D(edgeA.a);
  const pB1 = project2D(edgeA.b);
  const pA2 = project2D(edgeB.a);
  const pB2 = project2D(edgeB.b);

  if (segmentsProperlyIntersect2D(pA1, pB1, pA2, pB2)) {
    return {
      valid: false,
      reason: 'Выбранные рёбра пересекаются внутри отрезков.',
    };
  }

  const dedupLoop = (raw: Point2D[]): Point2D[] => {
    const out: Point2D[] = [];
    const mergeEps = 0.25;
    for (const p of raw) {
      if (out.length === 0 || dist2D(out[out.length - 1], p) > mergeEps) {
        out.push(p);
      }
    }
    if (out.length >= 2 && dist2D(out[0], out[out.length - 1]) <= mergeEps) {
      out.pop();
    }
    return out;
  };

  const isSimplePoly = (poly: Point2D[]): boolean => {
    if (poly.length < 3) return false;
    if (Math.abs(signedPolyArea2D(poly)) <= 1.0) return false;
    if (poly.length === 3) return true;
    // Opposite edges must not intersect
    if (
      segmentsIntersectInclusive2D(poly[0], poly[1], poly[2], poly[3]) ||
      segmentsIntersectInclusive2D(poly[1], poly[2], poly[3], poly[0])
    ) {
      return false;
    }
    // Reject 180-degree collinear foldbacks at any vertex
    for (let i = 0; i < poly.length; i++) {
      const prev = poly[(i - 1 + poly.length) % poly.length];
      const curr = poly[i];
      const next = poly[(i + 1) % poly.length];
      const e1x = prev.x - curr.x;
      const e1y = prev.y - curr.y;
      const e2x = next.x - curr.x;
      const e2y = next.y - curr.y;
      const l1 = Math.hypot(e1x, e1y);
      const l2 = Math.hypot(e2x, e2y);
      if (l1 < 1e-3 || l2 < 1e-3) return false;
      const c = Math.abs(e1x * e2y - e1y * e2x);
      if (c <= 1e-3 * l1 * l2 && e1x * e2x + e1y * e2y > 0) {
        return false;
      }
    }
    return true;
  };

  const candidates = [
    dedupLoop([pA1, pB1, pB2, pA2]),
    dedupLoop([pA1, pB1, pA2, pB2]),
  ]
    .filter(isSimplePoly)
    .map((poly) => {
      const area = Math.abs(signedPolyArea2D(poly));
      const perim = poly.reduce(
        (acc, p, idx) => acc + dist2D(p, poly[(idx + 1) % poly.length]),
        0
      );
      return { poly, area, perim };
    });

  if (candidates.length === 0) {
    return {
      valid: false,
      reason: 'Выбранные рёбра не образуют корректный замкнутый контур.',
    };
  }

  // Prefer simple loop with larger area (or shorter perimeter on equal area)
  candidates.sort((a, b) => b.area - a.area || a.perim - b.perim);
  const chosen = candidates[0];
  const ordered2D =
    signedPolyArea2D(chosen.poly) >= 0
      ? chosen.poly
      : [...chosen.poly].reverse();

  return {
    valid: true,
    polygon: ordered2D.map(lift3D),
    normal,
    uAxis,
    vAxis,
    origin,
    areaMm2: chosen.area,
  };
}

function buildCustomTympanumPart(
  spec: PedimentTympanumSpec,
  lod: LodConfig,
  hasApproxSplines: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult | null {
  const computed = computeTympanumFromEdges(spec.edgeA, spec.edgeB);
  if (!computed.valid) return null;

  const { polygon, normal, uAxis, vAxis, origin } = computed;
  const uvScale = getUvScalePerMm({ exportParams });

  const pts2D: Point2D[] = polygon.map((p) => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  });

  const tri = triangulatePolygon2D(pts2D);
  if (tri.triangles.length < 3) return null;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  for (const pt of tri.points) {
    if (pt.x < minU) minU = pt.x;
    if (pt.x > maxU) maxU = pt.x;
    if (pt.y < minV) minV = pt.y;
  }
  const spanUMm = Math.max(1, maxU - minU);
  const backOffsetU = (spanUMm + 20) * uvScale;

  const points3D = tri.points.map((pt) =>
    v3Add(origin, v3Add(v3Scale(uAxis, pt.x), v3Scale(vAxis, pt.y)))
  );

  const mesh = new MeshAccumulator('pediment', exportParams);
  const elementId = `__tympanum_${spec.id}`;
  const elementName = 'Тимпан';

  const frontVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], normal, {
      u: (pt.x - minU) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );
  const negNormal = v3Scale(normal, -1);
  const backVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], negNormal, {
      u: backOffsetU + (maxU - pt.x) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );

  for (let i = 0; i < tri.triangles.length; i += 3) {
    const i0 = tri.triangles[i];
    const i1 = tri.triangles[i + 1];
    const i2 = tri.triangles[i + 2];
    mesh.addTriangle(
      frontVerts[i0],
      frontVerts[i1],
      frontVerts[i2],
      elementId,
      elementName,
      1e-6,
      'tympanum'
    );
    mesh.addTriangle(
      backVerts[i0],
      backVerts[i2],
      backVerts[i1],
      elementId,
      elementName,
      1e-6,
      'tympanum'
    );
  }

  for (let i = 0; i < points3D.length; i++) {
    mesh.addEdge(points3D[i], points3D[(i + 1) % points3D.length]);
  }

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: false,
    maxChordErrorMm: 0,
    hasApproxSplines,
    warnings,
  });
}

export function isHorizontalEdge3D(a: Vec3, b: Vec3): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-2) return false;
  return Math.abs(dy) <= Math.max(0.25, len * 1e-3);
}

/**
 * Computes a sloped drip ("Наклонный слезник") plane spanned between a selected horizontal 3D edge
 * and a parallel segment offset by `distanceMm` and tilted by `angleDeg` relative to the
 * horizontal XZ plane.
 */
export function computeSlopedDripFromEdge(
  edge: Vec3Segment,
  distanceMm: number,
  angleDeg: number,
  flipSide = false
): SlopedDripComputationResult {
  const d1 = v3Sub(edge.b, edge.a);
  const len = v3Len(d1);
  if (len < 1e-2) {
    return { valid: false, reason: 'Выбранное ребро слишком короткое.' };
  }
  if (!isHorizontalEdge3D(edge.a, edge.b)) {
    return {
      valid: false,
      reason: 'Для «Наклонного слезника» выберите горизонтальное ребро.',
    };
  }
  if (!Number.isFinite(distanceMm) || distanceMm < 0.5) {
    return {
      valid: false,
      reason: 'Расстояние между отрезком и ребром должно быть не менее 0,5 мм.',
    };
  }
  if (!Number.isFinite(angleDeg) || Math.abs(angleDeg) >= 89.9) {
    return {
      valid: false,
      reason: 'Угол наклона должен быть строго в пределах от -89° до +89°.',
    };
  }

  const u = v3Scale(d1, 1 / len);
  const horizLen = Math.hypot(u.x, u.z);
  const mid = v3Scale(v3Add(edge.a, edge.b), 0.5);

  let hx: number;
  let hz: number;
  if (horizLen > 1e-4) {
    hx = u.z / horizLen;
    hz = -u.x / horizLen;
    if (Math.abs(hz) >= Math.abs(hx)) {
      const wantNegZ = mid.z >= -1e-2;
      if ((wantNegZ && hz > 0) || (!wantNegZ && hz < 0)) {
        hx = -hx;
        hz = -hz;
      }
    } else {
      if (Math.abs(mid.x) > 1e-2) {
        if (hx * mid.x > 0) {
          hx = -hx;
          hz = -hz;
        }
      } else if (hx < 0) {
        hx = -hx;
        hz = -hz;
      }
    }
    if (flipSide) {
      hx = -hx;
      hz = -hz;
    }
  } else {
    hx = 0;
    hz = flipSide ? 1 : -1;
  }

  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const offsetDir = v3Norm(v3(hx * cosA, sinA, hz * cosA));

  const crossProd = v3Cross(u, offsetDir);
  const crossLen = v3Len(crossProd);
  if (crossLen < 1e-3) {
    return {
      valid: false,
      reason: 'Невозможно построить плоскость под этим углом для данного ребра.',
    };
  }

  const offsetVec = v3Scale(offsetDir, distanceMm / crossLen);
  const offsetEdge: Vec3Segment = {
    a: v3Add(edge.a, offsetVec),
    b: v3Add(edge.b, offsetVec),
  };

  let normal = v3Scale(crossProd, 1 / crossLen);
  if (
    (Math.abs(normal.y) >= 0.4 && normal.y < 0) ||
    (Math.abs(normal.y) < 0.4 &&
      Math.abs(normal.z) >= 0.4 &&
      normal.z < 0) ||
    (Math.abs(normal.y) < 0.4 &&
      Math.abs(normal.z) < 0.4 &&
      normal.x < 0)
  ) {
    normal = v3Scale(normal, -1);
  }

  const origin = edge.a;
  const uAxis = u;
  const vAxis = v3Norm(v3Cross(normal, uAxis));

  const raw3D: [Vec3, Vec3, Vec3, Vec3] = [
    edge.a,
    edge.b,
    offsetEdge.b,
    offsetEdge.a,
  ];
  const pts2D: Point2D[] = raw3D.map((p) => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  });

  const signedArea = signedPolyArea2D(pts2D);
  const areaMm2 = Math.abs(signedArea);
  if (areaMm2 <= 1.0) {
    return {
      valid: false,
      reason: 'Площадь плоскости слишком мала для построения.',
    };
  }

  const ordered3D: [Vec3, Vec3, Vec3, Vec3] =
    signedArea >= 0
      ? raw3D
      : [raw3D[3], raw3D[2], raw3D[1], raw3D[0]];

  return {
    valid: true,
    offsetEdge,
    polygon: ordered3D,
    normal,
    uAxis,
    vAxis,
    origin,
    areaMm2,
  };
}

function buildSlopedDripPart(
  spec: PedimentSlopedDripSpec,
  lod: LodConfig,
  hasApproxSplines: boolean,
  warnings: string[],
  exportParams?: ExportTessellationParams
): TessellationResult | null {
  const computed = computeSlopedDripFromEdge(
    spec.edge,
    spec.distanceMm,
    spec.angleDeg,
    Boolean(spec.flipSide)
  );
  if (!computed.valid) return null;

  const { polygon, normal, uAxis, vAxis, origin } = computed;
  const uvScale = getUvScalePerMm({ exportParams });

  const pts2D: Point2D[] = polygon.map((p) => {
    const rel = v3Sub(p, origin);
    return {
      x: v3Dot(rel, uAxis),
      y: v3Dot(rel, vAxis),
    };
  });

  const tri = triangulatePolygon2D(pts2D);
  if (tri.triangles.length < 3) return null;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  for (const pt of tri.points) {
    if (pt.x < minU) minU = pt.x;
    if (pt.x > maxU) maxU = pt.x;
    if (pt.y < minV) minV = pt.y;
  }
  const spanUMm = Math.max(1, maxU - minU);
  const backOffsetU = (spanUMm + 20) * uvScale;

  const points3D = tri.points.map((pt) =>
    v3Add(origin, v3Add(v3Scale(uAxis, pt.x), v3Scale(vAxis, pt.y)))
  );

  const mesh = new MeshAccumulator('pediment', exportParams);
  const elementId = `__sloped_drip_${spec.id}`;
  const elementName = 'Наклонный слезник';

  const frontVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], normal, {
      u: (pt.x - minU) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );
  const negNormal = v3Scale(normal, -1);
  const backVerts = tri.points.map((pt, i) =>
    mesh.addVertex(points3D[i], negNormal, {
      u: backOffsetU + (maxU - pt.x) * uvScale,
      v: (pt.y - minV) * uvScale,
    })
  );

  for (let i = 0; i < tri.triangles.length; i += 3) {
    const i0 = tri.triangles[i];
    const i1 = tri.triangles[i + 1];
    const i2 = tri.triangles[i + 2];
    mesh.addTriangle(
      frontVerts[i0],
      frontVerts[i1],
      frontVerts[i2],
      elementId,
      elementName,
      1e-6,
      'horizontal_cornice'
    );
    mesh.addTriangle(
      backVerts[i0],
      backVerts[i2],
      backVerts[i1],
      elementId,
      elementName,
      1e-6,
      'horizontal_cornice'
    );
  }

  for (let i = 0; i < points3D.length; i++) {
    mesh.addEdge(points3D[i], points3D[(i + 1) % points3D.length]);
  }

  return mesh.finalize({
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: false,
    maxChordErrorMm: 0,
    hasApproxSplines,
    warnings,
  });
}

/**
 * Builds a complete watertight 3D Vignola classical pediment assembly (horizontal cornice +
 * left & right sloped raking cornices) supporting both exact bisector mitre joints (`'mitre'`)
 * and Vignola optical vertical-projection joints (`'vignola'`), as well as Denticular (Section RS)
 * and Mutular (Section VX) profiles.
 */
export function buildPedimentMesh(
  profile: Profile2D,
  params: PedimentParams
): TessellationResult {
  const width = Math.max(40, params.pedimentWidth || 1600);
  const angleDeg = Math.max(2, Math.min(60, params.pedimentAngle || 22.5));
  const moldingMode = params.moldingMode ?? 'denticular';
  const jointMode = params.jointMode ?? 'mitre';

  const alphaRad = (angleDeg * Math.PI) / 180;
  const halfW = width * 0.5;
  const apexY = halfW * Math.tan(alphaRad);

  const pLeft = v3(-halfW, 0, 0);
  const pRight = v3(halfW, 0, 0);
  const pApex = v3(0, apexY, 0);

  // Subtle architectural distinction for mutular Section VX:
  // widen profile overhang step slightly on top fillet if profile has >= 2 segments,
  // preserving exact segment count & continuity.
  let workingProfile = profile;
  if (moldingMode === 'mutular' && profile.segments.length >= 2) {
    const first = profile.segments[0];
    const isHorizTop =
      first.kind === 'line' && Math.abs(first.end.y - first.start.y) < 1e-4;
    if (isHorizTop) {
      const bonusOut = Math.min(6, Math.max(1, profile.partMm * 0.15));
      const newSegs = profile.segments.map((s, idx) => {
        if (idx === 0) {
          return {
            ...s,
            end: { x: s.end.x + bonusOut, y: s.end.y },
          };
        }
        if (idx === 1) {
          return {
            ...s,
            start: { x: s.start.x + bonusOut, y: s.start.y },
          };
        }
        return s;
      });
      let newMaxX = profile.bounds.maxX;
      for (const s of newSegs) {
        if (s.start.x > newMaxX) newMaxX = s.start.x;
        if (s.end.x > newMaxX) newMaxX = s.end.x;
      }
      const candidateProfile: Profile2D = {
        ...profile,
        segments: newSegs,
        bounds: {
          ...profile.bounds,
          maxX: newMaxX,
          widthMm: Math.max(0, newMaxX - profile.bounds.minX),
        },
      };
      if (validateProfile(newSegs, profile.closingSegments).isValid) {
        workingProfile = candidateProfile;
      }
    }
  }

  // In 'vignola' mode, raking normal thickness scales by cos(alpha) so plumb vertical cuts at
  // +/-W/2 and apex (x=0) match horizontal height H exactly (vertical up = (0, 1, 0)).
  // In 'mitre' mode, bisector cuts at +/-W/2 use up = (±tan(alpha/2), 1, 0) and apex vertical
  // cut uses up = (0, 1/cos(alpha), 0), keeping unscaled cornice thickness H on all three arms.
  const dxMitre = jointMode === 'vignola' ? 0 : Math.tan(alphaRad * 0.5);
  const apexScaleY =
    jointMode === 'vignola' ? 1 : 1 / Math.max(1e-4, Math.cos(alphaRad));

  const fLeft = {
    origin: pLeft,
    right: v3(0, 0, 1),
    up: v3(-dxMitre, 1, 0),
    tangent: v3(1, 0, 0),
  };
  const fRight = {
    origin: pRight,
    right: v3(0, 0, 1),
    up: v3(dxMitre, 1, 0),
    tangent: v3(-Math.cos(alphaRad), Math.sin(alphaRad), 0),
  };
  const fApex = {
    origin: pApex,
    right: v3(0, 0, 1),
    up: v3(0, apexScaleY, 0),
    tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
  };

  const pxPerMm = params.pxPerMm ?? 4;
  const returnDepth = Math.max(0, params.returnDepthMm ?? 0);
  const hasReturn = returnDepth > 1e-3;
  const explicitPlacements = params.elementPlacements ?? {};
  const hasCustomPlacement = workingProfile.segments.some((s) => {
    const p = explicitPlacements[s.elementId];
    return p === 'top' || p === 'bottom';
  });

  if (!hasCustomPlacement && !hasReturn) {
    const basePediment = sweepMitreProfile(
      workingProfile,
      [pLeft, pRight, pApex],
      [pLeft, pRight, pApex],
      {
        ...params,
        closedPath: true,
        planarXY: true,
        orient: 'tangent',
        frameSemantics: [
          'horizontal_cornice',
          'raking_cornice_right',
          'raking_cornice_left',
        ],
        customFrames: [fLeft, fRight, fApex],
      }
    );
    const customSpecs = params.tympanums ?? [];
    const dripSpecs = params.slopedDrips ?? [];
    if (customSpecs.length === 0 && dripSpecs.length === 0) {
      return basePediment;
    }
    const baseLod = getLodConfig(basePediment.meta.lodLevel);
    const customParts: TessellationResult[] = [];
    for (const spec of customSpecs) {
      const part = buildCustomTympanumPart(
        spec,
        baseLod,
        workingProfile.hasApproxSplines,
        [],
        params.exportParams
      );
      if (part) customParts.push(part);
    }
    for (const drip of dripSpecs) {
      const part = buildSlopedDripPart(
        drip,
        baseLod,
        workingProfile.hasApproxSplines,
        [],
        params.exportParams
      );
      if (part) customParts.push(part);
    }
    if (customParts.length === 0) {
      return basePediment;
    }
    return mergeTessellationResults([basePediment, ...customParts], {
      operator: 'pediment',
      lodLevel: basePediment.meta.lodLevel,
      effectiveTargetSegmentPx: basePediment.meta.effectiveTargetSegmentPx,
      lodDowngraded: basePediment.meta.lodDowngraded,
      hasApproxSplines: workingProfile.hasApproxSplines,
      warnings: basePediment.meta.warnings,
      exportParams: params.exportParams,
    });
  }

  const { lod, downgraded } = buildAdaptiveLodWithBudget(params, (candidate) => {
    const s = buildSampledProfile(workingProfile, pxPerMm, candidate, false);
    return s.vertices.length * (hasReturn ? 8 : 6);
  });

  const warnings = workingProfile.validation.warnings.map((w) => w.message);
  if (!workingProfile.validation.isValid) {
    return buildEmptyResult(
      'pediment',
      workingProfile,
      lod,
      [...workingProfile.validation.errors.map((e) => e.message), ...warnings],
      params
    );
  }

  // Resolve per-segment placement; bridge untouched zero-height steps between identical neighbors
  const segCount = workingProfile.segments.length;
  const resolvedPlacements: PedimentElementPlacement[] = new Array(segCount).fill('both');
  for (let i = 0; i < segCount; i++) {
    const s = workingProfile.segments[i];
    resolvedPlacements[i] = explicitPlacements[s.elementId] ?? 'both';
  }
  for (let i = 0; i < segCount; i++) {
    const s = workingProfile.segments[i];
    if (
      explicitPlacements[s.elementId] === undefined &&
      s.kind === 'line' &&
      Math.abs(s.end.y - s.start.y) < 1e-4
    ) {
      let prevP: PedimentElementPlacement | null = null;
      for (let j = i - 1; j >= 0; j--) {
        const sj = workingProfile.segments[j];
        if (Math.abs(sj.end.y - sj.start.y) >= 1e-4) {
          prevP = resolvedPlacements[j];
          break;
        }
      }
      let nextP: PedimentElementPlacement | null = null;
      for (let j = i + 1; j < segCount; j++) {
        const sj = workingProfile.segments[j];
        if (Math.abs(sj.end.y - sj.start.y) >= 1e-4) {
          nextP = resolvedPlacements[j];
          break;
        }
      }
      if (prevP && nextP && prevP === nextP) {
        resolvedPlacements[i] = prevP;
      }
    }
  }

  const blocks: Array<{
    placement: PedimentElementPlacement;
    segments: ProfileSegment2D[];
  }> = [];
  for (let i = 0; i < segCount; i++) {
    const seg = workingProfile.segments[i];
    const placement = resolvedPlacements[i];
    const prev = blocks[blocks.length - 1];
    if (prev && prev.placement === placement) {
      prev.segments.push(seg);
    } else {
      blocks.push({ placement, segments: [seg] });
    }
  }

  const axisMinX = workingProfile.bounds.minX;
  const axisMinY = workingProfile.bounds.minY;
  const parts: TessellationResult[] = [];
  const commonSubOpts: TessellationOptions = {
    lodLevel: lod.level,
    pxPerMm,
    mobileMode: params.mobileMode,
    economyMode: params.economyMode,
    targetSegmentPxOverride: lod.targetSegmentPx,
    exportParams: params.exportParams,
  };

  // U-shaped ("П-образный") horizontal sweep path when 90° corner returns are active
  const pLeftBack = v3(-halfW, 0, -returnDepth);
  const pRightBack = v3(halfW, 0, -returnDepth);
  const uFrames = [
    {
      origin: pLeftBack,
      right: v3(-1, 0, 0),
      up: v3(0, 1, 0),
      tangent: v3(0, 0, 1),
      segRightOut: v3(-1, 0, 0),
      segUpOut: v3(0, 1, 0),
    },
    {
      origin: pLeft,
      right: v3(-1, 0, 1),
      up: v3(0, 1, 0),
      tangent: v3(1, 0, 0),
      segRightOut: v3(0, 0, 1),
      segUpOut: v3(0, 1, 0),
    },
    {
      origin: pRight,
      right: v3(1, 0, 1),
      up: v3(0, 1, 0),
      tangent: v3(0, 0, -1),
      segRightOut: v3(1, 0, 0),
      segUpOut: v3(0, 1, 0),
    },
    {
      origin: pRightBack,
      right: v3(1, 0, 0),
      up: v3(0, 1, 0),
      tangent: v3(0, 0, -1),
      segRightOut: v3(1, 0, 0),
      segUpOut: v3(0, 1, 0),
    },
  ];
  const uPath = [pLeftBack, pLeft, pRight, pRightBack];

  const leftReturnMiterFrames = [uFrames[0], uFrames[1]];
  const rightReturnMiterFrames = [uFrames[2], uFrames[3]];

  const sinA = Math.max(1e-4, Math.sin(alphaRad));
  const cotA = Math.cos(alphaRad) / sinA;

  // Compute horizontal-cornice top elevation & raking top elevation across non-zero-height blocks
  let maxHorizPy = 0;
  let rakingMaxPy = 0;
  let hasRakingBlocks = false;
  let hasHorizBlocks = false;
  const activeBlocks: Array<{
    placement: PedimentElementPlacement;
    segments: ProfileSegment2D[];
    sub: Profile2D;
    relMinY: number;
    relMaxY: number;
  }> = [];

  for (const block of blocks) {
    let minBlockY = Infinity;
    let maxBlockY = -Infinity;
    for (const s of block.segments) {
      minBlockY = Math.min(minBlockY, s.start.y, s.end.y);
      maxBlockY = Math.max(maxBlockY, s.start.y, s.end.y);
    }
    if (maxBlockY - minBlockY < 1e-4) continue;

    const sub = buildSubProfileForBlock(
      workingProfile,
      block.segments,
      axisMinX,
      workingProfile.closed
    );
    const subSampled = buildSampledProfile(sub, pxPerMm, lod, false);
    let relMinY = Infinity;
    let relMaxY = -Infinity;
    for (const v of subSampled.vertices) {
      if (v.y < relMinY) relMinY = v.y;
      if (v.y > relMaxY) relMaxY = v.y;
    }
    if (!Number.isFinite(relMinY) || relMaxY - relMinY < 1e-4) continue;

    activeBlocks.push({
      placement: block.placement,
      segments: block.segments,
      sub,
      relMinY,
      relMaxY,
    });

    if (block.placement === 'both' || block.placement === 'bottom') {
      hasHorizBlocks = true;
      if (relMaxY > maxHorizPy) maxHorizPy = relMaxY;
    }
    if (block.placement === 'both' || block.placement === 'top') {
      hasRakingBlocks = true;
      if (relMaxY > rakingMaxPy) rakingMaxPy = relMaxY;
    }
  }

  let actualMaxX = workingProfile.bounds.maxX;
  for (const s of [...workingProfile.segments, ...workingProfile.closingSegments]) {
    if (s.start.x > actualMaxX) actualMaxX = s.start.x;
    if (s.end.x > actualMaxX) actualMaxX = s.end.x;
  }
  const actualProfWidth = Math.max(workingProfile.bounds.widthMm, actualMaxX - axisMinX);
  const fullHeight = workingProfile.bounds.heightMm;
  const halfWOuter = halfW + actualProfWidth;
  const topSlopeYAtApex = fullHeight + halfWOuter * Math.tan(alphaRad);
  const apexOriginYOuter = topSlopeYAtApex - apexScaleY * rakingMaxPy;
  const pApexOuter = v3(0, apexOriginYOuter, 0);
  const fApexOuter = {
    origin: pApexOuter,
    right: v3(0, 0, 1),
    up: v3(0, apexScaleY, 0),
    tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
  };

  const uvScale = getUvScalePerMm(params);
  const rakingVOffsetBase = (width + returnDepth * 2 + 200) * uvScale;

  const emitRakingArmWithOuterClamp = (
    armSub: Profile2D,
    armMinY: number,
    armMaxY: number,
    armSegments?: ProfileSegment2D[]
  ) => {
    if (hasReturn) {
      const clipY = maxHorizPy;
      for (const side of ['left', 'right'] as const) {
        const armMesh = buildSlopedGableArmMesh(
          armSub,
          side,
          halfW,
          axisMinX,
          actualProfWidth,
          fullHeight,
          rakingMaxPy,
          topSlopeYAtApex,
          alphaRad,
          clipY,
          lod,
          pxPerMm,
          downgraded,
          warnings,
          params.exportParams
        );
        if (armMesh.meta.triangleCount > 0) {
          parts.push(armMesh);
        }
      }
      return;
    }

    const clipY = maxHorizPy;
    const armYTopAtOuter = fullHeight - apexScaleY * (rakingMaxPy - armMaxY);
    const armYBotAtOuter = fullHeight - apexScaleY * (rakingMaxPy - armMinY);

    if (armYBotAtOuter >= clipY - 1e-3) {
      const outerOriginY = fullHeight - apexScaleY * rakingMaxPy;
      const pRightOuter = v3(halfWOuter, outerOriginY, 0);
      const pLeftOuter = v3(-halfWOuter, outerOriginY, 0);
      const fRightOuter = {
        origin: pRightOuter,
        right: v3(0, 0, 1),
        up: v3(0, apexScaleY, 0),
        tangent: v3(-Math.cos(alphaRad), Math.sin(alphaRad), 0),
      };
      const fLeftOuter = {
        origin: pLeftOuter,
        right: v3(0, 0, 1),
        up: v3(0, apexScaleY, 0),
        tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
      };
      parts.push(
        sweepMitreProfile(
          armSub,
          [pRightOuter, pApexOuter, pLeftOuter],
          [pRightOuter, pApexOuter, pLeftOuter],
          {
            ...commonSubOpts,
            closedPath: false,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: ['raking_cornice_right', 'raking_cornice_left'],
            capSemantic: 'mitre_joint',
            uvVOffset: rakingVOffsetBase,
            customFrames: [fRightOuter, fApexOuter, fLeftOuter],
          }
        )
      );
      return;
    }

    if (armYTopAtOuter <= clipY + 1e-3) {
      const cutUpMag = apexScaleY * cotA;
      const cutOriginRightX = (apexOriginYOuter - clipY) * cotA;
      const maxClearX = cutOriginRightX + armMaxY * cutUpMag;
      if (maxClearX > 1.0) {
        const pRightCut = v3(cutOriginRightX, clipY, 0);
        const pLeftCut = v3(-cutOriginRightX, clipY, 0);
        const fRightCut = {
          origin: pRightCut,
          right: v3(0, 0, 1),
          up: v3(cutUpMag, 0, 0),
          tangent: v3(-Math.cos(alphaRad), Math.sin(alphaRad), 0),
        };
        const fLeftCut = {
          origin: pLeftCut,
          right: v3(0, 0, 1),
          up: v3(-cutUpMag, 0, 0),
          tangent: v3(-Math.cos(alphaRad), -Math.sin(alphaRad), 0),
        };
        parts.push(
          sweepMitreProfile(
            armSub,
            [pRightCut, pApexOuter, pLeftCut],
            [pRightCut, pApexOuter, pLeftCut],
            {
              ...commonSubOpts,
              closedPath: false,
              planarXY: true,
              orient: 'tangent',
              frameSemantics: ['raking_cornice_right', 'raking_cornice_left'],
              capSemantic: 'mitre_joint',
              uvVOffset: rakingVOffsetBase,
              customFrames: [fRightCut, fApexOuter, fLeftCut],
            }
          )
        );
      }
      return;
    }

    if (armSegments && armSegments.length > 0) {
      const splitLocalPy = rakingMaxPy - (fullHeight - clipY) / apexScaleY;
      const splitProfileY = axisMinY + splitLocalPy;
      const splitPlane: Line2D = {
        start: { x: axisMinX - 100, y: splitProfileY },
        end: { x: axisMinX + actualProfWidth + 100, y: splitProfileY },
      };

      const upperSegs = trimProfileSegmentsAgainstMitreLine(
        armSegments,
        splitPlane,
        'left'
      );
      if (upperSegs.length > 0 && armMaxY - splitLocalPy > 1e-2) {
        const upperSub = buildSubProfileForBlock(
          workingProfile,
          upperSegs,
          axisMinX,
          workingProfile.closed
        );
        if (validateProfile(upperSub.segments, upperSub.closingSegments).isValid) {
          emitRakingArmWithOuterClamp(upperSub, splitLocalPy, armMaxY);
        }
      }

      const lowerSegs = trimProfileSegmentsAgainstMitreLine(
        armSegments,
        splitPlane,
        'right'
      );
      if (lowerSegs.length > 0 && splitLocalPy - armMinY > 1e-2) {
        const lowerSub = buildSubProfileForBlock(
          workingProfile,
          lowerSegs,
          axisMinX,
          workingProfile.closed
        );
        if (validateProfile(lowerSub.segments, lowerSub.closingSegments).isValid) {
          emitRakingArmWithOuterClamp(lowerSub, armMinY, splitLocalPy);
        }
      }
    }
  };

  for (const item of activeBlocks) {
    const { placement, segments: blockSegments, sub, relMinY, relMaxY } = item;

    if (placement === 'both') {
      if (!hasReturn) {
        parts.push(
          sweepMitreProfile(sub, [pLeft, pRight, pApex], [pLeft, pRight, pApex], {
            ...commonSubOpts,
            closedPath: true,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: [
              'horizontal_cornice',
              'raking_cornice_right',
              'raking_cornice_left',
            ],
            customFrames: [fLeft, fRight, fApex],
          })
        );
      } else {
        parts.push(
          sweepMitreProfile(sub, uPath, [pLeft, pRight], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: [
              'horizontal_cornice',
              'horizontal_cornice',
              'horizontal_cornice',
            ],
            capSemantic: 'caps',
            customFrames: uFrames,
          })
        );

        emitRakingArmWithOuterClamp(sub, relMinY, relMaxY, blockSegments);
      }
    } else if (placement === 'top') {
      if (!hasReturn) {
        parts.push(
          sweepMitreProfile(sub, [pRight, pApex, pLeft], [pRight, pApex, pLeft], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: ['raking_cornice_right', 'raking_cornice_left'],
            capSemantic: 'mitre_joint',
            uvVOffset: rakingVOffsetBase,
            customFrames: [fRight, fApex, fLeft],
          })
        );
      } else {
        parts.push(
          sweepMitreProfile(sub, [pLeftBack, pLeft], [], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: ['horizontal_cornice'],
            capSemantic: 'mitre_joint',
            customFrames: leftReturnMiterFrames,
          })
        );
        parts.push(
          sweepMitreProfile(sub, [pRight, pRightBack], [], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: ['horizontal_cornice'],
            capSemantic: 'mitre_joint',
            uvVOffset: (returnDepth + 80) * uvScale,
            customFrames: rightReturnMiterFrames,
          })
        );

        emitRakingArmWithOuterClamp(sub, relMinY, relMaxY, blockSegments);
      }
    } else {
      if (!hasReturn) {
        parts.push(
          sweepMitreProfile(sub, [pLeft, pRight], [pLeft, pRight], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: true,
            orient: 'tangent',
            frameSemantics: ['horizontal_cornice'],
            capSemantic: 'mitre_joint',
            customFrames: [fLeft, fRight],
          })
        );
      } else {
        parts.push(
          sweepMitreProfile(sub, uPath, [pLeft, pRight], {
            ...commonSubOpts,
            closedPath: false,
            planarXY: false,
            alignProfileSpineToPath: true,
            orient: 'tangent',
            frameSemantics: [
              'horizontal_cornice',
              'horizontal_cornice',
              'horizontal_cornice',
            ],
            capSemantic: 'caps',
            customFrames: uFrames,
          })
        );
      }
    }
  }

  if (hasReturn && hasRakingBlocks) {
    const roofEaveY = hasHorizBlocks || fullHeight > 0 ? fullHeight : 0;
    parts.push(
      buildPedimentRoofWithWedges(
        halfW,
        actualProfWidth,
        roofEaveY,
        alphaRad,
        returnDepth,
        lod,
        workingProfile.hasApproxSplines,
        warnings,
        params.exportParams
      )
    );
  }

  for (const spec of params.tympanums ?? []) {
    const customPart = buildCustomTympanumPart(
      spec,
      lod,
      workingProfile.hasApproxSplines,
      warnings,
      params.exportParams
    );
    if (customPart) parts.push(customPart);
  }

  for (const drip of params.slopedDrips ?? []) {
    const dripPart = buildSlopedDripPart(
      drip,
      lod,
      workingProfile.hasApproxSplines,
      warnings,
      params.exportParams
    );
    if (dripPart) parts.push(dripPart);
  }

  if (parts.length === 0) {
    return buildEmptyResult(
      'pediment',
      workingProfile,
      lod,
      [
        'Ни один элемент профиля не имеет ненулевой высоты для построения фронтона.',
        ...warnings,
      ],
      params
    );
  }

  return mergeTessellationResults(parts, {
    operator: 'pediment',
    lodLevel: lod.level,
    effectiveTargetSegmentPx: lod.targetSegmentPx,
    lodDowngraded: downgraded,
    hasApproxSplines: workingProfile.hasApproxSplines,
    warnings,
    exportParams: params.exportParams,
  });
}

/**
 * Utility for checking closed-manifold boundary edges by vertex position (rounded to 1e-3 mm).
 */
export function countBoundaryEdgesByPosition(mesh: TessellationResult): number {
  const edgeCounts = new Map<string, number>();
  const keyOf = (vi: number) => {
    const x = Math.round(mesh.positions[vi * 3] * 1000);
    const y = Math.round(mesh.positions[vi * 3 + 1] * 1000);
    const z = Math.round(mesh.positions[vi * 3 + 2] * 1000);
    return `${x},${y},${z}`;
  };
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  for (let i = 0; i < mesh.indices.length; i += 3) {
    const k0 = keyOf(mesh.indices[i]);
    const k1 = keyOf(mesh.indices[i + 1]);
    const k2 = keyOf(mesh.indices[i + 2]);
    if (k0 === k1 || k1 === k2 || k2 === k0) continue;
    for (const [a, b] of [
      [k0, k1],
      [k1, k2],
      [k2, k0],
    ]) {
      const ek = edgeKey(a, b);
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }
  }

  let boundaryCount = 0;
  for (const count of edgeCounts.values()) {
    if (count % 2 !== 0) boundaryCount++;
  }
  return boundaryCount;
}
