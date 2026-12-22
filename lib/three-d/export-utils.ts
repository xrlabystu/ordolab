export interface ExportContextMetadata {
  source?: {
    presetId?: string;
    presetTitle?: string;
    order?: string;
    unit?: string;
    operator?: string;
  };
  moduleScale?: number;
  partScale?: number;
  rakeAngle?: number;
  anchorPoint?: [number, number, number];
}

export interface ExportSizeEstimate {
  triangleCount: number;
  vertexCount: number;
  estimatedBytes: number;
  maxChordErrorMm: number;
}

export function downloadBinaryFile(
  data: ArrayBuffer | Uint8Array,
  filename: string,
  mimeType: string
): void {
  const bytes =
    data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const blob = new Blob([bytes.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
