/**
 * sanpinSterilizationSeederModule.ts — Autoclave Equipment & Sterilization Log Seeder (Layer 2).
 *
 * Seeds autoclaves, dry heat sterilizers, and sterilization cycle logs.
 */

import { resolveValidIanaTimeZone, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import { eq } from "drizzle-orm";
import { clinicTimeZone } from "../../../reports/managerReports/timezone.js";
import {
	sterilizationLogs,
	sterilizerEquipments,
} from "../../../../db/schema.js";
import type { DbTx } from "../types.js";

/**
 * Засевает паспорта автоклавов и журнал циклов автоклавирования.
 */
export async function seedSanpinRegisters(
	tx: DbTx,
	organizationId: string,
	operatorUserId: string,
): Promise<void> {
	const now = new Date();
	const resolvedClinicTz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const todayStr = todayDateKeyInTimeZone(resolvedClinicTz, now);
	const yesterdayStr = shiftCalendarDay(todayStr, -1);
	const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

	// 1. Паспорта стерилизаторов (автоклав + сухожар)
	const existingSterEquips = await tx
		.select({ id: sterilizerEquipments.id })
		.from(sterilizerEquipments)
		.where(eq(sterilizerEquipments.organizationId, organizationId))
		.limit(1);

	if (existingSterEquips.length === 0) {
		await tx
			.insert(sterilizerEquipments)
			.values([
				{
					organizationId,
					name: "Автоклав 1 (класс B)",
					brandModel: "Паровой автоклав, класс B (24 л)",
					serialNumber: "AC-01",
					inventoryNumber: "ИНВ-СТЕР-001",
					deviceType: "autoclave_steam",
					deviceClass: "autoclave_class_b",
					chamberVolumeLiters: "24.00",
					locationRoom: "Стерилизационная",
					status: "active",
					isCommissioned: true,
					notes: "Фракционированный предвакуум, встроенный термопринтер циклов",
				},
				{
					organizationId,
					name: "Сухожар 1 (180 °C, 10 л)",
					brandModel: "Воздушный стерилизатор (10 л)",
					serialNumber: "DH-01",
					inventoryNumber: "ИНВ-СТЕР-002",
					deviceType: "dry_heat",
					deviceClass: "dry_heat_air",
					chamberVolumeLiters: "10.00",
					locationRoom: "Стерилизационная",
					status: "active",
					isCommissioned: true,
					notes: "Режим 180 °C / 60 мин для цельнометаллических лотков и боров",
				},
			])
			.onConflictDoNothing();
	}

	// 2. Журнал контроля работы стерилизаторов (автоклавирование)
	const existingSterLogs = await tx
		.select({ id: sterilizationLogs.id })
		.from(sterilizationLogs)
		.where(eq(sterilizationLogs.organizationId, organizationId))
		.limit(1);

	if (existingSterLogs.length === 0) {
		const expOneYear = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
		const expTwentyDays = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000);
		await tx
			.insert(sterilizationLogs)
			.values([
				{
					organizationId,
					deviceName: "Автоклав 1 (класс B)",
					autoclaveId: "AC-01",
					cycleNumber: 1,
					itemsDescription: "Смотровые лотки (зеркала, зонды, пинцеты) — 15 наборов, наконечники турбинные — 6 шт. | Индикатор 5 класса достиг конечного эталона. Вакуум-тест и тест Бови-Дика пройдены.",
					packagingType: "laminated_heat_sealed",
					temperatureCelsius: "134.0",
					pressureBar: "2.15",
					durationMin: 5,
					indicatorType: "class5_integrating",
					cycleMode: "B",
					passedIndicator: true,
					status: "passed",
					barcode: `DNT-STER-C001-${todayStr.replace(/-/g, "")}-A1B2`,
					expiresAt: expOneYear,
					operatorId: operatorUserId,
					timestamp: new Date(now.getTime() - 2 * 60 * 60 * 1000),
				},
				{
					organizationId,
					deviceName: "Автоклав 1 (класс B)",
					autoclaveId: "AC-01",
					cycleNumber: 2,
					itemsDescription: "Хирургические кассеты (элеваторы, щипцы, иглодержатели, распаторы) — 6 компл. | Партия хирургического блока допущена к приёму. Упаковка герметична.",
					packagingType: "kraft_self_adhesive",
					temperatureCelsius: "134.0",
					pressureBar: "2.15",
					durationMin: 5,
					indicatorType: "class5_integrating",
					cycleMode: "B",
					passedIndicator: true,
					status: "passed",
					barcode: `DNT-STER-C002-${todayStr.replace(/-/g, "")}-C3D4`,
					expiresAt: expTwentyDays,
					operatorId: operatorUserId,
					timestamp: new Date(now.getTime() - 1 * 60 * 60 * 1000),
				},
				{
					organizationId,
					deviceName: "Сухожар 1 (180 °C, 10 л)",
					autoclaveId: "DH-01",
					cycleNumber: 1,
					itemsDescription: "Эндодонтические боксы, боры твердосплавные и алмазные, гладилки — 12 уп. | Сухожаровой цикл 180 °C / 60 мин. Все 5 контрольных точек в норме.",
					packagingType: "kraft_self_adhesive",
					temperatureCelsius: "180.0",
					pressureBar: "0.00",
					durationMin: 60,
					indicatorType: "class4_multivariable",
					cycleMode: "dry_heat_180",
					passedIndicator: true,
					status: "passed",
					barcode: `DNT-STER-C001-${yesterdayStr.replace(/-/g, "")}-E5F6`,
					expiresAt: expTwentyDays,
					operatorId: operatorUserId,
					timestamp: yesterday,
				},
			])
			.onConflictDoNothing();
	}
}
