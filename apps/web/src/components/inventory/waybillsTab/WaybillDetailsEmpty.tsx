import { FileText } from "lucide-react";
import type React from "react";
import { DenteEmptyState } from "../../ui/index.js";

export interface WaybillDetailsEmptyProps {
	readonly totalWaybillsCount: number;
	readonly onStartCreateNew?: (() => void) | undefined;
}

export const WaybillDetailsEmpty: React.FC<WaybillDetailsEmptyProps> = ({
	totalWaybillsCount,
}) => {
	const isEmpty = totalWaybillsCount === 0;

	return (
		<div className="flex-1 flex items-center justify-center" data-testid="waybill-details-empty">
			<DenteEmptyState
				icon={<FileText className="w-10 h-10 text-[var(--primary-text)] opacity-50" strokeWidth={1.5} />}
				title={
					isEmpty
						? "Приход ещё не оформлен"
						: "Выберите накладную из списка или создайте новую"
				}
				description={
					isEmpty
						? "Примите первую накладную — остатки обновятся, а списания в минус закроются автоматически."
						: "Нажмите на накладную слева для просмотра спецификации, печати накладной прихода или выгрузки в CSV."
				}
			/>
		</div>
	);
};

export default WaybillDetailsEmpty;
