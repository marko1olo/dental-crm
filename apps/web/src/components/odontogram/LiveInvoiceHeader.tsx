import { Coins, X } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui";

export interface LiveInvoiceHeaderProps {
	readonly itemsCount: number;
	readonly onClose: () => void;
}

export const LiveInvoiceHeader: React.FC<LiveInvoiceHeaderProps> = ({
	itemsCount,
	onClose,
}) => {
	return (
		<div className="flex items-center justify-between p-3.5 border-b border-[var(--border,#cbd5e1)] bg-[var(--paper-soft,#f8fafc)]">
			<div className="flex items-center gap-2">
				<div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
					<Coins size={18} />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink,#0f172a)] flex items-center gap-1.5">
						<span>Живая смета лечения</span>
						<span className="text-xs px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 font-mono font-bold border border-cyan-500/20">
							{itemsCount} поз.
						</span>
					</h3>
					<p className="text-xs text-[var(--muted,#64748b)]">
						Каталог услуг · Авторасчёт по зубной формуле
					</p>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onClose}
				className="!px-2 shrink-0"
				title="Скрыть смету"
				aria-label="Закрыть смету"
				leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
			/>
		</div>
	);
};
