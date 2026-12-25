import type React from "react";
import type { DuplicateCandidate } from "../../../lib/patientDuplicatesApi";
import { DenteButton } from "../../ui";
import type { DuplicateConfirmState } from "./types";

interface Props {
	candidate: DuplicateCandidate;
	pairKey: string;
	isBusy: boolean;
	pendingConfirm: DuplicateConfirmState | null;
	onStartConfirm: (key: string, keepLeft: boolean) => void;
	onCancelConfirm: () => void;
	onMerge: (candidate: DuplicateCandidate, keepLeft: boolean) => void;
	onDismiss: (candidate: DuplicateCandidate) => void;
}

export const PatientDuplicateActions: React.FC<Props> = ({
	candidate,
	pairKey,
	isBusy,
	pendingConfirm,
	onStartConfirm,
	onCancelConfirm,
	onDismiss,
}) => {
	const isSelected = Boolean(pendingConfirm);

	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				disabled={isBusy}
				onClick={() => (isSelected ? onCancelConfirm() : onStartConfirm(pairKey, true))}
				className="min-h-[44px] sm:min-h-[32px]"
			>
				{isSelected ? "Скрыть сравнение" : "Сравнить и объединить"}
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				disabled={isBusy}
				onClick={() => onDismiss(candidate)}
				className="min-h-[44px] sm:min-h-[32px]"
			>
				Это разные люди
			</DenteButton>
		</div>
	);
};
