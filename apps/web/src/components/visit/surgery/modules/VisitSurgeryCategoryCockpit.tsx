import React from "react";
import type { SurgicalServiceItem } from "@dental/shared";
import { VisitSurgeryExtractionBar } from "../VisitSurgeryExtractionBar";
import { VisitSurgerySinusGbrBar } from "../VisitSurgerySinusGbrBar";
import { VisitSurgeryImplantBar } from "../VisitSurgeryImplantBar";
import { VisitSurgeryPerioBar } from "../VisitSurgeryPerioBar";
import type { useVisitSurgeryState } from "./useVisitSurgeryState";

interface VisitSurgeryCategoryCockpitProps {
	s: ReturnType<typeof useVisitSurgeryState>;
	patientName: string;
	doctorName: string;
	onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
}

export const VisitSurgeryCategoryCockpit: React.FC<VisitSurgeryCategoryCockpitProps> = ({
	s,
	patientName,
	doctorName,
	onAddToInvoice,
}) => {
	if (s.currentNorm.category === "extraction") {
		return (
			<VisitSurgeryExtractionBar
				effectiveTooth={s.effectiveTooth}
				patientName={patientName}
				doctorName={doctorName}
				onApplyProtocolText={(text) => s.setProtocolText(text)}
				onAddToInvoice={onAddToInvoice}
				materialStack={s.effectiveMaterialStack}
			/>
		);
	}

	if (s.currentNorm.category === "sinus_gbr") {
		return (
			<VisitSurgerySinusGbrBar
				effectiveTooth={s.effectiveTooth}
				isClosedSinus={s.selectedNormId === "surgery_sinus_lift_closed"}
				onApplyProtocolText={(text) => s.setProtocolText(text)}
				onAddToInvoice={onAddToInvoice}
				materialStack={s.effectiveMaterialStack}
			/>
		);
	}

	if (s.currentNorm.category === "perio_surgery" || s.currentNorm.category === "emergency") {
		return (
			<VisitSurgeryPerioBar
				effectiveTooth={s.effectiveTooth}
				norm={s.currentNorm}
				onApplyProtocolText={(text) => s.setProtocolText(text)}
				onAddToInvoice={onAddToInvoice}
				materialStack={s.effectiveMaterialStack}
			/>
		);
	}

	return (
		<VisitSurgeryImplantBar
			implantBrand={s.implantBrand}
			setImplantBrand={s.setImplantBrand}
			implantDiameter={s.implantDiameter}
			setImplantDiameter={s.setImplantDiameter}
			implantLength={s.implantLength}
			setImplantLength={s.setImplantLength}
			implantTorque={s.implantTorque}
			setImplantTorque={s.setImplantTorque}
			implantIsq={s.implantIsq}
			setImplantIsq={s.setImplantIsq}
			implantCap={s.implantCap}
			setImplantCap={s.setImplantCap}
			implantSuture={s.implantSuture}
			setImplantSuture={s.setImplantSuture}
			onApplyPreset={s.handleApplyStandardImplantationPreset}
			defaultSuture={s.effectiveMaterialStack?.sutures ?? undefined}
		/>
	);
};
