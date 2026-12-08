from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple, Union

import ezdxf
from ezdxf.document import Drawing


ParamExpr = Union[int, float, bool, str, List[Any]]


def decode_param(expr: ParamExpr, scope: Dict[str, Union[float, bool]]) -> float:
    """Рекурсивно вычисляет арифметические выражения формата [arg, op, val]."""
    if isinstance(expr, bool):
        return 1.0 if expr else 0.0
    if isinstance(expr, (int, float)):
        return float(expr)
    if isinstance(expr, str):
        key = expr.strip()
        if key in scope:
            val = scope[key]
            return 1.0 if val is True else (0.0 if val is False else float(val))
        try:
            return float(key.replace(",", "."))
        except ValueError:
            if "/" in key:
                parts = key.split("/", 1)
                try:
                    num, den = float(parts[0]), float(parts[1])
                    return num / den if den != 0 else 0.0
                except ValueError:
                    return 0.0
            return 0.0
    if isinstance(expr, list) and len(expr) == 3:
        left, op, right = expr
        a = decode_param(left, scope)
        b = decode_param(right, scope)
        if op == "+":
            return a + b
        if op == "-":
            return a - b
        if op == "*":
            return a * b
        if op == "/":
            return a / b if b != 0 else 0.0
    return 0.0


def decode_bool(
    expr: Optional[ParamExpr],
    scope: Dict[str, Union[float, bool]],
    fallback: bool = True,
) -> bool:
    if expr is None:
        return fallback
    if isinstance(expr, bool):
        return expr
    if isinstance(expr, str) and expr in scope:
        return bool(scope[expr])
    return bool(decode_param(expr, scope))


def normalize_deg(deg: float) -> float:
    d = deg % 360.0
    return d + 360.0 if d < 0 else d


