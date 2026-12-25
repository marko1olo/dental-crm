import { formatWebsiteRubles } from "../lib/money";
import { calculateClinicLoss } from "./lossCalculator";

export interface FeaturePageDef {
	readonly slug: string;
	readonly title: string;
	readonly eyebrow: string;
	readonly summary: string;
	readonly highlights: readonly { readonly title: string; readonly text: string }[];
	readonly demoRole: "solo_doctor" | "owner" | "admin";
	readonly demoPreset: "implant" | "ortho" | "therapy";
}

export interface SuitableRoleDef {
	readonly slug: string;
	readonly roleLabel: string;
	readonly title: string;
	readonly summary: string;
	readonly painsSolved: readonly string[];
	readonly hiddenNoiseNote: string;
	readonly demoRole: "solo_doctor" | "owner" | "admin";
}

export interface CaseStudyDef {
	readonly slug: string;
	readonly isIllustrative: true;
	readonly clinicTitle: string;
	readonly chairs: number;
	readonly assumptionsSummary: string;
	readonly period: string;
	readonly netGainRubles: string;
	readonly subscriptionCostRubles: string;
	readonly beforeMetrics: readonly string[];
	readonly afterMetrics: readonly string[];
	readonly methodologyNote: string;
}

export interface ChangelogEntryDef {
	readonly version: string;
	readonly date: string;
	readonly tag: string;
	readonly title: string;
	readonly points: readonly string[];
}

