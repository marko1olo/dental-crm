/**
 * ============================================================================
 * SANPIN CONSOLIDATED PRODUCTION CONTROL DOSSIER HTML BINDER (LAYER 3)
 * Генератор сшива журналов «Сводный журнал производственного контроля СанПиН за период» (А4 Альбомная):
 * - Титульный лист с реквизитами клиники, медицинской лицензией, номером тома и подписью главного врача;
 * - Раздел 1: Журнал предстерилизационной очистки (Форма № 366/у);
 * - Раздел 2: Журнал работы стерилизаторов (Форма № 257/у);
 * - Раздел 3: Журнал бактерицидных установок и генеральных уборок;
 * - Раздел 4: Журнал температурного режима холодильников;
 * - Лист сшива и заверения («В настоящем журнале пронумеровано, прошнуровано и скреплено печатью X листов»).
 * ============================================================================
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
import type {
	ClinicLegalInfo,
	ConsolidatedSanpinJournalData,
	Form257Record,
	PsoJournalRecord,
} from "./types.js";

function formatDossierDate(value: string | Date, clinicTimezone?: string | null): string {
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.getTime())) {
		return typeof value === "string" ? value : "";
	}
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE), "DD.MM.YYYY");
}

function formatDossierDateTime(value: string | Date, clinicTimezone?: string | null): string {
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.getTime())) {
		return typeof value === "string" ? value : "";
	}
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE), "DD.MM.YYYY HH:mm");
}

export interface RegulatoryPsoRecordInput {
	readonly id?: string | undefined;
	readonly date?: string | undefined;
	readonly timestamp?: string | undefined;
	readonly instrumentName: string;
	readonly batchItemCount: number;
	readonly testedSampleCount: number;
	readonly isAzopyramNegative: boolean;
	readonly isPhenolphthaleinNegative: boolean;
	readonly isBatchApproved: boolean;
	readonly detergentBrand?: string | undefined;
	readonly operatorFullName?: string | undefined;
	readonly operatorStaffFullName?: string | undefined;
	readonly notes?: string | undefined;
}

export function generateSanpinConsolidatedInspectionHtml(
	data: ConsolidatedSanpinJournalData & { readonly clinicTimezone?: string | null | undefined },
): string {
	const clinic = data.clinicInfo || data.clinicLegalInfo || DEFAULT_CLINIC_LEGAL;
	const tz = data.clinicTimezone;
	const license = clinic.licenseNumber || "";
	const volume = data.volumeNumber || clinic.volumeNumber || 1;
	const periodLabel = data.periodLabelRu
		? escapeHtml(data.periodLabelRu)
		: data.dateRange
			? `с ${escapeHtml(data.dateRange.from)} по ${escapeHtml(data.dateRange.to)}`
			: `за текущий отчетный период (${escapeHtml(formatDossierDate(new Date(), tz))})`;

	const safeClinicName = escapeHtml(clinic.name);
	const safeClinicInn = escapeHtml(clinic.inn);
	const safeClinicOgrn = escapeHtml(clinic.ogrn);
	const safeClinicAddress = escapeHtml(clinic.address);
	const safeClinicChiefDoctor = escapeHtml(clinic.chiefDoctor);
	const safeClinicHeadNurse = escapeHtml(clinic.headNurse);
	const safeLicense = escapeHtml(license);
	const safeVolume = escapeHtml(volume);

	const psoRecords = data.psoRecords || [];
	const form257Records = resolveConsolidatedForm257Records(data);
	const bactericidalSessions = data.bactericidalSessions || [];
	const generalCleanings = data.generalCleanings || [];
	const temperatureLogs = data.temperatureLogs || [];
	const sterilizerEquipments = data.sterilizerEquipments || [];
	const bactericidalEquipments = data.bactericidalEquipments || [];

	// Calculate sheet count if not explicitly given
	const psoSheets = Math.max(1, Math.ceil(psoRecords.length / 14));
	const f257Sheets = Math.max(1, Math.ceil(form257Records.length / 10));
	const bacSheets = Math.max(1, Math.ceil(bactericidalSessions.length / 14));
	const cleanSheets = Math.max(1, Math.ceil(generalCleanings.length / 12));
	const tempSheets = Math.max(1, Math.ceil(temperatureLogs.length / 14));
	const computedTotalSheets = 1 + psoSheets + f257Sheets + bacSheets + cleanSheets + tempSheets + 1;
	const totalSheets = data.totalPagesCount || computedTotalSheets;
	const sheetsFormatted = formatRussianSheetsCount(totalSheets);

	// Section 1: PSO rows
	const psoRowsHtml = psoRecords
		.map((r, i) => `<tr>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${i + 1}</td>
			<td style="border: 1px solid #000; padding: 4px; white-space: nowrap;">${escapeHtml(formatDossierDateTime(r.timestamp, tz))}</td>
			<td style="border: 1px solid #000; padding: 4px; font-weight: bold;">${escapeHtml(r.instrumentName)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.batchItemCount)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.testedSampleCount)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${r.isAzopyramNegative ? "Отрицат." : "ПОЛОЖИТ. (Кровь)"}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${r.isPhenolphthaleinNegative ? "Отрицат." : "ПОЛОЖИТ. (Щелочь)"}</td>
			<td style="border: 1px solid #000; padding: 4px;">${escapeHtml(r.detergentBrand || "—")}</td>
			<td style="border: 1px solid #000; padding: 4px; font-weight: bold; text-align: center; color: ${r.isBatchApproved ? "#000" : "#d00"};">
				${r.isBatchApproved ? "Допущено" : "БРАК"}
			</td>
			<td style="border: 1px solid #000; padding: 4px; font-size: 8pt;">
				${escapeHtml(r.operatorStaffFullName)}<br>
				<span style="font-size: 7pt; color: #444;">${r.electronicStampVerified ? "[ЭЦП заверен]" : ""}</span>
			</td>
		</tr>`)
		.join("\n");

	// Section 2: Form 257 rows
	const f257RowsHtml = (form257Records || [])
		.map((rec, index) => {
			const pts = rec.chamberPoints || [];
			const pt1 = pts.find((p) => p.pointIndex === 1)?.status === "passed" ? "+" : "-";
			const pt2 = pts.find((p) => p.pointIndex === 2)?.status === "passed" ? "+" : "-";
			const pt3 = pts.find((p) => p.pointIndex === 3)?.status === "passed" ? "+" : "-";
			const pt4 = pts.find((p) => p.pointIndex === 4)?.status === "passed" ? "+" : "-";
			const pt5 = pts.find((p) => p.pointIndex === 5)?.status === "passed" ? "+" : "-";
			const verdictLabel = rec.isCyclePassed ? "СТЕРИЛЬНО" : "БРАК";

			return `<tr>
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
					<span style="font-family:monospace; font-weight:bold;">КТ: [${pt1}][${pt2}][${pt3}][${pt4}][${pt5}]</span>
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
			</tr>`;
		})
		.join("\n");

	// Section 2: Sterilizer Equipments rows (Equipment Fleet)
	const sterilizerEquipRowsHtml = (sterilizerEquipments || [])
		.map((eq, i) => `<tr>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${i + 1}</td>
			<td style="border: 1px solid #000; padding: 4px;"><strong>${escapeHtml(eq.name || eq.brandModel)}</strong></td>
			<td style="border: 1px solid #000; padding: 4px; font-family: monospace; font-size: 7.5pt; text-align: center;">${escapeHtml(eq.serialNumber || "—")}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${eq.deviceClass ? `Класс ${escapeHtml(eq.deviceClass)}` : "—"}${eq.deviceType ? ` (${escapeHtml(eq.deviceType)})` : ""}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${eq.chamberVolumeLiters ? `${escapeHtml(eq.chamberVolumeLiters)} л` : "—"}</td>
			<td style="border: 1px solid #000; padding: 4px;">${escapeHtml(eq.locationRoom || "—")}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(eq.verificationExpiryDate || "—")}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-weight: bold; color: ${eq.status === "decommissioned" ? "#d00" : "#059669"};">
				${eq.status === "decommissioned" ? "Списан" : "Допущен"}
			</td>
		</tr>`)
		.join("\n");

	// Section 3.1: Bactericidal Equipments rows (Fleet & Lamp Hours)
	const bacEquipRowsHtml = (bactericidalEquipments || [])
		.map((eq, i) => `<tr>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${i + 1}</td>
			<td style="border: 1px solid #000; padding: 4px;"><strong>${escapeHtml(eq.roomName)}</strong></td>
			<td style="border: 1px solid #000; padding: 4px;">${escapeHtml(eq.deviceBrand)}</td>
			<td style="border: 1px solid #000; padding: 4px; font-family: monospace; font-size: 7.5pt; text-align: center;">${escapeHtml(eq.serialNumber || "—")}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${eq.deviceType === "recirculator_closed" ? "Рециркулятор (закрытый)" : eq.deviceType === "irradiator_open" ? "Облучатель (открытый)" : "Комбинированный"}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(eq.lampType)} (${escapeHtml(eq.lampCount)} шт)</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(eq.maxLampHours)} ч</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-weight: bold;">${escapeHtml(eq.totalOperatingHours)} ч</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(eq.remainingLampHours)} ч (${escapeHtml(eq.remainingLampPercent)}%)</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-weight: bold; color: ${eq.isLampCritical ? "#d00" : "#059669"};">
				${eq.lampStatus === "expired_replace_now" ? "Замена ламп!" : eq.lampStatus === "warning_replace_soon" ? "Внимание" : "Норма"}
			</td>
		</tr>`)
		.join("\n");

	// Section 3.1: Bactericidal sessions
	const bacRowsHtml = bactericidalSessions
		.map((s, i) => `<tr>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${i + 1}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(s.date)}</td>
			<td style="border: 1px solid #000; padding: 4px;"><strong>${escapeHtml(s.roomName)}</strong> (${escapeHtml(s.deviceBrand)})</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(s.sessionStartTime)} — ${escapeHtml(s.sessionEndTime)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-weight: bold;">${escapeHtml(s.durationMinutes)} мин (${escapeHtml(s.durationHours)} ч)</td>
			<td style="border: 1px solid #000; padding: 4px;">
				${s.operatingMode === "continuous_presence" ? "В присутствии людей" : s.operatingMode === "pre_op_preparation" ? "Предоперационный" : s.operatingMode === "post_cleaning" ? "После генеральной уборки" : "Периодический"}
			</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-weight: bold;">${escapeHtml(s.cumulativeHoursAfterSession)} ч</td>
			<td style="border: 1px solid #000; padding: 4px; font-size: 8pt;">${escapeHtml(s.operatorStaffFullName)}</td>
		</tr>`)
		.join("\n");

	// Section 3.2: General cleaning rows
	const cleanRowsHtml = generalCleanings
		.map((r, i) => `<tr>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${i + 1}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.scheduledDate)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(formatDossierDate(r.actualDateTime, tz))}</td>
			<td style="border: 1px solid #000; padding: 4px; font-weight: bold;">${escapeHtml(r.roomName)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.treatedAreaM2)} м²</td>
			<td style="border: 1px solid #000; padding: 4px;">${escapeHtml(r.disinfectantName)} (${escapeHtml(r.solutionConcentrationPercent)}%)</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.exposureTimeMinutes)} мин</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.uvIrradiationMinutes)} мин</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.ventilationMinutes)} мин</td>
			<td style="border: 1px solid #000; padding: 4px; font-size: 8pt;">${escapeHtml(r.operatorStaffFullName)}</td>
			<td style="border: 1px solid #000; padding: 4px; font-size: 8pt; text-align: center;">${r.isInspectorVerified ? "Заверено" : "—"}</td>
		</tr>`)
		.join("\n");

	// Section 4: Temperature logs
	const tempRowsHtml = temperatureLogs
		.map((r, i) => `<tr>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${i + 1}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${escapeHtml(r.measurementDate)}</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">${r.measurementPeriod === "morning" ? "Утро (09:00)" : r.measurementPeriod === "evening" ? "Вечер (18:00)" : escapeHtml(r.measurementPeriod)}</td>
			<td style="border: 1px solid #000; padding: 4px;">
				<strong>${escapeHtml(r.equipmentName)}</strong><br>
				<span style="font-size: 7.5pt; color: #444;">${escapeHtml(r.location)} (Прибор: ${escapeHtml(r.meterDeviceName)}${r.meterSerialNumber ? ` №${escapeHtml(r.meterSerialNumber)}` : ""})</span>
			</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-weight: bold; color: ${r.isWithinNorm ? "#000" : "#dc2626"};">
				${escapeHtml(r.temperatureCelsius)}°C
			</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center;">
				${r.relativeHumidityPercent !== undefined && r.relativeHumidityPercent !== null ? `${escapeHtml(r.relativeHumidityPercent)}%` : "—"}
			</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-size: 8pt;">
				${escapeHtml(r.targetTempMinCelsius)}..${escapeHtml(r.targetTempMaxCelsius)}°C
			</td>
			<td style="border: 1px solid #000; padding: 4px; text-align: center; font-weight: bold; color: ${r.isWithinNorm ? "#059669" : "#dc2626"};">
				${r.isWithinNorm ? "Норма" : "ОТКЛОНЕНИЕ"}
				${r.correctiveAction ? `<br><span style="font-size: 7pt; font-weight: normal; color: #dc2626;">${escapeHtml(r.correctiveAction)}</span>` : ""}
			</td>
			<td style="border: 1px solid #000; padding: 4px; font-size: 8pt;">
				${escapeHtml(r.operatorStaffFullName)}
			</td>
		</tr>`)
		.join("\n");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Сводный журнал производственного контроля СанПиН (Том №${safeVolume}) — ${safeClinicName}</title>
	<style>
		@page {
			size: A4 landscape;
			margin: 12mm 10mm 12mm 10mm;
			@bottom-right {
				content: "Том №${safeVolume.replace(/["'\\]/g, "")} • Лист " counter(page);
				font-family: 'Times New Roman', serif;
				font-size: 8pt;
			}
		}
		body {
			font-family: 'Times New Roman', Times, serif;
			font-size: 8.5pt;
			line-height: 1.2;
			color: #000;
			background: #fff;
			margin: 0;
			padding: 0;
		}
		.page-break {
			page-break-after: always;
			break-after: page;
		}
		.cover-page {
			height: 175mm;
			display: flex;
			flex-direction: column;
			justify-content: space-between;
			border: 2px double #000;
			padding: 12mm;
			box-sizing: border-box;
			text-align: center;
		}
		.cover-gov {
			font-size: 9pt;
			text-transform: uppercase;
			letter-spacing: 0.5px;
			font-weight: bold;
			border-bottom: 1px solid #000;
			padding-bottom: 4px;
			margin-bottom: 8px;
		}
		.cover-clinic {
			font-size: 13pt;
			font-weight: bold;
			margin-top: 4px;
		}
		.cover-legal {
			font-size: 8.5pt;
			color: #222;
			margin-top: 2px;
		}
		.cover-license-badge {
			display: inline-block;
			border: 1px solid #000;
			padding: 3px 10px;
			font-weight: bold;
			font-size: 9pt;
			margin-top: 6px;
			background: #fbfbfb;
		}
		.cover-main-title {
			font-size: 16pt;
			font-weight: bold;
			text-transform: uppercase;
			letter-spacing: 1px;
			margin: 14px 0 6px 0;
			line-height: 1.25;
		}
		.cover-volume {
			font-size: 14pt;
			font-weight: bold;
			color: #000;
			margin: 6px 0;
		}
		.cover-period {
			font-size: 10.5pt;
			font-weight: 600;
			margin-top: 4px;
		}
		.cover-subrules {
			font-size: 8.5pt;
			color: #333;
			max-width: 80%;
			margin: 6px auto;
		}
		.cover-approvals {
			display: flex;
			justify-content: space-between;
			text-align: left;
			font-size: 9pt;
			margin-top: 15px;
			padding: 0 10px;
		}
		.cover-footer-city {
			font-size: 9.5pt;
			font-weight: bold;
			margin-top: 10px;
		}
		.section-header {
			text-align: center;
			margin-bottom: 8px;
			border-bottom: 1px solid #000;
			padding-bottom: 4px;
		}
		.section-number {
			font-size: 9pt;
			font-weight: bold;
			color: #444;
			text-transform: uppercase;
		}
		.section-title {
			font-size: 11.5pt;
			font-weight: bold;
			text-transform: uppercase;
			margin: 2px 0;
		}
		.section-legal-ref {
			font-size: 7.5pt;
			color: #333;
		}
		table {
			width: 100%;
			border-collapse: collapse;
			margin-top: 6px;
			font-size: 8pt;
		}
		th {
			border: 1px solid #000;
			padding: 4px 2px;
			background: #f2f2f2;
			font-size: 7.5pt;
			text-align: center;
			font-weight: bold;
		}
		td {
			border: 1px solid #000;
			padding: 3px 2px;
		}
		.cert-sheet-container {
			height: 175mm;
			display: flex;
			flex-direction: column;
			justify-content: center;
			align-items: center;
			box-sizing: border-box;
		}
		.cert-sheet-box {
			width: 190mm;
			border: 2px solid #000;
			padding: 15mm;
			text-align: center;
			background: #fafafa;
			box-shadow: inset 0 0 0 1px #000;
		}
		.cert-title {
			font-size: 13pt;
			font-weight: bold;
			text-transform: uppercase;
			letter-spacing: 1px;
			margin-bottom: 15px;
			border-bottom: 1px solid #000;
			padding-bottom: 6px;
		}
		.cert-statement {
			font-size: 11pt;
			line-height: 1.6;
			margin: 15px 0 25px 0;
			text-align: justify;
		}
		.cert-signatures {
			display: flex;
			justify-content: space-between;
			margin-top: 25px;
			font-size: 9.5pt;
			text-align: left;
		}
		.stamp-place {
			display: inline-block;
			border: 1px dashed #555;
			padding: 10px 18px;
			font-size: 8.5pt;
			color: #444;
			font-weight: bold;
			margin-top: 15px;
		}

		/* Screen dark mode support for previewing without white spots */
		:root[data-theme="dark"] body, body.dark {
			background: #0f172a;
			color: #f8fafc;
		}
		:root[data-theme="dark"] .cover-page, body.dark .cover-page {
			border-color: #334155;
		}
		:root[data-theme="dark"] .cover-gov, body.dark .cover-gov {
			border-color: #334155;
			color: #94a3b8;
		}
		:root[data-theme="dark"] .cover-legal, body.dark .cover-legal {
			color: #94a3b8;
		}
		:root[data-theme="dark"] .cover-license-badge, body.dark .cover-license-badge {
			background: #1e293b;
			color: #f8fafc;
			border-color: #475569;
		}
		:root[data-theme="dark"] .cover-volume, body.dark .cover-volume {
			color: #38bdf8;
		}
		:root[data-theme="dark"] .cover-subrules, body.dark .cover-subrules {
			color: #94a3b8;
		}
		:root[data-theme="dark"] .section-header, body.dark .section-header {
			border-color: #334155;
		}
		:root[data-theme="dark"] .section-number, body.dark .section-number {
			color: #94a3b8;
		}
		:root[data-theme="dark"] .section-legal-ref, body.dark .section-legal-ref {
			color: #94a3b8;
		}
		:root[data-theme="dark"] table, body.dark table {
			border-color: #334155;
		}
		:root[data-theme="dark"] th, body.dark th {
			background: #1e293b;
			color: #f8fafc;
			border-color: #334155;
		}
		:root[data-theme="dark"] td, body.dark td {
			border-color: #334155;
			color: #f8fafc;
		}
		:root[data-theme="dark"] .cert-sheet-box, body.dark .cert-sheet-box {
			background: #1e293b;
			border-color: #334155;
			box-shadow: inset 0 0 0 1px #334155;
		}
		:root[data-theme="dark"] .cert-title, body.dark .cert-title {
			border-color: #334155;
		}

		/* Physical printing is strictly white paper with black ink */
		@media print {
			body, body.dark, :root[data-theme="dark"] body {
				background: #fff !important;
				color: #000 !important;
			}
			.cover-license-badge, :root[data-theme="dark"] .cover-license-badge {
				background: #fbfbfb !important;
				color: #000 !important;
				border-color: #000 !important;
			}
			th, :root[data-theme="dark"] th {
				background: #f2f2f2 !important;
				color: #000 !important;
				border-color: #000 !important;
			}
			td, :root[data-theme="dark"] td {
				color: #000 !important;
				border-color: #000 !important;
			}
		}
	</style>
