import type { CbctVoxelVolume } from "../cbctMprMath";
import { clientLogger } from "../../../services/logging/clientLogger";

export interface TwoTierVolumeDescriptor {
	readonly volumeId: string;
	readonly fullDimensions: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	};
	readonly fullSpacingMm: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly tier0Stride: number;
	readonly tier0Bytes: number;
	readonly opfsBacked: boolean;
}

export interface Tier1RoiSubvolume {
	readonly centerWorldMm: readonly [number, number, number];
	readonly sizeMm: number;
	readonly volume: CbctVoxelVolume;
	readonly byteLength: number;
}

const DEFAULT_TIER1_ROI_MAX_BYTES = 12 * 1024 * 1024;
const DEFAULT_GLOBAL_MEMORY_CAP_BYTES = 120 * 1024 * 1024;
const OPFS_CBCT_FILE_PREFIX = "dente_cbct_";
const OPFS_CBCT_FILE_SUFFIX = ".bin";

const activeOpfsStores = new Set<StreamingTwoTierVolumeStore>();

/**
 * Removes all OPFS-cached CBCT volume slabs (152-FZ cleanup on logout or clinic switch).
 * Safe in Node/SSR/browsers without OPFS support.
 */
export async function purgeAllCbctOpfsCaches(): Promise<{
	readonly removedCount: number;
	readonly errors: number;
}> {
	for (const activeStore of Array.from(activeOpfsStores)) {
		activeStore.dispose();
	}
	activeOpfsStores.clear();

	let removedCount = 0;
	let errors = 0;
	try {
		const storageApi =
			typeof navigator !== "undefined" ? navigator.storage : undefined;
		if (!storageApi || typeof storageApi.getDirectory !== "function") {
			return { removedCount: 0, errors: 0 };
		}
		const dir = await storageApi.getDirectory();
		const entriesFn = Reflect.get(dir, "entries");
		const removeEntryFn = Reflect.get(dir, "removeEntry");
		if (typeof entriesFn !== "function" || typeof removeEntryFn !== "function") {
			return { removedCount: 0, errors: 0 };
		}
		const keysToRemove: string[] = [];
		const iterator: unknown = Reflect.apply(entriesFn, dir, []);
		if (
			typeof iterator === "object" &&
			iterator !== null &&
			Symbol.asyncIterator in iterator
		) {
			for await (const entry of iterator as AsyncIterable<unknown>) {
				if (Array.isArray(entry) && typeof entry[0] === "string") {
					const name = entry[0];
					if (name.startsWith(OPFS_CBCT_FILE_PREFIX) && name.endsWith(OPFS_CBCT_FILE_SUFFIX)) {
						keysToRemove.push(name);
					}
				}
			}
		}
		for (const fileName of keysToRemove) {
			try {
				await Reflect.apply(removeEntryFn, dir, [fileName]);
				removedCount++;
			} catch (removeErr: unknown) {
				errors++;
				clientLogger.warn("[StreamingTwoTierVolumeStore] Failed to remove OPFS CBCT cache file", removeErr, {
					module: "StreamingTwoTierVolumeStore",
					fileName,
				});
			}
		}
	} catch (err: unknown) {
		errors++;
		clientLogger.warn("[StreamingTwoTierVolumeStore] Failed to purge OPFS CBCT caches", err, {
			module: "StreamingTwoTierVolumeStore",
		});
	}
	return { removedCount, errors };
}

interface FileSystemSyncAccessHandleLike {
	write(buffer: ArrayBufferView, options?: { at?: number }): number;
	read(buffer: ArrayBufferView, options?: { at?: number }): number;
	flush(): void;
	close(): void;
}

function isSyncAccessHandle(val: unknown): val is FileSystemSyncAccessHandleLike {
	return (
		typeof val === "object" &&
		val !== null &&
		"write" in val &&
		typeof val.write === "function" &&
		"read" in val &&
		typeof val.read === "function" &&
		"flush" in val &&
		typeof val.flush === "function" &&
		"close" in val &&
		typeof val.close === "function"
	);
}

