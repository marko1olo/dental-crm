import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw, Trash2 } from "lucide-react";
import {
	EXPENSE_CATEGORY_LABELS_RU,
	formatDateRu,
	formatKopecksToRub,
	sumKopecks,
	type ExpenseRecord,
} from "@dental/shared";
import {
	deleteExpense,
	fetchExpenses,
	fetchExpensesSummary,
	type ExpensesSummaryResponse,
} from "../../../../lib/expensesApi";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { DenteBadge, DenteButton } from "../../../ui";

export interface PnlExpensesJournalSectionProps {
	readonly fromDate: string;
	readonly toDate: string;
	readonly revenueRub?: number | undefined;
	readonly refreshKey?: number | undefined;
	readonly onExpenseDeleted?: (() => void) | undefined;
}

export const PnlExpensesJournalSection: React.FC<PnlExpensesJournalSectionProps> = ({
	fromDate,
	toDate,
	revenueRub,
	refreshKey = 0,
	onExpenseDeleted,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const [expenses, setExpenses] = useState<readonly ExpenseRecord[]>([]);
	const [summaryData, setSummaryData] = useState<ExpensesSummaryResponse | null>(null);
	const [loading, setLoading] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const requestSeqRef = useRef(0);
	const isSingleMonth = fromDate.slice(0, 7) === toDate.slice(0, 7);

	const loadJournal = useCallback(async () => {
		const seq = requestSeqRef.current + 1;
		requestSeqRef.current = seq;
		setLoading(true);
		setErrorMsg(null);
		try {
			const headers = denteClinicalReadHeaders();
			const monthKey = fromDate.slice(0, 7);
			const [listRes, summaryRes] = await Promise.all([
				fetchExpenses(headers, { startDate: fromDate, endDate: toDate }),
				fetchExpensesSummary(headers, {
					month: monthKey,
					...(revenueRub !== undefined ? { revenueRub } : {}),
				}),
			]);
			if (requestSeqRef.current !== seq) return;
			setExpenses(listRes.data);
			setSummaryData(summaryRes.data);
		} catch (err: unknown) {
			if (requestSeqRef.current !== seq) return;
			clientLogger.warn("[PnlExpensesJournalSection] Ошибка загрузки журнала расходов", err, {
				module: "Finance",
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить журнал расходов за период. Данные отчёта не изменились — нажмите «Повторить».";
			setErrorMsg(msg);
		} finally {
			if (requestSeqRef.current === seq) {
				setLoading(false);
			}
		}
	}, [fromDate, toDate, revenueRub]);

	useEffect(() => {
		if (!isExpanded) return;
		void loadJournal();
	}, [isExpanded, refreshKey, loadJournal]);

	const periodExpenseCount =
		isSingleMonth && summaryData ? summaryData.summary.expenseCount : expenses.length;
	const periodTotalKopecks =
		isSingleMonth && summaryData
			? summaryData.summary.totalExpensesKopecks
			: sumKopecks(expenses.map((e) => e.amountKopecks));

	const handleConfirmDelete = useCallback(
		async (expenseId: string) => {
			if (deletingId) return;
			setDeletingId(expenseId);
			try {
				await deleteExpense(denteClinicalMutationHeaders(), expenseId);
				setConfirmDeleteId(null);
				showToast("Расход удалён из журнала", "success");
				await loadJournal();
				onExpenseDeleted?.();
			} catch (err: unknown) {
				clientLogger.warn("[PnlExpensesJournalSection] Ошибка удаления расхода", err, {
					module: "Finance",
				});
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось удалить запись расхода. Строка осталась в журнале — попробуйте снова.";
				setErrorMsg(msg);
				showToast(msg, "error");
			} finally {
				setDeletingId(null);
			}
		},
		[deletingId, loadJournal, onExpenseDeleted],
	);

	return (
		<section
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 flex flex-col gap-2.5"
			data-testid="pnl-expenses-journal-section"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsExpanded((prev) => !prev)}
					className="max-[769px]:min-h-[44px] max-[769px]:h-11 justify-start text-left text-xs sm:text-sm font-semibold text-[var(--ink)]"
					data-testid="pnl-expenses-journal-toggle"
					leftIcon={
						isExpanded ? (
							<ChevronDown className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						) : (
							<ChevronRight className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						)
					}
				>
					<span>Журнал расходов за период</span>
				</DenteButton>

				{summaryData || expenses.length > 0 ? (
					<div className="flex flex-wrap items-center gap-2 text-xs">
						<DenteBadge tone="neutral">
							Операций: {periodExpenseCount}
						</DenteBadge>
						<DenteBadge tone="neutral">
							Итого: {formatKopecksToRub(periodTotalKopecks)}
						</DenteBadge>
					</div>
				) : null}
			</div>

			{isExpanded ? (
				<div className="flex flex-col gap-2 pt-2 border-t border-[var(--line)]">
					{errorMsg ? (
						<div
							role="alert"
							data-testid="pnl-expenses-journal-error"
							className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
						>
							<span>{errorMsg}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void loadJournal()}
								className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
								leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
							>
								Повторить
							</DenteButton>
						</div>
					) : null}

					{loading && expenses.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)] py-2">
							Загружаем операции расходов
						</div>
					) : errorMsg && expenses.length === 0 ? null : expenses.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)] py-2">
							За период {formatDateRu(fromDate)} — {formatDateRu(toDate)} расходов нет. Нажмите «Внести расход» внизу окна, чтобы добавить первую запись.
						</div>
					) : (
						<div className="flex flex-col gap-2">
							{expenses.map((item, idx) => {
								const categoryLabel =
									EXPENSE_CATEGORY_LABELS_RU[item.category] ?? item.category;
								const expenseId = item.id;
								const rowKey = expenseId ?? `${item.expenseDate}-${item.amountKopecks}-${idx}`;
								const isConfirming = Boolean(expenseId && confirmDeleteId === expenseId);
								const isDeleting = Boolean(expenseId && deletingId === expenseId);
								return (
									<div
										key={rowKey}
										className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2.5 text-xs"
										data-testid={`pnl-expense-row-${rowKey}`}
									>
										<div className="min-w-0 flex-1 space-y-0.5">
											<div className="font-semibold text-[var(--ink)] break-words leading-snug">
												{categoryLabel}
												{item.vendorName ? ` · ${item.vendorName}` : ""}
											</div>
											<div className="text-[11px] text-[var(--ink-muted)] break-words leading-snug">
												{formatDateRu(item.expenseDate)}
												{item.description ? ` · ${item.description}` : ""}
											</div>
										</div>
										<div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
											<span className="dente-money font-semibold text-[var(--ink)] whitespace-nowrap">
												{formatKopecksToRub(item.amountKopecks)}
											</span>
											{expenseId ? (
												isConfirming ? (
													<div className="flex items-center gap-1.5">
														<DenteButton
															type="button"
															variant="secondary"
															size="sm"
															className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
															onClick={() => setConfirmDeleteId(null)}
														>
															Отмена
														</DenteButton>
														<DenteButton
															type="button"
															variant="destructive"
															size="sm"
															loading={isDeleting}
															className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
															onClick={() => void handleConfirmDelete(expenseId)}
															data-testid={`pnl-expense-confirm-delete-${expenseId}`}
														>
															Удалить расход
														</DenteButton>
													</div>
												) : (
													<DenteButton
														type="button"
														variant="ghost"
														size="sm"
														className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
														onClick={() => setConfirmDeleteId(expenseId)}
														aria-label={`Удалить расход ${categoryLabel}`}
														data-testid={`pnl-expense-delete-${expenseId}`}
														leftIcon={<Trash2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" strokeWidth={1.75} />}
													>
														Удалить
													</DenteButton>
												)
											) : null}
										</div>
									</div>
								);
							})}
						</div>
					)}
				</div>
			) : null}
		</section>
	);
};
