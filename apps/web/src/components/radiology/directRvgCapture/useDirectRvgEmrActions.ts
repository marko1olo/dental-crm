import { useCallback, useState } from "react";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { SENSOR_MODELS } from "../directRvgTypes";
import type { RadiologyStudy } from "../types";
import { exportDirectRvgImageOrDicom, persistRvgScanToServer } from "../directRvgFileValidation";
import { useVisitStore } from "../../../store/visitStore";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface DirectRvgLabSendData {
	readonly study: RadiologyStudy;
	readonly toothFdi: string;
	readonly note: string;
}

export interface UseDirectRvgEmrActionsProps {
	readonly patientId: string;
	readonly patientName: string;
	readonly patientCardNumber: string;
	readonly doctorName: string;
	readonly selectedSensorModel: string;
	readonly selectedTeeth: string[];
	readonly primaryToothName: string;
	readonly initialToothFdi: string;
	readonly exposureSec: number;
	readonly calculatedDoseMicrosv: number;
	readonly capturedImage: string;
	readonly clinicalNotes: string;
	readonly canvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly onSaveToEmr?: ((study: RadiologyStudy) => void) | undefined;
	readonly onSendToLab?: ((data: DirectRvgLabSendData) => void) | undefined;
	readonly onExportDicom?: ((study: RadiologyStudy) => void) | undefined;
	readonly onClose: () => void;
}

