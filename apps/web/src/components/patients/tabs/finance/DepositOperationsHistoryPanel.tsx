import React from "react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { AlertCircle, ArrowDownRight, ArrowUpRight, FileCheck, History, Plus } from "lucide-react";
import { VirtualizedTimeline } from "../../../common/VirtualizedTimeline";
import { DenteButton } from "../../../ui";
import type { DepositOperationRecord } from "./types";

export interface DepositOperationsHistoryPanelProps {
	readonly operationsLog: DepositOperationRecord[];
	readonly historyError?: string | null | undefined;
	readonly onRetryHistory?: (() => void) | undefined;
	readonly patientId?: string | null | undefined;
	readonly onOpenTaxCertificate?: (() => void) | undefined;
	readonly onNewAppointment?: ((patientId?: string) => void) | undefined;
}

export const DepositOperationsHistoryPanel: React.FC<DepositOperationsHistoryPanelProps> = ({
	operationsLog,
	historyError,
	onRetryHistory,
	patientId,
	onOpenTaxCertificate,
	onNewAppointment,
}) => {
	return (
		<div className="p-3.5 sm:p-4 rounded-2xl bg-[var(--paper)] border border-[var(--glass-border)] shadow-xs flex flex-col gap-2.5" data-testid="deposit-transactions-history-panel">
			<div className="flex items-center justify-between pb-2 border-b border-[var(--glass-border)]">
				<div className="flex items-center gap-2">
					<History className="w-4 h-4 text-[var(--teal-text)] shrink-0" />
					<h3 className="text-sm font-black m-0 text-[var(--ink)]">История операций по депозиту</h3>
				</div>
				<div className="flex items-center gap-2">
					{onOpenTaxCertificate && (
						<DenteButton type="button" variant="secondary" size="sm" onClick={onOpenTaxCertificate} data-testid="btn-finance-tax-certificate" className="px-3 border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--teal-text)] text-xs font-semibold gap-1.5 hover:bg-[var(--teal-soft)]" title="Оформить справку для налогового вычета" leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--teal-text)] shrink-0" />}>
							<span className="hidden sm:inline">Справка для налогового вычета</span><span className="sm:hidden">Вычет</span>
						</DenteButton>
					)}
					{onNewAppointment && (
						<DenteButton type="button" variant="secondary" size="sm" onClick={() => onNewAppointment(patientId || undefined)} className="px-3 text-xs font-semibold gap-1.5 shadow-2xs" leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}>
							<span>Новый визит</span>
						</DenteButton>
					)}
				</div>
			</div>

			{historyError && (
				<div className="p-3 rounded-xl border border-[var(--bad-line)] bg-[var(--bad-bg)] text-[var(--bad-fg)] flex items-center justify-between gap-2 text-xs" role="alert">
					<div className="flex items-center gap-2">
						<AlertCircle className="w-4 h-4 text-current shrink-0" />
						<span>{historyError}</span>
					</div>
					{onRetryHistory && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onRetryHistory}
							className="px-2.5 text-xs font-medium shrink-0"
						>
							Повторить
						</DenteButton>
					)}
				</div>
			)}

			<VirtualizedTimeline<DepositOperationRecord>
				items={operationsLog}
				estimateHeight={64}
				overscan={2}
				threshold={8}
				getItemKey={(op) => op.id}
				dataTestId="deposit-records-virtualized-scroller"
				emptyState={
					<div
						className="p-6 text-center text-xs text-[var(--muted)] flex flex-col items-center justify-center gap-1.5"
						data-testid="deposit-operations-empty-state"
					>
						<History className="w-6 h-6 opacity-30 text-[var(--muted)]" />
						<span>Депозитных операций пока нет</span>
					</div>
				}
				renderItem={(op) => {
					const isTopup = op.type === "deposit" || op.type === "family_share";
					return (
						<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--glass-border)] flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap text-xs transition-colors mb-2" data-testid={`deposit-record-${op.id}`}>
							<div className="flex items-center gap-3 min-w-0">
								<div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${isTopup ? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]" : "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"}`}>
									{isTopup ? <ArrowUpRight className="w-4 h-4 text-current shrink-0" /> : <ArrowDownRight className="w-4 h-4 text-current shrink-0" />}
								</div>
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2 flex-wrap">
										<span className="font-bold text-[var(--ink)]">{op.typeLabelRu}</span>
										<span className="text-xs px-1.5 py-0.5 rounded-md bg-[var(--paper)] text-[var(--muted)] border border-[var(--glass-border)]">{op.methodLabelRu}</span>
									</div>
									<p className="text-[11px] text-[var(--muted)] m-0 truncate mt-0.5">{op.note}</p>
								</div>
							</div>
							<div className="flex items-center gap-3 shrink-0 text-right">
								<div>
									<span className={`dente-money text-sm font-black block font-sans tabular-nums ${isTopup ? "text-[var(--ok-fg)]" : "text-[var(--bad-fg)]"}`}>
										{isTopup ? "+" : "−"}{formatKopecksHumanRu(rublesToKopecks(Math.abs(op.amountRub)))}
									</span>
									<span className="text-xs text-[var(--muted)] block">{op.date} • {op.time}</span>
								</div>
								<span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)] shrink-0">
									Проведено
								</span>
							</div>
						</div>
					);
				}}
			/>
		</div>
	);
};
