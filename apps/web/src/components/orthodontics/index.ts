/**
 * @file index.ts (Orthodontics SSOT Barrel)
 * @description Единая точка экспорта компонентов, хуков и типов ортодонтического модуля.
 */

export {
	OrthodonticsStudioModal,
	type OrthodonticsStudioModalProps,
	formatOrthodonticPatientMemo,
	type OrthodonticPatientMemoParams,
} from "./OrthodonticsStudioModal";

export {
	AlignerCaseTracker,
	type AlignerCaseTrackerProps,
	type AlignerCaseStage,
	type AlignerInstallmentTranche,
} from "./AlignerCaseTracker";
export {
	BiteClassificationCard,
	type BiteClassificationCardProps,
} from "./BiteClassificationCard";
export { OrthodonticTimeline } from "./OrthodonticTimeline";
export {
	CephalometricCanvas,
	type CephalometricCanvasProps,
	type PointCoord,
	type XrayFilterMode,
} from "./CephalometricCanvas";
export {
	cephAiInferenceService,
	runServerCepha29Inference,
	Cepha29ServerUnavailableError,
	detectOptimalCephBackend,
	resolveCephBackendDisplay,
	flipRgbaHorizontal,
	mirrorHorizontalCoord,
	unflipLandmarksHorizontal,
	preprocessRgbaForCepha29,
	decodeCepha29Heatmaps,
	computeMeanConfidence16,
	chooseBestCepha29Pass,
	runCepha29WithAutoFlip,
	estimateVerticalFaceScaleKy,
	reconcileCephLandmarksWithOraxisFallback,
	CEPHA29_INPUT_SIZE,
	CEPHA29_HEATMAP_SIZE,
	CEPHA29_NUM_CHANNELS,
	CEPHA29_STRIDE,
	CEPHA29_CORE_16_KEYS,
	DEFAULT_AUTO_FLIP_CONF16_THRESHOLD,
	DEFAULT_GO_VERTICAL_SCALE_MIN,
	DEFAULT_GO_VERTICAL_SCALE_MAX,
	DEFAULT_MEAN_CONF16_THRESHOLD,
	DEFAULT_POINT_CONF_THRESHOLD,
	type CephAiBackendPreference,
	type CephBackendInfo,
	type CephAiInferenceResult,
	type CephAiRunOptions,
	type CephFacingDirection,
	type CephHybridFallbackMode,
	type CephHybridLandmarkSource,
	type CephHybridPointMeta,
	type CephLandmarkConfidences,
	type Cepha29AutoFlipRunOptions,
	type Cepha29AutoFlipRunResult,
	type Cepha29PassResult,
	type ReconcileCephOptions,
	type ReconciledCephLandmarksResult,
} from "./cephAiInferenceService";
export {
	ANGLE_CLASS_OPTIONS,
	ANGLE_CLASSES_CATALOG,
	BRACKET_SYSTEMS,
	ARCHWIRE_MATERIALS,
	ARCHWIRE_ALLOYS_SSOT,
	ARCHWIRE_SECTIONS_SSOT,
	WORKHORSE_ARCHWIRES,
	ELASTIC_SCHEMES,
	ELASTICS_CATALOG,
	ALIGNER_ATTACHMENT_PRESETS,
	ORTHODONTIC_QUICK_PRESETS,
	APPLIANCES_CATALOG,
	ORTHO_PHOTO_SLOTS_SSOT,
	TRG_ANGLES_NORMS_SSOT,
	createDefaultOrthoProtocolState,
	calculateSkeletalClassFromAnb,
	evaluateTrgAngleStatus,
	formatOrthoProtocolSoapEntry,
	getOrthoPatientMemoText,
} from "./orthodonticsCatalogData";
