import { escapeHtml } from "@dental/shared";
import type { PsoPrintDocumentParams, PsoPrintRecordItem } from "./azopyramTypes";
import { renderCleaningControlRowsHtml } from "./azopyramForm366RowsHtml";

export interface PsoTestRecordPrintInput {
	readonly id: string;
	readonly date: string;
	readonly time: string;
	readonly instrumentName: string;
	readonly batchItemCount: number;
	readonly testedSampleCount: number;
	readonly isAzopyramNegative: boolean;
	readonly isPhenolphthaleinNegative: boolean;
	readonly detergentBrand: string;
	readonly isBatchApproved: boolean;
	readonly rejectionReason?: string | null | undefined;
	readonly operatorFullName: string;
	readonly operatorPosition?: string | undefined;
	readonly electronicSignatureHash?: string | undefined;
	readonly notes?: string | undefined;
	readonly createdAt?: string | undefined;
}

export interface PsoClinicRequisitesInput {
	readonly clinicName?: string | undefined;
	readonly licenseNumber?: string | undefined;
	readonly address?: string | undefined;
	readonly ogrn?: string | undefined;
	readonly inn?: string | undefined;
	readonly chiefDoctorFullName?: string | undefined;
	readonly seniorNurseFullName?: string | undefined;
}

function formatPsoDateDisplay(rawDate: string): string {
	const trimmed = rawDate.trim();
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (match) {
		return `${match[3]}.${match[2]}.${match[1]}`;
	}
	return trimmed;
}

export function mapPsoTestRecordsToPrintDocumentParams(
	records: readonly PsoTestRecordPrintInput[],
	clinicInfo?: PsoClinicRequisitesInput,
	options?: { readonly clinicTimezone?: string | undefined; readonly dateRangeTextRu?: string | undefined },
): PsoPrintDocumentParams {
	const mappedRecords: PsoPrintRecordItem[] = records.map((r) => {
		const hasDisplayDate = r.date.trim().length > 0;
		const displayDateRu = hasDisplayDate ? formatPsoDateDisplay(r.date) : undefined;
		const displayTimeRu = r.time.trim() || undefined;
		return {
			id: r.id,
			timestamp: hasDisplayDate ? "" : (r.createdAt || ""),
			displayDateRu,
			displayTimeRu,
			instrumentName: r.instrumentName,
			batchItemCount: Number.isFinite(r.batchItemCount) && r.batchItemCount > 0 ? r.batchItemCount : null,
			testedSampleCount: Number.isFinite(r.testedSampleCount) && r.testedSampleCount > 0 ? r.testedSampleCount : null,
			reagentLot: "",
			solutionTimeRu: "",
			isAzopyramNegative: r.isAzopyramNegative,
			isPhenolphthaleinNegative: r.isPhenolphthaleinNegative,
			detergentBrand: r.detergentBrand,
			isBatchApproved: r.isBatchApproved,
			rejectionReason: r.rejectionReason ?? undefined,
			operatorStaffFullName: r.operatorFullName,
			operatorStaffPosition: r.operatorPosition ?? "",
			electronicStampVerified: false,
			electronicSignatureHash: r.electronicSignatureHash || undefined,
			notes: r.notes,
		};
	});

	return {
		clinicName: clinicInfo?.clinicName ?? "",
		clinicAddress: clinicInfo?.address ?? "",
		ogrn: clinicInfo?.ogrn ?? "",
		inn: clinicInfo?.inn ?? "",
		licenseInfo: clinicInfo?.licenseNumber ?? "",
		chiefDoctorFullName: clinicInfo?.chiefDoctorFullName ?? "",
		headNurseFullName: clinicInfo?.seniorNurseFullName ?? "",
		dateRangeTextRu: options?.dateRangeTextRu ?? "",
		clinicTimezone: options?.clinicTimezone,
		records: mappedRecords,
	};
}

