export * from './tessellate/types';
export {
  inferMaterialZoneFromElement,
  inferSemanticTypeFromElement,
  buildSemanticTags,
  computeGeometryTangents,
  buildNonOverlappingUv1Atlas,
  sampleSegmentPoints2D,
  triangulatePolygon2D,
  triangulatePolygonStrict2D,
} from './tessellate/math-and-uv';
export {
  extrudeProfile,
  buildSweepPathPoints,
  type SweepFrame,
  buildSweepFrames,
  sweepProfile,
  multiSweepProfiles,
  revolveProfile,
  loftProfiles,
  mergeTessellationResults,
  hybridRevolveSweepProfile,
  squareProfile,
  sweepMitreProfile,
} from './tessellate/core-operators';
export {
  computeTympanumFromEdges,
  isHorizontalEdge3D,
  computeSlopedDripFromEdge,
  buildPedimentMesh,
  countBoundaryEdgesByPosition,
} from './tessellate/pediment';
export {
  buildOpeningPathPoints,
  transformProfile2DForOpening,
  computeOpeningFrameShifts,
  buildOpeningSweepFrames,
  getOpeningOverlayData,
  buildOpeningMesh,
} from './tessellate/opening';
