/**
 * packages/shared/src/sanpin/engine/consolidatedDossierHtml.ts
 *
 * Печатный A4-макет журнала автоклавирования и оборудования стерилизации.
 * Только реальные данные из БД, без фантомных записей, брендов и канцелярита.
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from "../../time/clinicTime.js";
import { escapeHtml } from "../../utils/strings.js";
import {
	DEFAULT_CLINIC_LEGAL,
	formatRussianSheetsCount,
	resolveConsolidatedForm257Records,
} from "./sanpinNorms.js";
import type { ConsolidatedSanpinJournalData } from "./types.js";

function formatDossierDate(value: string | Date, clinicTimezone?: string | null): string {
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.getTime())) {
		return typeof value === "string" ? value : "";
	}
	return formatInClinicTz(
		parsed,
		resolveClinicTimeZone(clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE),
		"DD.MM.YYYY",
	);
}

export function generateSanpinConsolidatedInspectionHtml(
	data: ConsolidatedSanpinJournalData & { readonly clinicTimezone?: string | null | undefined },
): string {
	const clinic = data.clinicInfo || data.clinicLegalInfo || DEFAULT_CLINIC_LEGAL;
	const tz = data.clinicTimezone;
	const license = clinic.licenseNumber?.trim() || "";
	const volume = data.volumeNumber || clinic.volumeNumber || 1;
	const periodLabel = data.periodLabelRu
		? escapeHtml(data.periodLabelRu)
		: data.dateRange
			? `с ${escapeHtml(data.dateRange.from)} по ${escapeHtml(data.dateRange.to)}`
			: `за отчётный период (${escapeHtml(formatDossierDate(new Date(), tz))})`;

	const safeClinicName = escapeHtml(clinic.name);
	const safeClinicInn = escapeHtml(clinic.inn);
	const safeClinicOgrn = escapeHtml(clinic.ogrn);
	const safeClinicAddress = escapeHtml(clinic.address);
	const safeClinicChiefDoctor = escapeHtml(clinic.chiefDoctor);
	const safeClinicHeadNurse = escapeHtml(clinic.headNurse);
	const safeLicense = escapeHtml(license);
	const safeVolume = escapeHtml(volume);

	const form257Records = resolveConsolidatedForm257Records(data);
	const sterilizerEquipments = data.sterilizerEquipments || [];
	const f257Sheets = Math.max(1, Math.ceil(form257Records.length / 12));
	const totalSheets = data.totalPagesCount || (1 + f257Sheets + 1);
	const sheetsFormatted = formatRussianSheetsCount(totalSheets);

	const sterilizerEquipRowsHtml = sterilizerEquipments
		.map(
			(eq, i) => `<tr>
			<td style="text-align:center;">${i + 1}</td>
			<td><strong>${escapeHtml(eq.name || eq.brandModel)}</strong>${eq.name && eq.brandModel && eq.brandModel !== eq.name ? `<br/><span style="font-size:7pt;color:#64748b;">${escapeHtml(eq.brandModel)}</span>` : ""}</td>
			<td style="font-family:monospace;font-size:7.5pt;text-align:center;">${escapeHtml(eq.serialNumber || "—")}</td>
			<td style="text-align:center;">${eq.deviceClass ? `Класс ${escapeHtml(eq.deviceClass)}` : "—"}</td>
			<td style="text-align:center;">${eq.chamberVolumeLiters ? `${escapeHtml(eq.chamberVolumeLiters)} л` : "—"}</td>
			<td>${escapeHtml(eq.locationRoom || "—")}</td>
			<td style="text-align:center;">${escapeHtml(eq.verificationExpiryDate || "—")}</td>
			<td style="text-align:center;font-weight:bold;">${eq.status === "decommissioned" ? "Списан" : "В работе"}</td>
		</tr>`,
		)
		.join("\n");

	const cycleRowsHtml = form257Records
		.map((rec, index) => {
			const verdictLabel = rec.isCyclePassed
				? "Пройден"
				: rec.status === "quarantine"
					? "Карантин"
					: "Брак";
			const verdictColor = rec.isCyclePassed
				? "#047857"
				: rec.status === "quarantine"
					? "#b45309"
					: "#b91c1c";

			return `<tr>
				<td style="text-align:center;font-weight:600;">${index + 1}</td>
				<td style="text-align:center;white-space:nowrap;">${escapeHtml(rec.date)}<br/><span style="font-size:7.5pt;color:#475569;">Цикл №${escapeHtml(rec.cycleNumber)}</span></td>
				<td><strong>${escapeHtml(rec.sterilizerCode || rec.sterilizerBrandModel)}</strong>${rec.sterilizerSerialNumber ? `<br/><span style="font-size:7pt;color:#64748b;">Зав. № ${escapeHtml(rec.sterilizerSerialNumber)}</span>` : ""}</td>
				<td>${escapeHtml(rec.itemsDescriptionRu || "—")}</td>
				<td style="text-align:center;">${rec.packsCount > 0 ? escapeHtml(rec.packsCount) : "—"}</td>
				<td style="text-align:center;white-space:nowrap;">${rec.actualTemperatureCelsius > 0 ? `${escapeHtml(rec.actualTemperatureCelsius)}°C` : "—"} / ${rec.actualPressureBar > 0 ? `${escapeHtml(rec.actualPressureBar)} бар` : "—"}<br/><strong>${rec.actualExposureMinutes > 0 ? `${escapeHtml(rec.actualExposureMinutes)} мин` : "—"}</strong></td>
				<td style="font-size:7.5pt;">${escapeHtml(rec.chemicalIndicatorNameRu || "—")}</td>
				<td style="text-align:center;font-weight:bold;color:${verdictColor};">${verdictLabel}${rec.rejectionReason ? `<br/><span style="font-size:7pt;font-weight:normal;">${escapeHtml(rec.rejectionReason)}</span>` : ""}</td>
				<td style="font-size:7.5pt;">${escapeHtml(rec.operatorStaffFullName || "—")}</td>
			</tr>`;
		})
		.join("\n");

	const requisitesParts = [
		safeClinicInn ? `ИНН ${safeClinicInn}` : "",
		safeClinicOgrn ? `ОГРН ${safeClinicOgrn}` : "",
		safeClinicAddress,
	].filter(Boolean);

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Журнал автоклавирования (том №${safeVolume})${safeClinicName ? ` — ${safeClinicName}` : ""}</title>
	<style>
		@page { size: A4 landscape; margin: 12mm 10mm; }
		body { font-family: Arial, sans-serif; font-size: 8.5pt; line-height: 1.25; color: #0f172a; background: #fff; margin: 0; padding: 0; }
		.page-break { page-break-after: always; break-after: page; }
		.header { text-align: center; margin-bottom: 10px; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; }
		.title { font-size: 13pt; font-weight: bold; margin: 4px 0; }
		.meta { font-size: 8pt; color: #475569; }
		table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 8pt; }
		th { border: 1px solid #334155; padding: 4px; background: #f1f5f9; text-align: center; font-weight: bold; }
		td { border: 1px solid #64748b; padding: 4px; vertical-align: top; }
		.footer-sign { display: flex; justify-content: space-between; margin-top: 24px; font-size: 9pt; gap: 24px; }
		@media print { body { background: #fff !important; color: #000 !important; } th { background: #f1f5f9 !important; color: #000 !important; } }
	</style>
</head>
<body>
	<div class="header">
		${safeClinicName ? `<div style="font-size:11pt;font-weight:bold;">${safeClinicName}</div>` : ""}
		${requisitesParts.length > 0 ? `<div class="meta">${requisitesParts.join(" · ")}</div>` : ""}
		${safeLicense ? `<div class="meta">Лицензия: ${safeLicense}</div>` : ""}
		<div class="title">Журнал автоклавирования и оборудования стерилизации</div>
		<div class="meta">Том № ${safeVolume} · Период: ${periodLabel} · Листов: ${escapeHtml(sheetsFormatted.formattedRu)}</div>
	</div>

	${
		sterilizerEquipRowsHtml
			? `<div style="font-weight:bold;margin:8px 0 4px;font-size:9pt;">Оборудование стерилизации</div>
	<table style="margin-bottom:14px;">
		<thead>
			<tr>
				<th style="width:24px;">№</th>
				<th>Наименование и модель</th>
				<th style="width:95px;">Заводской №</th>
				<th style="width:80px;">Класс</th>
				<th style="width:65px;">Объём</th>
				<th style="width:120px;">Помещение</th>
				<th style="width:90px;">Поверка до</th>
				<th style="width:75px;">Статус</th>
			</tr>
		</thead>
		<tbody>${sterilizerEquipRowsHtml}</tbody>
	</table>`
			: ""
	}

	<div style="font-weight:bold;margin:8px 0 4px;font-size:9pt;">Циклы автоклавирования</div>
	<table>
		<thead>
			<tr>
				<th style="width:24px;">№</th>
				<th style="width:80px;">Дата / цикл</th>
				<th style="width:130px;">Аппарат</th>
				<th>Содержимое партии</th>
				<th style="width:60px;">Пакетов</th>
				<th style="width:95px;">Режим</th>
				<th style="width:110px;">Индикатор</th>
				<th style="width:80px;">Результат</th>
				<th style="width:115px;">Ответственный</th>
			</tr>
		</thead>
		<tbody>
			${cycleRowsHtml || '<tr><td colspan="9" style="text-align:center;padding:16px;">Записи циклов за период отсутствуют</td></tr>'}
		</tbody>
	</table>

	<div class="footer-sign">
		<div>Главный врач: ___________________${safeClinicChiefDoctor ? ` / ${safeClinicChiefDoctor} /` : ""}</div>
		<div>Ответственный за стерилизацию: ___________________${safeClinicHeadNurse ? ` / ${safeClinicHeadNurse} /` : ""}</div>
	</div>
</body>
</html>`;
}
