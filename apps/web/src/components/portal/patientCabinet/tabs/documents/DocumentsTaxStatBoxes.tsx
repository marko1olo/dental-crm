import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { CheckCircle2, Download, Eye } from "lucide-react";
import { useClinicLocale } from "../../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientTaxDeductionCalculation } from "../../patientCabinetEngine";
import { formatRubles } from "../../patientCabinetEngine";

export interface DocumentsTaxStatBoxesProps {
	readonly taxDeductionCalc: PatientTaxDeductionCalculation;
	readonly onDownloadTaxCertificateDirect: () => void;
	readonly onPrint: () => void;
	readonly onOpenTaxCertificateSheet: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DocumentsTaxStatBoxes: React.FC<DocumentsTaxStatBoxesProps> = ({
	taxDeductionCalc,
	onDownloadTaxCertificateDirect,
	onOpenTaxCertificateSheet,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const rfLimitFormatted = formatMajorDisplayMoney(150000, {
		currencyCode: "RUB",
		locale: "ru-RU",
		trimWholeFraction: true,
	});
	const rfMaxRefundFormatted = formatMajorDisplayMoney(19500, {
		currencyCode: "RUB",
		locale: "ru-RU",
		trimWholeFraction: true,
	});

	return (
		<div className="pc-tax-calc-grid">
			<div className="pc-tax-stat-box">
				<span className="pc-tax-stat-label">Обычное лечение (Код 01)</span>
				<span className="pc-tax-stat-value">{formatRubles(taxDeductionCalc.code01SpentRub, moneyOpts)}</span>
				<span className="pc-tax-stat-refund">
					<CheckCircle2 size={15} />
					<span>Возврат 13%: {formatRubles(taxDeductionCalc.code01RefundRub, moneyOpts)}</span>
				</span>
				<span className="pc-tax-stat-note">
					{taxDeductionCalc.isCode01Capped
						? `Достигнут лимит ${rfLimitFormatted} / год (макс. ${rfMaxRefundFormatted})`
						: `Лимит до ${rfLimitFormatted} / год (макс. ${rfMaxRefundFormatted})`}
				</span>
			</div>
			<div className="pc-tax-stat-box">
				<span className="pc-tax-stat-label">Имплантация и хирургия (Код 02)</span>
				<span className="pc-tax-stat-value">{formatRubles(taxDeductionCalc.code02SpentRub, moneyOpts)}</span>
				<span className="pc-tax-stat-refund">
					<CheckCircle2 size={15} />
					<span>Возврат 13%: {formatRubles(taxDeductionCalc.code02RefundRub, moneyOpts)}</span>
				</span>
				<span className="pc-tax-stat-note highlight-green">
					Без ограничений по сумме (13% от всех затрат)
				</span>
			</div>
			<div className="pc-tax-stat-box highlight">
				<span className="pc-tax-stat-label">Итого выплата на карту</span>
				<span className="pc-tax-stat-value grand-total">{formatRubles(taxDeductionCalc.totalRefundRub, moneyOpts)}</span>
				<div className="pc-tax-cta-row">
					<DenteButton
						variant="primary"
						size="sm"
						className="pc-tax-download-btn"
						data-testid="order-tax-certificate-doc-btn"
						leftIcon={<Download className="w-4 h-4 shrink-0" />}
						onClick={onDownloadTaxCertificateDirect}
					>
						Скачать справку для вычета
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						className="pc-tax-view-btn"
						data-testid="print-tax-knd-btn"
						leftIcon={<Eye className="w-4 h-4 shrink-0" />}
						onClick={onOpenTaxCertificateSheet}
					>
						Предпросмотр и печать
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
