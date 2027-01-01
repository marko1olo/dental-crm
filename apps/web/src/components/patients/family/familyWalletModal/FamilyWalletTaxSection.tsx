/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyWalletTaxSection.tsx
 *
 * Налоговые справки ФНС (КНД 1151156 / Формат 1184043) для семейного депозита.
 * Выгрузка XML и печать справок на социальный налоговый вычет 13% НДФЛ для всех членов семьи.
 * Соответствует Приказу ФНС России от 08.11.2023 № ЕА-7-11/824@ и ст. 219 НК РФ.
 */

import { escapeHtml, kopecksToRubles, rublesToKopecks, sumKopecks, type WorldCurrencyCode } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { AlertCircle, Download, FileText, Loader2, Printer, RefreshCw, Users } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../../../../lib/effectiveClinicTimezone";
import { fetchFamilyTaxCertificatesApi } from "../../../../services/patientsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useAppStore } from "../../../../store/appStore";
import { DenteButton } from "../../../ui";
import { showToast } from "../../../GlobalToast";
import { DentePrintEngine } from "../../../print/DentePrintEngine";
import type { FamilyGroupDetails } from "./types";

export interface FamilyTaxCertificateItem {
	readonly certificateNumber: string;
	readonly taxYear: string;
	readonly payerPatientId: string;
	readonly payerFullName: string;
	readonly payerInn?: string | undefined;
	readonly patientId: string;
	readonly patientFullName: string;
	readonly kinshipCode: string;
	readonly kinshipNameRu: string;
	readonly code01AmountRub: number;
	readonly code02AmountRub: number;
	readonly grandTotalRub: number;
	readonly estimated13PercentRefundRub: number;
	readonly xmlPayload: string;
	readonly xmlFileName: string;
	readonly signatoryName?: string | undefined;
}

