import { escapeHtml, formatDateRu } from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { calculateRetroactiveBatchStats } from "./retroactiveCycleGenerator.js";
import { retroactiveDossierStyles } from "./retroactiveDossierStyles.js";
import type { DossierPrintMeta, RetroactiveDayRecord } from "./types.js";

/**
 * A4-печатная форма пакетного журнала автоклавирования за период.
 * Только реальные поля циклов — без фантомных показателей холодильника, отходов, УФ-ламп и «100% НОРМА».
 */
export function generateRetroactiveDossierPrintHtml(
	days: readonly RetroactiveDayRecord[],
	meta: DossierPrintMeta = {},
): string {
	const clinicName = meta.clinicName?.trim() || "";
	const clinicAddress = meta.clinicAddress?.trim() || "";
	const chiefDoctor = meta.chiefDoctorName?.trim() || "";
	const headNurse = meta.headNurseName?.trim() || days[0]?.nurseFullName?.trim() || "";
	const periodLabel = meta.periodLabelRu || "За отчётный период";
	const resolvedTz = resolveClinicTimeZone(meta.clinicTimezone);
	const generatedDateRu = formatDateRu(meta.referenceDate ?? new Date(), resolvedTz);
	const stats = calculateRetroactiveBatchStats(days);
	const workingDays = days.filter((d) => d.isWorkingDay);

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="UTF-8">
	<title>${clinicName ? `Журнал автоклавирования — ${escapeHtml(clinicName)}` : "Журнал автоклавирования"}</title>
	<style>${retroactiveDossierStyles}</style>
</head>
<body>
	<div>
		<div class="section-header">
			${clinicName ? `<div class="cover-header">${escapeHtml(clinicName)}</div>` : ""}
			${clinicAddress ? `<div style="font-size: 8.5pt; color: #64748b; margin-top: 2px;">${escapeHtml(clinicAddress)}</div>` : ""}
			<div class="section-title">Журнал автоклавирования за период</div>
			<div class="section-law">${escapeHtml(periodLabel)} · Рабочих смен: ${escapeHtml(stats.workingDaysCount)} · Циклов: ${escapeHtml(stats.totalAutoclaveCycles)} · Сформировано: ${escapeHtml(generatedDateRu)}</div>
		</div>
		<table class="sanpin-print-table">
			<thead>
				<tr>
					<th style="width: 28px;">№</th>
					<th style="width: 78px;">Дата</th>
					<th style="width: 110px;">Кабинеты</th>
					<th style="width: 65px;">Лотков</th>
					<th style="width: 55px;">Циклов</th>
					<th>Режим и индикатор</th>
					<th style="width: 85px;">Статус</th>
					<th style="width: 120px;">Ответственный</th>
				</tr>
			</thead>
			<tbody>
				${
					workingDays.length > 0
						? workingDays
								.map(
									(d, idx) => `<tr>
					<td style="text-align: center;">${idx + 1}</td>
					<td><strong>${escapeHtml(d.date)}</strong><br><span style="color:#64748b;font-size:7pt;">${escapeHtml(d.dayOfWeekRu)}</span></td>
					<td>${escapeHtml(d.cabinetsListRu || "—")}</td>
					<td style="text-align: center;">${escapeHtml(d.traysProcessedCount)}</td>
					<td style="text-align: center;">${escapeHtml(d.autoclaveCyclesCount)}</td>
					<td>${escapeHtml(d.autoclaveRegimeTitle)}<br><span style="color:#64748b;font-size:7pt;">${escapeHtml(d.indicatorTradeName || "—")}</span></td>
					<td style="text-align: center;">${d.isSavedToDb ? "Сохранено" : "Черновик"}</td>
					<td>${escapeHtml(d.nurseFullName || "—")}</td>
				</tr>`,
								)
								.join("")
						: '<tr><td colspan="8" style="text-align:center;padding:14px;">Рабочие смены за выбранный период отсутствуют</td></tr>'
				}
			</tbody>
		</table>
		<div class="cover-signatures" style="margin-top: 24px;">
			<div><strong>Главный врач:</strong><br><span class="signature-line"></span>${chiefDoctor ? `<br>${escapeHtml(chiefDoctor)}` : ""}</div>
			<div><strong>Ответственный за стерилизацию:</strong><br><span class="signature-line"></span>${headNurse ? `<br>${escapeHtml(headNurse)}` : ""}</div>
			<div><strong>Дата:</strong><br><span class="signature-line"></span><br>${escapeHtml(generatedDateRu)}</div>
		</div>
	</div>
</body>
</html>`;
}
