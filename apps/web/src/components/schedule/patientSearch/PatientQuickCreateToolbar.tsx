import React from "react";
import { UserPlus } from "lucide-react";
import { DenteButton } from "../../ui";

interface Props {
	onQuickCreate: () => void;
}

export const PatientQuickCreateToolbar: React.FC<Props> = ({ onQuickCreate }) => {
	return (
		<div className="px-4 py-2 border-b border-[var(--line)] bg-[var(--primary-soft)] flex items-center justify-between gap-3 flex-wrap">
			<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)] min-w-0">
				<UserPlus className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
				<span className="truncate">Пациента нет в базе или новый визит?</span>
			</div>
			<DenteButton
				variant="primary"
				size="sm"
				clinicalAutonomy
				data-testid="search-modal-quick-create-btn"
				onClick={onQuickCreate}
				title="Новый пациент: ФИО и телефон"
			>
				+ Быстрый пациент: ФИО + Телефон
			</DenteButton>
		</div>
	);
};