/**
 * StreamingTwoTierVolumeStore:
 * Two-tier CBCT storage engineered for 4 GB RAM workstations:
 * - Backing store: OPFS FileSystemSyncAccessHandle (when available in Worker)
 *   or slice-by-slice typed slab storage bounded by memory budget.
 * - Tier-0: Global 2x2x2 overview (< 24 MB) for MPR navigation & scout.
 * - Tier-1: On-demand 36x36x36 mm native 1:1 ROI crop (<= 12 MB) for Endo/Implant/Sinus.
 */
export class StreamingTwoTierVolumeStore {
	private readonly volumeId: string;
	private readonly width: number;
	private readonly height: number;
	private readonly depth: number;
	private readonly spacingMm: { readonly x: number; readonly y: number; readonly z: number };
	private readonly sliceLength: number;
	private readonly tier0Stride: number;
	private readonly tier0Data: Int16Array;
	private readonly tier0Width: number;
	private readonly tier0Height: number;
	private readonly tier0Depth: number;
	private opfsHandle: FileSystemSyncAccessHandleLike | null = null;
	private readonly ramSlices = new Map<number, Int16Array>();
	private ramSlicesBytes = 0;
	private readonly maxRamSlicesBytes: number;

	constructor(params: {
		readonly volumeId: string;
		readonly width: number;
		readonly height: number;
		readonly depth: number;
		readonly spacingMm: { readonly x: number; readonly y: number; readonly z: number };
		readonly tier0Stride?: number | undefined;
		readonly maxTotalMemoryBytes?: number | undefined;
	}) {
		this.volumeId = params.volumeId;
		this.width = Math.max(1, params.width);
		this.height = Math.max(1, params.height);
		this.depth = Math.max(1, params.depth);
		this.spacingMm = params.spacingMm;
		this.sliceLength = this.width * this.height;

		this.tier0Stride = Math.max(1, params.tier0Stride ?? 2);
		this.tier0Width = Math.max(1, Math.ceil(this.width / this.tier0Stride));
		this.tier0Height = Math.max(1, Math.ceil(this.height / this.tier0Stride));
		this.tier0Depth = Math.max(1, Math.ceil(this.depth / this.tier0Stride));
		this.tier0Data = new Int16Array(
			this.tier0Width * this.tier0Height * this.tier0Depth,
		).fill(-1000);

		const cap = params.maxTotalMemoryBytes ?? DEFAULT_GLOBAL_MEMORY_CAP_BYTES;
		// Reserve space for Tier-0 + Tier-1 + WebGL budget; cap slice cache cleanly
		this.maxRamSlicesBytes = Math.max(
			16 * 1024 * 1024,
			cap - this.tier0Data.byteLength - DEFAULT_TIER1_ROI_MAX_BYTES,
		);
	}

	public async tryAttachOpfsBacking(): Promise<boolean> {
		try {
			const storageApi =
				typeof navigator !== "undefined" ? navigator.storage : undefined;
			if (!storageApi || typeof storageApi.getDirectory !== "function") {
				return false;
			}
			const dir = await storageApi.getDirectory();
			const fileHandle = await dir.getFileHandle(
				`${OPFS_CBCT_FILE_PREFIX}${this.volumeId.replace(/[^a-zA-Z0-9_-]/g, "_")}${OPFS_CBCT_FILE_SUFFIX}`,
				{ create: true },
			);
			const createSyncFn = Reflect.get(fileHandle, "createSyncAccessHandle");
			if (typeof createSyncFn === "function") {
				const handleCandidate: unknown = await Reflect.apply(
					createSyncFn,
					fileHandle,
					[],
				);
				if (isSyncAccessHandle(handleCandidate)) {
					this.opfsHandle = handleCandidate;
					activeOpfsStores.add(this);
					return true;
				}
			}
			return false;
		} catch (opfsErr: unknown) {
			clientLogger.warn("[StreamingTwoTierVolumeStore] OPFS backing unavailable, using RAM fallback", opfsErr, {
				module: "StreamingTwoTierVolumeStore",
			});
			this.opfsHandle = null;
			return false;
		}
	}

