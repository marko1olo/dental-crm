/**
 * apps/web/src/components/documents/studio/DocumentsA4Preview.tsx
 *
 * Компонент визуального предпросмотра медицинского листа формата А4 (Мандаты 8e, 8am).
 * Живое отображение бланка клиники, реквизитов, статуса подписания и финансовых сумм.
 */
import React from "react";
import { resolveMinorLegalCapacity } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import type { SupportedUiLocale } from "../../../i18n/types.js";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone.js";
import { useAppSessionBridgeStore } from "../../../store/appSessionBridgeStore.js";
import { useAppStore } from "../../../store/appStore.js";
import { DentePatientLocaleQuickSwitcher } from "../../print/DentePatientLocaleQuickSwitcher.js";
import {
	buildLocalizedA4DocumentBodyLines,
	resolvePrintI18nText,
} from "../../print/printLocaleHelper.js";
import {
	formatKopecksToRubles,
	type DocumentPackageKey,
	type PatientRequisites,
} from "../../consents/consentCatalogData";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { NO_PATIENT_SELECTED_PLACEHOLDER } from "../types";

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
	readonly activePackage?: DocumentPackageKey | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

function sanitizePreviewText(line: string, fallbackDate: string): string {
	const cleaned = line
		.replace(
			/(Врач|Принял сотрудник клиники|Пациент|Законный представитель|Исполнитель)\s*:\s*_{2,}\s*\/\s*([^/\n]+?)\s*\//g,
			(_match, role: string, signerName: string) => {
				const trimmedName = signerName.trim();
				return !trimmedName || /^_+$/.test(trimmedName)
					? `${role}: ________________`
					: `${role}: ${trimmedName}`;
			},
		)
		.replace(/\+7\s*\(_{2,}\)\s*_{2,}-_{2,}-_{2,}/g, "________________")
		.replace(/(клиник[уеаи])\s+«_{2,}»/gi, "$1")
		.replace(/«_{2,}»\s*_{2,}\s*20_{2,}\s*г\./g, fallbackDate || "«___» ________ ____ г.")
		.replace(/«_{2,}»\s*_{2,}\s*_{2,}\s*г\./g, "«___» ________ ____ г.")
		.replace(/(?:паспорт\s*:?\s*)?серия\s*_{2,}\s*№\s*_{2,}(?:\s*,?\s*выдан\s+_{2,})?/gi, "паспорт: серия ____ № ______")
		.replace(/«_{2,}»/g, "________________")
		.replace(/_{4,}/g, "________________")
		.replace(/(?<![А-ЯЁа-яёA-Za-z0-9_])ЕГИСЗ(?:\s*\(РЭМД\))?(?![А-ЯЁа-яёA-Za-z0-9_])/g, "государственный реестр")
		.replace(/\s{2,}(?=(?:Пациент|Принял сотрудник клиники|Врач|Исполнитель|Законный представитель)\s*:)/g, "\n")
		.replace(/ {2,}/g, " ");
	return cleaned;
}

