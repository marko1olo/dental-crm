import {
	CASH_EXPENSE_CATALOG,
	CASH_RECEIPT_CATALOG,
} from "@dental/shared";
import { Check } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { CashFlowMode } from "./types";

interface CashFlowCatalogPresetsProps {
	readonly cashFlowMode: CashFlowMode;
	readonly selectedTypeAlias: string;
	readonly onSelectReceiptPreset: (alias: string) => void;
	readonly onSelectExpensePreset: (alias: string) => void;
}

export const CashFlowCatalogPresets: React.FC<CashFlowCatalogPresetsProps> = ({
	cashFlowMode,
	selectedTypeAlias,
	onSelectReceiptPreset,
	onSelectExpensePreset,
}) => {
	if (cashFlowMode === "transfer") {
		return null;
	}
	const isCashIn = cashFlowMode === "cash_in";
	return (
		<div>
			<div className="flex items-center justify-between mb-2">
				<span className="text-xs font-bold text-[var(--ink,#0f172a)]">
					Тип операции (
					{isCashIn ? "Каталог приходов клиники" : "Каталог расходов клиники"}):
				</span>
				<span className="text-xs text-[var(--muted,#64748b)]">
					Быстрый выбор
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto p-1 border border-[var(--line,rgba(0,0,0,0.06))] rounded-xl bg-[var(--paper-soft,#f8fafc)]">
				{isCashIn
					? CASH_RECEIPT_CATALOG.map((receipt) => {
							const isSelected = selectedTypeAlias === receipt.alias;
							return (
								<DenteButton
									key={receipt.alias}
									type="button"
									variant="secondary"
									onClick={() => onSelectReceiptPreset(receipt.alias)}
									data-testid={`preset-receipt-${receipt.alias}`}
									className={`!h-auto !min-h-[44px] !p-2.5 !justify-between !items-start flex-col gap-1 text-left ${
										isSelected
											? "!bg-emerald-500/15 !border-emerald-500 !text-emerald-800 dark:!text-emerald-300 font-bold"
											: ""
									}`}
								>
									<div className="flex items-center justify-between gap-2 w-full">
										<span className="text-xs font-semibold truncate">
											{receipt.name}
										</span>
										{isSelected && (
											<Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
										)}
									</div>
									<div className="flex items-center gap-1.5 flex-wrap">
										<span className="text-xs font-mono px-1.5 py-0.5 rounded font-semibold bg-blue-500/10 text-blue-700 dark:text-blue-300">
											{receipt.ffdTag1054 !== null
												? "Кассовый ордер (приход)"
												: "Внутренний ордер"}
										</span>
									</div>
								</DenteButton>
							);
						})
					: CASH_EXPENSE_CATALOG.map((expense) => {
							const isSelected = selectedTypeAlias === expense.alias;
							return (
								<DenteButton
									key={expense.alias}
									type="button"
									variant="secondary"
									onClick={() => onSelectExpensePreset(expense.alias)}
									data-testid={`preset-expense-${expense.alias}`}
									className={`!h-auto !min-h-[44px] !p-2.5 !justify-between !items-start flex-col gap-1 text-left ${
										isSelected
											? "!bg-rose-500/15 !border-rose-500 !text-rose-800 dark:!text-rose-300 font-bold"
											: ""
									}`}
								>
									<div className="flex items-center justify-between gap-2 w-full">
										<span className="text-xs font-semibold truncate">
											{expense.name}
										</span>
										{isSelected && (
											<Check className="w-3.5 h-3.5 text-rose-600 shrink-0" aria-hidden="true" />
										)}
									</div>
									<div className="flex items-center gap-1.5 flex-wrap">
										<span className="text-xs font-mono px-1.5 py-0.5 rounded font-semibold bg-purple-500/10 text-purple-700 dark:text-purple-300">
											{expense.ffdTag1054 !== null
												? expense.alias === "collection"
													? "Инкассация и выемка"
													: expense.ffdTag1054 === "возврат_прихода" || expense.ffdTag1054Code === 2
														? "Кассовый ордер (возврат прихода)"
														: "Кассовый ордер (расход)"
												: "Внутренний ордер"}
										</span>
									</div>
								</DenteButton>
							);
						})}
			</div>
		</div>
	);
};
