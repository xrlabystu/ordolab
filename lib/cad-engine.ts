import type { ElementSourceInfo, ParamExpr, PartsDataset } from './parts-library';

export interface Point2D {
  x: number;
  y: number;
}

export interface Line2D {
  start: Point2D;
  end: Point2D;
}

export interface GeometryPrimitive {
  kind: 'line' | 'arc' | 'ellipse' | 'spline' | 'polyline';
  op?: 'line' | 'quart_arc' | 'relo_part' | 'spec_arc' | 'chord_arc' | 'column';
  start: Point2D;
  end: Point2D;
  svgPath: string;
  // Optional metadata for DXF emission
  center?: Point2D;
  radius?: number;
  rx?: number;
  ry?: number;
  startAngleDeg?: number;
  endAngleDeg?: number;
  controlPoints?: [Point2D, Point2D, Point2D, Point2D];
  lineEnd?: Point2D;
  points?: Point2D[];
  // Optional metadata for raking / pediment mitre joints
  isRaking?: boolean;
  rakeAngle?: number;
  mitrePlane?: Line2D;
}

export type GroupLevel = 0 | 1 | 2;

export interface CompiledItemResult {
  instanceId: string;
  name: string;
  start: Point2D;
  end: Point2D;
  deltaX: number;
  deltaY: number;
  isHorizontalStep: boolean;
  svgPath: string;
  primitives: GeometryPrimitive[];
  isGroup?: boolean;
  groupLevel?: GroupLevel;
  children?: CompiledItemResult[];
}

export interface CompiledProfileResult {
  items: CompiledItemResult[];
  allPrimitives: GeometryPrimitive[];
  closedSegmentsSvgPath: string;
  axisLine: { start: Point2D; end: Point2D };
  closingLines: { start: Point2D; end: Point2D }[];
  totalHeight: number;
  maxX: number;
  minX: number;
  startPoint: Point2D;
  endPoint: Point2D;
  anchorPoint: Point2D;
}

export interface ConstructorElement {
  id: string;
  name: string;
  args: Record<string, ParamExpr | boolean>;
  isGroup?: boolean;
  groupLevel?: GroupLevel;
  label?: string;
  tag?: string;
  collapsed?: boolean;
  libraryKey?: string;
  source?: ElementSourceInfo;
  children?: ConstructorElement[];
}

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

export function decodeParam(
  expr: ParamExpr | boolean,
  scope: Record<string, number | boolean>
): number {
  if (typeof expr === 'number') return Number.isFinite(expr) ? expr : 0;
  if (typeof expr === 'boolean') return expr ? 1 : 0;
  if (typeof expr === 'string') {
    const trimmed = expr.trim();
    if (trimmed in scope) {
      const v = scope[trimmed];
      return typeof v === 'boolean' ? (v ? 1 : 0) : v;
    }
    const parsed = Number(trimmed.replace(',', '.'));
    if (Number.isFinite(parsed)) return parsed;
    // Support simple fractions like "3/2" or "1.5*part" safely without eval
    const fracMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (fracMatch) {
      const denom = Number(fracMatch[2]);
      return denom !== 0 ? Number(fracMatch[1]) / denom : 0;
    }
    return 0;
  }
  if (Array.isArray(expr) && expr.length === 3) {
    const [left, op, right] = expr;
    const a = decodeParam(left, scope);
    const b = decodeParam(right, scope);
    switch (op) {
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
        return b !== 0 ? a / b : 0;
      default:
        return 0;
    }
  }
  return 0;
}

function decodeBool(
  expr: ParamExpr | boolean | undefined,
  scope: Record<string, number | boolean>,
  fallback = true
): boolean {
  if (typeof expr === 'boolean') return expr;
  if (typeof expr === 'string' && expr in scope) {
    return Boolean(scope[expr]);
  }
  if (expr === undefined) return fallback;
  return Boolean(decodeParam(expr, scope));
}

function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

export class Shape {
  public lastCoords: Point2D;
  public primitives: GeometryPrimitive[] = [];

  constructor(startX = 0, startY = 0) {
    this.lastCoords = { x: startX, y: startY };
  }

  public line(width: number, height: number): GeometryPrimitive {
    const start = { ...this.lastCoords };
    const end = { x: start.x + width, y: start.y - height };
    this.lastCoords = { ...end };

    const prim: GeometryPrimitive = {
      kind: 'line',
      op: 'line',
      start,
      end,
      svgPath: `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} L ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`,
    };
    this.primitives.push(prim);
    return prim;
  }

