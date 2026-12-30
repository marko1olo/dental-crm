import { Plus, Search, Truck, Zap } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput } from "../../ui/index.js";

export interface WaybillsToolbarProps {
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly onOpenExpress: () => void;
	readonly onStartCreateNew: () => void;
}

export const WaybillsToolbar: React.FC<WaybillsToolbarProps> = ({
	searchQuery,
	onSearchChange,
	onOpenExpress,
	onStartCreateNew,
}) => {
	return (
		<div className="min-h-[44px] py-1.5 px-3 bg-[var(--paper)] border border-[var(--line)] rounded-xl flex flex-wrap items-center justify-between gap-2 shrink-0">
			<div className="flex items-center gap-2 min-w-0">
				<div className="w-7 h-7 rounded-lg bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
					<Truck size={14} strokeWidth={1.75} />
				</div>
				<h3 className="text-xs font-bold text-[var(--ink)] leading-tight truncate">
					Поступление партий и поставщики
				</h3>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<div className="w-full sm:w-[290px]">
					<DenteInput
						leftIcon={<Search strokeWidth={1.75} />}
						placeholder="Накладная или поставщик"
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						onClear={() => onSearchChange("")}
						data-testid="waybill-search-input"
					/>
				</div>

				<DenteButton
					variant="secondary"
					size="sm"
					leftIcon={<Zap strokeWidth={1.75} />}
					onClick={onOpenExpress}
					data-testid="btn-express-waybill"
					title="Быстрый приём накладной: поставщик, номер, дата и сумма"
				>
					Экспресс-приход
				</DenteButton>

				<DenteButton
					variant="primary"
					size="sm"
					leftIcon={<Plus strokeWidth={1.75} />}
					onClick={onStartCreateNew}
					data-testid="btn-create-waybill"
				>
					Принять накладную
				</DenteButton>
			</div>
		</div>
	);
};

export default WaybillsToolbar;
