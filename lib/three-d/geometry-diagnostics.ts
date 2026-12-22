import type { Profile2D } from './profile';
import {
  transformProfile2DForOpening,
  type OpeningAnchorMode,
  type TessellationResult,
  type Vec3,
} from './tessellate';

export type DiagnosticSeverity = 'error' | 'warning';
export type DiagnosticCategory =
  | 'degenerate_path'
  | 'normal_twist'
  | 'open_caps';

export interface GeometryDiagnosticIssue {
  id: string;
  category: DiagnosticCategory;
  severity: DiagnosticSeverity;
  title: string;
  detail: string;
}

export interface PathDiagnosticsReport {
  ok: boolean;
  totalLengthMm: number;
  maxTurnAngleDeg: number;
  duplicateVertexCount: number;
  issues: GeometryDiagnosticIssue[];
}

export interface MeshDiagnosticsReport {
  ok: boolean;
  boundaryEdgeCount: number;
  nonManifoldEdgeCount: number;
  invertedEdgeCount: number;
  invalidNormalCount: number;
  signedVolumeMm3: number;
  isClosed: boolean;
  issues: GeometryDiagnosticIssue[];
}

export interface ProfileBindingTransform {
  anchorMode?: OpeningAnchorMode;
  mirrorProfile?: boolean;
  offsetXMm?: number;
  offsetYMm?: number;
  rotationDeg?: number;
}

/**
 * Computes the horizontal anchor shift for a 2D profile given 'inner' | 'center' | 'outer'.
 */
export function computeProfileAnchorShiftX(
  profile: Profile2D,
  anchorMode: OpeningAnchorMode = 'inner'
): number {
  const { minX, maxX } = profile.bounds;
  if (anchorMode === 'center') return -(minX + maxX) * 0.5;
  if (anchorMode === 'outer') return -maxX;
  return 0;
}

/**
 * Applies normalized mirror transform (delegating exact arc/spline mirroring to
 * transformProfile2DForOpening) and returns the effective offset/rotation values.
 */
export function applyProfileBindingMirror(
  profile: Profile2D,
  mirrorProfile: boolean
): Profile2D {
  if (!mirrorProfile) return profile;
  return transformProfile2DForOpening(profile, {
    mirrorProfile: true,
    profileDepthMm: null,
    profileWidthMm: null,
  });
}

/**
 * Computes exact path length, duplicate vertices, and sharp turn/twist risks
 * for any 3D polyline / composition path.
 */
