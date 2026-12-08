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
					<div className="pc-alert-body">
						<AlertCircle size={20} className="pc-icon-warning shrink-0" />
						<div>
							<strong>Счёт к оплате: {formatRubles(summary.totalUnpaidAmountRub)}</strong>
							<p className="pc-alert-subtext">Моментальная оплата без комиссии через СБП.</p>
						</div>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
						onClick={() => {
							if (firstUnpaid) onOpenSbpForInvoice(firstUnpaid);
							else onOpenTab("invoices");
						}}
					>
						Оплатить через СБП
					</DenteButton>
				</div>
			)}

			{summary.pendingConsentsCount > 0 && (
				<div className="pc-alert-banner danger" data-testid="pending-consents-alert">
					<div className="pc-alert-body">
						<ShieldAlert size={20} className="pc-icon-danger shrink-0" />
						<div>
							<strong>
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
							<p className="pc-alert-subtext">Подтвердите согласие на лечение по SMS.</p>
						</div>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						leftIcon={<Smartphone className="w-4 h-4 shrink-0" />}
						onClick={() => onOpenTab("documents")}
					>
						Подписать по SMS
					</DenteButton>
				</div>
			)}

			<div className="pc-card dental-health-index-card" data-testid="pc-overview-health-index">
				<div className="pc-card-header">
					<div className="pc-card-title">
						<ShieldCheck size={18} className="pc-icon-primary" />
						<div>
							<strong>Состояние зубов</strong>
							<div className="pc-card-subtitle">{healthIndex.statusLabelRu} • Формула FDI</div>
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
				<div className="pc-health-index-footer">
					<span>{healthIndex.formattedIndexRu}</span>
					<DenteButton variant="secondary" size="sm" onClick={() => onOpenTab("plans")}>
						Смотреть формулу
					</DenteButton>
				</div>
			</div>
		</>
	);
};
