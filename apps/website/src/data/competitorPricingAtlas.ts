import {
	type Kopecks,
	kopecksAdd,
	kopecksSub,
	multiplyKopecks,
	rublesToKopecks,
	toExactKopecks,
} from "../lib/money";
import { calculateTariffQuote } from "./tariffsConfig";

export type TcoCompetitorSlug = "ident" | "dentalpro" | "renovatio" | "stomx" | "1c";

export const COMPETITOR_PRICING_SNAPSHOT_DATE = "декабрь 2026";
export const COMPETITOR_PRICING_DISCLAIMER =
	"Ориентиры цен конкурентов приведены по открытым прайсам поставщиков на декабрь 2026 года и служат ориентиром. Актуальные условия, акции и скидки уточняйте у выбранного поставщика.";

export interface CompetitorTcoInput {
	readonly vendor: TcoCompetitorSlug;
	readonly chairsCount: number;
	readonly horizonYears: 1 | 3;
	readonly includeImaging: boolean;
	readonly includePatientApp: boolean;
	readonly includeVoiceAi: boolean;
}

export interface CompetitorTcoBreakdown {
	readonly vendor: TcoCompetitorSlug;
	readonly vendorName: string;
	readonly chairsCount: number;
	readonly horizonYears: 1 | 3;
	readonly competitorBaseTotalKopecks: Kopecks;
	readonly competitorAddonsTotalKopecks: Kopecks;
	readonly competitorOnboardingKopecks: Kopecks;
	readonly competitorTotalKopecks: Kopecks;
	readonly denteTariffName: string;
	readonly denteTotalKopecks: Kopecks;
	readonly savingsKopecks: Kopecks;
	readonly competitorCaveat: string;
}

export interface ComparisonAxisRow {
	readonly axis: string;
	readonly competitor: string;
	readonly dente: string;
	readonly highlight?: boolean | undefined;
}

export interface ReconciliationActRow {
	readonly metric: string;
	readonly sourceValue: string;
	readonly denteValue: string;
	readonly delta: string;
}

export interface CompetitorComparisonSpec {
	readonly slug: TcoCompetitorSlug;
	readonly routePath: `/vs-${TcoCompetitorSlug}`;
	readonly migrationHref: `/pereezd-s-${TcoCompetitorSlug}`;
	readonly vendorName: string;
	readonly shortLabel: string;
	readonly title: string;
	readonly metaDescription: string;
	readonly heroVerdict: string;
	readonly snapshotCaveat: string;
	readonly strengthsTitle: string;
	readonly competitorStrengths: readonly string[];
	readonly whySwitchToDente: readonly string[];
	readonly axes: readonly ComparisonAxisRow[];
	readonly reconciliationSampleTitle: string;
	readonly reconciliationRows: readonly ReconciliationActRow[];
}

export const TCO_COMPETITOR_OPTIONS: readonly {
	readonly slug: TcoCompetitorSlug;
	readonly label: string;
	readonly shortNote: string;
}[] = [
	{ slug: "ident", label: "IDENT", shortNote: "Локальная Windows-МИС + модули" },
	{ slug: "dentalpro", label: "DentalPRO", shortNote: "Облачная МИС по ступеням кресел" },
	{ slug: "renovatio", label: "Renovatio", shortNote: "Оплата за каждого врача" },
	{ slug: "stomx", label: "StomX", shortNote: "Облачная CRM для стоматологии" },
	{ slug: "1c", label: "1С:Стоматология", shortNote: "Коробка, лицензии р.м. и ИТС" },
] as const;

function clampChairs(chairsCount: number): number {
	return Math.max(1, Math.min(20, Math.round(Number.isFinite(chairsCount) ? chairsCount : 3)));
}

/**
 * Динамический ориентир годовой стоимости типичной модульной связки (база + допсервисы),
 * масштабируемый по числу кресел (1..20). Исключает плоскую константу 652 960 ₽ на 1 кресле.
 */
export function estimateTypicalMarketAnnualKopecks(chairsCount: number): Kopecks {
	const chairs = clampChairs(chairsCount);
	if (chairs === 1) {
		// 1 кресло (соло): базовая облачная МИС ~8 900 ₽/мес + базовые уведомления/снимки ~1 600 ₽/мес
		return multiplyKopecks(rublesToKopecks(10_500), 12);
	}
	if (chairs === 2) {
		// 2 кресла: ~11 500 ₽/мес база + ~4 500 ₽/мес допсервисы
		return multiplyKopecks(rublesToKopecks(16_000), 12);
	}
	if (chairs <= 4) {
		// 3–4 кресла: ступень Gold (~17 500 ₽/мес) + модули (~8 500 ₽/мес)
		return multiplyKopecks(rublesToKopecks(26_000 + (chairs - 3) * 3_500), 12);
	}
	if (chairs <= 10) {
		// 5–10 кресел: ступень Platinum (~27 400 ₽/мес) + снимки/приложение (~12 000 ₽/мес)
		return multiplyKopecks(rublesToKopecks(39_400 + (chairs - 5) * 3_200), 12);
	}
	// Сеть 11–20 кресел
	return multiplyKopecks(rublesToKopecks(55_400 + (chairs - 10) * 3_500), 12);
}

