import React from "react";
import { DenteTextarea } from "../../../ui/index.js";
import { QuickChipsRow } from "../../QuickChipsRow";
import { appendChipToText } from "../../documentChipText";

const PAID_CONTRACT_CARE_REASON_CHIPS = [
	"Кариес", "Пульпит", "Острая боль", "Плановый осмотр", "Профгигиена", "Жалобы отсутствуют",
] as const;

export interface PaidContractCareReasonSectionProps {
	careReason: string;
	setCareReason: (v: string) => void;
	serviceScope: string;
	setServiceScope: (v: string) => void;
	activeVisitComplaint?: string | null | undefined;
	activeVisitTreatmentPlan?: string | null | undefined;
	activeVisitDoctorSummary?: string | null | undefined;
}

export const PaidContractCareReasonSection: React.FC<PaidContractCareReasonSectionProps> = React.memo(
	function PaidContractCareReasonSection({
		careReason,
		setCareReason,
		serviceScope,
		setServiceScope,
		activeVisitComplaint,
		activeVisitTreatmentPlan,
		activeVisitDoctorSummary,
	}) {
		return (
			<>
				<div className="flex flex-col gap-1.5 min-w-0">
					<DenteTextarea
						label="Основание обращения"
						value={careReason}
						onChange={(e) => setCareReason(e.target.value)}
						placeholder={activeVisitComplaint ?? "жалоба, диагноз или плановый повод"}
						rows={2}
					/>
					<QuickChipsRow
						chips={PAID_CONTRACT_CARE_REASON_CHIPS}
						onPick={(chip) => setCareReason(appendChipToText(careReason, chip))}
					/>
				</div>
				<DenteTextarea
					label="Состав услуг"
					value={serviceScope}
					onChange={(e) => setServiceScope(e.target.value)}
					placeholder={activeVisitTreatmentPlan || activeVisitDoctorSummary || "перечень согласованных платных услуг"}
					rows={3}
				/>
			</>
		);
	},
);
