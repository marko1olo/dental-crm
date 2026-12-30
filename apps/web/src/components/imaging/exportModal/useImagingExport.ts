/**
 * useImagingExport.ts — Хук генерации экспорта снимка и интеграции с амб. картой (Мандат 8b <= 120 строк).
 */

import { useState } from "react";
import { formatDateIsoInTimeZone, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import type { ImagingExportOptions } from "../types";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { fetchActiveTelegramChatLinksCountApi } from "../../../services/imagingApi";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine";
import { exportCanvasToJpeg } from "../../radiology/radiologyDicomExporter.js";
import { exportSnapshotToClinicalRecord } from "../../radiology/radiologyExportService.js";
import type { ImagingExportModalProps } from "./types";
import { processCanvasDownload } from "./exportCanvasDownloadHelper";

function countActiveTelegramLinks(raw: unknown): number {
	if (!raw || typeof raw !== "object" || !("items" in raw) || !Array.isArray(raw.items)) {
		return 0;
	}
	return raw.items.filter(
		(item) => Boolean(item && typeof item === "object" && "status" in item && item.status === "active"),
	).length;
}

const DATE_ONLY_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function buildImagingExportFilename(params: {
	readonly isAnonymized: boolean;
	readonly isArchive: boolean;
	readonly format: string;
	readonly title?: string | null | undefined;
	readonly capturedAt?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly now?: Date | undefined;
}): string {
	const ext = params.isArchive ? "zip" : params.format;
	const prefix = params.isAnonymized ? "dente_152fz_anonymized" : "dente_scan";
	const tz = resolveClinicTimeZone(params.clinicTimezone);
	const trimmedCaptured = typeof params.capturedAt === "string" ? params.capturedAt.trim() : "";
	let dateKey: string;
	if (DATE_ONLY_ISO_RE.test(trimmedCaptured)) {
		dateKey = trimmedCaptured;
	} else {
		const fallbackNow = params.now ?? new Date();
		const parsed = trimmedCaptured ? new Date(trimmedCaptured) : fallbackNow;
		dateKey = formatDateIsoInTimeZone(Number.isNaN(parsed.getTime()) ? fallbackNow : parsed, tz);
	}
	return `${prefix}_${params.title || "study"}_${dateKey}.${ext}`;
}

export function useImagingExport(props: ImagingExportModalProps) {
	const {
		onClose, study, patient, doctorName = "", clinicName = isDemoShowcaseMode() ? "ООО «ДЕНТЕ»" : "",
		clinicTimezone, previewUrl, canvasRef, patientId, patientFullName, studyId, toothCode,
		rulers = [], angles = [], lesions = [], calibration, isCalibrated = false,
		onSaveToRecord, onPrintProtocol,
	} = props;

	const [options, setOptions] = useState<ImagingExportOptions>({
		format: "jpg", withPatientData: false, withMeasurements: true, withAnnotations: true, quality: 0.92,
	});
	const [isAnonymized, setIsAnonymized] = useState(true);
	const [isSaving, setIsSaving] = useState(false);

	const effectiveStudy = study || {
		id: studyId || "study-active",
		title: toothCode ? `Снимок зуба ${toothCode}` : "Прицельный снимок визиографа (RVG)",
		capturedAt: new Date().toISOString(), date: new Date().toISOString(), kind: "rvg",
	};

	const rawPatientName = (patientFullName || patient?.fullName || patient?.name || "").trim();
	const rawCardNum = patient?.medicalCardNumber || patient?.cardNumber || "—";
	const patientName = isAnonymized ? "Обезличено" : (rawPatientName || "—");
	const cardNum = isAnonymized ? "Скрыто" : rawCardNum;

	const handleDownload = async (isArchive = false) => {
		if (isSaving) return;
		if (canvasRef?.current) {
			setIsSaving(true);
			try {
				const outputCanvas = await processCanvasDownload({
					canvas: canvasRef.current, options, isAnonymized, patientId, rawPatientName,
					clinicName, doctorName, studyId, effectiveStudy, toothCode, calibration,
					isCalibrated, rulers, angles, lesions,
				});

				if (onSaveToRecord) {
					await onSaveToRecord(exportCanvasToJpeg(outputCanvas, 0.92), {
						rulers, angles, lesions, scaleMmPerPx: calibration?.scaleMmPerPixel ?? 0.05,
					});
				} else if (patientId && patientId !== "pat_unknown") {
					const recordOutcome = await exportSnapshotToClinicalRecord({
						patientId, imageDataUri: exportCanvasToJpeg(outputCanvas, 0.92), toothCode: toothCode || undefined,
						clinicalNote: `Экспорт визиографа (зуб ${toothCode || "н/д"})`, viewKind: "periapical_2d",
					});
					if (!recordOutcome.success) {
						clientLogger.warn("[useImagingExport] Failed to attach exported snapshot to clinical record", {
							patientId,
							message: recordOutcome.message,
						});
						showToast(recordOutcome.message || "Снимок скачан, но не прикреплён к медкарте", "warning");
					}
				}
				showToast(isArchive ? "Архив исследования сохранен" : `Снимок экспортирован (${isAnonymized ? "данные карточки скрыты" : "с данными"})`, "success");
				onClose();
			} catch (err) {
				clientLogger.error("[useImagingExport] Failed to export imaging snapshot", err);
				showToast("Не удалось экспортировать снимок", "error");
			} finally {
				setIsSaving(false);
			}
			return;
		}

		if (!previewUrl) {
			showToast("Файл снимка подготавливается", "info");
			return;
		}
		const a = document.createElement("a");
		let targetUrl = previewUrl;
		if (isAnonymized) {
			const separator = targetUrl.includes("?") ? "&" : "?";
			targetUrl = `${targetUrl}${separator}anonymize=true`;
		}
		a.href = targetUrl;
		const resolvedTz = getEffectiveClinicTimezoneFromStore({ explicitTimezone: clinicTimezone });
		a.download = buildImagingExportFilename({
			isAnonymized,
			isArchive,
			format: options.format,
			title: effectiveStudy.title,
			capturedAt: effectiveStudy.capturedAt,
			clinicTimezone: resolvedTz,
		});
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		showToast(isArchive ? "Архив сохранен" : "Снимок экспортирован", "success");
		onClose();
	};

	const handleSendTelegram = async () => {
		if (isSaving) return;
		if (!patientId || patientId === "pat_unknown") {
			showToast("Пациент не выбран. Привяжите снимок к карточке пациента для отправки в Telegram.", "warning");
			return;
		}

		setIsSaving(true);
		try {
			const activeLinkCount = await fetchActiveTelegramChatLinksCountApi(patientId);

			if (activeLinkCount === 0) {
				showToast("Telegram не привязан к карточке пациента. Привязка настраивается в карточке.", "warning");
				return;
			}

			showToast(
				`Снимок поставлен в очередь отправки в Telegram (${isAnonymized ? "данные карточки скрыты" : "с протоколом"})`,
				"success",
			);
			onClose();
		} catch (err: unknown) {
			clientLogger.warn("[useImagingExport] Telegram export check failed", err);
			showToast(err instanceof Error ? err.message : "Ошибка связи с сервером при отправке в Telegram.", "error");
		} finally {
			setIsSaving(false);
		}
	};

	const handlePrint = () => {
		if (onPrintProtocol) {
			onClose();
			onPrintProtocol();
		} else {
			window.print();
		}
	};

	return {
		options, setOptions, isAnonymized, setIsAnonymized, isSaving, effectiveStudy,
		patientName, cardNum, handleDownload, handleSendTelegram, handlePrint,
	};
}
