/**
 * apps/web/src/components/treatment-plans/actHeader/ActClassicAndMinimalHeader.tsx
 *
 * Стили классической по центру и минималистичной шапки клиники.
 */

import React from "react";
import type { ActClinicHeaderProps } from "./ActClinicHeader";

function renderJoinedParts(parts: readonly React.ReactNode[]): React.ReactNode {
	return parts.map((part, idx) => (
		<React.Fragment key={idx}>
			{idx > 0 ? " · " : null}
			{part}
		</React.Fragment>
	));
}

export const ActClassicCenteredHeader: React.FC<ActClinicHeaderProps> = ({
	palette,
	clinicName,
	slogan,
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
}) => {
	const cleanClinicName = clinicName.trim();
	const cleanLegalName = legalName.trim();
	const cleanInn = inn.trim();
	const cleanKpp = kpp.trim();
	const cleanOgrn = ogrn.trim();
	const cleanAddress = address.trim();
	const cleanLicense = license.trim();
	const cleanPhone = phone.trim();
	const cleanWebsite = website.trim();
	const cleanEmail = email.trim();

	const innKppPart = [
		cleanInn ? `ИНН: ${cleanInn}` : "",
		cleanKpp ? `КПП: ${cleanKpp}` : "",
	]
		.filter(Boolean)
		.join(" / ");

	const legalParts: React.ReactNode[] = [];
	if (cleanLegalName) legalParts.push(<strong key="legal">{cleanLegalName}</strong>);
	if (innKppPart) legalParts.push(innKppPart);
	if (cleanOgrn) legalParts.push(`ОГРН: ${cleanOgrn}`);

	const contactParts: React.ReactNode[] = [];
	if (cleanAddress) contactParts.push(`Адрес: ${cleanAddress}`);
	if (cleanPhone) {
		contactParts.push(
			<React.Fragment key="phone">
				Тел: <strong>{cleanPhone}</strong>
			</React.Fragment>,
		);
	}
	if (cleanWebsite) contactParts.push(cleanWebsite);
	if (cleanEmail) contactParts.push(cleanEmail);

	const metaLines: React.ReactNode[] = [];
	if (legalParts.length > 0) metaLines.push(renderJoinedParts(legalParts));
	if (cleanLicense) {
		metaLines.push(
			<React.Fragment key="license">
				Лицензия на осуществление мед. деятельности: <strong>{cleanLicense}</strong>
			</React.Fragment>,
		);
	}
	if (contactParts.length > 0) metaLines.push(renderJoinedParts(contactParts));

	return (
		<header
			className="doc-header-classic-centered border-b-2 pb-4 mb-4"
			style={{ borderColor: palette.primary }}
		>
			{cleanClinicName && (
				<div className="doc-brand-title text-xl font-extrabold" style={{ color: palette.primaryDark }}>
					{cleanClinicName}
				</div>
			)}
			{slogan && (
				<div className="doc-brand-slogan text-xs text-slate-500 mt-1">
					{slogan}
				</div>
			)}
			{showClinicRequisites && metaLines.length > 0 && (
				<div className="doc-clinic-meta text-[11px] text-slate-600 mt-2 leading-relaxed">
					{metaLines.map((line, idx) => (
						<React.Fragment key={idx}>
							{idx > 0 ? <br /> : null}
							{line}
						</React.Fragment>
					))}
				</div>
			)}
		</header>
	);
};

export const ActMinimalCleanHeader: React.FC<ActClinicHeaderProps> = ({
	clinicName,
	legalName,
	inn,
	address,
	license,
	phone,
	website,
}) => {
	const cleanClinicName = clinicName.trim();
	const cleanLegalName = legalName.trim();
	const cleanInn = inn.trim();
	const cleanAddress = address.trim();
	const cleanLicense = license.trim();
	const cleanPhone = phone.trim();
	const cleanWebsite = website.trim();

	const metaLine = [
		cleanLegalName,
		cleanInn ? `ИНН: ${cleanInn}` : "",
		cleanAddress,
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

	return (
		<header className="doc-header-minimal-clean flex items-start justify-between border-b pb-3 mb-4 border-[var(--line)] print:border-slate-300">
			<div>
				{cleanClinicName && (
					<div className="doc-brand-title text-lg font-black text-[var(--ink)] print:text-slate-900">
						{cleanClinicName}
					</div>
				)}
				{metaLine && (
					<div className="doc-clinic-meta text-[11px] text-[var(--ink-muted)] print:text-slate-600">
						{metaLine}
					</div>
				)}
			</div>
			{(cleanLicense || contactParts.length > 0) && (
				<div className="text-right doc-clinic-meta text-[11px] text-[var(--ink-muted)] print:text-slate-600">
					{cleanLicense && <div>Лицензия: {cleanLicense}</div>}
					{contactParts.length > 0 && <div>{renderJoinedParts(contactParts)}</div>}
				</div>
			)}
		</header>
	);
};
