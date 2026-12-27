import { FileText, Plus } from "lucide-react";
import type React from "react";
import { DenteButton, DenteEmptyState } from "../../ui/index.js";

export interface WaybillDetailsEmptyProps {
	readonly totalWaybillsCount: number;
	readonly onStartCreateNew: () => void;
}

export const WaybillDetailsEmpty: React.FC<WaybillDetailsEmptyProps> = ({
	totalWaybillsCount,
	onStartCreateNew,
}) => {
	const isEmpty = totalWaybillsCount === 0;

	return (
		<div className="flex-1 flex items-center justify-center" data-testid="waybill-details-empty">
			<DenteEmptyState
				icon={<FileText className="w-10 h-10 text-[var(--primary)] opacity-50" strokeWidth={1.5} />}
				title={
					isEmpty
						? "Склад пуст — проведите первую приходную накладную"
						: "Выберите накладную из списка или создайте новую"
				}
				description={
					isEmpty
						? "После оприходования накладной партии расходников поступят на склад, а списание в минус по процедурам закроется автоматически."
						: "Нажмите на накладную слева для просмотра спецификации, печати накладной прихода или выгрузки в CSV."
				}
			>
				{isEmpty ? (
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						leftIcon={<Plus className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						onClick={onStartCreateNew}
						data-testid="btn-details-empty-create-wb"
					>
						Оприходовать накладную
					</DenteButton>
				) : null}
			</DenteEmptyState>
		</div>
	);
};

export default WaybillDetailsEmpty;
