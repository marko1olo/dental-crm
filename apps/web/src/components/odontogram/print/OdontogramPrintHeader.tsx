import React from "react";
import { formatShortEntityCode } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { OdontogramActivePatientContext } from "../OdontogramModalsLayer";

export interface OdontogramPrintClinicContext {
	readonly clinicName?: string | null | undefined;
	readonly legalName?: string | null | undefined;
	readonly medicalLicenseNumber?: string | null | undefined;
	readonly medicalLicenseIssuedAt?: string | null | undefined;
	readonly address?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly website?: string | null | undefined;
	readonly timezone?: string | null | undefined;
}

export interface OdontogramPrintHeaderProps {
	isPediatricMode: boolean;
	activePatient?: OdontogramActivePatientContext | null | undefined;
	clinic?: OdontogramPrintClinicContext | null | undefined;
	clinicTimezone?: string | null | undefined;
	referenceDate?: Date | string | number | undefined;
}

function resolveClinicTz(tz: string | null | undefined): string {
	const candidate = typeof tz === "string" ? tz.trim() : "";
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

export const OdontogramPrintHeader: React.FC<OdontogramPrintHeaderProps> = ({
	isPediatricMode,
	activePatient,
	clinic,
	clinicTimezone,
	referenceDate,
}) => {
	const cardNum =
		activePatient?.cardNumber ||
		activePatient?.medicalCardNumber ||
		formatShortEntityCode(activePatient?.id, 8) ||
		"—";

	const clinicTitle = clinic?.clinicName?.trim() || clinic?.legalName?.trim() || "";
	const legalParts = [
		clinic?.legalName?.trim() && clinic.legalName.trim() !== clinicTitle ? clinic.legalName.trim() : "",
		clinic?.medicalLicenseNumber?.trim()
			? `Лицензия № ${clinic.medicalLicenseNumber.trim()}${clinic.medicalLicenseIssuedAt?.trim() ? ` от ${clinic.medicalLicenseIssuedAt.trim()}` : ""}`
			: "",
	].filter(Boolean);
	const contactParts = [
		clinic?.address?.trim() || "",
		clinic?.phone?.trim() ? `Тел: ${clinic.phone.trim()}` : "",
		clinic?.website?.trim() || "",
	].filter(Boolean);
	const tz = resolveClinicTz(clinicTimezone ?? clinic?.timezone);
	const printDate = formatInClinicTz(referenceDate ?? new Date(), tz, "DD.MM.YYYY");

	return (
		<div className="border-b-2 border-[var(--line)] print:border-slate-900 pb-3 mb-4 flex items-start justify-between gap-4">
			<div>
				{clinicTitle && (
					<div className="text-base font-black text-[var(--ink)] print:text-slate-900 tracking-tight">
						{clinicTitle}
					</div>
				)}
				{legalParts.length > 0 && (
					<div className="text-xs font-semibold text-[var(--ink-2)] print:text-slate-700">
						{legalParts.join(" • ")}
					</div>
				)}
				{contactParts.length > 0 && (
					<div className="text-[11px] text-[var(--ink-muted)] print:text-slate-500">
						{contactParts.join(" • ")}
					</div>
				)}
				<h1 className={`text-lg font-black tracking-tight text-[var(--ink)] print:text-slate-950 ${clinicTitle || legalParts.length > 0 || contactParts.length > 0 ? "mt-2" : ""}`}>
					Клиническая зубная формула (Медицинская карта приёма)
				</h1>
				<p className="text-xs font-semibold text-[var(--ink-muted)] print:text-slate-600">
					Прикус: {isPediatricMode ? "Детский / сменный (зубы 51–85)" : "Постоянный взрослый (зубы 11–48)"}
				</p>
			</div>
			<div className="text-right text-xs shrink-0">
				<div className="font-bold text-[var(--ink)] print:text-slate-900">
					Пациент: {activePatient?.fullName || "—"}
				</div>
				<div className="text-[var(--ink-muted)] print:text-slate-600">
					Дата рожд.: {activePatient?.birthDate || "—"}
				</div>
				<div className="text-[var(--ink-muted)] print:text-slate-600">
					№ Медкарты: {cardNum}
				</div>
				<div className="font-semibold text-[var(--ink-2)] print:text-slate-800 mt-1">
					Дата печати: {printDate}
				</div>
			</div>
		</div>
	);
};
