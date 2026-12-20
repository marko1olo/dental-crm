import React from "react";
import { ReceiptText } from "lucide-react";
import { DenteSegmented } from "../../../../ui/DenteSegmented";
import type { PatientPersonalCabinetData, PatientTaxDeductionCalculation } from "../../patientCabinetEngine";
import {
	generatePatientTaxCertificate1151156,
	getPortalClinicYear,
	openPrintWindow,
} from "../../patientCabinetEngine";
import { DocumentsTaxSteps } from "./DocumentsTaxSteps";
import { DocumentsTaxStatBoxes } from "./DocumentsTaxStatBoxes";

export interface DocumentsTaxWidgetProps {
	readonly data: PatientPersonalCabinetData;
	readonly selectedTaxYear: number;
	readonly onSelectTaxYear: (year: number) => void;
	readonly taxDeductionCalc: PatientTaxDeductionCalculation;
	readonly onOpenTaxCertificateSheet: () => void;
	readonly onDownloadTaxCertificateDirect: () => void;
	readonly onShowToast: (msg: string) => void;
}

export const DocumentsTaxWidget: React.FC<DocumentsTaxWidgetProps> = ({
	data,
	selectedTaxYear,
	onSelectTaxYear,
	taxDeductionCalc,
	onOpenTaxCertificateSheet,
	onDownloadTaxCertificateDirect,
	onShowToast,
}) => {
	const currentYear = getPortalClinicYear(data.clinicInfo?.timezone);
	const availableTaxYears = [currentYear, currentYear - 1, currentYear - 2];

	const handlePrint = () => {
		openPrintWindow(generatePatientTaxCertificate1151156(data, selectedTaxYear));
		onShowToast(`Справка для налогового вычета (ФНС) за ${selectedTaxYear} год готова к печати!`);
	};

	return (
		<section className="pc-tax-deduction-widget" data-testid="documents-tax-deduction-widget">
			<div className="pc-tax-header">
				<div>
					<h3 className="pc-tax-main-title">
						Справка для налогового вычета (13% НДФЛ) за {selectedTaxYear} год
					</h3>
					<p className="pc-tax-subtitle">
						Включает все оплаченные чеки и договоры для подачи в налоговую
					</p>
				</div>
				<DenteSegmented
					ariaLabel="Выбор года"
					size="sm"
					value={String(selectedTaxYear)}
					onChange={(val) => onSelectTaxYear(Number(val))}
					options={availableTaxYears.map((year) => ({
						value: String(year),
						label: String(year),
					}))}
				/>
			</div>
			<div className="pc-tax-banner-pill" data-testid="tax-refund-header-banner">
				<ReceiptText size={18} />
				<span>{taxDeductionCalc.headerBannerTextRu}</span>
			</div>
			<DocumentsTaxStatBoxes
				taxDeductionCalc={taxDeductionCalc}
				onDownloadTaxCertificateDirect={onDownloadTaxCertificateDirect}
				onPrint={handlePrint}
				onOpenTaxCertificateSheet={onOpenTaxCertificateSheet}
			/>
			<DocumentsTaxSteps taxDeductionCalc={taxDeductionCalc} />
		</section>
	);
};
