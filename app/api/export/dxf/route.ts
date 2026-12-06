import { NextRequest, NextResponse } from 'next/server';
import { DXFBuilder, type ConstructorElement } from '@/lib/cad-engine';
import { DEFAULT_PARTS_DATASET, type PartsDataset } from '@/lib/parts-library';

export async function POST(req: NextRequest) {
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
    const anchor =
      body?.anchor &&
      typeof body.anchor.elementId === 'string' &&
      (body.anchor.edge === 'start' || body.anchor.edge === 'end')
        ? {
            elementId: body.anchor.elementId as string,
            edge: body.anchor.edge as 'start' | 'end',
          }
        : undefined;
    const rawFilename = typeof body?.filename === 'string' ? body.filename : 'profile';
    const safeFilename =
      rawFilename.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'profile';

    const builder = new DXFBuilder(dataset);
    const dxfContent = builder.generateDxf(elements, {
      partMm,
      startXParts,
      close,
      anchor,
    });

    return new NextResponse(dxfContent, {
      status: 200,
      headers: {
        'Content-Type': 'application/dxf; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeFilename}.dxf"`,
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Ошибка генерации DXF-файла' },
      { status: 400 }
    );
  }
}