function formatPreviewLine(line: string, fallbackDate: string): string {
	const sanitized = sanitizePreviewText(line, fallbackDate);
	const trimmed = sanitized.trim();
	if (!trimmed) return sanitized;
	const letters = trimmed.replace(/[^A-Za-zА-ЯЁа-яё]/g, "");
	if (letters.length >= 6 && letters === letters.toUpperCase()) {
		const lower = trimmed.toLowerCase();
		return lower.replace(/[a-zа-яё]/i, (ch) => ch.toUpperCase());
	}
	return sanitized;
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
	activePackage,
	clinicTimezone,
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

	const draftClinicName =
		clinicProfileDraft.clinicName.trim() || clinicProfileDraft.legalName.trim();
	const clinicNameClean = (isUnderscoreBlank(clinic.name)
		? draftClinicName || clinic.name
		: clinic.name
	).trim().replace(/\s*\(Демо\)\s*$/i, "");
	const resolvedClinic = React.useMemo(
		() => ({
			name: clinicNameClean,
			inn: clinic.inn.trim() || clinicProfileDraft.inn.trim(),
			license: clinic.license.trim() || clinicProfileDraft.medicalLicenseNumber.trim(),
			address: clinic.address.trim() || clinicProfileDraft.address.trim(),
			phone: clinic.phone.trim() || clinicProfileDraft.phone.trim(),
		}),
		[clinic, clinicNameClean, clinicProfileDraft],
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
		const isFooterSignLine = (raw: string) =>
			/^\s*Врач:\s*[\s\S]*(?:Пациент|Законный представитель):\s*/i.test(raw);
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
		const baseLines = localized ?? renderedDocumentText.split("\n").map((line) => formatPreviewLine(line, currentDate));
		return baseLines.filter((line) => !isFooterSignLine(line)).map((line) => line.replace(/\s*\(Демо\)\s*/gi, " "));
	}, [
		tPatient,
		patientPreferredLocale,
		renderedDocumentText,
		resolvedClinic.name,
		patient.fullName,
		formattedBirthDate,
		resolvedDoctorName,
		currentDate,
	]);

	const phoneShortLabel = resolvePrintI18nText(tPatient, "print.phoneShortLabel", "Тел.:");
	const licenseLabel = resolvePrintI18nText(tPatient, "print.licenseLabel", "Лицензия:");
	const dateLabel = resolvePrintI18nText(tPatient, "print.dateLabel", "Дата");
	const totalAmountLabel = resolvePrintI18nText(tPatient, "print.totalAmountLabel", "Сумма");
	const executorLabel = resolvePrintI18nText(tPatient, "print.executorLabel", "Исполнитель");
	const patientLabel = resolvePrintI18nText(tPatient, "print.patientLabel", "Пациент");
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

	const resolvedClinicTimezone = useEffectiveClinicTimezone(clinicTimezone);
	const minorCapacity = React.useMemo(
		() =>
			resolveMinorLegalCapacity(
				patient.birthDate,
				resolvedClinicTimezone,
				currentDate || new Date(),
			),
		[patient.birthDate, resolvedClinicTimezone, currentDate],
	);
	const requiresLegalRepSignature =
		activePackage === "informed_consent"
			? minorCapacity.requiresRepresentativeForConsent
			: activePackage === "intake" ||
				  activePackage === "pdn_consent" ||
				  activePackage === "egisz_refusal"
				? minorCapacity.requiresRepresentativeForContract
				: false;
	const signerRoleLabel = requiresLegalRepSignature ? "Законный представитель" : patientLabel;
	const bodyHasDate = /(?:^|\n)[^\n]*Дата(?:\s+оформления|\s+выдачи)?\s*:/im.test(renderedDocumentText);
	const signerDisplayName = requiresLegalRepSignature
		? patient.legalRepresentativeName?.trim() || "________________"
		: patient.fullName.trim() || "________________";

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
			{!isDemoShowcaseMode() && !patient.fullName.trim() ? (
				<div
					className="no-print mb-2.5 w-full max-w-[820px] px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--ink-muted)]"
					data-testid="a4-preview-unselected-patient-hint"
				>
					{NO_PATIENT_SELECTED_PLACEHOLDER}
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
							<bdi>{resolvedClinic.name || "Реквизиты клиники не заполнены"}</bdi>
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
						{!bodyHasDate ? (
							<div className="whitespace-nowrap">
								{dateLabel}:{" "}
								<bdi dir="ltr" style={{ direction: "ltr", unicodeBidi: "isolate" }}>
									{currentDate}
								</bdi>
							</div>
						) : null}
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
							<bdi>{resolvedDoctorName || "________________"}</bdi>
						</div>
						<div className="mt-4 flex flex-wrap items-center gap-3 text-[var(--ink-muted)]">
							<span className="inline-flex items-end gap-1.5">
								<span className="inline-block w-24 border-b border-dashed border-[#94a3b8]" aria-hidden="true" />
								<span className="text-[11px] text-[var(--ink-muted)]">Подпись врача</span>
							</span>
							<span>{stampShort}</span>
						</div>
					</div>

					<div className="text-end">
						<div className="font-semibold text-[var(--ink)]">{signerRoleLabel}:</div>
						<div className="text-[var(--ink-secondary)]">
							<bdi>{signerDisplayName}</bdi>
						</div>
						{requiresLegalRepSignature && patient.fullName.trim() ? (
							<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
								<bdi>за пациента: {patient.fullName.trim()}</bdi>
							</div>
						) : null}
						<div className="mt-4 text-[var(--ink-muted)]">
							{effectiveHasSigned ? (
								`${signedByPatientLabel} ${signedAtTimeStr ? `${signedAtTimeStr} ` : ""}[OK]`
							) : (
								<span className="inline-flex items-end gap-1.5">
									<span className="inline-block w-24 border-b border-dashed border-[#94a3b8]" aria-hidden="true" />
									<span className="text-[11px] text-[var(--ink-muted)]">Подпись пациента</span>
								</span>
							)}
						</div>
					</div>
				</div>
			</div>
		</main>
	);
};

DocumentsA4Preview.displayName = "DocumentsA4Preview";
