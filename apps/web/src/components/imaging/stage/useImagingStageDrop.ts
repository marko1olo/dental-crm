/**
 * useImagingStageDrop.ts — Хук перетаскивания и загрузки снимков в пустую область
 * Mandate 8b: строго <= 120 строк.
 */

import { useState } from "react";
import { resolveRealVisitId } from "../../../lib/resolveRealVisitId.js";
import { useAppStore } from "../../../store/appStore.js";
import { uploadImagingScanFile } from "../imagingUploadService.js";
import { showToast } from "../../GlobalToast.js";
import type { ImagingStudy } from "../types.js";

interface Options {
	activePatient?: { id?: string | number | undefined; [key: string]: unknown } | null | undefined;
	activeAppointment?: { id?: string | number | undefined; [key: string]: unknown } | null | undefined;
	onStudyUploaded?: ((study: ImagingStudy) => void) | undefined;
}

export function useImagingStageDrop({ activePatient, activeAppointment, onStudyUploaded }: Options) {
	const [isDragging, setIsDragging] = useState(false);
	const [isUploading, setIsUploading] = useState(false);
	const [uploadStatus, setUploadStatus] = useState<string | null>(null);

	const handleDrop = async (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setIsDragging(false);

		const files = Array.from(e.dataTransfer.files);
		if (files.length === 0) return;

		if (!activePatient?.id) {
			showToast("Выберите пациента перед загрузкой снимка", "warning");
			return;
		}

		setIsUploading(true);
		setUploadStatus(`Загрузка снимков (${files.length})...`);

		try {
			const realVisitId = resolveRealVisitId(
				useAppStore.getState().dashboard,
				activeAppointment
					? {
							id: activeAppointment.id !== undefined ? String(activeAppointment.id) : undefined,
							visitId:
								typeof activeAppointment.visitId === "string"
									? activeAppointment.visitId
									: undefined,
							patientId: String(activePatient.id),
						}
					: null,
			);
			for (const file of files) {
				setUploadStatus(`Загрузка «${file.name}»...`);
				const res = await uploadImagingScanFile(file, {
					patientId: String(activePatient.id),
					...(realVisitId ? { visitId: realVisitId } : {}),
				});
				if (res.success && res.study && onStudyUploaded) {
					onStudyUploaded(res.study);
				}
			}
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : "Не удалось загрузить снимок";
			showToast(`Ошибка загрузки снимка: ${message}`, "error");
		} finally {
			setIsUploading(false);
			setUploadStatus(null);
		}
	};

	return { isDragging, setIsDragging, isUploading, uploadStatus, handleDrop };
}