</head>
<body>

	<!-- ===================================================================== -->
	<!-- 1. ТИТУЛЬНЫЙ ЛИСТ С РЕКВИЗИТАМИ И ЛИЦЕНЗИЕЙ (COVER PAGE)               -->
	<!-- ===================================================================== -->
	<div class="cover-page">
		<div>
			<div class="cover-gov">МИНИСТЕРСТВО ЗДРАВООХРАНЕНИЯ РОССИЙСКОЙ ФЕДЕРАЦИИ • ОРГАНЫ ГОСУДАРСТВЕННОГО САНИТАРНО-ЭПИДЕМИОЛОГИЧЕСКОГО НАДЗОРА</div>
			<div class="cover-clinic">${safeClinicName}</div>
			<div class="cover-legal">ИНН: ${safeClinicInn} | ОГРН: ${safeClinicOgrn} | Адрес: ${safeClinicAddress}</div>
			<div class="cover-license-badge">Лицензия на медицинскую деятельность: ${safeLicense || "не указана"}</div>
		</div>

		<div>
			<div class="cover-main-title">
				СВОДНЫЙ ЖУРНАЛ ПРОИЗВОДСТВЕННОГО КОНТРОЛЯ<br>
				СОБЛЮДЕНИЯ САНИТАРНО-ПРОТИВОЭПИДЕМИЧЕСКОГО РЕЖИМА
			</div>
			<div class="cover-volume">ТОМ № ${safeVolume}</div>
			<div class="cover-period">Отчетный период: <strong>${periodLabel}</strong></div>
			<div class="cover-subrules">
				В соответствии с требованиями Федерального закона № 52-ФЗ «О санитарно-эпидемиологическом благополучии населения»,
				СанПиН 3.3686-21, СанПиН 2.1.3684-21, Приказа Минздравсоцразвития РФ № 706н и Приказа Минздрава РФ № 646н.
			</div>
		</div>

		<div>
			<div class="cover-approvals">
				<div style="width: 48%;">
					<strong>УТВЕРЖДАЮ:</strong><br>
					Главный врач клиники<br>
					___________________ / ${safeClinicChiefDoctor} /<br>
					<span style="font-size: 8pt; color: #444;">«___» ____________ 2026 г. [ М.П. ]</span>
				</div>
				<div style="width: 48%; text-align: right;">
					<strong>ОТВЕТСТВЕННЫЙ ЗА КОНТРОЛЬ:</strong><br>
					Главная медицинская сестра<br>
					___________________ / ${safeClinicHeadNurse} /<br>
					<span style="font-size: 8pt; color: #444;">«___» ____________ 2026 г.</span>
				</div>
			</div>
			<div class="cover-footer-city">г. Москва, 2026 год</div>
		</div>
	</div>

	<div class="page-break"></div>

	<!-- ===================================================================== -->
	<!-- 2. РАЗДЕЛ 1: ЖУРНАЛ ПРЕДСТЕРИЛИЗАЦИОННОЙ ОЧИСТКИ                     -->
	<!-- ===================================================================== -->
	<div class="section-header">
		<div class="section-number">Раздел 1 • СанПиН 3.3686-21 (п. 3584)</div>
		<div class="section-title">ЖУРНАЛ ПРЕДСТЕРИЛИЗАЦИОННОЙ ОЧИСТКИ И АЗОПИРАМОВЫХ ПРОБ</div>
		<div class="section-legal-ref">Азопирамовая, фенолфталеиновая и масляная пробы (выборка 1% от партии изделий, не менее 3–5 единиц) • ${safeClinicName}</div>
	</div>

	<table>
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th style="width: 75px;">Дата и время</th>
				<th>Наименование изделий (партия)</th>
				<th style="width: 40px;">В партии</th>
				<th style="width: 40px;">Проб</th>
				<th style="width: 65px;">Азопирам (кровь)</th>
				<th style="width: 65px;">Фенолфталеин</th>
				<th>Моющее / дез. средство</th>
				<th style="width: 65px;">Результат</th>
				<th style="width: 105px;">Исполнитель / ЭЦП</th>
			</tr>
		</thead>
		<tbody>
			${psoRowsHtml || '<tr><td colspan="10" style="text-align: center; padding: 15px;">Записи предстерилизационной очистки за отчетный период отсутствуют (Записи за отчетный период отсутствуют)</td></tr>'}
		</tbody>
	</table>

	<div class="page-break"></div>

	<!-- ===================================================================== -->
	<!-- 3. РАЗДЕЛ 2: ЖУРНАЛ АВТОКЛАВИРОВАНИЯ И КОНТРОЛЯ СТЕРИЛИЗАТОРОВ       -->
	<!-- ===================================================================== -->
	<div class="section-header">
		<div class="section-number">Раздел 2 • СанПиН 3.3686-21 (п. 3624, Таблица 3.13)</div>
		<div class="section-title">ЖУРНАЛ АВТОКЛАВИРОВАНИЯ И КОНТРОЛЯ РАБОТЫ СТЕРИЛИЗАТОРОВ</div>
		<div class="section-legal-ref">Физический, химический (5 точек камеры КТ 1–5) и бактериологический контроль стерилизации • ${safeClinicName}</div>
	</div>

	${sterilizerEquipRowsHtml ? `
	<div style="font-weight: bold; margin: 8px 0 4px; font-size: 8.5pt; color: #1e293b;">Парк автоклавов и стерилизационного оборудования клиники:</div>
	<table style="margin-bottom: 10px;">
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th>Наименование и модель</th>
				<th style="width: 90px;">Заводской номер</th>
				<th style="width: 80px;">Класс / Тип</th>
				<th style="width: 60px;">Объем камеры</th>
				<th style="width: 100px;">Кабинет / Место</th>
				<th style="width: 85px;">Поверка до</th>
				<th style="width: 70px;">Статус</th>
			</tr>
		</thead>
		<tbody>
			${sterilizerEquipRowsHtml}
		</tbody>
	</table>
	<div style="font-weight: bold; margin: 6px 0 3px; font-size: 8.5pt; color: #1e293b;">Циклы стерилизации за отчетный период:</div>` : ""}

	<table>
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th style="width: 65px;">Дата / Цикл</th>
				<th style="width: 110px;">Стерилизатор (марка, №)</th>
				<th>Стерилизуемые изделия</th>
				<th style="width: 65px;">Кол-во / Упаковка</th>
				<th style="width: 75px;">Режим (T°, P, время)</th>
				<th style="width: 110px;">Индикаторы (5 точек)</th>
				<th style="width: 65px;">Результат</th>
				<th style="width: 85px;">Оператор ЦСО</th>
				<th style="width: 70px;">Заверка</th>
			</tr>
		</thead>
		<tbody>
			${f257RowsHtml || '<tr><td colspan="10" style="text-align:center; padding:15px;">Записи циклов стерилизации за отчетный период отсутствуют (Записи циклов стерилизации отсутствуют)</td></tr>'}
		</tbody>
	</table>

	<div class="page-break"></div>

	<!-- ===================================================================== -->
	<!-- 4. РАЗДЕЛ 3: БАКТЕРИЦИДНЫЕ УСТАНОВКИ И ГЕНЕРАЛЬНЫЕ УБОРКИ              -->
	<!-- ===================================================================== -->
	<div class="section-header">
		<div class="section-number">Раздел 3 • Часть 1 • Руководство Р 3.5.1904-04 / СанПиН 3.3686-21</div>
		<div class="section-title">ЖУРНАЛ РЕГИСТРАЦИИ И КОНТРОЛЯ РАБОТЫ БАКТЕРИЦИДНЫХ УСТАНОВОК</div>
		<div class="section-legal-ref">Учет наработки часов ультрафиолетовых ламп и режимов обеззараживания воздуха помещений • ${safeClinicName}</div>
	</div>

	${bacEquipRowsHtml ? `
	<div style="font-weight: bold; margin: 8px 0 4px; font-size: 8.5pt; color: #1e293b;">Реестр бактерицидных облучателей и рециркуляторов (учет ресурса ламп):</div>
	<table style="margin-bottom: 10px;">
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th>Помещение / Кабинет</th>
				<th>Модель аппарата</th>
				<th style="width: 85px;">Зав. номер</th>
				<th style="width: 85px;">Тип установки</th>
				<th style="width: 80px;">Лампы (тип, шт)</th>
				<th style="width: 65px;">Ресурс (ч)</th>
				<th style="width: 65px;">Наработка (ч)</th>
				<th style="width: 75px;">Остаток (ч)</th>
				<th style="width: 75px;">Состояние</th>
			</tr>
		</thead>
		<tbody>
			${bacEquipRowsHtml}
		</tbody>
	</table>
	<div style="font-weight: bold; margin: 6px 0 3px; font-size: 8.5pt; color: #1e293b;">Сеансы обеззараживания воздуха за отчетный период:</div>` : ""}

	<table>
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th style="width: 65px;">Дата</th>
				<th>Помещение и марка аппарата</th>
				<th style="width: 85px;">Время вкл/выкл</th>
				<th style="width: 75px;">Длительность</th>
				<th>Режим обеззараживания</th>
				<th style="width: 75px;">Наработка</th>
				<th style="width: 100px;">Оператор</th>
			</tr>
		</thead>
		<tbody>
			${bacRowsHtml || '<tr><td colspan="8" style="text-align: center; padding: 15px;">Сеансы работы установок за отчетный период отсутствуют (Сеансы работы установок отсутствуют)</td></tr>'}
		</tbody>
	</table>

	<div style="margin-top: 12px;" class="section-header">
		<div class="section-number">Раздел 3 • Часть 2 • СанПиН 3.3686-21 (раздел IV)</div>
		<div class="section-title">ЖУРНАЛ ПРОВЕДЕНИЯ ГЕНЕРАЛЬНЫХ УБОРОК И ЗАКЛЮЧИТЕЛЬНОЙ ДЕЗИНФЕКЦИИ</div>
		<div class="section-legal-ref">График 1 раз в 7 дней для клинических кабинетов и ЦСО • ${safeClinicName}</div>
	</div>

	<table>
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th style="width: 65px;">План</th>
				<th style="width: 65px;">Факт</th>
				<th>Помещение / Кабинет</th>
				<th style="width: 40px;">Площадь</th>
				<th>Дезсредство (%)</th>
				<th style="width: 45px;">Эксп.</th>
				<th style="width: 40px;">УФ</th>
				<th style="width: 45px;">Проветр.</th>
				<th style="width: 90px;">Исполнитель</th>
				<th style="width: 60px;">Контроль</th>
			</tr>
		</thead>
		<tbody>
			${cleanRowsHtml || '<tr><td colspan="11" style="text-align: center; padding: 15px;">Записи проведения генеральных уборок за отчетный период отсутствуют (Записи генеральных уборок отсутствуют)</td></tr>'}
		</tbody>
	</table>

	<div class="page-break"></div>

	<!-- ===================================================================== -->
	<!-- 5. РАЗДЕЛ 4: ТЕМПЕРАТУРНЫЙ РЕЖИМ ХОЛОДИЛЬНИКОВ (ПРИКАЗ 706н)           -->
	<!-- ===================================================================== -->
	<div class="section-header">
		<div class="section-number">Раздел 4 • Приказ Минздравсоцразвития РФ № 706н / Приказ Минздрава РФ № 646н</div>
		<div class="section-title">ЖУРНАЛ РЕГИСТРАЦИИ ТЕМПЕРАТУРНОГО РЕЖИМА И ВЛАЖНОСТИ В ХОЛОДИЛЬНИКАХ</div>
		<div class="section-legal-ref">Ежедневный двукратный контроль условий хранения лекарственных средств и термолабильных препаратов • ${safeClinicName}</div>
	</div>

	<table>
		<thead>
			<tr>
				<th style="width: 20px;">№</th>
				<th style="width: 70px;">Дата</th>
				<th style="width: 75px;">Период</th>
				<th>Объект контроля (холодильник, место, прибор)</th>
				<th style="width: 60px;">Факт T°</th>
				<th style="width: 55px;">Влажность</th>
				<th style="width: 70px;">Норма T°</th>
				<th style="width: 85px;">Результат</th>
				<th style="width: 105px;">Ответственный</th>
			</tr>
		</thead>
		<tbody>
			${tempRowsHtml || '<tr><td colspan="9" style="text-align: center; padding: 15px;">Записи контроля температурного режима за отчетный период отсутствуют (Записи температурного режима отсутствуют)</td></tr>'}
		</tbody>
	</table>

	<div class="page-break"></div>

	<!-- ===================================================================== -->
	<!-- 6. ЛИСТ СШИВА И ЗАВЕРЕНИЯ ТОМА (CERTIFICATION SHEET)                   -->
	<!-- ===================================================================== -->
	<div class="cert-sheet-container">
		<div class="cert-sheet-box">
			<div class="cert-title">ЗАВЕРИТЕЛЬНАЯ НАДПИСЬ СШИВА ТОМА № ${safeVolume}</div>
			<div class="cert-statement">
				В настоящем Сводном журнале производственного контроля соблюдения санитарно-противоэпидемического режима
				(СанПиН 3.3686-21, СанПиН 2.1.3684-21, Приказ 706н) за период <strong>${periodLabel}</strong><br><br>
				пронумеровано, прошнуровано и скреплено оттиском печати:<br><br>
				<span style="font-size: 14pt; font-weight: bold; text-decoration: underline;">
					${escapeHtml(sheetsFormatted.formattedRu)}
				</span>
			</div>

			<div class="cert-signatures">
				<div style="width: 48%;">
					Главный врач клиники:<br><br>
					___________________ / ${safeClinicChiefDoctor} /
				</div>
				<div style="width: 48%; text-align: right;">
					Главная медицинская сестра:<br><br>
					___________________ / ${safeClinicHeadNurse} /
				</div>
			</div>

			<div style="margin-top: 20px;">
				<div class="stamp-place">
					МЕСТО ДЛЯ ОТТИСКА ПЕЧАТИ [ М.П. ]
				</div>
			</div>

			<div style="margin-top: 15px; font-size: 8pt; color: #444;">
				Медицинская организация: ${safeClinicName} (ИНН: ${safeClinicInn}, ОГРН: ${safeClinicOgrn})<br>
				Лицензия на осуществление медицинской деятельности: ${safeLicense || "не указана"}<br>
				Дата оформления и опломбирования сшива: «___» ____________ 2026 г.
			</div>
		</div>
	</div>

