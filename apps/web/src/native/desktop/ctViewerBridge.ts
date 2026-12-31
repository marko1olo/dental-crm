/**
 * DENTE CRM — Desktop Windows (.EXE) 3D CT / CBCT Viewer Bridge (Facade)
 * Standards: DICOM Part 3, Mandate 8b (<= 120 lines).
 */

import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { logger } from "../../utils/logger";
import { getDesktopNativeApi } from "./platformDetection";
import type { LaunchCtViewerParams, LaunchCtViewerResult } from "./types";
import { openCbctPopoutWindow } from "./ctPopoutWindow";

export { scanDownloadsForCt, detectInstalledCtViewers, detectExternalCtViewers } from "./ctInstalledDetection";
export { openCbctPopoutWindow, openInNewWindow } from "./ctPopoutWindow";

function parseLaunchViewerResponse(raw: unknown): {
	success: boolean;
	viewerName?: string;
	error?: string;
	canFallbackToInternalStudio?: boolean;
} | null {
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped)) return null;
	const success = typeof unwrapped.success === "boolean" ? unwrapped.success : false;
	const viewerName = typeof unwrapped.viewerName === "string" ? unwrapped.viewerName : undefined;
	const error = typeof unwrapped.error === "string" ? unwrapped.error : undefined;
	const canFallbackToInternalStudio =
		typeof unwrapped.canFallbackToInternalStudio === "boolean"
			? unwrapped.canFallbackToInternalStudio
			: undefined;
	return {
		success,
		...(viewerName !== undefined ? { viewerName } : {}),
		...(error !== undefined ? { error } : {}),
		...(canFallbackToInternalStudio !== undefined ? { canFallbackToInternalStudio } : {}),
	};
}

/**
 * Safely launches external CT / DICOM viewer process (Picasso, Ez3D, Romexis, OnDemand3D, Sidexis, 3Shape)
 * or opens internal 3D CBCT studio.
 */
export async function launchExternalCtViewer(params: LaunchCtViewerParams): Promise<LaunchCtViewerResult> {
	const api = getDesktopNativeApi();
	if (api?.launchExternalCtViewer) {
		try {
			return await api.launchExternalCtViewer(params);
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : "Сбой запуска просмотрщика КТ";
			logger.warn("[desktopBridge] launchExternalCtViewer failed:", err);
			return { success: false, error: message, canFallbackToInternalStudio: true };
		}
	}

	if (params.viewerId === "dente-cbct-studio" || params.exePath === "internal://cbct-studio" || !params.viewerId) {
		const popoutParams: Parameters<typeof openCbctPopoutWindow>[0] = {};
		if (params.studyPath) {
			popoutParams.url = `/cbct-studio?studyId=${encodeURIComponent(params.studyPath)}`;
			popoutParams.studyId = params.studyPath;
		}
		const popout = await openCbctPopoutWindow(popoutParams);
		const result: LaunchCtViewerResult = {
			success: popout.success,
			viewerName: "3D-студия КЛКТ (веб)",
		};
		if (popout.windowId !== undefined) result.windowId = popout.windowId;
		if (popout.error !== undefined) result.error = popout.error;
		return result;
	}

	if (typeof window !== "undefined") {
		try {
			const res = await fetch("/api/imaging/launch-external-viewer", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify(params),
			});
			if (res.ok) {
				const parsed = parseLaunchViewerResponse(unwrapApiEnvelope(await res.json()));
				if (parsed?.success) {
					return { success: true, viewerName: parsed.viewerName || "Нативный просмотрщик КТ" };
				}
				return {
					success: false,
					error: parsed?.error || "Просмотрщик КТ не найден на этом компьютере",
					canFallbackToInternalStudio: true,
				};
			}
			if (res.status === 401 || res.status === 403) {
				return {
					success: false,
					error:
						res.status === 401
							? "Войдите в аккаунт сотрудника, чтобы запустить внешний просмотрщик КТ."
							: "Недостаточно прав для запуска внешнего просмотрщика КТ.",
					canFallbackToInternalStudio: true,
				};
			}
			logger.warn("[ctViewerBridge] launch-external-viewer HTTP error:", res.status);
		} catch (err: unknown) {
			logger.warn("[ctViewerBridge] Backend launch-external-viewer request failed (offline/unreachable):", err);
		}
	}

	return {
		success: false,
		error: "Для прямого запуска установленного просмотрщика используйте приложение DENTE Desktop (.EXE) на Windows.",
		canFallbackToInternalStudio: true,
	};
}

/** Open CT scan in external standalone viewer app (legacy wrapper). */
export async function openInExternalViewer(params: {
	viewerId: string;
	filePath?: string | undefined;
	archivePath?: string | undefined;
}): Promise<{ success: boolean; error?: string | undefined; canFallbackToInternalStudio?: boolean | undefined }> {
	const launchParams: LaunchCtViewerParams = { viewerId: params.viewerId };
	const p = params.filePath || params.archivePath;
	if (p) launchParams.studyPath = p;
	const res = await launchExternalCtViewer(launchParams);
	const out: { success: boolean; error?: string | undefined; canFallbackToInternalStudio?: boolean | undefined } = {
		success: res.success,
	};
	if (res.error !== undefined) out.error = res.error;
	if (res.canFallbackToInternalStudio !== undefined) out.canFallbackToInternalStudio = res.canFallbackToInternalStudio;
	return out;
}
