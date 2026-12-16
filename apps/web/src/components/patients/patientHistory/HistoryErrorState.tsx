import React from "react";
import { AlertCircle } from "lucide-react";
import { DenteButton } from "../../ui";

/**
 * S23-05: error state клинической истории — по образцу ExecutiveReceivablesPanel:
 * баннер role="alert" с исходным сообщением и кнопкой «Повторить».
 * Никогда не смешивается с пустым состоянием: ошибка ≠ «визитов нет».
 */
export interface HistoryErrorStateProps {
	message: string;
	onRetry: () => void;
}

export const HistoryErrorState: React.FC<HistoryErrorStateProps> = React.memo(
	function HistoryErrorState({ message, onRetry }) {
		return (
			<div
				data-testid="timeline-error-state"
				className="p-4 rounded-xl border border-[var(--danger-soft)] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-between gap-3 text-sm"
				role="alert"
			>
				<div className="flex items-center gap-2 min-w-0">
					<AlertCircle className="w-4 h-4 shrink-0" />
					<span className="min-w-0 break-words">{message}</span>
				</div>
				<DenteButton variant="secondary" size="sm" onClick={onRetry} clinicalAutonomy>
					Повторить
				</DenteButton>
			</div>
		);
	},
);

HistoryErrorState.displayName = "HistoryErrorState";

/** S23-05: честная индикация загрузки истории (раньше не рендерилась вовсе). */
export const HistoryLoadingState: React.FC = React.memo(function HistoryLoadingState() {
	return (
		<div
			data-testid="history-loading-state"
			className="p-6 text-sm text-[var(--ink-muted)]"
			role="status"
		>
			Загрузка истории приёмов…
		</div>
	);
});

HistoryLoadingState.displayName = "HistoryLoadingState";
