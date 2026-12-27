/**
 * apps/web/src/components/help/knowledgeArticlesData.ts
 *
 * Единый SSOT-каталог встроенной Базы знаний с иллюстрациями (Wave W82).
 * Тексты составлены по стандарту dente-editorial-copy (Ильяхов, «Пиши, сокращай»):
 * - Заголовок, роль, время чтения, 1-абзацный итог
 * - Выноски 1–2–3 на SVG-схеме напрямую соответствуют шагам инструкции
 * - Блок «Если что-то пошло не так» + переход в раздел через navigateClinicHash
 * - Ноль бюрократических шифров и дев-жаргона
 */

import type { AppView } from "../../utils/routeUtils";
import type { ClinicalGuideTab } from "./clinicalHelpCatalog";
import type { KnowledgeScreenCallout } from "./illustrations/AnnotatedScreenIllustration";
import type { KnowledgeIllustrationId } from "./illustrations/KnowledgeIllustrations";

export type KnowledgeArticleRole = "doctor" | "admin" | "assistant" | "owner";
export type KnowledgeRoleFilter = "all" | KnowledgeArticleRole;
export type KnowledgeArticleId = KnowledgeIllustrationId;

export interface KnowledgeArticleStep {
	readonly number: number;
	readonly title: string;
	readonly detail: string;
}

export interface KnowledgeTroubleshootingItem {
	readonly symptom: string;
	readonly action: string;
}

export interface KnowledgeArticle {
	readonly id: KnowledgeArticleId;
	readonly legacyGuideIds: readonly ClinicalGuideTab[];
	readonly roles: readonly KnowledgeArticleRole[];
	readonly roleLabels: readonly string[];
	readonly readTimeLabel: "1 мин" | "2 мин";
	readonly title: string;
	readonly shortTitle: string;
	readonly navSummary: string;
	readonly summary: string;
	readonly illustrationId: KnowledgeIllustrationId;
	readonly preferSvgIllustration?: boolean | undefined;
	readonly callouts: readonly KnowledgeScreenCallout[];
	readonly assistantPrompt: string;
	readonly steps: readonly KnowledgeArticleStep[];
	readonly troubleshooting: readonly KnowledgeTroubleshootingItem[];
	readonly targetView: AppView;
	readonly targetSubTab?: string | undefined;
	readonly targetLabel: string;
	readonly tourTrack: string;
	readonly hotkeys: readonly string[];
	readonly synonyms: readonly string[];
}

export const KNOWLEDGE_ROLE_FILTERS: readonly {
	readonly value: KnowledgeRoleFilter;
	readonly label: string;
	readonly shortLabel: string;
}[] = [
	{ value: "all", label: "Все", shortLabel: "Все" },
	{ value: "doctor", label: "Врач", shortLabel: "Врач" },
	{ value: "admin", label: "Администратор", shortLabel: "Админ" },
	{ value: "assistant", label: "Ассистент", shortLabel: "Ассистент" },
	{ value: "owner", label: "Руководитель", shortLabel: "Владелец" },
];

