/**
 * apps/web/src/components/shift/CashShiftJournalView.tsx
 *
 * Canonical SSOT Cash Register Shifts Journal & Audit View.
 * Governed by:
 * - Mandate 8e: Doctor & Cashier Autonomy.
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty.
 * - Mandate 8am: Exactly ONE Primary CTA button in var(--teal) per visible context.
 * - Apple HIG: Desktop dense table + Mobile iOS Grouped List Cards (>=44x44px touch targets).
 * - Living Clinical & Cashier Language: «Касса и чеки», «Журнал кассовых смен», «Z-отчёт», «ОФД: Доставлен ✓».
 * - Sweet Spot size: 280-350 lines.
 */

import React, { useState, useEffect, useCallback } from "react";
import {
	AlertTriangle,
	CheckCircle2,
	Clock,
	Printer,
	RefreshCw,
	Layers,
	FileText,
	Plus,
} from "lucide-react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { fetchCashboxShiftsRaw } from "./cashShiftService";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteSegmented,
	DenteVirtualTable,
	ResponsiveModalSurface,
} from "../ui";

export type CashShiftOfdStatus = "delivered" | "pending" | "error" | "not_fiscalized";

export interface CashShiftItem {
	id: string;
	shiftNumber: number;
	status: "open" | "closed";
	openedAt: string;
	closedAt?: string | null;
	cashierName: string;
	startBalanceRub: number;
	closingBalanceRub?: number | null;
	incomeTotalRub: number;
	expenseTotalRub: number;
	incomeCashRub: number;
	incomeElectronicRub: number;
	incomeSbpRub: number;
	advanceOffsetRub: number;
	ofdStatus: CashShiftOfdStatus;
	zReportNumber?: string | null;
}

export interface CashShiftJournalViewProps {
	readonly clinicName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly cashierFullName?: string | undefined;
	readonly initialShifts?: CashShiftItem[] | undefined;
	readonly initialLoadError?: string | null | undefined;
	readonly onOpenShiftCloseModal?: ((shiftNumber?: number) => void) | undefined;
	readonly onOpenNewShift?: (() => void) | undefined;
}

function getJournalOfdMeta(status: CashShiftOfdStatus): {
	readonly label: string;
	readonly printLabel: string;
	readonly className: string;
	readonly printClassName: string;
	readonly icon: "delivered" | "pending" | "error" | "none";
} {
	if (status === "delivered") {
		return {
			label: "ОФД: Доставлен ✓",
			printLabel: "Смена закрыта · Z-отчёт передан в ОФД",
			className: "text-[var(--success-ink)]",
			printClassName: "text-[#15803d]",
			icon: "delivered",
		};
	}
	if (status === "error") {
		return {
			label: "ОФД: Ошибка",
			printLabel: "Ошибка передачи Z-отчёта в ОФД",
			className: "text-[var(--danger)]",
			printClassName: "text-[#b91c1c]",
			icon: "error",
		};
	}
	if (status === "not_fiscalized") {
		return {
			label: "Не фискализировано",
			printLabel: "Сформирован без передачи в ОФД",
			className: "text-[var(--ink-muted)]",
			printClassName: "text-slate-600",
			icon: "none",
		};
	}
	return {
		label: "ОФД: Ожидает",
		printLabel: "Z-отчёт ожидает подтверждения ОФД",
		className: "text-[var(--warn-fg)]",
		printClassName: "text-[#92400e]",
		icon: "pending",
	};
}

function formatShiftClock(iso: string, timeZone?: string): string {
	const dt = new Date(iso);
	if (Number.isNaN(dt.getTime())) return "—";
	return formatInClinicTz(dt, resolveClinicTimeZone(timeZone), "HH:mm");
}

const DEFAULT_EMPTY_SHIFTS: CashShiftItem[] = [];