export function diagnosePathGeometry(input: {
  points: ReadonlyArray<Vec3>;
  closed?: boolean;
  name?: string;
}): PathDiagnosticsReport {
  const { points, closed = false, name } = input;
  const label = name ? `«${name}»` : 'путь';
  const issues: GeometryDiagnosticIssue[] = [];

  if (!points || points.length < 2) {
    issues.push({
      id: 'path-too-few-points',
      category: 'degenerate_path',
      severity: 'error',
      title: 'Вырожденный путь',
      detail: `У ${label} меньше 2 опорных точек — поверхность не может быть построена.`,
    });
    return {
      ok: false,
      totalLengthMm: 0,
      maxTurnAngleDeg: 0,
      duplicateVertexCount: 0,
      issues,
    };
  }

  let totalLengthMm = 0;
  let duplicateVertexCount = 0;
  let hasNonFinite = false;
  const dirs: Array<{ x: number; y: number; z: number; len: number }> = [];

  const segCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (
      !Number.isFinite(a.x) ||
      !Number.isFinite(a.y) ||
      !Number.isFinite(a.z) ||
      !Number.isFinite(b.x) ||
      !Number.isFinite(b.y) ||
      !Number.isFinite(b.z)
    ) {
      hasNonFinite = true;
      continue;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) {
      duplicateVertexCount++;
    } else {
      totalLengthMm += len;
      dirs.push({ x: dx / len, y: dy / len, z: dz / len, len });
    }
  }

  if (hasNonFinite) {
    issues.push({
      id: 'path-non-finite',
      category: 'degenerate_path',
      severity: 'error',
      title: 'Вырожденный путь',
      detail: `Координаты ${label} содержат NaN/Infinity.`,
    });
  }

  if (totalLengthMm < 0.5) {
    issues.push({
      id: 'path-zero-length',
      category: 'degenerate_path',
      severity: 'error',
      title: 'Вырожденный путь',
      detail: `Суммарная длина ${label} составляет ${totalLengthMm.toFixed(2)} мм (< 0.5 мм).`,
    });
  } else if (duplicateVertexCount > 0) {
    issues.push({
      id: 'path-duplicate-verts',
      category: 'degenerate_path',
      severity: 'warning',
      title: 'Дубликаты точек пути',
      detail: `В ${label} найдено ${duplicateVertexCount} совпавших подряд точек — возможны нулевые сегменты.`,
    });
  }

  let maxTurnAngleDeg = 0;
  let sharpReversalCount = 0;
  const turnCount = closed ? dirs.length : dirs.length - 1;
  for (let i = 0; i < turnCount; i++) {
    const d1 = dirs[i];
    const d2 = dirs[(i + 1) % dirs.length];
    const dot = Math.max(-1, Math.min(1, d1.x * d2.x + d1.y * d2.y + d1.z * d2.z));
    const angleDeg = (Math.acos(dot) * 180) / Math.PI;
    if (angleDeg > maxTurnAngleDeg) maxTurnAngleDeg = angleDeg;
    if (angleDeg > 135) {
      sharpReversalCount++;
    }
  }

  if (sharpReversalCount > 0) {
    issues.push({
      id: 'path-sharp-twist',
      category: 'normal_twist',
      severity: 'warning',
      title: 'Риск перекрута нормалей',
      detail: `В ${label} есть резкий излом (${Math.round(maxTurnAngleDeg)}°, участков: ${sharpReversalCount}) — возможен перекрут или самопересечение сечения.`,
    });
  }

  return {
    ok: issues.length === 0,
    totalLengthMm,
    maxTurnAngleDeg,
    duplicateVertexCount,
    issues,
  };
}

/**
 * Inspects a tessellated 3D mesh for open caps (boundary edges), non-manifold seams,
 * inconsistent triangle winding (normal twists), invalid/zero normals, and inverted volume.
 */