export const ILLUSTRATED_KB_ARTICLES: readonly KnowledgeArticle[] = [
	{
		id: "quick_start",
		legacyGuideIds: [],
		roles: ["doctor", "admin", "assistant", "owner"],
		roleLabels: ["Врач", "Администратор", "Ассистент", "Руководитель"],
		readTimeLabel: "1 мин",
		title: "Быстрый старт и рабочая панель",
		shortTitle: "Быстрый старт",
		navSummary: "Меню роли, поиск и сводка дня",
		summary:
			"Помогает сориентироваться в программе за минуту: переключить рабочий раздел, найти карту пациента по фамилии или телефону и открыть справку или ассистента.",
		illustrationId: "quick_start",
		callouts: [
			{ number: 1, xPct: 8.5, yPct: 24, label: "Боковое меню роли", hint: "Показаны только разделы вашей роли без лишних вкладок" },
			{ number: 2, xPct: 36.5, yPct: 2.7, label: "Быстрый поиск Ctrl+K", hint: "Ищет пациента по фамилии, телефону или названию действия" },
			{ number: 3, xPct: 85, yPct: 2.7, label: "Справка F1 и ассистент", hint: "Открывают инструкцию по текущему экрану или голосовой ввод" },
		],
		assistantPrompt: "Объясни, как быстро переключать разделы, искать пациента через Ctrl+K и смотреть задачи на смену.",
		steps: [
			{
				number: 1,
				title: "Переключайте разделы в боковом меню",
				detail: "Слева открыты только экраны вашей роли. Чужие разделы скрыты, чтобы не отвлекать во время приёма.",
			},
			{
				number: 2,
				title: "Ищите пациента и действия через Ctrl+K",
				detail: "Введите фамилию, номер телефона или название действия — нужная карта откроется без лишних переходов.",
			},
			{
				number: 3,
				title: "Открывайте справку и ассистента из шапки",
				detail: "Нажмите F1 или значок вопроса для инструкции по текущему экрану, а кнопку ассистента — для команд голосом и текстом.",
			},
		],
		troubleshooting: [
			{
				symptom: "В меню не видно нужного раздела",
				action: "Проверьте свою роль в профиле или попросите руководителя открыть доступ в разделе Настройки → Сотрудники.",
			},
			{
				symptom: "Нужно быстро посмотреть горячие клавиши",
				action: "Нажмите F1 для открытия Базы знаний или Shift+? для шпаргалки клавиш на текущем экране.",
			},
		],
		targetView: "shift",
		targetLabel: "Перейти в раздел",
		tourTrack: "solo_doctor",
		hotkeys: ["Ctrl+K", "F1", "Esc"],
		synonyms: [
			"старт", "начать", "начало", "обучение", "поиск", "меню", "смена",
			"клавиши", "горячие клавиши", "навигация", "первый вход", "обзор", "быстро",
		],
	},
	{
		id: "schedule",
		legacyGuideIds: ["schedule", "leads"],
		roles: ["doctor", "admin", "assistant"],
		roleLabels: ["Врач", "Администратор", "Ассистент"],
		readTimeLabel: "2 мин",
		title: "Расписание и приём пациентов",
		shortTitle: "Расписание",
		navSummary: "Сетка кресел, перенос и Cito",
		summary:
			"Упорядочивает поток пациентов по креслам и врачам: вы записываете на свободное окно в два нажатия, переносите визиты и ведёте лист ожидания.",
		illustrationId: "schedule",
		callouts: [
			{ number: 1, xPct: 35, yPct: 11.3, label: "Выбор дня и вида сетки", hint: "Переключайте день, неделю и кресла на одном экране" },
			{ number: 2, xPct: 38.4, yPct: 49, label: "Карточка приёма и статусы", hint: "Нажмите на слот для записи или начните приём клавишей Space" },
			{ number: 3, xPct: 94, yPct: 11.3, label: "Новая запись и лист ожидания", hint: "Записывайте на свободное окно или переносите визит перетаскиванием" },
		],
		assistantPrompt: "Подскажи, как быстро перенести запись в расписании, записать пациента по Cito и добавить в лист ожидания.",
		steps: [
			{
				number: 1,
				title: "Выберите вид сетки кресел или ленту",
				detail: "Сетка показывает врачей и кресла параллельно на день, а лента собирает визиты в один список на телефоне.",
			},
			{
				number: 2,
				title: "Откройте карточку приёма и обновите статус",
				detail: "Нажмите на свободное окно для новой записи или на карточку пациента, чтобы отметить прибытие и начать приём клавишей Space.",
			},
			{
				number: 3,
				title: "Перенесите визит или добавьте в лист ожидания",
				detail: "Перетащите карточку на другое время, а при плотной записи внесите пациента в лист ожидания на свободное окно.",
			},
		],
		troubleshooting: [
			{
				symptom: "Пациент опаздывает на 20 минут",
				action: "Потяните нижний край карточки приёма или перенесите визит на соседнее окно — длительность обновится сразу. Ассистент для записи не обязателен.",
			},
			{
				symptom: "Время только что занял другой администратор",
				action: "Программа предупредит о пересечении и не затрёт чужую запись. Выберите соседнее свободное окно.",
			},
		],
		targetView: "schedule",
		targetLabel: "Перейти в раздел",
		tourTrack: "solo_doctor",
		hotkeys: ["Space", "Enter", "F5"],
		synonyms: [
			"расписание", "запись", "записать", "перенос", "перенести", "окно", "кресло",
			"кабинет", "сетка", "лента", "визит", "лист ожидания", "отмена", "неявка", "телефон", "лиды", "звонок",
		],
	},
	{
		id: "medical_record",
		legacyGuideIds: ["medical_record"],
		roles: ["doctor", "admin"],
		roleLabels: ["Врач", "Администратор"],
		readTimeLabel: "2 мин",
		title: "Карта приёма, норма и голосовая диктовка",
		shortTitle: "Медкарта и голос",
		navSummary: "Норма Shift+N, диктовка и печать",
		summary:
			"Сокращает заполнение дневника у кресла: здоровые параметры выставляются сразу, текст можно продиктовать голосом, а согласия и выписки уходят на печать по F12.",
		illustrationId: "medical_record",
		callouts: [
			{ number: 1, xPct: 28, yPct: 9.5, label: "Шапка пациента и риск-отметки", hint: "Контакты и медицинские пометки видны сразу при открытии приёма" },
			{ number: 2, xPct: 65.5, yPct: 19.8, label: "Кнопка «Норма» и дневник", hint: "Клавиша Shift+N выставляет физиологическую норму, остаётся дописать жалобы" },
			{ number: 3, xPct: 93.5, yPct: 14.5, label: "Голосовая диктовка и печать F12", hint: "Диктуйте приём голосом, а согласия и выписку печатайте по F12" },
		],
		assistantPrompt: "Покажи, как быстро заполнить медкарту через норму Shift+N, надиктовать дневник голосом и распечатать согласия по F12.",
		steps: [
			{
				number: 1,
				title: "Проверьте шапку пациента и отметки риска",
				detail: "Возраст, контакт и важные медицинские пометки видны в верхней строке карты, если они заполнены в анамнезе.",
			},
			{
				number: 2,
				title: "Заполните норму и уточните жалобы в дневнике",
				detail: "Нажмите «Норма» — базовый осмотр заполнится сразу, останется дописать жалобы, диагноз по МКБ и проведённое лечение.",
			},
			{
				number: 3,
				title: "Надиктуйте текст голосом и распечатайте бланки",
				detail: "Включите микрофон для голосового ввода. Черновик сохраняется сам (Ctrl+S / Ctrl+Ы), F4 открывает зубную формулу, F9 — оплату, F12 — печать согласий и выписки.",
			},
		],
		troubleshooting: [
			{
				symptom: "Нужно уточнить закрытый приём",
				action: "Допишите правку прямо в карте — программа сохранит историю изменений без потери исходной записи.",
			},
			{
				symptom: "Не включается микрофон для диктовки",
				action: "Разрешите доступ к микрофону в значке замка в адресной строке браузера и нажмите кнопку диктовки повторно.",
			},
			{
				symptom: "Отключился интернет во время приёма",
				action: "Не закрывайте карту — черновик хранится локально и отправится в базу, как только связь восстановится.",
			},
		],
		targetView: "visit",
		targetLabel: "Перейти в раздел",
		tourTrack: "solo_doctor",
		hotkeys: ["Ctrl+S", "F12", "Shift+N"],
		synonyms: [
			"медкарта", "дневник", "карта", "сохранить карту", "норма", "жалобы", "анамнез",
			"диктовка", "голос", "микрофон", "согласие", "идс", "выписка", "печать", "памятка", "мкб",
		],
	},
	{
		id: "odontogram_plans",
		legacyGuideIds: ["odontogram", "treatment_plans"],
		roles: ["doctor", "admin"],
		roleLabels: ["Врач", "Администратор"],
		readTimeLabel: "2 мин",
		title: "Одонтограмма и 3-тарифный план лечения",
		shortTitle: "Формула и планы",
		navSummary: "Мультивыбор зубов и три тарифа",
		summary:
			"Связывает осмотр с понятной сметой: вы отмечаете диагнозы по одному зубу или группой, а затем собираете до трёх вариантов лечения по этапам.",
		illustrationId: "odontogram_plans",
		callouts: [
			{ number: 1, xPct: 50, yPct: 24.2, label: "Зубная формула и фильтр сметы", hint: "Нажмите на зуб на дуге, чтобы отобрать процедуры для плана" },
			{ number: 2, xPct: 50, yPct: 67.1, label: "Сравнение тарифов", hint: "Сравнивайте Эконом, Оптимум и Премиум с учётом скидки" },
			{ number: 3, xPct: 70.1, yPct: 9.7, label: "Печать и согласование плана", hint: "Выдайте пациенту печатную смету или отправьте на оплату" },
		],
		assistantPrompt: "Объясни, как отметить несколько зубов пакетом на одонтограмме и собрать 3-тарифный план лечения.",
		steps: [
			{
				number: 1,
				title: "Выберите один зуб или группу зубов",
				detail: "Отметьте нужные зубы на взрослой (квадранты 1–4) или детской (5–8) дуге. Для здоровых зубов нажмите Shift+N.",
			},
			{
				number: 2,
				title: "Укажите состояние и поверхности зуба",
				detail: "Выберите кариес, пульпит, коронку или удаление и поверхности (O, V, M, D, L) — отметка сразу сохранится в формуле и подготовит позиции сметы.",
			},
			{
				number: 3,
				title: "Соберите 3 тарифа и распечатайте план",
				detail: "Сравните Эконом, Оптимум и Премиум с этапами. Врач может задать скидку до 100% без пароля руководителя и сразу распечатать смету.",
			},
		],
		troubleshooting: [
			{
				symptom: "Нужно отметить удаление сразу нескольких зубов",
				action: "Выделите нужные зубы по очереди и примените статус «Удаление» пакетом к выбранной группе.",
			},
			{
				symptom: "Смете больше месяца",
				action: "Это не блокирует лечение и оплату: программа спокойно напомнит, что цены могли обновиться — пересчитывать их или оставить, решаете вы.",
			},
		],
		targetView: "visit",
		targetLabel: "Перейти в раздел",
		tourTrack: "solo_doctor",
		hotkeys: ["Shift+N", "1..8", "Ctrl+P"],
		synonyms: [
			"одонтограмма", "зубная формула", "зуб", "зубы", "удалить зуб", "удаление",
			"кариес", "пульпит", "коронка", "молочные", "детский", "план лечения", "смета",
			"тариф", "тарифы", "распечатать план", "эконом", "оптимум", "премиум", "скидка",
		],
	},
	{
		id: "imaging_cbct",
		legacyGuideIds: ["imaging"],
		roles: ["doctor", "assistant"],
		roleLabels: ["Врач", "Ассистент"],
		readTimeLabel: "2 мин",
		title: "Снимки, КЛКТ Darkroom и авто-подхват",
		shortTitle: "Снимки и КЛКТ",
		navSummary: "Очередь снимков, срезы и линейка",
		summary:
			"Подбирает рентген и томограммы из папки аппарата, направляет спорные совпадения в отдельную очередь без дублей и открывает 3D-срезы для замеров кости.",
		illustrationId: "imaging_cbct",
		callouts: [
			{ number: 1, xPct: 2.6, yPct: 14, label: "Инструменты и очередь снимков", hint: "Спорные фамилии попадают сюда, чтобы не плодить дубли карт" },
			{ number: 2, xPct: 28, yPct: 28, label: "Срезы КЛКТ и панорама Darkroom", hint: "Крутите три проекции и регулируйте контраст кости" },
			{ number: 3, xPct: 2.6, yPct: 31, label: "Линейка кости и замеры", hint: "Измерьте высоту до канала и сохраните снимок в истории визита" },
		],
		assistantPrompt: "Подскажи, как привязать снимок из очереди непривязанных и измерить высоту кости в КЛКТ Darkroom.",
		steps: [
			{
				number: 1,
				title: "Разберите очередь новых непривязанных снимков",
				detail: "Снимки с точным совпадением ФИО и даты рождения попадают в карту сами. Похожие фамилии ждут вашего выбора.",
			},
			{
				number: 2,
				title: "Откройте панораму и срезы в Darkroom",
				detail: "Переключайте аксиальный, корональный и сагиттальный срезы (Tab / Shift+Tab), настраивайте контраст (W), сбрасывайте масштаб (R) и открывайте сечения в режиме «РАЗДЕЛ».",
			},
			{
				number: 3,
				title: "Сделайте замеры и привяжите снимок к зубу",
				detail: "Измерьте высоту кости до канала линейкой (зажмите Shift для калибровки по известному ориентиру) и сохраните привязку. В «РАЗДЕЛЕ» видны стороны L/B и отступ > 2,0 мм.",
			},
		],
		troubleshooting: [
			{
				symptom: "Снимок попал в «Непривязанные»",
				action: "Откройте карточку файла в очереди, сверьте ФИО и год рождения пациента и привяжите снимок к нужной карте.",
			},
			{
				symptom: "Архив КТ не открывается",
				action: "Проверьте, не защищён ли архив паролем. Запросите выгрузку без пароля и загрузите файл повторно.",
			},
		],
		targetView: "imaging",
		targetLabel: "Перейти в раздел",
		tourTrack: "imaging_diagnostics",
		hotkeys: ["F7", "Tab", "R", "W"],
		synonyms: [
			"снимок", "снимки", "рентген", "кт", "клкт", "томограмма", "томография", "визиограф",
			"непривязанный снимок", "нераспознанные", "авто-подхват", "панорама", "оптг", "папка", "darkroom", "dicom",
		],
	},
	{
		id: "cashbox",
		legacyGuideIds: ["cashier"],
		roles: ["admin", "doctor", "owner"],
		roleLabels: ["Администратор", "Врач", "Руководитель"],
		readTimeLabel: "2 мин",
		title: "Касса, сплит-оплата, возврат и вычет",
		shortTitle: "Касса и чеки",
		navSummary: "Сплит, возврат и справка 13%",
		summary:
			"Закрывает расчёт без лишних шагов: принимает оплату разными способами в одном чеке, оформляет возврат без перекоса ящика и готовит справку на налоговый вычет 13%.",
		illustrationId: "cashbox",
		callouts: [
			{ number: 1, xPct: 74, yPct: 61, label: "Способы оплаты и сплит", hint: "Разделяйте чек между наличными, картой, СБП и депозитом без ИНН физлица" },
			{ number: 2, xPct: 62, yPct: 42, label: "Сумма к оплате и аванс", hint: "Проверьте итог счёта и доступный депозит перед проведением операции" },
			{ number: 3, xPct: 73.5, yPct: 85, label: "Приём оплаты и закрытие смены", hint: "Пробейте чек, закройте смену и печатайте справку на вычет 13% из карты" },
		],
		assistantPrompt: "Как провести смешанную оплату (карта + наличные), оформить возврат на карту и выдать справку на вычет 13%?",
		steps: [
			{
				number: 1,
				title: "Проведите оплату одним или несколькими способами",
				detail: "Нажмите F9, проверьте итог и распределите сумму между наличными, картой, СБП по QR и депозитом. ИНН у физлица не требуется.",
			},
			{
				number: 2,
				title: "Оформите возврат из исходного чека",
				detail: "Откройте оплаченный счёт и нажмите «Оформить возврат». Безналичный возврат вернётся на карту и не затронет наличные в ящике.",
			},
			{
				number: 3,
				title: "Закройте смену и выдайте справку на вычет 13%",
				detail: "В конце дня сверьте наличные в ящике с отчётом и закройте смену. Справку на налоговый вычет печатайте прямо из карты пациента.",
			},
		],
		troubleshooting: [
			{
				symptom: "Нужно оформить возврат чека на карту",
				action: "Откройте оплаченный счёт, нажмите «Оформить возврат» и оставьте безналичный способ — позиции плана откатятся автоматически.",
			},
			{
				symptom: "Завис кассовый аппарат или пропал интернет",
				action: "Оплата уже записана в смену, а чек встанет в очередь и напечатается сам после возвращения связи. При скидке 100% (итог 0 ₽) фискальный чек на кассу не уходит.",
			},
			{
				symptom: "Пациент просит справку на налоговый вычет",
				action: "Откройте карту пациента → Документы → Налоговый вычет: суммы оплат за год подставятся из кассы автоматически.",
			},
		],
		targetView: "finance",
		targetLabel: "Перейти в раздел",
		tourTrack: "accountant",
		hotkeys: ["F9", "Enter", "Ctrl+Enter"],
		synonyms: [
			"касса", "оплата", "сдача", "чек", "сплит", "наличные", "карта", "сбп", "qr", "депозит",
			"аванс", "возврат", "возврат чека", "отмена платежа", "смена", "закрыть смену",
			"вычет", "вычет 13%", "налог", "налоговый вычет", "ндфл", "справка", "не печатает", "счёт", "счет",
		],
	},
	{
		id: "warehouse_sanpin",
		legacyGuideIds: ["inventory", "sanpin"],
		roles: ["assistant", "admin", "owner"],
		roleLabels: ["Ассистент", "Администратор", "Руководитель"],
		readTimeLabel: "2 мин",
		title: "Склад, автосписание и пакетный автоклав",
		shortTitle: "Склад и автоклав",
		navSummary: "Приход, тихое списание и циклы",
		summary:
			"Снимает бумажную рутину с кабинета: расходники списываются в фоне по процедурам без остановки приёма, а цикл автоклавирования закрывается одной записью на партию.",
		illustrationId: "warehouse_sanpin",
		callouts: [
			{ number: 1, xPct: 53.5, yPct: 16.7, label: "Приходная накладная", hint: "Указывайте партию и срок годности при поставке расходников" },
			{ number: 2, xPct: 28, yPct: 11.7, label: "Остатки и тихое автосписание", hint: "Списание по техкарте не останавливает приём, даже если остаток в минусе" },
			{ number: 3, xPct: 7.5, yPct: 70, label: "Журнал автоклавирования", hint: "Отмечайте всю партию пакетов одной записью в разделе Стерилизация" },
		],
		assistantPrompt: "Объясни, как внести приход на склад, что делать при минусовом остатке и как провести цикл автоклава пакетом.",
		steps: [
			{
				number: 1,
				title: "Внесите приходную накладную с партией и сроком",
				detail: "Запишите количество и срок годности при поставке — сначала расходуются партии с ближайшим сроком.",
			},
			{
				number: 2,
				title: "Контролируйте тихое списание по процедурам",
				detail: "После приёма материалы списываются по техкарте. Если остаток ушёл в минус, работа врача не останавливается.",
			},
			{
				number: 3,
				title: "Закрывайте цикл автоклава пакетом",
				detail: "Проверьте сухость пакетов и цвет индикатора, затем отметьте всю партию одной записью в журнале автоклавирования.",
			},
		],
		troubleshooting: [
			{
				symptom: "Остаток материала ушёл в минус",
				action: "Приём продолжит работу без блокировок. В конце смены внесите приход по накладной или поправьте остаток в инвентаризации.",
			},
			{
				symptom: "Индикатор автоклава не сменил цвет или пакет влажный",
				action: "Партия не считается стерильной. Переупакуйте инструменты, запустите повторный цикл и отметьте брак в журнале.",
			},
		],
		targetView: "inventory",
		targetLabel: "Перейти в раздел",
		tourTrack: "senior_nurse",
		hotkeys: ["F8", "Ctrl+I"],
		synonyms: [
			"склад", "материалы", "расходники", "списание", "техкарта", "накладная", "остатки",
			"закупка", "инструменты", "инвентаризация", "стерилизация", "автоклав", "автоклавирование",
			"fefo", "индикатор", "журнал", "чистота",
		],
	},
	{
		id: "dental_lab",
		legacyGuideIds: ["dental_lab"],
		roles: ["doctor", "admin"],
		roleLabels: ["Врач", "Администратор"],
		readTimeLabel: "2 мин",
		title: "Зуботехническая лаборатория и наряды",
		shortTitle: "Лаборатория",
		navSummary: "Наряды VITA, примерки и сроки",
		summary:
			"Держит под контролем коронки, виниры и протезы: врач оформляет наряд с оттенком VITA и фото, а клиника отслеживает срок примерки и расчёт с техником.",
		illustrationId: "dental_lab",
		callouts: [
			{ number: 1, xPct: 93, yPct: 9.8, label: "Новый наряд и оттенок VITA", hint: "Задайте зубы, материал конструкции, цвет VITA и приложите фото" },
			{ number: 2, xPct: 35.8, yPct: 15.4, label: "Этапы и сроки примерки", hint: "Контролируйте работы в лаборатории и предупреждения за 24 часа" },
			{ number: 3, xPct: 84.5, yPct: 45.5, label: "Приёмка работы и коррекция", hint: "Принятый наряд учитывается в расчёте с техником и зарплате врача" },
		],
		assistantPrompt: "Как создать наряд в зуботехническую лабораторию с оттенком VITA и перевести его на коррекцию при переделке?",
		steps: [
			{
				number: 1,
				title: "Создайте новый наряд и выберите цвет зуба",
				detail: "Укажите номера зубов, материал конструкции, оттенок по шкале VITA (клавиша V) и прикрепите фото или цифровой скан STL/PLY.",
			},
			{
				number: 2,
				title: "Следите за статусом и сроком примерки",
				detail: "В списке нарядов видно, какие работы в лаборатории, а какие ждут примерку в ближайшие 24 часа.",
			},
			{
				number: 3,
				title: "Примите работу или оформите переделку",
				detail: "После приёмки сумма лаборатории учтётся в расчёте зарплаты врача, а при коррекции можно отправить наряд на доработку.",
			},
		],
		troubleshooting: [
			{
				symptom: "Лаборатория задерживает коронку перед визитом",
				action: "Напоминание появится в сводке смены заранее — администратор успеет перенести примерку до приезда пациента.",
			},
			{
				symptom: "Нужна коррекция оттенка или переделка",
				action: "Откройте наряд, переведите его на этап «Коррекция» и добавьте комментарий с новым фото.",
			},
		],
		targetView: "lab",
		targetLabel: "Перейти в раздел",
		tourTrack: "lab_technician",
		hotkeys: ["Ctrl+L", "V"],
		synonyms: [
			"лаборатория", "зтл", "наряд", "техник", "коронка", "винир", "протез",
			"vita", "вита", "оттенок", "цвет", "примерка", "слепок", "скан", "сроки", "переделка",
		],
	},
	{
		id: "ai_copilot",
		legacyGuideIds: [],
		roles: ["doctor", "admin", "assistant", "owner"],
		roleLabels: ["Врач", "Администратор", "Ассистент", "Руководитель"],
		readTimeLabel: "2 мин",
		title: "ИИ-ассистент на ПК и телефоне",
		shortTitle: "Ассистент",
		navSummary: "Команды голосом, контекст и откат",
		summary:
			"Выполняет рутину по голосовой или текстовой команде с учётом открытого экрана: обновляет формулу, собирает черновик дневника и сметы, синхронизирует историю между ПК и телефоном.",
		illustrationId: "ai_copilot",
		callouts: [
			{ number: 1, xPct: 75.5, yPct: 95.3, label: "Голосовая или текстовая команда", hint: "Ассистент видит текущий экран, пациента и выбранный зуб" },
			{ number: 2, xPct: 76, yPct: 68, label: "Готовые сценарии и шаги работы", hint: "Показывает конкретные зубы, услуги и суммы до сохранения" },
			{ number: 3, xPct: 91.3, yPct: 3.1, label: "Настройки доверия и откат шага", hint: "Оплаты и удаления требуют подтверждения, ошибочный шаг можно откатить" },
		],
		assistantPrompt: "Какие рабочие команды я могу давать ассистенту голосом и как отменить ошибочно применённый шаг?",
		steps: [
			{
				number: 1,
				title: "Поставьте задачу голосом или текстом",
				detail: "Ассистент уже видит открытую карту, зуб и раздел — скажите, что изменить или какое окно найти в расписании.",
			},
			{
				number: 2,
				title: "Просмотрите подготовленные шаги",
				detail: "Вы видите конкретные зубы, услуги и суммы до записи, а после выполнения получаете короткий отчёт текстом.",
			},
			{
				number: 3,
				title: "Подтвердите важное действие или отмените шаг",
				detail: "Оплаты, возвраты и удаления всегда требуют подтверждения. Ошибочное изменение можно откатить одной кнопкой.",
			},
		],
		troubleshooting: [
			{
				symptom: "Ассистент не расслышал номер зуба из-за шума в кабинете",
				action: "Уточните номер следующей фразой или нажмите «Отменить шаг» — карта вернётся к прежнему состоянию.",
			},
			{
				symptom: "Нужно продолжить диалог с телефона после приёма",
				action: "Откройте ассистента на мобильном устройстве — история диалогов синхронизирована с вашим рабочим ПК.",
			},
		],
		targetView: "visit",
		targetLabel: "Перейти в раздел",
		tourTrack: "solo_doctor",
		hotkeys: ["Ctrl+K"],
		synonyms: [
			"ии", "ассистент", "помощник", "голосовая команда", "голос", "команда", "диктовка",
			"черновик", "телефон", "мобильный", "история", "откат", "отменить", "копилот",
		],
	},
	{
		id: "lan_backup",
		legacyGuideIds: ["lan_mesh"],
		roles: ["owner", "admin", "doctor"],
		roleLabels: ["Руководитель", "Администратор", "Врач"],
		readTimeLabel: "2 мин",
		title: "Сеть кабинетов, офлайн и резервные копии",
		shortTitle: "Сеть и копии",
		navSummary: "Wi-Fi по QR, офлайн и бэкапы",
		summary:
			"Объединяет компьютеры и планшеты в локальной сети клиники без системного администратора, сохраняет приём при обрыве интернета и делает шифрованные резервные копии.",
		illustrationId: "lan_backup",
		callouts: [
			{ number: 1, xPct: 26, yPct: 45, label: "Разделы настроек клиники и сети", hint: "Добавляйте второй компьютер или планшет в ту же сеть Wi-Fi" },
			{ number: 2, xPct: 54, yPct: 36, label: "Шифрованные резервные копии", hint: "Ежедневный архив базы на внешний диск или в сетевую папку" },
			{ number: 3, xPct: 44.5, yPct: 18.5, label: "Восстановление и автономная работа", hint: "Записи и оплаты сохраняются локально при обрыве интернета" },
		],
		assistantPrompt: "Как подключить второй компьютер по Wi-Fi с помощью QR-кода и настроить ежедневные резервные копии?",
		steps: [
			{
				number: 1,
				title: "Подключите второй компьютер или планшет по Wi-Fi",
				detail: "На главном ПК работает локальный HTTPS-сервер https://dente.local:4443. Устройства в той же сети находят его автоматически; подтвердите подключение QR-кодом или 6-значным PIN.",
			},
			{
				number: 2,
				title: "Продолжайте работу без интернета",
				detail: "При обрыве связи записи, карты и оплаты сохраняются локально и синхронизируются автоматически после возвращения сети.",
			},
			{
				number: 3,
				title: "Настройте ежедневную резервную копию",
				detail: "В разделе Настройки → Резервные копии выберите внешний диск или сетевую папку для шифрованного архива.",
			},
		],
		troubleshooting: [
			{
				symptom: "Пропал интернет в клинике",
				action: "Работайте в обычном режиме по локальной сети. Когда провайдер вернёт связь, очередь сообщений и чеков уйдёт сама.",
			},
			{
				symptom: "Планшет или второй ПК не находят сервер",
				action: "Проверьте, что оба устройства в одной сети Wi-Fi. Если роутер блокирует обмен между клиентами, включите точку доступа Windows или введите IP сервера вручную.",
			},
		],
		targetView: "settings",
		targetSubTab: "clinic",
		targetLabel: "Перейти в раздел",
		tourTrack: "system_admin",
		hotkeys: ["F5"],
		synonyms: [
			"сеть", "вайфай", "wifi", "lan", "планшет", "второй компьютер", "офлайн", "пропал интернет",
			"нет интернета", "нет сети", "бэкап", "резервная копия", "копия", "восстановление", "pin", "qr",
		],
	},
	{
		id: "analytics_payroll",
		legacyGuideIds: ["analytics"],
		roles: ["owner"],
		roleLabels: ["Руководитель"],
		readTimeLabel: "2 мин",
		title: "Выручка, загрузка кресел и зарплаты",
		shortTitle: "Отчёты и зарплаты",
		navSummary: "Выручка, кресла, ЗП и доступы",
		summary:
			"Показывает экономику клиники за день и месяц: чистую выручку, загрузку кресел, расчёт сдельной зарплаты врачей с вычетами и права сотрудников.",
		illustrationId: "analytics_payroll",
		callouts: [
			{ number: 1, xPct: 29, yPct: 32, label: "Выручка, возвраты и средний чек", hint: "Ключевые показатели клиники обновляются прямо из кассовых смен" },
			{ number: 2, xPct: 32.5, yPct: 16.3, label: "Загрузка кресел и расчёт ЗП", hint: "Проценты врачей, лабораторные вычеты и перенос долга считаются автоматически" },
			{ number: 3, xPct: 59, yPct: 22, label: "Фильтр периода и права доступа", hint: "Закрывайте финансовую сводку от ролей, которым она не нужна" },
		],
		assistantPrompt: "Как проверить загрузку кресел, рассчитать сдельную зарплату врача с вычетом лаборатории и ограничить права доступа?",
		steps: [
			{
				number: 1,
				title: "Проверьте выручку и загрузку кресел",
				detail: "Сверьте оплаченные услуги за период, возвраты и пустые часы в расписании на одном экране.",
			},
			{
				number: 2,
				title: "Рассчитайте зарплату врачей за период",
				detail: "Откройте ведомость: программа сама учтёт проценты врача, расходы лаборатории, авансы и перенесёт остаток долга.",
			},
			{
				number: 3,
				title: "Настройте права сотрудников",
				detail: "В разделе Настройки → Сотрудники откройте каждой роли только её разделы, чтобы закрыть лишний доступ к выручке.",
			},
		],
		troubleshooting: [
			{
				symptom: "Видят ли врачи зарплату коллег?",
				action: "Нет. Врач видит только свои приёмы и собственные начисления, если руководитель не выдал доступ к сводке.",
			},
			{
				symptom: "В ведомости не сошлась сумма по ортопедической работе",
				action: "Проверьте, отмечен ли счёт как оплаченный и привязан ли наряд лаборатории к этому визиту.",
			},
			{
				symptom: "Нужно выгрузить отчёт для бухгалтерии",
				action: "Нажмите «Экспорт» вверху отчёта — таблица сохранится без ручной перебивки сумм.",
			},
		],
		targetView: "analytics",
		targetLabel: "Перейти в раздел",
		tourTrack: "owner",
		hotkeys: ["Ctrl+P"],
		synonyms: [
			"аналитика", "отчёт", "отчет", "отчёты", "отчеты", "выручка", "доход", "прибыль", "загрузка",
			"кресла", "средний чек", "зарплата", "процент врача", "ведомость", "начисления", "аванс", "права", "доступы",
		],
	},
	{
		id: "install_windows",
		legacyGuideIds: [],
		roles: ["owner", "admin", "doctor", "assistant"],
		roleLabels: ["Руководитель", "Администратор", "Врач", "Ассистент"],
		readTimeLabel: "2 мин",
		title: "Установка на Windows, обновления и диагностика",
		shortTitle: "Установка Windows",
		navSummary: "SmartScreen, 4 ГБ ОЗУ и база",
		summary:
			"Как поставить настольную программу DENTE на Windows 10/11, пройти защиту Windows без ошибок, безопасно обновиться с сохранением базы и выгрузить отчёт для поддержки.",
		illustrationId: "install_windows",
		preferSvgIllustration: true,
		callouts: [
			{ number: 1, xPct: 31, yPct: 12, label: "Запуск установщика и SmartScreen", hint: "Обычный установщик или папка без установки; при предупреждении Windows нажмите «Подробнее → Выполнить в любом случае»" },
			{ number: 2, xPct: 63, yPct: 12, label: "4 ГБ ОЗУ и сохранность базы", hint: "Экономичный режим включается сам, а при удалении папка с базой клиники (pgdata) не стирается" },
			{ number: 3, xPct: 95, yPct: 12, label: "Сеть :4443 и пакет диагностики", hint: "Локальный адрес https://dente.local:4443 и отчёт для поддержки без данных пациентов" },
		],
		assistantPrompt: "Объясни, как установить DENTE на Windows 10/11, пройти SmartScreen, сохранить базу при удалении и скачать пакет диагностики.",
		steps: [
			{
				number: 1,
				title: "Скачайте файл и подтвердите запуск в браузере и SmartScreen",
				detail: "Для компьютера с Windows 10 или 11 скачайте обычный установщик DENTE-Setup-0.1.0.exe (выбор папки и ярлыки) либо папку без установки DENTE-Portable-0.1.0.exe со страницы загрузки, полученной от службы внедрения. В Edge, Chrome или Яндекс Браузере подтвердите сохранение редкого файла. В окне SmartScreen «Система Windows защитила ваш компьютер» нажмите «Подробнее» → «Выполнить в любом случае». Установщик сам настраивает открытие снимков .dcm, .dicom и архивов .dente в программе.",
			},
			{
				number: 2,
				title: "Проверьте защиту Windows 11 (Smart App Control)",
				detail: "На свежих системах Windows 11 функция Smart App Control может блокировать неподписанный файл без кнопки «Выполнить в любом случае». Проверьте раздел «Безопасность Windows → Управление приложениями и браузером → Параметры интеллектуального управления приложениями» либо попросите администратора компьютера разрешить запуск.",
			},
			{
				number: 3,
				title: "Работа на 4 ГБ ОЗУ, обновление и удаление без потери базы",
				detail: "На компьютерах до 4,5 ГБ ОЗУ автоматически включается экономичный режим: программа уменьшает объём 3D-срезов, а при свободной памяти меньше 400 МБ разгружает фоновые задачи, не снижая приоритет кассы. Перед обновлением сохраняются резервная копия и снимок папки с базой клиники (pgdata) в backups/pre-update/. Если после запуска сервер не ответил за 60 секунд, база откатывается сама. При удалении программы папка с базой клиники (pgdata) не стирается.",
			},
			{
				number: 4,
				title: "Локальный адрес клиники и выгрузка пакета диагностики",
				detail: "Другие рабочие места и планшеты подключаются к главному компьютеру по адресу https://dente.local:4443 с локальным сертификатом клиники. Если адрес главного компьютера в сети изменится, сертификат обновится сам. Для разбора сбоев перейдите в Настройки → Диагностика и нажмите «Скачать пакет диагностики» — в архив попадают только технические отчёты, сводка очередей и журнал сбоев без данных пациентов и секретных ключей.",
			},
		],
		troubleshooting: [
			{
				symptom: "Windows 11 Smart App Control блокирует запуск до окна SmartScreen",
				action: "Откройте «Безопасность Windows → Управление приложениями и браузером → Параметры интеллектуального управления приложениями». На рабочих компьютерах с общей политикой обратитесь к администратору сети.",
			},
			{
				symptom: "Обновление завершилось ошибкой или экран стал чёрным",
				action: "Подождите до 60 секунд при запуске — при сбое папка с базой клиники (pgdata) автоматически восстанавливается из backups/pre-update/, а прежняя папка остаётся рядом. После двух сбоев видеодрайвера подряд программа переходит в безопасный режим графики (без аппаратного ускорения).",
			},
			{
				symptom: "Нужно отправить описание ошибки в службу поддержки",
				action: "Сделайте скриншот сочетанием Win+Shift+S так, чтобы на экране не было ФИО и контактов пациентов, приложите скачанный архив диагностики из Настроек и коротко опишите, после какого действия появилась ошибка.",
			},
		],
		targetView: "settings",
		targetSubTab: "diagnostics",
		targetLabel: "Перейти в раздел",
		tourTrack: "system_admin",
		hotkeys: ["Win+Shift+S"],
		synonyms: [
			"установка", "установить", "windows", "windows 10", "windows 11", "виндоус", "установщик",
			"dente-setup", "dente-portable", "переносная версия", "без установки", "удаление", "не стирается",
			"smartscreen", "смартскрин", "smart app control", "блокирует", "не запускается", "подпись",
			"edge", "chrome", "яндекс", "4 гб", "слабый пк", "обновление", "автообновление", "откат",
			"pgdata", "backups", "dente.local", "4443", "диагностика", "пакет диагностики", "техподдержка",
			"win+shift+s", "скриншот",
		],
	},
];

