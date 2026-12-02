import React from "react";
import { Lock, ShieldCheck } from "lucide-react";
import type { TreatmentPlanSignMethod } from "./types";
import { DenteButton } from "../../ui/DenteButton";

export interface SignatureModalFooterProps {
	readonly isSubmitting: boolean;
	readonly signMethod: TreatmentPlanSignMethod;
	readonly smsSent: boolean;
	readonly hasConflicts: boolean;
	readonly onClose: () => void;
	readonly onPaperConfirm: () => void;
	readonly onConfirmAgreement: () => void;
}

export const SignatureModalFooter: React.FC<SignatureModalFooterProps> = ({
	isSubmitting,
	signMethod,
	smsSent,
	hasConflicts,
	onClose,
	onPaperConfirm,
	onConfirmAgreement,
}) => {
	const conflictTitle = hasConflicts
		? "Внимание: в плане имеются клинические предупреждения. План будет утверждён под клиническую ответственность врача."
		: undefined;

	return (
		<div className="flex flex-col sm:flex-row items-center justify-end gap-2.5 p-4 border-t border-[var(--line)] bg-[var(--paper-soft)] pb-[max(1rem,env(safe-area-inset-bottom))]">
			<DenteButton
				variant="secondary"
				size="md"
				onClick={onClose}
				className="w-full sm:w-auto max-md:min-h-[44px]"
			>
				Отмена
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => {
					if (isSubmitting) return;
					onPaperConfirm();
				}}
				aria-busy={isSubmitting}
				title={conflictTitle}
				className={`w-full sm:w-auto max-md:min-h-[44px] ${isSubmitting ? "opacity-75" : ""}`}
				data-testid="paper-signature-confirm-btn"
				leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" />}
			>
				Бумажный оригинал подписан пациентом
			</DenteButton>

			<DenteButton
				variant="primary"
				size="md"
				onClick={() => {
					if (isSubmitting) return;
					onConfirmAgreement();
				}}
				aria-busy={isSubmitting}
				title={conflictTitle}
				className={`w-full sm:w-auto max-md:min-h-[44px] ${isSubmitting ? "opacity-75" : ""}`}
				data-testid="confirm-sign-plan-btn"
				leftIcon={<Lock className="w-4 h-4 shrink-0" />}
			>
				{isSubmitting ? "Сохранение..." : signMethod === "sms" && smsSent ? "Подтвердить СМС-код и утвердить" : "Утвердить и подписать"}
			</DenteButton>
		</div>
	);
};
