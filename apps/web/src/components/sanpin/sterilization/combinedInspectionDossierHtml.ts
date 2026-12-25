import { escapeHtml } from "@dental/shared";
import {
	DEFAULT_CLINIC_REQUISITES,
	SANPIN_REGULATORY_META,
	type ClinicRequisites,
	type Form257CycleRecord,
	type PsoTestRecord,
} from "./types.js";

export function generateCombinedInspectionDossierHtml(params: {
	monthFormattedRu: string;
	cycles: readonly Form257CycleRecord[];
	psoRecords: readonly PsoTestRecord[];
	clinicInfo?: ClinicRequisites;
}): string {
	const clinic = params.clinicInfo || DEFAULT_CLINIC_REQUISITES;
	const rejectedPsoCount = params.psoRecords.filter((p) => !p.isBatchApproved).length;
	const psoQualitySummary =
		params.psoRecords.length === 0
			? "0"
			: `${escapeHtml(params.psoRecords.length)} (брак: ${rejectedPsoCount})`;
	const responsibleParts = [
		clinic.chiefDoctorFullName ? `Главный врач ${escapeHtml(clinic.chiefDoctorFullName)}` : "",
		clinic.seniorNurseFullName ? `Старшая медсестра ${escapeHtml(clinic.seniorNurseFullName)}` : "",
	].filter(Boolean);

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Досье производственного контроля стерилизации — ${escapeHtml(params.monthFormattedRu)}</title>
	<style>
		@page { size: A4 landscape; margin: 10mm; }
		body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; font-size: 10.5px; color: #111; margin: 0; padding: 10px; }
		.cover-page { page-break-after: always; text-align: center; padding: 40px 20px; }
		.cover-clinic { font-size: 16px; font-weight: bold; margin-bottom: 20px; }
		.cover-title { font-size: 22px; font-weight: 800; text-transform: uppercase; margin: 40px 0 10px; letter-spacing: 1px; }
		.cover-sub { font-size: 13px; color: #444; margin-bottom: 30px; }
		.cover-box { display: inline-block; border: 2px solid #111; padding: 15px 30px; font-size: 12px; text-align: left; margin: 20px 0; }
		.page-break { page-break-before: always; }
		.table-title { font-size: 13px; font-weight: bold; margin: 10px 0 6px; text-transform: uppercase; }
		.main-table { width: 100%; border-collapse: collapse; margin-bottom: 15px; }
		.main-table th, .main-table td { border: 1px solid #333; padding: 4px 5px; font-size: 9.5px; }
		.main-table th { background: #f0f3f6; font-weight: bold; text-align: center; }
		.text-center { text-align: center; }
		.font-bold { font-weight: bold; }
		.font-mono { font-family: monospace; font-size: 8.5px; }
		.badge-success { color: #00701a; font-weight: bold; }
		.footer-table { width: 100%; margin-top: 15px; border-collapse: collapse; }
		.footer-table td { padding: 4px; font-size: 10.5px; }
		.sig-line { border-bottom: 1px solid #111; display: inline-block; width: 140px; margin: 0 4px; }
	</style>
</head>
<body>
	<div class="cover-page">
		<div class="cover-clinic">${escapeHtml(clinic.clinicName)}${clinic.legalEntity ? ` (${escapeHtml(clinic.legalEntity)})` : ""}</div>
		<div>Лицензия на осуществление медицинской деятельности: ${escapeHtml(clinic.licenseNumber || "—")}</div>
		<div>Адрес места осуществления деятельности: ${escapeHtml(clinic.address || "—")}</div>
		<div class="cover-title">ДОСЬЕ ПРОИЗВОДСТВЕННОГО САНИТАРНОГО КОНТРОЛЯ</div>
		<div class="cover-sub">Журнал автоклавирования и журнал предстерилизационной очистки за ${escapeHtml(params.monthFormattedRu)}</div>
		<div class="cover-box">
			<div><b>Нормативное основание:</b> ${escapeHtml(SANPIN_REGULATORY_META.standardRu)}, ${escapeHtml(SANPIN_REGULATORY_META.guidelinePsoRu)}</div>
			<div style="margin-top: 5px;"><b>Всего циклов стерилизации:</b> ${escapeHtml(params.cycles.length)}</div>
			<div><b>Всего проверено серий ПСО:</b> ${psoQualitySummary}</div>
			<div><b>Ответственное лицо:</b> ${responsibleParts.length > 0 ? responsibleParts.join(" / ") : "—"}</div>
		</div>
		<div style="margin-top: 50px;">
			<table style="width: 100%; border-collapse: collapse;">
				<tr>
					<td style="width: 50%; text-align: left;">Главный врач: <span class="sig-line"></span>${clinic.chiefDoctorFullName ? ` / ${escapeHtml(clinic.chiefDoctorFullName)}` : ""}</td>
					<td style="width: 50%; text-align: right;">Старшая медсестра: <span class="sig-line"></span>${clinic.seniorNurseFullName ? ` / ${escapeHtml(clinic.seniorNurseFullName)}` : ""}</td>
				</tr>
			</table>
		</div>
	</div>

	<div class="page-break">
		<div class="table-title">1. Журнал автоклавирования и стерилизации инструментария</div>
		<table class="main-table">
			<thead>
				<tr>
					<th>№</th><th>Дата/Время</th><th>Аппарат</th><th>Цикл</th>
					<th>Наименование изделий и упаковка</th><th>Режим (t°, P, время)</th><th>Индикаторы</th><th>Результат</th><th>Подпись ЦСО</th>
				</tr>
			</thead>
			<tbody>
				${params.cycles.slice(0, 100).map((c, i) => `
					<tr>
						<td class="text-center">${i + 1}</td><td>${escapeHtml(c.date)} ${escapeHtml(c.time)}</td>
						<td class="text-center font-bold">${escapeHtml(c.sterilizerCode)}</td><td class="text-center">${escapeHtml(c.cycleNumber)}</td>
						<td>${escapeHtml(c.itemsDescriptionRu)} (${escapeHtml(c.packsCount)} уп.)</td><td>${escapeHtml(c.regimeNameRu)}</td>
						<td class="text-center">${c.areAllIndicatorsPassed ? "КТ 1-5 ОК" : "Отказ"}</td>
						<td class="text-center ${c.cycleStatus === "passed" ? "badge-success" : ""}">${c.cycleStatus === "passed" ? "СТЕРИЛЬНО" : "БРАК"}</td><td class="font-mono">${escapeHtml(c.operatorFullName)}</td>
					</tr>
				`).join("")}
			</tbody>
		</table>
	</div>

	<div class="page-break">
		<div class="table-title">2. Журнал предстерилизационной очистки инструментария</div>
		<table class="main-table">
			<thead>
				<tr>
					<th>№</th><th>Дата/Время</th><th>Изделия</th><th>Партия</th><th>Выборка</th>
					<th>Азопирам (кровь)</th><th>Фенолфталеин (щелочь)</th><th>Заключение</th><th>Подпись оператора</th>
				</tr>
			</thead>
			<tbody>
				${params.psoRecords.slice(0, 100).map((p, i) => `
					<tr>
						<td class="text-center">${i + 1}</td><td>${escapeHtml(p.date)} ${escapeHtml(p.time)}</td><td>${escapeHtml(p.instrumentName)}</td>
						<td class="text-center font-bold">${escapeHtml(p.batchItemCount)} шт</td>
						<td class="text-center">${escapeHtml(p.testedSampleCount)} шт (норм: ${escapeHtml(p.minSampleRequired)})</td>
						<td class="text-center ${p.isAzopyramNegative ? "badge-success" : ""}">${p.isAzopyramNegative ? "Отрицательная" : "ПОЛОЖИТ. (Кровь)"}</td><td class="text-center ${p.isPhenolphthaleinNegative ? "badge-success" : ""}">${p.isPhenolphthaleinNegative ? "Отрицательная" : "ПОЛОЖИТ. (Щелочь)"}</td>
						<td class="text-center font-bold ${p.isBatchApproved ? "badge-success" : ""}">${p.isBatchApproved ? "ГОДНО" : "БРАК"}</td><td class="font-mono">${escapeHtml(p.operatorFullName)}</td>
					</tr>
				`).join("")}
			</tbody>
		</table>
	</div>
</body>
</html>`;
}
