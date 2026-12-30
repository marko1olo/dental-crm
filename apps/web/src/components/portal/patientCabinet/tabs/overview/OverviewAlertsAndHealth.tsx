import React from "react";
import { AlertCircle, QrCode, ShieldAlert, ShieldCheck, Smartphone } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { DentalHealthIndexResult, PatientCabinetSummary, PatientInvoiceItem } from "../../patientCabinetEngine";
import { formatRubles } from "../../patientCabinetEngine";
import type { PatientCabinetTab } from "../../modal/types.js";

export interface OverviewAlertsAndHealthProps {
	readonly summary: PatientCabinetSummary;
	readonly healthIndex: DentalHealthIndexResult;
	readonly firstUnpaid: PatientInvoiceItem | undefined;
	readonly onOpenReceptionQr?: (() => void) | undefined;
	readonly onOpenTab: (tab: PatientCabinetTab) => void;
	readonly onOpenSbpForInvoice: (inv: PatientInvoiceItem) => void;
}

export const OverviewAlertsAndHealth: React.FC<OverviewAlertsAndHealthProps> = ({
	summary,
	healthIndex,
	firstUnpaid,
	onOpenTab,
	onOpenSbpForInvoice,
}) => {
	return (
		<>
			{(summary.unpaidInvoicesCount ?? 0) > 0 && (
				<div className="pc-alert-banner warning" data-testid="unpaid-invoices-alert">
					<div className="pc-alert-body flex items-center gap-3 min-w-0 flex-1">
						<AlertCircle size={20} className="pc-icon-warning text-[var(--pc-warning-fg)] shrink-0" />
						<div className="min-w-0">
							<strong className="block text-sm font-semibold text-[var(--pc-text-main)]">
								Счёт к оплате: {formatRubles(summary.totalUnpaidAmountRub)}
							</strong>
							<p className="pc-alert-subtext hidden sm:block">Моментальная оплата без комиссии через СБП.</p>
						</div>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:min-h-[44px] max-md:!px-3"
						leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
						onClick={() => {
							if (firstUnpaid) onOpenSbpForInvoice(firstUnpaid);
							else onOpenTab("invoices");
						}}
					>
						<span className="hidden sm:inline">Оплатить через СБП</span>
						<span className="sm:hidden">Оплатить</span>
					</DenteButton>
				</div>
			)}

			{summary.pendingConsentsCount > 0 && (
				<div className="pc-alert-banner danger" data-testid="pending-consents-alert">
					<div className="pc-alert-body flex items-center gap-3 min-w-0 flex-1">
						<ShieldAlert size={20} className="pc-icon-danger text-[var(--pc-danger-fg)] shrink-0" />
						<div className="min-w-0">
							<strong className="block text-sm font-semibold text-[var(--pc-text-main)]">
								{`Нужно подписать ${summary.pendingConsentsCount} ${
									summary.pendingConsentsCount % 10 === 1 && summary.pendingConsentsCount % 100 !== 11
										? "согласие"
										: summary.pendingConsentsCount % 10 >= 2 &&
											  summary.pendingConsentsCount % 10 <= 4 &&
											  (summary.pendingConsentsCount % 100 < 12 || summary.pendingConsentsCount % 100 > 14)
											? "согласия"
											: "согласий"
								}`}
							</strong>
							<p className="pc-alert-subtext hidden sm:block">Подтвердите согласие на лечение по SMS.</p>
						</div>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:min-h-[44px] max-md:!px-3"
						leftIcon={<Smartphone className="w-4 h-4 shrink-0" />}
						onClick={() => onOpenTab("documents")}
					>
						<span className="hidden sm:inline">Подписать по SMS</span>
						<span className="sm:hidden">Подписать</span>
					</DenteButton>
				</div>
			)}

			<div className="pc-card dental-health-index-card" data-testid="pc-overview-health-index">
				<div className="pc-card-header">
					<div className="pc-card-title flex items-center gap-2.5">
						<ShieldCheck size={18} className="pc-icon-primary text-[var(--pc-accent-text)] shrink-0" />
						<div>
							<strong>Состояние зубов</strong>
							<div className="pc-card-subtitle text-xs font-normal text-[var(--pc-text-muted)]">{healthIndex.statusLabelRu} • Формула FDI</div>
						</div>
					</div>
					<span className="pc-status-badge paid pc-sanitation-badge">
						{healthIndex.sanitationPercent}%
					</span>
				</div>
				<div className="pc-progress-bar-bg">
					<div
						className="pc-progress-bar-fill"
						style={{
							width: `${healthIndex.sanitationPercent}%`,
							backgroundColor: healthIndex.sanitationPercent >= 90 ? "var(--pc-success)" : "var(--pc-primary)",
						}}
					/>
				</div>
				<div className="pc-health-index-summary flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-[var(--line)] text-xs text-[var(--ink-muted)]">
					<span className="min-w-0 flex-1 leading-snug">{healthIndex.formattedIndexRu}</span>
					<DenteButton
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:min-h-[44px]"
						onClick={() => onOpenTab("plans")}
					>
						<span className="hidden sm:inline">Смотреть формулу</span>
						<span className="sm:hidden">Формула</span>
					</DenteButton>
				</div>
			</div>
		</>
	);
};
