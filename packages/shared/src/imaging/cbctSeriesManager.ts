/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LARGE CBCT SERIES GPU MEMORY MANAGEMENT & WEBGL TEXTURE DISPOSAL
 * Prevents VRAM exhaustion and GPU Context Lost for > 400 slice series
 * ═══════════════════════════════════════════════════════════════════════════
 */

export interface CbctSeriesVramStats {
	readonly sliceCount: number;
	readonly width: number;
	readonly height: number;
	readonly bytesPerPixel: number;
	readonly bytesPerSlice: number;
	readonly totalVramBytes: number;
	readonly totalVramMb: number;
	readonly exceedsBudget: boolean;
}

export const DEFAULT_MAX_CBCT_VRAM_BUDGET_MB = 512.0;

/**
 * Calculates accurate VRAM footprint for large CBCT series in MB.
 */
export function calculateCbctVramUsage(
	sliceCount: number,
	width = 512,
	height = 512,
	bytesPerPixel = 2, // 16-bit DICOM
	maxVramBudgetMb = DEFAULT_MAX_CBCT_VRAM_BUDGET_MB,
): CbctSeriesVramStats {
	const validSlices = Math.max(0, sliceCount);
	const validWidth = Math.max(1, width);
	const validHeight = Math.max(1, height);
	const validBpp = Math.max(1, bytesPerPixel);

	const bytesPerSlice = validWidth * validHeight * validBpp;
	const totalVramBytes = validSlices * bytesPerSlice;
	const totalVramMb = Number((totalVramBytes / (1024 * 1024)).toFixed(2));
	const exceedsBudget = totalVramMb > maxVramBudgetMb;

	return {
		sliceCount: validSlices,
		width: validWidth,
		height: validHeight,
		bytesPerPixel: validBpp,
		bytesPerSlice,
		totalVramBytes,
		totalVramMb,
		exceedsBudget,
	};
}

/**
 * Determines whether a CBCT series exceeds the specified GPU memory budget.
 */
export function isVramBudgetExceeded(
	sliceCount: number,
	width = 512,
	height = 512,
	maxVramBudgetMb = DEFAULT_MAX_CBCT_VRAM_BUDGET_MB,
	bytesPerPixel = 2,
): boolean {
	return calculateCbctVramUsage(sliceCount, width, height, bytesPerPixel, maxVramBudgetMb).exceedsBudget;
}

export interface WebGlDisposalReport {
	readonly texturesDisposed: number;
	readonly buffersDisposed: number;
	readonly programsDisposed: number;
	readonly framebuffersDisposed: number;
	readonly contextLostTriggered: boolean;
	readonly estimatedVramFreedMb: number;
	readonly failedDisposals?: number | undefined;
}

export interface WebGlRenderingContextLike {
	deleteTexture?(texture: unknown): void;
	deleteBuffer?(buffer: unknown): void;
	deleteProgram?(program: unknown): void;
	deleteFramebuffer?(framebuffer: unknown): void;
	getExtension?(name: string): unknown;
	[key: string]: unknown;
}

function isLoseContextExtension(value: unknown): value is { loseContext: () => void } {
	return (
		value !== null &&
		typeof value === "object" &&
		"loseContext" in value &&
		typeof value.loseContext === "function"
	);
}

function disposeResourceList(
	items: readonly (unknown | null | undefined)[] | undefined,
	deleter: ((item: unknown) => void) | undefined,
	onDisposalError?: (err: unknown) => void,
): { disposed: number; failed: number } {
	if (!items || typeof deleter !== "function") return { disposed: 0, failed: 0 };
	let disposed = 0;
	let failed = 0;
	for (const item of items) {
		if (!item) continue;
		try {
			deleter(item);
			disposed++;
		} catch (err: unknown) {
			failed++;
			onDisposalError?.(err);
		}
	}
	return { disposed, failed };
}

/**
 * Safely unloads and deletes an array of WebGL textures in batch from GPU VRAM.
 */
