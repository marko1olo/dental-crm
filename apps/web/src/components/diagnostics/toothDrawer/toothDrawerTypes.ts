import type { ToothData, ToothState } from "../../odontogram/ToothChart";

export * from "./toothExpressAnesthesiaOptions";

export interface SuggestedRecall {
	readonly cycle: string;
	readonly months: number;
	readonly label: string;
}

export function getSuggestedRecallForToothState(state: ToothState): SuggestedRecall {
	switch (state) {
		case "Healthy":
			return { cycle: "standard_prophylaxis", months: 6, label: "Профгигиена 6 мес." };
		case "Caries":
		case "Filled":
			return { cycle: "caries_high_risk", months: 6, label: "Контроль пломбы 6 мес." };
		case "Pulpitis":
		case "Periodontitis":
			return { cycle: "periodontal_maintenance", months: 3, label: "Контроль пародонта / рентген 3 мес." };
		case "Crown":
			return { cycle: "prosthetic_check", months: 6, label: "Окклюзия / коронка 6 мес." };
		case "Implant":
		case "Planned_Implant":
			return { cycle: "implant_monitoring", months: 3, label: "Остеоинтеграция 3 мес." };
		case "Missing":
		default:
			return { cycle: "standard_prophylaxis", months: 6, label: "Профосмотр 6 мес." };
	}
}

export type WarmAccordionSection =
	| "surfaces_endo"
	| "anesthesia"
	| "rvg_xray"
	| "perio"
	| "pediatric"
	| null;

export interface ToothContextDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly toothNumber: number;
	readonly toothData?: ToothData | undefined;
	readonly patient?: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly ageYears?: number | undefined;
		readonly birthDate?: string | undefined;
		readonly weightKg?: number | undefined;
		readonly hasCardioRisk?: boolean | undefined;
		readonly hasSulfiteAllergy?: boolean | undefined;
		readonly hasLidocaineAllergy?: boolean | undefined;
		readonly hasArticaineAllergy?: boolean | undefined;
		readonly hasPenicillinAllergy?: boolean | undefined;
		readonly hasLatexAllergy?: boolean | undefined;
		readonly hasNsaidAllergy?: boolean | undefined;
		readonly hasIodineAllergy?: boolean | undefined;
		readonly hasAsthma?: boolean | undefined;
		readonly isPregnant?: boolean | undefined;
		readonly notes?: string | null | undefined;
		readonly allergies?: string | readonly string[] | null | undefined;
		readonly allergyHistory?: string | readonly string[] | null | undefined;
	} | undefined;
	readonly doctorName?: string | undefined;
	readonly onUpdateTooth?: ((num: number, updates: Partial<ToothData>) => void) | undefined;
	readonly onUpdateToothStatus?: ((toothNumber: number, state: string) => void) | undefined;
	readonly onApplyAnesthesia?: ((diaryText: string) => void) | undefined;
	readonly onInsertToProtocol?: ((text: string) => void) | undefined;
	readonly onOpenFullRadiology?: ((toothNumber: number) => void) | undefined;
	readonly onOpenFamilyBilling?: (() => void) | undefined;
	readonly onOpenParentMemo?: (() => void) | undefined;
	readonly onOpenHistory?: ((toothNumber: number) => void) | undefined;
	readonly onOpenEndo?: ((toothNumber: number) => void) | undefined;
	readonly onOpenPerio?: ((toothNumber: number) => void) | undefined;
	readonly onSetRecall?: ((toothNumber: number, cycleType: string, monthsOffset: number) => void) | undefined;
	readonly initialSection?: WarmAccordionSection | undefined;
	readonly className?: string | undefined;
}