  public quartArc(
    width: number,
    height: number,
    quarter: number,
    left: boolean
  ): GeometryPrimitive {
    const rx = Math.abs(width);
    const ry = Math.abs(height);
    const q = Math.min(4, Math.max(1, Math.round(quarter)));
    const start = { ...this.lastCoords };

    if (rx === 0 || ry === 0) {
      const dx = width !== 0 ? width : 0;
      return this.line(dx, height);
    }

    // Preserve positive-arg convention per quarter, while honoring explicit negative signs
    const dx = width < 0 ? width : q === 1 || q === 3 ? rx : -rx;
    const dy = -height; // height > 0 -> down (-ry); height < 0 -> up (+ry)
    const end: Point2D = { x: start.x + dx, y: start.y + dy };

    const centerHorizontalFirst: Point2D = { x: end.x, y: start.y };
    const centerVerticalFirst: Point2D = { x: start.x, y: end.y };

    let center: Point2D;
    let sweepFlag: 0 | 1;
    let startAngleDeg: number;
    let endAngleDeg: number;

    if (dx > 0 && dy < 0) {
      // Down-right diagonal: Q1 (centerVerticalFirst, CW) or Q3 (centerHorizontalFirst, CCW)
      const useQ1 = q === 1 ? left : q === 3 ? false : left;
      if (useQ1) {
        center = centerVerticalFirst;
        sweepFlag = 1;
        startAngleDeg = 0;
        endAngleDeg = 90;
      } else {
        center = centerHorizontalFirst;
        sweepFlag = 0;
        startAngleDeg = 180;
        endAngleDeg = 270;
      }
    } else if (dx < 0 && dy < 0) {
      // Down-left diagonal: Q2 (centerVerticalFirst, CCW) or Q4 (centerHorizontalFirst, CW)
      const useQ4 = q === 4 ? left : q === 2 ? false : left;
      if (useQ4) {
        center = centerHorizontalFirst;
        sweepFlag = 1;
        startAngleDeg = 270;
        endAngleDeg = 360;
      } else {
        center = centerVerticalFirst;
        sweepFlag = 0;
        startAngleDeg = 90;
        endAngleDeg = 180;
      }
    } else if (dx < 0 && dy > 0) {
      // Up-left diagonal (e.g. Q1 влево вверх): Q1 (centerHorizontalFirst, CCW) or Q3 (centerVerticalFirst, CW)
      const useQ1 = q === 1 ? true : q === 3 ? false : left;
      if (useQ1) {
        center = centerHorizontalFirst;
        sweepFlag = 0;
        startAngleDeg = 0;
        endAngleDeg = 90;
      } else {
        center = centerVerticalFirst;
        sweepFlag = 1;
        startAngleDeg = 180;
        endAngleDeg = 270;
      }
    } else {
      // Up-right diagonal (dx > 0 && dy > 0): Q2 (centerHorizontalFirst, CW) or Q4 (centerVerticalFirst, CCW)
      const useQ4 = q === 4 ? true : q === 2 ? false : left;
      if (useQ4) {
        center = centerVerticalFirst;
        sweepFlag = 0;
        startAngleDeg = 270;
        endAngleDeg = 360;
      } else {
        center = centerHorizontalFirst;
        sweepFlag = 1;
        startAngleDeg = 90;
        endAngleDeg = 180;
      }
    }

    this.lastCoords = { ...end };
    const svgPath = `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} A ${rx.toFixed(4)} ${ry.toFixed(4)} 0 0 ${sweepFlag} ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`;

    const isCircular = Math.abs(rx - ry) < 1e-6;
    const prim: GeometryPrimitive = {
      kind: isCircular ? 'arc' : 'ellipse',
      op: 'quart_arc',
      start,
      end,
      center,
      radius: isCircular ? rx : undefined,
      rx,
      ry,
      startAngleDeg,
      endAngleDeg,
      svgPath,
    };
    this.primitives.push(prim);
    return prim;
  }

  public reloPart(width: number, height: number, left: boolean): GeometryPrimitive {
    const start = { ...this.lastCoords };
    // Relo arc always subtracts width from X and height from Y
    const end = { x: start.x - width, y: start.y - height };
    this.lastCoords = { ...end };

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const chord = Math.hypot(dx, dy);

    if (chord < 1e-6) {
      const prim: GeometryPrimitive = {
        kind: 'line',
        start,
        end,
        svgPath: `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} L ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`,
      };
      this.primitives.push(prim);
      return prim;
    }

    // Equilateral triangle height = chord * sqrt(3) / 2
    const r = chord;
    const midX = (start.x + end.x) / 2;
    const midY = (start.y + end.y) / 2;
    const nx = -dy / chord;
    const ny = dx / chord;
    const offset = (Math.sqrt(3) / 2) * r;
    // left=true -> center on -1*(nx, ny) side of chord (CW from start to end in CAD, arc bulges right/convex)
    const sign = left ? -1 : 1;
    const center = {
      x: midX + sign * offset * nx,
      y: midY + sign * offset * ny,
    };

    const a1 = normalizeDeg(Math.atan2(start.y - center.y, start.x - center.x) * RAD_TO_DEG);
    const a2 = normalizeDeg(Math.atan2(end.y - center.y, end.x - center.x) * RAD_TO_DEG);

    // DXF ARC always sweeps CCW from startAngleDeg to endAngleDeg
    const startAngleDeg = left ? a2 : a1;
    const endAngleDeg = left ? a1 : a2;
    const sweepFlag: 0 | 1 = left ? 1 : 0;

    const svgPath = `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} A ${r.toFixed(4)} ${r.toFixed(4)} 0 0 ${sweepFlag} ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`;

    const prim: GeometryPrimitive = {
      kind: 'arc',
      op: 'relo_part',
      start,
      end,
      center,
      radius: r,
      startAngleDeg,
      endAngleDeg,
      svgPath,
    };
    this.primitives.push(prim);
    return prim;
  }