export function useDirectRvgEmrActions({
	patientId,
	patientName,
	patientCardNumber,
	doctorName,
	selectedSensorModel,
	selectedTeeth,
	primaryToothName,
	initialToothFdi,
	exposureSec,
	calculatedDoseMicrosv,
	capturedImage,
	clinicalNotes,
	canvasRef,
	onSaveToEmr,
	onSendToLab,
	onExportDicom,
	onClose,
}: UseDirectRvgEmrActionsProps) {
	const [isSaving, setIsSaving] = useState<boolean>(false);

	const createStudyRecord = useCallback(
		(idSuffix: string): { study: RadiologyStudy; pixelSpacingMm: number } => {
			const currentSensor = SENSOR_MODELS.find((s) => s.id === selectedSensorModel);
			const pixelSpacingMm = currentSensor?.pixelSpacing || 0.035;
			const currentIso = new Date().toISOString();

			const study: RadiologyStudy = {
				id: `study-rvg-${idSuffix}-${Date.now()}`,
				patientId,
				patientName,
				medicalCardNumber: patientCardNumber,
				studyDate: currentIso.replace("T", " ").substring(0, 16),
				studyType: "intraoral_radiovisiography",
				modality: "intraoral_rvg",
				modalityLabel: "Прицельный снимок",
				anatomicalArea: `Зуб ${selectedTeeth.join(", ")} (${primaryToothName})`,
				teethFdi: selectedTeeth,
				effectiveDoseMicrosv: calculatedDoseMicrosv,
				effectiveDoseMsv: calculatedDoseMicrosv / 1000,
				imageUrl: capturedImage,
				doctorName,
				doctorSpecialty: "Врач-стоматолог терапевт-эндодонтист",
				clinicName: "ООО «Денте Стоматология»",
				status: "completed",
				diagnosisIcd10: "K04.0",
				diagnosticNotes: clinicalNotes,
				metadata: {
					kv: 65,
					ma: 7.0,
					exposureSec,
					pixelSpacingMm,
					apparatusModel: currentSensor?.name || "Vatech EzSensor HD",
					sensorType: "CMOS Active Pixel",
				},
				tags: ["Прицельный", "Медицинская карта приёма", `Зуб_${selectedTeeth.join("_")}`],
			};
			return { study, pixelSpacingMm };
		},
		[
			selectedSensorModel,
			patientId,
			patientName,
			patientCardNumber,
			selectedTeeth,
			primaryToothName,
			calculatedDoseMicrosv,
			capturedImage,
			doctorName,
			clinicalNotes,
			exposureSec,
		],
	);

	// 1-Click Action 1: Save to EMR
	const handleSaveToEmr = useCallback(async () => {
		if (!capturedImage) {
			showToast("Сначала выполните захват с датчика или загрузите снимок", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const saveResult = await persistRvgScanToServer({ patientId, capturedImage, selectedTeeth, clinicalNotes });
			if (!saveResult.success) {
				showToast(`Не удалось сохранить снимок: ${saveResult.error || "проверьте связь и повторите — кадр остался на экране"}`, "error");
				return;
			}

			const { study: studyRecord } = createStudyRecord("emr");

			if (onSaveToEmr) {
				onSaveToEmr(studyRecord);
			}

			// Automatically bind RVG scan finding to active visit diary & reactive FDI tooth formula
			try {
				const primaryToothCode = selectedTeeth[0] || initialToothFdi || "";
				const rvgDiaryStatement = selectedTeeth.length > 0
					? `[Прицельный снимок] Зуб #${selectedTeeth.join(", ")}: доза ${calculatedDoseMicrosv} мкЗв. ${clinicalNotes}`
					: `[Прицельный снимок]: доза ${calculatedDoseMicrosv} мкЗв. ${clinicalNotes}`;

				useVisitStore.getState().setVisitNoteForm((prev) => {
					const current = prev.objectiveStatus || "";
					const updated = current.trim() ? `${current.trim()}\n${rvgDiaryStatement}` : rvgDiaryStatement;
					return { ...prev, objectiveStatus: updated };
				});

				if (primaryToothCode) {
					const store = useVisitStore.getState();
					const currentState = store.visitToothStateByCode[primaryToothCode];
					if (!currentState || currentState === "idle") {
						store.setToothState(primaryToothCode, "treatment");
					}
				}
			} catch (err) {
				clientLogger.warn("[DirectRvgCaptureModal] Failed to update visit store", err, {
					module: "DirectRvgCaptureModal",
				});
			}

			try {
				emitClinicEvent("soap:apply-protocol", {
							soap: {
								objectiveStatus: `[Прицельный снимок] Зуб #${selectedTeeth.join(", ")}: доза ${calculatedDoseMicrosv} мкЗв. ${clinicalNotes}`,
							},
							immediate: true,
							mode: "smart_append",
						});
			} catch (soapErr) {
				clientLogger.warn("[DirectRvgCaptureModal] Failed to dispatch SOAP protocol event", soapErr, {
					module: "DirectRvgCaptureModal",
				});
			}

			try {
				emitClinicEvent("radiology:rvg-scan-saved", {
							study: studyRecord,
							toothFdi: selectedTeeth[0] || initialToothFdi || "",
							teethFdi: selectedTeeth,
						});
			} catch (scanEventErr) {
				clientLogger.warn("[DirectRvgCaptureModal] Failed to dispatch rvg-scan-saved event", scanEventErr, {
					module: "DirectRvgCaptureModal",
				});
			}

			showToast(`Снимок зуба ${selectedTeeth.join(", ")} сохранён в медицинскую карту ${patientCardNumber}`, "success");
			onClose();
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : String(err);
			showToast(`Не удалось сохранить снимок: ${errMsg}`, "error");
		} finally {
			setIsSaving(false);
		}
	}, [
		capturedImage,
		createStudyRecord,
		onSaveToEmr,
		patientId,
		selectedTeeth,
		clinicalNotes,
		initialToothFdi,
		calculatedDoseMicrosv,
		patientCardNumber,
		onClose,
	]);

	// 1-Click Action 2: Send to Dental Lab (ЗТЛ)
	const handleSendToLab = useCallback(() => {
		const { study: studyRecord } = createStudyRecord("lab");
		if (onSendToLab) {
			onSendToLab({
				study: studyRecord,
				toothFdi: selectedTeeth.join(", "),
				note: `Прикреплен контрольный снимок зуба ${selectedTeeth.join(", ")} для зуботехнической лаборатории`,
			});
		}
		showToast(`Снимок зуба ${selectedTeeth.join(", ")} прикреплен и отправлен в заказ ЗТЛ`, "success");
	}, [createStudyRecord, onSendToLab, selectedTeeth]);

	// 1-Click Action 2b: Send to Treatment Plan
	const handleSendToPlan = useCallback(() => {
		if (!capturedImage) {
			showToast("Сначала выполните захват с датчика или загрузите снимок", "warning");
			return;
		}
		const { study: studyRecord } = createStudyRecord("plan");
		if (onSaveToEmr) {
			onSaveToEmr(studyRecord);
		}
		showToast(`Снимок зуба #${selectedTeeth.join(", ")} прикреплен к плану лечения`, "success");
	}, [capturedImage, createStudyRecord, onSaveToEmr, selectedTeeth]);

	// 1-Click Action 3: Export DICOM (.dcm) or Genuine Image
	const handleExportDicom = useCallback(() => {
		const { study: studyRecord, pixelSpacingMm } = createStudyRecord("dcm");
		exportDirectRvgImageOrDicom({
			study: studyRecord,
			canvas: canvasRef.current,
			selectedTeeth,
			patientId,
			patientName,
			patientCardNumber,
			doctorName,
			capturedImage,
			pixelSpacingMm,
			onExportDicom,
		});
	}, [
		createStudyRecord,
		canvasRef,
		selectedTeeth,
		patientId,
		patientName,
		patientCardNumber,
		doctorName,
		capturedImage,
		onExportDicom,
	]);

	return {
		isSaving,
		handleSaveToEmr,
		handleSendToLab,
		handleSendToPlan,
		handleExportDicom,
	};
}
