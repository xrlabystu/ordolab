import {
  buildOpeningMesh,
  buildPedimentMesh,
  extrudeProfile,
  hybridRevolveSweepProfile,
  loftProfiles,
  multiSweepProfiles,
  revolveProfile,
  squareProfile,
  sweepProfile,
  type ExtrudeParams,
  type HybridParams,
  type LoftParams,
  type MultiSweepParams,
  type MultiSweepPathItem,
  type OpeningParams,
  type PedimentParams,
  type RevolveParams,
  type SquareParams,
  type SweepParams,
  type TessellationMeta,
  type TessellationResult,
} from './tessellate';
import type { Profile2D } from './profile';

export type WorkerTessellateRequest =
  | {
      requestId: number;
      operator: 'extrude';
      profile: Profile2D;
      params: ExtrudeParams;
    }
  | {
      requestId: number;
      operator: 'sweep';
      profile: Profile2D;
      params: SweepParams;
    }
  | {
      requestId: number;
      operator: 'revolve';
      profile: Profile2D;
      params: RevolveParams;
    }
  | {
      requestId: number;
      operator: 'loft';
      profiles: Profile2D[];
      params: LoftParams;
    }
  | {
      requestId: number;
      operator: 'hybrid';
      profile: Profile2D;
      params: HybridParams;
    }
  | {
      requestId: number;
      operator: 'square';
      profile: Profile2D;
      params: SquareParams;
    }
  | {
      requestId: number;
      operator: 'pediment';
      profile: Profile2D;
      params: PedimentParams;
    }
  | {
      requestId: number;
      operator: 'opening';
      profile: Profile2D;
      params: OpeningParams;
    }
  | {
      requestId: number;
      operator: 'multi_sweep';
      items: MultiSweepPathItem[];
      params: MultiSweepParams;
    };

export interface WorkerTessellateSuccess {
  requestId: number;
  ok: true;
  positionsBuffer: ArrayBuffer;
  normalsBuffer: ArrayBuffer;
  uvsBuffer?: ArrayBuffer;
  uv1sBuffer?: ArrayBuffer;
  tangentsBuffer?: ArrayBuffer;
  indicesBuffer: ArrayBuffer;
  edgePositionsBuffer: ArrayBuffer;
  meta: TessellationMeta;
  durationMs: number;
}

export interface WorkerTessellateFailure {
  requestId: number;
  ok: false;
  error: string;
}

export type WorkerTessellateResponse =
  | WorkerTessellateSuccess
  | WorkerTessellateFailure;

export function executeTessellationRequest(
  req: WorkerTessellateRequest
): TessellationResult {
  switch (req.operator) {
    case 'extrude':
      return extrudeProfile(req.profile, req.params);
    case 'sweep':
      return sweepProfile(req.profile, req.params);
    case 'revolve':
      return revolveProfile(req.profile, req.params);
    case 'loft':
      return loftProfiles(req.profiles, req.params);
    case 'hybrid':
      return hybridRevolveSweepProfile(req.profile, req.params);
    case 'square':
      return squareProfile(req.profile, req.params);
    case 'pediment':
      return buildPedimentMesh(req.profile, req.params);
    case 'opening':
      return buildOpeningMesh(req.profile, req.params);
    case 'multi_sweep':
      return multiSweepProfiles(req.items, req.params);
  }
}