@dataclass
class Shape:
    """Геометрическое ядро: строит DXF-примитивы и параллельно собирает SVG-пути."""

    msp: Any = None
    lastCoords: Tuple[float, float] = (0.0, 0.0)
    svg_paths: List[str] = field(default_factory=list)
    polylines: List[List[Tuple[float, float]]] = field(default_factory=list)
    layer: str = "PROFILE"

    def _emit_dxf_line(
        self, p1: Tuple[float, float], p2: Tuple[float, float], layer: Optional[str] = None
    ) -> None:
        if self.msp is not None:
            self.msp.add_line(p1, p2, dxfattribs={"layer": layer or self.layer})

    def line(self, width: float, height: float) -> str:
        x1, y1 = self.lastCoords
        x2, y2 = x1 + width, y1 - height
        self.lastCoords = (x2, y2)

        self._emit_dxf_line((x1, y1), (x2, y2))
        self.polylines.append([(x1, y1), (x2, y2)])
        path = f"M {x1:.4f} {-y1:.4f} L {x2:.4f} {-y2:.4f}"
        self.svg_paths.append(path)
        return path

    def quart_arc(
        self, width: float, height: float, quarter: int, left: bool = True
    ) -> str:
        wf = float(width)
        hf = float(height)
        rx = abs(wf)
        ry = abs(hf)
        q = min(4, max(1, int(round(quarter))))
        x1, y1 = self.lastCoords

        if rx == 0.0 or ry == 0.0:
            dx = wf if wf != 0.0 else 0.0
            return self.line(dx, hf)

        dx = wf if wf < 0.0 else (rx if q in (1, 3) else -rx)
        dy = -hf
        x2, y2 = x1 + dx, y1 + dy
        c_horiz = (x2, y1)
        c_vert = (x1, y2)

        if dx > 0.0 and dy < 0.0:
            use_q1 = left if q == 1 else (False if q == 3 else left)
            if use_q1:
                cx, cy = c_vert
                sweep, a_start, a_end = 1, 0.0, 90.0
            else:
                cx, cy = c_horiz
                sweep, a_start, a_end = 0, 180.0, 270.0
        elif dx < 0.0 and dy < 0.0:
            use_q4 = left if q == 4 else (False if q == 2 else left)
            if use_q4:
                cx, cy = c_horiz
                sweep, a_start, a_end = 1, 270.0, 360.0
            else:
                cx, cy = c_vert
                sweep, a_start, a_end = 0, 90.0, 180.0
        elif dx < 0.0 and dy > 0.0:
            use_q1 = True if q == 1 else (False if q == 3 else left)
            if use_q1:
                cx, cy = c_horiz
                sweep, a_start, a_end = 0, 0.0, 90.0
            else:
                cx, cy = c_vert
                sweep, a_start, a_end = 1, 180.0, 270.0
        else:
            use_q4 = True if q == 4 else (False if q == 2 else left)
            if use_q4:
                cx, cy = c_vert
                sweep, a_start, a_end = 0, 270.0, 360.0
            else:
                cx, cy = c_horiz
                sweep, a_start, a_end = 1, 90.0, 180.0

        self.lastCoords = (x2, y2)

        if self.msp is not None:
            if abs(rx - ry) < 1e-6:
                self.msp.add_arc(
                    center=(cx, cy),
                    radius=rx,
                    start_angle=a_start,
                    end_angle=a_end,
                    dxfattribs={"layer": self.layer},
                )
            else:
                span_deg = ((a_end - a_start + 360.0) % 360.0) or 360.0
                if rx >= ry:
                    major_axis = (rx, 0.0)
                    ratio = ry / rx
                    start_param = math.radians(a_start % 360.0)
                    end_param = start_param + math.radians(span_deg)
                else:
                    major_axis = (0.0, ry)
                    ratio = rx / ry
                    start_param = math.radians((a_start - 90.0 + 360.0) % 360.0)
                    end_param = start_param + math.radians(span_deg)
                self.msp.add_ellipse(
                    center=(cx, cy),
                    major_axis=major_axis,
                    ratio=ratio,
                    start_param=start_param,
                    end_param=end_param,
                    dxfattribs={"layer": self.layer},
                )

        path = (
            f"M {x1:.4f} {-y1:.4f} "
            f"A {rx:.4f} {ry:.4f} 0 0 {sweep} {x2:.4f} {-y2:.4f}"
        )
        self.svg_paths.append(path)
        return path

    def relo_part(self, width: float, height: float, left: bool = True) -> str:
        x1, y1 = self.lastCoords
        x2, y2 = x1 - width, y1 - height
        self.lastCoords = (x2, y2)

        dx, dy = x2 - x1, y2 - y1
        chord = math.hypot(dx, dy)
        if chord < 1e-6:
            return self.line(0.0, 0.0)

        r = chord
        mid_x, mid_y = (x1 + x2) / 2.0, (y1 + y2) / 2.0
        nx, ny = -dy / chord, dx / chord
        offset = (math.sqrt(3.0) / 2.0) * r
        sign = -1.0 if left else 1.0
        cx, cy = mid_x + sign * offset * nx, mid_y + sign * offset * ny

        a1 = normalize_deg(math.degrees(math.atan2(y1 - cy, x1 - cx)))
        a2 = normalize_deg(math.degrees(math.atan2(y2 - cy, x2 - cx)))
        start_angle = a2 if left else a1
        end_angle = a1 if left else a2
        sweep = 1 if left else 0

        if self.msp is not None:
            self.msp.add_arc(
                center=(cx, cy),
                radius=r,
                start_angle=start_angle,
                end_angle=end_angle,
                dxfattribs={"layer": self.layer},
            )

        path = (
            f"M {x1:.4f} {-y1:.4f} "
            f"A {r:.4f} {r:.4f} 0 0 {sweep} {x2:.4f} {-y2:.4f}"
        )
        self.svg_paths.append(path)
        return path

    def spec_arc(self, width: float, height: float, left: bool = False) -> str:
        x1, y1 = self.lastCoords
        x2, y2 = x1 + width, y1 - height
        self.lastCoords = (x2, y2)

        dx, dy = x2 - x1, y2 - y1
        chord = math.hypot(dx, dy)
        if chord < 1e-6:
            return self.line(0.0, 0.0)

        r = chord
        mid_x, mid_y = (x1 + x2) / 2.0, (y1 + y2) / 2.0
        nx, ny = -dy / chord, dx / chord
        offset = (math.sqrt(3.0) / 2.0) * r
        sign = -1.0 if left else 1.0
        cx, cy = mid_x + sign * offset * nx, mid_y + sign * offset * ny

        a1 = normalize_deg(math.degrees(math.atan2(y1 - cy, x1 - cx)))
        a2 = normalize_deg(math.degrees(math.atan2(y2 - cy, x2 - cx)))
        start_angle = a2 if left else a1
        end_angle = a1 if left else a2
        sweep = 1 if left else 0

        if self.msp is not None:
            self.msp.add_arc(
                center=(cx, cy),
                radius=r,
                start_angle=start_angle,
                end_angle=end_angle,
                dxfattribs={"layer": self.layer},
            )

        path = (
            f"M {x1:.4f} {-y1:.4f} "
            f"A {r:.4f} {r:.4f} 0 0 {sweep} {x2:.4f} {-y2:.4f}"
        )
        self.svg_paths.append(path)
        return path

    def column(
        self, top_radius: float, base_radius: float, height: float, d: int = 24
    ) -> str:
        x1, y1 = self.lastCoords
        taper_h = (height * 2.0) / 3.0
        cyl_h = height / 3.0
        delta_r = base_radius - top_radius

        p0 = (x1, y1)
        p1 = (x1 + 0.45 * delta_r, y1 - 0.25 * taper_h)
        p2 = (x1 + delta_r, y1 - 0.65 * taper_h)
        p3 = (x1 + delta_r, y1 - taper_h)
        end_pt = (x1 + delta_r, y1 - height)

        self.lastCoords = end_pt
        if self.msp is not None:
            spline = self.msp.add_spline(dxfattribs={"layer": self.layer})
            spline.set_open_uniform([p0, p1, p2, p3], degree=3)
            spline.knots = [0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0]
            if abs(cyl_h) > 1e-6:
                self._emit_dxf_line(p3, end_pt)

        path = (
            f"M {p0[0]:.4f} {-p0[1]:.4f} "
            f"C {p1[0]:.4f} {-p1[1]:.4f}, {p2[0]:.4f} {-p2[1]:.4f}, {p3[0]:.4f} {-p3[1]:.4f}"
        )
        if abs(cyl_h) > 1e-6:
            path += f" L {end_pt[0]:.4f} {-end_pt[1]:.4f}"
        self.svg_paths.append(path)
        return path


