import { X, Zap } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui/index.js";

export interface ExpressWaybillHeaderProps {
	readonly onClose: () => void;
}

export const ExpressWaybillHeader: React.FC<ExpressWaybillHeaderProps> = ({ onClose }) => (
	<div className="px-4 py-3 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between">
		<div className="flex items-center gap-2">
			<div className="w-7 h-7 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center">
				<Zap className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
			</div>
			<div>
				<h3 className="text-sm font-semibold text-[var(--ink)]">
					Экспресс-приход накладной
				</h3>
				<p className="text-xs text-[var(--ink-muted)]">
					Пополнение склада и закрытие минуса
				</p>
			</div>
		</div>
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			leftIcon={<X className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
			onClick={onClose}
			aria-label="Закрыть"
		/>
	</div>
);
