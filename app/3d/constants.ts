import * as THREE from 'three';
import type { UiTheme } from '@/components/UiThemeToggle';
import type { LightPreset } from '@/components/CadSessionProvider';
import type { ConstructorElement } from '@/lib/cad-engine';
import type { ProfileSegmentKind } from '@/lib/three-d/profile';
import {
  isHorizontalEdge3D,
  type Vec3Segment,
} from '@/lib/three-d/tessellate';
import { DEFAULT_COMPOSITION_TEMPLATES } from '@/lib/composition';

export const DEFAULT_COMP_TEMPLATE_IDS = new Set(
  DEFAULT_COMPOSITION_TEMPLATES.map((t) => t.id)
);

export const THEME_EVENT = 'ordolab-ui-theme-change';

export function subscribeUiTheme(cb: () => void): () => void {
  window.addEventListener(THEME_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(THEME_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

export function getClientUiTheme(): UiTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function getServerUiTheme(): UiTheme {
  return 'dark';
}

export function subscribeNoop(): () => void {
  return () => {};
}

export function getClientWebGpuSupport(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

export function getServerWebGpuSupport(): boolean {
  return false;
}

export const LIGHT_PRESET_VALUES: Record<
  LightPreset,
  {
    label: string;
    intensity: number;
    azimuthDeg: number;
    elevationDeg: number;
    shadowSoftness: number;
    exposure: number;
    ambient: number;
    keyColor: string;
    fillColor: string;
  }
> = {
  daylight: {
    label: 'Дневной свет',
    intensity: 2.2,
    azimuthDeg: 42,
    elevationDeg: 52,
    shadowSoftness: 2.0,
    exposure: 1.05,
    ambient: 0.45,
    keyColor: '#fff9ef',
    fillColor: '#dbeafe',
  },
  studio: {
    label: 'Студия',
    intensity: 1.85,
    azimuthDeg: -35,
    elevationDeg: 40,
    shadowSoftness: 3.0,
    exposure: 1.15,
    ambient: 0.65,
    keyColor: '#ffffff',
    fillColor: '#e2e8f0',
  },
  antique: {
    label: 'Античный интерьер',
    intensity: 1.9,
    azimuthDeg: 65,
    elevationDeg: 28,
    shadowSoftness: 2.5,
    exposure: 1.0,
    ambient: 0.35,
    keyColor: '#ffd9a8',
    fillColor: '#fcd34d',
  },
  shadow_study: {
    label: 'Анализ теней',
    intensity: 2.8,
    azimuthDeg: 25,
    elevationDeg: 22,
    shadowSoftness: 1.0,
    exposure: 0.95,
    ambient: 0.2,
    keyColor: '#fffbeb',
    fillColor: '#94a3b8',
  },
};

export function detectIsSoftwareWebGL(
  gl: WebGLRenderingContext | WebGL2RenderingContext
): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererStr = String(
      gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || ''
    );
    return /SwiftShader|llvmpipe|Microsoft Basic Render Driver/i.test(rendererStr);
  } catch {
    return false;
  }
}

export function formatSegmentKindRu(kind: ProfileSegmentKind): string {
  switch (kind) {
    case 'line':
      return 'прямая';
    case 'arc':
      return 'дуга';
    case 'compound_arc':
      return 'сост. дуга';
    case 'ellipse_arc':
      return 'эллипс';
    case 'relo_arc':
      return 'дуга Рело';
    case 'chord_arc':
      return 'хордовая дуга';
    case 'spline':
      return 'сплайн (approx)';
  }
}

export function segmentsEqual3D(
  s1: Vec3Segment,
  s2: Vec3Segment,
  eps = 0.08
): boolean {
  const dist = (
    p1: { x: number; y: number; z: number },
    p2: { x: number; y: number; z: number }
  ) => Math.hypot(p1.x - p2.x, p1.y - p2.y, p1.z - p2.z);
  return (
    (dist(s1.a, s2.a) <= eps && dist(s1.b, s2.b) <= eps) ||
    (dist(s1.a, s2.b) <= eps && dist(s1.b, s2.a) <= eps)
  );
}

export function pickPedimentEdgeFromScreenPos(options: {
  edges: Float32Array;
  camera: THREE.Camera;
  viewportWidth: number;
  viewportHeight: number;
  px: number;
  py: number;
  mesh: THREE.Object3D | null;
  horizontalOnly?: boolean;
  maxDistPx?: number;
}): Vec3Segment | null {
  const {
    edges,
    camera,
    viewportWidth,
    viewportHeight,
    px,
    py,
    mesh,
    horizontalOnly = false,
    maxDistPx = 12,
  } = options;
  if (viewportWidth <= 0 || viewportHeight <= 0 || edges.length < 6) {
    return null;
  }

  const ndc = new THREE.Vector2(
    (px / viewportWidth) * 2 - 1,
    -(py / viewportHeight) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, camera);
  const frontHit = mesh ? raycaster.intersectObject(mesh, false)[0] ?? null : null;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const ptOnRay = new THREE.Vector3();
  const ptOnSeg = new THREE.Vector3();

  const candidates: Array<{
    seg: Vec3Segment;
    distPx: number;
    camDist: number;
    ptOnSeg: THREE.Vector3;
  }> = [];

  for (let i = 0; i + 5 < edges.length; i += 6) {
    vA.set(edges[i], edges[i + 1], edges[i + 2]);
    vB.set(edges[i + 3], edges[i + 4], edges[i + 5]);

    if (horizontalOnly && !isHorizontalEdge3D(vA, vB)) continue;

    pA.copy(vA).project(camera);
    pB.copy(vB).project(camera);
    if (pA.z > 1 && pB.z > 1) continue;

    const ax = (pA.x * 0.5 + 0.5) * viewportWidth;
    const ay = (-pA.y * 0.5 + 0.5) * viewportHeight;
    const bx = (pB.x * 0.5 + 0.5) * viewportWidth;
    const by = (-pB.y * 0.5 + 0.5) * viewportHeight;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-6) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }
    const distPx = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (distPx > maxDistPx) continue;

    // Exact 3D closest point along the segment to the camera ray (avoids perspective lerp skew)
    raycaster.ray.distanceSqToSegment(vA, vB, ptOnRay, ptOnSeg);
    const camDist = camera.position.distanceTo(ptOnSeg);

    candidates.push({
      seg: {
        a: { x: vA.x, y: vA.y, z: vA.z },
        b: { x: vB.x, y: vB.y, z: vB.z },
      },
      distPx,
      camDist,
      ptOnSeg: ptOnSeg.clone(),
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((c1, c2) => {
    if (Math.abs(c1.distPx - c2.distPx) > 1.5) {
      return c1.distPx - c2.distPx;
    }
    return c1.camDist - c2.camDist;
  });

  const occRay = new THREE.Raycaster();
  const dir = new THREE.Vector3();
  for (const c of candidates) {
    if (mesh && frontHit && c.camDist > frontHit.distance + 12.0) {
      dir.copy(c.ptOnSeg).sub(camera.position).normalize();
      occRay.set(camera.position, dir);
      const occHits = occRay.intersectObject(mesh, false);
      if (occHits.length > 0 && occHits[0].distance < c.camDist - 12.0) {
        continue;
      }
    }
    return c.seg;
  }

  return null;
}

export function appendPedimentEdgeHighlight(
  group: THREE.Group,
  seg: Vec3Segment,
  colorHex: string,
  renderOrder: number,
  showEndpoints: boolean,
  span: number
): void {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [seg.a.x, seg.a.y, seg.a.z, seg.b.x, seg.b.y, seg.b.z],
      3
    )
  );
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    depthTest: false,
    transparent: true,
    opacity: 0.98,
  });
  const line = new THREE.LineSegments(geo, mat);
  line.renderOrder = renderOrder;
  group.add(line);

  if (showEndpoints) {
    const radius = Math.max(2.2, Math.min(8, span * 0.0045));
    const endpoints = [
      [seg.a.x, seg.a.y, seg.a.z],
      [seg.b.x, seg.b.y, seg.b.z],
    ] as const;
    for (const [x, y, z] of endpoints) {
      const sGeo = new THREE.SphereGeometry(radius, 12, 10);
      const sMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        depthTest: false,
      });
      const sphere = new THREE.Mesh(sGeo, sMat);
      sphere.position.set(x, y, z);
      sphere.renderOrder = renderOrder + 1;
      group.add(sphere);
    }
  }
}

export function findElementChainById(
  list: ConstructorElement[],
  targetId: string
): ConstructorElement[] | null {
  for (const el of list) {
    if (el.id === targetId) return [el];
    if (el.isGroup && el.children) {
      const childChain = findElementChainById(el.children, targetId);
      if (childChain) return [el, ...childChain];
    }
  }
  return null;
}
