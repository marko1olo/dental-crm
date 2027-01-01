/**
 * apps/web/src/components/onboarding/roleOnboardingCatalog.ts
 *
 * Единый SSOT ролевых треков Онбординга 2.0 DENTE CRM (Wave W81, 08T §2.1).
 * - 5–8 конкретных, насыщенных практикой рабочих сценариев на каждую роль (0 воды и 0 чужих модулей).
 * - solo_doctor (8 шагов): ноль координаторов, зарплат, ассистентов врача, филиалов и ведомостей (8n).
 * - doctor (7 шагов): ноль кассы, оплат и P&L (8n).
 * - admin (7 шагов): ноль аналитики P&L (8n).
 * - assistant (5 шагов): точный переход в журнал автоклавирования (#scanner?subTab=sterilization).
 * - owner (7 шагов): канонические subTab (#settings/prices, #settings/staff, #settings/backup).
 * - accountant (5 шагов): кассовые смены, возвраты, вычет 13%, отчёты, зарплаты и сверка склада.
 * - curator (5 шагов): воронка планов лечения, 3 варианта сметы, координация записей, переписка и обращения (без кассы, P&L и удаления).
 * - call_center_operator (5 шагов): смена, обращения, запись и перенос, переписка и картотека (без кассы, P&L, удаления и диктовки).
 * - marketer (5 шагов): обращения, кампании, приглашения на повторный приём и аналитика каналов.
 * - dental_technician (5 шагов): наряды лаборатории, этапы, файлы, коррекции и сдача в клинику.
 * - Каждый шаг связан с валидным targetView (buildAppViewHashUrl), articleId, хоткеем и targetSelector маячка.
 */

import { buildAppViewHashUrl } from "../../router/hashRouteBus";
import type { AppView } from "../../utils/routeUtils";
import type { KnowledgeArticleId } from "../help/knowledgeArticlesData";

export type CanonicalOnboardingRoleKey =
	| "solo_doctor"
	| "doctor"
	| "admin"
	| "assistant"
	| "accountant"
	| "curator"
	| "call_center_operator"
	| "marketer"
	| "dental_technician"
	| "owner";

export interface RoleOnboardingStep {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly hotkey?: string | undefined;
	readonly targetView: AppView;
	readonly targetSubTab?: string | undefined;
	readonly targetSelector?: string | undefined;
	readonly beaconText?: string | undefined;
	readonly articleId: KnowledgeArticleId;
}

export interface RoleOnboardingTrack {
	readonly key: CanonicalOnboardingRoleKey;
	readonly roleLabel: string;
	readonly headline: string;
	readonly steps: readonly RoleOnboardingStep[];
}

export const ROLE_ONBOARDING_TRACKS: Readonly<
	Record<CanonicalOnboardingRoleKey, RoleOnboardingTrack>
