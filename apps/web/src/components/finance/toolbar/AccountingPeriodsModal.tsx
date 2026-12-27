import React, { useCallback, useEffect, useMemo, useState } from "react";
import { getClinicTodayYmd, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { AlertCircle, Lock, LockOpen, RefreshCw } from "lucide-react";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	closeAccountingPeriodApi,
	fetchAccountingPeriodsApi,
	reopenAccountingPeriodApi,
	type AccountingPeriodDto,
} from "../../../services/financeAccountingApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteSelect,
	ResponsiveModalSurface,
	type DenteSelectOption,
} from "../../ui";

export interface AccountingPeriodsModalProps {
	readonly open: boolean;
	readonly onClose: () => void;
}

const RU_MONTH_FORMATTER = new Intl.DateTimeFormat("ru-RU", {
	month: "long",
	timeZone: "UTC",
});

function capitalizeRu(value: string): string {
	return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export const ACCOUNTING_MONTH_OPTIONS: readonly DenteSelectOption[] = Array.from(
	{ length: 12 },
	(_, index) => {
		const monthNumber = index + 1;
		const value = String(monthNumber).padStart(2, "0");
		const rawName = RU_MONTH_FORMATTER.format(new Date(Date.UTC(2026, index, 15)));
		return {
			value,
			label: capitalizeRu(rawName),
		};
	},
);

function currentYearInClinicTz(clinicTimezone?: string | null): number {
	const today = getClinicTodayYmd(resolveClinicTimeZone(clinicTimezone));
	return Number.parseInt(today.slice(0, 4), 10);
}

export function buildAccountingYearOptions(basePeriodMonth: string, clinicTimezone?: string | null): readonly DenteSelectOption[] {
	const match = /^(\d{4})-(\d{2})$/.exec(basePeriodMonth.trim());
	const baseYear = match && match[1] ? Number.parseInt(match[1], 10) : currentYearInClinicTz(clinicTimezone);
	const years: DenteSelectOption[] = [];
	for (let y = baseYear - 2; y <= baseYear + 2; y += 1) {
		years.push({ value: String(y), label: String(y) });
	}
	return years;
}

export function splitPeriodMonth(periodMonth: string, clinicTimezone?: string | null): { readonly year: string; readonly month: string } {
	const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodMonth.trim());
	if (!match || !match[1] || !match[2]) {
		const today = getClinicTodayYmd(resolveClinicTimeZone(clinicTimezone));
		return { year: today.slice(0, 4), month: today.slice(5, 7) };
	}
	return { year: match[1], month: match[2] };
}

export function stepAccountingPeriodMonth(periodMonth: string, deltaMonths: number): string {
	const { year, month } = splitPeriodMonth(periodMonth);
	const baseYear = Number.parseInt(year, 10);
	const baseMonthIdx = Number.parseInt(month, 10) - 1;
	const dt = new Date(Date.UTC(baseYear, baseMonthIdx + deltaMonths, 15));
	return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function getDefaultPeriodMonth(clinicTimezone?: string | null): string {
	const todayYmd = getClinicTodayYmd(resolveClinicTimeZone(clinicTimezone));
	return todayYmd.slice(0, 7);
}

export function formatPeriodMonthLabel(periodMonth: string): string {
	const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodMonth.trim());
	if (!match || !match[1] || !match[2]) return periodMonth;
	const year = Number.parseInt(match[1], 10);
	const monthIdx = Number.parseInt(match[2], 10) - 1;
	const monthName = capitalizeRu(RU_MONTH_FORMATTER.format(new Date(Date.UTC(year, monthIdx, 15))));
	return `${monthName} ${match[1]}`;
}

