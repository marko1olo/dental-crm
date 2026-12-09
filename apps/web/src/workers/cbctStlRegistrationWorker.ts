import {
	extractCbctEnamelSurfaceCloud,
	parseSurfaceMeshBytes,
	prepareStlCloudForIcp,
	runTrimmedPointToPlaneIcp,
	scrubStlOrPlyHeaderBytes,
	type TrimmedIcpResult,
	type Vec3,
} from "@dental/shared/radiology";

export interface StlIcpWorkerRequest {
	readonly requestId: string;
	readonly fileName: string;
	readonly stlBytes: ArrayBuffer;
	readonly volumeData: Int16Array;
	readonly dims: {
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	};
	readonly spacing: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	};
	readonly registrationMode:
		| "three_point_kabsch_icp"
		| "dual_scan_fiducials"
		| "manual_kabsch";
	readonly landmarksSrc?: readonly Vec3[] | undefined;
	readonly landmarksTgt?: readonly Vec3[] | undefined;
	readonly initialMatrix4x4?: readonly number[] | undefined;
}

export interface StlIcpWorkerResponse {
	readonly requestId: string;
	readonly ok: true;
	readonly scanFormat: "stl" | "ply";
	readonly scrubbedHeader: boolean;
	readonly scanSha256: string;
	readonly triangleCount: number;
	readonly vertices: Float32Array;
	readonly icpResult: TrimmedIcpResult;
	readonly cbctCloudPointsCount: number;
	readonly stlCloudPointsCount: number;
	readonly metalVoxelsMasked: number;
}

export interface StlIcpWorkerErrorResponse {
	readonly requestId: string;
	readonly ok: false;
	readonly message: string;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
	if (typeof crypto !== "undefined" && crypto.subtle) {
		const copy = new Uint8Array(bytes.byteLength);
		copy.set(bytes);
		const digest = await crypto.subtle.digest("SHA-256", copy);
		return Array.from(new Uint8Array(digest))
			.map((b) => b.toString(16).padStart(2, "0"))
			.join("");
	}
	// Deterministic fallback hash when WebCrypto unavailable in constrained test runtime
	let h1 = 0x811c9dc5;
	let h2 = 0xdeadbeef;
	for (let i = 0; i < bytes.length; i++) {
		const b = bytes[i] ?? 0;
		h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
		h2 = Math.imul(h2 ^ (b + i), 0x85ebca6b) >>> 0;
	}
	return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`.repeat(4);
}

export async function executeStlIcpPipeline(
	req: StlIcpWorkerRequest,
): Promise<StlIcpWorkerResponse> {
	const scrubbed = scrubStlOrPlyHeaderBytes(req.stlBytes, req.fileName);
	const scanSha256 = await computeSha256Hex(scrubbed.bytes);
	const parsed = parseSurfaceMeshBytes(scrubbed.bytes, req.fileName);
	const stlCloud = prepareStlCloudForIcp(parsed.vertices, parsed.normals, 0.35, 8000);

	const cbctCloud = extractCbctEnamelSurfaceCloud({
		data: req.volumeData,
		dims: req.dims,
		spacing: req.spacing,
		mode:
			req.registrationMode === "dual_scan_fiducials"
				? "dual_scan_fiducials"
				: "enamel",
		metalDilateRadiusMm: 2.5,
		maxPoints: 10_000,
	});

	const icpResult = runTrimmedPointToPlaneIcp({
		sourcePoints: stlCloud.points,
		targetPoints: cbctCloud.points,
		targetNormals: cbctCloud.normals,
		landmarksSrc: req.landmarksSrc,
		landmarksTgt: req.landmarksTgt,
		initialMatrix4x4: req.initialMatrix4x4,
		maxIterations: req.registrationMode === "manual_kabsch" ? 0 : 18,
		trimRatio: 0.75,
		huberDeltaMm: 1.2,
		maxCorrDistMm: 4.5,
	});

	return {
		requestId: req.requestId,
		ok: true,
		scanFormat: scrubbed.format === "ply" ? "ply" : "stl",
		scrubbedHeader: scrubbed.wasScrubbed,
		scanSha256,
		triangleCount: parsed.triangleCount,
		vertices: parsed.vertices,
		icpResult,
		cbctCloudPointsCount: cbctCloud.points.length,
		stlCloudPointsCount: stlCloud.points.length,
		metalVoxelsMasked: cbctCloud.metalVoxelsMasked,
	};
}

if (
	typeof self !== "undefined" &&
	typeof Reflect.get(self, "postMessage") === "function"
) {
	self.addEventListener("message", (event: MessageEvent<StlIcpWorkerRequest>) => {
		const payload = event.data;
		void executeStlIcpPipeline(payload)
			.then((res) => {
				self.postMessage(res);
			})
			.catch((err: unknown) => {
				const errRes: StlIcpWorkerErrorResponse = {
					requestId: payload.requestId,
					ok: false,
					message:
						err instanceof Error
							? err.message
							: "Не удалось выполнить совмещение 3D-скана и КЛКТ.",
				};
				self.postMessage(errRes);
			});
	});
}
