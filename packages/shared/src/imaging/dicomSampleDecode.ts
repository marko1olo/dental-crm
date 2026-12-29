/**
 * dicomSampleDecode.ts — Single Source of Truth (SSOT) for DICOM pixel bit-depth,
 * HighBit shift, retired embedded 60xx overlay detection (PS3.3 C.9.2), and
 * unsigned/signed sample decoding across shared, API, and Web engines.
 */

export interface EffectiveDicomBitsMask {
	readonly bitsAllocated: number;
	readonly bitsStored: number;
	readonly highBit: number;
	readonly shift: number;
	readonly shouldMask: boolean;
	readonly mask: number;
	readonly signBit: number;
	readonly signExt: number;
}

/**
 * Resolves effective bit shift and masking parameters for raw DICOM pixel words.
 * - `HighBit (0028,0102)`: when valid (`bitsStored - 1 <= highBit < bitsAllocated`),
 *   shifts raw samples right by `highBit + 1 - bitsStored` (e.g. `BitsStored=12, HighBit=15`).
 * - Signed pixels (`PixelRepresentation = 1`): always mask to `bitsStored` and sign-extend.
 * - Unsigned pixels (`PixelRepresentation = 0`) with retired embedded overlay planes
 *   in repeating group `6000..601E` (PS3.3 C.9.2): mask to strip overlay bits above `BitsStored`.
 * - Unsigned right-aligned pixels (`shift === 0`) without embedded overlays: preserve the full
 *   allocated word so high-density CBCT values above `(2^BitsStored - 1)` never wrap into dark holes.
 */
export function resolveEffectiveBitsMask(
	bitsStored: number,
	isSigned: boolean,
	hasEmbeddedOverlay = false,
	bitsAllocated = 16,
	highBit?: number | null,
): EffectiveDicomBitsMask {
	const safeAlloc = bitsAllocated === 8 ? 8 : 16;
	const safeBits =
		Number.isFinite(bitsStored) && bitsStored > 0 && bitsStored <= safeAlloc
			? Math.trunc(bitsStored)
			: safeAlloc;
	const safeHighBit =
		typeof highBit === "number" &&
		Number.isFinite(highBit) &&
		highBit >= 0 &&
		highBit < safeAlloc
			? Math.trunc(highBit)
			: safeBits - 1;
	const shift = safeHighBit >= safeBits - 1 ? safeHighBit + 1 - safeBits : 0;
	const fullWordMask = safeAlloc === 8 ? 0xff : 0xffff;
	const shouldMask =
		safeBits < safeAlloc && (isSigned || hasEmbeddedOverlay || shift > 0);
	return {
		bitsAllocated: safeAlloc,
		bitsStored: safeBits,
		highBit: safeHighBit,
		shift,
		shouldMask,
		mask: shouldMask ? (1 << safeBits) - 1 : fullWordMask,
		signBit: shouldMask ? 1 << (safeBits - 1) : 1 << (safeAlloc - 1),
		signExt: shouldMask ? 1 << safeBits : 1 << safeAlloc,
	};
}

/**
 * Decodes a single raw integer sample word using resolved shift, mask, and sign-extension rules.
 */
export function decodeStoredSampleValue(
	rawWord: number,
	maskParams: EffectiveDicomBitsMask,
	isSigned: boolean,
): number {
	const fullWordMask = maskParams.bitsAllocated === 8 ? 0xff : 0xffff;
	const unsignedWord = rawWord & fullWordMask;
	const shifted =
		maskParams.shift > 0 ? unsignedWord >>> maskParams.shift : unsignedWord;
	const val = maskParams.shouldMask ? shifted & maskParams.mask : shifted;
	if (isSigned) {
		if (maskParams.shouldMask) {
			return (val & maskParams.signBit) !== 0 ? val - maskParams.signExt : val;
		}
		return maskParams.bitsAllocated === 8
			? (val << 24) >> 24
			: (val << 16) >> 16;
	}
	return val;
}

interface OverlayPlaneState {
	bitsAllocated?: number | undefined;
	bitPosition?: number | undefined;
	hasOverlayData?: boolean | undefined;
}

export function isDicomOverlayGroup(group: number): boolean {
	return group >= 0x6000 && group <= 0x601e && (group & 1) === 0;
}

/**
 * Tracks DICOM repeating Overlay Plane groups (`6000..601E`, even) per PS3.3 C.9.2.
 * Separate modern overlays carry `OverlayBitsAllocated=1`, `OverlayBitPosition=0`, and `(60xx,3000)`.
 * Retired embedded overlays omit `(60xx,3000)` and encode bits inside `(7FE0,0010)` with
 * `OverlayBitsAllocated > 1` or `OverlayBitPosition >= BitsStored`.
 */
export function createDicomOverlayPlaneTracker() {
	const groups = new Map<number, OverlayPlaneState>();

	const getOrCreate = (group: number): OverlayPlaneState => {
		let state = groups.get(group);
		if (!state) {
			state = {};
			groups.set(group, state);
		}
		return state;
	};

	return {
		recordTagValue(
			group: number,
			element: number,
			uint16Value: number | null | undefined,
			hasOverlayPayload: boolean,
			imageBitsAllocated: number,
		): void {
			if (!isDicomOverlayGroup(group)) return;
			const safeAlloc = imageBitsAllocated === 8 ? 8 : 16;
			if (element === 0x0100) {
				if (
					uint16Value === 1 ||
					uint16Value === 8 ||
					uint16Value === 16 ||
					uint16Value === safeAlloc
				) {
					getOrCreate(group).bitsAllocated = uint16Value;
				}
			} else if (element === 0x0102) {
				if (
					typeof uint16Value === "number" &&
					Number.isFinite(uint16Value) &&
					uint16Value >= 0 &&
					uint16Value < Math.max(16, safeAlloc)
				) {
					getOrCreate(group).bitPosition = Math.trunc(uint16Value);
				}
			} else if (element === 0x3000) {
				if (hasOverlayPayload) {
					getOrCreate(group).hasOverlayData = true;
				}
			}
		},
		hasEmbeddedOverlay(bitsStored: number, imageBitsAllocated: number): boolean {
			const safeAlloc = imageBitsAllocated === 8 ? 8 : 16;
			const safeStored =
				Number.isFinite(bitsStored) && bitsStored > 0 && bitsStored <= safeAlloc
					? Math.trunc(bitsStored)
					: safeAlloc;
			if (safeStored >= safeAlloc) return false;
			for (const state of groups.values()) {
				if (state.hasOverlayData) continue;
				if (state.bitsAllocated !== undefined && state.bitsAllocated > 1) {
					return true;
				}
				if (
					state.bitPosition !== undefined &&
					state.bitPosition >= safeStored
				) {
					return true;
				}
			}
			return false;
		},
	};
}