export function diagnoseMeshGeometry(
  mesh: TessellationResult | null
): MeshDiagnosticsReport {
  if (!mesh || mesh.indices.length < 3 || mesh.positions.length < 9) {
    return {
      ok: true,
      boundaryEdgeCount: 0,
      nonManifoldEdgeCount: 0,
      invertedEdgeCount: 0,
      invalidNormalCount: 0,
      signedVolumeMm3: 0,
      isClosed: false,
      issues: [],
    };
  }

  const { positions, normals, indices } = mesh;
  const vertCount = Math.floor(positions.length / 3);
  const triCount = Math.floor(indices.length / 3);

  // 1. Check vertex normals
  let invalidNormalCount = 0;
  for (let i = 0; i < vertCount; i++) {
    const nx = normals[i * 3];
    const ny = normals[i * 3 + 1];
    const nz = normals[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 0.1) {
      invalidNormalCount++;
    }
  }

  // 2. Spatial vertex welding key so split-normal UV seams are judged honestly as topological edges
  const quant = (v: number) => Math.round(v * 20); // 0.05 mm weld tolerance
  const vertKeys = new Array<string>(vertCount);
  for (let i = 0; i < vertCount; i++) {
    vertKeys[i] = `${quant(positions[i * 3])},${quant(positions[i * 3 + 1])},${quant(positions[i * 3 + 2])}`;
  }

  // Cap detailed edge check for extremely huge archival previews to keep UI responsive
  const MAX_TRIS_FOR_EDGE_AUDIT = 120_000;
  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  let invertedEdgeCount = 0;
  let signedVolumeMm3 = 0;

  if (triCount <= MAX_TRIS_FOR_EDGE_AUDIT) {
    const edgeCounts = new Map<string, { fwd: number; rev: number }>();

    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];

      // Signed volume contribution
      const x0 = positions[i0 * 3];
      const y0 = positions[i0 * 3 + 1];
      const z0 = positions[i0 * 3 + 2];
      const x1 = positions[i1 * 3];
      const y1 = positions[i1 * 3 + 1];
      const z1 = positions[i1 * 3 + 2];
      const x2 = positions[i2 * 3];
      const y2 = positions[i2 * 3 + 1];
      const z2 = positions[i2 * 3 + 2];
      signedVolumeMm3 +=
        (x0 * (y1 * z2 - y2 * z1) -
          y0 * (x1 * z2 - x2 * z1) +
          z0 * (x1 * y2 - x2 * y1)) /
        6;

      const k0 = vertKeys[i0];
      const k1 = vertKeys[i1];
      const k2 = vertKeys[i2];
      if (!k0 || !k1 || !k2) continue;

      const triEdges: Array<[string, string]> = [
        [k0, k1],
        [k1, k2],
        [k2, k0],
      ];
      for (const [a, b] of triEdges) {
        if (a === b) continue; // degenerate zero-edge triangle
        const forward = a < b;
        const key = forward ? `${a}|${b}` : `${b}|${a}`;
        let entry = edgeCounts.get(key);
        if (!entry) {
          entry = { fwd: 0, rev: 0 };
          edgeCounts.set(key, entry);
        }
        if (forward) entry.fwd++;
        else entry.rev++;
      }
    }

    for (const entry of edgeCounts.values()) {
      const total = entry.fwd + entry.rev;
      if (total === 1) {
        boundaryEdgeCount++;
      } else if (total > 2) {
        nonManifoldEdgeCount++;
      } else if (total === 2 && (entry.fwd === 2 || entry.rev === 2)) {
        // Two adjacent triangles traverse the shared edge in the same direction -> flipped/twisted normal
        invertedEdgeCount++;
      }
    }
  }

  const isClosed = boundaryEdgeCount === 0 && nonManifoldEdgeCount === 0 && triCount > 0;
  const issues: GeometryDiagnosticIssue[] = [];

  if (boundaryEdgeCount > 0) {
    issues.push({
      id: 'mesh-open-caps',
      category: 'open_caps',
      severity: 'warning',
      title: 'Открытые торцы',
      detail: `Обнаружено ${boundaryEdgeCount.toLocaleString('ru-RU')} граничных рёбер — контур не замкнут (сетка негерметична для 3D-печати).`,
    });
  }

  if (nonManifoldEdgeCount > 0) {
    issues.push({
      id: 'mesh-non-manifold',
      category: 'open_caps',
      severity: 'warning',
      title: 'Негерметичные швы',
      detail: `Найдено ${nonManifoldEdgeCount.toLocaleString('ru-RU')} неманифолдных рёбер (> 2 граней на ребро).`,
    });
  }

  if (invertedEdgeCount > 0) {
    issues.push({
      id: 'mesh-normal-twist',
      category: 'normal_twist',
      severity: 'warning',
      title: 'Перекруты нормалей',
      detail: `Обнаружено ${invertedEdgeCount.toLocaleString('ru-RU')} рёбер с несогласованным обходом соседних граней.`,
    });
  }

  if (invalidNormalCount > 0) {
    issues.push({
      id: 'mesh-invalid-normals',
      category: 'normal_twist',
      severity: 'error',
      title: 'Повреждённые нормали',
      detail: `У ${invalidNormalCount.toLocaleString('ru-RU')} вершин нормаль нулевая или NaN.`,
    });
  }

  if (isClosed && signedVolumeMm3 < -1e-2) {
    issues.push({
      id: 'mesh-inverted-volume',
      category: 'normal_twist',
      severity: 'warning',
      title: 'Вывернутые нормали',
      detail: 'Знаковый объём замкнутой сетки отрицателен — грани ориентированы внутрь.',
    });
  }

  return {
    ok: issues.length === 0,
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    invertedEdgeCount,
    invalidNormalCount,
    signedVolumeMm3,
    isClosed,
    issues,
  };
}
