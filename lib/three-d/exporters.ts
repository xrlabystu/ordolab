import type * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';

export async function exportObjectToGlb(
  object: THREE.Object3D
): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      object,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          const json = JSON.stringify(result);
          const encoded = new TextEncoder().encode(json);
          resolve(encoded.buffer);
        }
      },
      (error) => {
        reject(
          error instanceof Error ? error : new Error('Ошибка экспорта GLB')
        );
      },
      { binary: true }
    );
  });
}

export function exportObjectToStl(object: THREE.Object3D): Uint8Array {
  const exporter = new STLExporter();
  const data = exporter.parse(object, { binary: true });
  if (data instanceof DataView) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new TextEncoder().encode(String(data));
}

export function downloadBinaryFile(
  data: ArrayBuffer | Uint8Array,
  filename: string,
  mimeType: string
): void {
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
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
