import { useCallback, useEffect, useState } from "react";
import { showToast } from "../../components/GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import type { ImagingStudy } from "./imagingViewTypes";

interface UseImagingDicomwebParams {
	selectedImagingStudy: ImagingStudy | null;
	activePatientId?: string | null | undefined;
	authHeaders: Record<string, string>;
	localImageIds: string[];
	setLocalImageIds: (ids: string[]) => void;
}

function readDicomTagFirstString(item: unknown, tag: string): string | undefined {
	if (!isPlainRecord(item)) return undefined;
	const tagObj = item[tag];
	if (!isPlainRecord(tagObj)) return undefined;
	const values = tagObj.Value;
	if (!Array.isArray(values) || values.length === 0) return undefined;
	return typeof values[0] === "string" ? values[0] : undefined;
}

export function useImagingDicomweb({
	selectedImagingStudy,
	activePatientId,
	authHeaders,
	localImageIds,
	setLocalImageIds,
}: UseImagingDicomwebParams) {
	const [isDicomwebLoading, setIsDicomwebLoading] = useState(false);
	const [dicomwebLoadProgress, setDicomwebLoadProgress] = useState<string | null>(null);

	const handleLoadFromDicomweb = useCallback(async (options?: { silentOnError?: boolean }) => {
		if (!selectedImagingStudy) return;
		setIsDicomwebLoading(true);
		setDicomwebLoadProgress("Подключение к DICOMweb WADO-RS...");
		try {
			const apiBase = (typeof import.meta !== "undefined" && import.meta.env && typeof import.meta.env.VITE_API_URL === "string"
				? import.meta.env.VITE_API_URL
				: "").replace(/\/+$/, "");
			let studyUid = (selectedImagingStudy.dicomStudyUid ?? selectedImagingStudy.studyInstanceUid ?? selectedImagingStudy.studyUid) ?? undefined;
			let seriesUid = (selectedImagingStudy.dicomSeriesUid ?? selectedImagingStudy.seriesInstanceUid ?? selectedImagingStudy.seriesUid) ?? undefined;

			if (!studyUid) {
				const qidoUrl = `${apiBase}/api/dicomweb/studies${activePatientId ? `?PatientID=${encodeURIComponent(activePatientId)}` : ""}`;
				const qidoRes = await fetch(qidoUrl, { headers: { Accept: "application/dicom+json", ...authHeaders } });
				if (qidoRes.ok) {
					const studies: unknown = unwrapApiEnvelope(await qidoRes.json());
					if (Array.isArray(studies) && studies.length > 0) studyUid = readDicomTagFirstString(studies[0], "0020000D");
				} else {
					clientLogger.warn("[useImagingDicomweb] QIDO studies lookup returned non-OK", {
						status: qidoRes.status,
						module: "useImagingDicomweb",
					});
				}
			}
			if (!studyUid) {
				if (!options?.silentOnError) {
					showToast(
						"В DICOMweb PACS нет удаленного архива для этого снимка. Вы можете загрузить локальный файл или архив DICOM через панель ниже.",
						"info",
						5000,
					);
				}
				return;
			}

			if (!seriesUid) {
				const seriesRes = await fetch(`${apiBase}/api/dicomweb/studies/${encodeURIComponent(studyUid)}/series`, {
					headers: { Accept: "application/dicom+json", ...authHeaders },
				});
				if (seriesRes.ok) {
					const seriesList: unknown = unwrapApiEnvelope(await seriesRes.json());
					if (Array.isArray(seriesList) && seriesList.length > 0) seriesUid = readDicomTagFirstString(seriesList[0], "0020000E");
				} else {
					clientLogger.warn("[useImagingDicomweb] Series lookup returned non-OK", {
						status: seriesRes.status,
						module: "useImagingDicomweb",
					});
				}
			}
			if (!seriesUid) throw new Error("Не найдена серия снимков в исследовании PACS.");

			setDicomwebLoadProgress("Загрузка метаданных серии WADO-RS...");
			const metaRes = await fetch(`${apiBase}/api/dicomweb/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/metadata`, {
				headers: { Accept: "application/dicom+json", ...authHeaders },
			});
			if (!metaRes.ok) throw new Error(`Ошибка загрузки метаданных серии: HTTP ${metaRes.status}`);
			const metaJson: unknown = unwrapApiEnvelope(await metaRes.json());
			if (!Array.isArray(metaJson) || metaJson.length === 0) throw new Error("В серии DICOMweb не найдено кадров.");

			const wadoImageIds: string[] = [];
			for (const item of metaJson) {
				const sopUid = readDicomTagFirstString(item, "00080018");
				if (sopUid) {
					const wadoUrl = `${apiBase}/api/dicomweb/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/instances/${encodeURIComponent(sopUid)}`;
					wadoImageIds.push(`wadouri:${wadoUrl}`);
				}
			}
			if (wadoImageIds.length === 0) throw new Error("Не удалось сформировать адреса WADO-RS для кадров серии.");

			setLocalImageIds(wadoImageIds);
			showToast(`Загружено ${wadoImageIds.length} срезов из DICOMweb PACS`, "success");
		} catch (err: unknown) {
			clientLogger.warn("[useImagingDicomweb] Error loading from DICOMweb", err, {
				module: "useImagingDicomweb",
			});
			const msg = err instanceof Error ? err.message : "Сбой загрузки из DICOMweb";
			if (!options?.silentOnError) showToast(msg, "error");
		} finally {
			setIsDicomwebLoading(false);
			setDicomwebLoadProgress(null);
		}
	}, [selectedImagingStudy, activePatientId, authHeaders, setLocalImageIds]);

	// Autoload DICOMweb WADO-RS when a CBCT study with PACS linkage is selected
	useEffect(() => {
		if (!selectedImagingStudy || selectedImagingStudy.kind !== "cbct") return;
		if (localImageIds && localImageIds.length > 0) return;
		if (isDicomwebLoading) return;
		if (selectedImagingStudy.dicomStudyUid ?? selectedImagingStudy.studyInstanceUid ?? selectedImagingStudy.studyUid ?? selectedImagingStudy.hasDicomweb) {
			handleLoadFromDicomweb({ silentOnError: true });
		}
	}, [selectedImagingStudy, localImageIds, isDicomwebLoading, handleLoadFromDicomweb]);

	return {
		isDicomwebLoading,
		dicomwebLoadProgress,
		handleLoadFromDicomweb,
	};
}
