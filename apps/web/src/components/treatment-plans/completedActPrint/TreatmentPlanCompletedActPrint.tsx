/**
 * TreatmentPlanCompletedActPrint.tsx — Печатная форма Акта сдачи-приемки
 * выполненных стоматологических работ и Накладной на списание ТМЦ.
 * Оформлен в журнальной полиграфической типографике согласно стандартам Минздрава РФ,
 * Постановлению Правительства РФ № 736 и ГОСТ Р 7.0.97-2016.
 * Декомпозирован в соответствии с Мандатом 8b (лимит строго <= 120 строк).
 */

import React from "react";
if (typeof window !== "undefined") {
	void import("../../../styles/premium-document-print.css");
}
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface";
import { TreatmentPlanActMaterialsTable } from "../actMaterialsTable";
import { ActPrintActionBarButtons } from "./actionBar/ActPrintActionBarButtons";
import { ActPrintActionBarMeta } from "./actionBar/ActPrintActionBarMeta";
import {
	ActPrintFinancialSummary,
	ActPrintHeader,
	ActPrintServicesTable,
	ActPrintSignaturesAndLegal,
	ActPrintWatermark,
	type TreatmentPlanCompletedActPrintProps,
	useTreatmentPlanCompletedActData,
} from "./index";

export const TreatmentPlanCompletedActPrint: React.FC<
	TreatmentPlanCompletedActPrintProps
> = (props) => {
	const { isOpen, actData } = props;
	const data = useTreatmentPlanCompletedActData(props);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={props.onClose}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			title="Акт сдачи-приемки и накладная на списание материалов"
			mobileTitle="Акт работ"
			testId="treatment-completed-act-print-modal"
			headerActions={<ActPrintActionBarButtons {...data.actionBarProps} hideClose />}
		>
			<div className="mb-3 print:hidden">
				<ActPrintActionBarMeta actData={actData} palette={data.palette} />
			</div>
			<div className="p-3 sm:p-6 lg:p-8 bg-[var(--paper-soft)] rounded-2xl flex justify-center overflow-x-auto print:p-0 print:bg-transparent print:overflow-visible">
				<div
					className={`premium-doc-sheet print-paper-sheet bg-white text-slate-900 doc-palette-${data.branding.brandAccentColor} doc-density-${data.branding.layoutDensity} doc-font-${data.branding.fontFamily} p-4 sm:p-8 md:p-12 print:p-0 relative`}
					data-paper-sheet
					style={
						{
							"--doc-primary": data.palette.primary,
							"--doc-primary-dark": data.palette.primaryDark,
							"--doc-soft-bg": data.palette.softBg,
							"--doc-accent-border": data.palette.accentBorder,
							"--doc-border": "#cbd5e1",
							"--doc-ink": "#0f172a",
							"--doc-muted": "#475569",
							"--doc-paper": "#ffffff",
						} as React.CSSProperties
					}
				>
					<ActPrintWatermark status={actData.status} />
					<ActPrintHeader {...data.headerProps} />
					<ActPrintServicesTable {...data.servicesTableProps} />
					<TreatmentPlanActMaterialsTable
						actData={actData}
						palette={data.palette}
						netMaterialRub={data.netMaterialRub}
						netMaterialKopecks={data.netMaterialKopecks}
						materialsInWords={data.materialsInWords}
						hasDeficit={data.hasDeficit}
					/>
					<ActPrintFinancialSummary {...data.financialSummaryProps} />
					<ActPrintSignaturesAndLegal {...data.signaturesProps} />
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
