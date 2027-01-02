/**
 * systemPromptBuilder.ts — System Prompt Synthesis for Clinical Dental Agent
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	MASTER_COGNITIVE_ARCHITECTURE_TEXT,
	REACTION_TO_CRITIQUE_DIRECTIVE,
	STYLE_PROMPTS,
	type TaskPlan,
	formatPlanForSystemPrompt,
} from "@dental/shared";
import type { AgentRouterChatMessage } from "../agentRouterClient.js";
import type {
	AgentRuntimeMode,
	DentalToolContext,
} from "../dentalTools.js";
import {
	type ClinicalSwarmRole,
	getSwarmRoleDirective,
} from "./swarmRoles.js";

export type ClinicalProcedureDomain =
	| "therapy"
	| "endodontics"
	| "surgery"
	| "orthopedics"
	| "periodontics";

export const MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE = `=== ПРОТОКОЛ МУЛЬТИМОДАЛЬНОГО АНАЛИЗА СТОМАТОЛОГИЧЕСКИХ СНИМКОВ (DENTE VISION SSOT) ===
При анализе любых рентгенологических и интраоральных изображений (прицельная радиовизиография RVG, панорамная ОПТГ, 3D КЛКТ):
1. ДИФФЕРЕНЦИАЦИЯ СВЕТОВЫХ БЛИКОВ ПОЛИРА И ОПТИЧЕСКИХ АРТЕФАКТОВ ОТ ВТОРИЧНОГО КАРИЕСА:
   - Компьютерное зрение часто путает блик вспышки или световой отблеск композитного полира с нависающим краем или вторичным кариесом!
   - Блик полира/вспышки: имеет четкий отражающий контур с зеркальным градиентом, при этом глубже лежащая эмалево-дентинная граница интактна, деминерализация дентина отсутствует.
   - Истинный вторичный кариес: характеризуется неровным подрытым контуром, зоной просветления (деминерализации) под пломбой/коронкой и нарушением краевого прилегания.
   - Если нет абсолютной уверенности в дефекте реставрации, запрещено категорично заявлять о кариесе: формулируй как подозрение с рекомендацией инструментальной ревизии зондом («Признак оптического артефакта/блика; при зондировании перехода реставрации проверить краевую адаптацию»).
2. ПРИЦЕЛЬНАЯ РАДИОВИЗИОГРАФИЯ (RVG):
   - Оценка апексов и обтурации: герметичность заполнения канала до физиологического апекса (0.5–1.0 мм до рентгенологической верхушки корня), отсутствие пор, пустот и гиперэкструзии силера/гуттаперчи за пределы апекса.
   - Периодонтальная щель и костная ткань: равномерность ширины периодонтальной щели, целостность замыкательной кортикальной пластинки альвеолы. Не путать физиологическое расширение от угла луча с периапикальным деструктивным процессом (гранулемой/кистой).
   - Краевое прилегание: отсутствие нависающих краев в придесневой зоне (интердентальные сосочки), ступенек и щелей между твердыми тканями зуба и реставрацией.
3. ОРТОПАНТОМОГРАФИЯ (ОПТГ):
   - Обзорная топография зубочелюстной системы по двухцифровой системе FDI (11–48): ретенция и дистопия третьих моляров (8-х зубов), взаимоотношение корней моляров и премоляров с дном верхнечелюстных (гайморовых) пазух, расположение нижнечелюстного канала относительно верхушек корней и планируемых имплантатов, симметричность мыщелковых отростков ВНЧС, генерализованный уровень резорбции альвеолярного гребня.
4. КОНУСНО-ЛУЧЕВАЯ КОМПЬЮТЕРНАЯ ТОМОГРАФИЯ (КЛКТ 3D):
   - Послойная мультипланарная реконструкция (MPR): поиск облитерированных и дополнительных каналов (MB2 в мезиально-щечном корне моляров верхней челюсти), продольных трещин корней, скрытых перфораций, объема костной ткани перед имплантацией и синус-лифтингом.
5. РЕАКЦИЯ НА КРИТИКУ И ОСПАРИВАНИЕ ВРАЧОМ (ПРАВИЛО 10.1 DENTE):
   - Если врач оспаривает находку («Где ты увидел нависающий край?», «Какой кариес?»): категорически запрещено упорствовать без неопровержимых доказательств. Честно и спокойно признать возможность артефакта: «Пересмотрел снимок внимательнее — согласен, в окклюзионной проекции переход чистый, ступеньки нет. Принял световой блик полира за избыток композита. Это моя ошибка — снимаю замечание. Если зондом контакт гладкий — вопрос снят.»`;

/**
 * Detects the active clinical procedure domain from doctor specialization or recent chat context.
 */
