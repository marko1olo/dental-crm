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
				<div className="w-7 h-7 rounded-lg bg-[var(--primary)] text-white flex items-center justify-center shrink-0">
					<Truck size={14} strokeWidth={1.75} />
				</div>
				<h3 className="text-xs font-bold text-[var(--ink)] leading-tight truncate">
					Поступление партий и поставщики
				</h3>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<div className="min-w-[180px] max-w-xs">
					<DenteInput
						leftIcon={<Search strokeWidth={1.75} />}
						placeholder="Поиск накладной или поставщика..."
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
					title="Быстрое оприходование накладной по 4 параметрам: Поставщик, Номер, Дата, Сумма"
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
					Оприходовать накладную
				</DenteButton>
			</div>
		</div>
	);
};

export default WaybillsToolbar;
