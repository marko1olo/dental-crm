import { createDefaultChamberPoints, generateDigitalStampHash } from "../calculations.js";
import {
	STATUTORY_REGIMES,
	STATUTORY_STERILIZERS,
	type AutoclaveCycleRecord,
	type Form257CycleRecord,
} from "../types.js";

export function generateDayCycles(
	year: number,
	month: number,
	dayIdx: number,
	dateStr: string,
	operator: string,
	loadMultiplier: number,
	startCycleCounter: number,
): AutoclaveCycleRecord[] {
	const primarySterilizer = STATUTORY_STERILIZERS[0];
	const secondarySterilizer = STATUTORY_STERILIZERS[1];
	const regimeFast = STATUTORY_REGIMES[0];
	const regimePrion = STATUTORY_REGIMES[1];
	const regimeDelicate = STATUTORY_REGIMES[2];
	if (!primarySterilizer || !secondarySterilizer || !regimeFast || !regimePrion || !regimeDelicate) {
		throw new Error("STATUTORY_STERILIZERS and STATUTORY_REGIMES catalogs must be populated");
	}

	const pad2 = (n: number) => String(n).padStart(2, "0");
	const c1Packs = Math.round(16 * loadMultiplier);
	const c2Packs = Math.round(8 * loadMultiplier);
	const c3Packs = Math.round(12 * loadMultiplier);

	return [
		{
			id: `cyc-${year}${pad2(month)}-${startCycleCounter}`,
			date: dateStr,
			time: "08:30",
			cycleNumber: (dayIdx % 4) + 1,
			sterilizerId: primarySterilizer.id,
			sterilizerCode: primarySterilizer.code,
			sterilizerBrandModel: primarySterilizer.brandModel,
			regimeId: "steam_134_5min",
			regimeNameRu: regimeFast.nameRu,
			itemsDescriptionRu: "Терапевтические смотровые наборы (зеркала, зонды, гладилки), наконечники",
			packsCount: c1Packs,
			packagingType: "kraft_heat_sealed",
			actualTemperatureCelsius: +(134.4 + (dayIdx % 5) * 0.1).toFixed(1),
			actualPressureBar: +(2.14 + (dayIdx % 4) * 0.01).toFixed(2),
			actualExposureMinutes: 5.1,
			indicatorClass: "class5_integrating",
			indicatorTradeNameRu: "Интетест-В-134/5 (Внутренний)",
			chamberPoints: createDefaultChamberPoints("Интетест-В-134/5", true),
			areAllIndicatorsPassed: true,
			cycleStatus: "passed",
			failureReasons: [],
			operatorFullName: operator,
			operatorPosition: "Медсестра ЦСО",
			electronicSignatureHash: generateDigitalStampHash({ date: dateStr, cycleNumber: startCycleCounter, operatorFullName: operator }),
			notes: "Утренний цикл, тест Бови-Дика пройден",
			createdAt: `${dateStr}T08:30:00.000Z`,
		},
		{
			id: `cyc-${year}${pad2(month)}-${startCycleCounter + 1}`,
			date: dateStr,
			time: "11:30",
			cycleNumber: (dayIdx % 4) + 2,
			sterilizerId: primarySterilizer.id,
			sterilizerCode: primarySterilizer.code,
			sterilizerBrandModel: primarySterilizer.brandModel,
			regimeId: "steam_134_20min_prion",
			regimeNameRu: regimePrion.nameRu,
			itemsDescriptionRu: "Хирургический имплантологический набор (элеваторы, распаторы, кюреты)",
			packsCount: c2Packs,
			packagingType: "laminated_heat_sealed",
			actualTemperatureCelsius: +(134.5 + (dayIdx % 3) * 0.1).toFixed(1),
			actualPressureBar: 2.15,
			actualExposureMinutes: 20.4,
			indicatorClass: "class5_integrating",
			indicatorTradeNameRu: "Интетест-В-134/5 (Внутренний)",
			chamberPoints: createDefaultChamberPoints("Интетест-В-134/5", true),
			areAllIndicatorsPassed: true,
			cycleStatus: "passed",
			failureReasons: [],
			operatorFullName: operator,
			operatorPosition: "Медсестра ЦСО",
			electronicSignatureHash: generateDigitalStampHash({ date: dateStr, cycleNumber: startCycleCounter + 1, operatorFullName: operator }),
			notes: "Хирургический протокол, двойной барьерный шов",
			createdAt: `${dateStr}T11:30:00.000Z`,
		},
		{
			id: `cyc-${year}${pad2(month)}-${startCycleCounter + 2}`,
			date: dateStr,
			time: "15:15",
			cycleNumber: (dayIdx % 4) + 3,
			sterilizerId: secondarySterilizer.id,
			sterilizerCode: secondarySterilizer.code,
			sterilizerBrandModel: secondarySterilizer.brandModel,
			regimeId: "steam_121_20min",
			regimeNameRu: regimeDelicate.nameRu,
			itemsDescriptionRu: "Слепочные ложки металлические, ретракторы OptraGate, эндодонтические кассеты",
			packsCount: c3Packs,
			packagingType: "kraft_self_adhesive",
			actualTemperatureCelsius: 121.4,
			actualPressureBar: 1.15,
			actualExposureMinutes: 20.0,
			indicatorClass: "class4_multivariable",
			indicatorTradeNameRu: "Стеритест-В-121/20 (Многопеременный)",
			chamberPoints: createDefaultChamberPoints("Стеритест-В-121/20", true),
			areAllIndicatorsPassed: true,
			cycleStatus: "passed",
			failureReasons: [],
			operatorFullName: operator,
			operatorPosition: "Медсестра стерилизационной",
			electronicSignatureHash: generateDigitalStampHash({ date: dateStr, cycleNumber: startCycleCounter + 2, operatorFullName: operator }),
			notes: "Деликатный режим полимеров",
			createdAt: `${dateStr}T15:15:00.000Z`,
		},
	];
}