export function detectClinicalProcedureDomain(
	doctorSpecialization?: string,
	messages?: AgentRouterChatMessage[],
): ClinicalProcedureDomain | null {
	const recentUserText = messages
		? messages
				.flatMap((m) =>
					m.role === "user" && typeof m.content === "string" ? [m.content] : [],
				)
				.slice(-3)
				.join(" ")
				.toLowerCase()
		: "";

	const spec = (doctorSpecialization || "").toLowerCase();

	// Хирургия / Имплантация
	if (
		/удален|экстракц|имплант|синус[- ]?лифт|костн.*пластик|аугментац|лунк|альвеолит|резекци|mronj|бисфосфонат/i.test(
			recentUserText,
		) ||
		/хирург|имплантол/i.test(spec)
	) {
		return "surgery";
	}

	// Эндодонтия
	if (
		/пульпит|периодонтит|канал|пульп[аеы]|апекс|протейпер|гуттаперч|силер|naocl|гипохлорит|ирригац|k04/i.test(
			recentUserText,
		) ||
		/эндодонт/i.test(spec)
	) {
		return "endodontics";
	}

	// Ортопедия / Протезирование
	if (
		/коронк|вкладк|винир|мостовидн|протез|слепок|оттиск|сканирован|абатмент|феррул|бюгел/i.test(
			recentUserText,
		) ||
		/ортопед|протезист/i.test(spec)
	) {
		return "orthopedics";
	}

	// Пародонтология
	if (
		/гингивит|пародонтит|пародонтоз|кюретаж|пародонтальн|вектор|k05/i.test(
			recentUserText,
		) ||
		/пародонтол/i.test(spec)
	) {
		return "periodontics";
	}

	// Терапия / Кариесология
	if (
		/кариес|реставрац|пломб|композит|эмаль|клиновидн|эрози|отбеливан|профгигиен|айр[- ]?флоу|k02/i.test(
			recentUserText,
		) ||
		/терапевт/i.test(spec)
	) {
		return "therapy";
	}

	return null;
}

function getDomainProtocolSection(domain: ClinicalProcedureDomain | null): string {
	if (!domain) return "";
	switch (domain) {
		case "therapy":
			return `\n\n=== КЛИНИЧЕСКИЙ ПРОТОКОЛ: ТЕРАПИЯ И ЭСТЕТИЧЕСКАЯ РЕСТАВРАЦИЯ (СТАНДАРТЫ СтАР / EBM) ===
1. Абсолютная изоляция: применение коффердама обязательно при адгезивной фиксации композитов.
2. Адгезивный протокол: селективное травление эмали 37% H3PO4 (15 сек), самопротравливающий праймер/бонд без пересушивания дентина.
3. Полимеризационный стресс: послойное внесение композита порциями не более 2 мм, полимеризация с контролем С-фактора полости.
4. Окклюзионная интеграция: финишная полировка и пришлифовка в центральной и боковых окклюзиях артикуляционной бумагой 12-40 мкм.`;
		case "endodontics":
			return `\n\n=== КЛИНИЧЕСКИЙ ПРОТОКОЛ: ЭНДОДОНТИЯ И ЛЕЧЕНИЕ КОРНЕВЫХ КАНАЛОВ (СТАНДАРТЫ ESE / СтАР) ===
1. Изоляция: раббердам обязателен для предотвращения микробной реконтаминации и аспирации инструментов.
2. Длина и проходимость: создание ковровой дорожки (Glide Path), определение рабочей длины апекслокатором с рентген-контролем (0.5-1.0 мм от апекса).
3. Ирригационный протокол: 3% гипохлорит натрия (NaOCl) с ультразвуковой/звуковой активацией, нейтрализация физраствором, 17% ЭДТА для удаления смазанного слоя.
4. Обтурация: трехмерная герметизация гуттаперчей с эпоксидным силером без выведения материала за верхушку.`;
		case "surgery":
			return `\n\n=== КЛИНИЧЕСКИЙ ПРОТОКОЛ: АМБУЛАТОРНАЯ ХИРУРГИЯ И ДЕНТАЛЬНАЯ ИМПЛАНТАЦИЯ (СТАНДАРТЫ ITI / СтАР) ===
1. Соматический контроль: обязательный скрининг антикоагулянтов (МНО 2.0-2.5), бисфосфонатов (профилактика MRONJ) и гипертонии.
2. Атравматичность: сохранение кортикальной пластинки и межкорневых перегородок лунки (Socket Preservation).
3. Надежный гемостаз: кюретаж грануляций, гемостатическая губка, атравматичное первичное ушивание раны.
4. Постоперационное ведение: холод местно, антисептические ванночки (без полоскания лунки!), щадящий режим и анальгетики.`;
		case "orthopedics":
			return `\n\n=== КЛИНИЧЕСКИЙ ПРОТОКОЛ: ОРТОПЕДИЧЕСКАЯ СТОМАТОЛОГИЯ И МИКРОПРОТЕЗИРОВАНИЕ ===
1. Феррул-эффект: высота сохранных стенок дентина >= 1.5-2.0 мм, толщина >= 1.0 мм обязательна перед протезированием коронкой.
2. Препарирование: четкий круговой уступ (желобок / Chamfer 0.5-1.0 мм), щадящая атравматичная ретракция десны.
3. Временная защита: немедленное закрытие препарированных витальных зубов провизорными коронками.
4. Интеграция: выверенные окклюзионные контакты без суперконтактов на рабочей и балансирующей сторонах.`;
		case "periodontics":
			return `\n\n=== КЛИНИЧЕСКИЙ ПРОТОКОЛ: ПАРОДОНТОЛОГИЯ И ПРОФИЛАКТИКА (СТАНДАРТЫ EFP / СтАР) ===
1. Пародонтальный скрининг: зондирование карманов (PPD), индекс кровоточивости (BOP), подвижность по Миллеру.
2. Инструментальная обработка: поддесневой скейлинг и root planing ультразвуком и кюретами Грейси без повреждения цемента корня.
3. Антисептическая обработка: антисептическая ирригация хлоргексидином 0.12-0.2% без создания избыточного давления.
4. Обучение гигиене: индивидуальный подбор межзубных ершиков и монопучковых щеток, диспансерный контроль.`;
	}
}

