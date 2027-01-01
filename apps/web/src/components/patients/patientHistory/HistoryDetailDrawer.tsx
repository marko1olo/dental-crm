import React from "react";
import { Check } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteDrawer } from "../../ui";
import { ToothMolar } from "../../icons/DentalIcons";
import type { ClinicalVisitItem } from "./types";
import { DrawerSoapSection } from "./DrawerSoapSection";
import { DrawerScansAndMaterialsSection } from "./DrawerScansAndMaterialsSection";
import { DrawerFooter } from "./DrawerFooter";

export interface HistoryDetailDrawerProps {
	visit: ClinicalVisitItem | null;
	isOpen: boolean;
	onClose: () => void;
	onExtractRecord?: ((visit: ClinicalVisitItem) => void) | undefined;
	onExtract043?: ((visit: ClinicalVisitItem) => void) | undefined;
	onAddToTreatmentPlan: (visit: ClinicalVisitItem) => void;
	onNavigateToVisit?: ((visitId: string) => void) | undefined;
}

export const HistoryDetailDrawer: React.FC<HistoryDetailDrawerProps> = React.memo(
	function HistoryDetailDrawer({
		visit, isOpen, onClose, onExtractRecord, onExtract043, onAddToTreatmentPlan, onNavigateToVisit,
	}) {
		const clinicTimezone = useEffectiveClinicTimezone();
		const clinicLocale = useClinicLocale();
		const moneyOpts = {
			currencyCode: clinicLocale.currencyCode,
			locale: clinicLocale.staffUiLocale,
			trimWholeFraction: true,
		};
		if (!isOpen || !visit) return null;

		const formattedDateStr = (() => {
			try {
				const d = new Date(visit.date);
				if (!Number.isNaN(d.getTime())) {
					return `${d.toLocaleDateString("ru-RU", { timeZone: clinicTimezone })}${visit.time ? ` ${visit.time}` : ""}`;
				}
			} catch (err) {
				clientLogger.warn("[HistoryDetailDrawer] Date formatting failed:", err);
			}
			return visit.date;
		})();

		return (
			<DenteDrawer
				open={isOpen}
				onClose={onClose}
				title={`Протокол приёма: ${formattedDateStr}`}
				subtitle={`${visit.specialtyLabelRu} • ${visit.doctorName}`}
				side="right"
				widthPx={576}
				testId="history-detail-drawer"
				footer={
					<DrawerFooter
						visit={visit}
						onExtractRecord={onExtractRecord}
						onExtract043={onExtract043}
						onAddToTreatmentPlan={onAddToTreatmentPlan}
						onNavigateToVisit={onNavigateToVisit}
					/>
				}
			>
				<div className="space-y-4 text-xs">
					<div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						{visit.toothNumber ? (
							<span className="clinical-pill clinical-pill-tooth">
								<ToothMolar className="w-3.5 h-3.5 text-[var(--teal-text)]" />
								<span>Зуб {visit.toothNumber}</span>
							</span>
						) : (
							<span className="clinical-pill text-[var(--muted)]">
								<span>Общий приём</span>
							</span>
						)}
						<span className="clinical-pill clinical-pill-diagnosis">
							<span className="font-mono text-[var(--teal-text)] font-black">{visit.diagnosisCode}</span>
							<span>{visit.diagnosisTitle}</span>
						</span>
						<span className="clinical-pill clinical-pill-amount ml-auto">
							{formatMajorDisplayMoney(visit.amountRub, moneyOpts)}
						</span>
						<span className="clinical-pill clinical-pill-status-paid">
							<Check className="w-3 h-3" />
							<span>{visit.isPaid ? "Оплачен" : "Запланирован"}</span>
						</span>
					</div>

					<DrawerSoapSection visit={visit} />
					<DrawerScansAndMaterialsSection visit={visit} />
				</div>
			</DenteDrawer>
		);
	},
);

HistoryDetailDrawer.displayName = "HistoryDetailDrawer";
