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
	onMerge,
	onDismiss,
}) => {
	if (pendingConfirm) {
		return (
			<div className="flex flex-wrap items-center gap-2">
				<span className="ops-note basis-full">
					Останется карточка «{pendingConfirm.keepLeft ? candidate.leftName : candidate.rightName}». Вторая станет архивной ссылкой, ничего не удалится.
				</span>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onCancelConfirm}
				>
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="sm"
					loading={isBusy}
					clinicalAutonomy
					onClick={() => onMerge(candidate, pendingConfirm.keepLeft)}
				>
					{isBusy ? "Объединяю…" : "Подтвердить объединение"}
				</DenteButton>
			</div>
		);
	}

	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<DenteButton
				variant="secondary"
				size="sm"
				disabled={isBusy}
				onClick={() => onStartConfirm(pairKey, true)}
			>
				Оставить первую
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				disabled={isBusy}
				onClick={() => onStartConfirm(pairKey, false)}
			>
				Оставить вторую
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				disabled={isBusy}
				onClick={() => onDismiss(candidate)}
			>
				Это разные люди
			</DenteButton>
		</div>
	);
};
