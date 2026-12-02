import React from "react";
import { Check, Trash2 } from "lucide-react";
import { money } from "../../AppHelpers";
import {
	PRICE_UNKNOWN_TEXT,
	type ParsedCompletedServiceLine,
} from "./completedServicesPlan";
import { DenteButton } from "../ui";

export interface CompletedServicesListProps {
	completedLinesList: readonly (ParsedCompletedServiceLine | null)[];
	totalRub: number;
	onRemoveCompletedLine: (rawLine: string) => void;
}

export const CompletedServicesList: React.FC<CompletedServicesListProps> = ({
	completedLinesList,
	totalRub,
	onRemoveCompletedLine,
}) => {
	if (completedLinesList.length === 0) return null;

	return (
		<div className="mt-3 pt-2.5 border-t border-[var(--line)]">
			<div className="text-xs font-semibold text-[var(--ink)] mb-1.5 flex items-center justify-between">
				<span>
					Выполнено в этом приёме ({completedLinesList.length}):
				</span>
				<span className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400">
					Итого: {money(totalRub)}
				</span>
			</div>
			<div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
				{completedLinesList.map((entry, idx) => {
					if (!entry) return null;
					return (
						<div
							key={`${entry.rawLine}-${idx}`}
							className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-[var(--paper-soft)] text-xs border border-[var(--line)] min-h-[32px] sm:h-[34px]"
						>
							<div className="flex items-center gap-2 flex-1 min-w-0">
								<Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
								{entry.toothCode ? (
									<span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
										{entry.toothCode.includes(",") ? `Зубы ${entry.toothCode}:` : `Зуб ${entry.toothCode}:`}
									</span>
								) : (
									<span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium text-[var(--ink-muted)] bg-[var(--paper)] border border-[var(--line)]">
										Общая
									</span>
								)}
								<span className="truncate flex-1">
									<span className="font-medium text-[var(--ink)] mr-1.5">{entry.title}</span>
									{entry.code804n && (
										<span className="font-mono text-[10px] font-semibold text-[var(--ink-muted)]">
											[{entry.code804n}]
										</span>
									)}
									{entry.quantity > 1 && (
										<span className="text-[var(--ink-muted)] ml-1 text-[10px]">
											× {entry.quantity} шт.
										</span>
									)}
								</span>
							</div>
							<div className="flex items-center gap-1.5 shrink-0">
								<span className="font-mono text-xs font-semibold text-[var(--ink)]">
									{entry.priceRub === null
										? PRICE_UNKNOWN_TEXT
										: money(entry.priceRub)}
								</span>
								<DenteButton
									type="button"
									variant="destructive-ghost"
									size="sm"
									onClick={() => onRemoveCompletedLine(entry.rawLine)}
									className="max-sm:w-11 max-sm:h-11 sm:w-7 sm:h-7 px-0 text-slate-400 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
									title="Удалить из выполненного"
									aria-label={`Удалить выполненную услугу ${entry.title}`}
								>
									<Trash2 className="w-3.5 h-3.5 shrink-0" />
								</DenteButton>
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
};