const LEGACY_TO_ARTICLE_MAP: Readonly<Record<string, KnowledgeArticleId>> = {
	quick_start: "quick_start",
	shift: "quick_start",
	schedule: "schedule",
	leads: "schedule",
	communications: "schedule",
	marketing: "schedule",
	medical_record: "medical_record",
	patients: "medical_record",
	visit: "medical_record",
	documents: "cashbox",
	odontogram: "odontogram_plans",
	treatment_plans: "odontogram_plans",
	pipeline: "odontogram_plans",
	odontogram_plans: "odontogram_plans",
	imaging: "imaging_cbct",
	imaging_cbct: "imaging_cbct",
	cashier: "cashbox",
	cashbox: "cashbox",
	finance: "cashbox",
	inventory: "warehouse_sanpin",
	sanpin: "warehouse_sanpin",
	scanner: "warehouse_sanpin",
	warehouse_sanpin: "warehouse_sanpin",
	dental_lab: "dental_lab",
	lab: "dental_lab",
	ai_copilot: "ai_copilot",
	lan_mesh: "lan_backup",
	lan_backup: "lan_backup",
	settings: "lan_backup",
	analytics: "analytics_payroll",
	analytics_payroll: "analytics_payroll",
	install_windows: "install_windows",
	install: "install_windows",
	windows: "install_windows",
	diagnostics: "install_windows",
};