export interface FamilyWalletTaxSectionProps {
	readonly familyData: FamilyGroupDetails | null;
	readonly patientId: string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

function resolveTaxTimeZone(clinicTimezone?: string | null): string {
	const trimmed = clinicTimezone?.trim();
	return trimmed && isValidIanaTimeZone(trimmed)
		? trimmed
		: DEFAULT_CLINIC_TIMEZONE;
}

export function getAvailableTaxYearsInClinicTz(
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): readonly [number, number, number] {
	const resolvedTz = resolveTaxTimeZone(clinicTimezone);
	const currentYear = getClinicWallClockParts(referenceDate, resolvedTz).year;
	return [currentYear, currentYear - 1, currentYear - 2];
}

function downloadXmlPayload(xmlContent: string, fileName: string) {
	try {
		const blob = new Blob([xmlContent], { type: "application/xml;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = fileName || "fns_tax_certificate.xml";
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		URL.revokeObjectURL(url);
		showToast(`Файл ${fileName} выгружен для отправки в ФНС`, "success");
	} catch (err) {
		clientLogger.warn("[FamilyWalletTaxSection] XML download failed", err);
		showToast("Не удалось сохранить файл XML", "error");
	}
}

export function buildTaxCertificateHtml(
	cert: FamilyTaxCertificateItem,
	clinicProfile?: {
		signatoryName?: string | null | undefined;
		timezone?: string | null | undefined;
		currencyCode?: WorldCurrencyCode | undefined;
		locale?: string | null | undefined;
	} | null | undefined,
	referenceDate: Date | string | number = new Date(),
): string {
	const resolvedTz = resolveTaxTimeZone(clinicProfile?.timezone);
	const issueDateRu = escapeHtml(formatInClinicTz(referenceDate, resolvedTz, "DD.MM.YYYY"));
	const signatoryName = escapeHtml(cert.signatoryName?.trim() || clinicProfile?.signatoryName?.trim() || "—");
	const safeCertificateNumber = escapeHtml(cert.certificateNumber);
	const safeTaxYear = escapeHtml(cert.taxYear);
	const safePayerFullName = escapeHtml(cert.payerFullName);
	const safePayerInn = escapeHtml(cert.payerInn);
	const safePatientFullName = escapeHtml(cert.patientFullName);
	const safeKinshipNameRu = escapeHtml(cert.kinshipNameRu);
	const moneyOpts = {
		currencyCode: clinicProfile?.currencyCode ?? "RUB",
		locale: clinicProfile?.locale?.trim() || undefined,
	};
	const safeCode01 = escapeHtml(formatMajorDisplayMoney(cert.code01AmountRub, moneyOpts));
	const safeCode02 = escapeHtml(formatMajorDisplayMoney(cert.code02AmountRub, moneyOpts));
	const safeGrandTotal = escapeHtml(formatMajorDisplayMoney(cert.grandTotalRub, moneyOpts));
	const safeRefund13 = escapeHtml(
		formatMajorDisplayMoney(cert.estimated13PercentRefundRub, {
			...moneyOpts,
			trimWholeFraction: true,
		}),
	);
	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Справка об оплате медицинских услуг ${safeCertificateNumber}</title>
	<style>
		body { font-family: 'PT Astra Serif', 'Times New Roman', serif; margin: 20mm; font-size: 13pt; line-height: 1.4; color: #000; }
		h1 { text-align: center; font-size: 15pt; margin-bottom: 4mm; }
		.subtitle { text-align: center; font-size: 11pt; margin-bottom: 8mm; color: #444; }
		table { width: 100%; border-collapse: collapse; margin-top: 6mm; margin-bottom: 6mm; }
		th, td { border: 1px solid #333; padding: 6px 10px; font-size: 11pt; text-align: left; }
		th { background-color: #f0f0f0; }
		.total-row { font-weight: bold; background-color: #fafafa; }
		.signatures { margin-top: 15mm; display: flex; justify-content: space-between; }
		.stamp-area { margin-top: 10mm; border: 1px dashed #999; padding: 10px; text-align: center; font-size: 10pt; color: #666; }
	</style>
</head>
<body>
	<h1>СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ</h1>
	<div class="subtitle">Справка для налогового вычета (13% НДФЛ)</div>

	<p><strong>Номер справки:</strong> ${safeCertificateNumber}</p>
	<p><strong>Налоговый период (год):</strong> ${safeTaxYear}</p>
	<p><strong>Налогоплательщик (плательщик):</strong> ${safePayerFullName}${safePayerInn ? ` (ИНН: ${safePayerInn})` : ""}</p>
	<p><strong>Пациент:</strong> ${safePatientFullName} (${safeKinshipNameRu})</p>

	<table>
		<thead>
			<tr>
				<th>Код услуги</th>
				<th>Вид стоматологического лечения</th>
				<th>Сумма расходов</th>
			</tr>
		</thead>
		<tbody>
			<tr>
				<td>01</td>
				<td>Терапевтическое и амбулаторное стоматологическое лечение</td>
				<td>${safeCode01}</td>
			</tr>
			<tr>
				<td>02</td>
				<td>Дорогостоящее лечение (имплантация, костная пластика по ПП РФ № 458)</td>
				<td>${safeCode02}</td>
			</tr>
			<tr class="total-row">
				<td colspan="2">ИТОГО ОПЛАЧЕНО ЗА ГОД:</td>
				<td>${safeGrandTotal}</td>
			</tr>
		</tbody>
	</table>

	<p><strong>Расчетный налоговый вычет 13% к возврату:</strong> ${safeRefund13}</p>

	<div class="stamp-area">
		М.П. клиники • Официальный документ строгой отчетности
	</div>

	<div class="signatures">
		<div>Главный врач / Ответственное лицо: ____________ / ${signatoryName} /</div>
		<div>Дата выдачи: ${issueDateRu}</div>
	</div>
</body>
</html>`;
}

function printTaxCertificateHtml(
	cert: FamilyTaxCertificateItem,
	clinicProfile?: {
		signatoryName?: string | null | undefined;
		timezone?: string | null | undefined;
		currencyCode?: WorldCurrencyCode | undefined;
		locale?: string | null | undefined;
	} | null | undefined,
) {
	try {
		const html = buildTaxCertificateHtml(cert, clinicProfile);
		DentePrintEngine.printHtml(html, {
			iframeId: "dente-family-wallet-tax-print-iframe",
			title: `Справка об оплате медицинских услуг ${cert.certificateNumber}`,
		});
	} catch (err) {
		clientLogger.warn("[FamilyWalletTaxSection] Print tax certificate failed", err);
		showToast("Не удалось открыть окно печати", "error");
	}
}

export interface FamilyWalletTaxSummaryCardProps {
	readonly selectedYear: number;
	readonly totalGrand: number;
	readonly totalCode01: number;
	readonly totalCode02: number;
	readonly totalRefund13: number;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const FamilyWalletTaxSummaryCard: React.FC<FamilyWalletTaxSummaryCardProps> = ({
	selectedYear,
	totalGrand,
	totalCode01,
	totalCode02,
	totalRefund13,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	return (
		<div
			className="p-4 rounded-xl bg-[var(--teal-surface)] border border-[var(--teal-border)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs"
			data-testid="family-wallet-tax-summary-card"
		>
			<div className="flex flex-col gap-1">
				<span className="text-xs font-semibold text-[var(--muted)]">
					Расходы семьи за {selectedYear} год:
				</span>
				<div className="flex items-baseline gap-2 flex-wrap">
					<span className="dente-money font-sans tabular-nums text-xl sm:text-2xl font-black text-[var(--ink)]">
						{formatMajorDisplayMoney(totalGrand, moneyOpts)}
					</span>
					<span className="text-xs text-[var(--muted)]">
						(Код 01: {formatMajorDisplayMoney(totalCode01, moneyOpts)} • Код 02: {formatMajorDisplayMoney(totalCode02, moneyOpts)})
					</span>
				</div>
			</div>

			<div className="p-2.5 px-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-left sm:text-right shadow-2xs shrink-0">
				<span className="text-xs font-medium text-[var(--ink-muted)] block">
					Возврат 13% семьи
				</span>
				<span className="dente-money font-sans tabular-nums text-lg sm:text-xl font-black text-[var(--success-ink)] block mt-0.5">
					+{formatMajorDisplayMoney(totalRefund13, moneyOpts)}
				</span>
			</div>
		</div>
	);
};

export interface FamilyTaxTotals {
	readonly totalCode01: number;
	readonly totalCode02: number;
	readonly totalGrand: number;
	readonly totalRefund13: number;
}

export function computeFamilyTaxTotals(
	certificates: readonly Pick<
		FamilyTaxCertificateItem,
		"code01AmountRub" | "code02AmountRub" | "grandTotalRub" | "estimated13PercentRefundRub"
	>[],
): FamilyTaxTotals {
	return {
		totalCode01: kopecksToRubles(sumKopecks(certificates.map((c) => rublesToKopecks(c.code01AmountRub)))),
		totalCode02: kopecksToRubles(sumKopecks(certificates.map((c) => rublesToKopecks(c.code02AmountRub)))),
		totalGrand: kopecksToRubles(sumKopecks(certificates.map((c) => rublesToKopecks(c.grandTotalRub)))),
		totalRefund13: kopecksToRubles(sumKopecks(certificates.map((c) => rublesToKopecks(c.estimated13PercentRefundRub)))),
	};
}

export const FamilyWalletTaxSection: React.FC<FamilyWalletTaxSectionProps> =
	React.memo(function FamilyWalletTaxSection({ familyData, currencyCode, locale }) {
		const clinicLocale = useClinicLocale();
		const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
		const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
		const moneyOpts = {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		};
		const clinicProfile = useAppStore((s) => s.clinicProfileDraft);
		const effectiveTimezone = useEffectiveClinicTimezone();
		const availableTaxYears = useMemo(
			() => getAvailableTaxYearsInClinicTz(effectiveTimezone),
			[effectiveTimezone],
		);
		const [selectedYear, setSelectedYear] = useState<number>(availableTaxYears[0]);
		const [loading, setLoading] = useState(false);
		const [error, setError] = useState<string | null>(null);
		const [certificates, setCertificates] = useState<readonly FamilyTaxCertificateItem[]>([]);
		const requestSeqRef = useRef(0);

		useEffect(() => {
			if (!availableTaxYears.includes(selectedYear)) {
				setSelectedYear(availableTaxYears[0]);
			}
		}, [availableTaxYears, selectedYear]);

		const loadCertificates = useCallback(async (year: number) => {
			if (!familyData?.id) return;
			const seq = ++requestSeqRef.current;
			setLoading(true);
			setError(null);
			try {
				const rawList = await fetchFamilyTaxCertificatesApi(familyData.id, year);
				if (seq !== requestSeqRef.current) return;
				const parsed = rawList.filter(
					(item): item is FamilyTaxCertificateItem =>
						isPlainRecord(item) &&
						typeof item.certificateNumber === "string" &&
						typeof item.patientId === "string",
				);
				setCertificates(parsed);
			} catch (err: unknown) {
				if (seq !== requestSeqRef.current) return;
				const msg = err instanceof Error ? err.message : "Не удалось загрузить справки";
				setError(msg);
			} finally {
				if (seq === requestSeqRef.current) {
					setLoading(false);
				}
			}
		}, [familyData?.id]);

		useEffect(() => {
			void loadCertificates(selectedYear);
			return () => {
				requestSeqRef.current += 1;
			};
		}, [loadCertificates, selectedYear]);

		const { totalCode01, totalCode02, totalGrand, totalRefund13 } = useMemo(
			() => computeFamilyTaxTotals(certificates),
			[certificates],
		);

		return (
			<div className="flex flex-col gap-4" data-testid="family-wallet-tax-section">
				{/* Top Year Switcher & Header */}
				<div className="p-3.5 sm:p-4 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-center gap-2">
						<div className="w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center shrink-0">
							<FileText className="w-4 h-4" />
						</div>
						<div>
							<h3 className="text-xs sm:text-sm font-bold text-[var(--ink)] m-0">
								Справки для налогового вычета (13% НДФЛ)
							</h3>
							<p className="text-[11px] text-[var(--muted)] m-0">
								Оформить единую справку на вычет для семьи
							</p>
						</div>
					</div>

					<div className="flex items-center gap-1.5 self-start sm:self-auto">
						<span className="text-xs font-semibold text-[var(--muted)] mr-1">
							Год:
						</span>
						{availableTaxYears.map((yr) => (
							<DenteButton
								key={yr}
								type="button"
								variant={selectedYear === yr ? "primary" : "secondary"}
								size="sm"
								data-testid={`tax-year-btn-${yr}`}
								onClick={() => setSelectedYear(yr)}
								className="font-bold"
							>
								{yr}
							</DenteButton>
						))}
					</div>
				</div>

				{/* Summary Family Benefit Card */}
				{certificates.length > 0 && (
					<FamilyWalletTaxSummaryCard
						selectedYear={selectedYear}
						totalGrand={totalGrand}
						totalCode01={totalCode01}
						totalCode02={totalCode02}
						totalRefund13={totalRefund13}
						currencyCode={effectiveCurrency}
						locale={effectiveLocale}
					/>
				)}

				{/* Loading State */}
				{loading && (
					<div className="p-8 flex flex-col items-center justify-center gap-2 bg-[var(--paper)] rounded-xl border border-[var(--line)] text-center">
						<Loader2 className="w-6 h-6 animate-spin text-[var(--teal-text)]" />
						<span className="text-xs text-[var(--muted)]">
							Формирование справок ФНС за {selectedYear} год…
						</span>
					</div>
				)}

				{/* Error State */}
				{!loading && error && (
					<div className="p-4 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] flex items-center justify-between gap-3 text-xs">
						<div className="flex items-center gap-2">
							<AlertCircle className="w-4 h-4 text-current shrink-0" />
							<span>{error}</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => loadCertificates(selectedYear)}
							className="border-[var(--bad-line)]! font-semibold text-xs"
						>
							Повторить
						</DenteButton>
					</div>
				)}

				{/* Empty State */}
				{!loading && !error && certificates.length === 0 && (
					<div className="p-8 flex flex-col items-center justify-center text-center bg-[var(--paper)] rounded-xl border border-[var(--line)] shadow-2xs">
						<div className="w-12 h-12 rounded-full bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70 flex items-center justify-center mb-2">
							<Users className="w-6 h-6 text-current shrink-0" />
						</div>
						<h4 className="text-sm font-bold text-[var(--ink)] m-0">
							Нет оплат за {selectedYear} год
						</h4>
						<p className="text-xs text-[var(--muted)] m-0 mt-1 max-w-sm">
							Справки для налогового вычета формируются автоматически на основе
							оплаченных приёмов родственников в выбранном календарном году.
						</p>
					</div>
				)}

				{/* Certificates List */}
				{!loading && !error && certificates.length > 0 && (
					<div className="flex flex-col gap-2">
						<div className="flex items-center justify-between px-1">
							<span className="text-xs font-bold text-[var(--ink)]">
								Справки членов семьи ({certificates.length} шт.)
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => loadCertificates(selectedYear)}
								className="text-[11px] text-[var(--teal-text)]"
								leftIcon={<RefreshCw className="w-3 h-3 shrink-0" />}
							>
								<span>Обновить</span>
							</DenteButton>
						</div>

						<div className="border border-[var(--line)] rounded-xl divide-y divide-[var(--line)] bg-[var(--paper)] overflow-hidden shadow-2xs">
							{certificates.map((cert) => (
								<div
									key={cert.patientId}
									className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--paper-soft)] transition-colors"
									data-testid={`family-tax-cert-row-${cert.patientId}`}
								>
									<div className="min-w-0">
										<div className="flex items-center gap-2 flex-wrap">
											<span className="text-xs sm:text-sm font-bold text-[var(--ink)] truncate">
												{cert.patientFullName}
											</span>
											<span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]">
												{cert.kinshipNameRu}
											</span>
											<span className="text-[11px] font-mono text-[var(--teal-text)] font-semibold">
												{cert.certificateNumber}
											</span>
										</div>

										<div className="text-[11px] text-[var(--muted)] flex items-center gap-2 mt-1 flex-wrap">
											<span>Плательщик: {cert.payerFullName}</span>
											<span>•</span>
											<span>Код 01: {formatMajorDisplayMoney(cert.code01AmountRub, moneyOpts)}</span>
											{cert.code02AmountRub > 0 && (
												<>
													<span>•</span>
													<span className="font-semibold text-[var(--bad-fg)]">
														Код 02: {formatMajorDisplayMoney(cert.code02AmountRub, moneyOpts)}
													</span>
												</>
											)}
										</div>
									</div>

									<div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--line)]">
										<div className="text-left sm:text-right">
											<span className="text-xs font-medium text-[var(--ink-muted)] block">
												К возврату 13%
											</span>
											<span className="dente-money font-sans tabular-nums text-sm sm:text-base font-bold text-[var(--success-ink)] block">
												+{formatMajorDisplayMoney(cert.estimated13PercentRefundRub, moneyOpts)}
											</span>
										</div>

										<div className="flex items-center gap-1.5 shrink-0">
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												data-testid={`btn-download-xml-${cert.patientId}`}
												onClick={() => downloadXmlPayload(cert.xmlPayload, cert.xmlFileName)}
												className="font-semibold max-md:min-h-[44px] max-md:min-w-[44px]"
												title="Скачать официальный XML-файл для отправки в налоговую"
												aria-label={`Скачать XML-справку для ${cert.patientFullName}`}
												leftIcon={<Download className="w-3.5 h-3.5 text-[var(--teal-text)] shrink-0" />}
											>
												<span className="hidden sm:inline">XML</span>
											</DenteButton>

											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												data-testid={`btn-print-tax-${cert.patientId}`}
												onClick={() =>
													printTaxCertificateHtml(cert, {
														...clinicProfile,
														timezone: effectiveTimezone,
														currencyCode: effectiveCurrency,
														locale: effectiveLocale,
													})
												}
												className="font-semibold max-md:min-h-[44px] max-md:min-w-[44px]"
												title="Печать справки об оплате медицинских услуг"
												aria-label={`Распечатать справку для ${cert.patientFullName}`}
												leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}
											>
												<span className="hidden sm:inline">Печать</span>
											</DenteButton>
										</div>
									</div>
								</div>
							))}
						</div>
					</div>
				)}
			</div>
		);
	});
