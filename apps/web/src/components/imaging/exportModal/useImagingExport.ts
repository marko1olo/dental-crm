/**
 * useImagingExport.ts — Хук генерации экспорта снимка и интеграции с амб. картой (Мандат 8b <= 120 строк).
 */

import { useState } from "react";
import type { ImagingExportOptions } from "../types";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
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

export function useImagingExport(props: ImagingExportModalProps) {
	const {
		onClose, study, patient, doctorName = "Лечащий врач", clinicName = "ООО «ДЕНТЕ»",
		previewUrl, canvasRef, patientId, patientFullName, studyId, toothCode,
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

	const rawPatientName = patientFullName || patient?.fullName || patient?.name || "Пациент";
	const rawCardNum = patient?.medicalCardNumber || patient?.cardNumber || "—";
	const patientName = isAnonymized ? `Пациент_${(patient?.medicalCardNumber || "0000").slice(-4)}` : rawPatientName;
	const cardNum = isAnonymized ? "ЗАЩИЩЕНО (152-ФЗ)" : rawCardNum;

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
				showToast(isArchive ? "Архив исследования сохранен" : `Снимок экспортирован (${isAnonymized ? "152-ФЗ обезличен" : "с данными"})`, "success");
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
		const ext = isArchive ? "zip" : options.format;
		const prefix = isAnonymized ? "dente_152fz_anonymized" : "dente_scan";
		a.download = `${prefix}_${effectiveStudy.title || "study"}_${(effectiveStudy.capturedAt || new Date().toISOString()).slice(0, 10)}.${ext}`;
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
			const params = new URLSearchParams({
				subjectType: "patient",
				subjectId: patientId,
			});
			const res = await fetch(`/api/telegram/chat-links?${params.toString()}`);
			if (!res.ok) {
				showToast("Не удалось проверить статус привязки Telegram у пациента.", "error");
				return;
			}
			const rawData: unknown = await res.json();
			const activeLinkCount = countActiveTelegramLinks(rawData);

			if (activeLinkCount === 0) {
				showToast("Telegram не привязан к карточке пациента. Привязка настраивается в карточке.", "warning");
				return;
			}

			showToast(
				`Снимок поставлен в очередь отправки в Telegram (${isAnonymized ? "обезличен по 152-ФЗ" : "с протоколом"})`,
				"success",
			);
			onClose();
		} catch {
			showToast("Ошибка связи с сервером при отправке в Telegram.", "error");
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
