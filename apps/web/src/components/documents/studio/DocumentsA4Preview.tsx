/**
 * apps/web/src/components/documents/studio/DocumentsA4Preview.tsx
 *
 * Компонент визуального предпросмотра медицинского листа формата А4 (Мандаты 8e, 8am).
 * Живое отображение бланка клиники, реквизитов, статуса подписания и финансовых сумм.
 */
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import type { SupportedUiLocale } from "../../../i18n/types.js";
import { useAppSessionBridgeStore } from "../../../store/appSessionBridgeStore.js";
import { useAppStore } from "../../../store/appStore.js";
import { DentePatientLocaleQuickSwitcher } from "../../print/DentePatientLocaleQuickSwitcher.js";
import {
	buildLocalizedA4DocumentBodyLines,
	resolvePrintI18nText,
} from "../../print/printLocaleHelper.js";
import { formatKopecksToRubles, type PatientRequisites } from "../../consents/consentCatalogData";

export interface DocumentsA4PreviewProps {
	readonly clinic: {
		readonly name: string;
		readonly inn: string;
		readonly license: string;
		readonly address: string;
		readonly phone: string;
	};
	readonly patient: PatientRequisites;
	readonly effectiveDoctorName: string;
	readonly currentDate: string;
	readonly totalDisplayAmountKopecks: number;
	readonly renderedDocumentText: string;
	readonly effectiveHasSigned: boolean;
	readonly signedAtTimeStr?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly savedPreferredLocale?: SupportedUiLocale | null | undefined;
	readonly onLocaleChange?: ((locale: SupportedUiLocale) => void) | undefined;
	readonly showLocaleSwitcher?: boolean | undefined;
	readonly localeSwitcherMobileOnly?: boolean | undefined;
	readonly className?: string | undefined;
}

function formatPreviewLine(line: string): string {
	const trimmed = line.trim();
	if (!trimmed) return line;
	const letters = trimmed.replace(/[^A-Za-zА-ЯЁа-яё]/g, "");
	if (letters.length >= 6 && letters === letters.toUpperCase()) {
		const lower = trimmed.toLowerCase();
		return lower.replace(/[a-zа-яё]/i, (ch) => ch.toUpperCase());
	}
	return line;
}

function isUnderscoreBlank(value: string | null | undefined): boolean {
	const trimmed = (value ?? "").trim();
	return !trimmed || /^_+$/.test(trimmed);
}

