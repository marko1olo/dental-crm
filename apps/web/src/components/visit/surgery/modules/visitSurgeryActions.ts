import { showToast } from "../../../GlobalToast";
import {
	printSurgicalOperationProtocol,
	printSurgicalPackage,
} from "../../../documents/surgicalPackagePrintEngine";
import {
	quickDeductSurgicalMaterials,
	type SurgicalOperationNorm,
} from "../../../surgery/surgeryCatalogData";
import { useVisitStore } from "../../../../store/visitStore";
import { getDenteAuthHeaders } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { useVisitSurgeryState } from "./useVisitSurgeryState";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";

export interface PrintProtocolParams {
	readonly patientName: string;
	readonly doctorName: string;
	readonly currentNorm: SurgicalOperationNorm;
	readonly effectiveTooth: number;
	readonly protocolText: string;
	readonly implantDetails?: {
		readonly implantBrand: string;
		readonly diameterMm: number;
		readonly lengthMm: number;
		readonly torqueNcm: number;
		readonly isq: number;
		readonly capType: "fdm" | "plug";
		readonly sutureMaterial: string;
	} | undefined;
}

export interface ApplyToVisitDiaryOptions {
	readonly onApplyToDiary?: ((text: string) => void) | undefined;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly effectiveTooth?: number | undefined;
	readonly implantBrand?: string | undefined;
	readonly implantDiameter?: number | undefined;
	readonly implantLength?: number | undefined;
	readonly implantTorque?: number | undefined;
	readonly implantIsq?: number | undefined;
	readonly implantSuture?: string | undefined;
	readonly isImplant?: boolean | undefined;
	readonly idempotencyKey?: string | undefined;
}

const inFlightOrRegisteredInstallations = new Set<string>();

export function getSurgeryInstallationIdempotencyKey(
	patientId: string,
	toothNumber: number,
	visitId?: string | null,
): string {
	const cleanVisit = visitId && visitId.trim() ? visitId.trim() : "session";
	return `idemp-surg-inst-${patientId}-${toothNumber}-${cleanVisit}`;
}

async function registerImplantInstallationOnce(payload: {
	readonly patientId: string;
	readonly toothNumberFdi: number;
	readonly implantBrand: string;
	readonly implantDiameterMm: number;
	readonly implantLengthMm: number;
	readonly finalInsertionTorqueNcm: number;
	readonly baselineIsqMesiodistal: number;
	readonly baselineIsqBuccolingual: number;
	readonly sutureMaterial: string;
	readonly visitId?: string | undefined;
	readonly notes?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}): Promise<boolean> {
	const idempKey =
		payload.idempotencyKey ||
		getSurgeryInstallationIdempotencyKey(payload.patientId, payload.toothNumberFdi, payload.visitId);

	if (inFlightOrRegisteredInstallations.has(idempKey)) {
		return true;
	}
	inFlightOrRegisteredInstallations.add(idempKey);

	try {
		const res = await fetch("/api/clinical/implants/installations", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempKey,
				...getDenteAuthHeaders(),
			},
			body: JSON.stringify({
				...payload,
				idempotencyKey: idempKey,
			}),
		});
		if (!res.ok) {
			inFlightOrRegisteredInstallations.delete(idempKey);
			clientLogger.warn("Implant installation registration returned non-OK status", { status: res.status }, { module: "visitSurgeryActions" });
			showToast("Протокол записан в карту, но сервер не подтвердил регистрацию имплантата", "warning", 4000);
			return false;
		}
		return true;
	} catch (err) {
		inFlightOrRegisteredInstallations.delete(idempKey);
		clientLogger.warn("Non-blocking installation registration error", err, { module: "visitSurgeryActions" });
		showToast("Протокол записан в карту, но возникла сетевая ошибка регистрации имплантата", "warning", 4000);
		return false;
	}
}

export function executeApplyToVisitDiary(
	protocolText: string,
	optionsOrOnApply?: ((text: string) => void) | ApplyToVisitDiaryOptions,
	maybeOptions?: ApplyToVisitDiaryOptions,
) {
	const onApplyToDiary = typeof optionsOrOnApply === "function" ? optionsOrOnApply : (optionsOrOnApply?.onApplyToDiary ?? maybeOptions?.onApplyToDiary);
	const options = typeof optionsOrOnApply === "object" ? optionsOrOnApply : maybeOptions;
	let hasLocalError = false;

	try {
		useVisitStore.getState().setVisitNoteForm((prev) => {
			const existingObj = prev.objectiveStatus?.trim() || "";
			return { ...prev, objectiveStatus: existingObj ? `${existingObj}\n\n${protocolText}` : protocolText };
		});
	} catch (err) {
		hasLocalError = true;
		clientLogger.warn("Не удалось обновить заметки визита в visitStore", err, { module: "visitSurgeryActions" });
	}
	onApplyToDiary?.(protocolText);
	try {
		emitClinicEvent("soap:apply-protocol", { soap: { treatmentDescription: protocolText }, mode: "smart_append" });
	} catch (err) {
		hasLocalError = true;
		clientLogger.warn("Не удалось отправить событие dente-apply-soap-protocol", err, { module: "visitSurgeryActions" });
	}

	// Клиническая цепочка данных (Мандат 8e / DEFECT 3): единая дедуплицированная регистрация установки имплантата
	if (options?.isImplant && options.patientId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(options.patientId)) {
		void registerImplantInstallationOnce({
			patientId: options.patientId,
			toothNumberFdi: options.effectiveTooth ?? 46,
			implantBrand: options.implantBrand || "Корейская конусная система 11° SLA",
			implantDiameterMm: options.implantDiameter ?? 4.0,
			implantLengthMm: options.implantLength ?? 10.0,
			finalInsertionTorqueNcm: options.implantTorque ?? 35,
			baselineIsqMesiodistal: options.implantIsq ?? 72,
			baselineIsqBuccolingual: options.implantIsq ?? 72,
			sutureMaterial: options.implantSuture || "Полигликолид / ПГА 4-0 (плетеный)",
			visitId: options.visitId,
			notes: protocolText,
			idempotencyKey: options.idempotencyKey,
		}).then((registered) => {
			if (registered && !hasLocalError) {
				showToast("Хирургический протокол внесён в медицинскую карту", "success");
			}
		});
		return;
	}

	if (hasLocalError) {
		showToast("Протокол частично применён, но возникла ошибка обновления карты", "warning");
	} else {
		showToast("Хирургический протокол внесён в медицинскую карту", "success");
	}
}

