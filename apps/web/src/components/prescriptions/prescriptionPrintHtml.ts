/**
 * prescriptionPrintHtml.ts — Escaped A5 HTML renderer for patient memo printing.
 */

import { escapeHtml, generateQrCodeSvg } from "@dental/shared";
import type { DentalOutpatientDrug } from "./prescriptionCatalogData";

export function cleanHumanInstruction(signa: string): string {
	if (!signa) return "";
	return signa
		.replace(/^(?:D\.?\s*)?S[.:]?\s*/i, "")
		.replace(/^(?:Rp[.:]?\s*)/i, "")
		.replace(/^(?:D\.?t\.?d\.?\s*N?\s*\d*\.?\s*)/i, "")
		.trim();
}

export interface PatientMemoPrintHtmlOptions {
	clinic: string;
	address: string;
	phone: string;
	patientName: string;
	patientBirth?: string | undefined;
	patientCard?: string | undefined;
	docName: string;
	docSpecialty?: string | undefined;
	prescriptionDate: string;
	activeItems: readonly DentalOutpatientDrug[];
	isMemoMode?: boolean | undefined;
	isSpecial?: boolean | undefined;
	seriesNumber?: string | undefined;
	qrVerificationUrl?: string | undefined;
	clinicOgrn?: string | undefined;
	locale?: string | undefined;
}

export function generatePatientMemoPrintHtml(opts: PatientMemoPrintHtmlOptions): string {
	const {
		clinic,
		address,
		phone,
		patientName,
		patientBirth,
		patientCard,
		docName,
		docSpecialty,
		prescriptionDate,
		activeItems,
		isMemoMode = true,
		isSpecial = false,
		seriesNumber,
		qrVerificationUrl,
		clinicOgrn,
		locale,
	} = opts;
	const langAttr = (locale?.trim() || "ru-RU").split("-")[0] || "ru";
	const qrSvg = qrVerificationUrl?.trim()
		? generateQrCodeSvg(qrVerificationUrl.trim(), {
				size: 64,
				margin: 1,
				foregroundColor: "#111827",
				backgroundColor: "#ffffff",
				title: seriesNumber ? `QR-код рецепта ${seriesNumber}` : "QR-код проверки рецепта",
			})
		: "";

	const medRows = activeItems
		.map((item, idx) => {
			const humanSigna = cleanHumanInstruction(item.signaRussian);
			const details = [item.form || item.formRu, item.dosage || item.dosageRu].filter(Boolean).join(" · ");
			const latinBlock =
				!isMemoMode && item.latinName
					? `<div style="font-size:8.5pt;font-family:monospace;color:#334155;margin-top:2px;">${escapeHtml(item.latinName)}${item.dispenseLatin ? ` · ${escapeHtml(item.dispenseLatin)}` : ""}</div>`
					: "";
			return `<div style="border:1px solid #d1d5db;border-left:4px solid #0f766e;background:#fff;border-radius:6px;padding:8px 12px;margin-bottom:8px;">
				<div style="font-size:11pt;font-weight:700;color:#111827;">${idx + 1}. ${escapeHtml(item.tradeName)}</div>
				${details ? `<div style="font-size:9pt;color:#4b5563;">Форма: ${escapeHtml(details)}</div>` : ""}
				${latinBlock}
				<div style="margin-top:4px;font-size:10pt;color:#1f2937;font-weight:600;background:#f0fdf4;padding:4px 8px;border-radius:4px;">Способ применения: ${escapeHtml(humanSigna)}</div>
			</div>`;
		})
		.join("");

	const safePatientName = patientName.trim();
	const safeDocName = docName.trim();
	const safeAddress = address.trim();
	const safePhone = phone.trim();
	const headerMetaParts = [
		escapeHtml(safeAddress),
		safePhone ? `Тел.: <strong>${escapeHtml(safePhone)}</strong>` : "",
		clinicOgrn?.trim() ? escapeHtml(clinicOgrn.trim()) : "",
		safeDocName ? `Врач: ${escapeHtml(safeDocName)}${docSpecialty ? ` (${escapeHtml(docSpecialty)})` : ""}` : "",
	].filter(Boolean);
	const patientMetaParts = [
		safePatientName ? `Пациент: <strong>${escapeHtml(safePatientName)}</strong>` : "",
		patientBirth ? `Дата рожд.: <strong>${escapeHtml(patientBirth)}</strong>` : "",
		patientCard ? `Карта: <strong>${escapeHtml(patientCard)}</strong>` : "",
		`Дата: <strong>${escapeHtml(prescriptionDate)}</strong>`,
	].filter(Boolean);
	const docHeading = isMemoMode
		? "ПАМЯТКА ДЛЯ ПАЦИЕНТА"
		: isSpecial
			? "СПЕЦИАЛЬНЫЙ РЕЦЕПТУРНЫЙ БЛАНК"
			: "ЛИСТ НАЗНАЧЕНИЙ И РЕЦЕПТ А5";
	const docSubtitle = isMemoMode
		? "Схема приёма назначенных препаратов"
		: seriesNumber?.trim()
			? `Номер бланка: ${escapeHtml(seriesNumber.trim())}`
			: "Назначения врача";

	return `<!DOCTYPE html><html lang="${escapeHtml(langAttr)}"><head><meta charset="utf-8" />
	<title>${escapeHtml(docHeading)}${safePatientName ? ` — ${escapeHtml(safePatientName)}` : ""}</title>
	<style>
		@page { size: A5 portrait; margin: 8mm; }
		body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; font-size: 10pt; color: #111; margin: 0; padding: 0; }
		.header { border-bottom: 2px solid #0f766e; padding-bottom: 6px; margin-bottom: 10px; }
		.alert-box { margin-top: 10px; background: #fffbeb; border-left: 4px solid #f59e0b; padding: 6px 10px; font-size: 8.5pt; color: #92400e; }
	</style></head><body>
	<div class="header">
		<div style="font-size:12pt;font-weight:700;color:#0f766e;">${escapeHtml(clinic)}</div>
		${headerMetaParts.length > 0 ? `<div style="font-size:8.5pt;color:#4b5563;">${headerMetaParts.join(" · ")}</div>` : ""}
	</div>
	<div style="text-align:center;font-size:13pt;font-weight:800;margin:8px 0 4px 0;">${docHeading}</div>
	<div style="text-align:center;font-size:9pt;color:#4b5563;margin-bottom:10px;">${docSubtitle}</div>
	<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:6px 10px;margin-bottom:10px;font-size:9.5pt;">
		${patientMetaParts.join(" · ")}
	</div>
	<div>${medRows}</div>
	<div class="alert-box">
		<strong>Когда срочно связаться с клиникой:</strong> если температура выше 38,5 °C, кровь не останавливается дольше 2 часов, отёк растёт на 3-й день или появилась сыпь${safePhone ? ` — позвоните: <strong>${escapeHtml(safePhone)}</strong>` : ""}.
	</div>
	<div style="margin-top:10px;border-top:1px solid #e5e7eb;padding-top:6px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px;font-size:8.5pt;color:#4b5563;">
		<div>${qrSvg ? `<div style="width:64px;height:64px;">${qrSvg}</div>` : `<div>${escapeHtml(clinic)}</div>`}</div>
		<div style="text-align:right;">
			<div>${escapeHtml(safeDocName || clinic)}</div>
			<div>Дата: ${escapeHtml(prescriptionDate)}</div>
			${!isMemoMode ? `<div style="margin-top:4px;">Подпись и печать: _______________</div>` : ""}
		</div>
	</div></body></html>`;
}
