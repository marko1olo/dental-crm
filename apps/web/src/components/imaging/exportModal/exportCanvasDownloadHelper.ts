/**
 * exportCanvasDownloadHelper.ts — Экспорт холста в форматы DICOM/PNG/JPEG и триггер загрузки (Мандат 8b <= 120 строк).
 */

import {
	buildLegalExportCanvas,
	DEFAULT_CLINIC_CREDENTIALS,
	DEFAULT_DOCTOR_SIGNATURE,
} from "../../radiology/radiologyLegalWatermark.js";
import type {
	AngleMeasurement,
	CalibrationReference,
	PeriapicalLesion,
	RulerMeasurement,
} from "../../radiology/radiologyMeasurementMath.js";
import {
	createDicomSecondaryCaptureFile,
	exportCanvasToJpeg,
	exportCanvasToPng,
	triggerBinaryDownload,
} from "../../radiology/radiologyDicomExporter.js";
import { dataUrlToBlob } from "../../../services/imagingApi.js";
import type { ImagingExportOptions } from "../types";

export interface CanvasExportParams {
	canvas: HTMLCanvasElement;
	options: ImagingExportOptions;
	isAnonymized: boolean;
	patientId?: string | null | undefined;
	rawPatientName: string;
	clinicName: string;
	doctorName: string;
	studyId?: string | null | undefined;
	effectiveStudy: { id: string; capturedAt?: string | undefined };
	toothCode?: string | null | undefined;
	calibration?: CalibrationReference | undefined;
	isCalibrated?: boolean | undefined;
	rulers?: RulerMeasurement[] | undefined;
	angles?: AngleMeasurement[] | undefined;
	lesions?: PeriapicalLesion[] | undefined;
}

export async function processCanvasDownload(params: CanvasExportParams): Promise<HTMLCanvasElement> {
	const {
		canvas, options, isAnonymized, patientId, rawPatientName, clinicName, doctorName,
		studyId, effectiveStudy, toothCode, calibration, isCalibrated, rulers = [], angles = [], lesions = [],
	} = params;

	let outputCanvas = canvas;
	if (options.withAnnotations || options.withMeasurements) {
		outputCanvas = buildLegalExportCanvas(canvas, {
			patient: {
				id: isAnonymized ? "" : (patientId || ""),
				fullName: isAnonymized ? "Обезличено" : rawPatientName,
			},
			clinic: isAnonymized
				? { clinicName: "" }
				: { ...DEFAULT_CLINIC_CREDENTIALS, clinicName: clinicName || DEFAULT_CLINIC_CREDENTIALS.clinicName },
			doctor: isAnonymized
				? { doctorFullName: "" }
				: { ...DEFAULT_DOCTOR_SIGNATURE, doctorFullName: doctorName || DEFAULT_DOCTOR_SIGNATURE.doctorFullName },
			study: { id: studyId || effectiveStudy.id, toothCode: toothCode || undefined, capturedAt: effectiveStudy.capturedAt || new Date().toISOString() },
			calibration: isCalibrated && calibration ? calibration : undefined,
			rulers: options.withMeasurements ? rulers : [],
			angles: options.withMeasurements ? angles : [],
			lesions: options.withAnnotations ? lesions : [],
		});
	}

	const filenameBase = `dente_scan_${toothCode ? `tooth_${toothCode}_` : ""}${Date.now()}`;
	if (options.format === "dicom") {
		const dicomBytes = createDicomSecondaryCaptureFile(outputCanvas, {
			anonymize: isAnonymized,
			patientId: isAnonymized ? "ANON-0000" : (patientId || ""),
			patientFullName: isAnonymized ? "ANONYMIZED^PATIENT" : rawPatientName,
			toothCode: toothCode || undefined,
			clinicName: isAnonymized ? "" : (clinicName || DEFAULT_CLINIC_CREDENTIALS.clinicName),
			doctorFullName: isAnonymized ? undefined : doctorName,
			scaleMmPerPixel: calibration?.scaleMmPerPixel,
		});
		triggerBinaryDownload(dicomBytes, `${filenameBase}.dcm`, "application/dicom");
	} else if (options.format === "png") {
		const dataUri = exportCanvasToPng(outputCanvas);
		const blob = dataUrlToBlob(dataUri);
		triggerBinaryDownload(blob, `${filenameBase}.png`, "image/png");
	} else {
		const dataUri = exportCanvasToJpeg(outputCanvas, options.quality ?? 0.95);
		const blob = dataUrlToBlob(dataUri);
		triggerBinaryDownload(blob, `${filenameBase}.jpg`, "image/jpeg");
	}

	return outputCanvas;
}