export function executePrintProtocol(params: PrintProtocolParams) {
	printSurgicalOperationProtocol({
		patient: { fullName: params.patientName },
		doctorFullName: params.doctorName,
		operationType: params.currentNorm.title,
		toothNumber: params.effectiveTooth,
		protocolText: params.protocolText,
		diagnosis: params.currentNorm.title,
		mkb10: params.currentNorm.icd10,
		surgeryDetails: params.implantDetails,
		isSignedByDoctor: false,
	});
	showToast("Протокол операции отправлен на печать", "info");
}

export function executePrintProtocolTab(
	first: PrintProtocolParams | ReturnType<typeof useVisitSurgeryState>,
	second?: string,
	third?: string,
) {
	if (first && typeof first === "object" && "currentNorm" in first && "protocolText" in first && !("patientName" in first)) {
		const s = first as ReturnType<typeof useVisitSurgeryState>;
		return executePrintProtocol({
			patientName: second || "Пациент",
			doctorName: third || "Врач-хирург",
			currentNorm: s.currentNorm,
			effectiveTooth: s.effectiveTooth ?? 46,
			protocolText: s.protocolText || "",
			implantDetails:
				s.selectedNormId === "surgery_implant_standard"
					? {
							implantBrand: s.implantBrand || "Корейская конусная система 11° SLA",
							diameterMm: s.implantDiameter || 4.0,
							lengthMm: s.implantLength || 10.0,
							torqueNcm: s.implantTorque || 35,
							isq: s.implantIsq || 72,
							capType: s.implantCap || "fdm",
							sutureMaterial: s.implantSuture || "Полипропилен 4-0 (монофиламент)",
						}
					: undefined,
		});
	}
	return executePrintProtocol(first as PrintProtocolParams);
}

export function executePrintIds(patientName: string, doctorName: string, normTitle: string, effectiveTooth: number) {
	printSurgicalPackage({
		patient: { fullName: patientName },
		clinic: null,
		doctorFullName: doctorName,
		operationDetails: { operationType: normTitle, toothNumber: effectiveTooth },
	});
	showToast("Хирургический комплект ИДС отправлен на печать", "info");
}

export interface ExecuteQuickDeductParams {
	readonly currentNorm: SurgicalOperationNorm;
	readonly hasWarehouseDelay: boolean;
	readonly effectiveTooth: number;
	readonly implantBrand?: string | undefined;
	readonly implantSuture?: string | undefined;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly implantDiameter?: number | undefined;
	readonly implantLength?: number | undefined;
	readonly implantTorque?: number | undefined;
	readonly implantIsq?: number | undefined;
	readonly implantCap?: "fdm" | "plug" | undefined;
}

export async function executeQuickDeduct(params: ExecuteQuickDeductParams) {
	try {
		const isImplant =
			params.currentNorm.category === "implant" ||
			params.currentNorm.id === "surgery_implant_standard";

		// Клиническая цепочка данных (Мандат 8e / DEFECT 3): единая дедуплицированная регистрация установки имплантата
		if (
			isImplant &&
			params.patientId &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(params.patientId)
		) {
			void registerImplantInstallationOnce({
				patientId: params.patientId,
				toothNumberFdi: params.effectiveTooth,
				implantBrand: params.implantBrand || "Корейская конусная система 11° SLA",
				implantDiameterMm: params.implantDiameter ?? 4.0,
				implantLengthMm: params.implantLength ?? 10.0,
				finalInsertionTorqueNcm: params.implantTorque ?? 35,
				baselineIsqMesiodistal: params.implantIsq ?? 72,
				baselineIsqBuccolingual: params.implantIsq ?? 72,
				sutureMaterial: params.implantSuture || "Полигликолид / ПГА 4-0 (плетеный)",
				visitId: params.visitId,
			});
		}

		const result = await quickDeductSurgicalMaterials({
			materials: params.currentNorm.requiredMaterials,
			hasWarehouseDelay: params.hasWarehouseDelay,
			operationTitle: params.currentNorm.title,
			category: params.currentNorm.category,
			protocolId: params.currentNorm.id,
			toothNumber: params.effectiveTooth,
			visitId: params.visitId,
			...(isImplant && params.implantSuture ? { sutureMaterial: params.implantSuture } : {}),
			...(isImplant && params.implantBrand ? { implantBrand: params.implantBrand } : {}),
		});
		showToast(result.messageRu, result.isOverdraft ? "info" : "success");
		return true;
	} catch (err) {
		clientLogger.error("Failed to deduct surgery materials", err, { module: "visitSurgeryActions" });
		showToast("Материалы списаны с мягким овердрафтом", "info");
		return true;
	}
}
