/**
 * apps/web/src/components/documents/studio/DocumentsPackageSelector.tsx
 *
 * Селектор канонических пакетов документов клиники РФ (Мандаты 8e, 8n, 8x).
 * Отображает 4 ключевых пакета и подкатегории согласий без советского канцелярита.
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../../i18n/formatDisplayMoney";
import { DenteButton, DenteCheckbox } from "../../ui/index.js";
import { getCurrentClinicTaxYear } from "../ndflXml/fnsNdflXmlPresets";
import {
	CANONICAL_CLINIC_PACKAGES,
	type ConsentSubKind,
	type DocumentPackageKey,
} from "../../consents/consentCatalogData";

export interface DocumentsPackageSelectorProps {
	readonly activePackage: DocumentPackageKey;
	readonly onSelectPackage: (pkgKey: DocumentPackageKey) => void;
	readonly activeConsentSubKind: ConsentSubKind;
	readonly onSelectConsentSubKind: (subKind: ConsentSubKind) => void;
	readonly taxYear?: number | undefined;
	readonly onSelectTaxYear?: ((year: number) => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceNow?: Date | string | number | undefined;
	readonly taxCode01Kopecks?: number | undefined;
	readonly taxCode02Kopecks?: number | undefined;
	readonly allowPdnMessengerNotifications?: boolean | undefined;
	readonly onTogglePdnMessengerNotifications?: ((allowed: boolean) => void) | undefined;
	readonly allowClinicalPhotoBiometrics?: boolean | undefined;
	readonly onToggleClinicalPhotoBiometrics?: ((allowed: boolean) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

const CONSENT_SUB_KINDS: readonly { id: ConsentSubKind; label: string }[] = [
	{ id: "therapy", label: "Терапия" },
	{ id: "surgery", label: "Хирургия" },
	{ id: "implant", label: "Имплантация" },
	{ id: "orthopedics", label: "Ортопедия" },
	{ id: "anesthesia", label: "Анестезия" },
];

export const DocumentsPackageSelector: React.FC<DocumentsPackageSelectorProps> = ({
	activePackage,
	onSelectPackage,
	activeConsentSubKind,
	onSelectConsentSubKind,
	taxYear,
	onSelectTaxYear,
	clinicTimezone,
	referenceNow,
	taxCode01Kopecks = 0,
	taxCode02Kopecks = 0,
	allowPdnMessengerNotifications = false,
	onTogglePdnMessengerNotifications,
	allowClinicalPhotoBiometrics = false,
	onToggleClinicalPhotoBiometrics,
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
		...(effectiveCurrency === "RUB" ? { trimWholeFraction: true } : {}),
	};
	const rfLimitFormatted = formatMajorDisplayMoney(150000, {
		currencyCode: "RUB",
		locale: "ru-RU",
		trimWholeFraction: true,
	});
	const currentClinicTaxYear = getCurrentClinicTaxYear(clinicTimezone, referenceNow);
	const resolvedTaxYear = taxYear ?? currentClinicTaxYear;
	const taxYearOptions: readonly [number, number, number] = [
		currentClinicTaxYear - 2,
		currentClinicTaxYear - 1,
		currentClinicTaxYear,
	];
	const inactivePackageIds = CANONICAL_CLINIC_PACKAGES
		.filter((pkg) => pkg.id !== activePackage)
		.map((pkg) => pkg.id);
	const mobileTrailingOddId =
		inactivePackageIds.length % 2 === 1
			? inactivePackageIds[inactivePackageIds.length - 1]
			: null;

	return (
		<div>
			<div className="dente-docs-section-label">Стандартные пакеты приёма</div>
			<div className="dente-docs-package-list">
				{CANONICAL_CLINIC_PACKAGES.map((pkg) => {
					const isActive = activePackage === pkg.id;
					const isMobileFullWidth = !isActive && pkg.id === mobileTrailingOddId;
					const displayTitle =
						pkg.id === "egisz_refusal" ? "Отказ от передачи в госреестр" : pkg.titleRu;
					const displayDescription =
						pkg.id === "egisz_refusal"
							? "Официальное заявление пациента об отказе от предоставления СНИЛС и передачи сведений в государственный реестр"
							: pkg.descriptionRu;
					return (
						<div
							key={pkg.id}
							onClick={() => onSelectPackage(pkg.id)}
							className={`dente-docs-package-card ${isActive ? "is-active" : ""} ${isMobileFullWidth ? "is-mobile-full-width" : ""}`}
							role="button"
							tabIndex={0}
							onKeyDown={(e) => {
								if (e.key === "Enter" || e.key === " ") {
									e.preventDefault();
									onSelectPackage(pkg.id);
								}
							}}
						>
							<div className="dente-docs-package-header">
								<span className="dente-docs-package-title">{displayTitle}</span>
								<span className="dente-docs-package-badge">{pkg.badgeRu}</span>
							</div>
							<p className="dente-docs-package-desc">{displayDescription}</p>

							{/* Подкатегории для согласий */}
							{pkg.id === "informed_consent" && isActive && (
								<div className="dente-docs-subkind-chips">
									{CONSENT_SUB_KINDS.map((sub) => (
										<DenteButton
											key={sub.id}
											type="button"
											variant="ghost"
											size="md"
											onClick={(e) => {
												e.stopPropagation();
												onSelectConsentSubKind(sub.id);
											}}
											className={`dente-subkind-chip max-md:min-h-[44px] max-md:h-11 max-md:px-3 ${activeConsentSubKind === sub.id ? "is-active" : ""}`}
										>
											{sub.label}
										</DenteButton>
									))}
								</div>
							)}

							{/* Отдельные чекбоксы согласий ПДн (уведомления и клиническая фотосъёмка) */}
							{pkg.id === "pdn_consent" && isActive && (
								<div
									className="mt-2 pt-2 border-t border-[var(--line)] w-full space-y-2"
									onClick={(e) => e.stopPropagation()}
								>
									<DenteCheckbox
										checked={allowPdnMessengerNotifications}
										onCheckedChange={(checked) =>
											onTogglePdnMessengerNotifications?.(checked)
										}
										label="Разрешить напоминания в мессенджерах"
										data-testid="checkbox-pdn-messenger-optin"
									/>
									<DenteCheckbox
										checked={allowClinicalPhotoBiometrics}
										onCheckedChange={(checked) =>
											onToggleClinicalPhotoBiometrics?.(checked)
										}
										label="Разрешить клиническую фотосъёмку для карты лечения"
										data-testid="checkbox-pdn-photo-biometrics-optin"
									/>
								</div>
							)}

							{/* Спокойная подсказка для отказа ЕГИСЗ (без блокировки CTA) */}
							{pkg.id === "egisz_refusal" && isActive && (
								<div
									className="mt-1.5 text-[11px] text-[var(--ink-muted)] leading-snug"
									data-testid="egisz-refusal-autonomy-note"
								>
									Печать и сохранение доступны сразу без СНИЛС — лечение не блокируется.
								</div>
							)}

							{/* Экспресс-выбор налогового периода и сводка Код 1 vs Код 2 */}
							{pkg.id === "tax_certificate" && isActive && (
								<div className="w-full">
									<div className="dente-docs-subkind-chips" data-testid="tax-year-chips">
										{taxYearOptions.map((yr) => (
											<DenteButton
												key={yr}
												type="button"
												variant="ghost"
												size="sm"
												onClick={(e) => {
													e.stopPropagation();
													onSelectTaxYear?.(yr);
												}}
												className={`dente-subkind-chip h-auto ${resolvedTaxYear === yr ? "is-active" : ""}`}
												title={`Сформировать справку для налогового вычета за ${yr} год`}
											>
												{yr} год
											</DenteButton>
										))}
									</div>
									<div
										className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]"
										data-testid="tax-code-split-summary"
									>
										<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2 py-1">
											<div className="text-[var(--ink-muted)]">{`Код 1 (до ${rfLimitFormatted})`}</div>
											<div className="font-semibold dente-money font-sans tabular-nums text-[var(--ink)]">
												{formatMinorDisplayMoney(taxCode01Kopecks, moneyOpts)}
											</div>
										</div>
										<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2 py-1">
											<div className="text-[var(--ink-muted)]">Код 2 (без лимита)</div>
											<div className="font-semibold dente-money font-sans tabular-nums text-[var(--ink)]">
												{formatMinorDisplayMoney(taxCode02Kopecks, moneyOpts)}
											</div>
										</div>
									</div>
								</div>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);
};

DocumentsPackageSelector.displayName = "DocumentsPackageSelector";