/**
 * Честный расчёт стоимости владения (TCO) за 1 или 3 года в целых копейках
 * по открытым прайсам поставщиков на декабрь 2026 года (38-ФЗ compliant).
 */
export function calculateCompetitorTco(input: CompetitorTcoInput): CompetitorTcoBreakdown {
	const chairs = clampChairs(input.chairsCount);
	const months = input.horizonYears * 12;

	let monthlyBaseRub = 0;
	let monthlyAddonsRub = 0;
	let onboardingOnceRub = 0;
	let vendorName = "";
	let competitorCaveat = "";

	if (input.vendor === "ident") {
		vendorName = "IDENT";
		monthlyBaseRub = chairs <= 2 ? 5_500 : chairs <= 4 ? 7_500 : 7_500 + (chairs - 4) * 2_200;
		if (input.includeImaging) monthlyAddonsRub += chairs <= 2 ? 2_500 : 5_000;
		if (input.includePatientApp) monthlyAddonsRub += chairs <= 2 ? 4_000 : 8_000;
		if (input.includeVoiceAi) monthlyAddonsRub += chairs <= 2 ? 2_000 : 4_000;
		onboardingOnceRub = chairs <= 2 ? 15_000 : 30_000;
		competitorCaveat =
			"Ориентир для локальной сборки IDENT (декабрь 2026): итог зависит от выбранного конструктора модулей, числа подключённых рабочих мест и условий договора.";
	} else if (input.vendor === "dentalpro") {
		vendorName = "DentalPRO";
		monthlyBaseRub =
			chairs <= 2
				? 8_892
				: chairs <= 4
				? 17_580
				: 27_380 + Math.max(0, chairs - 8) * 2_500;
		// При 1–2 креслах учитываем пропорциональную опцию, а на клинике 3+ — открытые модули анализа снимков/приложения
		if (input.includeImaging) monthlyAddonsRub += chairs <= 2 ? 4_500 : 17_000;
		if (input.includePatientApp) monthlyAddonsRub += chairs <= 2 ? 5_000 : 10_000;
		if (input.includeVoiceAi) monthlyAddonsRub += chairs <= 2 ? 2_500 : 5_500;
		// Честная оговорка 38-ФЗ: 40 000 ₽ внедрение при оплате менее 6 мес.; при годовом контракте принимаем 0 ₽ внедрения
		onboardingOnceRub = 0;
		competitorCaveat =
			"По открытым тарифам DentalPRO (Silver 1–2, Gold 3–4, Platinum 5+ кресел, декабрь 2026). При предоплате от 6 мес. внедрение обычно включено (0 ₽); при помесячном старте пакет внедрения составляет до 40 000 ₽.";
	} else if (input.vendor === "renovatio") {
		vendorName = "Renovatio";
		// Оплата за врача: на 1 кресло посменно обычно приходится 1–2 врача (для 1 кресла соло считаем 1 врача; для 2+ кресел ~1.6 врача на кресло)
		const estimatedDoctors = chairs === 1 ? 1 : Math.max(chairs, Math.round(chairs * 1.6));
		monthlyBaseRub = estimatedDoctors * 1_250;
		if (input.includeImaging) monthlyAddonsRub += chairs <= 2 ? 3_500 : 7_500;
		if (input.includePatientApp) monthlyAddonsRub += chairs <= 2 ? 4_000 : 8_000;
		if (input.includeVoiceAi) monthlyAddonsRub += chairs <= 2 ? 2_000 : 4_500;
		onboardingOnceRub = 0;
		competitorCaveat =
			"По публичной модели Renovatio от 1 090–1 250 ₽/мес за врача (администраторы бесплатно, декабрь 2026). Для 2+ кресел взята типовая сменность ~1,6 врача на кресло; коробочная установка рассчитывается отдельно.";
	} else if (input.vendor === "stomx") {
		vendorName = "StomX";
		monthlyBaseRub = chairs <= 3 ? 4_500 : chairs <= 6 ? 6_700 : 8_000;
		if (input.includeImaging) monthlyAddonsRub += chairs <= 2 ? 3_000 : 6_500;
		if (input.includePatientApp) monthlyAddonsRub += chairs <= 2 ? 4_500 : 9_000;
		if (input.includeVoiceAi) monthlyAddonsRub += chairs <= 2 ? 1_500 : 3_000;
		onboardingOnceRub = 0;
		competitorCaveat =
			"Ориентир по открытой сетке StomX (декабрь 2026: 4 500–8 000 ₽/мес за клинику, есть бесплатный базовый старт). Стоимость внешних сервисов снимков и мобильного приложения указана справочно.";
	} else {
		vendorName = "1С:Медицина. Стоматология";
		// Коробка 51 600 ₽ + клиентские лицензии на (chairs + 1) рабочих мест (~11 100 ₽/р.м.) в 1-й год + ИТС/сопровождение франчайзи
		const workstations = chairs + 1;
		onboardingOnceRub = 51_600 + workstations * 11_100;
		monthlyBaseRub = chairs <= 2 ? 6_500 : chairs <= 5 ? 11_000 : 16_000;
		if (input.includeImaging) monthlyAddonsRub += chairs <= 2 ? 3_000 : 7_000;
		if (input.includePatientApp) monthlyAddonsRub += chairs <= 2 ? 5_000 : 10_000;
		if (input.includeVoiceAi) monthlyAddonsRub += chairs <= 2 ? 2_500 : 5_000;
		competitorCaveat =
			"Ориентир для коробочной 1С:Медицина. Стоматология (декабрь 2026: коробка ~51 600 ₽, клиентские лицензии по числу рабочих мест и ежемесячное сопровождение ИТС / часов франчайзи).";
	}

	const competitorBaseTotalKopecks = multiplyKopecks(rublesToKopecks(monthlyBaseRub), months);
	const competitorAddonsTotalKopecks = multiplyKopecks(rublesToKopecks(monthlyAddonsRub), months);
	const competitorOnboardingKopecks = rublesToKopecks(onboardingOnceRub);
	const competitorTotalKopecks = kopecksAdd(
		kopecksAdd(competitorBaseTotalKopecks, competitorAddonsTotalKopecks),
		competitorOnboardingKopecks,
	);

	const denteTariffCode =
		chairs <= 3 ? "solo_1_3" : chairs <= 10 ? "clinic_pro" : "network_enterprise";
	const denteOneYearQuote = calculateTariffQuote({
		tariffCode: denteTariffCode,
		chairsCount: chairs,
		periodMonths: 12,
	});
	const denteTotalKopecks = multiplyKopecks(denteOneYearQuote.totalPayableKopecks, input.horizonYears);
	const savingsKopecks =
		competitorTotalKopecks > denteTotalKopecks
			? kopecksSub(competitorTotalKopecks, denteTotalKopecks)
			: toExactKopecks(0);

	const denteTariffName =
		denteTariffCode === "solo_1_3"
			? "Личная практика"
			: denteTariffCode === "clinic_pro"
			? "Клиника Про"
			: "Клиника или сеть";

	return {
		vendor: input.vendor,
		vendorName,
		chairsCount: chairs,
		horizonYears: input.horizonYears,
		competitorBaseTotalKopecks,
		competitorAddonsTotalKopecks,
		competitorOnboardingKopecks,
		competitorTotalKopecks,
		denteTariffName,
		denteTotalKopecks,
		savingsKopecks,
		competitorCaveat,
	};
}