export const FEATURE_PAGES: readonly FeaturePageDef[] = [
	{
		slug: "zubnaya-formula",
		title: "2.5D зубная формула Wheeler",
		eyebrow: "Клиническая карта приёма",
		summary:
			"Наглядная анатомия каждого зуба (взрослый, сменный и молочный прикус) с быстрым выделением групп зубов и отметкой нормы по умолчанию.",
		highlights: [
			{
				title: "Физиологическая норма выставлена сразу",
				text: "Врачу не нужно прокликивать 32 здоровых зуба — отмечаются только изменения по факту осмотра.",
			},
			{
				title: "Пакетные отметки и поверхности",
				text: "Мост, имплантат с коронкой, кариес по поверхностям или удаление отмечаются сразу группой.",
			},
			{
				title: "Понятна пациенту на экране",
				text: "Красных пугающих значков минимум — пациент видит реальную картину состояния эмали и понимает план.",
			},
		],
		demoRole: "solo_doctor",
		demoPreset: "implant",
	},
	{
		slug: "plany-lecheniya",
		title: "Альтернативные планы лечения (Эконом / Оптимум / Премиум)",
		eyebrow: "Прозрачное согласование смет",
		summary:
			"Собирайте три варианта стоимости одного клинического случая и показывайте пациенту наглядную презентацию или отправляйте ссылкой.",
		highlights: [
			{
				title: "Спокойный выбор вместо давления",
				text: "Пациент сравнивает материалы, сроки и гарантии между тремя вариантами без лишних кодов услуг.",
			},
			{
				title: "График рассрочки и этапы визитов",
				text: "План делится на этапы хирургии, ортопедии и гигиены с расчётом в целых копейках.",
			},
			{
				title: "Контроль зависших планов",
				text: "Составленные планы после консультации или снимка не теряются — администратор видит, кому напомнить.",
			},
		],
		demoRole: "owner",
		demoPreset: "implant",
	},
	{
		slug: "raspisanie",
		title: "Расписание и лист ожидания",
		eyebrow: "Загрузка кресел",
		summary:
			"Сетка врачей и кресел без визуального шума, быстрая запись и подсказки, кого пригласить на освободившееся окно из листа ожидания.",
		highlights: [
			{
				title: "Быстрая замена отменённого визита",
				text: "После отмены система показывает ближайших желающих в листе ожидания.",
			},
			{
				title: "Учёт лабораторных этапов",
				text: "До прихода пациента видно, готова ли коронка или капа из зуботехнической лаборатории.",
			},
			{
				title: "Онлайн-запись без комиссий",
				text: "Виджет на сайт и в ВКонтакте записывает пациентов прямо в свободные интервалы.",
			},
		],
		demoRole: "admin",
		demoPreset: "therapy",
	},
	{
		slug: "kassa-i-zarplata",
		title: "Касса, смешанные оплаты и зарплата врачей",
		eyebrow: "Финансовый учёт без таблиц",
		summary:
			"Наличные, карта, СБП, семейный депозит и рассрочка в одном чеке, сверка терминалов, справки на налоговый вычет и расчёт зарплаты врачей.",
		highlights: [
			{
				title: "Три модели учёта скидок в зарплате",
				text: "Вычет стоимости материалов и лаборатории, перенос отрицательного сальдо и частичные авансы считаются автоматически.",
			},
			{
				title: "Справка на налоговый вычет из оплаченных визитов",
				text: "Печать и выгрузка налоговой справки для пациента прямо из истории оплат без ручного пересчёта.",
			},
			{
				title: "Расчёт в целых копейках",
				text: "Вся финансовая арифметика работает без округления с потерей копеек и совпадает с кассовым чеком.",
			},
		],
		demoRole: "owner",
		demoPreset: "implant",
	},
	{
		slug: "sklad-i-ztl",
		title: "Тихий склад по техкартам и наряды в лабораторию",
		eyebrow: "Бэк-офис без тормозов у кресла",
		summary:
			"Расходники списываются в фоне по факту услуги без блокирующих окон, а наряды зубным техникам идут с фото, цветом и сроками.",
		highlights: [
			{
				title: "Врач не ждёт пересчёт склада",
				text: "Даже если остаток не успели оприходовать, приём завершается без блокировок — склад выравнивает приход позже.",
			},
			{
				title: "Пакетное оприходование накладных",
				text: "Загрузка электронных накладных и штрих-кодов партий материалов одним списком.",
			},
			{
				title: "Прозрачные расчёты с лабораторией",
				text: "Контроль сроков сдачи, гарантийных переделок и актов сверки с каждой зуботехнической лабораторией.",
			},
		],
		demoRole: "owner",
		demoPreset: "ortho",
	},
	{
		slug: "ai-assistant",
		title: "Голосовой ввод медкарты и клинический ассистент",
		eyebrow: "Диктовка у кресла",
		summary:
			"Диктуйте жалобы и статус обычной речью — ассистент раскладывает текст по полям карты и подбирает черновик сметы.",
		highlights: [
			{
				title: "Врач всегда утверждает итог",
				text: "Ассистент готовит черновик дневника и сметы, а врач проверяет и подписывает запись — программа не ставит диагнозы.",
			},
			{
				title: "Встроено в базовый продукт",
				text: "Голосовая диктовка и подсказки входят в программу без отдельной дорогой подписки на модуль.",
			},
			{
				title: "Контроль приватности",
				text: "Записи и снимки пациентов не передаются для обучения сторонних моделей; при отсутствии сети работает локальный контур.",
			},
		],
		demoRole: "solo_doctor",
		demoPreset: "therapy",
	},
	{
		slug: "egisz-i-152fz",
		title: "Защита данных, электронная подпись и автономность",
		eyebrow: "Контроль базы клиники",
		summary:
			"Серверы в России, электронное подписание согласий пациентом, скрытие номеров телефонов от копирования и работа при отключении интернета.",
		highlights: [
			{
				title: "Скрытие телефонов от выгрузки",
				text: "Администратор видит замаскированный номер и звонит по кнопке, а выгрузка всей базы требует подтверждения владельца.",
			},
			{
				title: "Электронные согласия и журналы",
				text: "Отправка согласий на подпись и хранение полного архива документов по каждому визиту.",
			},
			{
				title: "Автономный режим клиники",
				text: "Если провайдер отключил интернет, запись, медкарта, касса и печать продолжают работать на локальном компьютере.",
			},
		],
		demoRole: "owner",
		demoPreset: "therapy",
	},
] as const;