  public specArc(width: number, height: number, left: boolean): GeometryPrimitive {
    const start = { ...this.lastCoords };
    const end = { x: start.x + width, y: start.y - height };
    this.lastCoords = { ...end };

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const chord = Math.hypot(dx, dy);

    if (chord < 1e-6) {
      const prim: GeometryPrimitive = {
        kind: 'line',
        start,
        end,
        svgPath: `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} L ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`,
      };
      this.primitives.push(prim);
      return prim;
    }

    // Arc via chord and perpendicular sagitta = chord * (1 - cos(30deg)) ~ 0.134*chord (60-deg arc)
    const r = chord;
    const midX = (start.x + end.x) / 2;
    const midY = (start.y + end.y) / 2;
    const nx = -dy / chord;
    const ny = dx / chord;
    const offset = (Math.sqrt(3) / 2) * r;
    const sign = left ? -1 : 1;
    const center = {
      x: midX + sign * offset * nx,
      y: midY + sign * offset * ny,
    };

    const a1 = normalizeDeg(Math.atan2(start.y - center.y, start.x - center.x) * RAD_TO_DEG);
    const a2 = normalizeDeg(Math.atan2(end.y - center.y, end.x - center.x) * RAD_TO_DEG);
    const startAngleDeg = left ? a2 : a1;
    const endAngleDeg = left ? a1 : a2;
    const sweepFlag: 0 | 1 = left ? 1 : 0;

    const svgPath = `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} A ${r.toFixed(4)} ${r.toFixed(4)} 0 0 ${sweepFlag} ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`;

    const prim: GeometryPrimitive = {
      kind: 'arc',
      op: 'spec_arc',
      start,
      end,
      center,
      radius: r,
      startAngleDeg,
      endAngleDeg,
      svgPath,
    };
    this.primitives.push(prim);
    return prim;
  }

  public chordArc(
    width: number,
    height: number,
    sagitta: number,
    left: boolean
  ): GeometryPrimitive {
    const start = { ...this.lastCoords };
    const end = { x: start.x + width, y: start.y - height };
    this.lastCoords = { ...end };

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const chord = Math.hypot(dx, dy);
    const effectiveLeft = sagitta < 0 ? !left : left;
    const s = Math.abs(sagitta);

    if (chord < 1e-6 || s < 1e-6) {
      const prim: GeometryPrimitive = {
        kind: 'line',
        start,
        end,
        svgPath: `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} L ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`,
      };
      this.primitives.push(prim);
      return prim;
    }

    const r = (chord * chord) / (8 * s) + s / 2;
    const midX = (start.x + end.x) / 2;
    const midY = (start.y + end.y) / 2;
    const nx = -dy / chord;
    const ny = dx / chord;
    // effectiveLeft=true places apex on +n side (convex right/CW in CAD), so center offset along -n is (R - s)
    const apexSign = effectiveLeft ? 1 : -1;
    const center = {
      x: midX - apexSign * (r - s) * nx,
      y: midY - apexSign * (r - s) * ny,
    };

    const a1 = normalizeDeg(Math.atan2(start.y - center.y, start.x - center.x) * RAD_TO_DEG);
    const a2 = normalizeDeg(Math.atan2(end.y - center.y, end.x - center.x) * RAD_TO_DEG);

    // DXF ARC sweeps CCW from startAngleDeg to endAngleDeg
    const startAngleDeg = effectiveLeft ? a2 : a1;
    const endAngleDeg = effectiveLeft ? a1 : a2;
    const sweepFlag: 0 | 1 = effectiveLeft ? 1 : 0;
    const largeArcFlag: 0 | 1 = s > chord / 2 ? 1 : 0;

    const svgPath = `M ${start.x.toFixed(4)} ${(-start.y).toFixed(4)} A ${r.toFixed(4)} ${r.toFixed(4)} 0 ${largeArcFlag} ${sweepFlag} ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`;

    const prim: GeometryPrimitive = {
      kind: 'arc',
      op: 'chord_arc',
      start,
      end,
      center,
      radius: r,
      startAngleDeg,
      endAngleDeg,
      svgPath,
    };
    this.primitives.push(prim);
    return prim;
  }

  public column(
    topRadius: number,
    baseRadius: number,
    height: number,
    _d = 24
  ): GeometryPrimitive {
    const start = { ...this.lastCoords };
    const taperHeight = (height * 2) / 3;
    const cylHeight = height / 3;
    const deltaR = baseRadius - topRadius;

    // Parametric cubic Bezier / B-spline entasis for upper 2/3 with C1 vertical tangent into lower cylinder
    const p0: Point2D = { ...start };
    const p1: Point2D = { x: start.x + 0.45 * deltaR, y: start.y - 0.25 * taperHeight };
    const p2: Point2D = { x: start.x + deltaR, y: start.y - 0.65 * taperHeight };
    const p3: Point2D = { x: start.x + deltaR, y: start.y - taperHeight };
    const end: Point2D = { x: start.x + deltaR, y: start.y - height };

    this.lastCoords = { ...end };

    let svgPath = `M ${p0.x.toFixed(4)} ${(-p0.y).toFixed(4)} C ${p1.x.toFixed(4)} ${(-p1.y).toFixed(4)}, ${p2.x.toFixed(4)} ${(-p2.y).toFixed(4)}, ${p3.x.toFixed(4)} ${(-p3.y).toFixed(4)}`;
    if (Math.abs(cylHeight) > 1e-6) {
      svgPath += ` L ${end.x.toFixed(4)} ${(-end.y).toFixed(4)}`;
    }

    const prim: GeometryPrimitive = {
      kind: 'spline',
      op: 'column',
      start,
      end,
      controlPoints: [p0, p1, p2, p3],
      lineEnd: Math.abs(cylHeight) > 1e-6 ? end : undefined,
      svgPath,
    };
    this.primitives.push(prim);
    return prim;
  }
}

