/**
 * DENTE Dental CRM — Printable Shift Roster Schedule (A4 Landscape)
 * Simple schedule of doctor shifts by days of the week per Mandates 8e, 8n
 */

import { escapeHtml, shiftCalendarDay } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	type CabinetDefinition,
	CLINIC_CABINETS_CATALOG,
} from "./doctorShiftRosterPresets";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import type { DoctorShift } from "./doctorShiftRosterEngine";

/**
 * Generate official printable HTML schedule (A4 Landscape)
 */
export function generatePrintableRosterHtml(
	shifts: DoctorShift[],
	weekStartIso: string,
	weekEndIso: string,
	clinicName = "",
	cabinets: CabinetDefinition[] = isDemoShowcaseMode() ? CLINIC_CABINETS_CATALOG : [],
	clinicTimezone?: string | null,
): string {
	const trimmedClinicName = clinicName.trim();
	const candidateTz = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const approvalDateRu = formatInClinicTz(new Date(), resolvedTz, "DD.MM.YYYY");
	const activeShifts = shifts.filter(
		(s) => s.dateIso >= weekStartIso && s.dateIso <= weekEndIso && s.status !== "cancelled",
	);

	// Generate list of days in week (calendar-day shift, DST/TZ safe)
	const days: string[] = [];
	const startKey = weekStartIso.slice(0, 10);
	const endKey = weekEndIso.slice(0, 10);
	let cursorIso = startKey;
	let safety = 0;
	while (cursorIso <= endKey && safety < 370) {
		days.push(cursorIso);
		cursorIso = shiftCalendarDay(cursorIso, 1);
		safety += 1;
	}

	const dayNamesRu = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

	let cabinetRowsHtml = "";
	for (const cab of cabinets) {
		for (const chair of cab.chairs) {
			let cellsHtml = "";
			for (const dayIso of days) {
				const dayShifts = activeShifts.filter(
					(s) => s.chairId === chair.id && s.dateIso === dayIso,
				);

				let shiftContent = '<div style="color: #94a3b8; font-size: 11px;">—</div>';
				if (dayShifts.length > 0) {
					shiftContent = dayShifts
						.map((s) => {
							const asst = s.assistantName
								? `<br/><span style="color:#0f766e; font-size:10px;">Асст: ${escapeHtml(s.assistantName)}</span>`
								: "";
							return `<div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:4px; padding:3px 4px; margin-bottom:2px; font-size:11px; text-align:left;">
								<strong>${escapeHtml(s.startTime)}–${escapeHtml(s.endTime)}</strong><br/>
								<span>${escapeHtml(s.doctorName)}</span>
								${asst}
							</div>`;
						})
						.join("");
				}

				cellsHtml += `<td style="border: 1px solid #cbd5e1; padding: 4px; vertical-align: top; width: 13%;">${shiftContent}</td>`;
			}

			cabinetRowsHtml += `<tr>
				<td style="border: 1px solid #cbd5e1; padding: 6px; font-size: 12px; font-weight: 600; background: #f8fafc;">
					${escapeHtml(cab.name)}<br/>
					<span style="font-size: 10px; font-weight: normal; color: #64748b;">${escapeHtml(chair.name)}</span>
				</td>
				${cellsHtml}
			</tr>`;
		}
	}

	const headerDaysHtml = days
		.map((d) => {
			const dateObj = new Date(`${d}T00:00:00Z`);
			const utcDay = dateObj.getUTCDay();
			const dayOfWeek = dayNamesRu[utcDay];
			const isWeekend = utcDay === 0 || utcDay === 6;
			const bg = isWeekend ? "#fef2f2" : "#f1f5f9";
			const color = isWeekend ? "#dc2626" : "#0f172a";
			return `<th style="border: 1px solid #cbd5e1; padding: 6px; background: ${bg}; color: ${color}; font-size: 12px; text-align: center;">
				${escapeHtml(dayOfWeek)}, ${escapeHtml(d.substring(8, 10))}.${escapeHtml(d.substring(5, 7))}
			</th>`;
		})
		.join("");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>${trimmedClinicName ? `График сменности врачей — ${escapeHtml(trimmedClinicName)}` : "График сменности врачей"}</title>
	<style>
		@page { size: A4 landscape; margin: 10mm; }
		body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; color: #0f172a; }
		table { width: 100%; border-collapse: collapse; margin-top: 10px; }
		.header-block { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 8px; }
		.title { font-size: 16px; font-weight: bold; }
		.subtitle { font-size: 12px; color: #475569; margin-top: 3px; }
		.footer-block { display: flex; justify-content: space-between; margin-top: 25px; font-size: 12px; }
	</style>
</head>
<body>
	<div class="header-block">
		<div>
			<div class="title">УТВЕРЖДАЮ: ГРАФИК СМЕННОСТИ И РАСПИСАНИЯ ВРАЧЕЙ</div>
			<div class="subtitle">${trimmedClinicName ? `${escapeHtml(trimmedClinicName)} | ` : ""}Период: с ${escapeHtml(weekStartIso)} по ${escapeHtml(weekEndIso)} (33-часовая рабочая неделя)</div>
		</div>
		<div style="text-align: right; font-size: 11px;">
			Главный врач: _________________ (подпись / печать)<br/>
			Дата утверждения: "${escapeHtml(approvalDateRu)}"
		</div>
	</div>

	<table>
		<thead>
			<tr>
				<th style="border: 1px solid #cbd5e1; padding: 6px; background: #e2e8f0; font-size: 12px; width: 15%;">Кабинет / Кресло</th>
				${headerDaysHtml}
			</tr>
		</thead>
		<tbody>
			${cabinetRowsHtml}
		</tbody>
	</table>

	<div class="footer-block">
		<div>Ответственный за составление графика: Старшая медсестра / Зав. отделением _________________</div>
		<div>Страница 1 из 1</div>
	</div>
</body>
</html>`;
}
