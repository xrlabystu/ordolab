import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DXFBuilder, type ConstructorElement } from '@/lib/cad-engine';
import { DEFAULT_PARTS_DATASET, type PartsDataset } from '@/lib/parts-library';

const execFileAsync = promisify(execFile);

export async function POST(req: NextRequest) {
  let tmpDir: string | null = null;
  try {
    const body = await req.json();
    const elements = Array.isArray(body?.elements)
      ? (body.elements as ConstructorElement[])
      : [];
    const dataset: PartsDataset = {
      ...DEFAULT_PARTS_DATASET,
      ...(body?.dataset && typeof body.dataset === 'object' ? body.dataset : {}),
    };
    const partMm = Math.max(0.01, Number(body?.partMm ?? 10) || 10);
    const startXParts = Number(body?.startXParts ?? 0) || 0;
    const close = Boolean(body?.close);
    const rawFilename = typeof body?.filename === 'string' ? body.filename : 'profile';
    const safeFilename =
      rawFilename.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'profile';

    const odaPath = process.env.ODA_CONVERTER_PATH?.trim();
    if (!odaPath || !fs.existsSync(odaPath)) {
      return NextResponse.json(
        {
          ok: false,
          fallback: 'dxf',
          message:
            'Конвертер ODA File Converter не настроен на сервере (переменная ODA_CONVERTER_PATH не задана или бинарный файл не найден). Скачайте .DXF или подключите ODA File Converter для локального запуска.',
        },
        { status: 501 }
      );
    }

    const builder = new DXFBuilder(dataset);
    const dxfContent = builder.generateDxf(elements, {
      partMm,
      startXParts,
      close,
    });

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archorder-dwg-'));
    const inDir = path.join(tmpDir, 'in');
    const outDir = path.join(tmpDir, 'out');
    fs.mkdirSync(inDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });

    const dxfPath = path.join(inDir, `${safeFilename}.dxf`);
    fs.writeFileSync(dxfPath, dxfContent, 'utf-8');

    await execFileAsync(
      odaPath,
      [inDir, outDir, 'ACAD2018', 'DWG', '0', '1', `${safeFilename}.dxf`],
      { timeout: 20000 }
    );

    const dwgPath = path.join(outDir, `${safeFilename}.dwg`);
    if (!fs.existsSync(dwgPath)) {
      return NextResponse.json(
        {
          ok: false,
          fallback: 'dxf',
          message:
            'ODA File Converter завершился без создания .dwg файла. Вы можете скачать .DXF.',
        },
        { status: 500 }
      );
    }

    const dwgBuffer = fs.readFileSync(dwgPath);
    return new NextResponse(dwgBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/acad',
        'Content-Disposition': `attachment; filename="${safeFilename}.dwg"`,
      },
    });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        fallback: 'dxf',
        message: 'Не удалось выполнить конвертацию в .dwg. Используйте экспорт в .DXF.',
      },
      { status: 500 }
    );
  } finally {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}