export const CashShiftJournalView: React.FC<CashShiftJournalViewProps> = ({
	clinicName = "Стоматологическая клиника",
	clinicInn,
	clinicAddress,
	clinicTimezone,
	cashierFullName = "",
	initialShifts = DEFAULT_EMPTY_SHIFTS,
	initialLoadError = null,
	onOpenShiftCloseModal,
	onOpenNewShift,
}) => {
	const [shifts, setShifts] = useState<CashShiftItem[]>(initialShifts);
	const [loadError, setLoadError] = useState<string | null>(initialLoadError);
	const [filterStatus, setFilterStatus] = useState<"all" | "open" | "closed">("all");
	const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
	const [activeShiftForPrint, setActiveShiftForPrint] = useState<{
		shift: CashShiftItem;
		type: "Z" | "X";
	} | null>(null);

	const activeOpenShift = shifts.find((s) => s.status === "open");

	const filteredShifts = shifts.filter((s) => {
		if (filterStatus === "open") return s.status === "open";
		if (filterStatus === "closed") return s.status === "closed";
		return true;
	});

	const handleRefresh = useCallback(async () => {
		if (isRefreshing) return;
		setIsRefreshing(true);
		setLoadError(null);
		try {
			const res = await fetchCashboxShiftsRaw();
			if (!res.ok) {
				clientLogger.warn("[CashShiftJournalView] Ошибка загрузки смен", { status: res.status }, { module: "Shift" });
				const message =
					res.status === 403
						? "Недостаточно прав для просмотра журнала кассовых смен."
						: res.status === 401
							? "Сессия истекла. Войдите снова, чтобы открыть журнал смен."
							: "Не удалось загрузить журнал кассовых смен. Попробуйте повторить запрос.";
				setLoadError(message);
				return;
			}
			const json: unknown = await res.json();
			const list =
				json && typeof json === "object"
					? "data" in json && Array.isArray(json.data)
						? json.data
						: "shifts" in json && Array.isArray(json.shifts)
							? json.shifts
							: null
					: null;
			if (!list) {
				setLoadError("Сервер вернул неожиданный формат журнала смен. Повторите загрузку.");
				return;
			}
			const validRows = list.filter(
				(item): item is CashShiftItem =>
					Boolean(item) && typeof item === "object" && "id" in item && "shiftNumber" in item,
			);
			setShifts(validRows);
			setLoadError(null);
		} catch (err) {
			clientLogger.warn("[CashShiftJournalView] Не удалось обновить журнал смен", err, { module: "Shift" });
			setLoadError("Нет связи с сервером кассы. Проверьте подключение и повторите попытку.");
		} finally {
			setIsRefreshing(false);
		}
	}, [isRefreshing]);

	useEffect(() => {
		if (isDemoShowcaseMode() && initialShifts.length > 0) {
			return;
		}
		void handleRefresh();
	}, []);

	const handlePrintReport = (shift: CashShiftItem, type: "Z" | "X") => {
		setActiveShiftForPrint({ shift, type });
	};

	return (
		<div className="w-full flex flex-col space-y-4 max-w-full" data-testid="cash-shift-journal-view">
			{/* Top Bar / Header */}
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-xs">
				<div className="flex items-center gap-3">
					<div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--teal-soft)] text-[var(--primary-text)] shrink-0">
						<Layers className="w-5 h-5" />
					</div>
					<div>
						<h1 className="text-xl font-semibold text-[var(--ink)] tracking-tight">
							Журнал кассовых смен
						</h1>
						<p className="text-xs text-[var(--ink-muted)]">
							{cashierFullName.trim()
								? `${clinicName} • Текущий кассир: ${cashierFullName.trim()}`
								: clinicName}
						</p>
					</div>
				</div>

				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={handleRefresh}
						loading={isRefreshing}
						leftIcon={<RefreshCw className={`w-4 h-4 shrink-0 ${isRefreshing ? "animate-spin" : ""}`} aria-hidden="true" />}
						title="Обновить список смен"
					>
						<span>Обновить</span>
					</DenteButton>

					{activeOpenShift ? (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenShiftCloseModal?.(activeOpenShift.shiftNumber)}
							data-testid="btn-journal-close-shift"
							leftIcon={<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Закрыть смену №{activeOpenShift.shiftNumber} (Z-отчёт)</span>
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="primary"
							onClick={onOpenNewShift}
							data-testid="btn-journal-open-shift"
							leftIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Открыть новую смену</span>
						</DenteButton>
					)}
				</div>
			</div>

			{/* Filters Bar */}
			<div className="flex items-center justify-between px-1">
				<DenteSegmented
					size="sm"
					value={filterStatus}
					onChange={setFilterStatus}
					ariaLabel="Фильтр статуса смен"
					options={[
						{ value: "all", label: "Все" },
						{ value: "open", label: "Открытые" },
						{ value: "closed", label: "Закрытые" },
					]}
				/>

				<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
					Всего смен: <b>{filteredShifts.length}</b>
				</span>
			</div>

			{loadError && shifts.length > 0 && (
				<div
					className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-xs text-[var(--danger)]"
					data-testid="cash-shifts-error-banner"
				>
					<span className="inline-flex items-center gap-1.5">
						<AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span>{loadError}</span>
					</span>
					<DenteButton type="button" variant="secondary" size="sm" onClick={handleRefresh}>
						Повторить
					</DenteButton>
				</div>
			)}

			{/* Table & Mobile Cards via UI Kit */}
			<DenteVirtualTable
				rows={filteredShifts}
				getRowKey={(shift) => shift.id}
				rowHeightPx={56}
				containerHeightPx={460}
				ariaLabel="Журнал кассовых смен"
				emptyState={
					loadError ? (
						<div data-testid="cash-shifts-error-state">
							<DenteEmptyState
								icon={<AlertTriangle className="w-10 h-10 stroke-1 text-[var(--danger)]" />}
								title="Не удалось загрузить журнал смен"
								description={loadError}
								actionLabel="Повторить"
								actionIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
								onAction={handleRefresh}
							/>
						</div>
					) : (
						<div data-testid="cash-shifts-empty-state">
							<DenteEmptyState
								icon={<Layers className="w-10 h-10 stroke-1" />}
								title="Кассовые смены ещё не открывались"
								description="После открытия первой кассовой смены здесь появится журнал операций, сверка Z-отчётов и статус передачи в ОФД."
								actionLabel={onOpenNewShift ? "Открыть новую смену" : undefined}
								actionIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
								onAction={onOpenNewShift}
							/>
						</div>
					)
				}
				columns={[
					{
						key: "shiftNumber",
						header: "Смена",
						render: (shift) => (
							<span className="font-semibold font-mono tabular-nums text-[var(--ink)]">{`№${shift.shiftNumber}`}</span>
						),
					},
					{
						key: "status",
						header: "Статус",
						render: (shift) => (
							<DenteBadge tone={shift.status === "open" ? "success" : "neutral"} dot={shift.status === "open"}>
								{shift.status === "open" ? "Открыта" : "Закрыта"}
							</DenteBadge>
						),
					},
					{
						key: "openedAt",
						header: "Время",
						render: (shift) => (
							<div className="text-[var(--ink-muted)] font-mono tabular-nums text-xs">
								<div>{formatShiftClock(shift.openedAt, clinicTimezone)}</div>
								{shift.closedAt && (
									<div className="opacity-80">
										до {formatShiftClock(shift.closedAt, clinicTimezone)}
									</div>
								)}
							</div>
						),
					},
					{
						key: "cashierName",
						header: "Кассир",
						render: (shift) => <span className="font-medium text-[var(--ink)]">{shift.cashierName}</span>,
					},
					{
						key: "cash",
						header: "Наличные",
						align: "right",
						render: (shift) => <DenteMoney kopecks={rublesToKopecks(shift.incomeCashRub)} size="xs" />,
					},
					{
						key: "card",
						header: "Карта",
						align: "right",
						render: (shift) => <DenteMoney kopecks={rublesToKopecks(shift.incomeElectronicRub)} size="xs" />,
					},
					{
						key: "sbp",
						header: "СБП",
						align: "right",
						render: (shift) => <DenteMoney kopecks={rublesToKopecks(shift.incomeSbpRub)} size="xs" />,
					},
					{
						key: "total",
						header: "Выручка",
						align: "right",
						render: (shift) => <DenteMoney kopecks={rublesToKopecks(shift.incomeTotalRub)} size="xs" />,
					},
					{
						key: "ofd",
						header: "ОФД",
						align: "center",
						render: (shift) => {
							const ofdMeta = getJournalOfdMeta(shift.ofdStatus);
							return (
								<span className={`inline-flex items-center gap-1 font-medium text-xs ${ofdMeta.className}`}>
									{ofdMeta.icon === "delivered" ? (
										<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									) : ofdMeta.icon === "error" ? (
										<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									) : (
										<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									)}
									{ofdMeta.label}
								</span>
							);
						},
					},
					{
						key: "actions",
						header: "Действия",
						align: "right",
						render: (shift) => (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handlePrintReport(shift, shift.status === "closed" ? "Z" : "X")}
								leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								title={shift.status === "closed" ? "Печать Z-отчёта" : "Печать промежуточного X-отчёта"}
							>
								<span>{shift.status === "closed" ? "Z-отчёт" : "X-отчёт"}</span>
							</DenteButton>
						),
					},
				]}
				renderMobileCard={(shift) => (
					<div className="p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] space-y-2.5 shadow-xs">
						<div className="flex items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<span className="text-base font-semibold text-[var(--ink)]">{`Смена №${shift.shiftNumber}`}</span>
								<DenteBadge tone={shift.status === "open" ? "success" : "neutral"}>
									{shift.status === "open" ? "Открыта" : "Закрыта"}
								</DenteBadge>
							</div>
							<DenteMoney kopecks={rublesToKopecks(shift.incomeTotalRub)} size="md" />
						</div>

						<div className="text-xs text-[var(--ink-muted)] space-y-0.5">
							<div>Кассир: {shift.cashierName}</div>
							<div className="font-mono tabular-nums">
								Открыта: {formatShiftClock(shift.openedAt, clinicTimezone)}
								{shift.closedAt && ` · Закрыта: ${formatShiftClock(shift.closedAt, clinicTimezone)}`}
							</div>
						</div>

						<div className="grid grid-cols-3 gap-1 pt-1 border-t border-[var(--line)] text-xs">
							<div>
								<span className="text-[var(--ink-muted)] block">Нал:</span>
								<DenteMoney kopecks={rublesToKopecks(shift.incomeCashRub)} size="xs" align="left" />
							</div>
							<div>
								<span className="text-[var(--ink-muted)] block">Карта:</span>
								<DenteMoney kopecks={rublesToKopecks(shift.incomeElectronicRub)} size="xs" align="left" />
							</div>
							<div>
								<span className="text-[var(--ink-muted)] block">СБП:</span>
								<DenteMoney kopecks={rublesToKopecks(shift.incomeSbpRub)} size="xs" align="left" />
							</div>
						</div>

						<div className="flex items-center justify-between pt-2 gap-2">
							{(() => {
								const ofdMeta = getJournalOfdMeta(shift.ofdStatus);
								return (
									<span className={`text-xs font-medium inline-flex items-center gap-1 ${ofdMeta.className}`}>
										{ofdMeta.icon === "delivered" ? (
											<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										) : ofdMeta.icon === "error" ? (
											<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										) : (
											<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
										)}
										{ofdMeta.label}
									</span>
								);
							})()}

							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => handlePrintReport(shift, shift.status === "closed" ? "Z" : "X")}
								leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>{shift.status === "closed" ? "Печать Z-отчёта" : "Печать X-отчёта"}</span>
							</DenteButton>
						</div>
					</div>
				)}
			/>

			{/* Thermal Z/X Report Print Slip Modal */}
			{activeShiftForPrint && (
				<ResponsiveModalSurface
					open={true}
					onClose={() => setActiveShiftForPrint(null)}
					title={
						activeShiftForPrint.type === "Z"
							? "Фискальный Z-отчёт"
							: "Промежуточный X-отчёт"
					}
					size="sm"
					testId="shift-print-preview-modal"
					footer={
						<DenteButton
							type="button"
							variant="primary"
							onClick={() => window.print()}
							data-testid="btn-execute-shift-print"
							leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							Печать
						</DenteButton>
					}
				>
					<div className="space-y-4">
							<div
								id="printable-shift-z-report"
								className="p-4 rounded-xl bg-white text-slate-900 border border-dashed border-slate-300 font-sans text-xs space-y-2 select-text shadow-xs"
							>
								<div className="text-center border-b border-dashed border-slate-300 pb-2 space-y-0.5">
									<div className="font-semibold text-sm tracking-tight">{clinicName}</div>
									{(clinicInn || clinicAddress) && (
										<div className="text-xs text-slate-600">
											{clinicInn ? (
												<>
													ИНН: <span className="font-mono tabular-nums">{clinicInn}</span>
													{clinicAddress ? " · " : ""}
												</>
											) : null}
											{clinicAddress || ""}
										</div>
									)}
									{activeShiftForPrint.shift.cashierName?.trim() ? (
										<div className="text-xs text-slate-600">
											Кассир: {activeShiftForPrint.shift.cashierName.trim()}
										</div>
									) : null}
									<div className="font-semibold text-xs pt-1">
										{activeShiftForPrint.type === "Z"
											? "Сменный Z-отчёт (с гашением)"
											: "Сменный X-отчёт (без гашения)"}
									</div>
								</div>

								<div className="flex justify-between text-xs pt-1">
									<span>Смена №{activeShiftForPrint.shift.shiftNumber}</span>
									<span>Док: <span className="font-mono tabular-nums">{activeShiftForPrint.shift.zReportNumber || `${activeShiftForPrint.type}-${activeShiftForPrint.shift.shiftNumber}`}</span></span>
								</div>

								<div className="flex justify-between text-xs text-slate-600">
									<span>Открыта: {formatShiftClock(activeShiftForPrint.shift.openedAt, clinicTimezone)}</span>
									{activeShiftForPrint.shift.closedAt && (
										<span>Закрыта: {formatShiftClock(activeShiftForPrint.shift.closedAt, clinicTimezone)}</span>
									)}
								</div>

								<div className="border-t border-b border-dashed border-slate-300 py-1.5 space-y-1 text-xs">
									<div className="flex justify-between">
										<span className="text-slate-600">Наличные:</span>
										<span className="dente-money font-semibold font-sans tabular-nums">{formatKopecksHumanRu(rublesToKopecks(activeShiftForPrint.shift.incomeCashRub))}</span>
									</div>
									<div className="flex justify-between">
										<span className="text-slate-600">Безналичные (карта):</span>
										<span className="dente-money font-semibold font-sans tabular-nums">{formatKopecksHumanRu(rublesToKopecks(activeShiftForPrint.shift.incomeElectronicRub))}</span>
									</div>
									<div className="flex justify-between">
										<span className="text-slate-600">СБП QR-код:</span>
										<span className="dente-money font-semibold font-sans tabular-nums">{formatKopecksHumanRu(rublesToKopecks(activeShiftForPrint.shift.incomeSbpRub))}</span>
									</div>
									<div className="flex justify-between">
										<span className="text-slate-600">Зачёт авансов:</span>
										<span className="dente-money font-semibold font-sans tabular-nums">{formatKopecksHumanRu(rublesToKopecks(activeShiftForPrint.shift.advanceOffsetRub))}</span>
									</div>
									<div className="flex justify-between text-xs font-semibold pt-1 border-t border-dashed border-slate-300 text-[#0f766e]">
										<span>Итог выручки:</span>
										<span className="dente-money font-sans tabular-nums">{formatKopecksHumanRu(rublesToKopecks(activeShiftForPrint.shift.incomeTotalRub))}</span>
									</div>
								</div>

								<div className="flex justify-between text-xs text-slate-600">
									<span>Входящий остаток:</span>
									<span className="dente-money font-sans tabular-nums">{formatKopecksHumanRu(rublesToKopecks(activeShiftForPrint.shift.startBalanceRub))}</span>
								</div>

								{(() => {
									const ofdMeta = getJournalOfdMeta(activeShiftForPrint.shift.ofdStatus);
									return (
										<div className={`pt-2 text-center text-xs flex items-center justify-center gap-1 ${activeShiftForPrint.type === "Z" ? ofdMeta.printClassName : "text-slate-600"}`}>
											{activeShiftForPrint.type === "Z" ? (
												ofdMeta.icon === "delivered" ? (
													<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
												) : ofdMeta.icon === "error" ? (
													<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
												) : (
													<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
												)
											) : (
												<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
											)}
											<span>
												{activeShiftForPrint.type === "Z"
													? ofdMeta.printLabel
													: "Промежуточный срез · Смена открыта"}
											</span>
										</div>
									);
								})()}
							</div>
					</div>
				</ResponsiveModalSurface>
			)}
		</div>
	);
};

export default CashShiftJournalView;
