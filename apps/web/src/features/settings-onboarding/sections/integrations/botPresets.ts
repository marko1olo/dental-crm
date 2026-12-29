import type { TelegramBotPresetId } from "@dental/shared";

export type BotPresetId =
	| "solo_doctor"
	| "standard_clinic"
	| "premium"
	| "family"
	| "orthodontics";

export interface BotPresetButton {
	readonly label: string;
	readonly icon: string;
	readonly action: "book" | "price" | "doctors" | "directions" | "admin";
}

export interface BotPreset {
	readonly id: BotPresetId;
	readonly backendPresetId: TelegramBotPresetId;
	readonly category: "patient" | "admin" | "doctor";
	readonly title: string;
	readonly subtitle: string;
	readonly badge: string;
	readonly botDisplayName: string;
	readonly welcomeText: string;
	readonly reminder24hText: string;
	readonly reviewText: string;
	readonly buttons: readonly BotPresetButton[];
}

export const soloDoctorPreset: BotPreset = {
	id: "solo_doctor",
	backendPresetId: "solo_doctor",
	category: "doctor",
	title: "Личный кабинет врача",
	subtitle: "Удобный бот для частного приёма и 1–2 кресел",
	badge: "Соло",
	botDisplayName: "Личный приём",
	welcomeText:
		"Здравствуйте, {patient_name}. Это личный помощник записи к доктору. Выберите удобный день или отправьте вопрос.",
	reminder24hText:
		"Напоминаем о визите завтра в {time}. Адрес кабинета: {address}. Подтвердите, пожалуйста, визит.",
	reviewText:
		"Спасибо за доверие на приёме. Будем признательны за короткий отзыв о визите.",
	buttons: [
		{ label: "Выбрать время приёма", icon: "calendar", action: "book" },
		{ label: "Стоимость услуг", icon: "price", action: "price" },
		{ label: "Как добраться", icon: "map", action: "directions" },
		{ label: "Написать врачу", icon: "admin", action: "admin" },
	],
};

export const standardClinicPreset: BotPreset = {
	id: "standard_clinic",
	backendPresetId: "universal_clinic",
	category: "admin",
	title: "Стандартная клиника",
	subtitle: "Универсальный сценарий записи и подтверждения визитов",
	badge: "Рекомендуемый",
	botDisplayName: "Регистратура клиники",
	welcomeText:
		"Добро пожаловать в клинику «{clinic_name}». Здесь можно записаться на приём, уточнить время визита или связаться с администратором.",
	reminder24hText:
		"Ждём вас завтра в {time} к врачу {doctor_name}. Если планы изменились, предупредите нас заранее.",
	reviewText:
		"Благодарим за визит в клинику «{clinic_name}». Оцените, пожалуйста, качество приёма.",
	buttons: [
		{ label: "Записаться на приём", icon: "calendar", action: "book" },
		{ label: "Наши врачи", icon: "doctors", action: "doctors" },
		{ label: "Прейскурант", icon: "price", action: "price" },
		{ label: "Связаться с администратором", icon: "admin", action: "admin" },
	],
};

export const premiumPreset: BotPreset = {
	id: "premium",
	backendPresetId: "premium_implants",
	category: "admin",
	title: "Премиум-сопровождение",
	subtitle: "Персональный консьерж, планы лечения и кураторство",
	badge: "Премиум",
	botDisplayName: "Консьерж клиники",
	welcomeText:
		"Здравствуйте, {patient_name}. Ваш персональный координатор клиники «{clinic_name}» на связи. Подберём удобное время и подготовим документы.",
	reminder24hText:
		"Персональное напоминание: завтра в {time} вас ждёт врач {doctor_name}. Парковка у входа зарезервирована.",
	reviewText:
		"Мы ценим ваше мнение. Подскажите, насколько комфортно прошёл приём в «{clinic_name}».",
	buttons: [
		{ label: "Запись к куратору", icon: "calendar", action: "book" },
		{ label: "Специалисты", icon: "doctors", action: "doctors" },
		{ label: "Схема проезда", icon: "map", action: "directions" },
		{ label: "Личный координатор", icon: "admin", action: "admin" },
	],
};

export const familyPreset: BotPreset = {
	id: "family",
	backendPresetId: "family_pediatric",
	category: "patient",
	title: "Семейная стоматология",
	subtitle: "Забота о детях и взрослых, тёплый понятный тон",
	badge: "Семейный",
	botDisplayName: "Семейный кабинет",
	welcomeText:
		"Здравствуйте! Мы в клинике «{clinic_name}» бережно лечим взрослых и детей. Поможем выбрать время для всей семьи.",
	reminder24hText:
		"Напоминаем о завтрашнем визите в {time} к врачу {doctor_name}. Приходите за 10 минут до начала приёма.",
	reviewText:
		"Спасибо, что выбрали нашу семейную клинику. Будем рады вашему отзыву.",
	buttons: [
		{ label: "Записать ребёнка или взрослого", icon: "calendar", action: "book" },
		{ label: "Детские и взрослые врачи", icon: "doctors", action: "doctors" },
		{ label: "Цены", icon: "price", action: "price" },
		{ label: "Вопрос администратору", icon: "admin", action: "admin" },
	],
};

export const orthodonticsPreset: BotPreset = {
	id: "orthodontics",
	backendPresetId: "orthodontics",
	category: "patient",
	title: "Ортодонтия и имплантация",
	subtitle: "Контроль активаций, снимков и длительных планов",
	badge: "Ортодонтия",
	botDisplayName: "Координатор ортодонтии",
	welcomeText:
		"Здравствуйте, {patient_name}. Помощник ортодонтического отделения поможет перенести активацию или передать снимок врачу.",
	reminder24hText:
		"Напоминаем о контрольной активации завтра в {time} у врача {doctor_name}.",
	reviewText:
		"Спасибо за визит! Если появятся вопросы по уходу за аппаратом, напишите нам здесь.",
	buttons: [
		{ label: "Записаться на контроль", icon: "calendar", action: "book" },
		{ label: "План и этапы", icon: "price", action: "price" },
		{ label: "Адрес клиники", icon: "map", action: "directions" },
		{ label: "Написать куратору", icon: "admin", action: "admin" },
	],
};

export const CLINICAL_BOT_PRESETS: Readonly<Record<BotPresetId, BotPreset>> = {
	solo_doctor: soloDoctorPreset,
	standard_clinic: standardClinicPreset,
	premium: premiumPreset,
	family: familyPreset,
	orthodontics: orthodonticsPreset,
};