export class DXFBuilder {
  private dataset: PartsDataset;

  constructor(dataset: PartsDataset) {
    this.dataset = dataset;
  }

  private runNode(
    shape: Shape,
    name: string,
    rawArgs: Record<string, ParamExpr | boolean>,
    scope: Record<string, number | boolean>,
    depth = 0,
    visiting: Set<string> = new Set()
  ): void {
    if (depth > 16) return;

    const evalArgs: Record<string, number | boolean> = {};
    for (const [k, v] of Object.entries(rawArgs)) {
      if (typeof v === 'boolean') {
        evalArgs[k] = v;
      } else if (typeof v === 'string' && v in scope && typeof scope[v] === 'boolean') {
        evalArgs[k] = scope[v];
      } else {
        evalArgs[k] = decodeParam(v, scope);
      }
    }

    switch (name) {
      case 'line': {
        shape.line(
          Number(evalArgs.width ?? 0),
          Number(evalArgs.height ?? 0)
        );
        return;
      }
      case 'quart_arc': {
        shape.quartArc(
          Number(evalArgs.width ?? 0),
          Number(evalArgs.height ?? 0),
          Number(evalArgs.quarter ?? 1),
          decodeBool(rawArgs.left, scope, true)
        );
        return;
      }
      case 'relo_part': {
        shape.reloPart(
          Number(evalArgs.width ?? 0),
          Number(evalArgs.height ?? 0),
          decodeBool(rawArgs.left, scope, true)
        );
        return;
      }
      case 'spec_arc': {
        shape.specArc(
          Number(evalArgs.width ?? 0),
          Number(evalArgs.height ?? 0),
          decodeBool(rawArgs.left, scope, false)
        );
        return;
      }
      case 'chord_arc': {
        shape.chordArc(
          Number(evalArgs.width ?? 0),
          Number(evalArgs.height ?? 0),
          Number(evalArgs.sagitta ?? 0),
          decodeBool(rawArgs.left, scope, true)
        );
        return;
      }
      case 'column': {
        shape.column(
          Number(evalArgs.top_radius ?? 9.5),
          Number(evalArgs.base_radius ?? 12),
          Number(evalArgs.height ?? 140),
          Number(evalArgs.d ?? 24)
        );
        return;
      }
    }

    const node = this.dataset[name];
    if (!node || visiting.has(name)) return;

    visiting.add(name);
    try {
      const childScope: Record<string, number | boolean> = { ...scope };
      for (const argName of node.args) {
        if (argName in evalArgs) {
          childScope[argName] = evalArgs[argName];
        }
      }

      for (const part of node.parts) {
        this.runNode(shape, part.name, part.args, childScope, depth + 1, visiting);
      }
    } finally {
      visiting.delete(name);
    }
  }