export function generatePsoAzopyramPrintHtml(params: PsoPrintDocumentParams): string {
	const {
		clinicName, clinicAddress, ogrn, inn, licenseInfo,
		chiefDoctorFullName, headNurseFullName, dateRangeTextRu, clinicTimezone, records,
	} = params;

	const rowsHtml = renderCleaningControlRowsHtml(records, clinicTimezone);
	const clinicSubParts = [
		clinicAddress ? escapeHtml(clinicAddress) : "",
		inn ? `ИНН: ${escapeHtml(inn)}` : "",
		ogrn ? `ОГРН: ${escapeHtml(ogrn)}` : "",
		licenseInfo ? `Лицензия: ${escapeHtml(licenseInfo)}` : "",
	].filter(Boolean);
	const headNurseSuffix = headNurseFullName ? ` / ${escapeHtml(headNurseFullName)} /` : "";
	const chiefDoctorSuffix = chiefDoctorFullName ? ` / ${escapeHtml(chiefDoctorFullName)} /` : "";

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Журнал предстерилизационной очистки и азопирамовых проб</title>
	<style>
		@page { size: A4 landscape; margin: 8mm 10mm; }
		@media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } .no-print { display: none !important; } }
		* { box-sizing: border-box; }
		body { font-family: 'Times New Roman', Times, serif; font-size: 8.5pt; line-height: 1.15; color: #000; background: #fff; margin: 0; padding: 0; }
		.doc-header { text-align: center; margin-bottom: 8px; }
		.clinic-title { font-size: 11pt; font-weight: bold; }
		.clinic-sub { font-size: 7.5pt; color: #222; margin-top: 1px; }
		.doc-name { font-size: 11.5pt; font-weight: bold; margin-top: 5px; letter-spacing: 0.5px; }
		.doc-meta { font-size: 7.5pt; margin-top: 2px; color: #333; }
		.doc-period { font-size: 8.5pt; font-weight: bold; margin-top: 3px; }
		table.journal-table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 8pt; }
		table.journal-table th { border: 1px solid #000; padding: 4px 2px; font-size: 7.5pt; font-weight: bold; text-align: center; background-color: #f8fafc; }
		table.journal-table td { vertical-align: middle; }
		.signatures-block { display: flex; justify-content: space-between; margin-top: 18px; font-size: 8.5pt; }
		.sign-col { width: 48%; }
		.regulatory-footnote { margin-top: 10px; font-size: 6.8pt; color: #444; border-top: 0.5px solid #666; padding-top: 3px; }
	</style>
</head>
<body>
	<div class="doc-header">
		<div class="clinic-title">${escapeHtml(clinicName)}</div>
		${clinicSubParts.length > 0 ? `<div class="clinic-sub">${clinicSubParts.join(" | ")}</div>` : ""}
		<div class="doc-name">ЖУРНАЛ УЧЕТА КАЧЕСТВА ПРЕДСТЕРИЛИЗАЦИОННОЙ ОЧИСТКИ И АЗОПИРАМОВЫХ ПРОБ</div>
		<div class="doc-meta">В соответствии с Регламентом стерилизации и предстерилизационной очистки изделий</div>
		${dateRangeTextRu ? `<div class="doc-period">${escapeHtml(dateRangeTextRu)}</div>` : ""}
	</div>

	<table class="journal-table">
		<thead>
			<tr>
				<th style="width: 24px;">№ п/п</th>
				<th style="width: 70px;">Дата и время</th>
				<th>Наименование изделий (партия)</th>
				<th style="width: 48px;">Объем партии (шт)</th>
				<th style="width: 48px;">Проверено (1%, min 3-5)</th>
				<th style="width: 105px;">Серия реактива / Время раствора</th>
				<th style="width: 75px;">Азопирам (кровь)</th>
				<th style="width: 75px;">Фенолфталеин (щелочь)</th>
				<th style="width: 110px;">Моющее средство</th>
				<th style="width: 85px;">Результат контроля</th>
				<th style="width: 115px;">Подпись лица, проводившего пробу</th>
			</tr>
			<tr style="font-size: 6.5pt; text-align: center; background: #ffffff;">
				<th>1</th><th>2</th><th>3</th><th>4</th><th>5</th><th>6</th><th>7</th><th>8</th><th>9</th><th>10</th><th>11</th>
			</tr>
		</thead>
		<tbody>
			${rowsHtml || '<tr><td colspan="11" style="text-align: center; padding: 18px; border: 1px solid #000;">Записи в журнале предстерилизационной очистки за указанный период отсутствуют.</td></tr>'}
		</tbody>
	</table>

	<div class="signatures-block">
		<div class="sign-col">Ответственный за предстерилизационную очистку (медсестра ЦСО): ____________________${headNurseSuffix}</div>
		<div class="sign-col" style="text-align: right;">Главный врач медицинской организации: ____________________${chiefDoctorSuffix}</div>
	</div>

	<div class="regulatory-footnote">
		* Примечание: Рабочий раствор азопирама годен не более 2 часов при комнатной температуре. При положительной пробе (сине-фиолетовое окрашивание на кровь или розовое на щелочь) вся партия изделий подлежит повторной предстерилизационной очистке до получения отрицательного результата.
	</div>
</body>
</html>`;
}

export {
	generatePsoAzopyramPrintHtml as generateCleaningControlPrintHtml,
	generatePsoAzopyramPrintHtml as generateStatutoryPsoForm366PrintHtml,
};
