import { escapeHtml, shiftCalendarDay, type SterilizationLogRecord } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore.js";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore.js";
import { showToast } from "../GlobalToast.js";
import { DentePrintEngine } from "../print/DentePrintEngine.js";
import {
	generateThermalStickerHtml,
	type KraftPackageRecord,
} from "./kraft/kraftPackageEngine.js";

export function handlePrintBatchPouches(log: SterilizationLogRecord, count = 10): void {
	const clinicName = useDocumentBrandingStore.getState().clinicName.trim();

	const daysLifespan = 30;
	const rawTz = useAppStore.getState().dashboard?.clinicSettings?.profile?.timezone?.trim();
	const clinicTz = rawTz && isValidIanaTimeZone(rawTz) ? rawTz : DEFAULT_CLINIC_TIMEZONE;
	const logDate = new Date(log.timestamp);
	const validLogDate = Number.isNaN(logDate.getTime()) ? new Date() : logDate;
	const packDate = getClinicTodayYmd(clinicTz, validLogDate);
	const expDate = shiftCalendarDay(packDate, daysLifespan);
	const baseBarcode = log.barcode?.trim() || `STER-${log.id.slice(0, 6).toUpperCase()}`;
	const safeDeviceName = log.deviceName?.trim() || "";
	const safeOperatorName = log.operatorName?.trim() || "";
	const safeOperatorId = log.operatorId?.trim() || "";
	const safeItemsDescription = log.itemsDescription?.trim() || "";

	const stickersHtml: string[] = [];

	for (let i = 1; i <= count; i++) {
		const itemBarcode = `${baseBarcode}-${String(i).padStart(2, "0")}`;
		const rec: KraftPackageRecord = {
			id: `kp-${log.id}-${i}`,
			batchId: `CYC-${log.cycleNumber}`,
			serialNumber: i,
			packageType:
				log.packagingType === "laminated_heat_sealed"
					? "paper_plastic_pouch"
					: "paper_self_seal_single",
			packageSize: "size_100x200",
			toolSetId: "set_therapeutic_tray",
			toolSetNameRu: safeItemsDescription.slice(0, 32),
			itemsListRu: safeItemsDescription ? [safeItemsDescription] : [],
			packDate,
			expDate,
			daysLifespan,
			daysRemaining: daysLifespan,
			status: log.passedIndicator === true ? "sterile_valid" : "quarantine",
			autoclaveId: safeDeviceName,
			cycleNumber: log.cycleNumber,
			operatorId: safeOperatorId,
			operatorName: safeOperatorName,
			indicatorId:
				log.indicatorType === "class6_emulating"
					? "vinar_inte_6"
					: log.indicatorType === "class5_integrating"
						? "vinar_inte_5"
						: "vinar_steritest_4",
			indicatorVerified: log.passedIndicator === true,
			barcode128: itemBarcode,
			barcodeDataMatrixPayload: `${itemBarcode}|${safeDeviceName}|CYC${log.cycleNumber}|${packDate}|${expDate}|${safeOperatorName}`,
			isBreached: false,
			notes: log.notes || "",
			createdAt: validLogDate.toISOString(),
		};

		stickersHtml.push(
			generateThermalStickerHtml(rec, {
				size: "58x40",
				clinicName,
			}),
		);
	}

	const batchHtml = `
		<!DOCTYPE html>
		<html lang="ru">
		<head>
			<meta charset="UTF-8">
			<title>Пакет этикеток стерилизации (${escapeHtml(count)} шт., СанПиН 3.3686-21 / 30 дн.)</title>
			<style>
				@page { size: 58mm 40mm; margin: 0; }
				body { margin: 0; padding: 0; background: #fff; }
				.page-break { page-break-after: always; display: block; }
			</style>
		</head>
		<body>
			${stickersHtml.map((s) => `<div>${s}</div>`).join("<div class='page-break'></div>")}
		</body>
		</html>
	`;
	DentePrintEngine.printHtml(batchHtml, {
		title: `Пакет этикеток стерилизации (${count} шт.)`,
		printDelayMs: 120,
	});
	showToast(
		`Сформирована пачка из ${count} термоэтикеток (срок: 30 суток по СанПиН 3.3686-21)`,
		"success",
	);
}