	public ingestSlice(zIndex: number, sliceHu: Int16Array): void {
		if (zIndex < 0 || zIndex >= this.depth) return;
		const copy =
			sliceHu.length === this.sliceLength
				? new Int16Array(sliceHu)
				: new Int16Array(this.sliceLength);
		if (sliceHu.length !== this.sliceLength) {
			copy.set(sliceHu.subarray(0, this.sliceLength));
		}

		if (this.opfsHandle) {
			const byteOffset = zIndex * this.sliceLength * 2;
			this.opfsHandle.write(copy, { at: byteOffset });
		} else {
			if (this.ramSlicesBytes + copy.byteLength <= this.maxRamSlicesBytes) {
				this.ramSlices.set(zIndex, copy);
				this.ramSlicesBytes += copy.byteLength;
			}
		}

		// Populate Tier-0 2x2x2 overview simultaneously
		if (zIndex % this.tier0Stride === 0) {
			const tz = Math.floor(zIndex / this.tier0Stride);
			if (tz < this.tier0Depth) {
				const tSliceOffset = tz * this.tier0Width * this.tier0Height;
				for (let y = 0; y < this.height; y += this.tier0Stride) {
					const ty = Math.floor(y / this.tier0Stride);
					for (let x = 0; x < this.width; x += this.tier0Stride) {
						const tx = Math.floor(x / this.tier0Stride);
						const dstIdx = tSliceOffset + ty * this.tier0Width + tx;
						this.tier0Data[dstIdx] = copy[y * this.width + x] ?? -1000;
					}
				}
			}
		}
	}

	public getTier0OverviewVolume(): CbctVoxelVolume {
		const sx = this.spacingMm.x * this.tier0Stride;
		const sy = this.spacingMm.y * this.tier0Stride;
		const sz = this.spacingMm.z * this.tier0Stride;
		const pw = this.tier0Width * sx;
		const ph = this.tier0Height * sy;
		const pd = this.tier0Depth * sz;
		return {
			id: `${this.volumeId}-tier0`,
			dimensions: {
				width: this.tier0Width,
				height: this.tier0Height,
				depth: this.tier0Depth,
			},
			spacingMm: { x: sx, y: sy, z: sz },
			originMm: { x: -pw * 0.5, y: -ph * 0.5, z: -pd * 0.5 },
			physicalSizeMm: { x: pw, y: ph, z: pd },
			data: this.tier0Data,
			minHU: -1000,
			maxHU: 3095,
			defaultWindowWidth: 4400,
			defaultWindowLevel: 1300,
			isProgressivePreview: true,
			isDisposed: false,
		};
	}

	private readSlice(zIndex: number): Int16Array | null {
		if (zIndex < 0 || zIndex >= this.depth) return null;
		if (this.opfsHandle) {
			const buf = new Int16Array(this.sliceLength);
			this.opfsHandle.read(buf, { at: zIndex * this.sliceLength * 2 });
			return buf;
		}
		return this.ramSlices.get(zIndex) ?? null;
	}

