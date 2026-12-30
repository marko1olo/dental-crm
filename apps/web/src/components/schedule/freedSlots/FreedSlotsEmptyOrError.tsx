import React from "react";
import { X } from "lucide-react";
import { DenteBadge, DenteButton } from "../../ui";

interface EmptyStateProps {
	message?: string;
	onClose?: (() => void) | undefined;
}

export const FreedSlotsEmptyState: React.FC<EmptyStateProps> = ({ onClose }) => {
	return (
		<section className="panel ops-panel" data-testid="freed-slots-panel">
			<div className="panel-heading flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0 flex-wrap">
					<h2>Освободившиеся окна</h2>
					<DenteBadge tone="info">0</DenteBadge>
				</div>
				{onClose ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть панель освободившихся окон"
						title="Закрыть"
						data-testid="freed-slots-close-btn"
						leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
					/>
				) : null}
			</div>
			<p style={{ color: "var(--muted)", fontSize: "0.8125rem", padding: "1rem", margin: 0 }}>
				На ближайшие дни отменённых приёмов нет. При отмене слота система автоматически предложит кандидатов из листа ожидания.
			</p>
		</section>
	);
};

interface ErrorNoticeProps {
	error: string;
	loading: boolean;
	onRetry: () => void;
}

export const FreedSlotsErrorNotice: React.FC<ErrorNoticeProps> = ({ error, loading, onRetry }) => {
	return (
		<div className="ops-notice ops-notice--error" role="alert">
			<p>{error}</p>
			<p>
				Освободившиеся окна сейчас не видны, но они есть: это отменённые и пропущенные приёмы за ближайшие дни.
				Пока список не открылся, время таких приёмов считайте свободным и сверяйтесь с расписанием дня вручную,
				иначе час кресла простоит зря.
			</p>
			<DenteButton
				variant="secondary"
				size="sm"
				loading={loading}
				clinicalAutonomy
				onClick={onRetry}
			>
				{loading ? "Загружаю…" : "Попробовать снова"}
			</DenteButton>
		</div>
	);
};