  public compileProfile(
    elements: ConstructorElement[],
    options: {
      partMm: number;
      startXParts: number;
      close: boolean;
      anchor?: { elementId: string; edge: 'start' | 'end' } | null;
    }
  ): CompiledProfileResult {
    const partMm = Math.max(0.01, options.partMm || 10);
    const startX = (options.startXParts || 0) * partMm;
    const rootScope = { part: partMm };

    const findAnchorItem = (
      list: readonly CompiledItemResult[],
      targetId: string
    ): CompiledItemResult | null => {
      for (const item of list) {
        if (item.instanceId === targetId) return item;
        if (item.children) {
          const found = findAnchorItem(item.children, targetId);
          if (found) return found;
        }
      }
      return null;
    };

    const runCompilePass = (originX: number, originY: number) => {
      const shape = new Shape(originX, originY);
      const allPrimitives: GeometryPrimitive[] = [];
      let maxX = originX;
      let minX = originX;

      const compileList = (list: ConstructorElement[]): CompiledItemResult[] => {
        const compiledList: CompiledItemResult[] = [];
        for (const el of list) {
          const startPt = { ...shape.lastCoords };

          if (el.isGroup && Array.isArray(el.children)) {
            const prevCount = shape.primitives.length;
            const compiledChildren = compileList(el.children);
            const endPt = { ...shape.lastCoords };
            const added = shape.primitives.slice(prevCount);
            const deltaX = endPt.x - startPt.x;
            const deltaY = startPt.y - endPt.y;

            compiledList.push({
              instanceId: el.id,
              name: el.label || el.name,
              start: startPt,
              end: endPt,
              deltaX,
              deltaY,
              isHorizontalStep: Math.abs(deltaY) < 1e-6 && Math.abs(deltaX) > 1e-6,
              svgPath: added.map((p) => p.svgPath).join(' '),
              primitives: added,
              isGroup: true,
              groupLevel: el.groupLevel ?? 1,
              children: compiledChildren,
            });
            continue;
          }

          const prevCount = shape.primitives.length;
          this.runNode(shape, el.name, el.args, rootScope, 0);
          const endPt = { ...shape.lastCoords };
          const added = shape.primitives.slice(prevCount);
          allPrimitives.push(...added);

          for (const p of added) {
            maxX = Math.max(maxX, p.start.x, p.end.x);
            minX = Math.min(minX, p.start.x, p.end.x);
            if (p.points) {
              for (const pt of p.points) {
                maxX = Math.max(maxX, pt.x);
                minX = Math.min(minX, pt.x);
              }
            }
            if (p.center && p.radius) {
              maxX = Math.max(maxX, p.start.x, p.end.x);
            }
          }

          const deltaX = endPt.x - startPt.x;
          const deltaY = startPt.y - endPt.y; // Positive downward height

          compiledList.push({
            instanceId: el.id,
            name: el.name,
            start: startPt,
            end: endPt,
            deltaX,
            deltaY,
            isHorizontalStep: Math.abs(deltaY) < 1e-6 && Math.abs(deltaX) > 1e-6,
            svgPath: added.map((p) => p.svgPath).join(' '),
            primitives: added,
          });
        }
        return compiledList;
      };

      const items = compileList(elements);
      return { shape, items, allPrimitives, maxX, minX };
    };

    let originX = startX;
    let originY = 0;

    const normZero = (v: number): number => (Object.is(v, -0) ? 0 : v);
    const normPt = (pt: Point2D): Point2D => ({
      x: normZero(pt.x),
      y: normZero(pt.y),
    });

    if (options.anchor && elements.length > 0) {
      const probe = runCompilePass(0, 0);
      const anchorNode = findAnchorItem(probe.items, options.anchor.elementId);
      if (anchorNode) {
        const rawAnchor =
          options.anchor.edge === 'end' ? anchorNode.end : anchorNode.start;
        originX = normZero(startX - rawAnchor.x);
        originY = normZero(-rawAnchor.y);
      }
    }

    const { shape, items, allPrimitives, maxX, minX } = runCompilePass(
      originX,
      originY
    );

    const startPoint =
      items.length > 0 ? normPt(items[0].start) : normPt({ x: startX, y: 0 });
    const endPoint = normPt(shape.lastCoords);
    const totalHeight = startPoint.y - endPoint.y;

    let anchorPoint = { ...startPoint };
    if (options.anchor && items.length > 0) {
      const anchorNode = findAnchorItem(items, options.anchor.elementId);
      if (anchorNode) {
        anchorPoint =
          options.anchor.edge === 'end'
            ? normPt(anchorNode.end)
            : normPt(anchorNode.start);
      }
    }

    const axisLine = {
      start: { x: 0, y: Math.max(0, startPoint.y) },
      end: { x: 0, y: Math.min(0, endPoint.y) },
    };

    const closingLines: { start: Point2D; end: Point2D }[] = [];
    let closedSegmentsSvgPath = '';
    if (options.close && elements.length > 0) {
      const l1 = { start: endPoint, end: { x: 0, y: endPoint.y } };
      const l2 = {
        start: { x: 0, y: endPoint.y },
        end: { x: 0, y: startPoint.y },
      };
      const l3 = { start: { x: 0, y: startPoint.y }, end: startPoint };
      closingLines.push(l1, l2, l3);
      closedSegmentsSvgPath = closingLines
        .map(
          (l) =>
            `M ${l.start.x.toFixed(4)} ${(-l.start.y).toFixed(4)} L ${l.end.x.toFixed(4)} ${(-l.end.y).toFixed(4)}`
        )
        .join(' ');
    }

    return {
      items,
      allPrimitives,
      closedSegmentsSvgPath,
      axisLine,
      closingLines,
      totalHeight,
      maxX,
      minX,
      startPoint,
      endPoint,
      anchorPoint,
    };
  }