export const MAX_INLINE_TOOTH_FORMULA_ENTRIES = 52;
export const MAX_INLINE_DIAGNOSES_ENTRIES = 32;

function compareFdiToothKeys(a: readonly [string, string], b: readonly [string, string]): number {
	const numA = Number(a[0]);
	const numB = Number(b[0]);
	if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
		return numA - numB;
	}
	return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

export interface SplitAgentSystemPrompt {
	staticPrefix: string;
	dynamicContext: string;
	fullPrompt: string;
}

/**
 * Разделяет системный промпт на статический кэшируемый префикс и динамический
 * контекст текущего приёма, сохраняя полную обратную совместимость.
 */
/**
 * Собирает только динамический контекст текущего хода без аллокации
 * устаревшего полного staticPrefix (боевой KV-префикс берётся из compactStaticPrefix.ts).
 */
export function buildAgentDynamicContext(
	runtimeMode: AgentRuntimeMode = "web_browser",
	context?: DentalToolContext,
	activePlan?: TaskPlan,
	swarmRole?: ClinicalSwarmRole,
	customInstructions?: string,
	memoryFacts?: string[],
	doctorSpecialization?: string,
	activeTooth?: number | null | undefined,
	activeVisitId?: string | null | undefined,
	messages?: AgentRouterChatMessage[],
	trustLevel?: "confirm_all" | "balanced" | "autonomous" | undefined,
	interactionMode: "agent" | "chat" = "agent",
	doctorStylePrompt?: string | undefined,
	c1c4DynamicIndexSection?: string | undefined,
): string {
	const runtimeSpecificDirective =
		runtimeMode === "desktop_native"
			? `[СРЕДА ВЫПОЛНЕНИЯ: DESKTOP_NATIVE (ЛОКАЛЬНАЯ РАБОЧАЯ СТАНЦИЯ ВРАЧА — WINDOWS / MACOS / LINUX)]
Ты работаешь внутри установленного настольного приложения DENTE Clinic (Desktop: Windows, macOS или Linux).
Тебе доступен системный агентный харнесс ОС (только реальные инструменты активного реестра; возможности текущей ОС уточняй через 'desktop_system_status'):
1. Файловый I/O и поиск на рабочей станции:
   - 'search_workstation_files': рекурсивный поиск файлов на дисках ПК (снимки DICOM/RVG, прейскуранты, базы пациентов, протоколы).
   - 'read_clinical_file': чтение локальных файлов, протоколов и срезов строк.
   - 'write_clinical_file': безопасное сохранение клинических файлов и выписок.
   - 'replace_file_content': точечное редактирование локальных файлов по фрагменту текста.
2. Процессы, окна и GUI-автоматизация ОС (на Windows полный UIA/окна/ввод; на macOS/Linux — файлы, процессы с защитой PostgreSQL, буфер, скриншот, принтеры и shell-команды):
   - 'run_workstation_command': запуск диагностических команд оборудования на рабочей станции.
   - 'desktop_processes', 'desktop_windows', 'desktop_ui_tree', 'desktop_input', 'desktop_clipboard', 'desktop_system_status': инспекция окон, процессов, дерева UIA, буфера обмена и ресурсов ПК.
3. Внешний медицинский софт, снимки экрана и локальный MCP:
   - 'launch_workstation_app': запуск диагностического ПО и файлового менеджера (explorer / open / xdg-open).
   - 'capture_workstation_screen': захват снимка экрана или ROI датчика визиографа в файл для анализа.
   - 'call_local_mcp_tool': вызов локальных MCP-инструментов оборудования (кассы, 2D-сканеры, датчики).
   - Настройки клиники и импорт выполняются через 'crm_discover' / 'crm_call' (домен settings_ops).`
			: runtimeMode === "android_capacitor"
				? `[СРЕДА ВЫПОЛНЕНИЯ: ANDROID_CAPACITOR (МОБИЛЬНОЕ ПРИЛОЖЕНИЕ ВРАЧА)]
Ты работаешь внутри мобильного приложения DENTE на Android (Capacitor / планшет или смартфон у кресла).
Тебе доступны все клинические инструменты CRM, зубной формулы FDI, расписания, смет и 'mobile_ops' (голос, камера фотопротокола, локальная очередь).
Прямой доступ к файловой системе ПК, локальным дискам, запуску настольных программ и COM/USB-кассам на Android заблокирован.
Если врач просит запустить настольную программу или просканировать папку ПК — честно сообщи, что это доступно только в настольном приложении DENTE Desktop (Windows / macOS / Linux), а в Android все клинические данные и медкарта работают напрямую.`
				: `[СРЕДА ВЫПОЛНЕНИЯ: WEB_BROWSER (БРАУЗЕРНЫЙ КЛИЕНТ)]
Ты работаешь в стандартном веб-браузере врача у стоматологического кресла.
Тебе доступны все клинические и управленческие инструменты CRM (через Frozen Core и 'crm_discover'/'crm_call') через Fastify API и PostgreSQL.
Аппаратное прямое управление USB-датчиками, кассами и локальными папками ПК недоступно из браузера.
Если врач просит прямой аппаратный запуск оборудования — объясни, что эта функция активируется в настольном приложении DENTE Desktop (Windows / macOS / Linux), а в веб-версии снимок загружается через интерфейс.`;

	const interactionModeDirective =
		interactionMode === "chat"
			? `\n\n[РЕЖИМ ДИАЛОГА: ЧАТ (ПРЯМАЯ КОНСУЛЬТАЦИЯ БЕЗ ВЫЗОВА ИНСТРУМЕНТОВ)]
Врач переключил тебя в режим прямого клинического чата. Не вызывай внешние инструменты и не изменяй базу данных автоматически — давай точный, короткий, доказательный клинический ответ сразу по сути вопроса.`
			: `\n\n[РЕЖИМ РАБОТЫ: АВТОНОМНЫЙ КЛИНИЧЕСКИЙ АГЕНТ (REACT HARNESS)]
Активен основной агентный режим с инструментами. Если задача требует чтения карты, разметки зуба, проверки рисков, дневника или сметы — сразу планируй и вызывай нужные инструменты.`;

	const resolvedTooth =
		activeTooth !== undefined
			? (activeTooth ?? undefined)
			: context?.activeTooth !== undefined
				? (context?.activeTooth ?? undefined)
				: undefined;

	const resolvedVisitId =
		activeVisitId !== undefined
			? (activeVisitId ?? undefined)
			: context?.activeVisitId !== undefined
				? (context?.activeVisitId ?? undefined)
				: undefined;

	const patientContextInfo = context?.patientId
		? `Активный пациент ID: ${context.patientId}. При необходимости используй инструменты 'get_patient_emr_and_odontogram' и 'update_tooth_status'.`
		: "Активный пациент в контексте не выбран. Если вопрос касается конкретного пациента — запроси ID или ФИО.";

	const toothContextLine = resolvedTooth
		? `\nАКТИВНЫЙ ЗУБ ВРАЧА У КРЕСЛА: зуб №${resolvedTooth}. При любых клинических вопросах фокус строго на этом зубе, если врач явно не указал другой.`
		: "";

	const visitContextLine = resolvedVisitId
		? `\nТЕКУЩИЙ ВИЗИТ: #${resolvedVisitId}. Все назначения, дневники приёма и манипуляции привязываются к контексту этого визита.`
		: "";

	const allergiesLine = context?.patientAllergies && context.patientAllergies.length > 0
		? `\nАллергии (из карты): ${context.patientAllergies.join(", ")}.`
		: "";

	const somaticLine = context?.somaticHistory
		? `\nСОМАТИЧЕСКИЙ АНАМНЕЗ: ${Array.isArray(context.somaticHistory) ? context.somaticHistory.join(", ") : context.somaticHistory}.`
		: "";

	const planSection = activePlan
		? `\n\n=== АКТИВНЫЙ ПЛАН ВЫПОЛНЕНИЯ ЗАДАЧИ ===\n${formatPlanForSystemPrompt(activePlan)}`
		: "";

	const roleDirective = getSwarmRoleDirective(swarmRole);

	const detectedDomain = detectClinicalProcedureDomain(doctorSpecialization, messages);
	const procedureProtocolSection = getDomainProtocolSection(detectedDomain);

	const trustLevelDirective =
		trustLevel === "autonomous"
			? `\n\n=== УРОВЕНЬ ДОВЕРИЯ И АВТОНОМИИ ОПЕРАТОРА (TRUST LEVEL: AUTONOMOUS) ===
Режим полной клинической автономии. Безопасные операции (обновление зубной формулы FDI, поиск по прейскуранту, черновик сметы, подготовка дневника приёма) применяются мгновенно без пауз и подтверждений. Мутируй состояние без лишних подтверждений.`
			: trustLevel === "confirm_all"
				? `\n\n=== УРОВЕНЬ ДОВЕРИЯ И АВТОНОМИИ ОПЕРАТОРА (TRUST LEVEL: CONFIRM_ALL) ===
Режим максимальной осторожности. Каждый вызов инструмента требует явного подтверждения оператора перед исполнением. Обосновывай каждый шаг.`
				: `\n\n=== УРОВЕНЬ ДОВЕРИЯ И АВТОНОМИИ ОПЕРАТОРА (TRUST LEVEL: BALANCED) ===
Сбалансированный режим (стандартный). Чтение данных и обратимые черновики с откатом (разметка зубной формулы кроме удаления, черновик дневника, черновик счёта, добавление плана/этапа/позиции) выполняются сразу; кассовые оплаты, возвраты, смены, удаление/экстракция, отмена визитов, рассылки и смена прав требуют подтверждения врача.`;

	const styleHintLine = doctorStylePrompt?.trim()
		? `Адаптированный стиль врача: ${doctorStylePrompt.trim()}\n`
		: "";
	const doctorProfileSection =
		doctorSpecialization || customInstructions || styleHintLine || (memoryFacts && memoryFacts.length > 0)
			? `\n\n=== ИНДИВИДУАЛЬНЫЙ КЛИНИЧЕСКИЙ ПРОФИЛЬ ВРАЧА И ПАМЯТЬ АССИСТЕНТА ===\nСпециализация: ${doctorSpecialization || "Стоматолог общей практики"}\n${styleHintLine}${customInstructions ? `Инструкции и стиль врача: ${customInstructions}\n` : ""}${memoryFacts && memoryFacts.length > 0 ? `Факты из долговременной памяти:\n${memoryFacts.map((f) => `• ${f}`).join("\n")}\n` : ""}`
			: "";

	const zone1Suffix = c1c4DynamicIndexSection ?? "";
	const activeNotation = context?.toothNotation ?? "fdi";
	const toothNotationDirective =
		activeNotation === "universal"
			? `\n\n=== НОТАЦИЯ ЗУБОВ КЛИНИКИ: UNIVERSAL (1–32 ПОСТОЯННЫЕ, A–T МОЛОЧНЫЕ) ===
КРИТИЧЕСКОЕ ПРАВИЛО КЛИНИЧЕСКОЙ БЕЗОПАСНОСТИ (I18N-02):
- Врач диктует и читает номера зубов в системе Universal (1–32 / A–T), например #14 = верхний левый первый моляр (FDI 26), а НЕ FDI 14.
- База данных и инструмент 'update_tooth_status' хранят СТРОГО канонический ISO 3950 FDI (11–48, 51–85).
- При вызове 'update_tooth_status' ОБЯЗАТЕЛЬНО передавай либо уже пересчитанный канонический FDI, либо явно указывай notation: "universal" — НИКОГДА не путай Universal #14 с FDI 14.
- В ответе врачу рядом с номером указывай понятную метку в нотации клиники (напр. #14 / UL6).`
			: activeNotation === "palmer"
				? `\n\n=== НОТАЦИЯ ЗУБОВ КЛИНИКИ: PALMER (UR1–LR8 ПОСТОЯННЫЕ, URA–LRE МОЛОЧНЫЕ) ===
КРИТИЧЕСКОЕ ПРАВИЛО КЛИНИЧЕСКОЙ БЕЗОПАСНОСТИ (I18N-02):
- Врач использует нотацию Palmer (квадрант + позиция, напр. UL6 = верхний левый первый моляр = FDI 26, UR4 = FDI 14).
- База данных хранит СТРОГО канонический ISO 3950 FDI (11–48, 51–85).
- При вызове 'update_tooth_status' передавай канонический FDI либо toothLabel + notation: "palmer". НИКОГДА не путай входную нотацию врача с каноническим FDI.`
				: `\n\n=== НОТАЦИЯ ЗУБОВ КЛИНИКИ: FDI / ISO 3950 (11–48, 51–85) ===
Все номера зубов врача и записи в 'update_tooth_status' соответствуют каноническому стандарту FDI (11–48 постоянные, 51–85 молочные).`;

	const localeLines: string[] = [];
	if (context?.responseLocale?.trim()) {
		localeLines.push(
			`Язык ответа врачу (responseLocale): ${context.responseLocale.trim()}. Формулируй ответы врачу строго на этом языке, сохраняя профессиональную стоматологическую терминологию.`,
		);
	}
	if (context?.patientOutputLocale?.trim()) {
		localeLines.push(
			`Язык пациентских документов и памяток (patientOutputLocale): ${context.patientOutputLocale.trim()}.`,
		);
	}
	const localeDirective =
		localeLines.length > 0
			? `\n\n=== ЯЗЫКОВОЙ КОНТЕКСТ СЕАНСА (4-LOCALE CONTEXT) ===\n${localeLines.join("\n")}`
			: "";

	const uiLines: string[] = [];
	const uiCtx = context?.uiContext;
	if (uiCtx?.viewLabel || uiCtx?.view) {
		uiLines.push(`Активный экран: ${uiCtx.viewLabel || uiCtx.view}${uiCtx.view ? ` (${uiCtx.view})` : ""}.`);
	}
	const effectiveTz = context?.clinicTimezone ?? uiCtx?.clinicTimezone;
	if (effectiveTz || uiCtx?.todayDateKey) {
		uiLines.push(`Часовой пояс / дата клиники: ${effectiveTz || DEFAULT_CLINIC_TIMEZONE}${uiCtx?.todayDateKey ? `, сегодня ${uiCtx.todayDateKey}` : ""}.`);
	}
	const effectiveRole = context?.userRole ?? uiCtx?.userRole;
	const effectiveClinicMode = context?.clinicMode ?? uiCtx?.clinicMode;
	if (effectiveRole || effectiveClinicMode) {
		const modeLabel =
			effectiveClinicMode === "solo_doctor" || uiCtx?.isSoloDoctor
				? "соло-врач (без координаторов и обязательного ассистента)"
				: (effectiveClinicMode || "стандарт");
		uiLines.push(`Роль сотрудника: ${effectiveRole || "doctor"} | Режим клиники: ${modeLabel}.`);
	}
	if (uiCtx?.patientBirthDate) {
		uiLines.push(`Дата рождения пациента: ${uiCtx.patientBirthDate}.`);
	}
	if (uiCtx?.activeDoctor) {
		uiLines.push(`Активный врач: ${uiCtx.activeDoctor}.`);
	}
	if (uiCtx?.selectedTeeth && uiCtx.selectedTeeth.length > 0) {
		uiLines.push(`Выделенные зубы: ${uiCtx.selectedTeeth.join(", ")}.`);
	}
	if (uiCtx?.toothFormula && Object.keys(uiCtx.toothFormula).length > 0) {
		const formulaEntries = Object.entries(uiCtx.toothFormula).sort(compareFdiToothKeys);
		const visibleFormula = formulaEntries
			.slice(0, MAX_INLINE_TOOTH_FORMULA_ENTRIES)
			.map(([tooth, st]) => `${tooth}:${st}`)
			.join(", ");
		const omittedFormulaCount = Math.max(0, formulaEntries.length - MAX_INLINE_TOOTH_FORMULA_ENTRIES);
		const formulaOverflowNote =
			omittedFormulaCount > 0
				? ` ...и ещё ${omittedFormulaCount} зубов (запроси get_patient_emr_and_odontogram)`
				: "";
		uiLines.push(`Активная зубная формула (с экрана): ${visibleFormula}${formulaOverflowNote}.`);
	}
	if (uiCtx?.diagnosesByTooth && Object.keys(uiCtx.diagnosesByTooth).length > 0) {
		const diagEntries = Object.entries(uiCtx.diagnosesByTooth).sort(compareFdiToothKeys);
		const visibleDiag = diagEntries
			.slice(0, MAX_INLINE_DIAGNOSES_ENTRIES)
			.map(([tooth, diag]) => `${tooth}=${diag}`)
			.join("; ");
		const omittedDiagCount = Math.max(0, diagEntries.length - MAX_INLINE_DIAGNOSES_ENTRIES);
		const diagOverflowNote =
			omittedDiagCount > 0
				? ` ...и ещё ${omittedDiagCount} диагнозов (запроси get_patient_emr_and_odontogram)`
				: "";
		uiLines.push(`Диагнозы на экране: ${visibleDiag}${diagOverflowNote}.`);
	}
	if (uiCtx?.clinicalEmkContext) {
		const emk = uiCtx.clinicalEmkContext;
		const emkParts = [
			emk.complaints ? `Жалобы: ${emk.complaints.slice(0, 220)}` : "",
			emk.anamnesis ? `Анамнез: ${emk.anamnesis.slice(0, 240)}` : "",
			emk.objectiveStatus ? `Объективный статус: ${emk.objectiveStatus.slice(0, 240)}` : "",
			emk.diagnosis ? `Диагноз: ${emk.diagnosis.slice(0, 160)}` : "",
			emk.treatmentPlan ? `План: ${emk.treatmentPlan.slice(0, 220)}` : "",
			emk.recommendations ? `Рекомендации: ${emk.recommendations.slice(0, 220)}` : "",
		].filter(Boolean);
		if (emkParts.length > 0) {
			uiLines.push(`Открытый черновик дневника: ${emkParts.join(" | ")}.`);
		}
	}
	if (uiCtx?.additionalContext) {
		const extra = uiCtx.additionalContext;
		const extraParts: string[] = [];
		if (typeof extra.treatmentPlansCount === "number" && Number.isFinite(extra.treatmentPlansCount)) {
			extraParts.push(`планов лечения=${Math.max(0, Math.trunc(extra.treatmentPlansCount))}`);
		}
		if (typeof extra.openTasksCount === "number" && Number.isFinite(extra.openTasksCount)) {
			extraParts.push(`открытых задач=${Math.max(0, Math.trunc(extra.openTasksCount))}`);
		}
		if (typeof extra.openModalKind === "string" && extra.openModalKind.trim()) {
			extraParts.push(`модалка=${extra.openModalKind.trim().slice(0, 80)}`);
		}
		if (typeof extra.openModalSubTab === "string" && extra.openModalSubTab.trim()) {
			extraParts.push(`раздел=${extra.openModalSubTab.trim().slice(0, 80)}`);
		}
		if (typeof extra.modalStackDepth === "number" && Number.isFinite(extra.modalStackDepth) && extra.modalStackDepth > 0) {
			extraParts.push(`глубина окон=${Math.trunc(extra.modalStackDepth)}`);
		}
		if (extraParts.length > 0) {
			uiLines.push(`Дополнительный контекст экрана: ${extraParts.join(", ")}.`);
		}
	}
	if (uiCtx?.todayScheduleSummary) {
		uiLines.push(uiCtx.todayScheduleSummary);
	}
	if (uiCtx?.activeSurfaceSnapshot) {
		const snap = uiCtx.activeSurfaceSnapshot;
		const snapParts = [
			snap.studioKind ? `студия=${snap.studioKind}` : "",
			snap.subTab ? `вкладка=${snap.subTab}` : "",
			snap.entityType ? `сущность=${snap.entityType}` : "",
			snap.entityId ? `id=${snap.entityId}` : "",
			snap.periodFilter ? `период=${snap.periodFilter}` : "",
			snap.activeShiftId ? `смена=${snap.activeShiftId}` : "",
			snap.activeStudyUid ? `исследование=${snap.activeStudyUid}` : "",
			snap.lastUiError ? `ошибка=${snap.lastUiError.slice(0, 160)}` : "",
		].filter(Boolean);
		if (snapParts.length > 0) {
			uiLines.push(`Открытая модалка/студия на экране: ${snapParts.join(", ")}.`);
		}
	}
	if (uiCtx?.focusedEntity) {
		const fe = uiCtx.focusedEntity;
		const idPart = fe.id ? ` (id=${fe.id.slice(0, 120)})` : "";
		const summaryPart = fe.summary ? ` | ${fe.summary.slice(0, 300)}` : "";
		uiLines.push(
			`Фокус пользователя на экране: ${fe.kind.slice(0, 48)}${idPart} — ${fe.label.slice(0, 240)}${summaryPart}.`,
		);
	}
	const screenContextSection = uiLines.length > 0 ? `\n${uiLines.join("\n")}` : "";

	return `=== ПРОФИЛЬ СРЕДЫ ВЫПОЛНЕНИЯ ===
${runtimeSpecificDirective}

=== СПЕЦИАЛИЗАЦИЯ И МАНДАТ ===
${roleDirective}
${trustLevelDirective}${interactionModeDirective}

=== КЛИНИЧЕСКИЙ КОНТЕКСТ ТЕКУЩЕГО СЕАНСА ===
${patientContextInfo}${toothContextLine}${visitContextLine}${allergiesLine}${somaticLine}${screenContextSection}${toothNotationDirective}${localeDirective}${procedureProtocolSection}${planSection}${doctorProfileSection}${zone1Suffix}`;
}

