import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { type DsdAnalysisData } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import { enqueueOfflineMutation } from "../../../services/offline/storage/syncQueue/idbBatchOperations";
import {
	fetchPatientPhotoProtocolApi,
	savePatientPhotoProtocolApi,
} from "../../../services/photographyApi";
import type { DsdCalibrationState, DsdFacialLandmarks } from "./DsdCanvasOverlay";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface HydratedDsdState {
	readonly landmarks?: Partial<DsdFacialLandmarks> | undefined;
	readonly calibration?: Partial<DsdCalibrationState> | undefined;
	readonly photoUrl?: string | undefined;
}

function isValidPoint(val: unknown): val is { x: number; y: number } {
	return (
		isPlainRecord(val) &&
		typeof val.x === "number" &&
		Number.isFinite(val.x) &&
		typeof val.y === "number" &&
		Number.isFinite(val.y)
	);
}

function extractLandmarksRecord(raw: unknown): Partial<DsdFacialLandmarks> | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const out: Partial<DsdFacialLandmarks> = {};
	let count = 0;
	const assignPoint = (
		key:
			| "leftPupil"
			| "rightPupil"
			| "midlineTop"
			| "midlineBottom"
			| "commissureLeft"
			| "commissureRight"
			| "smileArcCenter"
			| "incisalCenter"
			| "teethArchOrigin",
	) => {
		const pt = raw[key];
		if (isValidPoint(pt)) {
			out[key] = { x: pt.x, y: pt.y };
			count += 1;
		}
	};
	assignPoint("leftPupil");
	assignPoint("rightPupil");
	assignPoint("midlineTop");
	assignPoint("midlineBottom");
	assignPoint("commissureLeft");
	assignPoint("commissureRight");
	assignPoint("smileArcCenter");
	assignPoint("incisalCenter");
	assignPoint("teethArchOrigin");
	if (typeof raw.teethArchWidth === "number" && Number.isFinite(raw.teethArchWidth)) {
		out.teethArchWidth = raw.teethArchWidth;
	}
	if (typeof raw.teethArchHeight === "number" && Number.isFinite(raw.teethArchHeight)) {
		out.teethArchHeight = raw.teethArchHeight;
	}
	return count > 0 ? out : undefined;
}

function extractCalibrationRecord(raw: unknown): Partial<DsdCalibrationState> | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const p1 = raw.calibP1 ?? raw.p1;
	const p2 = raw.calibP2 ?? raw.p2;
	if (!isValidPoint(p1) || !isValidPoint(p2)) return undefined;
	const knownMm =
		typeof raw.knownMm === "number" && Number.isFinite(raw.knownMm) && raw.knownMm > 0
			? raw.knownMm
			: 10;
	return { p1, p2, knownMm };
}

export async function loadDsdLandmarksFromServer(
	patientId: string,
	slotId: string,
	signal?: AbortSignal,
): Promise<HydratedDsdState | null> {
	if (!patientId || !UUID_REGEX.test(patientId)) {
		return null;
	}
	try {
		const protocol = await fetchPatientPhotoProtocolApi(
			patientId,
			signal ? { signal } : undefined,
		);
		if (!protocol) return null;
		const slots = isPlainRecord(protocol.slots) ? protocol.slots : null;
		if (!slots) return null;

		const targetSlot = isPlainRecord(slots[slotId])
			? slots[slotId]
			: isPlainRecord(slots.smile_front)
				? slots.smile_front
				: null;
		if (!targetSlot) return null;

		const landmarks = extractLandmarksRecord(targetSlot.landmarks);
		const calibration = extractCalibrationRecord(targetSlot.landmarks);
		const photoUrl =
			typeof targetSlot.imageUrl === "string" &&
			targetSlot.imageUrl.trim() &&
			!targetSlot.imageUrl.startsWith("blob:")
				? targetSlot.imageUrl.trim()
				: undefined;

		return {
			...(landmarks ? { landmarks } : {}),
			...(calibration ? { calibration } : {}),
			...(photoUrl ? { photoUrl } : {}),
		};
	} catch (err: unknown) {
		if (err instanceof DOMException && err.name === "AbortError") {
			return null;
		}
		clientLogger.warn("[DsdServerSync] Failed to load DSD landmarks from server", err, {
			module: "DsdServerSync",
		});
		return null;
	}
}

export interface PersistDsdDraftParams {
	readonly patientId: string;
	readonly slotId: string;
	readonly photoUrl?: string | null | undefined;
	readonly landmarks: DsdFacialLandmarks;
	readonly calibration: DsdCalibrationState;
	readonly dsdAnalysis?: DsdAnalysisData | undefined;
	readonly notes?: string | undefined;
}

export async function persistDsdLandmarksToServerOrOutbox(
	params: PersistDsdDraftParams,
): Promise<{ readonly mode: "server" | "outbox" | "skipped" }> {
	const { patientId, slotId, photoUrl, landmarks, calibration, dsdAnalysis, notes } = params;
	if (!patientId || !UUID_REGEX.test(patientId)) {
		return { mode: "skipped" };
	}

	const endpoint = `/api/patients/${encodeURIComponent(patientId)}/photo-protocol`;
	const safeImageUrl =
		typeof photoUrl === "string" && photoUrl.trim() && !photoUrl.startsWith("blob:")
			? photoUrl.trim()
			: undefined;

	const serializedLandmarks: Record<string, { x: number; y: number }> = {
		leftPupil: landmarks.leftPupil,
		rightPupil: landmarks.rightPupil,
		midlineTop: landmarks.midlineTop,
		midlineBottom: landmarks.midlineBottom,
		commissureLeft: landmarks.commissureLeft,
		commissureRight: landmarks.commissureRight,
		smileArcCenter: landmarks.smileArcCenter,
		incisalCenter: landmarks.incisalCenter,
		teethArchOrigin: landmarks.teethArchOrigin,
		calibP1: calibration.p1,
		calibP2: calibration.p2,
	};

	const slotPayload: Record<string, unknown> = {
		slotId,
		stage: "before",
		landmarks: serializedLandmarks,
		...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
		...(dsdAnalysis ? { dsdAnalysis } : {}),
	};

	const bodyPayload: Record<string, unknown> = {
		presetId: "dsd_aesthetic_protocol",
		slots: { [slotId]: slotPayload },
		stage: "before",
		...(notes ? { notes } : {}),
		...(dsdAnalysis ? { dsdAnalysis } : {}),
	};

	const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
	if (isOffline) {
		await enqueueOfflineMutation({
			entityType: "PATIENT_DRAFT",
			entityId: patientId,
			action: "update",
			endpoint,
			organizationId: resolveActiveOfflineOrgScope(),
			payload: bodyPayload,
		});
		return { mode: "outbox" };
	}

	try {
		await savePatientPhotoProtocolApi(patientId, bodyPayload);
		return { mode: "server" };
	} catch (err: unknown) {
		clientLogger.warn("[DsdServerSync] Network failure saving DSD landmarks, saved to outbox", err, {
			module: "DsdServerSync",
		});
		await enqueueOfflineMutation({
			entityType: "PATIENT_DRAFT",
			entityId: patientId,
			action: "update",
			endpoint,
			organizationId: resolveActiveOfflineOrgScope(),
			payload: bodyPayload,
		});
		return { mode: "outbox" };
	}
}