	/**
	 * Reads a native 1:1 ROI sub-volume (default 36x36x36 mm, strictly <= 12 MB).
	 */
	public readNativeRoiSubvolume(
		centerWorldMm: readonly [number, number, number],
		sizeMm = 36,
	): Tier1RoiSubvolume {
		const halfPhysX = (this.width * this.spacingMm.x) * 0.5;
		const halfPhysY = (this.height * this.spacingMm.y) * 0.5;
		const halfPhysZ = (this.depth * this.spacingMm.z) * 0.5;

		const cx = Math.round((centerWorldMm[0] + halfPhysX) / Math.max(1e-4, this.spacingMm.x));
		const cy = Math.round((centerWorldMm[1] + halfPhysY) / Math.max(1e-4, this.spacingMm.y));
		const cz = Math.round((centerWorldMm[2] + halfPhysZ) / Math.max(1e-4, this.spacingMm.z));

		let halfVx = Math.ceil((sizeMm * 0.5) / Math.max(1e-4, this.spacingMm.x));
		let halfVy = Math.ceil((sizeMm * 0.5) / Math.max(1e-4, this.spacingMm.y));
		let halfVz = Math.ceil((sizeMm * 0.5) / Math.max(1e-4, this.spacingMm.z));

		// Clamp ROI voxel volume to <= 12 MB (6,291,456 int16 voxels)
		const maxVoxels = DEFAULT_TIER1_ROI_MAX_BYTES / 2;
		while ((2 * halfVx + 1) * (2 * halfVy + 1) * (2 * halfVz + 1) > maxVoxels) {
			halfVx = Math.max(8, Math.floor(halfVx * 0.85));
			halfVy = Math.max(8, Math.floor(halfVy * 0.85));
			halfVz = Math.max(8, Math.floor(halfVz * 0.85));
		}

		const x0 = Math.max(0, cx - halfVx);
		const x1 = Math.min(this.width - 1, cx + halfVx);
		const y0 = Math.max(0, cy - halfVy);
		const y1 = Math.min(this.height - 1, cy + halfVy);
		const z0 = Math.max(0, cz - halfVz);
		const z1 = Math.min(this.depth - 1, cz + halfVz);

		const roiW = Math.max(1, x1 - x0 + 1);
		const roiH = Math.max(1, y1 - y0 + 1);
		const roiD = Math.max(1, z1 - z0 + 1);
		const roiData = new Int16Array(roiW * roiH * roiD).fill(-1000);

		for (let z = z0; z <= z1; z++) {
			const srcSlice = this.readSlice(z);
			if (!srcSlice) continue;
			const dstZOffset = (z - z0) * roiW * roiH;
			for (let y = y0; y <= y1; y++) {
				const srcRow = srcSlice.subarray(y * this.width + x0, y * this.width + x1 + 1);
				roiData.set(srcRow, dstZOffset + (y - y0) * roiW);
			}
		}

		const pw = roiW * this.spacingMm.x;
		const ph = roiH * this.spacingMm.y;
		const pd = roiD * this.spacingMm.z;
		const originMm = {
			x: x0 * this.spacingMm.x - halfPhysX,
			y: y0 * this.spacingMm.y - halfPhysY,
			z: z0 * this.spacingMm.z - halfPhysZ,
		};

		return {
			centerWorldMm,
			sizeMm,
			byteLength: roiData.byteLength,
			volume: {
				id: `${this.volumeId}-tier1-roi`,
				dimensions: { width: roiW, height: roiH, depth: roiD },
				spacingMm: { ...this.spacingMm },
				originMm,
				physicalSizeMm: { x: pw, y: ph, z: pd },
				data: roiData,
				minHU: -1000,
				maxHU: 3095,
				defaultWindowWidth: 4400,
				defaultWindowLevel: 1300,
				isProgressivePreview: false,
				isDisposed: false,
			},
		};
	}

	public getDescriptor(): TwoTierVolumeDescriptor {
		return {
			volumeId: this.volumeId,
			fullDimensions: {
				width: this.width,
				height: this.height,
				depth: this.depth,
			},
			fullSpacingMm: { ...this.spacingMm },
			tier0Stride: this.tier0Stride,
			tier0Bytes: this.tier0Data.byteLength,
			opfsBacked: this.opfsHandle !== null,
		};
	}

	public dispose(): void {
		activeOpfsStores.delete(this);
		if (this.opfsHandle) {
			try {
				this.opfsHandle.flush();
				this.opfsHandle.close();
			} catch (closeErr: unknown) {
				clientLogger.warn("[StreamingTwoTierVolumeStore] OPFS handle close failed", closeErr, {
					module: "StreamingTwoTierVolumeStore",
				});
			}
			this.opfsHandle = null;
		}
		this.ramSlices.clear();
		this.ramSlicesBytes = 0;
	}
}
