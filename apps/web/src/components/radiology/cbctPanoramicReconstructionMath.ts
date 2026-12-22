/**
 * DENTE CRM — CBCT Panoramic (OPG) Reconstruction & 3D Nerve Projection Engine
 * Canonical Facade per Mandate 8b: logic decomposed into <= 300L modules.
 * Standards: DICOM Part 3, Misch CE, Buser
 */

export {
	type PanoramicVerticalCoverage,
	type ExtendedOpgArchResult,
	PANORAMIC_STANDARD_DUAL_ARCH_MAX_HEIGHT_MM,
	DEFAULT_OPG_EXTEND_RETROMOLAR_MM,
	buildExtendedOpgArchCurve,
	resolvePanoramicVerticalCoverage,
	resolveOcclusalCenterZ,
	downsampleVolumeData,
	calculateToothMarkersOnPano,
} from "./cbctPanoramicGeometry";

export {
	type Projected3DNervePoint,
	type Projected3DNerveResult,
	type Project3DNerveOptions,
	project3DNerveToPanorama,
} from "./cbctPanoramicNerveProjection";

export {
	type PanoramicAutoExposureMode,
	type PanoramicAutoExposureResult,
	type PanoramicAutoExposureOptions,
	type PanoramicLocalContrastOptions,
	getPanoramicModeAutoDefaults,
	computeAutoExposureForPanoramicHu,
	probePanoramicHuField,
	applyPanoramicLocalContrastRgba,
	releasePanoramicAutoExposureScratchBuffers,
} from "./cbctPanoramicAutoExposure";

export {
	type PanoramicReconstructionResult,
	type PanoramicReconstructionOptions,
	computePanoramicAttenuationWeight,
	computeGaussianTroughWeights,
	computeFilmOpgSoftAirTone,
	applyCoringUnsharpMask,
	reconstructPanoramicView,
	reconstructPanoramicOpg,
	releasePanoramicScratchBuffers,
} from "./cbctPanoramicCpuEngine";

export {
	CBCT_PANORAMIC_CURVED_VERTEX_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_VERTEX_SHADER,
	CBCT_PANORAMIC_FRAGMENT_SHADER,
	WebGl2PanoramicEngine,
	getGlobalWebGl2PanoramicEngine,
	disposeGlobalWebGl2PanoramicEngine,
	reconstructPanoramicViewWebGl2,
} from "./cbctPanoramicWebGlEngine";
