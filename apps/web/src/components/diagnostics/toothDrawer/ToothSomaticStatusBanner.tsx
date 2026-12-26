import React from "react";
import { ShieldAlert } from "lucide-react";
import type { ToothContextDrawerProps } from "./toothDrawerTypes";
import { isNegativeAllergyStatement } from "../../patients/safetyMath";
import { extractAllergy } from "../../patients/mobile/patientFormatters";

interface ToothSomaticStatusBannerProps {
	patient: ToothContextDrawerProps["patient"];
	onInsertToProtocol?: ((text: string) => void) | undefined;
}

function normalizeAllergyField(value: string | readonly string[] | null | undefined): string {
	if (typeof value === "string") return value;
	return Array.isArray(value) ? value.join(", ") : "";
}

export const ToothSomaticStatusBanner: React.FC<ToothSomaticStatusBannerProps> = ({
	patient,
}) => {
	const noteAllergy = extractAllergy(patient?.notes);
	const rawAllergyText = [
		normalizeAllergyField(patient?.allergies),
		normalizeAllergyField(patient?.allergyHistory),
		noteAllergy ?? "",
	]
		.map((part) => part.trim())
		.filter(Boolean)
		.join(", ")
		.trim();
	const hasTextAllergy = Boolean(rawAllergyText) && !isNegativeAllergyStatement(rawAllergyText);
	const hasAllergyFlag = Boolean(
		hasTextAllergy ||
			patient?.hasSulfiteAllergy ||
			patient?.hasLidocaineAllergy ||
			patient?.hasArticaineAllergy ||
			patient?.hasPenicillinAllergy ||
			patient?.hasLatexAllergy ||
			patient?.hasNsaidAllergy ||
			patient?.hasIodineAllergy,
	);
	const hasSomaticRisk = Boolean(patient?.hasCardioRisk || patient?.hasAsthma || patient?.isPregnant || hasAllergyFlag);

	// 0px noise invariant for 99% normal patients (Mandates 8y, 8ba)
	if (!hasSomaticRisk) {
		return null;
	}

	const notes: string[] = [];
	if (patient?.hasCardioRisk) notes.push("Кардиориск");
	if (patient?.hasSulfiteAllergy) notes.push("Аллергия на сульфиты");
	if (patient?.hasLidocaineAllergy) notes.push("Аллергия: Лидокаин");
	if (patient?.hasArticaineAllergy) notes.push("Аллергия: Артикаин");
	if (patient?.hasPenicillinAllergy) notes.push("Аллергия: Пенициллины");
	if (patient?.hasLatexAllergy) notes.push("Аллергия: Латекс");
	if (patient?.hasNsaidAllergy) notes.push("Аллергия: НПВП");
	if (patient?.hasIodineAllergy) notes.push("Аллергия: Йод");
	if (hasTextAllergy) notes.push(`Аллергия: ${rawAllergyText}`);
	if (patient?.hasAsthma) notes.push("Бронхиальная астма");
	if (patient?.isPregnant) notes.push("Беременность");

	return (
		<div className="dente-somatic-alert-strip" data-testid="tooth-somatic-risk-alert">
			<ShieldAlert size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
			<div className="min-w-0">
				<div className="font-bold text-xs">
					{hasAllergyFlag && !patient?.hasCardioRisk && !patient?.hasAsthma && !patient?.isPregnant
						? "Аллергоанамнез отягощён"
						: "Особенности здоровья в карте"}
				</div>
				<div className="text-[11px] mt-0.5 break-words">
					{notes.join(" · ")}
				</div>
			</div>
		</div>
	);
};
