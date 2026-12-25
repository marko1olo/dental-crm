/**
 * packages/shared/src/sanpin/shiftAutopilot/secondaryLogsShiftGenerator.ts
 * Генераторы вторичных журналов: кварцевание ламп, уборки, дезсредства, термометрия, отходы.
 * Мандат 8b: строго <= 120 строк.
 */

import {
	calculateRequiredConcentrateForVolume,
	type BactericidalSessionRecord,
	type DisinfectantJournalRecord,
	type GeneralCleaningJournalRecord,
} from "../sanpinRegistryEngine.js";
import type {
	ShiftAutopilotBactericidalDeviceConfig,
	ShiftAutopilotTemperatureEquipmentConfig,
	ShiftAutopilotTemperatureRecord,
	ShiftAutopilotWasteRecord,
} from "./types.js";

export function generateShiftBactericidalSessions(
	date: string,
	operatorFullName: string,
	devices?: readonly ShiftAutopilotBactericidalDeviceConfig[],
): BactericidalSessionRecord[] {
	const firstDevice = devices?.[0];
	const secondDevice = devices?.[1];
	const firstCumulative = firstDevice?.cumulativeHoursBeforeSession !== undefined
		? firstDevice.cumulativeHoursBeforeSession + 0.5
		: 0.5;
	const secondCumulative = secondDevice?.cumulativeHoursBeforeSession !== undefined
		? secondDevice.cumulativeHoursBeforeSession + 0.5
		: 0.5;
	return [
		{
			id: `bac-${date}-01`,
			equipmentId: firstDevice?.equipmentId?.trim() || "BAC-01",
			roomName: firstDevice?.roomName?.trim() || "Кабинет №1 (Терапевтическая стоматология)",
			deviceBrand: firstDevice?.deviceBrand?.trim() || "",
			date,
			sessionStartTime: "08:00",
			sessionEndTime: "08:30",
			durationMinutes: 30,
			durationHours: 0.5,
			operatingMode: "pre_op_preparation",
			cumulativeHoursAfterSession: firstCumulative,
			operatorStaffFullName: operatorFullName,
			notes: "Предсменная подготовка воздуха (норма).",
		},
		{
			id: `bac-${date}-02`,
			equipmentId: secondDevice?.equipmentId?.trim() || "BAC-02",
			roomName: secondDevice?.roomName?.trim() || "Кабинет №2 (Хирургическая стоматология / Имплантация)",
			deviceBrand: secondDevice?.deviceBrand?.trim() || "",
			date,
			sessionStartTime: "14:00",
			sessionEndTime: "14:30",
			durationMinutes: 30,
			durationHours: 0.5,
			operatingMode: "post_cleaning",
			cumulativeHoursAfterSession: secondCumulative,
			operatorStaffFullName: operatorFullName,
			notes: "Заключительное УФ-обеззараживание после уборки (норма).",
		},
	];
}

export function generateShiftCleaningRecords(
	date: string,
	operatorFullName: string,
	inspectorFullName: string,
): GeneralCleaningJournalRecord[] {
	return [
		{
			id: `clean-${date}-01`,
			roomType: "surgical",
			roomName: "Хирургический кабинет №2",
			scheduledDate: date,
			actualDateTime: `${date}T08:00:00Z`,
			treatedAreaM2: 28.5,
			disinfectantName: "Аламинол 1.5%",
			activeIngredient: "Алкилдиметилбензиламмоний хлорид (ЧАС) + Глутаровый альдегид",
			solutionConcentrationPercent: 1.5,
			applicationMethodRu: "Двукратное протирание поверхностей",
			exposureTimeMinutes: 60,
			uvIrradiationMinutes: 60,
			ventilationMinutes: 15,
			operatorStaffFullName: operatorFullName,
			inspectorStaffFullName: inspectorFullName,
			isInspectorVerified: true,
			status: "verified_by_inspector",
			notes: "Регламентная санитарная обработка поверхностей кабинета и стоматологической установки.",
		},
	];
}

export function generateShiftDisinfectantRecords(date: string, operatorFullName: string): DisinfectantJournalRecord[] {
	const disMath = calculateRequiredConcentrateForVolume(10, 1.5);
	return [
		{
			id: `dis-${date}-01`,
			timestamp: `${date}T08:00:00Z`,
			operationType: "consumption",
			tradeName: "Аламинол (концентрат)",
			amount: disMath.concentrateLiters,
			unit: "л",
			invoiceOrObjectInfo: "Приготовление 10 л рабочего раствора 1.5% для генеральной уборки",
			batchOrExpirationDate: "ПАРТ-2026/08",
			solutionPreparedLiters: 10.0,
			concentrationPercent: 1.5,
			isConcentrationNormal: true,
			resultingStockBalance: 8.5,
			operatorStaffFullName: operatorFullName,
			notes: `Срок годности рабочего раствора — 10 суток. Дезиконт-Аламинол норма 1.5%. ${disMath.formulaRu}`,
		},
	];
}

export function generateShiftTemperatureRecords(
	date: string,
	operatorFullName: string,
	equipment?: ShiftAutopilotTemperatureEquipmentConfig,
): ShiftAutopilotTemperatureRecord[] {
	const equipmentName = equipment?.equipmentName?.trim() || "Фармацевтический холодильник";
	const location = equipment?.location?.trim() || "Центральное стерилизационное отделение (ЦСО)";
	const meterDeviceName = equipment?.meterDeviceName?.trim() || "Термометр медицинский";
	const meterSerialNumber = equipment?.meterSerialNumber?.trim() || "";
	return [
		{
			id: `temp-${date}-01`,
			measurementDate: date,
			measurementPeriod: "morning",
			equipmentName,
			location,
			meterDeviceName,
			meterSerialNumber,
			temperatureCelsius: 4.2,
			relativeHumidityPercent: 55,
			targetTempMinCelsius: 2.0,
			targetTempMaxCelsius: 8.0,
			isWithinNorm: true,
			operatorStaffFullName: operatorFullName,
		},
		{
			id: `temp-${date}-02`,
			measurementDate: date,
			measurementPeriod: "evening",
			equipmentName,
			location,
			meterDeviceName,
			meterSerialNumber,
			temperatureCelsius: 4.5,
			relativeHumidityPercent: 54,
			targetTempMinCelsius: 2.0,
			targetTempMaxCelsius: 8.0,
			isWithinNorm: true,
			operatorStaffFullName: operatorFullName,
		},
	];
}

export function generateShiftWasteRecords(date: string, operatorFullName: string): ShiftAutopilotWasteRecord[] {
	return [
		{
			id: `waste-${date}-01`,
			date: `${date}T17:00:00Z`,
			wasteClass: "class_B",
			wasteDescription: "Отработанные инъекционные карпульные иглы 30G/27G, карпулы анестетиков, лезвия скальпелей",
			packageType: "yellow_sharps_container",
			packageCount: 1,
			weightKg: 1.25,
			disinfectionMethod: "chemical_soaking",
			disinfectantUsed: "Бриллиант Классик 2.0%",
			responsibleStaffFullName: operatorFullName,
		},
	];
}
