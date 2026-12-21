/**
 * @dental/web/components/orthodontics/cephAiHybridMath.ts
 *
 * Реэкспорт канонического SSOT чистой математики `Cepha29` из `@dental/shared/radiology/cepha29Math`
 * с типизацией под `LandmarkKey` / `LandmarkMap` ортодонтического модуля.
 */

import {
	CEPHA29_CHANNEL_MAPPING,
	CEPHA29_CHANNEL_NAMES,
	CEPHA29_CLINICAL_LANDMARK_CHANNELS as SHARED_CLINICAL_CHANNELS,
	CEPHA29_CORE_16_KEYS as SHARED_CORE_16_KEYS,
	CEPHA29_HARD_DENTAL_KEYS,
	CEPHA29_HEATMAP_SIZE,
	CEPHA29_IMAGENET_MEAN,
	CEPHA29_IMAGENET_STD,
	CEPHA29_INPUT_SIZE,
	CEPHA29_NUM_CHANNELS,
	CEPHA29_SOFT_TISSUE_KEYS,
	CEPHA29_STRIDE,
	DEFAULT_AUTO_FLIP_CONF16_THRESHOLD,
	DEFAULT_GO_VERTICAL_SCALE_MAX,
	DEFAULT_GO_VERTICAL_SCALE_MIN,
	DEFAULT_MEAN_CONF16_THRESHOLD,
	DEFAULT_POINT_CONF_THRESHOLD,
	chooseBestCepha29Pass,
	computeLetterboxTransform,
	computeMeanConfidence16,
	computeMeanConfidenceSoft,
	decodeCepha29AllChannels,
	decodeCepha29Heatmaps,
	estimateVerticalFaceScaleKy,
	flipRgbaHorizontal,
	isCepha29SoftTissueChannel,
	mapCepha29ChannelsToClinical,
	mirrorHorizontalCoord,
	preprocessRgbaForCepha29,
	reconcileCephLandmarksWithOraxisFallback,
	rgbBufferToCepha29NchwTensor,
	runCepha29WithAutoFlip,
	unflipLandmarksHorizontal,
	type CephDetectionMode,
	type CephFacingDirection,
	type CephFacingRequest,
	type CephHybridFallbackMode,
	type CephHybridLandmarkSource,
	type CephHybridPointMeta as SharedPointMeta,
	type CephPreprocessMode,
	type Cepha29AllLandmarksMap,
	type Cepha29AutoFlipRunOptions,
	type Cepha29AutoFlipRunResult as SharedAutoFlipRunResult,
	type Cepha29ChannelLandmark,
	type Cepha29ChannelName,
	type Cepha29DetectResponse,
	type Cepha29PassResult as SharedPassResult,
	type HorizontalFlipRgbaResult,
	type LetterboxTransform,
	type ReconcileCephOptions as SharedReconcileOptions,
	type ReconciledCephLandmarksResult as SharedReconciledResult,
} from "@dental/shared/radiology/cepha29Math";
import type { LandmarkKey, LandmarkMap } from "./cephalometric";

export {
	CEPHA29_CHANNEL_MAPPING,
	CEPHA29_CHANNEL_NAMES,
	CEPHA29_HARD_DENTAL_KEYS,
	CEPHA29_HEATMAP_SIZE,
	CEPHA29_IMAGENET_MEAN,
	CEPHA29_IMAGENET_STD,
	CEPHA29_INPUT_SIZE,
	CEPHA29_NUM_CHANNELS,
	CEPHA29_SOFT_TISSUE_KEYS,
	CEPHA29_STRIDE,
	DEFAULT_AUTO_FLIP_CONF16_THRESHOLD,
	DEFAULT_GO_VERTICAL_SCALE_MAX,
	DEFAULT_GO_VERTICAL_SCALE_MIN,
	DEFAULT_MEAN_CONF16_THRESHOLD,
	DEFAULT_POINT_CONF_THRESHOLD,
	chooseBestCepha29Pass,
	computeLetterboxTransform,
	computeMeanConfidence16,
	computeMeanConfidenceSoft,
	decodeCepha29AllChannels,
	decodeCepha29Heatmaps,
	estimateVerticalFaceScaleKy,
	flipRgbaHorizontal,
	isCepha29SoftTissueChannel,
	mapCepha29ChannelsToClinical,
	mirrorHorizontalCoord,
	preprocessRgbaForCepha29,
	reconcileCephLandmarksWithOraxisFallback,
	rgbBufferToCepha29NchwTensor,
	runCepha29WithAutoFlip,
	unflipLandmarksHorizontal,
	type CephDetectionMode,
	type CephFacingDirection,
	type CephFacingRequest,
	type CephHybridFallbackMode,
	type CephHybridLandmarkSource,
	type CephPreprocessMode,
	type Cepha29AllLandmarksMap,
	type Cepha29AutoFlipRunOptions,
	type Cepha29ChannelLandmark,
	type Cepha29ChannelName,
	type Cepha29DetectResponse,
	type HorizontalFlipRgbaResult,
	type LetterboxTransform,
};

export const CEPHA29_CLINICAL_LANDMARK_CHANNELS: Readonly<Partial<Record<LandmarkKey, number>>> =
	SHARED_CLINICAL_CHANNELS;

export const CEPHA29_CORE_16_KEYS: readonly LandmarkKey[] = SHARED_CORE_16_KEYS;

export type CephLandmarkConfidences = Partial<Record<LandmarkKey, number>>;
export type CephHybridPointMeta = SharedPointMeta<LandmarkKey>;
export type ReconcileCephOptions = SharedReconcileOptions<LandmarkKey>;
export type ReconciledCephLandmarksResult = SharedReconciledResult<LandmarkKey>;
export type Cepha29PassResult = SharedPassResult<LandmarkMap>;
export type Cepha29AutoFlipRunResult = SharedAutoFlipRunResult<LandmarkMap>;
