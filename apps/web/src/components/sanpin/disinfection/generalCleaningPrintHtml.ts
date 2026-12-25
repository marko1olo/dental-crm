import { escapeHtml } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import type { DisinfectionJournalRecord } from "./disinfectionTypes";

export function generateGeneralCleaningPrintHtml(params: {
	records: readonly DisinfectionJournalRecord[];
	clinicName?: string | undefined;
	chiefDoctor?: string | undefined;
	headNurse?: string | undefined;
	periodLabel?: string | undefined;
	clinicTimezone?: string | undefined;
	referenceDate?: Date | string | number | undefined;
}): string {
	const clinic = params.clinicName || "ООО «Стоматологическая клиника ДЕНТЕ»";
	const chief = params.chiefDoctor?.trim() || "";
	const nurse = params.headNurse?.trim() || "";
	const candidateTz = params.clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const currentYear = getClinicTodayYmd(resolvedTz, params.referenceDate).slice(0, 4);
	const period = params.periodLabel || `Текущий период (${currentYear} г.)`;

	const rows = params.records.map((r, idx) => {
		const typeLabel = r.cleaningType === "general" ? "Генеральная" : "Текущая";
		const methodLabel = r.applicationMethod === "spraying" ? "Орошение" : r.applicationMethod === "immersion" ? "Погружение" : "Протирание";
		return `<tr>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${idx + 1}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.logDate)}</td>
			<td style="border: 1px solid #000; padding: 4px; font-weight: bold;">${escapeHtml(r.roomName)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(typeLabel)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: right;">${escapeHtml(r.treatedAreaM2.toFixed(1))} м²</td>
			<td style="border: 1px solid #000; padding: 4px;">${escapeHtml(r.disinfectantName)} (${escapeHtml(r.concentrationPercent)}%)</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: right;">${escapeHtml(r.solutionVolumeLiters.toFixed(1))} л</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(methodLabel)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.exposureMinutes)} мин</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.uvIrradiationMinutes)} мин</td>
			<td style="border: 1px solid #000; padding: 4px; font-size: 8pt;">${escapeHtml(r.operatorStaffFullName)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-size: 8pt;">${r.isInspectorVerified ? "Заверено" : "Подпись"}</td>
		</tr>`;
	}).join("\n");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Журнал генеральных уборок и дезинфекционного режима</title>
	<style>
		@page { size: A4 landscape; margin: 12mm 10mm; }
		body { font-family: 'Times New Roman', serif; font-size: 8.5pt; color: #000; background: #fff; }
		table { width: 100%; border-collapse: collapse; margin-top: 6px; }
		th { border: 1px solid #000; padding: 4px 2px; background: #fff; font-size: 8pt; font-weight: bold; text-align: center; }
		td { border: 1px solid #000; padding: 3px 4px; }
		.footer { display: flex; justify-content: space-between; margin-top: 25px; font-size: 9pt; }
	</style>
</head>
<body>
	<div style="text-align: center; margin-bottom: 10px;">
		<div style="font-weight: bold; font-size: 10pt;">${escapeHtml(clinic)}</div>
		<div style="font-size: 12pt; font-weight: bold; text-transform: uppercase;">ЖУРНАЛ УЧЕТА ПРОВЕДЕНИЯ ГЕНЕРАЛЬНЫХ УБОРОК И ДЕЗИНФЕКЦИОННОГО РЕЖИМА</div>
		<div style="font-size: 8pt;">СанПиН 3.3686-21 • Период: ${escapeHtml(period)}</div>
	</div>
	<table>
		<thead>
			<tr>
				<th style="width: 25px;">№</th><th style="width: 65px;">Дата</th><th>Кабинет / блок</th>
				<th style="width: 75px;">Вид</th><th style="width: 55px;">Площадь</th><th>Дезсредство (%)</th>
				<th style="width: 90px;">Расход</th><th style="width: 70px;">Способ</th><th style="width: 45px;">Эксп.</th>
				<th style="width: 45px;">УФ</th><th style="width: 110px;">Исполнитель</th><th style="width: 60px;">Контроль</th>
			</tr>
		</thead>
		<tbody>
			${rows || '<tr><td colspan="12" style="text-align: center; padding: 15px;">Записи отсутствуют</td></tr>'}
		</tbody>
	</table>
	<div class="footer">
		<div>Ответственный: ${nurse ? `${escapeHtml(nurse)} ` : ""}_________________</div>
		<div style="text-align: right;">Утверждаю: ${chief ? `${escapeHtml(chief)} ` : ""}_________________</div>
	</div>
</body>
</html>`;
}