</body>
</html>`;
}

export function generateRegulatorySanpinInspectionHtml(data: {
	form257Records?: readonly Form257Record[];
	psoRecords?: readonly (PsoJournalRecord | RegulatoryPsoRecordInput)[];
	clinicInfo?: ClinicLegalInfo;
	periodLabelRu?: string;
	clinicTimezone?: string | null | undefined;
}): string {
	const clinicInfo = data.clinicInfo ?? DEFAULT_CLINIC_LEGAL;
	const tz = resolveClinicTimeZone(data.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE);
	const periodLabelRu = escapeHtml(data.periodLabelRu ?? "за текущий отчетный период");
	const printDateStr = escapeHtml(formatDossierDate(new Date(), tz));

	const psoList: readonly RegulatoryPsoRecordInput[] = data.psoRecords ?? [];

	const f257RowsHtml = (data.form257Records || [])
		.map((rec, index) => {
			const pts = rec.chamberPoints || [];
			const pt1 = pts.find((p) => p.pointIndex === 1)?.status === "passed" ? "+" : "-";
			const pt2 = pts.find((p) => p.pointIndex === 2)?.status === "passed" ? "+" : "-";
			const pt3 = pts.find((p) => p.pointIndex === 3)?.status === "passed" ? "+" : "-";
			const pt4 = pts.find((p) => p.pointIndex === 4)?.status === "passed" ? "+" : "-";
			const pt5 = pts.find((p) => p.pointIndex === 5)?.status === "passed" ? "+" : "-";
			const verdictClass = rec.isCyclePassed ? "pass-text" : "fail-text";
			const verdictLabel = rec.isCyclePassed ? "СТЕРИЛЬНО" : "БРАК";

			return `
				<tr>
					<td style="text-align:center;">${index + 1}</td>
					<td style="text-align:center;">${escapeHtml(rec.date)}<br/><strong>Цикл #${escapeHtml(rec.cycleNumber)}</strong></td>
					<td><strong>${escapeHtml(rec.sterilizerCode)}</strong> (${escapeHtml(rec.sterilizerBrandModel)})</td>
					<td>${escapeHtml(rec.itemsDescriptionRu)}</td>
					<td style="text-align:center;">${escapeHtml(rec.packsCount)} упак.<br/><span style="font-size:7pt; color:#64748b;">${escapeHtml(rec.packagingNameRu)}</span></td>
					<td style="text-align:center;">${escapeHtml(rec.actualTemperatureCelsius)}°C • ${escapeHtml(rec.actualPressureBar)} бар<br/><strong>${escapeHtml(rec.actualExposureMinutes)} мин</strong></td>
					<td style="text-align:center; font-family: monospace;">1:${pt1} 2:${pt2} 3:${pt3} 4:${pt4} 5:${pt5}<br/><span style="font-size:6.5pt;">${escapeHtml(rec.chemicalIndicatorNameRu)}</span></td>
					<td style="text-align:center;" class="${verdictClass}"><strong>${verdictLabel}</strong></td>
					<td style="font-size:7.5pt; word-break:break-word;">${escapeHtml(rec.operatorStaffFullName || clinicInfo.headNurse || "")}</td>
					<td style="font-size:7.5pt; text-align:center;">${rec.isHeadNurseVerified ? "Заверено" : "—"}</td>
				</tr>
			`;
		})
		.join("\n");

	const psoRowsHtml = psoList
		.map((pso, idx) => `
			<tr>
				<td style="text-align:center;">${idx + 1}</td>
				<td style="text-align:center;">${escapeHtml(pso.date || (pso.timestamp ? formatDossierDate(pso.timestamp, tz) : "—"))}</td>
				<td>${escapeHtml(pso.instrumentName)}</td>
				<td style="text-align:center;">${escapeHtml(pso.batchItemCount)}</td>
				<td style="text-align:center;"><strong>${escapeHtml(pso.testedSampleCount)}</strong> (1%)</td>
				<td style="text-align:center; color:${pso.isAzopyramNegative ? "#166534" : "#dc2626"};"><strong>${pso.isAzopyramNegative ? "Отрицат." : "ПОЛОЖИТ."}</strong></td>
				<td style="text-align:center; color:${pso.isPhenolphthaleinNegative ? "#166534" : "#dc2626"};"><strong>${pso.isPhenolphthaleinNegative ? "Отрицат." : "ПОЛОЖИТ."}</strong></td>
				<td>${escapeHtml(pso.detergentBrand || "—")}</td>
				<td style="text-align:center; color:${pso.isBatchApproved ? "#166534" : "#dc2626"};"><strong>${pso.isBatchApproved ? "ДОПУЩЕНО" : "БРАК"}</strong></td>
				<td style="font-size:7.5pt; word-break:break-word;">${escapeHtml(pso.operatorFullName || pso.operatorStaffFullName || clinicInfo.headNurse || "")}</td>
			</tr>
		`)
		.join("\n");

	return `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8">
