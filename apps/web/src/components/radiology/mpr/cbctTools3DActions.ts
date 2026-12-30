/**
 * cbctTools3DActions.ts — Thin facade for pure 3D CBCT tool adapters used by `CbctTools3DMenu`
 * and sibling studio controls.
 *
 * Delegates to cohesive acyclic DAG modules under `./tools3dActions/`:
 * - `diagnosticsAndPerf.ts` (Layer 1: PII scrubbing, perf telemetry, FIFO diagnostic journal)
 * - `tools3dGeometryAndFormat.ts` (Layer 1: geometry snapshots, crosshair bridge, RU formatters, download)
 * - `boneExportAndScanActions.ts` (Layer 2: STL/NIfTI export, head midline, scan import, auto contrast)
 * - `toothAndTmjAnalysis.ts` (Layer 2: adaptive dentine level, tooth axis, full arch map, TMJ check)
 * - `mandibleDraftIsolation.ts` (Layer 2: RAM-bounded mandible draft/occlusal_3d mask isolation)
 * - `compareVolumePipeline.ts` (Layer 2: ICP + Huber-NCC compare, sync `.nii` and async `.nii.gz`)
 *
 * 100% export parity with all existing callers + `runCompareVolumeBufferAsync`.
 */

export {
	MAX_PERF_SAMPLES_PER_METRIC,
	SYSTEM_SLEEP_MONOTONIC_GAP_MS,
	buildAnonymizedCbctProblemReport,
	clearCbct3DDiagnosticJournal,
	getCbct3DDiagnosticJournalSnapshot,
	getCbctPerformanceSnapshot,
	recordCbct3DDiagnosticEntry,
	recordCbctPerfTiming,
	resetCbctPerformanceMetrics,
	scrubCbctProblemReportText,
	serializeCbctProblemReportJsonl,
	setCbctActiveSeriesCount,
	type CbctPerformanceSnapshot,
	type CbctProblemReportBundle,
} from "./tools3dActions/diagnosticsAndPerf";

export {
	MAX_CROSSHAIR_SNAPSHOT_ENTRIES,
	buildCbctGeometrySnapshot,
	downloadCbctBinaryArtifact,
	formatBytesRu,
	getCbctCrosshairSnapshot,
	getEffectiveCrosshairMm,
	getVolumeCenterMm,
	publishCbctCrosshairSnapshot,
	verifyCbctVolumeGeometryMatch,
	type CbctGeometrySnapshot,
	type CbctToolFeedback,
	type CbctToolResultTone,
	type EffectiveCrosshairResolution,
} from "./tools3dActions/tools3dGeometryAndFormat";

export {
	runAutoContrastPreset,
	runBoneStlExport,
	runHeadMidlineCheck,
	runNiftiVolumeExport,
	runScanMeshImport,
	type AutoContrastPresetResult,
	type AutoContrastPresetSuccess,
	type BoneStlExportResult,
	type BoneStlExportSuccess,
	type HeadMidlineCheckResult,
	type HeadMidlineCheckSuccess,
	type NiftiExportResult,
	type NiftiExportSuccess,
	type ScanMeshImportResult,
	type ScanMeshImportSuccess,
} from "./tools3dActions/boneExportAndScanActions";

export {
	resolveStudyDentineHu,
	runFullArchToothMapCheck,
	runTmjCondyleCheck,
	runToothAxisCheck,
	type FullArchToothMapCheckOptions,
	type FullArchToothMapCheckResult,
	type FullArchToothMapCheckSuccess,
	type TmjCondyleCheckResult,
	type TmjCondyleCheckSuccess,
	type ToothAxisCheckResult,
	type ToothAxisCheckSuccess,
} from "./tools3dActions/toothAndTmjAnalysis";

export {
	DEFAULT_MANDIBLE_TARGET_VOXELS,
	runMandibleDraftIsolation,
	type MandibleDraftIsolationOptions,
	type MandibleDraftIsolationResult,
	type MandibleDraftIsolationSuccess,
} from "./tools3dActions/mandibleDraftIsolation";

export {
	MAX_COMPARE_VOLUME_BYTES,
	runCompareVolumeBuffer,
	runCompareVolumeBufferAsync,
	runCompareVolumesCheck,
	type CompareVolumeAsyncOptions,
	type CompareVolumesResult,
	type CompareVolumesResultSuccess,
} from "./tools3dActions/compareVolumePipeline";
