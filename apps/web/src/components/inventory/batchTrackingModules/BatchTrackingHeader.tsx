import { Layers, X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface BatchTrackingHeaderProps {
	readonly onClose: () => void;
}

export const BatchTrackingHeader: React.FC<BatchTrackingHeaderProps> = ({
	onClose,
}) => (
	<header className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
		<div className="flex items-center gap-3 min-w-0">
			<div className="w-9 h-9 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0 shadow-xs">
				<Layers className="w-4 h-4 shrink-0" strokeWidth={1.75} />
			</div>
			<div className="min-w-0">
				<h2 className="text-base font-semibold leading-tight truncate text-[var(--ink)]">
					Партионный учёт и контроль сроков
				</h2>
				<p className="text-xs text-[var(--ink-muted)] truncate">
					Приоритетный отпуск серий с минимальным остаточным сроком
				</p>
			</div>
		</div>
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			leftIcon={<X className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
			onClick={onClose}
			aria-label="Закрыть окно партионного учёта"
			data-testid="btn-close-batch-modal"
		/>
	</header>
);
