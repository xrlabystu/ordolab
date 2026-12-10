import {
  extrudeProfile,
  hybridRevolveSweepProfile,
  loftProfiles,
  revolveProfile,
  sweepProfile,
  type ExtrudeParams,
  type HybridParams,
  type LoftParams,
  type RevolveParams,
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
    };

export interface WorkerTessellateSuccess {
  requestId: number;
  ok: true;
  positionsBuffer: ArrayBuffer;
  normalsBuffer: ArrayBuffer;
  indicesBuffer: ArrayBuffer;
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
  }
}
