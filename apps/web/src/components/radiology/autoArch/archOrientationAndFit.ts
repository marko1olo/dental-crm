/**
 * DENTE CRM — CBCT Auto-Arch Orientation & Fit Facade (decomposed <= 400L modules).
 */

export {
	type ArchHeadFrame,
	type MipBoundsMm,
	type ArchSampleXYW,
	type BandPickResult,
	type ArchMipLike,
	IDENTITY_ARCH_HEAD_FRAME,
	clampVal,
	createArchHeadFrame,
	worldToHeadFrame,
	headToWorldFrame,
	isPointInsideMipMargin,
	getMipBoundsMm,
	attenuateGlareBoneHu,
	sampleHeadFrameBoneHu,
	pickWeightedBandCenter,
	pickConnectedBandCenter,
	filterMedianWindowWithOutlierGuard,
	estimateAnteriorMidlineU,
} from "./archHeadFrame";

export {
	detectAnteriorSignY,
	getPosteriorKeepBoundsY,
} from "./archOrientationDetector";

export {
	type ParabolaArchModel,
	type PolarHarmonicArchModel,
	evalPolarHarmonicRadius,
	evalPolarHarmonicAtTheta,
	fitRobustParabolaArch,
	fitRobustPolarHarmonicArch,
	measureDualJawApOffsetAndTroughDirectly,
	measureDualJawApOffsetAndTrough,
} from "./archModelFitter";