  public generateDxf(
    elements: ConstructorElement[],
    options: {
      partMm: number;
      startXParts: number;
      close: boolean;
      anchor?: { elementId: string; edge: 'start' | 'end' } | null;
    }
  ): string {
    const compiled = this.compileProfile(elements, options);

    const minX = Math.min(0, compiled.minX);
    const maxX = Math.max(10, compiled.maxX);
    const minY = Math.min(-10, compiled.endPoint.y);
    const maxY = Math.max(0, compiled.startPoint.y);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const viewHeight = Math.max(20, (maxY - minY) * 1.2);

    // Pre-build ENTITIES with handles starting at 0x20 so $HANDSEED can be placed in HEADER
    let nextHandle = 0x20;
    const allocHandle = () => (nextHandle++).toString(16).toUpperCase();

    const entityLines: string[] = [];
    const pushEnt = (code: number | string, value: number | string) => {
      entityLines.push(String(code), String(value));
    };

    const emitLine = (p1: Point2D, p2: Point2D, layer = 'PROFILE') => {
      if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 1e-6) return;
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

    for (const prim of compiled.allPrimitives) {
      if (prim.kind === 'line') {
        emitLine(prim.start, prim.end, 'PROFILE');
      } else if (prim.kind === 'arc' && prim.center && prim.radius !== undefined) {
        if (prim.radius < 1e-6) continue;
        pushEnt(0, 'ARC');
        pushEnt(5, allocHandle());
        pushEnt(330, '14');
        pushEnt(100, 'AcDbEntity');
        pushEnt(8, 'PROFILE');
        pushEnt(100, 'AcDbCircle');
        pushEnt(10, prim.center.x.toFixed(6));
        pushEnt(20, prim.center.y.toFixed(6));
        pushEnt(30, '0.0');
        pushEnt(40, prim.radius.toFixed(6));
        pushEnt(100, 'AcDbArc');
        pushEnt(50, (prim.startAngleDeg ?? 0).toFixed(6));
        pushEnt(51, (prim.endAngleDeg ?? 90).toFixed(6));
      } else if (prim.kind === 'ellipse' && prim.center && prim.rx && prim.ry) {
        if (prim.rx < 1e-6 || prim.ry < 1e-6) continue;
        const a1Deg = prim.startAngleDeg ?? 0;
        const a2Deg = prim.endAngleDeg ?? 90;
        const spanDeg = ((a2Deg - a1Deg + 360) % 360) || 360;

        let majorX: number;
        let majorY: number;
        let ratio: number;
        let startParam: number;
        let endParam: number;

        if (prim.rx >= prim.ry) {
          majorX = prim.rx;
          majorY = 0;
          ratio = prim.ry / prim.rx;
          startParam = (a1Deg % 360) * DEG_TO_RAD;
          endParam = startParam + spanDeg * DEG_TO_RAD;
        } else {
          // Major axis is vertical when ry > rx; rotate angle origin by -90 deg
          majorX = 0;
          majorY = prim.ry;
          ratio = prim.rx / prim.ry;
          const shiftedStartDeg = (a1Deg - 90 + 360) % 360;
          startParam = shiftedStartDeg * DEG_TO_RAD;
          endParam = startParam + spanDeg * DEG_TO_RAD;
        }

        pushEnt(0, 'ELLIPSE');
        pushEnt(5, allocHandle());
        pushEnt(330, '14');
        pushEnt(100, 'AcDbEntity');
        pushEnt(8, 'PROFILE');
        pushEnt(100, 'AcDbEllipse');
        pushEnt(10, prim.center.x.toFixed(6));
        pushEnt(20, prim.center.y.toFixed(6));
        pushEnt(30, '0.0');
        pushEnt(11, majorX.toFixed(6));
        pushEnt(21, majorY.toFixed(6));
        pushEnt(31, '0.0');
        pushEnt(210, '0.0');
        pushEnt(220, '0.0');
        pushEnt(230, '1.0');
        pushEnt(40, ratio.toFixed(6));
        pushEnt(41, startParam.toFixed(6));
        pushEnt(42, endParam.toFixed(6));
      } else if (prim.kind === 'spline' && prim.controlPoints) {
        const [p0, p1, p2, p3] = prim.controlPoints;
        pushEnt(0, 'SPLINE');
        pushEnt(5, allocHandle());
        pushEnt(330, '14');
        pushEnt(100, 'AcDbEntity');
        pushEnt(8, 'PROFILE');
        pushEnt(100, 'AcDbSpline');
        pushEnt(210, '0.0');
        pushEnt(220, '0.0');
        pushEnt(230, '1.0');
        pushEnt(70, 8);
        pushEnt(71, 3);
        pushEnt(72, 8);
        pushEnt(73, 4);
        pushEnt(74, 0);
        pushEnt(42, '0.0000001');
        pushEnt(43, '0.0000001');
        for (const knot of [0, 0, 0, 0, 1, 1, 1, 1]) {
          pushEnt(40, knot.toFixed(1));
        }
        for (const cp of [p0, p1, p2, p3]) {
          pushEnt(10, cp.x.toFixed(6));
          pushEnt(20, cp.y.toFixed(6));
          pushEnt(30, '0.0');
        }
        if (prim.lineEnd) {
          emitLine(p3, prim.lineEnd, 'PROFILE');
        }
      } else if (prim.kind === 'polyline' && prim.points && prim.points.length >= 2) {
        for (let i = 0; i < prim.points.length - 1; i++) {
          emitLine(prim.points[i], prim.points[i + 1], 'PROFILE');
        }
      }
    }

    if (options.close) {
      for (const l of compiled.closingLines) {
        emitLine(l.start, l.end, 'PROFILE');
      }
    } else if (compiled.totalHeight > 0) {
      emitLine(compiled.axisLine.start, compiled.axisLine.end, 'AXIS');
    }

    const handSeed = nextHandle.toString(16).toUpperCase();
    const lines: string[] = [];
    const pushPair = (code: number | string, value: number | string) => {
      lines.push(String(code), String(value));
    };

    // Spec-compliant AutoCAD R2000 (AC1015) DXF with native ELLIPSE, ARC, SPLINE, and $INSUNITS=4
    pushPair(0, 'SECTION');
    pushPair(2, 'HEADER');
    pushPair(9, '$ACADVER');
    pushPair(1, 'AC1015');
    pushPair(9, '$DWGCODEPAGE');
    pushPair(3, 'ANSI_1251');
    pushPair(9, '$INSBASE');
    pushPair(10, '0.0');
    pushPair(20, '0.0');
    pushPair(30, '0.0');
    pushPair(9, '$EXTMIN');
    pushPair(10, minX.toFixed(6));
    pushPair(20, minY.toFixed(6));
    pushPair(30, '0.0');
    pushPair(9, '$EXTMAX');
    pushPair(10, maxX.toFixed(6));
    pushPair(20, maxY.toFixed(6));
    pushPair(30, '0.0');
    pushPair(9, '$LIMMIN');
    pushPair(10, minX.toFixed(6));
    pushPair(20, minY.toFixed(6));
    pushPair(9, '$LIMMAX');
    pushPair(10, maxX.toFixed(6));
    pushPair(20, maxY.toFixed(6));
    pushPair(9, '$LUNITS');
    pushPair(70, 2);
    pushPair(9, '$LUPREC');
    pushPair(70, 4);
    pushPair(9, '$MEASUREMENT');
    pushPair(70, 1);
    pushPair(9, '$INSUNITS');
    pushPair(70, 4);
    pushPair(9, '$HANDSEED');
    pushPair(5, handSeed);
    pushPair(0, 'ENDSEC');

    // CLASSES section for ACDBDICTIONARYWDFLT and ACDBPLACEHOLDER
    pushPair(0, 'SECTION');
    pushPair(2, 'CLASSES');
    pushPair(0, 'CLASS');
    pushPair(1, 'ACDBDICTIONARYWDFLT');
    pushPair(2, 'AcDbDictionaryWithDefault');
    pushPair(3, 'ObjectDBX Classes');
    pushPair(90, 0);
    pushPair(280, 0);
    pushPair(281, 0);
    pushPair(0, 'CLASS');
    pushPair(1, 'ACDBPLACEHOLDER');
    pushPair(2, 'AcDbPlaceHolder');
    pushPair(3, 'ObjectDBX Classes');
    pushPair(90, 0);
    pushPair(280, 0);
    pushPair(281, 0);
    pushPair(0, 'ENDSEC');

    // TABLES section
    pushPair(0, 'SECTION');
    pushPair(2, 'TABLES');

    // VPORT
    pushPair(0, 'TABLE');
    pushPair(2, 'VPORT');
    pushPair(5, '1');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 1);
    pushPair(0, 'VPORT');
    pushPair(5, '2');
    pushPair(330, '1');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbViewportTableRecord');
    pushPair(2, '*Active');
    pushPair(70, 0);
    pushPair(10, '0.0');
    pushPair(20, '0.0');
    pushPair(11, '1.0');
    pushPair(21, '1.0');
    pushPair(12, centerX.toFixed(6));
    pushPair(22, centerY.toFixed(6));
    pushPair(13, '0.0');
    pushPair(23, '0.0');
    pushPair(14, '10.0');
    pushPair(24, '10.0');
    pushPair(15, '10.0');
    pushPair(25, '10.0');
    pushPair(16, '0.0');
    pushPair(26, '0.0');
    pushPair(36, '1.0');
    pushPair(17, '0.0');
    pushPair(27, '0.0');
    pushPair(37, '0.0');
    pushPair(40, viewHeight.toFixed(6));
    pushPair(41, '1.5');
    pushPair(42, '50.0');
    pushPair(43, '0.0');
    pushPair(44, '0.0');
    pushPair(50, '0.0');
    pushPair(51, '0.0');
    pushPair(71, 0);
    pushPair(72, 1000);
    pushPair(73, 1);
    pushPair(74, 3);
    pushPair(75, 0);
    pushPair(76, 0);
    pushPair(77, 0);
    pushPair(78, 0);
    pushPair(0, 'ENDTAB');

