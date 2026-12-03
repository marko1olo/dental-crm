import React from "react";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore.js";
import { formatPrintBlankField, sanitizeClinicalPrintLabel } from "./DentePrintEngine.js";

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
	const branding = useDocumentBrandingStore();
	const resolvedName = sanitizeClinicalPrintLabel(
		formatPrintBlankField(
			legalName || clinicName || branding.clinicLegalName || branding.clinicName,
		),
	);
	const resolvedLogo = logoUrl !== undefined ? logoUrl : branding.logoUrl;
	const resolvedShowLogo = showLogo ?? branding.showClinicLogo;
	const resolvedShowRequisites = showRequisites ?? branding.showClinicRequisites;
	const resolvedSlogan = slogan !== undefined ? slogan : branding.slogan;
	const resolvedAddress = formatPrintBlankField(address || branding.clinicAddress);
	const resolvedPhone = formatPrintBlankField(phone || branding.clinicPhone);
	const resolvedInn = formatPrintBlankField(inn || branding.clinicInn);
	const resolvedOgrn = (ogrn || branding.clinicOgrn || "").trim();
	const resolvedLicense = formatPrintBlankField(licenseNumber || branding.licenseNumber);

	return (
		<header className="dente-print-header print-paper-sheet">
			<div className="dente-print-header-brand">
				{resolvedShowLogo && resolvedLogo ? (
					<img
						className="dente-print-logo"
						src={resolvedLogo}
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
					<div>{resolvedAddress}</div>
					<div>
						Тел.: {resolvedPhone} · ИНН: {resolvedInn}
						{resolvedOgrn ? ` · ОГРН: ${resolvedOgrn}` : ""}
					</div>
					<div>Лицензия на мед. деятельность: № {resolvedLicense}</div>
				</div>
			) : null}
		</header>
	);
};

DentePrintHeader.displayName = "DentePrintHeader";
