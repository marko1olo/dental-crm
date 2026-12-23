import {
	createImagingStudyApi,
	uploadPatientCameraAttachmentApi,
} from "../../services/imagingApi";
import { resolveRealVisitId } from "../../lib/resolveRealVisitId";
import { useAppStore } from "../../store/appStore";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { compressCameraFile } from "./cameraCaptureCompressor";

export interface CameraCaptureParams {
	file: File;
	activePatientId: string;
	activeAppointmentId?: string | undefined;
	onStudyCreated?: ((studyId: string) => void) | undefined;
	onDashboardRefresh?: (() => void) | undefined;
}

export async function processCameraPhotoCapture({
	file,
	activePatientId,
	activeAppointmentId,
	onStudyCreated,
	onDashboardRefresh,
}: CameraCaptureParams): Promise<void> {
	let cleanupFn: (() => void) | undefined;
	try {
		const { uploadBlob, cleanup } = await compressCameraFile(file);
		cleanupFn = cleanup;

		const formData = new FormData();
		formData.append("entityType", "patient");
		formData.append("entityId", activePatientId);
		formData.append("file", uploadBlob, "chairside_camera.webp");

		let storagePath: string | undefined;
		try {
			storagePath = await uploadPatientCameraAttachmentApi(activePatientId, formData);
		} catch (err: unknown) {
			logger.warn("[cameraCapture] Attachment upload skipped in offline mode", err);
		}

		const realVisitId = resolveRealVisitId(
			useAppStore.getState().dashboard,
			activeAppointmentId
				? { id: activeAppointmentId, patientId: activePatientId }
				: null,
		);
		const created = await createImagingStudyApi({
			patientId: activePatientId,
			visitId: realVisitId,
			kind: "photo",
			title: "Снимок с камеры (кресло)",
			region: "полость рта / негатоскоп",
			sourceKind: "camera_macro",
			sourceName: "Камера устройства",
			storagePath: storagePath || undefined,
			capturedAt: new Date().toISOString(),
		});

		showToast("Снимок с камеры успешно добавлен в карту", "success", 5000);
		if (created.id && onStudyCreated) {
			onStudyCreated(created.id);
		}
		if (onDashboardRefresh) {
			onDashboardRefresh();
		}
	} catch (err) {
		logger.error("[imaging camera capture] error", err);
		showToast("Ошибка при сохранении снимка с камеры", "error", 8000);
	} finally {
		if (cleanupFn) cleanupFn();
	}
}
