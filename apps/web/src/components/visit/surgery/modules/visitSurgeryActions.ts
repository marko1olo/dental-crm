import { isValidUuid } from "@dental/shared";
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
import { registerImplantInstallationApi } from "../../../../services/visitApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { useVisitSurgeryState } from "./useVisitSurgeryState";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";

export interface PrintProtocolParams {
	readonly patientName: string;
	readonly doctorName: string;
	readonly currentNorm: SurgicalOperationNorm;
	readonly effectiveTooth: number | null;
	readonly protocolText: string;
	readonly implantDetails?: {
		readonly implantBrand: string;
		readonly diameterMm?: number | undefined;
		readonly lengthMm?: number | undefined;
		readonly torqueNcm?: number | undefined;
		readonly isq?: number | undefined;
		readonly capType?: "fdm" | "plug" | undefined;
		readonly sutureMaterial?: string | undefined;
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

const isStrictUuid = (val: string): boolean => val.trim() === val && isValidUuid(val);
const inFlightOrRegisteredInstallations = new Set<string>();

export function getSurgeryInstallationIdempotencyKey(
	patientId: string,
	toothNumber: number,
	visitId?: string | null,
): string {
	const cleanVisit = visitId && visitId.trim() ? visitId.trim() : "session";
	return `idemp-surg-inst-${patientId}-${toothNumber}-${cleanVisit}`;
}

export function createSurgeryDeductionAttemptKey(
	patientId: string | undefined,
	normId: string,
	toothNumber: number | null | undefined,
	attemptSeed: string,
): string {
	const cleanPatient = patientId?.trim() || "anon";
	const cleanTooth =
		typeof toothNumber === "number" && Number.isInteger(toothNumber) && toothNumber > 0
			? String(toothNumber)
			: "none";
	const cleanSeed = attemptSeed.trim() || "attempt";
	return `surg-deduct-${cleanPatient}-${normId}-${cleanTooth}-${cleanSeed}`;
}

interface ImplantRegistrationPayload {
	readonly patientId: string;
	readonly toothNumberFdi: number;
	readonly implantBrand: string;
	readonly implantDiameterMm: number;
	readonly implantLengthMm: number;
	readonly finalInsertionTorqueNcm: number;
	readonly baselineIsqMesiodistal?: number | undefined;
	readonly baselineIsqBuccolingual?: number | undefined;
	readonly sutureMaterial?: string | undefined;
	readonly visitId?: string | undefined;
	readonly notes?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}

function buildVerifiedImplantPayload(params: {
	readonly patientId: string;
	readonly toothNumberFdi: number;
	readonly implantBrand?: string | undefined;
	readonly implantDiameter?: number | undefined;
	readonly implantLength?: number | undefined;
	readonly implantTorque?: number | undefined;
	readonly implantIsq?: number | undefined;
	readonly implantSuture?: string | undefined;
	readonly visitId?: string | undefined;
	readonly notes?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}): ImplantRegistrationPayload | null {
	const brand = params.implantBrand?.trim() ?? "";
	const diameterMm = typeof params.implantDiameter === "number" && Number.isFinite(params.implantDiameter) && params.implantDiameter > 0
		? params.implantDiameter
		: 0;
	const lengthMm = typeof params.implantLength === "number" && Number.isFinite(params.implantLength) && params.implantLength > 0
		? params.implantLength
		: 0;
	const torqueNcm = typeof params.implantTorque === "number" && Number.isFinite(params.implantTorque) && params.implantTorque > 0
		? params.implantTorque
		: 0;
	if (!brand || diameterMm <= 0 || lengthMm <= 0 || torqueNcm <= 0) {
		return null;
	}
	const validIsq =
		typeof params.implantIsq === "number" && Number.isFinite(params.implantIsq) && params.implantIsq > 0
			? params.implantIsq
			: undefined;
	const cleanSuture = params.implantSuture?.trim() || undefined;
	return {
		patientId: params.patientId,
		toothNumberFdi: params.toothNumberFdi,
		implantBrand: brand,
		implantDiameterMm: diameterMm,
		implantLengthMm: lengthMm,
		finalInsertionTorqueNcm: torqueNcm,
		...(validIsq !== undefined
			? {
					baselineIsqMesiodistal: validIsq,
					baselineIsqBuccolingual: validIsq,
				}
			: {}),
		...(cleanSuture ? { sutureMaterial: cleanSuture } : {}),
		...(params.visitId ? { visitId: params.visitId } : {}),
		...(params.notes !== undefined ? { notes: params.notes } : {}),
		...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
	};
}

async function registerImplantInstallationOnce(payload: ImplantRegistrationPayload): Promise<boolean> {
	const idempKey =
		payload.idempotencyKey ||
		getSurgeryInstallationIdempotencyKey(payload.patientId, payload.toothNumberFdi, payload.visitId);

	if (inFlightOrRegisteredInstallations.has(idempKey)) {
		return true;
	}
	inFlightOrRegisteredInstallations.add(idempKey);

	try {
		await registerImplantInstallationApi(
			{
				...payload,
				idempotencyKey: idempKey,
			},
			{ idempotencyKey: idempKey },
		);
		return true;
	} catch (err) {
		inFlightOrRegisteredInstallations.delete(idempKey);
		clientLogger.warn("Non-blocking installation registration error", err, { module: "visitSurgeryActions" });
		showToast("Протокол записан в карту, но возникла ошибка регистрации имплантата", "warning", 4000);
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

	// Клиническая цепочка данных (Мандат 8e / 8bi): регистрация имплантата только при реально заполненных параметрах
	if (options?.isImplant && options.patientId && isStrictUuid(options.patientId)) {
		if (options.effectiveTooth === undefined) {
			showToast("Протокол внесён в карту. Укажите номер зуба, чтобы зарегистрировать имплантат.", "warning", 4000);
			return;
		}
		const verifiedPayload = buildVerifiedImplantPayload({
			patientId: options.patientId,
			toothNumberFdi: options.effectiveTooth,
			implantBrand: options.implantBrand,
			implantDiameter: options.implantDiameter,
			implantLength: options.implantLength,
			implantTorque: options.implantTorque,
			implantIsq: options.implantIsq,
			implantSuture: options.implantSuture,
			visitId: options.visitId,
			notes: protocolText,
			idempotencyKey: options.idempotencyKey,
		});
		if (!verifiedPayload) {
			showToast("Протокол внесён в карту. Укажите систему, диаметр, длину и торк, чтобы зарегистрировать имплантат.", "warning", 4000);
			return;
		}
		void registerImplantInstallationOnce(verifiedPayload).then((registered) => {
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
		toothNumber: params.effectiveTooth ?? undefined,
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
		const cleanBrand = s.implantBrand?.trim() || "";
		const cleanSuture = s.implantSuture?.trim() || undefined;
		const implantDetails =
			s.selectedNormId === "surgery_implant_standard" && cleanBrand
				? {
						implantBrand: cleanBrand,
						...(s.implantDiameter > 0 ? { diameterMm: s.implantDiameter } : {}),
						...(s.implantLength > 0 ? { lengthMm: s.implantLength } : {}),
						...(s.implantTorque > 0 ? { torqueNcm: s.implantTorque } : {}),
						...(s.implantIsq > 0 ? { isq: s.implantIsq } : {}),
						...(s.implantCap ? { capType: s.implantCap } : {}),
						...(cleanSuture ? { sutureMaterial: cleanSuture } : {}),
					}
				: undefined;
		return executePrintProtocol({
			patientName: second || "",
			doctorName: third || "",
			currentNorm: s.currentNorm,
			effectiveTooth: s.effectiveTooth,
			protocolText: s.protocolText || "",
			implantDetails,
		});
	}
	return executePrintProtocol(first as PrintProtocolParams);
}

export function executePrintIds(patientName: string, doctorName: string, normTitle: string, effectiveTooth: number | null) {
	printSurgicalPackage({
		patient: { fullName: patientName },
		clinic: null,
		doctorFullName: doctorName,
		operationDetails: {
			operationType: normTitle,
			...(effectiveTooth !== null ? { toothNumber: effectiveTooth } : {}),
		},
	});
	showToast("Хирургический комплект ИДС отправлен на печать", "info");
}

export interface ExecuteQuickDeductParams {
	readonly currentNorm: SurgicalOperationNorm;
	readonly hasWarehouseDelay: boolean;
	readonly effectiveTooth: number | null;
	readonly implantBrand?: string | undefined;
	readonly implantSuture?: string | undefined;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly implantDiameter?: number | undefined;
	readonly implantLength?: number | undefined;
	readonly implantTorque?: number | undefined;
	readonly implantIsq?: number | undefined;
	readonly implantCap?: "fdm" | "plug" | undefined;
	readonly idempotencyKey?: string | undefined;
}

export async function executeQuickDeduct(params: ExecuteQuickDeductParams): Promise<boolean> {
	try {
		const isImplant =
			params.currentNorm.category === "implant" ||
			params.currentNorm.id === "surgery_implant_standard";

		// Клиническая цепочка данных (Мандат 8e / 8bi): регистрируем имплантат только при заполненных параметрах
		if (
			isImplant &&
			params.effectiveTooth !== null &&
			params.patientId &&
			isStrictUuid(params.patientId)
		) {
			const verifiedPayload = buildVerifiedImplantPayload({
				patientId: params.patientId,
				toothNumberFdi: params.effectiveTooth,
				implantBrand: params.implantBrand,
				implantDiameter: params.implantDiameter,
				implantLength: params.implantLength,
				implantTorque: params.implantTorque,
				implantIsq: params.implantIsq,
				implantSuture: params.implantSuture,
				visitId: params.visitId,
			});
			if (verifiedPayload) {
				void registerImplantInstallationOnce(verifiedPayload);
			}
		}

		const result = await quickDeductSurgicalMaterials({
			materials: params.currentNorm.requiredMaterials,
			hasWarehouseDelay: params.hasWarehouseDelay,
			operationTitle: params.currentNorm.title,
			category: params.currentNorm.category,
			protocolId: params.currentNorm.id,
			...(params.effectiveTooth !== null ? { toothNumber: params.effectiveTooth } : {}),
			...(params.visitId ? { visitId: params.visitId } : {}),
			...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
			...(isImplant && params.implantSuture?.trim() ? { sutureMaterial: params.implantSuture.trim() } : {}),
			...(isImplant && params.implantBrand?.trim() ? { implantBrand: params.implantBrand.trim() } : {}),
		});
		if (!result.success) {
			showToast(result.messageRu, "error", 4500);
			return false;
		}
		showToast(result.messageRu, result.isOverdraft ? "info" : "success");
		return true;
	} catch (err) {
		clientLogger.error("Failed to deduct surgery materials", err, { module: "visitSurgeryActions" });
		showToast("Не удалось списать материалы — операцию можно продолжать. Повторите позже.", "error", 4500);
		return false;
	}
}
