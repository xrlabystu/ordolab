from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from cad_engine import DXFBuilder, parse_dataset

BASE_DIR = Path(__file__).resolve().parent
PARTS_PATH = BASE_DIR / "parts.json"
STATIC_DIR = BASE_DIR / "static"

app = FastAPI(title="ArchOrder CAD API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def load_parts_json() -> Dict[str, Any]:
    with PARTS_PATH.open("r", encoding="utf-8") as f:
        return parse_dataset(json.load(f))


class ElementInput(BaseModel):
    id: Optional[str] = None
    name: str
    args: Dict[str, Any] = Field(default_factory=dict)


class ProfileRequest(BaseModel):
    elements: List[ElementInput] = Field(default_factory=list)
    dataset: Optional[Dict[str, Any]] = None
    partMm: float = Field(default=10.0, gt=0.01)
    startXParts: float = 0.0
    close: bool = True
    filename: str = "profile"


def safe_stem(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", name).strip("_")
    return cleaned[:64] or "profile"


@app.get("/api/parts")
def get_parts() -> Dict[str, Any]:
    return {"dataset": load_parts_json()}


@app.post("/api/parts")
def validate_parts(payload: Dict[str, Any]) -> Dict[str, Any]:
    try:
        parsed = parse_dataset(payload)
        return {"ok": True, "count": len(parsed), "dataset": parsed}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/preview")
def preview_profile(req: ProfileRequest) -> Dict[str, Any]:
    dataset = load_parts_json()
    if req.dataset:
        dataset.update(parse_dataset(req.dataset))
    builder = DXFBuilder(dataset)
    _, preview = builder.build(
        elements=[e.model_dump() for e in req.elements],
        part_mm=req.partMm,
        start_x_parts=req.startXParts,
        close=req.close,
        with_dxf=False,
    )
    return preview


@app.post("/api/export/dxf")
def export_dxf(req: ProfileRequest) -> Response:
    dataset = load_parts_json()
    if req.dataset:
        dataset.update(parse_dataset(req.dataset))
    builder = DXFBuilder(dataset)
    stem = safe_stem(req.filename)

    with tempfile.TemporaryDirectory(prefix="archorder-dxf-") as tmpdir:
        dxf_path = Path(tmpdir) / f"{stem}.dxf"
        builder.save_as(
            filepath=str(dxf_path),
            elements=[e.model_dump() for e in req.elements],
            part_mm=req.partMm,
            start_x_parts=req.startXParts,
            close=req.close,
        )
        content = dxf_path.read_bytes()

    return Response(
        content=content,
        media_type="application/dxf",
        headers={"Content-Disposition": f'attachment; filename="{stem}.dxf"'},
    )


@app.post("/api/export/dwg")
def export_dwg(req: ProfileRequest) -> Response:
    oda_path = os.getenv("ODA_CONVERTER_PATH", "").strip()
    if not oda_path or not Path(oda_path).exists():
        return JSONResponse(
            status_code=501,
            content={
                "ok": False,
                "fallback": "dxf",
                "message": (
                    "ODA File Converter не найден. Задайте переменную окружения "
                    "ODA_CONVERTER_PATH с путем к исполняемому файлу ODAFileConverter "
                    "или скачайте .DXF напрямую."
                ),
            },
        )

    dataset = load_parts_json()
    if req.dataset:
        dataset.update(parse_dataset(req.dataset))
    builder = DXFBuilder(dataset)
    stem = safe_stem(req.filename)

    with tempfile.TemporaryDirectory(prefix="archorder-dwg-") as tmpdir:
        in_dir = Path(tmpdir) / "in"
        out_dir = Path(tmpdir) / "out"
        in_dir.mkdir()
        out_dir.mkdir()

        dxf_path = in_dir / f"{stem}.dxf"
        builder.save_as(
            filepath=str(dxf_path),
            elements=[e.model_dump() for e in req.elements],
            part_mm=req.partMm,
            start_x_parts=req.startXParts,
            close=req.close,
        )

        try:
            subprocess.run(
                [oda_path, str(in_dir), str(out_dir), "ACAD2018", "DWG", "0", "1", f"{stem}.dxf"],
                check=True,
                timeout=25,
            )
        except Exception as exc:
            return JSONResponse(
                status_code=500,
                content={
                    "ok": False,
                    "fallback": "dxf",
                    "message": f"Ошибка запуска ODA File Converter: {exc}. Скачайте .DXF.",
                },
            )

        dwg_path = out_dir / f"{stem}.dwg"
        if not dwg_path.exists():
            return JSONResponse(
                status_code=500,
                content={
                    "ok": False,
                    "fallback": "dxf",
                    "message": "ODA File Converter не создал .dwg файл. Скачайте .DXF.",
                },
            )

        return Response(
            content=dwg_path.read_bytes(),
            media_type="application/acad",
            headers={"Content-Disposition": f'attachment; filename="{stem}.dwg"'},
        )


if STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")