export const SUITABLE_ROLES: readonly SuitableRoleDef[] = [
	{
		slug: "solo-vrach",
		roleLabel: "Частный кабинет (1–3 кресла)",
		title: "DENTE для частнопрактикующего врача и малого кабинета",
		summary:
			"Никаких лишних вкладок про колл-центры, филиалы и координаторов — только медкарта, формула, расписание и оплата у кресла.",
		painsSolved: [
			"Можно работать одному без обязательного администратора и ассистента в расписании",
			"Голосовой ввод дневника и норма по умолчанию избавляют от ручного заполнения здоровых зубов",
			"Готовые справки на налоговый вычет и печатные договоры без ручного ввода в Word",
		],
		hiddenNoiseNote: "В соло-режиме отчёты по сетям, лид-воронки и сложные зарплатные сетки скрыты с экрана.",
		demoRole: "solo_doctor",
	},
	{
		slug: "glavvrach",
		roleLabel: "Главный врач",
		title: "DENTE для главного врача: качество карт, 3-тарифные планы и контроль доходимости",
		summary:
			"Контролируйте полноту заполнения медицинских карт, снимки и согласование комплексных планов лечения без микроменеджмента.",
		painsSolved: [
			"Единый стандарт дневников, согласий и гарантийных осмотров по всей клинике",
			"Разбор КТ и панорамных снимков рядом с 2.5D зубной формулой пациента",
			"Сводка по незакрытым планам лечения и повторным обращениям на одном экране",
		],
		hiddenNoiseNote: "Фокус на клиническом качестве, планах лечения и повторной записываемости.",
		demoRole: "owner",
	},
	{
		slug: "vladelets",
		roleLabel: "Владелец клиники",
		title: "DENTE для владельца: маржа кресло-часа и контроль незакрытых планов",
		summary:
			"Видьте выручку за вычетом материалов и лаборатории, защищайте базу пациентов от выгрузки и возвращайте пациентов на профосмотры.",
		painsSolved: [
			"Защита базы от копирования: номера телефонов скрыты в списках, экспорт подтверждает владелец",
			"Прозрачные расчёты: видно, какие записи пришли из листа ожидания и напоминаний",
			"Собственное мобильное приложение клиники для пациентов входит в тариф без отдельной подписки",
		],
		hiddenNoiseNote: "Владелец видит деньги, загрузку, защиту базы и экономику каждого направления.",
		demoRole: "owner",
	},
	{
		slug: "admin",
		roleLabel: "Администратор ресепшена",
		title: "DENTE для администратора: расписание, касса и справки на вычет",
		summary:
			"Быстрая запись, напоминания пациентам, смешанная оплата и выдача налоговой справки без очередей на стойке.",
		painsSolved: [
			"Лист ожидания подсказывает, кого пригласить на освободившееся окно",
			"Быстрый поиск пациента, семейный счёт и разделение оплаты на наличные, карту и СБП",
			"QR-плакат на стойку: пациенты открывают кабинет клиники и подтверждают визиты",
		],
		hiddenNoiseNote: "Администратор не перегружен управленческой аналитикой прибыли и лишними медицинскими деталями.",
		demoRole: "admin",
	},
	{
		slug: "ortodont",
		roleLabel: "Ортодонт и ортопед",
		title: "DENTE для ортодонта и ортопеда: длинные курсы, фотопротокол и наряды в лабораторию",
		summary:
			"Ведение курсов на элайнерах и брекетах с графиком платежей, фотопротокол со смартфона без проводов и контроль работ в лаборатории.",
		painsSolved: [
			"Понятные 3-тарифные сметы и график рассрочки на 12–24 месяца без путаницы в авансах",
			"Контроль сдачи работ из зуботехнической лаборатории к конкретной дате визита",
			"Загрузка фотопротокола со смартфона в карту пациента по защищённой QR-ссылке",
		],
		hiddenNoiseNote: "Длинные планы и фотодинамика собраны в единой карточке курса лечения.",
		demoRole: "solo_doctor",
	},
] as const;

const SCENARIO_1_CHAIR = calculateClinicLoss({
	chairsCount: 1,
	avgCheckRubles: 11_000,
	primaryPatientsPerMonth: 18,
});
const SCENARIO_3_CHAIRS = calculateClinicLoss({
	chairsCount: 3,
	avgCheckRubles: 12_500,
	primaryPatientsPerMonth: 45,
});
const SCENARIO_7_CHAIRS = calculateClinicLoss({
	chairsCount: 7,
	avgCheckRubles: 14_000,
	primaryPatientsPerMonth: 90,
});

