/**
 * apps/web/src/components/visit/anamnesisTab/AnamnesisBottomBar.tsx
 *
 * Нижняя панель действий анамнеза: 0 заблокированных кнопок (Мандат 8e).
 */

import React from "react";
import { Activity, RotateCcw, Save } from "lucide-react";
import { DenteButton } from "../../ui";

export interface AnamnesisBottomBarProps {
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onApplyToDiary: () => void;
}

export const AnamnesisBottomBar: React.FC<AnamnesisBottomBarProps> = ({
	onApplyPhysiologicalNorm,
	onApplyToDiary,
}) => {
	return (
		<div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--line)] flex-wrap">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onApplyPhysiologicalNorm}
				className="anamnesis-top-btn anamnesis-top-btn--secondary"
				title="Сбросить все риски до физиологической нормы"
				leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
			>
				<span>Сброс в норму</span>
			</DenteButton>

			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyToDiary}
					className="anamnesis-top-btn anamnesis-top-btn--secondary"
					data-testid="sync-anamnesis-btn"
					title="Перенести текущие данные анамнеза в дневник приёма"
					leftIcon={<Activity className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-400" />}
				>
					<span>В дневник приёма</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onApplyToDiary}
					className="anamnesis-top-btn anamnesis-top-btn--primary"
					data-testid="btn-save-anamnesis-to-patient"
					title="Сохранить анамнез и аллергии в медицинскую карту пациента"
					leftIcon={<Save className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Сохранить в медкарту</span>
				</DenteButton>
			</div>
		</div>
	);
};
