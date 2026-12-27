/**
 * ============================================================================
 * SANPIN AUTOCLAVE JOURNAL PRINT HTML SSOT (LAYER 3)
 * Официальный печатный макет журнала контроля работы стерилизаторов (автоклавов).
 * ============================================================================
 */

import {
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "../../time/clinicTime.js";
import { renderDigitalSignatureStampHtml } from "../../crypto/visualSignatureStamp.js";
import { escapeHtml } from "../../utils/strings.js";
import { DEFAULT_CLINIC_LEGAL } from "./sanpinNorms.js";
import type { ClinicLegalInfo, Form257Record } from "./types.js";

export function renderSanpinOfficialStampsHtml(
	clinic: ClinicLegalInfo,
	roleLabel = "Ответственный за стерилизацию",
	ukepOptions?: {
		certificateSerialNumber?: string | undefined;
		certificateSubject?: string | undefined;
		certificateIssuer?: string | undefined;
		validFrom?: string | undefined;
		validTo?: string | undefined;
		signedAt?: string | undefined;
		timeZone?: string | undefined;
	},
	blankDateOptions?: {
		timeZone?: string | null | undefined;
		referenceDate?: Date | string | undefined;
		useExplicitYear?: boolean | undefined;
	},
): string {
	const safeClinicName = escapeHtml(clinic.name);
	const safeOgrn = escapeHtml(clinic.ogrn);
	const safeHeadNurse = escapeHtml(clinic.headNurse);
	const safeRoleLabel = escapeHtml(roleLabel);

	if (ukepOptions?.certificateSerialNumber) {
		const trimmedIssuer = ukepOptions.certificateIssuer?.trim();
		const trimmedValidFrom = ukepOptions.validFrom?.trim();
		const trimmedValidTo = ukepOptions.validTo?.trim();
		const trimmedSignedAt = ukepOptions.signedAt?.trim();
		const trimmedTimeZone = ukepOptions.timeZone?.trim();
		const stampHtml = renderDigitalSignatureStampHtml({
			certificateSerialNumber: ukepOptions.certificateSerialNumber,
			certificateSubject:
				ukepOptions.certificateSubject ||
				(clinic.headNurse ? `${clinic.headNurse} (${roleLabel})` : roleLabel),
			...(trimmedIssuer ? { certificateIssuer: trimmedIssuer } : {}),
			...(trimmedValidFrom ? { validFrom: trimmedValidFrom } : {}),
			...(trimmedValidTo ? { validTo: trimmedValidTo } : {}),
			...(trimmedSignedAt ? { signedAt: trimmedSignedAt } : {}),
			...(trimmedTimeZone ? { timeZone: trimmedTimeZone } : {}),
			signatureType: "ukep",
			organizationName: clinic.name,
		});

		return `
	<div style="margin-top: 18px; display: flex; justify-content: space-between; align-items: flex-end; page-break-inside: avoid;">
		<div>
			${stampHtml}
		</div>
		<div style="text-align: center; border: 2px dashed #003399; border-radius: 50%; width: 115px; height: 115px; display: flex; flex-direction: column; justify-content: center; align-items: center; color: #003399; font-size: 6.5pt; line-height: 1.15; padding: 4px; box-sizing: border-box;">
			<span style="font-size: 5.5pt;">${safeClinicName}</span>
			<strong style="font-size: 7.5pt; margin: 2px 0;">ДЛЯ МЕДИЦИНСКИХ<br/>ДОКУМЕНТОВ</strong>
			<span style="font-size: 6pt;">ОГРН ${safeOgrn}</span>
			<span style="font-size: 5.5pt; color: #444;">СанПиН 3.3686-21</span>
		</div>
	</div>`;
	}

	const blankDateYear = (() => {
		if (blankDateOptions?.useExplicitYear === true || blankDateOptions?.referenceDate !== undefined) {
			const rawRef = blankDateOptions?.referenceDate;
			const refDate = rawRef !== undefined ? new Date(rawRef) : new Date();
			if (!Number.isNaN(refDate.getTime())) {
				const tz = resolveClinicTimeZone(blankDateOptions?.timeZone ?? ukepOptions?.timeZone);
				return `${getClinicWallClockParts(refDate, tz).year} г.`;
			}
		}
		return "____ г.";
	})();

	return `
	<div style="margin-top: 18px; display: flex; justify-content: space-between; align-items: flex-end; page-break-inside: avoid;">
		<div style="font-size: 8.5pt; line-height: 1.5; color: #1e293b;">
			<div style="font-weight: 600;">Ответственное лицо: ______________________ / ${safeHeadNurse} /</div>
			<div style="font-size: 7.5pt; color: #64748b; font-style: italic;">(${safeRoleLabel})</div>
			<div style="font-size: 8pt; color: #475569; margin-top: 4px;">Дата: «____» ____________ ${blankDateYear}</div>
		</div>
		<div style="text-align: center; border: 2px dashed #003399; border-radius: 50%; width: 115px; height: 115px; display: flex; flex-direction: column; justify-content: center; align-items: center; color: #003399; font-size: 6.5pt; line-height: 1.15; padding: 4px; box-sizing: border-box;">
			<span style="font-size: 5.5pt;">${safeClinicName}</span>
			<strong style="font-size: 7.5pt; margin: 2px 0;">ДЛЯ МЕДИЦИНСКИХ<br/>ДОКУМЕНТОВ</strong>
			<span style="font-size: 6pt;">ОГРН ${safeOgrn}</span>
			<span style="font-size: 5.5pt; color: #444;">СанПиН 3.3686-21</span>
		</div>
	</div>`;
}

/**
 * Генерация официального печатного макета Журнала работы стерилизаторов и автоклавирования.
 */
export function generateAutoclaveJournalPrintHtml(
	records: readonly Form257Record[],
	clinicInfo: ClinicLegalInfo = DEFAULT_CLINIC_LEGAL,
	periodLabelRu = "за текущий отчетный период",
): string {
	const rowsHtml = records
		.map((rec, index) => {
			const verdictLabel = rec.isCyclePassed ? "СТЕРИЛЬНО" : "БРАК";
			const indicatorSummary = rec.areAllPointsPassed ? "Пройден" : "Отклонение";

			return `
				<tr>
					<td style="border: 1px solid #000; text-align:center; font-weight:600;">${index + 1}</td>
					<td style="border: 1px solid #000; text-align:center; white-space:nowrap;">
						${escapeHtml(rec.date)}<br/>
						<span style="font-size:7.5pt; color:#475569;">Цикл №${escapeHtml(rec.cycleNumber)}</span>
					</td>
					<td style="border: 1px solid #000;">
						<strong>${escapeHtml(rec.sterilizerCode)}</strong> (${escapeHtml(rec.sterilizerBrandModel)})<br/>
						<span style="font-size:7pt; color:#64748b;">Зав. № ${escapeHtml(rec.sterilizerSerialNumber)}</span>
					</td>
					<td style="border: 1px solid #000;">${escapeHtml(rec.itemsDescriptionRu)}</td>
					<td style="border: 1px solid #000; text-align:center;">
						${escapeHtml(rec.packsCount)}<br/>
						<span style="font-size:7pt; color:#64748b;">${escapeHtml(rec.packagingNameRu)}</span>
					</td>
					<td style="border: 1px solid #000; text-align:center; white-space:nowrap;">
						${escapeHtml(rec.actualTemperatureCelsius)}°C / ${escapeHtml(rec.actualPressureBar)} бар<br/>
						<strong>${escapeHtml(rec.actualExposureMinutes)} мин</strong>
					</td>
					<td style="border: 1px solid #000; font-size:7.5pt;">
						${escapeHtml(rec.chemicalIndicatorNameRu)}<br/>
						<span style="font-weight:bold;">${indicatorSummary}</span>
					</td>
					<td style="border: 1px solid #000; text-align:center; font-weight:bold; color:${rec.isCyclePassed ? "#000" : "#d00"};">
						${verdictLabel}
						${rec.rejectionReason ? `<br/><span style="font-size:7pt; font-weight:normal; color:#dc2626;">${escapeHtml(rec.rejectionReason)}</span>` : ""}
					</td>
					<td style="border: 1px solid #000; font-size:7.5pt;">
						${escapeHtml(rec.operatorStaffFullName)}<br/>
						<span style="font-size:6.5pt; color:#64748b;">${escapeHtml(rec.operatorStaffPosition)}</span>
					</td>
					<td style="border: 1px solid #000; font-size:7pt; text-align:center;">
						${rec.isHeadNurseVerified ? `<strong style="color:#059669;">Заверено</strong><br/>${escapeHtml(rec.headNurseSignatureFullName || "")}` : "—"}
					</td>
				</tr>
			`;
		})
		.join("\n");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Журнал контроля работы стерилизаторов (автоклавов)</title>
	<style>
		@page { size: A4 landscape; margin: 10mm; }
		body { font-family: 'Times New Roman', serif; font-size: 8.5pt; line-height: 1.2; color: #000; }
		.header { text-align: center; margin-bottom: 8px; }
		.clinic-title { font-size: 11pt; font-weight: bold; }
		.form-title { font-size: 11.5pt; font-weight: bold; margin-top: 2px; }
		table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 8pt; table-layout: fixed; }
		th { border: 1px solid #000; padding: 4px 2px; background: #f2f2f2; font-size: 7.5pt; text-align: center; font-weight: bold; }
		.signatures { display: flex; justify-content: space-between; margin-top: 20px; font-size: 8.5pt; }
		.sign-col { width: 45%; }
	</style>
</head>
<body>
	<div class="header">
		<div class="clinic-title">${escapeHtml(clinicInfo.name)}</div>
		<div style="font-size: 7.5pt;">ИНН ${escapeHtml(clinicInfo.inn)} | ОГРН ${escapeHtml(clinicInfo.ogrn)} | ${escapeHtml(clinicInfo.address)}</div>
		<div class="form-stamp" style="font-size: 8pt; margin-top: 4px;">
			Журнал контроля работы стерилизаторов и автоклавирования<br/>
			СанПиН 3.3686-21
		</div>
		<div class="form-title">Журнал контроля работы стерилизаторов и автоклавирования</div>
		<div style="font-size: 7.5pt; color: #333;">В соответствии с требованиями СанПиН 3.3686-21 «Профилактика инфекционных болезней» (${escapeHtml(periodLabelRu)})</div>
	</div>

	<table>
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th style="width: 65px;">Дата и № цикла</th>
				<th style="width: 110px;">Стерилизатор (марка, №)</th>
				<th>Стерилизуемые изделия</th>
				<th style="width: 65px;">Кол-во и упаковка</th>
				<th style="width: 75px;">Режим (T°, P, время)</th>
				<th style="width: 110px;">Химический контроль</th>
				<th style="width: 65px;">Результат контроля</th>
				<th style="width: 85px;">Ответственный</th>
				<th style="width: 70px;">Контроль ст. медсестры</th>
			</tr>
		</thead>
		<tbody>
			${rowsHtml || '<tr><td colspan="10" style="text-align:center; padding:15px; border:1px solid #000;">Записи циклов стерилизации отсутствуют</td></tr>'}
		</tbody>
	</table>

	<div class="signatures">
		<div class="sign-col">
			Главная медицинская сестра / Ответственный за стерилизацию: ________________ / ${escapeHtml(clinicInfo.headNurse)} /
		</div>
		<div class="sign-col" style="text-align: right;">
			Главный врач клиники: ________________ / ${escapeHtml(clinicInfo.chiefDoctor)} /
		</div>
	</div>

	${renderSanpinOfficialStampsHtml(clinicInfo, "Ответственная за стерилизацию")}
</body>
</html>`;
}

export { generateAutoclaveJournalPrintHtml as generateForm257PrintHtml };