export function resolveKnowledgeArticleId(rawId: string | null | undefined): KnowledgeArticleId {
	if (!rawId) return "quick_start";
	const normalized = rawId.trim().toLowerCase();
	return LEGACY_TO_ARTICLE_MAP[normalized] ?? "quick_start";
}

export function resolveKnowledgeArticleForView(view: AppView | string | null | undefined): KnowledgeArticleId {
	return resolveKnowledgeArticleId(view);
}

export function getKnowledgeArticleById(id: string | null | undefined): KnowledgeArticle {
	const resolved = resolveKnowledgeArticleId(id);
	const found = ILLUSTRATED_KB_ARTICLES.find((a) => a.id === resolved);
	if (found) return found;
	const fallback = ILLUSTRATED_KB_ARTICLES[0];
	if (!fallback) {
		throw new Error("Knowledge base catalog must contain at least one article");
	}
	return fallback;
}

function normalizeQuery(value: string): string {
	return value
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^a-zа-я0-9%\s-]/gi, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function scoreArticleMatch(
	article: KnowledgeArticle,
	normalizedQuery: string,
	queryWords: readonly string[],
): number {
	const normTitle = normalizeQuery(article.title);
	const normShort = normalizeQuery(article.shortTitle);
	const normSummary = normalizeQuery(article.summary);
	const normSynonyms = article.synonyms.map(normalizeQuery);
	const normHotkeys = article.hotkeys.map(normalizeQuery);
	const normSteps = article.steps.map((s) => normalizeQuery(`${s.title} ${s.detail}`));
	const normTroubles = article.troubleshooting.map((t) => normalizeQuery(`${t.symptom} ${t.action}`));

	let score = 0;

	if (normSynonyms.some((syn) => syn === normalizedQuery)) {
		score += 120;
	}
	if (normTitle === normalizedQuery || normShort === normalizedQuery) {
		score += 110;
	}
	if (normSynonyms.some((syn) => syn.includes(normalizedQuery) || (syn.length >= 4 && normalizedQuery.includes(syn)))) {
		score += 80;
	}
	if (normTitle.includes(normalizedQuery) || normShort.includes(normalizedQuery)) {
		score += 70;
	}
	if (normHotkeys.some((hk) => hk.includes(normalizedQuery))) {
		score += 55;
	}
	if (normSummary.includes(normalizedQuery)) {
		score += 45;
	}
	if (normSteps.some((step) => step.includes(normalizedQuery))) {
		score += 35;
	}
	if (normTroubles.some((item) => item.includes(normalizedQuery))) {
		score += 30;
	}

	if (score === 0 && queryWords.length > 0) {
		const allBlocks = [normTitle, normShort, normSummary, ...normSynonyms, ...normSteps, ...normTroubles];
		const allMatched = queryWords.every((word) => {
			const stem = word.length >= 5 ? word.slice(0, 5) : word;
			return allBlocks.some((block) => block.includes(word) || (stem.length >= 3 && block.includes(stem)));
		});
		if (allMatched) {
			score += 20;
			const synonymHits = queryWords.filter((word) =>
				normSynonyms.some((syn) => syn.includes(word) || (word.length >= 5 && syn.includes(word.slice(0, 5)))),
			).length;
			score += synonymHits * 10;
		}
	}

	return score;
}

export function searchKnowledgeArticles(
	query: string,
	roleFilter: KnowledgeRoleFilter = "all",
): readonly KnowledgeArticle[] {
	const roleScoped =
		roleFilter === "all"
			? ILLUSTRATED_KB_ARTICLES
			: ILLUSTRATED_KB_ARTICLES.filter((article) => article.roles.includes(roleFilter));

	const normalizedQuery = normalizeQuery(query);
	if (!normalizedQuery) return roleScoped;

	const queryWords = normalizedQuery.split(" ").filter((word) => word.length > 0);

	return roleScoped
		.map((article, index) => ({
			article,
			index,
			score: scoreArticleMatch(article, normalizedQuery, queryWords),
		}))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index))
		.map((entry) => entry.article);
}