export function disposeCbctSeriesTextures(
	gl: WebGlRenderingContextLike | null | undefined,
	textures: readonly (unknown | null | undefined)[],
	width = 512,
	height = 512,
	bytesPerPixel = 2,
	onDisposalError?: (err: unknown) => void,
): { readonly texturesDisposed: number; readonly estimatedVramFreedMb: number; readonly failedDisposals?: number | undefined } {
	if (!gl || typeof gl.deleteTexture !== "function") {
		return { texturesDisposed: 0, estimatedVramFreedMb: 0 };
	}

	const { disposed: texturesDisposed, failed } = disposeResourceList(
		textures,
		(tex) => gl.deleteTexture?.(tex),
		onDisposalError,
	);

	const bytesPerSlice = width * height * bytesPerPixel;
	const vramFreedBytes = texturesDisposed * bytesPerSlice;
	const estimatedVramFreedMb = Number((vramFreedBytes / (1024 * 1024)).toFixed(2));

	return {
		texturesDisposed,
		estimatedVramFreedMb,
		...(failed > 0 ? { failedDisposals: failed } : {}),
	};
}

/**
 * Fully purges WebGL / Canvas resources (textures, buffers, shaders, framebuffers)
 * and triggers loseContext to prevent GPU memory leaks across sessions.
 */
export function disposeFullWebGlPipeline(
	gl: WebGlRenderingContextLike | null | undefined,
	resources?: {
		readonly textures?: readonly (unknown | null | undefined)[];
		readonly buffers?: readonly (unknown | null | undefined)[];
		readonly programs?: readonly (unknown | null | undefined)[];
		readonly framebuffers?: readonly (unknown | null | undefined)[];
		readonly sliceWidth?: number;
		readonly sliceHeight?: number;
		readonly bytesPerPixel?: number;
		readonly onDisposalError?: (err: unknown) => void;
	},
): WebGlDisposalReport {
	if (!gl) {
		return {
			texturesDisposed: 0,
			buffersDisposed: 0,
			programsDisposed: 0,
			framebuffersDisposed: 0,
			contextLostTriggered: false,
			estimatedVramFreedMb: 0,
		};
	}

	const texRes = disposeResourceList(
		resources?.textures,
		typeof gl.deleteTexture === "function" ? (tex) => gl.deleteTexture?.(tex) : undefined,
		resources?.onDisposalError,
	);
	const bufRes = disposeResourceList(
		resources?.buffers,
		typeof gl.deleteBuffer === "function" ? (buf) => gl.deleteBuffer?.(buf) : undefined,
		resources?.onDisposalError,
	);
	const progRes = disposeResourceList(
		resources?.programs,
		typeof gl.deleteProgram === "function" ? (prog) => gl.deleteProgram?.(prog) : undefined,
		resources?.onDisposalError,
	);
	const fbRes = disposeResourceList(
		resources?.framebuffers,
		typeof gl.deleteFramebuffer === "function" ? (fb) => gl.deleteFramebuffer?.(fb) : undefined,
		resources?.onDisposalError,
	);

	let contextLostTriggered = false;
	let contextLoseFailed = 0;
	try {
		const loseExt = gl.getExtension ? gl.getExtension("WEBGL_lose_context") : null;
		if (isLoseContextExtension(loseExt)) {
			loseExt.loseContext();
			contextLostTriggered = true;
		}
	} catch (err: unknown) {
		contextLoseFailed = 1;
		resources?.onDisposalError?.(err);
	}

	const width = resources?.sliceWidth ?? 512;
	const height = resources?.sliceHeight ?? 512;
	const bpp = resources?.bytesPerPixel ?? 2;
	const vramFreedMb = Number(
		((texRes.disposed * width * height * bpp) / (1024 * 1024)).toFixed(2),
	);
	const totalFailed = texRes.failed + bufRes.failed + progRes.failed + fbRes.failed + contextLoseFailed;

	return {
		texturesDisposed: texRes.disposed,
		buffersDisposed: bufRes.disposed,
		programsDisposed: progRes.disposed,
		framebuffersDisposed: fbRes.disposed,
		contextLostTriggered,
		estimatedVramFreedMb: vramFreedMb,
		...(totalFailed > 0 ? { failedDisposals: totalFailed } : {}),
	};
}
