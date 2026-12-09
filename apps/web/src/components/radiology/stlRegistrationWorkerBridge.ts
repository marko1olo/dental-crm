import {
	applyMat4,
	buildTriangleBVH,
	slicePlaneBVH,
	type Vec3,
} from "@dental/shared/radiology";
import {
	executeStlIcpPipeline,
	type StlIcpWorkerRequest,
	type StlIcpWorkerResponse,
} from "../../workers/cbctStlRegistrationWorker";

export interface RegisteredStlMeshOverlay {
	readonly vertices: Float32Array;
	readonly transformedTris: Float32Array;
	readonly triangleCount: number;
	readonly matrix4x4: readonly number[];
	readonly rmsErrorMm: number;
	readonly vertexSignedDistancesMm: readonly number[];
	readonly bvh: ReturnType<typeof buildTriangleBVH> | null;
}

export async function runStlIcpRegistrationInWorkerOrFallback(
	request: StlIcpWorkerRequest,
): Promise<StlIcpWorkerResponse> {
	if (typeof Worker !== "undefined" && typeof import.meta !== "undefined") {
		try {
			return await new Promise<StlIcpWorkerResponse>((resolve, reject) => {
				const worker = new Worker(
					new URL("../../workers/cbctStlRegistrationWorker.ts", import.meta.url),
					{ type: "module" },
				);
				const cleanup = () => {
					worker.terminate();
				};
				worker.onmessage = (
					ev: MessageEvent<
						| StlIcpWorkerResponse
						| { readonly ok: false; readonly message: string }
					>,
				) => {
					cleanup();
					if (ev.data.ok) resolve(ev.data);
					else reject(new Error(ev.data.message));
				};
				worker.onerror = (ev) => {
					cleanup();
					reject(new Error(ev.message || "Сбой фонового расчёта совмещения."));
				};
				worker.postMessage(request);
			});
		} catch {
			return executeStlIcpPipeline(request);
		}
	}
	return executeStlIcpPipeline(request);
}

export function buildRegisteredStlBvhOverlay(params: {
	readonly vertices: Float32Array;
	readonly matrix4x4: readonly number[];
	readonly rmsErrorMm: number;
	readonly vertexSignedDistancesMm: readonly number[];
}): RegisteredStlMeshOverlay {
	const triCount = Math.floor(params.vertices.length / 9);
	const stride = Math.max(1, Math.ceil(triCount / 32_000));
	const keptTris = Math.ceil(triCount / stride);
	const transformedTris = new Float32Array(keptTris * 9);
	const mat = [...params.matrix4x4];
	let writeIdx = 0;

	for (let t = 0; t < triCount; t += stride) {
		const o = t * 9;
		for (let k = 0; k < 3; k++) {
			const vo = o + k * 3;
			const p = applyMat4(mat, [
				params.vertices[vo] ?? 0,
				params.vertices[vo + 1] ?? 0,
				params.vertices[vo + 2] ?? 0,
			]);
			transformedTris[writeIdx++] = p[0];
			transformedTris[writeIdx++] = p[1];
			transformedTris[writeIdx++] = p[2];
		}
	}

	const finalTris =
		writeIdx === transformedTris.length
			? transformedTris
			: transformedTris.subarray(0, writeIdx);
	const bvh = finalTris.length >= 9 ? buildTriangleBVH(finalTris) : null;

	return {
		vertices: params.vertices,
		transformedTris: finalTris,
		triangleCount: triCount,
		matrix4x4: params.matrix4x4,
		rmsErrorMm: params.rmsErrorMm,
		vertexSignedDistancesMm: params.vertexSignedDistancesMm,
		bvh,
	};
}

/**
 * Slices the registered 3D STL mesh by any 2D MPR plane (axial/coronal/sagittal/oblique)
 * returning 2D polyline segments ready for crisp live contour rendering over CBCT MPR.
 */
export function sliceStlMeshOnMprPlane(params: {
	readonly overlay: RegisteredStlMeshOverlay;
	readonly planeNormal: Vec3;
	readonly planePoint: Vec3;
}): readonly { readonly a: Vec3; readonly b: Vec3 }[] {
	if (!params.overlay.bvh || params.overlay.transformedTris.length < 9) return [];
	const segs = slicePlaneBVH(
		params.overlay.transformedTris,
		params.overlay.bvh,
		params.planePoint,
		params.planeNormal,
	);
	return segs.map(([a, b]) => ({ a, b }));
}

export function mapRmsDistanceToHeatColor(absDistMm: number): string {
	if (absDistMm <= 0.3) return "#10b981";
	if (absDistMm <= 0.8) return "#f59e0b";
	return "#ef4444";
}
