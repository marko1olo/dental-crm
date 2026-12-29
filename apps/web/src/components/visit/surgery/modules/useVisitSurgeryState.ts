import { useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import {
	getPreferredImplantBrandFromStack,
	useEffectiveMaterialStack,
} from "../../../../hooks/useEffectiveMaterialStack";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import {
	SURGICAL_OPERATION_NORMS,
	FALLBACK_SURGICAL_NORM,
	evaluateWarehouseOverdraft,
	buildStandardImplantationProtocolText,
	buildStandardExtractionProtocolText,
	type SurgicalOperationNorm,
	type StandardImplantationParams,
	type SurgicalServiceItem,
} from "../../../surgery/surgeryCatalogData";
import { useSurgerySyncDiary } from "./useSurgerySyncDiary";
import {
	createSurgeryDeductionAttemptKey,
	executeApplyToVisitDiary,
	executePrintProtocol,
	executePrintIds,
	executeQuickDeduct,
	type ApplyToVisitDiaryOptions,
} from "./visitSurgeryActions";

export interface UseVisitSurgeryStateParams {
	readonly activeTooth?: number | null | undefined;
	readonly onSelectActiveTooth?: ((tooth: number) => void) | undefined;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly onApplyToDiary?: ((protocolText: string) => void) | undefined;
	readonly onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
}

export function resolveSurgicalNormProtocolText(params: {
	readonly norm: SurgicalOperationNorm;
	readonly effectiveTooth: number | null;
	readonly implantBrand: string;
	readonly implantDiameter: number;
	readonly implantLength: number;
	readonly implantTorque: number;
	readonly implantIsq: number;
	readonly implantCap: "fdm" | "plug" | "";
	readonly implantSuture: string;
}): string {
	const {
		norm,
		effectiveTooth,
		implantBrand,
		implantDiameter,
		implantLength,
		implantTorque,
		implantIsq,
		implantCap,
		implantSuture,
	} = params;
	if (norm.id === "surgery_implant_standard") {
		return buildStandardImplantationProtocolText({
			...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}),
			...(implantBrand ? { brand: implantBrand } : {}),
			...(implantDiameter > 0 ? { diameterMm: implantDiameter } : {}),
			...(implantLength > 0 ? { lengthMm: implantLength } : {}),
			...(implantTorque > 0 ? { torqueNcm: implantTorque } : {}),
			...(implantIsq > 0 ? { isq: implantIsq } : {}),
			...(implantCap ? { capType: implantCap } : {}),
			...(implantSuture ? { sutureMaterial: implantSuture } : {}),
			postOpXray: true,
		});
	}
	if (norm.category === "extraction") {
		const complexity =
			norm.id === "surgery_extraction_complex"
				? "complex"
				: norm.id === "surgery_extraction_atypical"
					? "impacted_dystopic"
					: "simple";
		return buildStandardExtractionProtocolText({
			...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}),
			complexity,
			hemostasis: ["alvogyl", "hemostatic_sponge", "vicryl_suture", "tampon"],
			sutureMaterial: "Полигликолид / ПГА 4-0 (плетёный)",
			postOpXray: true,
		});
	}
	return norm.standardProtocolTextRu;
}

