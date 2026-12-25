import React from "react";
import type { DentalLabFinancialGateResult } from "./dentalLabFinancialGateEngine";
import { DentalLabFinancialGateBanner } from "./financialGateModules/DentalLabFinancialGateBanner";
import { DentalLabFinancialGateModal } from "./financialGateModules/DentalLabFinancialGateModal";

export interface DentalLabFinancialGateProps {
	readonly gateResult: DentalLabFinancialGateResult;
	readonly isOpen?: boolean;
	readonly onClose?: () => void;
	readonly patientName?: string;
	readonly stageTitle?: string;
	readonly doctorName?: string;
	readonly defaultDoctorName?: string;
	readonly defaultChiefDoctorName?: string;
	readonly variant?: "modal" | "inline" | "banner";
	readonly onConfirmOverride?: (override: {
		authorized: boolean;
		doctorName: string;
		timestampIso: string;
		reason: string;
	}) => void;
	readonly onBlock?: () => void;
	readonly onOpenInstallmentModal?: () => void;
	readonly onAcceptAdvancePayment?: () => void;
}

export const DentalLabFinancialGate: React.FC<DentalLabFinancialGateProps> = ({
	gateResult,
	isOpen = true,
	doctorName,
	defaultDoctorName,
	variant = "banner",
	onConfirmOverride,
}) => {
	if (!isOpen) return null;

	const resolvedDoctorName = doctorName?.trim() || defaultDoctorName?.trim() || "";
	const isPaid =
		gateResult.paidPercent >= 100 ||
		(gateResult.isGatePassed && gateResult.missingAdvanceRub <= 0);
	const debtLabel = "Аванс 50% ожидает внесения (пациент оплатит на примерке)";
	const label = isPaid ? "Оплачено 100%" : debtLabel;

	if (variant === "modal") {
		return (
			<DentalLabFinancialGateModal
				isPaid={isPaid}
				label={label}
				doctorName={resolvedDoctorName}
				onConfirmOverride={onConfirmOverride}
			/>
		);
	}

	return (
		<DentalLabFinancialGateBanner
			gateResult={gateResult}
			isPaid={isPaid}
			label={label}
			doctorName={resolvedDoctorName}
			onConfirmOverride={onConfirmOverride}
		/>
	);
};

export default DentalLabFinancialGate;
