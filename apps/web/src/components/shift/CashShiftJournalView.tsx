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

import React, { useState, useEffect } from "react";
import {
	CheckCircle2,
	Printer,
	RefreshCw,
	Layers,
	FileText,
	Plus,
	X,
} from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteSegmented,
	DenteVirtualTable,
} from "../ui";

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
	ofdStatus: "delivered" | "pending";
	zReportNumber?: string | null;
}

export interface CashShiftJournalViewProps {
	readonly clinicName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly cashierFullName?: string | undefined;
	readonly initialShifts?: CashShiftItem[] | undefined;
	readonly onOpenShiftCloseModal?: ((shiftNumber?: number) => void) | undefined;
	readonly onOpenNewShift?: (() => void) | undefined;
}

const DEFAULT_EMPTY_SHIFTS: CashShiftItem[] = [];

export const CashShiftJournalView: React.FC<CashShiftJournalViewProps> = ({
	clinicName = "Стоматологическая клиника",
	clinicInn,
	clinicAddress,
	cashierFullName = "Администратор / Кассир",
	initialShifts = DEFAULT_EMPTY_SHIFTS,
	onOpenShiftCloseModal,
	onOpenNewShift,
}) => {
	const [shifts, setShifts] = useState<CashShiftItem[]>(initialShifts);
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

	const handleRefresh = async () => {
		if (isRefreshing) return;
		setIsRefreshing(true);
		try {
			const res = await fetch("/api/cashbox/shifts", {
				headers: denteClinicalReadHeaders(),
			});
			if (!res.ok) {
				clientLogger.warn("[CashShiftJournalView] Ошибка загрузки смен", { status: res.status }, { module: "Shift" });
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
			if (list) {
				setShifts(
					list.filter(
						(item): item is CashShiftItem =>
							Boolean(item) && typeof item === "object" && "id" in item && "shiftNumber" in item,
					),
				);
			}
		} catch (err) {
			clientLogger.warn("[CashShiftJournalView] Не удалось обновить журнал смен", err, { module: "Shift" });
		} finally {
			setTimeout(() => setIsRefreshing(false), 300);
		}
	};

	useEffect(() => {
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
					<div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--primary)]/10 text-[var(--primary)] shrink-0">
						<Layers className="w-5 h-5" />
					</div>
					<div>
						<h1 className="text-xl font-semibold text-[var(--ink)] tracking-tight">
							Журнал кассовых смен
						</h1>
						<p className="text-xs text-[var(--ink-muted)]">
							{`${clinicName} • Текущий кассир: ${cashierFullName}`}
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

			{/* Table & Mobile Cards via UI Kit */}
			<DenteVirtualTable
				rows={filteredShifts}
				getRowKey={(shift) => shift.id}
				rowHeightPx={56}
				containerHeightPx={460}
				ariaLabel="Журнал кассовых смен"
				emptyState={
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
								<div>{new Date(shift.openedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</div>
								{shift.closedAt && (
									<div className="opacity-80">
										до {new Date(shift.closedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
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
						render: (shift) => (
							<span
								className={`inline-flex items-center gap-1 font-medium text-xs ${
									shift.ofdStatus === "delivered"
										? "text-[var(--success-ink)]"
										: "text-[var(--ink-muted)]"
								}`}
							>
								<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								{shift.ofdStatus === "delivered" ? "ОФД: Доставлен ✓" : "ОФД: Ожидает"}
							</span>
						),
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
								Открыта: {new Date(shift.openedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
								{shift.closedAt && ` · Закрыта: ${new Date(shift.closedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`}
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
							<span className="text-xs text-[var(--success-ink)] font-medium inline-flex items-center gap-1">
								<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								ОФД: Доставлен
							</span>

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
				<div
					className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
					data-testid="shift-print-preview-modal"
					role="dialog"
					aria-modal="true"
				>
					<div className="w-full max-w-md bg-[var(--paper)] border border-[var(--line)] rounded-2xl shadow-2xl overflow-hidden overflow-x-clip flex flex-col max-h-[90vh]">
						{/* Header */}
						<div className="h-14 px-6 flex items-center justify-between border-b border-[var(--line)] shrink-0">
							<div className="flex items-center gap-2">
								<FileText className="w-4 h-4 shrink-0 text-[var(--primary-text,var(--accent-text))]" aria-hidden="true" />
								<span className="text-base font-semibold text-[var(--ink)]">
									{activeShiftForPrint.type === "Z" ? "Фискальный Z-отчёт" : "Промежуточный X-отчёт"}
								</span>
							</div>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setActiveShiftForPrint(null)}
								aria-label="Закрыть"
							>
								<X className="w-4 h-4 shrink-0" aria-hidden="true" />
							</DenteButton>
						</div>

						{/* Thermal Slip Body */}
						<div className="p-6 overflow-y-auto space-y-4">
							<div
								id="printable-shift-z-report"
								className="p-4 rounded-xl bg-white text-slate-900 border border-dashed border-slate-300 font-mono text-xs space-y-2 select-text shadow-xs"
							>
								<div className="text-center border-b border-dashed border-slate-300 pb-2 space-y-0.5">
									<div className="font-semibold text-sm tracking-tight">{clinicName}</div>
									{(clinicInn || clinicAddress) && (
										<div className="text-xs text-slate-600">
											{[clinicInn ? `ИНН: ${clinicInn}` : "", clinicAddress || ""].filter(Boolean).join(" · ")}
										</div>
									)}
									<div className="text-xs text-slate-600">
										Кассир: {activeShiftForPrint.shift.cashierName}
									</div>
									<div className="font-semibold text-xs pt-1">
										{activeShiftForPrint.type === "Z"
											? "Сменный Z-отчёт (с гашением)"
											: "Сменный X-отчёт (без гашения)"}
									</div>
								</div>

								<div className="flex justify-between text-xs pt-1">
									<span>Смена №{activeShiftForPrint.shift.shiftNumber}</span>
									<span>Док: {activeShiftForPrint.shift.zReportNumber || `${activeShiftForPrint.type}-${activeShiftForPrint.shift.shiftNumber}`}</span>
								</div>

								<div className="flex justify-between text-xs text-slate-600">
									<span>Открыта: {new Date(activeShiftForPrint.shift.openedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</span>
									{activeShiftForPrint.shift.closedAt && (
										<span>Закрыта: {new Date(activeShiftForPrint.shift.closedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</span>
									)}
								</div>

								<div className="border-t border-b border-dashed border-slate-300 py-1.5 space-y-1 text-xs">
									<div className="flex justify-between">
										<span className="text-slate-600">Наличные:</span>
										<span className="font-semibold font-mono tabular-nums">{activeShiftForPrint.shift.incomeCashRub.toLocaleString("ru-RU")} ₽</span>
									</div>
									<div className="flex justify-between">
										<span className="text-slate-600">Безналичные (карта):</span>
										<span className="font-semibold font-mono tabular-nums">{activeShiftForPrint.shift.incomeElectronicRub.toLocaleString("ru-RU")} ₽</span>
									</div>
									<div className="flex justify-between">
										<span className="text-slate-600">СБП QR-код:</span>
										<span className="font-semibold font-mono tabular-nums">{activeShiftForPrint.shift.incomeSbpRub.toLocaleString("ru-RU")} ₽</span>
									</div>
									<div className="flex justify-between">
										<span className="text-slate-600">Зачёт авансов:</span>
										<span className="font-semibold font-mono tabular-nums">{activeShiftForPrint.shift.advanceOffsetRub.toLocaleString("ru-RU")} ₽</span>
									</div>
									<div className="flex justify-between text-xs font-semibold pt-1 border-t border-dashed border-slate-300 text-[var(--primary-text,var(--accent-text))]">
										<span>Итог выручки:</span>
										<span className="font-mono tabular-nums">{activeShiftForPrint.shift.incomeTotalRub.toLocaleString("ru-RU")} ₽</span>
									</div>
								</div>

								<div className="flex justify-between text-xs text-slate-600">
									<span>Входящий остаток:</span>
									<span className="font-mono tabular-nums">{activeShiftForPrint.shift.startBalanceRub.toLocaleString("ru-RU")} ₽</span>
								</div>

								<div className="pt-2 text-center text-xs text-emerald-700 flex items-center justify-center gap-1">
									<CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
									<span>
										{activeShiftForPrint.type === "Z"
											? "Смена закрыта · Z-отчёт передан в ОФД"
											: "Промежуточный срез · Смена открыта"}
									</span>
								</div>
							</div>
						</div>

						{/* Actions */}
						<div className="h-16 px-6 flex items-center justify-end gap-3 border-t border-[var(--line)] bg-[var(--paper-soft)]/50 shrink-0">
							<DenteButton
								type="button"
								variant="primary"
								onClick={() => window.print()}
								data-testid="btn-execute-shift-print"
								leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Печать</span>
							</DenteButton>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};

export default CashShiftJournalView;