export function useVisitSurgeryState(params: UseVisitSurgeryStateParams | number = {}) {
	const normalizedParams: UseVisitSurgeryStateParams = typeof params === "number" ? { activeTooth: params } : (params ?? {});
	const {
		activeTooth = null,
		onSelectActiveTooth,
		patientId,
		visitId,
		patientName = "",
		doctorName = "",
		onApplyToDiary,
		materialStack: overrideMaterialStack,
	} = normalizedParams;
	const { stack: effectiveMaterialStack } = useEffectiveMaterialStack({
		overrideStack: overrideMaterialStack,
	});
	const clinicImplantBrand = getPreferredImplantBrandFromStack(effectiveMaterialStack);
	const clinicSuture = effectiveMaterialStack.sutures ?? "";
	const [selectedTooth, setSelectedTooth] = useState<number | null>(activeTooth ?? null);
	const [selectedNormId, setSelectedNormId] = useState<string>("surgery_implant_standard");
	const [protocolText, setProtocolText] = useState<string>("");
	const [isSterileGloveMode, setIsSterileGloveMode] = useState<boolean>(false);
	const [isImplantModalOpen, setIsImplantModalOpen] = useState<boolean>(false);
	const [hasWarehouseDelay, setHasWarehouseDelay] = useState<boolean>(false);
	const [isMaterialsDeducted, setIsMaterialsDeducted] = useState<boolean>(false);

	const [manualImplantBrand, setImplantBrand] = useState<string>("");
	const [implantDiameter, setImplantDiameter] = useState<number>(0);
	const [implantLength, setImplantLength] = useState<number>(0);
	const [implantTorque, setImplantTorque] = useState<number>(0);
	const [implantIsq, setImplantIsq] = useState<number>(0);
	const [implantCap, setImplantCap] = useState<"fdm" | "plug" | "">("");
	const [manualImplantSuture, setImplantSuture] = useState<string>("");
	const implantBrand = manualImplantBrand || clinicImplantBrand;
	const implantSuture = manualImplantSuture || clinicSuture;
	const deductAttemptRef = useRef<{ scope: string; key: string } | null>(null);

	const effectiveTooth = activeTooth ?? selectedTooth;
	useSurgerySyncDiary(protocolText);

	const handleToothSelect = (t: number) => { setSelectedTooth(t); onSelectActiveTooth?.(t); };
	const currentNorm: SurgicalOperationNorm = SURGICAL_OPERATION_NORMS.find((n) => n.id === selectedNormId) ?? SURGICAL_OPERATION_NORMS[0] ?? FALLBACK_SURGICAL_NORM;
	const overdraftStatus = evaluateWarehouseOverdraft(currentNorm.requiredMaterials, hasWarehouseDelay);

	const handleNormClick = (norm: SurgicalOperationNorm) => {
		setSelectedNormId(norm.id);
		setProtocolText(
			resolveSurgicalNormProtocolText({
				norm,
				effectiveTooth,
				implantBrand,
				implantDiameter,
				implantLength,
				implantTorque,
				implantIsq,
				implantCap,
				implantSuture,
			}),
		);
		if (norm.defaultToothFdi && !activeTooth) handleToothSelect(norm.defaultToothFdi);
		showToast(`Норма операции: «${norm.title}»`, "success");
	};

	const handleApplyStandardImplantationPreset = (overrides?: Partial<StandardImplantationParams>) => {
		setSelectedNormId("surgery_implant_standard");
		const brand = overrides?.brand ?? implantBrand;
		const dia = overrides?.diameterMm ?? implantDiameter;
		const len = overrides?.lengthMm ?? implantLength;
		const torque = overrides?.torqueNcm ?? implantTorque;
		const isq = overrides?.isq ?? implantIsq;
		const cap = overrides?.capType ?? implantCap;
		const suture = overrides?.sutureMaterial ?? implantSuture;
		if (overrides?.brand) setImplantBrand(overrides.brand);
		if (overrides?.diameterMm) setImplantDiameter(overrides.diameterMm);
		if (overrides?.lengthMm) setImplantLength(overrides.lengthMm);
		if (overrides?.torqueNcm) setImplantTorque(overrides.torqueNcm);
		if (overrides?.isq) setImplantIsq(overrides.isq);
		if (overrides?.capType) setImplantCap(overrides.capType);
		if (overrides?.sutureMaterial) setImplantSuture(overrides.sutureMaterial);

		setProtocolText(buildStandardImplantationProtocolText({
			...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}),
			...(brand ? { brand } : {}),
			...(dia > 0 ? { diameterMm: dia } : {}),
			...(len > 0 ? { lengthMm: len } : {}),
			...(torque > 0 ? { torqueNcm: torque } : {}),
			...(isq > 0 ? { isq } : {}),
			...(cap ? { capType: cap } : {}),
			...(suture ? { sutureMaterial: suture } : {}),
			postOpXray: true,
		}));
		const summaryParts = [
			brand,
			dia > 0 && len > 0 ? `Ø${dia}×${len} мм` : "",
			torque > 0 ? `${torque} Н·см` : "",
			isq > 0 ? `ISQ ${isq}` : "",
			cap === "fdm" ? "ФДМ" : cap === "plug" ? "Заглушка" : "",
			suture,
		].filter(Boolean);
		showToast(
			summaryParts.length > 0
				? `Параметры имплантации: ${summaryParts.join(", ")}`
				: "Применён стандартный шаблон имплантации",
			"success",
		);
	};

	const handleApplyToVisitDiary = () => {
		const isImplant = selectedNormId === "surgery_implant_standard" || currentNorm.category === "implant";
		const options: ApplyToVisitDiaryOptions = {
			onApplyToDiary,
			patientId,
			visitId,
			...(effectiveTooth !== null ? { effectiveTooth } : {}),
			implantBrand,
			implantDiameter,
			implantLength,
			implantTorque,
			implantIsq,
			implantSuture,
			isImplant,
		};
		return executeApplyToVisitDiary(protocolText, onApplyToDiary, options);
	};
	const handlePrintProtocol = () => executePrintProtocol({
		patientName, doctorName, currentNorm, effectiveTooth, protocolText,
		implantDetails:
			selectedNormId === "surgery_implant_standard" && implantBrand.trim()
				? {
						implantBrand: implantBrand.trim(),
						...(implantDiameter > 0 ? { diameterMm: implantDiameter } : {}),
						...(implantLength > 0 ? { lengthMm: implantLength } : {}),
						...(implantTorque > 0 ? { torqueNcm: implantTorque } : {}),
						...(implantIsq > 0 ? { isq: implantIsq } : {}),
						...(implantCap ? { capType: implantCap } : {}),
						...(implantSuture.trim() ? { sutureMaterial: implantSuture.trim() } : {}),
					}
				: undefined,
	});
	const handlePrintSurgicalIds = () => executePrintIds(patientName, doctorName, currentNorm.title, effectiveTooth);
	const handleQuickDeductWarehouseMaterials = async () => {
		const scope = `${patientId ?? ""}|${visitId ?? ""}|${currentNorm.id}|${effectiveTooth ?? ""}`;
		if (!deductAttemptRef.current || deductAttemptRef.current.scope !== scope) {
			deductAttemptRef.current = {
				scope,
				key: createSurgeryDeductionAttemptKey(
					patientId,
					currentNorm.id,
					effectiveTooth,
					generateUuidV7(),
				),
			};
		}
		const ok = await executeQuickDeduct({
			currentNorm,
			hasWarehouseDelay,
			effectiveTooth,
			patientId,
			visitId,
			idempotencyKey: deductAttemptRef.current.key,
			implantDiameter,
			implantLength,
			implantTorque,
			implantIsq,
			...(implantCap ? { implantCap } : {}),
			...(currentNorm.category === "implant" ? { implantBrand, implantSuture } : {}),
		});
		if (ok) {
			deductAttemptRef.current = null;
			setIsMaterialsDeducted(true);
		}
	};
	const handleCopy = () => {
		void copyToClinicClipboard(protocolText).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать протокол операции в буфер обмена", "error", 3500);
				return;
			}
			showToast("Протокол операции скопирован", "success");
		});
	};

	return {
		selectedTooth, setSelectedTooth, effectiveTooth, selectedNormId, currentNorm, protocolText, setProtocolText,
		isSterileGloveMode, setIsSterileGloveMode, isImplantModalOpen, setIsImplantModalOpen, hasWarehouseDelay, setHasWarehouseDelay,
		isMaterialsDeducted, setIsMaterialsDeducted, implantBrand, setImplantBrand, implantDiameter, setImplantDiameter, implantLength, setImplantLength,
		implantTorque, setImplantTorque, implantIsq, setImplantIsq, implantCap, setImplantCap, implantSuture, setImplantSuture,
		effectiveMaterialStack,
		overdraftStatus, handleToothSelect, handleNormClick, handleApplyStandardImplantationPreset, handleApplyToVisitDiary,
		handlePrintProtocol, handlePrintSurgicalIds, handleQuickDeductWarehouseMaterials, handleCopy,
		patientId, visitId,
	};
}