def parse_dataset(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Валидирует и нормализует словарь узлов из parts.json."""
    parsed: Dict[str, Any] = {}
    for name, node in raw.items():
        if name == "drawingSettings":
            continue
        if not isinstance(node, dict):
            continue
        if "level" not in node or "args" not in node or "parts" not in node:
            raise ValueError(f"Некорректный узел '{name}' в parts.json")
        parsed[name] = {
            "level": int(node["level"]),
            "label": node.get("label", name),
            "description": node.get("description", ""),
            "args": list(node["args"]),
            "parts": list(node["parts"]),
        }
    return parsed


class DXFBuilder:
    """Строитель DXF и параллельного SVG-превью поверх Shape."""

    def __init__(self, dataset: Dict[str, Any]) -> None:
        self.dataset = parse_dataset(dataset)

    def _run_node(
        self,
        shape: Shape,
        name: str,
        raw_args: Dict[str, Any],
        scope: Dict[str, Union[float, bool]],
        depth: int = 0,
    ) -> None:
        if depth > 16:
            return

        eval_args: Dict[str, Union[float, bool]] = {}
        for k, v in raw_args.items():
            if isinstance(v, bool):
                eval_args[k] = v
            elif isinstance(v, str) and v in scope and isinstance(scope[v], bool):
                eval_args[k] = scope[v]
            else:
                eval_args[k] = decode_param(v, scope)

        if name == "line":
            shape.line(float(eval_args.get("width", 0.0)), float(eval_args.get("height", 0.0)))
            return
        if name == "quart_arc":
            shape.quart_arc(
                float(eval_args.get("width", 0.0)),
                float(eval_args.get("height", 0.0)),
                int(round(float(eval_args.get("quarter", 1)))),
                decode_bool(raw_args.get("left"), scope, True),
            )
            return
        if name == "relo_part":
            shape.relo_part(
                float(eval_args.get("width", 0.0)),
                float(eval_args.get("height", 0.0)),
                decode_bool(raw_args.get("left"), scope, True),
            )
            return
        if name == "spec_arc":
            shape.spec_arc(
                float(eval_args.get("width", 0.0)),
                float(eval_args.get("height", 0.0)),
                decode_bool(raw_args.get("left"), scope, False),
            )
            return
        if name == "column":
            shape.column(
                float(eval_args.get("top_radius", 10.0)),
                float(eval_args.get("base_radius", 12.0)),
                float(eval_args.get("height", 140.0)),
                int(round(float(eval_args.get("d", 24)))),
            )
            return

        node = self.dataset.get(name)
        if node is None:
            return

        child_scope = dict(scope)
        for arg_name in node["args"]:
            if arg_name in eval_args:
                child_scope[arg_name] = eval_args[arg_name]

        for part in node["parts"]:
            self._run_node(shape, part["name"], part.get("args", {}), child_scope, depth + 1)

    def build(
        self,
        elements: List[Dict[str, Any]],
        part_mm: float = 10.0,
        start_x_parts: float = 0.0,
        close: bool = True,
        with_dxf: bool = True,
    ) -> Tuple[Optional[Drawing], Dict[str, Any]]:
        doc = ezdxf.new("R2010") if with_dxf else None
        msp = doc.modelspace() if doc is not None else None
        if doc is not None:
            doc.header["$INSUNITS"] = 4
            if "PROFILE" not in doc.layers:
                doc.layers.add("PROFILE", color=7)
            if "AXIS" not in doc.layers:
                doc.layers.add("AXIS", color=1)

        start_x = start_x_parts * part_mm
        shape = Shape(msp=msp, lastCoords=(start_x, 0.0))
        root_scope: Dict[str, Union[float, bool]] = {"part": part_mm}

        items_out: List[Dict[str, Any]] = []
        max_x = start_x
        min_x = start_x

        for idx, el in enumerate(elements):
            prev_len = len(shape.svg_paths)
            sx, sy = shape.lastCoords
            self._run_node(shape, el["name"], el.get("args", {}), root_scope)
            ex, ey = shape.lastCoords
            seg_paths = shape.svg_paths[prev_len:]
            max_x = max(max_x, sx, ex)
            min_x = min(min_x, sx, ex)

            items_out.append(
                {
                    "instanceId": el.get("id", f"item-{idx}"),
                    "name": el["name"],
                    "start": {"x": sx, "y": sy},
                    "end": {"x": ex, "y": ey},
                    "deltaX": ex - sx,
                    "deltaY": sy - ey,
                    "isHorizontalStep": abs(sy - ey) < 1e-6 and abs(ex - sx) > 1e-6,
                    "svgPath": " ".join(seg_paths),
                }
            )

        end_x, end_y = shape.lastCoords
        total_height = -end_y
        closed_svg_path = ""

        if close and elements:
            closing_lines = [
                ((end_x, end_y), (0.0, end_y)),
                ((0.0, end_y), (0.0, 0.0)),
                ((0.0, 0.0), (start_x, 0.0)),
            ]
            for p1, p2 in closing_lines:
                shape._emit_dxf_line(p1, p2, layer="PROFILE")
            closed_svg_path = " ".join(
                f"M {p1[0]:.4f} {-p1[1]:.4f} L {p2[0]:.4f} {-p2[1]:.4f}"
                for p1, p2 in closing_lines
            )
        elif total_height > 0:
            shape._emit_dxf_line((0.0, 0.0), (0.0, end_y), layer="AXIS")

        preview = {
            "items": items_out,
            "closedSegmentsSvgPath": closed_svg_path,
            "totalHeight": total_height,
            "maxX": max_x,
            "minX": min_x,
            "startPoint": {"x": start_x, "y": 0.0},
            "endPoint": {"x": end_x, "y": end_y},
        }
        return doc, preview

    def save_as(
        self,
        filepath: str,
        elements: List[Dict[str, Any]],
        part_mm: float = 10.0,
        start_x_parts: float = 0.0,
        close: bool = True,
    ) -> Dict[str, Any]:
        doc, preview = self.build(
            elements=elements,
            part_mm=part_mm,
            start_x_parts=start_x_parts,
            close=close,
            with_dxf=True,
        )
        assert doc is not None
        doc.saveas(filepath)
        return preview