> = {
	solo_doctor: {
		key: "solo_doctor",
		roleLabel: "Соло-врач",
		headline: "Освоение программы для частного кабинета",
		steps: [
			{
				id: "solo_schedule",
				title: "График работы и слоты",
				description: "Настройте рабочие часы и длительность слотов, чтобы расписание сразу открывалось на нужный день.",
				hotkey: "Space",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-view"], main',
				beaconText: "Переключайте день, неделю и длительность приёма в верхней панели расписания.",
				articleId: "schedule",
			},
			{
				id: "solo_quick_booking",
				title: "Быстрая запись и Cito",
				description: "Нажмите на свободное время для записи нового пациента или добавьте срочный приём Cito в окно.",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-new-appointment-btn"], [data-testid="schedule-view"], main',
				beaconText: "Нажмите на свободный слот или кнопку новой записи, чтобы записать пациента за 5 секунд.",
				articleId: "schedule",
			},
			{
				id: "solo_emr_norm",
				title: "Медкарта: норма и голос",
				description: "Нажмите Shift+N для заполнения нормы сразу, затем надиктуйте жалобы и лечение голосом у кресла.",
				hotkey: "Shift+N",
				targetView: "visit",
				targetSelector: '[data-testid="visit-workspace"], main',
				beaconText: "Кнопка «Норма» (Shift+N) заполняет здоровые параметры сразу, черновик сохраняется сам.",
				articleId: "medical_record",
			},
			{
				id: "solo_odontogram",
				title: "Формула зубов и молочный прикус",
				description: "Выделяйте зубы по одному или группой, отмечайте поверхности MODBL и переключайте детский прикус.",
				hotkey: "1..8",
				targetView: "visit",
				targetSelector: '[data-testid="odontogram-section"], [data-testid="visit-workspace"], main',
				beaconText: "Выделите несколько зубов сразу и примените состояние пакетом — отметка перейдёт в смету.",
				articleId: "odontogram_plans",
			},
			{
				id: "solo_plans",
				title: "Три тарифа и печать сметы",
				description: "Соберите Эконом, Оптимум и Премиум по этапам и распечатайте понятный план лечения клавишей Ctrl+P.",
				hotkey: "Ctrl+P",
				targetView: "visit",
				targetSelector: '[data-testid="treatment-plan-panel"], [data-testid="visit-workspace"], main',
				beaconText: "Сравните три варианта сметы с этапами и распечатайте выбранный тариф для пациента.",
				articleId: "odontogram_plans",
			},
			{
				id: "solo_imaging",
				title: "Снимки, КЛКТ и очередь",
				description: "Открывайте рентген и срезы в тёмном просмотрщике Darkroom, а спорные снимки привязывайте из очереди.",
				hotkey: "F7",
				targetView: "imaging",
				targetSelector: '[data-testid="imaging-workspace"], main',
				beaconText: "Непривязанные снимки ждут подтверждения в очереди — привяжите файл без создания дублей карты.",
				articleId: "imaging_cbct",
			},
			{
				id: "solo_cashbox",
				title: "Касса, сплит и вычет 13%",
				description: "Принимайте оплату наличными, картой, СБП или депозитом без ИНН физлица, оформляйте возврат и справку 13%.",
				hotkey: "F9",
				targetView: "finance",
				targetSelector: '[data-testid="finance-workspace"], main',
				beaconText: "Разделите счёт на несколько способов оплаты, закройте смену и распечатайте справку на вычет.",
				articleId: "cashbox",
			},
			{
				id: "solo_backup_helper",
				title: "Голосовой помощник и копии",
				description: "Ищите карты через Ctrl+K, давайте команды голосом и проверьте ежедневные шифрованные резервные копии.",
				hotkey: "Ctrl+K",
				targetView: "settings",
				targetSubTab: "backup",
				targetSelector: '[data-testid="settings-workspace"], main',
				beaconText: "Выберите папку для ежедневных шифрованных копий, чтобы база работала даже без интернета.",
				articleId: "lan_backup",
			},
		],
	},
	doctor: {
		key: "doctor",
		roleLabel: "Врач клиники",
		headline: "Освоение программы на смене врача",
		steps: [
			{
				id: "doctor_shift",
				title: "Смена и очередь пациентов",
				description: "Проверьте записи на сегодня, статусы прибытия и начните приём выбранного пациента клавишей Space.",
				hotkey: "Space",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-view"], main',
				beaconText: "Нажмите на карточку прибывшего пациента или Space, чтобы сразу открыть его визит.",
				articleId: "schedule",
			},
			{
				id: "doctor_emr",
				title: "Медкарта: норма и диктовка",
				description: "Включите физиологическую норму клавишей Shift+N и надиктуйте дневник голосом без ручного набора.",
				hotkey: "Shift+N",
				targetView: "visit",
				targetSelector: '[data-testid="visit-workspace"], main',
				beaconText: "Норма заполняет базовый осмотр сразу — уточните только жалобы, диагноз и лечение.",
				articleId: "medical_record",
			},
			{
				id: "doctor_odontogram",
				title: "Формула и пакетные отметки",
				description: "Выделяйте группу зубов на одонтограмме, отмечайте поверхности и переключайте молочный прикус.",
				hotkey: "1..8",
				targetView: "visit",
				targetSelector: '[data-testid="odontogram-section"], [data-testid="visit-workspace"], main',
				beaconText: "Выберите несколько зубов и назначьте состояние пакетом — позиции сразу появятся в плане.",
				articleId: "odontogram_plans",
			},
			{
				id: "doctor_plans",
				title: "Три тарифа и согласование",
				description: "Сравните три варианта сметы по этапам на экране и распечатайте согласованный план клавишей Ctrl+P.",
				hotkey: "Ctrl+P",
				targetView: "visit",
				targetSelector: '[data-testid="treatment-plan-panel"], [data-testid="visit-workspace"], main',
				beaconText: "Покажите пациенту Эконом, Оптимум и Премиум — итоговая сумма пересчитается сама.",
				articleId: "odontogram_plans",
			},
			{
				id: "doctor_imaging",
				title: "Снимки, КЛКТ и линейка",
				description: "Откройте 3D-срезы и панораму в Darkroom, измерьте высоту кости до канала и привяжите снимок к зубу.",
				hotkey: "F7",
				targetView: "imaging",
				targetSelector: '[data-testid="imaging-workspace"], main',
				beaconText: "Откройте снимок в тёмном просмотрщике и сохраните замеры кости в истории визита.",
				articleId: "imaging_cbct",
			},
			{
				id: "doctor_lab",
				title: "Наряды в лабораторию VITA",
				description: "Оформите наряд технику с оттенком по шкале VITA, фотопротоколом и контролем даты примерки.",
				hotkey: "Ctrl+L",
				targetView: "lab",
				targetSelector: '[data-testid="dental-lab-workspace"], main',
				beaconText: "Укажите номера зубов, оттенок VITA и дату примерки — просрочка появится в задачах заранее.",
				articleId: "dental_lab",
			},
			{
				id: "doctor_docs_ai",
				title: "Документы и ассистент с откатом",
				description: "Печатайте согласия и выписку по F12, а рутинные правки поручайте ИИ-ассистенту с кнопкой отката.",
				hotkey: "F12",
				targetView: "documents",
				targetSelector: '[data-testid="documents-workspace"], main',
				beaconText: "По F12 открывается печать комплекта документов, а любой шаг ассистента можно откатить.",
				articleId: "ai_copilot",
			},
		],
	},
	admin: {
		key: "admin",
		roleLabel: "Администратор",
		headline: "Освоение программы на стойке",
		steps: [
			{
				id: "admin_booking",
				title: "Запись, перенос и ожидание",
				description: "Записывайте на свободные окна, переносите визиты перетаскиванием и ведите лист ожидания.",
				hotkey: "Space",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-view"], main',
				beaconText: "Перетащите карточку на соседнее время для переноса или откройте лист ожидания.",
				articleId: "schedule",
			},
			{
				id: "admin_cito_confirm",
				title: "Срочный Cito и подтверждения",
				description: "Добавляйте пациентов с острой болью в ближайшее окно и отмечайте подтверждённые визиты.",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-view"], main',
				beaconText: "Отмечайте подтверждение визита в карточке, чтобы врач видел готовность очереди.",
				articleId: "schedule",
			},
			{
				id: "admin_card_docs",
				title: "Карта, договор и пакет ИДС",
				description: "Оформите контакты пациента и распечатайте договор с информированным согласием клавишей F12.",
				hotkey: "F12",
				targetView: "documents",
				targetSelector: '[data-testid="documents-workspace"], main',
				beaconText: "Реквизиты клиники и данные пациента подставляются в договор и согласия автоматически.",
				articleId: "medical_record",
			},
			{
				id: "admin_cashbox_split",
				title: "Сплит-оплата без ИНН физлиц",
				description: "Разделяйте чек между наличными, картой, СБП и депозитом по F9 — ИНН у физлица не требуется.",
				hotkey: "F9",
				targetView: "finance",
				targetSelector: '[data-testid="finance-workspace"], main',
				beaconText: "Выберите один или несколько способов оплаты и сверьте итог перед печатью чека.",
				articleId: "cashbox",
			},
			{
				id: "admin_refund_tax",
				title: "Возврат на карту и вычет 13%",
				description: "Оформляйте возврат из исходного чека без перекоса ящика и печатайте справку на налоговый вычет.",
				targetView: "finance",
				targetSelector: '[data-testid="finance-workspace"], main',
				beaconText: "Безналичный возврат вернётся на карту и не затронет остаток наличных в ящике.",
				articleId: "cashbox",
			},
			{
				id: "admin_close_shift",
				title: "Закрытие кассовой смены",
				description: "Сверьте наличные в ящике с итогом за день, проверьте зависшие визиты и сохраните отчёт смены.",
				targetView: "finance",
				targetSelector: '[data-testid="finance-workspace"], main',
				beaconText: "Сверьте наличные и безнал за день и закройте кассовую смену одной операцией.",
				articleId: "cashbox",
			},
			{
				id: "admin_search_ai",
				title: "Быстрый поиск и ассистент",
				description: "Находите карту по фамилии или телефону через Ctrl+K и используйте ассистента для подбора свободных окон.",
				hotkey: "Ctrl+K",
				targetView: "shift",
				targetSelector: '[data-testid="shift-workspace"], main',
				beaconText: "Нажмите Ctrl+K на любом экране, чтобы мгновенно найти пациента или нужное действие.",
				articleId: "ai_copilot",
			},
		],
	},
	assistant: {
		key: "assistant",
		roleLabel: "Ассистент и старшая медсестра",
		headline: "Освоение программы в кабинете и стерилизационной",
		steps: [
			{
				id: "assistant_chair_schedule",
				title: "Расписание кресла и набор",
				description: "Посмотрите процедуры на ближайшую смену, чтобы заранее подготовить лотки и расходники.",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-view"], main',
				beaconText: "Откройте колонку своего кресла, чтобы видеть порядок приёмов и подготовить наборы заранее.",
				articleId: "schedule",
			},
			{
				id: "assistant_autoclave",
				title: "Пакетный цикл автоклава",
				description: "Отметьте всю партию стерильных пакетов одной записью в журнале автоклавирования после проверки индикатора.",
				targetView: "scanner",
				targetSubTab: "sterilization",
				targetSelector: '[data-testid="sanpin-sterilization-journal"], main',
				beaconText: "Здесь открыт журнал автоклавирования: отметьте всю партию инструментов одной записью.",
				articleId: "warehouse_sanpin",
			},
			{
				id: "assistant_inventory_receipt",
				title: "Остатки и приход накладной",
				description: "Проверьте материалы с низким остатком и внесите поставку с номером партии и сроком годности.",
				hotkey: "F8",
				targetView: "inventory",
				targetSelector: '[data-testid="inventory-workspace"], main',
				beaconText: "Внесите приход по накладной — система автоматически списывает партии с ближайшим сроком.",
				articleId: "warehouse_sanpin",
			},
			{
				id: "assistant_bom_writeoff",
				title: "Тихое списание по техкарте",
				description: "Расходники списываются в фоне после приёма. Минусовой остаток не останавливает врача — внесите приход позже.",
				targetView: "inventory",
				targetSelector: '[data-testid="inventory-workspace"], main',
				beaconText: "Материалы с минусовым остатком подсвечены спокойно: скорректируйте их в конце смены.",
				articleId: "warehouse_sanpin",
			},
			{
				id: "assistant_unmatched_scans",
				title: "Очередь непривязанных снимков",
				description: "Сверяйте ФИО и год рождения у входящих рентгенов в очереди, чтобы привязать их к верной карте.",
				hotkey: "F7",
				targetView: "imaging",
				targetSelector: '[data-testid="imaging-workspace"], main',
				beaconText: "Откройте вкладку входящих снимков и привяжите спорные файлы к нужной карте пациента.",
				articleId: "imaging_cbct",
			},
		],
	},
	owner: {
		key: "owner",
		roleLabel: "Руководитель и главврач",
		headline: "Освоение программы для управления клиникой",
		steps: [
			{
				id: "owner_pricelist_team",
				title: "Прайс-лист, кресла и команда",
				description: "Загрузите актуальный прейскурант и добавьте врачей. После этого можно сразу записывать пациентов и считать смету.",
				targetView: "settings",
				targetSubTab: "prices",
				targetSelector: '[data-testid="settings-workspace"], main',
				beaconText: "Здесь настраивается прейскурант клиники — цены сразу появятся в планах лечения и кассе.",
				articleId: "quick_start",
			},
			{
				id: "owner_rbac_roles",
				title: "Права доступа по ролям",
				description: "Настройте роли и права сотрудников: закройте финансовую сводку от ролей, которым она не нужна в работе.",
				targetView: "settings",
				targetSubTab: "staff",
				targetSelector: '[data-testid="settings-workspace"], main',
				beaconText: "Назначьте каждому сотруднику свою роль, чтобы скрыть лишние экраны и выручку.",
				articleId: "analytics_payroll",
			},
			{
				id: "owner_revenue_load",
				title: "Выручка, загрузка и возвраты",
				description: "Контролируйте чистую выручку, загрузку кресел и возвраты из кассовых смен на одном экране.",
				targetView: "analytics",
				targetSelector: '[data-testid="analytics-workspace"], main',
				beaconText: "Сводка обновляется прямо из проведённых кассовых смен и расписания кресел.",
				articleId: "analytics_payroll",
			},
			{
				id: "owner_payroll",
				title: "Сдельная зарплата врачей",
				description: "Задайте проценты врачей, правила скидок, лабораторные вычеты и перенос авансов в ведомости.",
				targetView: "analytics",
				targetSelector: '[data-testid="analytics-workspace"], main',
				beaconText: "Ведомость учитывает оплаченные услуги, наряды лаборатории, аренду кресла и авансы.",
				articleId: "analytics_payroll",
			},
			{
				id: "owner_ops_control",
				title: "Склад, лаборатория и задачи",
				description: "Следите за остатками расходников, сроками примерок в лаборатории и открытыми задачами клиники.",
				targetView: "inventory",
				targetSelector: '[data-testid="inventory-workspace"], main',
				beaconText: "Проверьте критические остатки и просроченные работы в одном рабочем контуре.",
				articleId: "warehouse_sanpin",
			},
			{
				id: "owner_lan_wifi",
				title: "Сеть кабинетов по Wi-Fi",
				description: "Подключите компьютеры кабинетов и планшеты по QR-коду или 6-значному PIN с автономной работой без интернета.",
				targetView: "settings",
				targetSubTab: "clinic",
				targetSelector: '[data-testid="settings-workspace"], main',
				beaconText: "Сформируйте QR-код подключения, чтобы связать кабинеты в единой локальной сети клиники.",
				articleId: "lan_backup",
			},
			{
				id: "owner_backups",
				title: "Ежедневные шифрованные копии",
				description: "Настройте автоматическое сохранение шифрованной резервной копии базы на внешний диск или в сетевую папку.",
				targetView: "settings",
				targetSubTab: "backup",
				targetSelector: '[data-testid="settings-workspace"], main',
				beaconText: "Проверьте расписание резервных копий и сделайте тестовую выгрузку архива.",
				articleId: "lan_backup",
			},
		],
	},
	accountant: {
		key: "accountant",
		roleLabel: "Бухгалтер",
		headline: "Освоение программы для учёта и расчётов",
		steps: [
			{
				id: "accountant_cash_shifts",
				title: "Кассовые смены и сверка оплат",
				description: "Проверяйте открытые и закрытые смены, наличные в ящике и платежи картой или по СБП.",
				hotkey: "F9",
				targetView: "finance",
				targetSelector: '[data-testid="finance-workspace"], main',
				beaconText: "Сверяйте итоги кассовых смен по способам оплаты и расхождения по наличным.",
				articleId: "cashbox",
			},
			{
				id: "accountant_refunds_tax",
				title: "Возвраты и справки на вычет 13%",
				description: "Оформляйте возврат из исходного чека без перекоса ящика и печатайте справки на налоговый вычет.",
				targetView: "finance",
				targetSelector: '[data-testid="finance-workspace"], main',
				beaconText: "Безналичный возврат не трогает наличные в ящике, а вычет считается только по оплаченным услугам.",
				articleId: "cashbox",
			},
			{
				id: "accountant_reports",
				title: "Выручка, возвраты и выгрузка отчётов",
				description: "Отслеживайте выручку, средний чек и возвраты за период, выгружайте таблицы для учёта.",
				targetView: "analytics",
				targetSelector: '[data-testid="analytics-workspace"], main',
				beaconText: "Выберите нужный период и выгрузите сводку без ручной перебивки сумм.",
				articleId: "analytics_payroll",
			},
			{
				id: "accountant_payroll",
				title: "Зарплатная ведомость врачей",
				description: "Проверяйте начисления по ставкам врачей, удержания за лабораторию, авансы и перенос остатка.",
				targetView: "analytics",
				targetSelector: '[data-testid="analytics-workspace"], main',
				beaconText: "В ведомости видно каждую оплаченную услугу, вычет лаборатории и перенос долга.",
				articleId: "analytics_payroll",
			},
			{
				id: "accountant_inventory_docs",
				title: "Сверка поставок и остатков склада",
				description: "Проверяйте приходные накладные, списания по техкартам и акты расхождений в конце месяца.",
				targetView: "inventory",
				targetSelector: '[data-testid="inventory-workspace"], main',
				beaconText: "Сверяйте проведённые накладные и корректировки остатков перед закрытием периода.",
				articleId: "warehouse_sanpin",
			},
		],
	},
	curator: {
		key: "curator",
		roleLabel: "Куратор лечения",
		headline: "Освоение программы для сопровождения пациентов",
		steps: [
			{
				id: "curator_pipeline",
				title: "Воронка планов лечения",
				description: "Отслеживайте этапы согласования комплексных планов и отмечайте пациентов, которые ждут решения.",
				targetView: "pipeline",
				targetSelector: 'main',
				beaconText: "Открывайте карточку плана прямо из воронки, чтобы уточнить статус и следующий контакт.",
				articleId: "odontogram_plans",
			},
			{
				id: "curator_present_plans",
				title: "Картотека и три варианта сметы",
				description: "Показывайте пациенту сравнение вариантов Эконом, Оптимум и Премиум со сроками и этапами из его карты.",
				targetView: "patients",
				targetSelector: 'main',
				beaconText: "Откройте нужную карту пациента, чтобы сравнить три варианта лечения и обсудить план.",
				articleId: "odontogram_plans",
			},
			{
				id: "curator_schedule_coord",
				title: "Координация записей и этапов",
				description: "Подбирайте удобные окна между этапами лечения, переносите визиты и отмечайте подтверждение прихода.",
				hotkey: "Space",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-view"], main',
				beaconText: "Выберите свободное время для следующего этапа лечения и отметьте подтверждение визита.",
				articleId: "schedule",
			},
			{
				id: "curator_communications",
				title: "Сообщения, памятки и напоминания",
				description: "Отправляйте согласованную смету, памятки после приёма и напоминания в одном окне переписки.",
				targetView: "communications",
				targetSelector: 'main',
				beaconText: "Вся история сообщений хранится рядом с картой пациента — договорённости не теряются.",
				articleId: "quick_start",
			},
			{
				id: "curator_leads_intake",
				title: "Обращения и запись на консультацию",
				description: "Разбирайте заявки с сайта и звонков, фиксируйте запрос пациента и переводите его в расписание.",
				targetView: "leads",
				targetSelector: 'main',
				beaconText: "Отметьте источник обращения и сразу передайте пациента на первичную консультацию.",
				articleId: "leads_marketing",
			},
		],
	},
	call_center_operator: {
		key: "call_center_operator",
		roleLabel: "Оператор колл-центра",
		headline: "Освоение программы для приёма звонков и записи",
		steps: [
			{
				id: "call_center_shift",
				title: "Смена и быстрый поиск",
				description: "Проверяйте задачи на звонки на экране смены и находите карту по фамилии или телефону через Ctrl+K.",
				hotkey: "Ctrl+K",
				targetView: "shift",
				targetSelector: '[data-testid="shift-workspace"], main',
				beaconText: "Нажмите Ctrl+K на любом экране, чтобы сразу найти пациента по номеру телефона или фамилии.",
				articleId: "quick_start",
			},
			{
				id: "call_center_leads",
				title: "Обращения с сайта и звонков",
				description: "Разбирайте новые заявки, уточняйте повод обращения и отмечайте статус контакта до перевода в запись.",
				targetView: "leads",
				targetSelector: 'main',
				beaconText: "Фиксируйте результат звонка прямо в карточке обращения, чтобы ни одна заявка не потерялась.",
				articleId: "leads_marketing",
			},
			{
				id: "call_center_schedule",
				title: "Запись, перенос и подтверждение",
				description: "Подбирайте свободные окна по расписанию врачей, переносите визиты и отмечайте подтверждение прихода.",
				hotkey: "Space",
				targetView: "schedule",
				targetSelector: '[data-testid="schedule-view"], main',
				beaconText: "Выберите свободное время в сетке, чтобы записать пациента или перенести визит.",
				articleId: "schedule",
			},
			{
				id: "call_center_communications",
				title: "Переписка и напоминания",
				description: "Отвечайте на сообщения пациентов и отправляйте напоминания о предстоящем приёме в одном окне.",
				targetView: "communications",
				targetSelector: 'main',
				beaconText: "Вся переписка по визиту хранится в истории пациента и видна администратору на стойке.",
				articleId: "quick_start",
			},
			{
				id: "call_center_patients",
				title: "Картотека и контакты пациентов",
				description: "Открывайте карту пациента, проверяйте номер телефона и прошлые визиты перед повторной записью.",
				targetView: "patients",
				targetSelector: 'main',
				beaconText: "Сверяйте телефон и историю визитов перед подтверждением, чтобы не создавать дубли карт.",
				articleId: "quick_start",
			},
		],
	},
	marketer: {
		key: "marketer",
		roleLabel: "Маркетолог",
		headline: "Освоение программы для привлечения пациентов",
		steps: [
			{
				id: "marketer_leads",
				title: "Воронка обращений и источники",
				description: "Смотрите входящие заявки с сайта, звонков и мессенджеров, отмечайте статус и рекламный источник.",
				targetView: "leads",
				targetSelector: 'main',
				beaconText: "Проверяйте, откуда приходят обращения и сколько заявок дошло до записи.",
				articleId: "leads_marketing",
			},
			{
				id: "marketer_campaigns",
				title: "Акции и источники привлечения",
				description: "Настраивайте рекламные кампании, предложения и промокоды с привязкой к источнику обращения.",
				targetView: "marketing",
				targetSelector: 'main',
				beaconText: "Следите за активными кампаниями и источниками записей на одном экране.",
				articleId: "leads_marketing",
			},
			{
				id: "marketer_communications",
				title: "Повторные приглашения и отзывы",
				description: "Запускайте приглашения на профилактическую гигиену и запросы отзывов пациентам с активным согласием.",
				targetView: "communications",
				targetSelector: 'main',
				beaconText: "Перед рассылкой система сама проверяет, дал ли пациент согласие на сообщения.",
				articleId: "quick_start",
			},
			{
				id: "marketer_analytics",
				title: "Конверсия каналов записи",
				description: "Сравнивайте доходимость и возвратность пациентов по каждому рекламному каналу за период.",
				targetView: "analytics",
				targetSelector: '[data-testid="analytics-workspace"], main',
				beaconText: "Оценивайте эффективность каналов по реальным записям и закрытым визитам.",
				articleId: "analytics_payroll",
			},
			{
				id: "marketer_search_helper",
				title: "Быстрый переход и помощник",
				description: "Открывайте нужный раздел через Ctrl+K и запрашивайте сводки по заявкам у ассистента.",
				hotkey: "Ctrl+K",
				targetView: "shift",
				targetSelector: '[data-testid="shift-workspace"], main',
				beaconText: "Нажмите Ctrl+K на любом экране, чтобы перейти к нужной воронке или отчёту.",
				articleId: "ai_copilot",
			},
		],
	},
	dental_technician: {
		key: "dental_technician",
		roleLabel: "Зубной техник",
		headline: "Освоение программы для работы с нарядами",
		steps: [
			{
				id: "lab_tech_orders",
				title: "Входящие наряды и оттенок VITA",
				description: "Открывайте новые наряды от врачей: номера зубов, материал конструкции, цвет по шкале VITA и срок сдачи.",
				hotkey: "Ctrl+L",
				targetView: "lab",
				targetSelector: '[data-testid="dental-lab-workspace"], main',
				beaconText: "В каждом наряде сразу указаны врач, нужные зубы, оттенок VITA и дата примерки.",
				articleId: "dental_lab",
			},
			{
				id: "lab_tech_stages",
				title: "Обновление этапов изготовления",
				description: "Переводите наряд по этапам от моделирования до примерки, чтобы врач видел статус без лишних звонков.",
				targetView: "lab",
				targetSelector: '[data-testid="dental-lab-workspace"], main',
				beaconText: "Смените статус в карточке наряда — клиника сразу увидит обновление.",
				articleId: "dental_lab",
			},
			{
				id: "lab_tech_files",
				title: "Фото готовой работы и 3D-файлы",
				description: "Прикрепляйте фотографии конструкции и цифровые сканы к наряду перед отправкой в клинику.",
				targetView: "lab",
				targetSelector: '[data-testid="dental-lab-workspace"], main',
				beaconText: "Добавьте снимок готовой работы прямо в карточку заказа, чтобы врач согласовал посадку заранее.",
				articleId: "dental_lab",
			},
			{
				id: "lab_tech_rework",
				title: "Комментарии и коррекции",
				description: "Отслеживайте замечания врача по оттенку или контактам и берите наряды на коррекцию с историей правок.",
				targetView: "lab",
				targetSelector: '[data-testid="dental-lab-workspace"], main',
				beaconText: "Все комментарии к доработке хранятся внутри наряда — детали не теряются в переписке.",
				articleId: "dental_lab",
			},
			{
				id: "lab_tech_delivery",
				title: "Передача готовой работы в клинику",
				description: "Отметьте наряд готовым к выдаче, чтобы администратор подтвердил визит пациента на примерку.",
				targetView: "lab",
				targetSelector: '[data-testid="dental-lab-workspace"], main',
				beaconText: "После отметки «Готово» клиника получит сигнал подтвердить приём на установку.",
				articleId: "dental_lab",
			},
		],
	},
};