export const AccountingPeriodsModal: React.FC<AccountingPeriodsModalProps> = ({
	open,
	onClose,
}) => {
	const clinicTimezone = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const [periods, setPeriods] = useState<readonly AccountingPeriodDto[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [periodMonth, setPeriodMonth] = useState<string>(() =>
		getDefaultPeriodMonth(clinicTimezone),
	);
	const [notes, setNotes] = useState("");
	const [mutatingPeriod, setMutatingPeriod] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const loadPeriods = useCallback(async (signal?: AbortSignal) => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const rows = await fetchAccountingPeriodsApi({ signal });
			if (signal?.aborted) return;
			setPeriods(rows);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[AccountingPeriodsModal] Failed to fetch periods", err);
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить отчётные периоды. Повторите попытку.",
			);
		} finally {
			if (!signal?.aborted) {
				setIsLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		if (!open) return;
		const controller = new AbortController();
		setPeriodMonth(getDefaultPeriodMonth(clinicTimezone));
		setNotes("");
		setActionError(null);
		void loadPeriods(controller.signal);
		return () => controller.abort();
	}, [open, clinicTimezone, loadPeriods]);

	const handleCloseModal = () => {
		setNotes("");
		setActionError(null);
		onClose();
	};

	const handleClosePeriod = async (targetMonth?: string) => {
		const monthToClose = (targetMonth ?? periodMonth).trim();
		if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthToClose)) {
			setActionError("Выберите месяц в формате ГГГГ-ММ, например 2026-08.");
			return;
		}
		setMutatingPeriod(monthToClose);
		setActionError(null);
		try {
			const updated = await closeAccountingPeriodApi({
				periodMonth: monthToClose,
				notes: targetMonth ? undefined : notes,
			});
			setPeriods((prev) => {
				const filtered = prev.filter((item) => item.periodMonth !== updated.periodMonth);
				return [updated, ...filtered].sort((a, b) =>
					b.periodMonth.localeCompare(a.periodMonth),
				);
			});
			if (!targetMonth) {
				setNotes("");
			}
			showToast(`Период ${formatPeriodMonthLabel(updated.periodMonth)} закрыт`, "success");
		} catch (err: unknown) {
			clientLogger.warn("[AccountingPeriodsModal] Close period failed", err);
			const isConflict = err instanceof HttpResponseError && err.status === 409;
			const msg = isConflict
				? err.message || `Период ${formatPeriodMonthLabel(monthToClose)} уже закрыт. Обновите список.`
				: err instanceof Error
					? err.message
					: "Не удалось закрыть отчётный период. Повторите попытку.";
			setActionError(msg);
			showToast(msg, isConflict ? "warning" : "error");
			if (isConflict) {
				void loadPeriods();
			}
		} finally {
			setMutatingPeriod(null);
		}
	};

	const handleReopenPeriod = async (targetMonth: string) => {
		setMutatingPeriod(targetMonth);
		setActionError(null);
		try {
			const updated = await reopenAccountingPeriodApi({
				periodMonth: targetMonth,
			});
			setPeriods((prev) => {
				const filtered = prev.filter((item) => item.periodMonth !== updated.periodMonth);
				return [updated, ...filtered].sort((a, b) =>
					b.periodMonth.localeCompare(a.periodMonth),
				);
			});
			showToast(`Период ${formatPeriodMonthLabel(updated.periodMonth)} переоткрыт`, "success");
		} catch (err: unknown) {
			clientLogger.warn("[AccountingPeriodsModal] Reopen period failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось переоткрыть отчётный период. Повторите попытку.";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setMutatingPeriod(null);
		}
	};

	const { year: selectedYear, month: selectedMonth } = splitPeriodMonth(periodMonth, clinicTimezone);
	const yearOptions = useMemo(
		() => buildAccountingYearOptions(getDefaultPeriodMonth(clinicTimezone), clinicTimezone),
		[clinicTimezone],
	);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleCloseModal}
			title="Отчётные периоды"
			subtitle="Закрытый месяц защищает кассовые операции и зарплату от правок задним числом"
			size="md"
			testId="accounting-periods-modal"
		>
			<div className="space-y-4">
				<section
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-4 space-y-3"
					aria-label="Закрытие отчётного периода"
				>
					<div className="grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-3 items-end">
						<div className="grid grid-cols-[1fr_92px] gap-2 min-w-0">
							<DenteSelect
								label="Отчётный месяц"
								value={selectedMonth}
								onChange={(nextMonth) => {
									setPeriodMonth(`${selectedYear}-${nextMonth}`);
									setActionError(null);
								}}
								options={ACCOUNTING_MONTH_OPTIONS}
								testId="accounting-period-month-select"
							/>
							<DenteSelect
								label="Год"
								value={selectedYear}
								onChange={(nextYear) => {
									setPeriodMonth(`${nextYear}-${selectedMonth}`);
									setActionError(null);
								}}
								options={yearOptions}
								testId="accounting-period-year-select"
							/>
						</div>
						<label className="block space-y-1 min-w-0">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Примечание (необязательно)
							</span>
							<DenteInput
								type="text"
								value={notes}
								placeholder="Сверка кассы и ведомости"
								onChange={(e) => setNotes(e.target.value)}
								data-testid="accounting-period-notes-input"
								className="max-sm:min-h-[44px]"
							/>
						</label>
					</div>

					{actionError && (
						<div
							role="alert"
							data-testid="accounting-period-action-error"
							className="flex items-start gap-2 rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]"
						>
							<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
							<span>{actionError}</span>
						</div>
					)}

					<div className="flex justify-end">
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							clinicalAutonomy
							loading={mutatingPeriod === periodMonth}
							leftIcon={<Lock className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
							onClick={() => void handleClosePeriod()}
							data-testid="btn-close-accounting-period"
							className="max-sm:w-full max-sm:min-h-[44px]"
						>
							Закрыть период
						</DenteButton>
					</div>
				</section>

				<section className="space-y-2" aria-label="Журнал отчётных периодов">
					<div className="flex items-center justify-between gap-2">
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							История периодов
						</h4>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
							onClick={() => void loadPeriods()}
							data-testid="btn-refresh-accounting-periods"
						>
							Обновить
						</DenteButton>
					</div>

					{isLoading ? (
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4 text-xs text-[var(--ink-muted)]">
							Загружаем список периодов
						</div>
					) : loadError ? (
						<div
							role="alert"
							data-testid="accounting-periods-load-error"
							className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 space-y-2"
						>
							<p className="text-xs text-[var(--bad-fg)] m-0">{loadError}</p>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void loadPeriods()}
								data-testid="btn-retry-accounting-periods"
							>
								Повторить
							</DenteButton>
						</div>
					) : periods.length === 0 ? (
						<div
							data-testid="accounting-periods-empty"
							className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/30 p-4 text-xs text-[var(--ink-muted)]"
						>
							Закрытых месяцев пока нет. Выберите месяц выше и закройте период после сверки смен и зарплаты.
						</div>
					) : (
						<div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--paper)]">
							{periods.map((period) => {
								const isClosed = period.status === "closed";
								const isBusy = mutatingPeriod === period.periodMonth;
								return (
									<div
										key={period.id}
										data-testid={`accounting-period-row-${period.periodMonth}`}
										className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-3"
									>
										<div className="min-w-0 space-y-1">
											<div className="flex items-center gap-2 flex-wrap">
												<span className="text-sm font-semibold text-[var(--ink)]">
													{formatPeriodMonthLabel(period.periodMonth)}
												</span>
												<DenteBadge tone={isClosed ? "warning" : "success"}>
													{isClosed ? "Закрыт" : "Открыт"}
												</DenteBadge>
											</div>
											<p className="text-xs text-[var(--ink-muted)] m-0">
												{period.startDate} — {period.endDate}
												{period.notes ? ` · ${period.notes}` : ""}
											</p>
										</div>

										<div className="shrink-0">
											{isClosed ? (
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={isBusy}
													leftIcon={<LockOpen className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
													onClick={() => void handleReopenPeriod(period.periodMonth)}
													data-testid={`btn-reopen-period-${period.periodMonth}`}
													className="max-sm:w-full max-sm:min-h-[44px]"
												>
													Переоткрыть период
												</DenteButton>
											) : (
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={isBusy}
													leftIcon={<Lock className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
													onClick={() => void handleClosePeriod(period.periodMonth)}
													data-testid={`btn-close-period-${period.periodMonth}`}
													className="max-sm:w-full max-sm:min-h-[44px]"
												>
													Закрыть период
												</DenteButton>
											)}
										</div>
									</div>
								);
							})}
						</div>
					)}
				</section>
			</div>
		</ResponsiveModalSurface>
	);
};
