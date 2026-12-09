import React, { useEffect, useMemo, useRef } from "react";
import { Printer } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared/intl";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import type { SupportedUiLocale } from "../../i18n/types.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { DenteBadge, DenteButton } from "../ui/index.js";
import { DentePatientLocaleQuickSwitcher } from "./DentePatientLocaleQuickSwitcher.js";
import { DentePrintDocument } from "./DentePrintDocument.js";
import {
	buildTreatmentPlanPrintHtml,
	formatPrintBlankField,
	printHtmlViaDenteEngine,
	type DentePrintFontProfile,
	type DentePrintStageSection,
} from "./DentePrintEngine.js";
import { DentePrintHeader } from "./DentePrintHeader.js";
import { DentePrintQrFooter } from "./DentePrintQrFooter.js";
import { DentePrintSignatureBlock } from "./DentePrintSignatureBlock.js";
import { DentePrintTable, type DentePrintTableGroup } from "./DentePrintTable.js";
import { resolvePrintI18nText } from "./printLocaleHelper.js";

export interface DenteEstimatePrintPreviewProps {
	readonly clinicName?: string | null | undefined;
	readonly clinicAddress?: string | null | undefined;
	readonly clinicPhone?: string | null | undefined;
	readonly clinicInn?: string | null | undefined;
	readonly clinicLicense?: string | null | undefined;
	readonly clinicSlogan?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly savedPreferredLocale?: SupportedUiLocale | null | undefined;
	readonly onLocaleChange?: ((locale: SupportedUiLocale) => void) | undefined;
	readonly patientCardNumber?: string | null | undefined;
	readonly patientBirthDate?: string | null | undefined;
	readonly patientPhone?: string | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly planDate?: string | null | undefined;
	readonly diagnosisSummary?: string | null | undefined;
	readonly stages: readonly DentePrintStageSection[];
	readonly totalWithoutDiscountKopecks: number | bigint;
	readonly discountKopecks?: number | bigint | undefined;
	readonly totalWithDiscountKopecks: number | bigint;
	readonly isDraft?: boolean | undefined;
	readonly watermarkText?: string | undefined;
	readonly verificationUrl?: string | null | undefined;
	readonly fontProfile?: DentePrintFontProfile | undefined;
	readonly brandColorHex?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly showPrintAction?: boolean | undefined;
	readonly onPrintTriggered?: ((html: string) => void) | undefined;
	readonly className?: string | undefined;
	readonly testId?: string | undefined;
}

/**
 * Interactive A4 estimate preview with a one-tap patient guest locale switcher
 * (`RU | EN | KK | UZ | DE | AR`) in the top toolbar (`staffUiLocale` untouched).
 */
