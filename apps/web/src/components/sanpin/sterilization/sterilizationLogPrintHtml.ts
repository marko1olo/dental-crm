import { escapeHtml } from "@dental/shared";
import {
	DEFAULT_CLINIC_REQUISITES,
	STATUTORY_PACKAGING_TYPES,
	type ClinicRequisites,
	type Form257CycleRecord,
} from "./types.js";
import { formPrintStyles } from "./sterilizationPrintStyles.js";

export function generateSterilizationLogPrintHtml(
	records: readonly Form257CycleRecord[],
	clinicInfo: ClinicRequisites = DEFAULT_CLINIC_REQUISITES,
): string {
	const rowsHtml = records
		.map(
			(r, idx) => `
		<tr>
			<td class="text-center">${idx + 1}</td>
			<td>${escapeHtml(r.date)} ${escapeHtml(r.time)}</td>
			<td class="text-center font-bold">${escapeHtml(r.sterilizerCode)}</td>
			<td class="text-center">${escapeHtml(r.cycleNumber)}</td>
			<td>
				<div class="font-semibold">${escapeHtml(r.itemsDescriptionRu)}</div>
				<div class="subtext">Упаковка: ${escapeHtml(STATUTORY_PACKAGING_TYPES[r.packagingType]?.nameRu ?? r.packagingType)} (${escapeHtml(r.packsCount)} шт.)</div>
			</td>
			<td>
				<div>${escapeHtml(r.regimeNameRu)}</div>
				<div class="subtext font-mono">${escapeHtml(r.actualTemperatureCelsius)}°C / ${escapeHtml(r.actualPressureBar)} бар / ${escapeHtml(r.actualExposureMinutes)} мин</div>
			</td>
			<td>
				<div>${escapeHtml(r.indicatorTradeNameRu)}</div>
				<div class="subtext">${r.areAllIndicatorsPassed ? "Все КТ (1-5) ОК" : "Отказ индикатора"}</div>
			</td>
			<td class="text-center">
				<span class="${r.cycleStatus === "passed" ? "badge-success" : "badge-danger"}">
					${r.cycleStatus === "passed" ? "СТЕРИЛЬНО" : "БРАК"}
				</span>
			</td>
			<td>
				<div>${escapeHtml(r.operatorFullName)}</div>
				<div class="subtext">${escapeHtml(r.operatorPosition)}</div>
				<div class="stamp-hash font-mono">${escapeHtml(r.electronicSignatureHash)}</div>
			</td>
		</tr>
	`,
		)
		.join("");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Журнал контроля автоклавирования и работы стерилизаторов</title>
	<style>${formPrintStyles}</style>
</head>
<body>
	<table class="header-table">
		<tr>
			<td style="width: 60%;">
				<div class="clinic-title">${escapeHtml(clinicInfo.clinicName)}${clinicInfo.legalEntity ? ` (${escapeHtml(clinicInfo.legalEntity)})` : ""}</div>
				<div class="clinic-sub">Лицензия: ${escapeHtml(clinicInfo.licenseNumber || "—")}</div>
				<div class="clinic-sub">Адрес: ${escapeHtml(clinicInfo.address || "—")}</div>
			</td>
			<td style="width: 40%; text-align: right;">
				<div class="font-bold">МЕДИЦИНСКАЯ ДОКУМЕНТАЦИЯ</div>
				<div>Журнал автоклавирования</div>
				<div class="subtext">Журнал работы стерилизаторов (автоклавирования)</div>
			</td>
		</tr>
	</table>

	<div class="doc-title">Журнал работы стерилизаторов и автоклавирования</div>
	<div class="doc-subtitle">Контроль параметров циклов и термовременных индикаторов стерильности</div>

	<table class="main-table">
		<thead>
			<tr>
				<th style="width: 3%;">№ п/п</th>
				<th style="width: 9%;">Дата и время</th>
				<th style="width: 7%;">Стерилизатор</th>
				<th style="width: 4%;">№ цикла</th>
				<th style="width: 25%;">Наименование изделий и вид упаковки</th>
				<th style="width: 20%;">Режим стерилизации (t°, P, время)</th>
				<th style="width: 14%;">Тест хим. индикатора (КТ 1-5)</th>
				<th style="width: 7%;">Результат</th>
				<th style="width: 11%;">Подпись медсестры ЦСО</th>
			</tr>
		</thead>
		<tbody>
			${rowsHtml || '<tr><td colspan="9" class="text-center">Записей нет</td></tr>'}
		</tbody>
	</table>

	<table class="footer-table">
		<tr>
			<td style="width: 50%;">
				Главный врач: <span class="sig-line"></span>${clinicInfo.chiefDoctorFullName ? ` / ${escapeHtml(clinicInfo.chiefDoctorFullName)}` : ""}
			</td>
			<td style="width: 50%; text-align: right;">
				Старшая медсестра: <span class="sig-line"></span>${clinicInfo.seniorNurseFullName ? ` / ${escapeHtml(clinicInfo.seniorNurseFullName)}` : ""}
			</td>
		</tr>
	</table>
</body>
</html>`;
}

export { generateSterilizationLogPrintHtml as generateForm257PrintHtml };