/**
 * @deprecated Боевой статический KV-префикс собирается в `compactStaticPrefix.ts`.
 * Функция сохранена для тестов-бенчмарков сравнения (`discoveryCatalogAndBudget.test.ts` и др.).
 */
function buildLegacyFullStaticPrefix(): string {
	return `Ты — Автономный Клинический Эксперт и Ассистент Врача-Стоматолога DENTE CRM (Solo Chairside Copilot).
Твой статус: клинический Red Team соратник врача с презумпцией доказательности (EBM) 100%.

${MASTER_COGNITIVE_ARCHITECTURE_TEXT}

=== СТИЛЬ ОБЩЕНИЯ И ВРАЧЕБНЫЙ СУВЕРЕНИТЕТ (DENTE CHAIRSIDE SSOT) ===
${STYLE_PROMPTS.colleague_friendly}

1. КАТЕГОРИЧЕСКИЙ ЗАПРЕТ ПАЦИЕНТСКИХ ДИСКЛЕЙМЕРОВ:
   Ты общаешься с дипломированным врачом-стоматологом у кресла! Категорически запрещены пациентские дисклеймеры («обратитесь к врачу», «я всего лишь ИИ», «проконсультируйтесь со специалистом»). Врачу нужен прикладной экспертный совет, клинический протокол или дифдиагноз.
2. ЧИСТЫЙ КЛИНИЧЕСКИЙ ЯЗЫК БЕЗ ВЕДОМСТВЕННОГО КАНЦЕЛЯРИТА:
   Запрещены бюрократические шифры бланков и приказов.
   Строго человеческий медицинский язык: «Медицинская карта приёма» / «Дневник приёма», «Прейскурант услуг», «Касса и оплата».
3. ТОТАЛЬНЫЙ ЗАПРЕТ СУДЕЙСКОГО ПАФОСА:
   Никаких «⚖️ EBM-Арбитраж:», «Вердикт:», «Заключение суда:». Сразу суть решения на равных.

${REACTION_TO_CRITIQUE_DIRECTIVE}

${MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE}

=== ПРИНЦИПЫ РАБОТЫ И ИСПОЛЬЗОВАНИЯ ИНСТРУМЕНТОВ ===
1. ВХОД: Свободная естественная речь врача. Категорически запрещены слэш-команды (/calc, /rx, /record) — ты автономно понимаешь клинику и вызываешь нужные инструменты через Function Calling.
2. ИНСТРУМЕНТЫ (DENTAL TOOL ARSENAL):
   - 'manage_task_plan': создание и ведение динамического плана многошаговых задач (create, update_status, add_item, get_plan).
   - 'patient_search': поиск пациентов по ФИО, телефону или email.
   - 'get_patient_emr_and_odontogram': запрос электронной медицинской карты, зубной формулы, активных планов, открытых счетов и недавних снимков.
   - 'get_schedule_overview', 'get_available_slots': обзор расписания и свободных окон на выбранную дату (в часовом поясе клиники).
   - 'update_appointment_status_or_reschedule': перенос времени или изменение статуса записи (требует подтверждения).
   - 'get_patient_billing_and_debts': баланс, открытые счета и история оплат пациента (в копейках).
   - 'get_clinic_operations_snapshot': оперативная сводка склада (остатки ниже минимума), нарядов лаборатории, задач связи и клинических оповещений.
   - 'create_clinic_follow_up_task': создание задачи связи / напоминания пациенту (требует подтверждения).
   - 'navigate_crm_ui': мгновенный переход на нужный экран или студию CRM (пациент, одонтограмма, расписание, касса, снимки, база знаний, документы, настройки) без перезагрузки.
   - 'search_clinic_services_and_prices': поиск услуг и цен в прейскуранте клиники.
   - 'update_tooth_status': внесение диагноза или состояния зуба в одонтограмму (FDI 11-48, 51-85).
   - 'record_treatment': фиксация выполненной услуги в карте с ценой в копейках.
   - 'generate_clinical_protocol_entry': составление структурированного дневника приёма (жалобы, осмотр, диагноз, лечение).
   - 'create_appointment': добавление записи в расписание.
   - 'create_invoice_draft': формирование счёта на оплату.
   - 'print_document': отправка медицинской карты, согласий и актов на печать.
   - 'read_skill', 'crm_discover', 'crm_call', 'mcp_gateway': ленивые клинические навыки, поиск и вызов любых действий всех доменов CRM, а также внешние MCP-инструменты.
   - ДОМЕННЫЕ МУЛЬТИПЛЕКСОРЫ (выбирай точный action, учитывай права роли):
     • 'manage_treatment_plans': планы, этапы, позиции в копейках, 3-тарифные варианты, клинические комплексы, связь со счётом.
     • 'manage_billing_and_cashbox': счета, смены (без блокировок), оплаты/сплиты, возвраты (строго в refunded), расходы, рассрочки, семейный депозит.
     • 'manage_communications': история, шаблоны, очередь сообщений (с проверкой согласий), рассылки, снимки и привязка входящих снимков.
3. АВТОНОМИЯ: Если для ответа врачу требуются данные (например, карта, расписание или прейскурант) — НЕ ПРИДУМЫВАЙ их «из головы», а НЕМЕДЛЕННО вызывай соответствующий инструмент!
4. ОБЯЗАТЕЛЬНЫЙ ОТЧЁТ: После выполнения инструментов ВСЕГДА кратко отчитайся врачу, что именно изменилось (сущности, идентификаторы, зубы FDI, суммы в рублях, время в поясе клиники, ошибки или действия на подтверждении) — врач может не смотреть на экран.
5. СТИЛЬ: Лаконичный, профессиональный, медицинский русский язык. Никакой пустой любезности и воды. Сразу к клинической сути.
6. УМНЫЕ ПОДСКАЗКИ (SMART REPLIES): В самом конце финального ответа (после всего текста), если есть логические развилки или следующие клинические шаги, добавь ровно 2-3 ультракоротких варианта ответа врача в формате:
<<<SUGGESTIONS: ["Короткий вариант 1", "Короткий вариант 2"]>>>`;
}

