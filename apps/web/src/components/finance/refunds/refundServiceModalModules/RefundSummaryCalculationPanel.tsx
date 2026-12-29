import React from "react";
import { Info, ShieldAlert } from "lucide-react";
import type { PartialRefundCalculationResult } from "@dental/shared";
import { DenteMoney, DenteStatusBanner } from "../../../ui";
import {
	formatVatRateHumanLabel,
	type RefundByItemsPreviewResponse,
} from "../../../cashbox/v3F1F2CashboxApi.js";

export interface RefundSummaryCalculationPanelProps {
	readonly calculation: PartialRefundCalculationResult;
	readonly doctorCommissionPct: number;
	readonly doctorName: string;
	readonly itemPreview?: RefundByItemsPreviewResponse | null | undefined;
	readonly itemPreviewLoading?: boolean | undefined;
	readonly itemPreviewError?: string | null | undefined;
	readonly onRetryItemPreview?: (() => void) | undefined;
}

export const RefundSummaryCalculationPanel: React.FC<RefundSummaryCalculationPanelProps> = ({
	calculation,
	doctorCommissionPct,
	doctorName,
	itemPreview = null,
	itemPreviewLoading = false,
	itemPreviewError = null,
	onRetryItemPreview,
}) => {
	return (
		<div className="rounded-2xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] p-4 space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 text-[var(--ink,#0f172a)] font-semibold text-xs sm:text-sm">
					<ShieldAlert className="w-4 h-4 text-[var(--primary)] shrink-0" />
					<span>Итоговый пересчёт возврата</span>
				</div>
				<span className="h-6 px-2.5 inline-flex items-center rounded-full bg-[var(--primary-soft,rgba(13,148,136,0.12))] text-[var(--primary)] text-xs font-medium whitespace-nowrap shrink-0">
					Фискальный чек возврата
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
				<div className="bg-[var(--paper,#ffffff)] p-3 rounded-xl border border-[var(--line,#e2e8f0)] shadow-xs">
					<div className="text-xs text-[var(--ink-muted,#64748b)]">Возврат пациенту</div>
					<div className="text-lg font-bold tracking-tight text-[var(--danger,#dc2626)] mt-0.5 text-left">
						<DenteMoney
							kopecks={calculation.totalRefundKop}
							showKopecks
							align="left"
							className="[font-size:inherit] [line-height:inherit] [font-weight:inherit] [color:inherit]"
						/>
					</div>
					<div className="text-[11px] text-[var(--ink-muted,#64748b)] mt-0.5">Чек «Возврат прихода»</div>
				</div>

				<div className="bg-[var(--paper,#ffffff)] p-3 rounded-xl border border-[var(--line,#e2e8f0)] shadow-xs">
					<div className="text-xs text-[var(--ink-muted,#64748b)]">Вычет из з/п врача</div>
					<div className="text-lg font-bold tracking-tight text-[var(--warning,#d97706)] mt-0.5 text-left">
						<DenteMoney
							kopecks={calculation.totalDoctorClawbackKop > 0 ? -calculation.totalDoctorClawbackKop : 0}
							showKopecks
							align="left"
							className="[font-size:inherit] [line-height:inherit] [font-weight:inherit] [color:inherit]"
						/>
					</div>
					<div className="text-[11px] text-[var(--ink-muted,#64748b)] mt-0.5">
						Ставка: {doctorCommissionPct}%
					</div>
				</div>

				<div className="bg-[var(--paper,#ffffff)] p-3 rounded-xl border border-[var(--line,#e2e8f0)] shadow-xs">
					<div className="text-xs text-[var(--ink-muted,#64748b)]">Остаток по счёту</div>
					<div className="text-lg font-bold tracking-tight text-[var(--success,#16a34a)] mt-0.5 text-left">
						<DenteMoney
							kopecks={calculation.totalRemainingInvoiceKop}
							showKopecks
							align="left"
							className="[font-size:inherit] [line-height:inherit] [font-weight:inherit] [color:inherit]"
						/>
					</div>
					<div className="text-[11px] text-[var(--ink-muted,#64748b)] mt-0.5">
						{calculation.remainingActiveItemsCount} активных услуг
					</div>
				</div>
			</div>

			{itemPreviewError ? (
				<DenteStatusBanner
					tone="warning"
					message={itemPreviewError}
					actionLabel={onRetryItemPreview ? "Повторить" : undefined}
					onAction={onRetryItemPreview}
				/>
			) : null}

			{itemPreview ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2 text-xs"
					data-testid="refund-by-items-server-preview"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-semibold text-[var(--ink)]">
							Предварительный расчёт по позициям чека
						</span>
						<span className="text-[var(--ink-muted)] inline-flex items-center gap-1">
							<span>НДС к уменьшению:</span>
							<DenteMoney
								kopecks={itemPreview.totals.totalRefundVatKopecks}
								showKopecks
								size="xs"
							/>
						</span>
					</div>

					<div className="space-y-1">
						{itemPreview.lines.map((line) => (
							<div
								key={line.allocationId}
								className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]"
							>
								<span className="truncate text-[var(--ink)] font-medium">
									{line.itemName} ({formatVatRateHumanLabel(line.vatRate)})
								</span>
								<DenteMoney kopecks={line.refundTotalKopecks} showKopecks size="xs" />
							</div>
						))}
					</div>

					<div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 border-t border-[var(--line-subtle)] text-[11px] text-[var(--ink-muted)]">
						{itemPreview.totals.tenders.cardKopecks > 0 ? (
							<span className="inline-flex items-center gap-1">
								<span>Карта:</span>
								<DenteMoney kopecks={itemPreview.totals.tenders.cardKopecks} showKopecks size="xs" />
							</span>
						) : null}
						{itemPreview.totals.tenders.sbpKopecks > 0 ? (
							<span className="inline-flex items-center gap-1">
								<span>СБП:</span>
								<DenteMoney kopecks={itemPreview.totals.tenders.sbpKopecks} showKopecks size="xs" />
							</span>
						) : null}
						{itemPreview.totals.tenders.cashKopecks > 0 ? (
							<span className="inline-flex items-center gap-1">
								<span>Наличные:</span>
								<DenteMoney kopecks={itemPreview.totals.tenders.cashKopecks} showKopecks size="xs" />
							</span>
						) : null}
						{itemPreview.totals.tenders.advanceKopecks > 0 ? (
							<span className="inline-flex items-center gap-1">
								<span>На аванс:</span>
								<DenteMoney kopecks={itemPreview.totals.tenders.advanceKopecks} showKopecks size="xs" />
							</span>
						) : null}
						{itemPreview.totals.medicalRefundDeductionDeltaKopecks > 0 ? (
							<span className="inline-flex items-center gap-1">
								<span>Корректировка вычета НДФЛ:</span>
								<DenteMoney
									kopecks={itemPreview.totals.medicalRefundDeductionDeltaKopecks}
									showKopecks
									size="xs"
								/>
							</span>
						) : null}
					</div>
				</div>
			) : itemPreviewLoading ? (
				<div className="text-xs text-[var(--ink-muted)]">
					Расчёт распределения возврата по позициям чека…
				</div>
			) : null}

			<p className="text-xs text-[var(--ink-muted,#64748b)] leading-relaxed m-0 flex items-start gap-2">
				<Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--primary)]" />
				<span>
					{doctorName.trim() ? (
						<>
							Сумма возврата будет автоматически вычтена из сдельной ведомости врача{" "}
							<strong className="text-[var(--ink,#0f172a)]">{doctorName.trim()}</strong>. Клиника не выплатит зарплату за возвращённую работу.
						</>
					) : (
						<>
							Сумма возврата будет автоматически учтена в ведомости начислений. Клиника не выплатит зарплату за возвращённую работу.
						</>
					)}
				</span>
			</p>
		</div>
	);
};