export function resolveOnboardingRoleKey(
	role: string | null | undefined,
	clinicMode?: string | null | undefined,
): CanonicalOnboardingRoleKey {
	const normalizedRole = role?.trim().toLowerCase() ?? "doctor";
	const normalizedMode = clinicMode?.trim().toLowerCase() ?? "";

	if (normalizedRole === "solo_doctor") {
		return "solo_doctor";
	}
	if (
		(normalizedMode === "solo_doctor" || normalizedMode === "one_chair") &&
		(normalizedRole === "doctor" || normalizedRole === "owner")
	) {
		return "solo_doctor";
	}
	if (
		normalizedRole === "owner" ||
		normalizedRole === "head_doctor" ||
		normalizedRole === "chief_doctor" ||
		normalizedRole === "manager" ||
		normalizedRole === "system_admin"
	) {
		return "owner";
	}
	if (
		normalizedRole === "registrar" ||
		normalizedRole === "admin" ||
		normalizedRole === "administrator" ||
		normalizedRole === "senior_admin"
	) {
		return "admin";
	}
	if (
		normalizedRole === "call_center" ||
		normalizedRole === "call_center_operator"
	) {
		return "call_center_operator";
	}
	if (normalizedRole === "curator") {
		return "curator";
	}
	if (normalizedRole === "assistant" || normalizedRole === "senior_nurse") {
		return "assistant";
	}
	if (
		normalizedRole === "accountant" ||
		normalizedRole === "financier" ||
		normalizedRole === "finance" ||
		normalizedRole === "bookkeeper"
	) {
		return "accountant";
	}
	if (
		normalizedRole === "marketer" ||
		normalizedRole === "marketing" ||
		normalizedRole === "smm"
	) {
		return "marketer";
	}
	if (
		normalizedRole === "dental_technician" ||
		normalizedRole === "lab_technician" ||
		normalizedRole === "technician" ||
		normalizedRole === "ztl"
	) {
		return "dental_technician";
	}
	return "doctor";
}

export function getRoleOnboardingTrack(
	role: string | null | undefined,
	clinicMode?: string | null | undefined,
): RoleOnboardingTrack {
	return ROLE_ONBOARDING_TRACKS[resolveOnboardingRoleKey(role, clinicMode)];
}

export function buildOnboardingStepTargetHash(step: RoleOnboardingStep): string {
	return buildAppViewHashUrl({
		view: step.targetView,
		...(step.targetSubTab ? { subTab: step.targetSubTab } : {}),
	});
}

export function pluralizeOnboardingSteps(count: number): string {
	const abs = Math.abs(count) % 100;
	const mod10 = abs % 10;
	if (abs >= 11 && abs <= 19) {
		return `${count} шагов`;
	}
	if (mod10 === 1) {
		return `${count} шаг`;
	}
	if (mod10 >= 2 && mod10 <= 4) {
		return `${count} шага`;
	}
	return `${count} шагов`;
}