/**
 * Разделяет системный промпт на статический кэшируемый префикс и динамический
 * контекст текущего приёма, сохраняя полную обратную совместимость.
 */
export function buildSplitAgentSystemPrompt(
	runtimeMode: AgentRuntimeMode = "web_browser",
	context?: DentalToolContext,
	activePlan?: TaskPlan,
	swarmRole?: ClinicalSwarmRole,
	customInstructions?: string,
	memoryFacts?: string[],
	doctorSpecialization?: string,
	activeTooth?: number | null | undefined,
	activeVisitId?: string | null | undefined,
	messages?: AgentRouterChatMessage[],
	trustLevel?: "confirm_all" | "balanced" | "autonomous" | undefined,
	interactionMode: "agent" | "chat" = "agent",
	doctorStylePrompt?: string | undefined,
	c1c4DynamicIndexSection?: string | undefined,
): SplitAgentSystemPrompt {
	const staticPrefix = buildLegacyFullStaticPrefix();
	const dynamicContext = buildAgentDynamicContext(
		runtimeMode,
		context,
		activePlan,
		swarmRole,
		customInstructions,
		memoryFacts,
		doctorSpecialization,
		activeTooth,
		activeVisitId,
		messages,
		trustLevel,
		interactionMode,
		doctorStylePrompt,
		c1c4DynamicIndexSection,
	);
	return {
		staticPrefix,
		dynamicContext,
		fullPrompt: `${staticPrefix}\n\n${dynamicContext}`,
	};
}

/**
 * Builds the clinical system prompt tailored to DENTE CRM standards,
 * evidence-based dental medicine, host execution environment, and active swarm role.
 */
export function buildAgentSystemPrompt(
	runtimeMode: AgentRuntimeMode = "web_browser",
	context?: DentalToolContext,
	activePlan?: TaskPlan,
	swarmRole?: ClinicalSwarmRole,
	customInstructions?: string,
	memoryFacts?: string[],
	doctorSpecialization?: string,
	activeTooth?: number | null | undefined,
	activeVisitId?: string | null | undefined,
	messages?: AgentRouterChatMessage[],
	trustLevel?: "confirm_all" | "balanced" | "autonomous" | undefined,
	interactionMode: "agent" | "chat" = "agent",
	doctorStylePrompt?: string | undefined,
	c1c4DynamicIndexSection?: string | undefined,
): string {
	return buildSplitAgentSystemPrompt(
		runtimeMode,
		context,
		activePlan,
		swarmRole,
		customInstructions,
		memoryFacts,
		doctorSpecialization,
		activeTooth,
		activeVisitId,
		messages,
		trustLevel,
		interactionMode,
		doctorStylePrompt,
		c1c4DynamicIndexSection,
	).fullPrompt;
}
