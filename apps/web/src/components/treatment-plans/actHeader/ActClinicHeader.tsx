/**
 * apps/web/src/components/treatment-plans/actHeader/ActClinicHeader.tsx
 *
 * Шапка клиники в Акте: современная разметка с логотипом и делегирование в классический/минимальный вид.
 */

import React from "react";
import { Building2 } from "lucide-react";
import type { DocumentBrandColorPalette } from "../../../store/documentBrandingStore";
import { ActClassicCenteredHeader, ActMinimalCleanHeader } from "./ActClassicAndMinimalHeader";

export interface ActClinicHeaderProps {
	readonly headerStyle: "modern_split" | "classic_centered" | "minimal_clean";
	readonly palette: DocumentBrandColorPalette;
	readonly clinicName: string;
	readonly slogan?: string | undefined;
	readonly showClinicLogo: boolean;
	readonly logoUrl?: string | null | undefined;
	readonly showClinicRequisites: boolean;
	readonly legalName: string;
	readonly inn: string;
	readonly kpp: string;
	readonly ogrn: string;
	readonly address: string;
	readonly license: string;
	readonly phone: string;
	readonly website: string;
	readonly email: string;
}

export const ActClinicHeader: React.FC<ActClinicHeaderProps> = (props) => {
	const {
		headerStyle,
		palette,
		clinicName,
		slogan,
		showClinicLogo,
		logoUrl,
		showClinicRequisites,
		legalName,
		inn,
		kpp,
		ogrn,
		address,
		license,
		phone,
		website,
		email,
	} = props;

	if (headerStyle === "classic_centered") {
		return <ActClassicCenteredHeader {...props} />;
	}

	if (headerStyle === "minimal_clean") {
		return <ActMinimalCleanHeader {...props} />;
	}

	const cleanLegalName = legalName.trim();
	const cleanLicense = license.trim();
	const cleanInn = inn.trim();
	const cleanKpp = kpp.trim();
	const cleanOgrn = ogrn.trim();
	const cleanAddress = address.trim();
	const cleanPhone = phone.trim();
	const cleanWebsite = website.trim();
	const cleanEmail = email.trim();

	const taxLine = [
		cleanInn ? `ИНН: ${cleanInn}` : "",
		cleanKpp ? `КПП: ${cleanKpp}` : "",
		cleanOgrn ? `ОГРН: ${cleanOgrn}` : "",
	]
		.filter(Boolean)
		.join(" · ");

	const contactParts: React.ReactNode[] = [];
	if (cleanPhone) {
		contactParts.push(
			<React.Fragment key="phone">
				Тел: <strong>{cleanPhone}</strong>
			</React.Fragment>,
		);
	}
	if (cleanWebsite) contactParts.push(cleanWebsite);
	if (cleanEmail) contactParts.push(cleanEmail);

	const hasRequisitesContent = Boolean(
		cleanLicense || taxLine || cleanAddress || contactParts.length > 0,
	);

	return (
		<header
			className="doc-header-modern-split flex items-start justify-between border-b-2 pb-4 mb-4"
			style={{ borderColor: palette.primary }}
		>
			<div className="flex items-center gap-3.5">
				{showClinicLogo && (
					<div
						className="w-14 h-14 rounded-2xl flex items-center justify-center font-black text-2xl text-white shadow-sm shrink-0 border border-white/20"
						style={{ backgroundColor: palette.primary }}
					>
						{logoUrl ? (
							<img src={logoUrl} alt={clinicName.trim() || "Логотип клиники"} className="w-full h-full object-contain rounded-2xl" />
						) : (
							<Building2 className="w-8 h-8 text-white" />
						)}
					</div>
				)}
				<div>
					{clinicName.trim() && (
						<div className="doc-brand-title text-xl font-black tracking-tight" style={{ color: palette.primaryDark }}>
							{clinicName.trim()}
						</div>
					)}
					{slogan && (
						<div className="doc-brand-slogan text-xs text-slate-500 font-semibold mt-0.5">
							{slogan}
						</div>
					)}
					{cleanLegalName && (
						<div className="doc-clinic-meta text-xs font-semibold text-[var(--ink-2)] print:text-slate-700 mt-0.5">
							{cleanLegalName}
						</div>
					)}
				</div>
			</div>
			{showClinicRequisites && hasRequisitesContent && (
				<div className="text-right doc-clinic-meta text-[11px] leading-tight text-[var(--ink-muted)] print:text-slate-600 max-w-sm">
					{cleanLicense && (
						<div className="font-bold text-[var(--ink)] print:text-slate-900" style={{ color: palette.primaryDark }}>
							Лицензия: {cleanLicense}
						</div>
					)}
					{taxLine && <div className="mt-0.5">{taxLine}</div>}
					{cleanAddress && <div className="mt-0.5">{cleanAddress}</div>}
					{contactParts.length > 0 && (
						<div className="mt-0.5">
							{contactParts.map((part, idx) => (
								<React.Fragment key={idx}>
									{idx > 0 ? " · " : null}
									{part}
								</React.Fragment>
							))}
						</div>
					)}
				</div>
			)}
		</header>
	);
};
