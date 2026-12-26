import type {
	AutoclaveRegimeConfig,
	CabinetOption,
} from "./types.js";

export const STATUTORY_CLINIC_CABINETS: readonly CabinetOption[] = [
	{
		id: "cabinet_1",
		nameRu: "Кабинет терапевтической стоматологии №1",
		shortName: "Кабинет 1",
		volumeM3: 45.0,
		defaultDoctor: "",
	},
	{
		id: "cabinet_2",
		nameRu: "Кабинет ортопедии и хирургии №2",
		shortName: "Кабинет 2",
		volumeM3: 50.0,
		defaultDoctor: "",
	},
	{
		id: "cabinet_3",
		nameRu: "Кабинет детской стоматологии и ортодонтии №3",
		shortName: "Кабинет 3",
		volumeM3: 42.0,
		defaultDoctor: "",
	},
	{
		id: "sterilization_room",
		nameRu: "Стерилизационная",
		shortName: "Стерилизационная",
		volumeM3: 35.0,
		defaultDoctor: "",
	},
];

export const AUTOCLAVE_REGIME_PRESETS: readonly AutoclaveRegimeConfig[] = [
	{
		id: "steam_134_5min",
		nameRu: "134 °C / 5 мин / 2,15 бар — Скоростной класс B",
		temperatureCelsius: 134.0,
		pressureBar: 2.15,
		durationMinutes: 5,
		indicatorClass: "Класс 5",
		indicatorNameRu: "Индикатор 5 класса",
	},
	{
		id: "steam_134_20min",
		nameRu: "134 °C / 20 мин / 2,15 бар — Хирургический усиленный",
		temperatureCelsius: 134.0,
		pressureBar: 2.15,
		durationMinutes: 20,
		indicatorClass: "Класс 5",
		indicatorNameRu: "Индикатор 5 класса",
	},
	{
		id: "steam_121_20min",
		nameRu: "121 °C / 20 мин / 1,15 бар — Щадящий",
		temperatureCelsius: 121.0,
		pressureBar: 1.15,
		durationMinutes: 20,
		indicatorClass: "Класс 5",
		indicatorNameRu: "Индикатор 5 класса",
	},
	{
		id: "dry_heat_180_60min",
		nameRu: "180 °C / 60 мин — Воздушный сухожаровой",
		temperatureCelsius: 180.0,
		pressureBar: 0.0,
		durationMinutes: 60,
		indicatorClass: "Класс 4",
		indicatorNameRu: "Индикатор 4 класса",
	},
];