    // LTYPE
    pushPair(0, 'TABLE');
    pushPair(2, 'LTYPE');
    pushPair(5, '3');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 3);
    for (const [h, ltName] of [
      ['4', 'ByBlock'],
      ['5', 'ByLayer'],
      ['6', 'Continuous'],
    ]) {
      pushPair(0, 'LTYPE');
      pushPair(5, h);
      pushPair(330, '3');
      pushPair(100, 'AcDbSymbolTableRecord');
      pushPair(100, 'AcDbLinetypeTableRecord');
      pushPair(2, ltName);
      pushPair(70, 0);
      pushPair(3, ltName === 'Continuous' ? 'Solid line' : '');
      pushPair(72, 65);
      pushPair(73, 0);
      pushPair(40, '0.0');
    }
    pushPair(0, 'ENDTAB');

    // LAYER (390 points to Normal ACDBPLACEHOLDER at handle 1A)
    pushPair(0, 'TABLE');
    pushPair(2, 'LAYER');
    pushPair(5, '7');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 3);
    for (const [h, layerName, color] of [
      ['8', '0', 7],
      ['9', 'PROFILE', 7],
      ['A', 'AXIS', 1],
    ] as const) {
      pushPair(0, 'LAYER');
      pushPair(5, h);
      pushPair(330, '7');
      pushPair(100, 'AcDbSymbolTableRecord');
      pushPair(100, 'AcDbLayerTableRecord');
      pushPair(2, layerName);
      pushPair(70, 0);
      pushPair(62, color);
      pushPair(6, 'Continuous');
      pushPair(290, 1);
      pushPair(370, -3);
      pushPair(390, '1A');
    }
    pushPair(0, 'ENDTAB');

    // STYLE
    pushPair(0, 'TABLE');
    pushPair(2, 'STYLE');
    pushPair(5, 'B');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 1);
    pushPair(0, 'STYLE');
    pushPair(5, 'C');
    pushPair(330, 'B');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbTextStyleTableRecord');
    pushPair(2, 'Standard');
    pushPair(70, 0);
    pushPair(40, '0.0');
    pushPair(41, '1.0');
    pushPair(50, '0.0');
    pushPair(71, 0);
    pushPair(42, '2.5');
    pushPair(3, 'txt');
    pushPair(4, '');
    pushPair(0, 'ENDTAB');

    // VIEW
    pushPair(0, 'TABLE');
    pushPair(2, 'VIEW');
    pushPair(5, 'D');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 0);
    pushPair(0, 'ENDTAB');

    // UCS
    pushPair(0, 'TABLE');
    pushPair(2, 'UCS');
    pushPair(5, 'E');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 0);
    pushPair(0, 'ENDTAB');

    // APPID
    pushPair(0, 'TABLE');
    pushPair(2, 'APPID');
    pushPair(5, 'F');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 1);
    pushPair(0, 'APPID');
    pushPair(5, '10');
    pushPair(330, 'F');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbRegAppTableRecord');
    pushPair(2, 'ACAD');
    pushPair(70, 0);
    pushPair(0, 'ENDTAB');

    // DIMSTYLE
    pushPair(0, 'TABLE');
    pushPair(2, 'DIMSTYLE');
    pushPair(5, '11');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 1);
    pushPair(100, 'AcDbDimStyleTable');
    pushPair(71, 1);
    pushPair(0, 'DIMSTYLE');
    pushPair(105, '12');
    pushPair(330, '11');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbDimStyleTableRecord');
    pushPair(2, 'Standard');
    pushPair(70, 0);
    pushPair(340, 'C');
    pushPair(0, 'ENDTAB');

    // BLOCK_RECORD
    pushPair(0, 'TABLE');
    pushPair(2, 'BLOCK_RECORD');
    pushPair(5, '13');
    pushPair(330, '0');
    pushPair(100, 'AcDbSymbolTable');
    pushPair(70, 2);
    pushPair(0, 'BLOCK_RECORD');
    pushPair(5, '14');
    pushPair(330, '13');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbBlockTableRecord');
    pushPair(2, '*Model_Space');
    pushPair(0, 'BLOCK_RECORD');
    pushPair(5, '15');
    pushPair(330, '13');
    pushPair(100, 'AcDbSymbolTableRecord');
    pushPair(100, 'AcDbBlockTableRecord');
    pushPair(2, '*Paper_Space');
    pushPair(0, 'ENDTAB');

    pushPair(0, 'ENDSEC');

    // BLOCKS section
    pushPair(0, 'SECTION');
    pushPair(2, 'BLOCKS');
    pushPair(0, 'BLOCK');
    pushPair(5, '1B');
    pushPair(330, '14');
    pushPair(100, 'AcDbEntity');
    pushPair(8, '0');
    pushPair(100, 'AcDbBlockBegin');
    pushPair(2, '*Model_Space');
    pushPair(70, 0);
    pushPair(10, '0.0');
    pushPair(20, '0.0');
    pushPair(30, '0.0');
    pushPair(3, '*Model_Space');
    pushPair(1, '');
    pushPair(0, 'ENDBLK');
    pushPair(5, '1C');
    pushPair(330, '14');
    pushPair(100, 'AcDbEntity');
    pushPair(8, '0');
    pushPair(100, 'AcDbBlockEnd');

    pushPair(0, 'BLOCK');
    pushPair(5, '1D');
    pushPair(330, '15');
    pushPair(100, 'AcDbEntity');
    pushPair(67, 1);
    pushPair(8, '0');
    pushPair(100, 'AcDbBlockBegin');
    pushPair(2, '*Paper_Space');
    pushPair(70, 0);
    pushPair(10, '0.0');
    pushPair(20, '0.0');
    pushPair(30, '0.0');
    pushPair(3, '*Paper_Space');
    pushPair(1, '');
    pushPair(0, 'ENDBLK');
    pushPair(5, '1E');
    pushPair(330, '15');
    pushPair(100, 'AcDbEntity');
    pushPair(67, 1);
    pushPair(8, '0');
    pushPair(100, 'AcDbBlockEnd');
    pushPair(0, 'ENDSEC');

    // ENTITIES section
    pushPair(0, 'SECTION');
    pushPair(2, 'ENTITIES');
    lines.push(...entityLines);
    pushPair(0, 'ENDSEC');

    // OBJECTS section
    pushPair(0, 'SECTION');
    pushPair(2, 'OBJECTS');
    pushPair(0, 'DICTIONARY');
    pushPair(5, '16');
    pushPair(330, '0');
    pushPair(100, 'AcDbDictionary');
    pushPair(281, 1);
    pushPair(3, 'ACAD_GROUP');
    pushPair(350, '17');
    pushPair(3, 'ACAD_PLOTSTYLENAME');
    pushPair(350, '18');

    pushPair(0, 'DICTIONARY');
    pushPair(5, '17');
    pushPair(330, '16');
    pushPair(100, 'AcDbDictionary');
    pushPair(281, 1);

    pushPair(0, 'ACDBDICTIONARYWDFLT');
    pushPair(5, '18');
    pushPair(330, '16');
    pushPair(100, 'AcDbDictionary');
    pushPair(281, 1);
    pushPair(3, 'Normal');
    pushPair(350, '1A');
    pushPair(100, 'AcDbDictionaryWithDefault');
    pushPair(340, '1A');

    pushPair(0, 'ACDBPLACEHOLDER');
    pushPair(5, '1A');
    pushPair(330, '18');
    pushPair(100, 'AcDbPlaceHolder');
    pushPair(0, 'ENDSEC');

    pushPair(0, 'EOF');
    return lines.join('\r\n') + '\r\n';
  }
}