<title>Нормативная выгрузка СанПиН 3.3686-21</title>
<style>
@page { size: A4 landscape; margin: 10mm; } * { box-sizing: border-box; }
body { font-family: 'Times New Roman', Times, serif; font-size: 8.5pt; line-height: 1.2; color: #000; background: #fff; margin: 0; }
.header-box { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 8px; }
.clinic-title { font-size: 11pt; font-weight: bold; text-transform: uppercase; } .clinic-sub { font-size: 8pt; color: #333; }
.form-stamp { text-align: right; font-size: 8pt; }
.section-header { margin: 12px 0 6px 0; padding: 4px 8px; background: #f1f5f9; border-left: 4px solid #0d9488; font-weight: bold; font-size: 10pt; }
table.form-table { width: 100%; table-layout: fixed; word-break: break-word; border-collapse: collapse; margin-top: 6px; font-size: 7.5pt; }
table.form-table th, table.form-table td { border: 1px solid #000; padding: 3px 5px; vertical-align: middle; }
table.form-table th { background-color: #f8fafc; font-weight: bold; text-align: center; }
.sterility-presumption-card { margin-top: 10px; padding: 6px 10px; border: 1px solid #0d9488; background: #f0fdf4; border-radius: 4px; font-size: 8pt; }
.footer-sign { margin-top: 12px; display: flex; justify-content: space-between; font-size: 8.5pt; }
.sign-col { width: 45%; } .sign-line { border-bottom: 1px solid #000; margin-top: 16px; display: flex; justify-content: space-between; font-size: 7.5pt; }
.pass-text { color: #166534; } .fail-text { color: #dc2626; }
@media print { .no-print { display: none !important; } }
</style></head><body>
<div class="header-box"><div><div class="clinic-title">${escapeHtml(clinicInfo.name)}</div><div class="clinic-sub">ОГРН: ${escapeHtml(clinicInfo.ogrn)} • ИНН: ${escapeHtml(clinicInfo.inn)} • Адрес: ${escapeHtml(clinicInfo.address)}</div></div>
<div class="form-stamp"><strong>ОФИЦИАЛЬНАЯ ВЫГРУЗКА ДЛЯ ПРОВЕРОК РОСПОТРЕБНАДЗОРА</strong><br/>СанПиН 3.3686-21 «Профилактика инфекционных болезней» (раздел III)<br/>Журнал автоклавирования и стерилизации • Контроль предстерилизационной очистки</div></div>
<div style="text-align: center; margin: 8px 0 4px 0;"><h1 style="font-size: 12pt; margin: 0; font-weight: bold; text-transform: uppercase;">СВОДНЫЙ РЕГЛАМЕНТНЫЙ ОТЧЕТ СТЕРИЛИЗАЦИИ И ПРЕДСТЕРИЛИЗАЦИОННОЙ ОЧИСТКИ</h1><div style="font-size: 9pt; color: #333;">Отчетный период: ${periodLabelRu} • Дата выгрузки: ${printDateStr}</div></div>
<div class="section-header">1. ЖУРНАЛ АВТОКЛАВИРОВАНИЯ И СТЕРИЛИЗАЦИИ (КОНТРОЛЬ РАБОТЫ АВТОКЛАВОВ)</div>
<table class="form-table"><thead><tr><th style="width:3%;">№</th><th style="width:8%;">Дата и цикл</th><th style="width:13%;">Аппарат</th><th style="width:22%;">Стерилизуемые изделия</th><th style="width:9%;">Упаковка</th><th style="width:11%;">Режим</th><th style="width:14%;">Хим. контроль</th><th style="width:8%;">Результат</th><th style="width:7%;">Ответственный</th><th style="width:5%;">Контроль</th></tr></thead>
<tbody>${f257RowsHtml || '<tr><td colspan="10" style="text-align:center; padding:12px;">Записи отсутствуют</td></tr>'}</tbody></table>
<div class="section-header" style="margin-top: 14px;">2. КОНТРОЛЬ ПРЕДСТЕРИЛИЗАЦИОННОЙ ОЧИСТКИ (ЖУРНАЛ КАЧЕСТВА ОЧИСТКИ)</div>
<table class="form-table"><thead><tr><th style="width:3%;">№</th><th style="width:8%;">Дата</th><th style="width:24%;">Наименование изделий</th><th style="width:7%;">Партия</th><th style="width:9%;">Выборка (1%)</th><th style="width:11%;">Азопирам (кровь)</th><th style="width:11%;">Фенолфталеин (СМС)</th><th style="width:11%;">Моющее средство</th><th style="width:8%;">Результат</th><th style="width:8%;">Ответственный</th></tr></thead>
<tbody>${psoRowsHtml || '<tr><td colspan="10" style="text-align:center; padding:12px;">Записи отсутствуют</td></tr>'}</tbody></table>
<div class="sterility-presumption-card"><strong>СанПиН 3.3686-21 — Презумпция стерильности лотка у кресла врача:</strong><br/>Инструментальные наборы на приеме у кресла врача-стоматолога стерильны по умолчанию. Контроль стерильности гарантирован валидированными циклами автоклавирования и химическими индикаторами 5 точек в каждом цикле.</div>
<div class="footer-sign"><div class="sign-col"><div>Ответственный по сан.-эпид. режиму: <strong>${escapeHtml(clinicInfo.headNurse)}</strong></div><div class="sign-line"><span>(должность)</span><span>(подпись)</span><span>(расшифровка подписи)</span></div></div>
<div class="sign-col"><div>Главный врач: <strong>${escapeHtml(clinicInfo.chiefDoctor)}</strong></div><div class="sign-line"><span>(должность)</span><span>(подпись)</span><span>(расшифровка подписи)</span></div></div></div>
</body></html>`;
}

export { DEFAULT_CLINIC_LEGAL as DEFAULT_CLINIC_LEGAL_INFO } from "./sanpinNorms.js";