/**
 * Честные расчётные сценарии на базе канонической формулы calculateClinicLoss.
 * Без выдуманных названий клиник, городов и фейковых отзывов (ФЗ № 38-ФЗ, мандат 8bi).
 */
export const CASE_STUDIES: readonly CaseStudyDef[] = [
	{
		slug: "raschet-3-kresla-plany-lecheniya",
		isIllustrative: true,
		clinicTitle: "Иллюстративный расчёт: клиника на 3 кресла",
		chairs: 3,
		assumptionsSummary: "3 кресла, средний чек 12 500 ₽, 45 первичных пациентов в месяц",
		period: "ориентировочный месяц (по модели калькулятора)",
		netGainRubles: `${formatWebsiteRubles(SCENARIO_3_CHAIRS.totalMonthlyLeakKopecks)} / мес`,
		subscriptionCostRubles: `${formatWebsiteRubles(SCENARIO_3_CHAIRS.recommendedTariffMonthlyKopecks)} / мес (тариф «${SCENARIO_3_CHAIRS.recommendedTariffName}» при оплате за год)`,
		beforeMetrics: [
			`Зависшие комплексные планы после консультаций: ${formatWebsiteRubles(SCENARIO_3_CHAIRS.stalledPlansLossKopecks)} в месяц`,
			`Пустые окна после поздних отмен без листа ожидания: ${formatWebsiteRubles(SCENARIO_3_CHAIRS.emptySlotsLossKopecks)} в месяц`,
			`Пропущенные полугодовые осмотры: ${formatWebsiteRubles(SCENARIO_3_CHAIRS.missedRecallsLossKopecks)} в месяц`,
		],
		afterMetrics: [
			"Пациент получает три понятных варианта сметы вместо одного общего прайса",
			"Освободившиеся окна закрываются по списку желающих из листа ожидания",
			`Ориентировочный потенциал возврата (при доле 45%): ${formatWebsiteRubles(SCENARIO_3_CHAIRS.annualRecoverableKopecks)} в год`,
		],
		methodologyNote:
			"Это условный модельный расчёт по открытой формуле калькулятора на главной странице, а не отзыв и не фактический кейс конкретной клиники. Подтверждённые пилотные кейсы появятся здесь только после письменного согласия владельцев.",
	},
	{
		slug: "raschet-1-kreslo-solo",
		isIllustrative: true,
		clinicTitle: "Иллюстративный расчёт: частный кабинет на 1 кресло",
		chairs: 1,
		assumptionsSummary: "1 кресло, средний чек 11 000 ₽, 18 первичных пациентов в месяц",
		period: "ориентировочный месяц (по модели калькулятора)",
		netGainRubles: `${formatWebsiteRubles(SCENARIO_1_CHAIR.totalMonthlyLeakKopecks)} / мес`,
		subscriptionCostRubles: `${formatWebsiteRubles(SCENARIO_1_CHAIR.recommendedTariffMonthlyKopecks)} / мес (тариф «${SCENARIO_1_CHAIR.recommendedTariffName}» при оплате за год)`,
		beforeMetrics: [
			`Зависшие планы после первичного осмотра: ${formatWebsiteRubles(SCENARIO_1_CHAIR.stalledPlansLossKopecks)} в месяц`,
			`Пустые окна после отмен: ${formatWebsiteRubles(SCENARIO_1_CHAIR.emptySlotsLossKopecks)} в месяц`,
			`Пропущенные повторные осмотры: ${formatWebsiteRubles(SCENARIO_1_CHAIR.missedRecallsLossKopecks)} в месяц`,
		],
		afterMetrics: [
			"Соло-режим скрывает командные отчёты и не требует обязательного ассистента",
			"Справка на налоговый вычет и договор печатаются из оплаченной истории визита",
			`Ориентировочный потенциал возврата (при доле 45%): ${formatWebsiteRubles(SCENARIO_1_CHAIR.annualRecoverableKopecks)} в год`,
		],
		methodologyNote:
			"Условный расчёт для частного кабинета на базе тех же допущений, что и в калькуляторе потерь. Итоговый результат зависит от загрузки, прайса и дисциплины работы с листом ожидания.",
	},
	{
		slug: "raschet-7-kresel-dve-kliniki",
		isIllustrative: true,
		clinicTitle: "Иллюстративный расчёт: клиника или две точки на 7 кресел",
		chairs: 7,
		assumptionsSummary: "7 кресел, средний чек 14 000 ₽, 90 первичных пациентов в месяц",
		period: "ориентировочный месяц (по модели калькулятора)",
		netGainRubles: `${formatWebsiteRubles(SCENARIO_7_CHAIRS.totalMonthlyLeakKopecks)} / мес`,
		subscriptionCostRubles: `${formatWebsiteRubles(SCENARIO_7_CHAIRS.recommendedTariffMonthlyKopecks)} / мес (тариф «${SCENARIO_7_CHAIRS.recommendedTariffName}» при оплате за год)`,
		beforeMetrics: [
			`Зависшие комплексные планы: ${formatWebsiteRubles(SCENARIO_7_CHAIRS.stalledPlansLossKopecks)} в месяц`,
			`Пустые окна от поздних отмен: ${formatWebsiteRubles(SCENARIO_7_CHAIRS.emptySlotsLossKopecks)} в месяц`,
			`Пропущенные профосмотры: ${formatWebsiteRubles(SCENARIO_7_CHAIRS.missedRecallsLossKopecks)} в месяц`,
		],
		afterMetrics: [
			"Сравнение стоимости владения против модульной связки считается в калькуляторе на главной",
			"Владелец контролирует расчёт зарплаты врачей, возвраты и выгрузку базы в одном окне",
			`Расчётная экономия на отказе от платных модулей: ${formatWebsiteRubles(SCENARIO_7_CHAIRS.annualTcoSavingsVsCompetitorKopecks)} в год`,
		],
		methodologyNote:
			"Условный сценарий для клиники на 7 кресел. Подставьте свои значения кресел и среднего чека в калькулятор потерь, чтобы получить персональную оценку.",
	},
] as const;