export const DenteEstimatePrintPreview: React.FC<DenteEstimatePrintPreviewProps> = ({
	clinicName,
	clinicAddress,
	clinicPhone,
	clinicInn,
	clinicLicense,
	clinicSlogan,
	patientName,
	patientId = null,
	savedPreferredLocale,
	onLocaleChange,
	patientCardNumber,
	patientBirthDate,
	patientPhone,
	doctorName,
	planDate,
	diagnosisSummary,
	stages,
	totalWithoutDiscountKopecks,
	discountKopecks,
	totalWithDiscountKopecks,
	isDraft = false,
	watermarkText,
	verificationUrl,
	fontProfile,
	brandColorHex,
	currencyCode,
	showPrintAction = true,
	onPrintTriggered,
	className = "",
	testId = "dente-estimate-print-preview",
}) => {
	const {
		staffUiLocale,
		clinicDefaultLocale,
		patientPreferredLocale,
		patientCurrencyCode,
		currencyCode: clinicCurrencyCode,
		setPatientPreferredLocale,
		formatMoney,
		t,
		tPatient,
	} = useClinicLocale();
	const userTouchedLocaleRef = useRef(false);

	useEffect(() => {
		userTouchedLocaleRef.current = false;
	}, [patientId]);

	useEffect(() => {
		if (userTouchedLocaleRef.current) return;
		if (!patientId && savedPreferredLocale === undefined) return;
		const targetLocale = savedPreferredLocale ?? clinicDefaultLocale;
		void setPatientPreferredLocale(targetLocale).catch((err: unknown) => {
			clientLogger.warn("[DenteEstimatePrintPreview] Failed to hydrate patient preferredLocale:", err);
		});
	}, [
		patientId,
		savedPreferredLocale,
		clinicDefaultLocale,
		setPatientPreferredLocale,
	]);

	const effectiveCurrency = currencyCode ?? patientCurrencyCode ?? clinicCurrencyCode;

	const toolbarTitle = resolvePrintI18nText(
		t,
		"print.printPreviewTitle",
		"Печатный предпросмотр сметы",
	);
	const estimateTitle = resolvePrintI18nText(
		tPatient,
		"print.estimateTitle",
		"План комплексного стоматологического лечения",
	);
	const createdAtLabel = resolvePrintI18nText(
		tPatient,
		"print.createdAtLabel",
		"Дата составления",
	);
	const patientLabel = resolvePrintI18nText(tPatient, "print.patientLabel", "Пациент");
	const cardNumberLabel = resolvePrintI18nText(
		tPatient,
		"print.cardNumberLabel",
		"Номер медицинской карты",
	);
	const birthAndPhoneLabel = resolvePrintI18nText(
		tPatient,
		"print.birthAndPhoneLabel",
		"Дата рождения / Телефон",
	);
	const doctorLabel = resolvePrintI18nText(tPatient, "print.doctorLabel", "Лечащий врач");
	const diagSectionTitle = resolvePrintI18nText(
		tPatient,
		"print.diagnosisSectionTitle",
		"Клинический диагноз и этапы лечения",
	);
	const totalPlanLabel = resolvePrintI18nText(
		tPatient,
		"print.totalPlanLabel",
		"Итого по плану лечения:",
	);

	const tableGroups = useMemo<readonly DentePrintTableGroup[]>(
		() =>
			stages.map((stage) => ({
				groupKey: `stage-${stage.stageNumber}`,
				groupTitle: stage.stageTitle,
				...(stage.stageTiming !== undefined ? { groupMeta: stage.stageTiming } : {}),
				groupTotalKopecks: stage.stageTotalKopecks,
				rows: stage.services.map((srv, idx) => ({
					id: `${stage.stageNumber}-${idx}`,
					indexLabel: String(srv.index ?? `${stage.stageNumber}.${idx + 1}`),
					title: srv.name,
					...(srv.toothOrArea !== undefined ? { toothOrArea: srv.toothOrArea } : {}),
					...(srv.timing !== undefined ? { timing: srv.timing } : {}),
					...(srv.quantity !== undefined ? { quantity: srv.quantity } : {}),
					amountKopecks: srv.priceKopecks,
				})),
			})),
		[stages],
	);

	const discountNum =
		typeof discountKopecks === "bigint" ? Number(discountKopecks) : (discountKopecks ?? 0);
	const hasDiscount = discountNum > 0;
	const grossFormatted = formatMoney(totalWithoutDiscountKopecks, {
		forPatient: true,
		currencyCode: effectiveCurrency,
	});
	const beforeDiscountText = resolvePrintI18nText(
		tPatient,
		"print.beforeDiscountInfo",
		`Без учёта скидки (${grossFormatted}), скидка:`,
		{ gross: grossFormatted },
	);

	const handlePrint = () => {
		const html = buildTreatmentPlanPrintHtml({
			clinicName,
			clinicAddress,
			clinicPhone,
			clinicInn,
			clinicLicense,
			patientName,
			patientCardNumber,
			patientBirthDate,
			patientPhone,
			doctorName,
			planDate,
			diagnosisSummary,
			stages,
			totalWithoutDiscountKopecks,
			discountKopecks,
			totalWithDiscountKopecks,
			isDraft,
			watermarkText,
			verificationUrl,
			fontProfile,
			brandColorHex,
			locale: patientPreferredLocale,
			currencyCode: effectiveCurrency,
		});
		onPrintTriggered?.(html);
		printHtmlViaDenteEngine(html, { title: estimateTitle });
	};

	return (
		<section
			className={`flex flex-col gap-3 min-w-0 ${className}`.trim()}
			data-testid={testId}
			data-staff-locale={staffUiLocale}
			data-patient-locale={patientPreferredLocale}
		>
			<div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-4 py-2.5 shadow-2xs">
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<h3 className="text-sm font-semibold text-[var(--ink)]">{toolbarTitle}</h3>
					<DenteBadge tone="neutral">{formatPrintBlankField(patientName, "Пациент")}</DenteBadge>
				</div>

				<div className="flex flex-wrap items-center gap-2.5">
					<DentePatientLocaleQuickSwitcher
						compact
						patientId={patientId}
						savedPreferredLocale={savedPreferredLocale}
						onLocaleChange={(nextLocale) => {
							userTouchedLocaleRef.current = true;
							onLocaleChange?.(nextLocale);
						}}
						testIdPrefix="estimate-preview-patient-locale"
					/>
					{showPrintAction ? (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={handlePrint}
							leftIcon={<Printer className="w-4 h-4 shrink-0" />}
							className="hidden md:inline-flex"
							data-testid="estimate-preview-print-btn"
						>
							Печать A4
						</DenteButton>
					) : null}
				</div>
			</div>

			<div className="overflow-x-auto pb-2">
				<DentePrintDocument
					localeMode="patient"
					fontProfile={fontProfile}
					isDraft={isDraft}
					watermarkText={watermarkText}
					testId="estimate-preview-a4-sheet"
				>
					<DentePrintHeader
						clinicName={clinicName}
						address={clinicAddress}
						phone={clinicPhone}
						inn={clinicInn}
						licenseNumber={clinicLicense}
						{...(clinicSlogan !== undefined ? { slogan: clinicSlogan } : {})}
					/>

					<h1 className="dente-print-title">{estimateTitle}</h1>
					<p className="dente-print-subtitle">
						{createdAtLabel}: <span dir="ltr">{formatPrintBlankField(planDate)}</span>
					</p>

					<div className="dente-print-meta-grid">
						<div>
							<div className="dente-print-meta-label">{patientLabel}</div>
							<div className="dente-print-meta-value">
								<bdi>{formatPrintBlankField(patientName)}</bdi>
							</div>
						</div>
						<div>
							<div className="dente-print-meta-label">{cardNumberLabel}</div>
							<div className="dente-print-meta-value">
								<bdi dir="ltr" style={{ unicodeBidi: "isolate" }}>
									{formatPrintBlankField(patientCardNumber)}
								</bdi>
							</div>
						</div>
						<div>
							<div className="dente-print-meta-label">{birthAndPhoneLabel}</div>
							<div className="dente-print-meta-value">
								<bdi dir="ltr" style={{ unicodeBidi: "isolate" }}>
									{formatPrintBlankField(patientBirthDate)} · {formatPrintBlankField(patientPhone)}
								</bdi>
							</div>
						</div>
						<div>
							<div className="dente-print-meta-label">{doctorLabel}</div>
							<div className="dente-print-meta-value">
								<bdi>{formatPrintBlankField(doctorName)}</bdi>
							</div>
						</div>
					</div>

					<h2 className="dente-print-section-title">{diagSectionTitle}</h2>
					<p className="text-xs mb-3 text-[var(--ink)]">
						<bdi>{formatPrintBlankField(diagnosisSummary)}</bdi>
					</p>

					<DentePrintTable
						groups={tableGroups}
						usePatientCurrency
						currencyCode={effectiveCurrency}
						summaryLabel={totalPlanLabel}
						summaryKopecks={totalWithDiscountKopecks}
					/>

					{hasDiscount ? (
						<div className="dente-print-totals flex items-baseline justify-between text-xs text-[var(--ink-muted)] mt-2">
							<span>{beforeDiscountText}</span>
							<span className="dente-print-money">
								<bdi>
									{formatMoney(
										typeof discountKopecks === "bigint"
											? discountKopecks > 0n
												? -discountKopecks
												: discountKopecks
											: -Math.abs(discountNum),
										{
											forPatient: true,
											currencyCode: effectiveCurrency,
										},
									)}
								</bdi>
							</span>
						</div>
					) : null}

					<DentePrintSignatureBlock doctorName={doctorName} patientName={patientName} />

					{verificationUrl ? (
						<DentePrintQrFooter qrPayload={verificationUrl} isDraft={isDraft} />
					) : null}
				</DentePrintDocument>
			</div>

			{showPrintAction ? (
				<div className="no-print md:hidden sticky bottom-2 z-20 pt-1">
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						onClick={handlePrint}
						leftIcon={<Printer className="w-4 h-4 shrink-0" />}
						className="w-full min-h-[52px] rounded-xl font-semibold shadow-md"
						data-testid="estimate-preview-print-btn-mobile"
					>
						Печать A4
					</DenteButton>
				</div>
			) : null}
		</section>
	);
};

DenteEstimatePrintPreview.displayName = "DenteEstimatePrintPreview";