export const SAMPLE_RECONCILIATION_ACT_ROWS: readonly ReconciliationActRow[] = [
	{
		metric: "Карточки пациентов в базе",
		sourceValue: "4 820",
		denteValue: "4 820",
		delta: "0",
	},
	{
		metric: "Остатки авансов и депозитов",
		sourceValue: "612 400,00 ₽",
		denteValue: "612 400,00 ₽",
		delta: "0,00 ₽",
	},
	{
		metric: "Открытые долги пациентов",
		sourceValue: "184 900,00 ₽",
		denteValue: "184 900,00 ₽",
		delta: "0,00 ₽",
	},
	{
		metric: "Записи на ближайшие 30 дней",
		sourceValue: "318",
		denteValue: "318",
		delta: "0",
	},
	{
		metric: "Повторные чеки на старые авансы",
		sourceValue: "Риск дубля",
		denteValue: "Учтены без повторного чека",
		delta: "0 чеков",
	},
] as const;

export const COMPETITOR_COMPARISONS: readonly CompetitorComparisonSpec[] = [
	{
		slug: "ident",
		routePath: "/vs-ident",
		migrationHref: "/pereezd-s-ident",
		vendorName: "IDENT",
		shortLabel: "DENTE vs IDENT",
		title: "Сравнение DENTE CRM и IDENT для стоматологии (декабрь 2026)",
		metaDescription:
			"Честное сравнение DENTE CRM и IDENT по 10 критериям: локальная работа, macOS и планшеты, 1–3 кресла, КЛКТ, голосовая карта, цены и акт сверки переноса.",
		heroVerdict:
			"IDENT — сильный локальный стандарт для системных Windows-клиник. DENTE выбирают, когда нужен единый быстрый интерфейс на Windows, macOS и планшетах, режим для 1–3 кресел без администратора, встроенный 3D КЛКТ, голосовой ввод карты и открытая цена без звонка менеджеру.",
		snapshotCaveat:
			"Сравнение подготовлено по публичной документации и открытым условиям IDENT на декабрь 2026 года.",
		strengthsTitle: "В чём IDENT действительно силён (кому лучше остаться на нём)",
		competitorStrengths: [
			"Более 15 лет на рынке РФ и тысячи внедрений в системных клиниках на 5–20 кресел с отлаженными регламентами.",
			"Прямая нативная интеграция «Авторентген» с более чем 25 моделями визиографов на Windows без ручной настройки папок.",
			"Глубоко отработанный управленческий контроль для клиник, чьи администраторы и главврач уже годами привыкли к горячим клавишам IDENT.",
		],
		whySwitchToDente: [
			"Открытый вход в живую CRM сразу в браузере без заявки менеджеру, сканов паспорта на почту и установки на Windows.",
			"Работает на Windows, macOS, планшетах у кресла и смартфонах — при этом сохраняет локальную работу при обрыве интернета.",
			"Полноценный режим «Соло» для 1–3 кресел без обязательного администратора и без лишних корпоративных отчётов.",
			"Встроенный 3D КЛКТ Darkroom, голосовой черновик дневника и веб-приложение (PWA) клиники для пациентов за 0 ₽.",
		],
		axes: [
			{
				axis: "Проверка до оплаты",
				competitor: "Заявка менеджеру, презентация и установка на Windows",
				dente: "Живое демо в браузере без телефона и карты прямо сейчас",
				highlight: true,
			},
			{
				axis: "Операционные системы",
				competitor: "Преимущественно Windows-клиенты в локальной сети",
				dente: "Windows, macOS, браузер, планшет у кресла, Android-приложение",
				highlight: true,
			},
			{
				axis: "Работа без интернета",
				competitor: "Да, локальный сервер в клинике",
				dente: "Да, локальный сервер в клинике или гибридный режим",
			},
			{
				axis: "Кабинет на 1–3 кресла без админа",
				competitor: "Ориентирован на системные клиники со стойкой ресепшена",
				dente: "Выделенный соло-режим: лишние роли и воронки скрыты",
				highlight: true,
			},
			{
				axis: "Просмотр 3D КЛКТ и ОПТГ",
				competitor: "Сильный «Авторентген» визиографов + внешние просмотрщики",
				dente: "Встроенный тёмный 3D КЛКТ Darkroom + автоподхват папок снимков (Vatech, Planmeca, Sirona, RVG)",
			},
			{
				axis: "Голосовая диктовка медкарты",
				competitor: "Быстрые текстовые шаблоны осмотра",
				dente: "Голосовой черновик дневника и сметы прямо у кресла (утверждает врач)",
				highlight: true,
			},
			{
				axis: "Веб-приложение (PWA) клиники",
				competitor: "Отдельные интеграции или внешние решения",
				dente: "Встроено в базовый тариф за 0 ₽ с вашим названием и цветом (без App Store и Google Play)",
				highlight: true,
			},
			{
				axis: "Расчёт зарплаты врачей",
				competitor: "Сильный расчёт с вычетом материалов и лаборатории",
				dente: "Полный паритет: 3 модели скидок, вычет ЗТЛ, аренда кресла, перенос долга",
			},
			{
				axis: "Открытость цены и покупка",
				competitor: "Конструктор через отдел продаж, договор по почте",
				dente: "Открытый прайс от 2 465 ₽/мес, счёт по ИНН или СБП за 2 минуты",
				highlight: true,
			},
			{
				axis: "Выгрузка своей базы",
				competitor: "Зависит от регламентов и форматов локальной БД",
				dente: "Открытая база + выгрузка карт, прайса и реестров без выкупа",
			},
		],
		reconciliationSampleTitle: "Пример Акта сверки переноса из IDENT (иллюстративный образец)",
		reconciliationRows: SAMPLE_RECONCILIATION_ACT_ROWS,
	},
	{
		slug: "dentalpro",
		routePath: "/vs-dentalpro",
		migrationHref: "/pereezd-s-dentalpro",
		vendorName: "DentalPRO",
		shortLabel: "DENTE vs DentalPRO",
		title: "Сравнение DENTE CRM и DentalPRO для стоматологии (декабрь 2026)",
		metaDescription:
			"Честное сравнение DENTE CRM и DentalPRO: цены по креслам, офлайн-режим, внедрение, модули снимков и звонков, 3-летний TCO и акт сверки переноса.",
		heroVerdict:
			"DentalPRO — яркая облачная платформа с экосистемой мобильных приложений и партнёрских ИИ-модулей. DENTE выбирают клиники, которым нужна работа без интернета, предсказуемая цена без платных модулей и помесячная свобода без жёстких предоплат.",
		snapshotCaveat:
			"Сравнение основано на открытых тарифах DentalPRO (Silver/Gold/Platinum) и публичных условиях на декабрь 2026 года.",
		strengthsTitle: "В чём DentalPRO действительно силён (кому лучше остаться на нём)",
		competitorStrengths: [
			"Развитая экосистема из отдельных мобильных приложений для 4 ролей и интеграция с внешним Diagnocat 2.0.",
			"Сильная визуальная презентация комплексных планов и готовые сценарии для крупных маркетинговых клиник.",
			"При предоплате от 6 месяцев пакет внедрения часто предоставляется бесплатно в рамках акции.",
		],
		whySwitchToDente: [
			"Клиника продолжает вести приём, карты и кассу при обрыве интернета — облачный сбой не останавливает стойку.",
			"Цена в 2–4 раза ниже на 3–10 креслах: просмотр КЛКТ, голосовой ввод и кабинет пациента входят в базовый тариф за 0 ₽.",
			"Нет зависимости от длинных невозвратных предоплат — можно платить помесячно или со скидкой 15% за год.",
			"Лёгкий интерфейс работает даже на компьютерах регистратуры с 4 ГБ оперативной памяти без замены парка ПК.",
		],
		axes: [
			{
				axis: "Работа при обрыве интернета",
				competitor: "Только облако: при падении связи работа в системе встаёт",
				dente: "Локальный сервер в клинике или гибридный режим без простоев",
				highlight: true,
			},
			{
				axis: "Стоимость на 3–5 кресел",
				competitor: "Ступени Gold (~17 580 ₽) и Platinum (~27 380 ₽/мес) + модули",
				dente: "6 715 ₽/мес за год (7 900 ₽ помесячно) до 5 кресел включительно",
				highlight: true,
			},
			{
				axis: "Запуск и внедрение",
				competitor: "До 40 000 ₽ при оплате менее 6 мес. (0 ₽ по акции от 6 мес.)",
				dente: "0 ₽ при любом периоде оплаты, перенос базы за 1–2 дня со сверкой",
				highlight: true,
			},
			{
				axis: "Снимки КЛКТ и ОПТГ",
				competitor: "Интеграция Diagnocat и модули анализа за отдельную плату",
				dente: "Встроенный 3D КЛКТ Darkroom + автоподхват папок снимков за 0 ₽",
				highlight: true,
			},
			{
				axis: "Голосовое заполнение карты",
				competitor: "Модуль DentalBOT в составе расширенной экосистемы",
				dente: "Голосовой черновик дневника встроен в базовый тариф",
			},
			{
				axis: "Веб-приложение (PWA) пациента",
				competitor: "Дополнительный модуль / пакет брендирования",
				dente: "Веб-приложение (PWA) под названием вашей клиники включено за 0 ₽ (без App Store и Google Play)",
				highlight: true,
			},
			{
				axis: "Демонстрация до оплаты",
				competitor: "Заявка на звонок и презентацию менеджера",
				dente: "Мгновенная живая CRM в браузере без телефона и почты",
				highlight: true,
			},
			{
				axis: "Требования к компьютерам",
				competitor: "Нагруженный облачный интерфейс требует бодрые ПК",
				dente: "Облегчённый режим для 4 ГБ ОЗУ и обычного диска",
			},
			{
				axis: "Владение базой данных",
				competitor: "База хранится на серверах вендора",
				dente: "Открытая база в клинике + полная выгрузка в любой момент",
				highlight: true,
			},
			{
				axis: "Условия оплаты и отказа",
				competitor: "Выгоднее длинные предоплаты; в отзывах жалуются на возврат",
				dente: "Честная помесячная оплата или возврат за полные неиспользованные месяцы",
			},
		],
		reconciliationSampleTitle: "Пример Акта сверки переноса из DentalPRO (иллюстративный образец)",
		reconciliationRows: SAMPLE_RECONCILIATION_ACT_ROWS,
	},
	{
		slug: "renovatio",
		routePath: "/vs-renovatio",
		migrationHref: "/pereezd-s-renovatio",
		vendorName: "Renovatio",
		shortLabel: "DENTE vs Renovatio",
		title: "Сравнение DENTE CRM и Renovatio для стоматологии (декабрь 2026)",
		metaDescription:
			"Честное сравнение DENTE CRM и Renovatio: модель оплаты за врача против цены за клинику, 2.5D-формула, встроенный 3D КЛКТ, офлайн-режим и переезд.",
		heroVerdict:
			"Renovatio — сильная многопрофильная МИС с выгодным входом при малом числе врачей. DENTE выигрывает в чистой стоматологии: 2.5D-формула Wheeler, встроенный 3D КЛКТ Darkroom, голосовой ввод и оплата за кресла (а не за каждого сменного врача).",
		snapshotCaveat:
			"Сравнение подготовлено по открытым условиям Renovatio (от 1 090–1 250 ₽/мес за врача) на декабрь 2026 года.",
		strengthsTitle: "В чём Renovatio действительно силён (кому лучше остаться на нём)",
		competitorStrengths: [
			"Универсальная многопрофильная МИС в реестре ПО РФ — удобно, если кроме стоматологии у вас есть терапия, УЗИ, анализы и 30+ интеграций с медлабораториями.",
			"Администраторы и руководители не тарифицируются отдельно — при 1–2 врачах базовый чек очень низкий.",
			"Зрелая интеграция с телефонией и многопрофильными протоколами приёма.",
		],
		whySwitchToDente: [
			"Заточена под стоматологию с нуля: 2.5D анатомическая зубная формула Wheeler, 3-тарифные сметы и встроенный 3D КЛКТ Darkroom.",
			"Оплата за кресла, а не за каждого сменного врача: при 3 креслах и 6 врачах-совместителях цена не удваивается.",
			"Готовый локальный офлайн-режим на сервере клиники в базовом тарифе — не нужно заказывать дорогую индивидуальную коробку по ТЗ.",
			"Голосовой черновик дневника у кресла и фирменный кабинет пациента без платных доработок.",
		],
		axes: [
			{
				axis: "Специализация",
				competitor: "Универсальная многопрофильная МИС",
				dente: "100% специализация на стоматологии (терапия, хирургия, ортопедия, ортодонтия)",
				highlight: true,
			},
			{
				axis: "Модель тарификации",
				competitor: "За каждого активного врача (от 1 090–1 250 ₽/мес)",
				dente: "За клинику/кресла — врачи-совместители и ассистенты не удваивают чек",
				highlight: true,
			},
			{
				axis: "Зубная формула",
				competitor: "Базовая плоская схема в составе универсальной ЭМК",
				dente: "2.5D анатомическая формула Wheeler (взрослый, сменный, молочный прикус)",
				highlight: true,
			},
			{
				axis: "3D КЛКТ и ОПТГ",
				competitor: "Хранение файлов снимков в карте",
				dente: "Встроенный 3D КЛКТ Darkroom + автоподхват папок томографов",
				highlight: true,
			},
			{
				axis: "Локальная работа без сети",
				competitor: "Коробочная версия по индивидуальному ТЗ",
				dente: "Локальный и гибридный режим входит в стандартную поставку",
				highlight: true,
			},
			{
				axis: "Голосовая диктовка карты",
				competitor: "Стандартные текстовые шаблоны",
				dente: "Голосовой ввод дневника и сметы прямо у кресла",
			},
			{
				axis: "Сметы для пациента",
				competitor: "Классический план лечения и прайс",
				dente: "Сравнение 3 вариантов (Эконом / Оптимум / Премиум) на одном экране",
			},
			{
				axis: "ЕГИСЗ (РЭМД) и маркировка",
				competitor: "Поддерживается (сильная сторона многопрофильной МИС)",
				dente: "Контуры обмена: ЕГИСЗ (РЭМД), Честный ЗНАК, онлайн-кассы и ДМС (по готовности подключения)",
			},
			{
				axis: "Демо до оплаты",
				competitor: "Пробный период по заявке",
				dente: "Мгновенная живая CRM в браузере без телефона и регистрации",
				highlight: true,
			},
			{
				axis: "Срок перехода",
				competitor: "Типовое внедрение с настройкой ролей и шаблонов",
				dente: "Перенос базы за 1–2 дня с актом сверки и отчётом о расхождениях до запуска",
			},
		],
		reconciliationSampleTitle: "Пример Акта сверки переноса из Renovatio (иллюстративный образец)",
		reconciliationRows: SAMPLE_RECONCILIATION_ACT_ROWS,
	},
	{
		slug: "stomx",
		routePath: "/vs-stomx",
		migrationHref: "/pereezd-s-stomx",
		vendorName: "StomX",
		shortLabel: "DENTE vs StomX",
		title: "Сравнение DENTE CRM и StomX для стоматологии (декабрь 2026)",
		metaDescription:
			"Честное сравнение DENTE CRM и StomX: офлайн-режим, 2.5D-формула, встроенный КЛКТ, возврат зависших планов, защита базы и веб-приложение (PWA) клиники.",
		heroVerdict:
			"StomX — лёгкая облачная CRM с понятным стартом и ИИ-инструментами. DENTE выбирают, когда клиника вырастает из простой облачной записи и нужны локальная отказоустойчивость без интернета, 2.5D-формула, 3D КЛКТ, защита базы от увода и фирменное веб-приложение (PWA) за 0 ₽.",
		snapshotCaveat:
			"Сравнение подготовлено по открытым тарифам StomX (бесплатный старт, платно 4 500–8 000 ₽/мес) на декабрь 2026 года.",
		strengthsTitle: "В чём StomX действительно силён (кому лучше остаться на нём)",
		competitorStrengths: [
			"Быстрый и понятный старт с бесплатной базовой версией и фиксированной ценой без доплаты за каждое кресло.",
			"Уже есть встроенная ИИ-диктовка, интеграция с Diagnocat, ПроДокторов и популярными CRM-системами.",
			"Низкий порог входа для небольшой клиники, которой достаточно облачного режима при стабильном интернете.",
		],
		whySwitchToDente: [
			"Настоящая локальная работа на сервере клиники при обрыве интернета — клиника не зависит от провайдера и облака.",
			"Встроенный 3D КЛКТ Darkroom без платной подписки на сторонние просмотрщики и анатомическая 2.5D-формула Wheeler.",
			"Жёсткая защита базы пациентов от выгрузки: скрытые телефоны в списках, журнал открытий и подтверждение владельца.",
			"Брендированное веб-приложение (PWA) под названием вашей клиники (работает на iPhone и Android, без App Store и Google Play) за 0 ₽.",
		],
		axes: [
			{
				axis: "Работа без интернета",
				competitor: "Облачная архитектура (Яндекс.Облако + десктоп-клиент)",
				dente: "Локальный сервер в клинике работает даже без доступа в сеть",
				highlight: true,
			},
			{
				axis: "Бесплатный старт",
				competitor: "Есть бесплатный базовый тариф",
				dente: "Тариф «Старт» 0 ₽ навсегда до 30 пациентов + мгновенное живое демо",
			},
			{
				axis: "Зубная формула и презентация",
				competitor: "Классическая формула и планы лечения",
				dente: "2.5D анатомия Wheeler + сметы «Эконом / Оптимум / Премиум»",
				highlight: true,
			},
			{
				axis: "Просмотр 3D КЛКТ",
				competitor: "Хранение снимков + внешний Diagnocat",
				dente: "Встроенный 3D КЛКТ Darkroom + автоподхват папок снимков за 0 ₽",
				highlight: true,
			},
			{
				axis: "Голос и ИИ-помощник",
				competitor: "ИИ-диктовка и генерация описаний",
				dente: "Голосовой черновик карты, сметы и агентное управление программой",
			},
			{
				axis: "Защита базы от копирования",
				competitor: "Базовое разграничение прав",
				dente: "Маскировка номеров, журнал каждого открытия и контроль массовой выгрузки",
				highlight: true,
			},
			{
				axis: "Приложение для пациентов",
				competitor: "Отдельные сервисы / мессенджеры",
				dente: "Брендированное веб-приложение (PWA) пациента для iPhone и Android включено за 0 ₽ (без магазинов приложений)",
				highlight: true,
			},
			{
				axis: "Зарплата врачей",
				competitor: "Базовый расчёт процентов",
				dente: "3 модели скидок, вычет материалов и ЗТЛ, аренда кресла, перенос долга",
			},
			{
				axis: "Владение базой данных",
				competitor: "Хранение в облаке поставщика",
				dente: "Открытая база у вас в клинике + полная выгрузка без выкупа",
				highlight: true,
			},
			{
				axis: "Скорость перехода",
				competitor: "Быстрый старт с нуля",
				dente: "Переезд со StomX до 2 часов без остановки записи (по объёму базы)",
			},
		],
		reconciliationSampleTitle: "Пример Акта сверки переноса из StomX (иллюстративный образец)",
		reconciliationRows: SAMPLE_RECONCILIATION_ACT_ROWS,
	},
	{
		slug: "1c",
		routePath: "/vs-1c",
		migrationHref: "/pereezd-s-1c",
		vendorName: "1С:Медицина. Стоматология",
		shortLabel: "DENTE vs 1С",
		title: "Сравнение DENTE CRM и 1С:Медицина. Стоматология (декабрь 2026)",
		metaDescription:
			"Честное сравнение DENTE CRM и 1С:Стоматология: стоимость коробки и лицензий, скорость на ПК с 4 ГБ ОЗУ, работа без франчайзи и совместимость с бухгалтерией 1С.",
		heroVerdict:
			"1С:Стоматология незаменима, если у вас штатный программист 1С и глубоко кастомизированный контур регламентированной бухгалтерии внутри одной базы. DENTE выбирают клиники, которые устали от платных часов франчайзи, дорогих клиентских лицензий и медленных экранов на приёме.",
		snapshotCaveat:
			"Сравнение основано на открытых ценах 1С:Медицина. Стоматологическая клиника (коробка ~51 600 ₽ + клиентские лицензии) на декабрь 2026 года.",
		strengthsTitle: "В чём 1С действительно сильна (кому лучше остаться на ней)",
		competitorStrengths: [
			"Бесшовная связь со сложным регламентированным, складским и налоговым учётом внутри экосистемы 1С.",
			"Более 80 готовых управленческих отчётов и возможность переписать любой бизнес-процесс силами программиста 1С.",
			"Привычный инструмент для главбуха в крупных сетях с собственной ИТ-службой 1С.",
		],
		whySwitchToDente: [
			"Старт за 1 вечер без покупки коробки за 51 600 ₽, клиентских лицензий на каждое рабочее место и счетов от франчайзи.",
			"Врачам удобно работать у кресла: 2.5D-формула, 3D КЛКТ, голосовой дневник и 3-тарифные сметы вместо серых таблиц.",
			"Быстрая работа даже на компьютерах регистратуры с 4 ГБ ОЗУ и обычным диском.",
			"Реестры оплат, закрытия смен и акты сверки выгружаются готовыми для бухгалтерии в 1С.",
		],
		axes: [
			{
				axis: "Стартовые вложения",
				competitor: "Коробка ~51 600 ₽ + клиентские лицензии (11 100 ₽/р.м.) + внедрение",
				dente: "0 ₽ на старте и 0 ₽ за внедрение; от 2 465 ₽/мес за клинику",
				highlight: true,
			},
			{
				axis: "Зависимость от программистов",
				competitor: "Правки печатных форм и обновления через часы 1С-франчайзи",
				dente: "Обновления, печатные формы и настройки работают без программиста",
				highlight: true,
			},
			{
				axis: "Скорость работы врача у кресла",
				competitor: "Учётный интерфейс 1С с множеством справочников и вкладок",
				dente: "Клинический интерфейс: норма уже в карте, голос, 2.5D-формула",
				highlight: true,
			},
			{
				axis: "Работа на старых ПК (4 ГБ ОЗУ)",
				competitor: "Тяжёлая платформа 1С заметно тормозит на слабых ПК",
				dente: "Специальный облегчённый режим для 4 ГБ ОЗУ и HDD",
				highlight: true,
			},
			{
				axis: "3D КЛКТ и ОПТГ",
				competitor: "Прикрепление файлов, без встроенного 3D-просмотрщика",
				dente: "Встроенный 3D КЛКТ Darkroom + автоподхват папок томографов",
				highlight: true,
			},
			{
				axis: "Локальная работа без интернета",
				competitor: "Да, коробочная версия работает локально",
				dente: "Да, локальный сервер в клинике без интернета",
			},
			{
				axis: "Бухгалтерия и налоги",
				competitor: "Глубокий бухучёт внутри платформы 1С",
				dente: "Готовые реестры смен, оплат, акты и справки 13% для выгрузки бухгалтеру",
			},
			{
				axis: "Веб-приложение (PWA) пациента",
				competitor: "Отдельные доработки и платные коннекторы",
				dente: "Брендированное веб-приложение (PWA) пациента включено за 0 ₽ (без App Store и Google Play)",
				highlight: true,
			},
			{
				axis: "Демо до покупки",
				competitor: "Запрос демонстрации у партнёра-франчайзи",
				dente: "Живая CRM в браузере прямо сейчас без телефона",
				highlight: true,
			},
			{
				axis: "Перенос данных",
				competitor: "Требуются обработки выгрузки 1С",
				dente: "Прямой импорт номенклатуры, остатков и балансов с актом сверки и отчётом о расхождениях до запуска",
			},
		],
		reconciliationSampleTitle: "Пример Акта сверки переноса из 1С (иллюстративный образец)",
		reconciliationRows: SAMPLE_RECONCILIATION_ACT_ROWS,
	},
] as const;

export function getCompetitorComparison(slug: string): CompetitorComparisonSpec | undefined {
	return COMPETITOR_COMPARISONS.find((item) => item.slug === slug);
}