export const CHANGELOG_ENTRIES: readonly ChangelogEntryDef[] = [
	{
		version: "2026.12",
		date: "6 декабря 2026",
		tag: "Клиника и сайт",
		title: "Брендированный кабинет пациента и живая песочница без регистрации",
		points: [
			"Настройка фирменного названия и цвета кабинета пациента для iPhone и Android без отдельных платных модулей",
			"Защита базы: скрытие номеров телефонов в общих списках и подтверждение владельца на массовую выгрузку",
			"Единая печать справок на налоговый вычет и смет А4 в чистом светлом макете",
		],
	},
	{
		version: "2026.11",
		date: "24 ноября 2026",
		tag: "Финансы и сети",
		title: "Сводный баланс филиалов, кабинет лаборатории и автосверка касс",
		points: [
			"Раздельный кассовый учёт при посещении пациентом нескольких филиалов с разными юрлицами",
			"Кабинет зубного техника со скрытием лишних персональных данных пациента",
			"Автоматическая сверка закрытой кассовой смены с итогами банковских терминалов",
		],
	},
	{
		version: "2026.10",
		date: "12 ноября 2026",
		tag: "Одонтограмма и голос",
		title: "2.5D зубная формула Wheeler для взрослого, сменного и молочного прикуса",
		points: [
			"Точная анатомия корней, фуркаций и титановых имплантатов с коронками",
			"Голосовая диктовка дневника и подготовка смет «Эконом / Оптимум / Премиум» у кресла",
			"Автономная работа на компьютере клиники при отключении интернета",
		],
	},
] as const;

export const NAV_LINKS = [
	{ href: "/#wheeler-hero", label: "Формула" },
	{ href: "/tariffs", label: "Тарифы" },
	{ href: "/pereezd", label: "Переезд" },
	{ href: "/trust", label: "Безопасность" },
	{ href: "/partner", label: "Партнёрам" },
	{ href: "/changelog", label: "Обновления" },
] as const;
