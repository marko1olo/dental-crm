import React from "react";
import { sanitizePrintImageUrl } from "@dental/shared";
import { useShallow } from "zustand/react/shallow";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import { useOptionalClinicBranding } from "../../providers/ClinicBrandingProvider.js";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore.js";
import { formatPrintBlankField, sanitizeClinicalPrintLabel } from "./DentePrintEngine.js";
import { resolvePrintI18nText } from "./printLocaleHelper.js";

export interface DentePrintHeaderProps {
	readonly clinicName?: string | null | undefined;
	readonly legalName?: string | null | undefined;
	readonly address?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly inn?: string | null | undefined;
	readonly ogrn?: string | null | undefined;
	readonly licenseNumber?: string | null | undefined;
	readonly logoUrl?: string | null | undefined;
	readonly slogan?: string | null | undefined;
	readonly showLogo?: boolean | undefined;
	readonly showRequisites?: boolean | undefined;
}

export const DentePrintHeader: React.FC<DentePrintHeaderProps> = ({
	clinicName,
	legalName,
	address,
	phone,
	inn,
	ogrn,
	licenseNumber,
	logoUrl,
	slogan,
	showLogo,
	showRequisites,
}) => {
	const storeBranding = useDocumentBrandingStore(
		useShallow((s) => ({
			clinicName: s.clinicName,
			clinicLegalName: s.clinicLegalName,
			clinicAddress: s.clinicAddress,
			clinicPhone: s.clinicPhone,
			clinicInn: s.clinicInn,
			clinicOgrn: s.clinicOgrn,
			licenseNumber: s.licenseNumber,
			logoUrl: s.logoUrl,
			slogan: s.slogan,
			showClinicLogo: s.showClinicLogo,
			showClinicRequisites: s.showClinicRequisites,
		})),
	);
	const clinicBrandingCtx = useOptionalClinicBranding();
	const { tPatient } = useClinicLocale();
	const providerBranding = clinicBrandingCtx?.branding ?? null;
	const phoneShortLabel = resolvePrintI18nText(tPatient, "print.phoneShortLabel", "Тел.:");
	const taxIdShortLabel = resolvePrintI18nText(tPatient, "print.taxIdShortLabel", "ИНН:");
	const regNumberShortLabel = resolvePrintI18nText(
		tPatient,
		"print.regNumberShortLabel",
		"ОГРН:",
	);
	const licenseLabel = resolvePrintI18nText(
		tPatient,
		"print.licenseLabel",
		"Лицензия на мед. деятельность: №",
	);

	const resolvedName = sanitizeClinicalPrintLabel(
		formatPrintBlankField(
			legalName ||
				clinicName ||
				providerBranding?.clinicLegalName ||
				providerBranding?.clinicName ||
				storeBranding.clinicLegalName ||
				storeBranding.clinicName,
		),
	);
	const resolvedLogo =
		logoUrl !== undefined
			? logoUrl
			: providerBranding
				? (providerBranding.logoUrl ?? storeBranding.logoUrl)
				: storeBranding.logoUrl;
	const safeResolvedLogo = sanitizePrintImageUrl(resolvedLogo);
	const resolvedShowLogo =
		showLogo ?? providerBranding?.showClinicLogo ?? storeBranding.showClinicLogo;
	const resolvedShowRequisites =
		showRequisites ??
		providerBranding?.showClinicRequisites ??
		storeBranding.showClinicRequisites;
	const rawSlogan =
		slogan !== undefined
			? slogan
			: providerBranding
				? providerBranding.slogan
				: storeBranding.slogan;
	const localizedSloganCandidate =
		rawSlogan === "Бережная стоматология с заботой о вашей улыбке"
			? resolvePrintI18nText(
					tPatient,
					"print.defaultSlogan",
					"Бережная стоматология с заботой о вашей улыбке",
				)
			: rawSlogan;
	const resolvedSlogan = localizedSloganCandidate
		? sanitizeClinicalPrintLabel(localizedSloganCandidate)
		: "";
	const resolvedAddress = sanitizeClinicalPrintLabel(
		formatPrintBlankField(
			address || providerBranding?.clinicAddress || storeBranding.clinicAddress,
		),
	);
	const resolvedPhone = formatPrintBlankField(
		phone || providerBranding?.clinicPhone || storeBranding.clinicPhone,
	);
	const resolvedInn = formatPrintBlankField(inn || storeBranding.clinicInn);
	const resolvedOgrn = (ogrn || storeBranding.clinicOgrn || "").trim();
	const resolvedLicense = formatPrintBlankField(
		licenseNumber || providerBranding?.clinicLicenseNumber || storeBranding.licenseNumber,
	);

	return (
		<header className="dente-print-header print-paper-sheet">
			<div className="dente-print-header-brand">
				{resolvedShowLogo && safeResolvedLogo ? (
					<img
						className="dente-print-logo"
						src={safeResolvedLogo}
						alt={resolvedName}
					/>
				) : null}
				<div>
					<div className="dente-print-clinic-name">{resolvedName}</div>
					{resolvedSlogan ? (
						<div className="dente-print-clinic-slogan">{resolvedSlogan}</div>
					) : null}
				</div>
			</div>

			{resolvedShowRequisites ? (
				<div className="dente-print-requisites">
					<div>
						<bdi>{resolvedAddress}</bdi>
					</div>
					<div>
						{phoneShortLabel}{" "}
						<bdi
							dir="ltr"
							data-testid="clinic-phone-ltr"
							className="dente-bidi-ltr inline-block"
							style={{ direction: "ltr", unicodeBidi: "isolate" }}
						>
							{resolvedPhone}
						</bdi>{" "}
						· {taxIdShortLabel}{" "}
						<bdi
							dir="ltr"
							className="dente-bidi-ltr inline-block"
							style={{ direction: "ltr", unicodeBidi: "isolate" }}
						>
							{resolvedInn}
						</bdi>
						{resolvedOgrn ? (
							<>
								{" "}
								· {regNumberShortLabel}{" "}
								<bdi
									dir="ltr"
									className="dente-bidi-ltr inline-block"
									style={{ direction: "ltr", unicodeBidi: "isolate" }}
								>
									{resolvedOgrn}
								</bdi>
							</>
						) : null}
					</div>
					<div>
						{licenseLabel}{" "}
						<bdi
							dir="ltr"
							className="dente-bidi-ltr inline-block"
							style={{ direction: "ltr", unicodeBidi: "isolate" }}
						>
							{resolvedLicense}
						</bdi>
					</div>
				</div>
			) : null}
		</header>
	);
};

DentePrintHeader.displayName = "DentePrintHeader";
