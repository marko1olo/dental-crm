import React from "react";
import { AlertTriangle, Eye, EyeOff, Loader2, Package, Printer, X } from "lucide-react";
import type { CompletedWorksActAndWriteOffData } from "../types.js";
import { DenteButton } from "../../../ui/DenteButton";

export interface ActPrintActionBarButtonsProps {
	readonly actData: CompletedWorksActAndWriteOffData;
	readonly hasDeficit: boolean;
	readonly isExecuting?: boolean | undefined;
	readonly showMicroConsumables: boolean;
	readonly microConsumablesCount: number;
	readonly onConfirmExecuteWriteOff?: (() => void) | undefined;
	readonly onToggleMicroConsumables?: (() => void) | undefined;
	readonly onPrint: () => void;
	readonly onClose: () => void;
	readonly hideClose?: boolean | undefined;
}

export const ActPrintActionBarButtons: React.FC<ActPrintActionBarButtonsProps> = ({
	actData,
	hasDeficit,
	isExecuting,
	showMicroConsumables,
	microConsumablesCount,
	onConfirmExecuteWriteOff,
	onToggleMicroConsumables,
	onPrint,
	onClose,
	hideClose = false,
}) => {
	return (
		<div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
			{onConfirmExecuteWriteOff && actData.status !== "executed" && (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => {
						if (!isExecuting) {
							onConfirmExecuteWriteOff();
						}
					}}
					aria-busy={isExecuting}
					className="max-md:min-h-[44px] flex-1 sm:flex-initial"
					title={
						hasDeficit
							? "Позиции будут списаны со склада в фоновом режиме до оприходования накладной."
							: "Провести списание расходных материалов ТМЦ"
					}
					data-testid="execute-act-writeoff-btn"
					leftIcon={
						isExecuting ? (
							<Loader2 className="w-4 h-4 shrink-0 animate-spin" />
						) : hasDeficit ? (
							<AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
						) : (
							<Package className="w-4 h-4 shrink-0" />
						)
					}
				>
					<span>
						{isExecuting
							? "Проведение списания..."
							: hasDeficit
								? "Провести списание (Мягкий овердрафт склада)"
								: "Провести списание ТМЦ"}
					</span>
					{hasDeficit && !isExecuting && (
						<span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[10px] font-mono font-semibold border border-amber-500/30">
							Овердрафт
						</span>
					)}
				</DenteButton>
			)}
			{microConsumablesCount > 0 && onToggleMicroConsumables && (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onToggleMicroConsumables}
					className="max-md:min-h-[44px]"
					title={
						showMicroConsumables
							? "Сгруппировать мелкие расходники в один гигиенический комплект"
							: "Показать мелкие расходники (валики, слюноотсосы, перчатки) отдельными строками"
					}
					data-testid="toggle-micro-consumables-act-btn"
					leftIcon={showMicroConsumables ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
				>
					{showMicroConsumables
						? "Скрыть мелкие расходники"
						: `Расходники сгруппированы (${microConsumablesCount})`}
				</DenteButton>
			)}
			<DenteButton
				variant="primary"
				size="md"
				onClick={onPrint}
				className="max-md:min-h-[44px] flex-1 sm:flex-initial"
				title="Распечатать официальный бланк акта (Ctrl+P)"
				leftIcon={<Printer className="w-4 h-4" />}
			>
				Печать бланка (Ctrl+P)
			</DenteButton>
			{!hideClose ? (
				<DenteButton
					variant="ghost"
					size="md"
					onClick={onClose}
					className="max-md:min-h-[44px] max-md:min-w-[44px] !px-2"
					aria-label="Закрыть окно печати акта"
					leftIcon={<X className="w-5 h-5" />}
				/>
			) : null}
		</div>
	);
};