export const DocumentsA4Preview: React.FC<DocumentsA4PreviewProps> = ({
	clinic,
	patient,
	effectiveDoctorName,
	currentDate,
	totalDisplayAmountKopecks,
	renderedDocumentText,
	effectiveHasSigned,
	signedAtTimeStr,
	patientId = null,
	savedPreferredLocale,
	onLocaleChange,
	showLocaleSwitcher = true,
	localeSwitcherMobileOnly = true,
	className = "",
}) => {
	const {
		patientPreferredLocale,
		patientDirection,
		currencyCode,
		patientCurrencyCode,
		formatMoney,
		tPatient,
	} = useClinicLocale();
	const clinicProfileDraft = useAppStore((s) => s.clinicProfileDraft);
	const storeDoctorName = useAppStore((s) => s.activeDoctorName);
	const bridgedStaffName = useAppSessionBridgeStore(
		(s) => s.session?.sessionAuth?.activeStaffUser?.fullName,
	);

	const resolvedClinic = React.useMemo(
		() => ({
			name: isUnderscoreBlank(clinic.name)
				? (clinicProfileDraft.clinicName || clinicProfileDraft.legalName || clinic.name).trim()
				: clinic.name.trim(),
			inn: clinic.inn.trim() || clinicProfileDraft.inn.trim(),
			license: clinic.license.trim() || clinicProfileDraft.medicalLicenseNumber.trim(),
			address: clinic.address.trim() || clinicProfileDraft.address.trim(),
			phone: clinic.phone.trim() || clinicProfileDraft.phone.trim(),
		}),
		[clinic, clinicProfileDraft],
	);

	const resolvedDoctorName = isUnderscoreBlank(effectiveDoctorName)
		? (bridgedStaffName || storeDoctorName || effectiveDoctorName).trim()
		: effectiveDoctorName.trim();

	const formattedBirthDate = React.useMemo(() => {
		const raw = patient.birthDate.trim();
		const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
		return m ? `${m[3]}.${m[2]}.${m[1]}` : raw;
	}, [patient.birthDate]);

	const documentLines = React.useMemo(() => {
		const localized = buildLocalizedA4DocumentBodyLines(
			tPatient,
			patientPreferredLocale,
			renderedDocumentText,
			{
				clinicName: resolvedClinic.name,
				patientName: patient.fullName,
				birthDate: formattedBirthDate,
				doctorName: resolvedDoctorName,
			},
		);
		if (localized) return localized;
		return renderedDocumentText.split("\n").map(formatPreviewLine);
	}, [
		tPatient,
		patientPreferredLocale,
		renderedDocumentText,
		resolvedClinic.name,
		patient.fullName,
		formattedBirthDate,
		resolvedDoctorName,
	]);

	const phoneShortLabel = resolvePrintI18nText(tPatient, "print.phoneShortLabel", "Тел.:");
	const licenseLabel = resolvePrintI18nText(tPatient, "print.licenseLabel", "Лицензия:");
	const dateLabel = resolvePrintI18nText(tPatient, "print.dateLabel", "Дата");
	const totalAmountLabel = resolvePrintI18nText(tPatient, "print.totalAmountLabel", "Сумма");
	const executorLabel = resolvePrintI18nText(tPatient, "print.executorLabel", "Исполнитель");
	const patientLabel = resolvePrintI18nText(tPatient, "print.patientLabel", "Пациент");
	const signaturePlaceholder = resolvePrintI18nText(
		tPatient,
		"print.signaturePlaceholder",
		"Подпись: ______________________",
	);
	const stampShort = resolvePrintI18nText(tPatient, "print.stampShort", "М.П.");
	const signedByPatientLabel = resolvePrintI18nText(
		tPatient,
		"print.signedByPatient",
		"Подписано пациентом",
	);

	const activePatientCurrency = patientCurrencyCode || currencyCode;
	const formattedTotal =
		patientPreferredLocale === "ru-RU" && activePatientCurrency === "RUB"
			? formatKopecksToRubles(totalDisplayAmountKopecks)
			: formatMoney(totalDisplayAmountKopecks, {
					forPatient: true,
					currencyCode: activePatientCurrency,
				});

	const clinicAddress = resolvedClinic.address;
	const clinicPhone = resolvedClinic.phone;
	const clinicLicenseLine = resolvedClinic.license;

	return (
		<main className={`dente-docs-preview-area ${className}`.trim()}>
			{showLocaleSwitcher ? (
				<div
					className={[
						"no-print mb-2 lg:mb-3 flex justify-center w-full max-w-[794px]",
						localeSwitcherMobileOnly ? "lg:hidden" : "",
					]
						.filter(Boolean)
						.join(" ")}
				>
					<DentePatientLocaleQuickSwitcher
						compact
						patientId={patientId}
						savedPreferredLocale={savedPreferredLocale}
						onLocaleChange={onLocaleChange}
						testIdPrefix="studio-preview-patient-locale"
					/>
				</div>
			) : null}
			<div
				className="dente-a4-paper-sheet print-paper-sheet"
				dir={patientDirection}
				lang={patientPreferredLocale}
				data-paper-sheet
				data-preserve-white="true"
				data-patient-locale={patientPreferredLocale}
				data-print-direction={patientDirection}
				data-testid="dente-a4-paper-sheet"
			>
				{/* Шапка бланка А4 */}
				<div className="dente-a4-sheet-header gap-3">
					<div className="min-w-0">
						<div className="dente-a4-clinic-name">
							<bdi>{resolvedClinic.name}</bdi>
						</div>
						{clinicAddress || clinicPhone ? (
							<div className="dente-a4-clinic-sub">
								{clinicAddress ? <bdi>{clinicAddress}</bdi> : null}
								{clinicAddress && clinicPhone ? " · " : null}
								{clinicPhone ? (
									<>
										{phoneShortLabel}{" "}
										<bdi
											dir="ltr"
											className="dente-bidi-ltr inline-block"
											style={{ direction: "ltr", unicodeBidi: "isolate" }}
										>
											{clinicPhone}
										</bdi>
									</>
								) : null}
							</div>
						) : null}
						{clinicLicenseLine ? (
							<div className="dente-a4-clinic-sub">
								{licenseLabel}{" "}
								<bdi
									dir="ltr"
									className="dente-bidi-ltr inline-block"
									style={{ direction: "ltr", unicodeBidi: "isolate" }}
								>
									{clinicLicenseLine}
								</bdi>
							</div>
						) : null}
					</div>
					<div className="dente-a4-date-badge whitespace-nowrap shrink-0">
						<div className="whitespace-nowrap">
							{dateLabel}:{" "}
							<bdi dir="ltr" style={{ direction: "ltr", unicodeBidi: "isolate" }}>
								{currentDate}
							</bdi>
						</div>
						{totalDisplayAmountKopecks > 0 ? (
							<div className="text-teal-900 font-semibold mt-1 whitespace-nowrap">
								{totalAmountLabel}:{" "}
								<bdi
									className="dente-money"
									dir="ltr"
									style={{ direction: "ltr", unicodeBidi: "isolate" }}
								>
									{formattedTotal}
								</bdi>
							</div>
						) : null}
					</div>
				</div>

				{/* Содержимое бланка */}
				<div className="dente-a4-text-body">
					{documentLines.map((line, index) => (
						<p key={index} className="m-0 min-h-[1em]">
							<bdi>{line}</bdi>
						</p>
					))}
				</div>

				{/* Подвал с подписями сторон */}
				<div className="dente-a4-sheet-footer">
					<div>
						<div className="font-semibold text-[var(--ink)]">{executorLabel}:</div>
						<div className="text-[var(--ink-secondary)]">
							<bdi>{resolvedDoctorName}</bdi>
						</div>
						<div className="mt-4 flex flex-wrap items-center gap-3 text-[var(--ink-muted)]">
							<span>{signaturePlaceholder}</span>
							<span>{stampShort}</span>
						</div>
					</div>

					<div className="text-end">
						<div className="font-semibold text-[var(--ink)]">{patientLabel}:</div>
						<div className="text-[var(--ink-secondary)]">
							<bdi>{patient.fullName || "______________________"}</bdi>
						</div>
						<div className="mt-4 text-[var(--ink-muted)]">
							{effectiveHasSigned
								? `${signedByPatientLabel} ${signedAtTimeStr ? `${signedAtTimeStr} ` : ""}[OK]`
								: signaturePlaceholder}
						</div>
					</div>
				</div>
			</div>
		</main>
	);
};

DocumentsA4Preview.displayName = "DocumentsA4Preview";
