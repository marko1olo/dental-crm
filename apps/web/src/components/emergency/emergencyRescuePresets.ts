/**
 * Short, calm chairside emergency reference memos (8 outpatient scenarios).
 * No dosage calculators, no mg/kg math, no brand names, no regulatory codes.
 * Intended to be printed on A4 and laminated beside the unit, or quickly scanned.
 */

export type EmergencyScenarioId =
	| 'anaphylactic_shock'
	| 'local_anesthetic_toxicity'
	| 'syncope_collapse'
	| 'hypertensive_crisis'
	| 'angina_myocardial_infarction'
	| 'bronchospasm_asthma'
	| 'hypoglycemia_diabetic'
	| 'accidental_swallowing';

export type EmergencyUrgencyLevel =
	| 'critical_resuscitation'
	| 'urgent_intervention'
	| 'urgent_monitoring';

export interface EmergencyActionStep {
	readonly id: string;
	readonly order: number;
	readonly titleRu: string;
	readonly descriptionRu: string;
	readonly isCritical: boolean;
}

export interface EmergencyScenario {
	readonly id: EmergencyScenarioId;
	readonly nameRu: string;
	readonly shortNameRu: string;
	readonly subtitleRu: string;
	readonly icd10Code: string;
	readonly urgencyLevel: EmergencyUrgencyLevel;
	readonly stopWarningRu: string;
	readonly callWhenRu: string;
	readonly handoverHintRu: string;
	readonly actionSteps: readonly EmergencyActionStep[];
}

export const EMERGENCY_SCENARIOS: Readonly<Record<EmergencyScenarioId, EmergencyScenario>> = {
	anaphylactic_shock: {
		id: 'anaphylactic_shock',
		nameRu: 'Анафилактический шок',
		shortNameRu: 'Анафилаксия',
		subtitleRu: 'Острая системная аллергическая реакция с падением давления или нарушением дыхания',
		icd10Code: 'T78.2',
		urgencyLevel: 'critical_resuscitation',
		stopWarningRu: 'Остановите введение препарата. Не сажайте и не поднимайте пациента.',
		callWhenRu: 'Звоните 103/112 сразу при подозрении на анафилаксию, отёк горла, одышку или резкое падение давления.',
		handoverHintRu: 'Назовите время начала реакции, подозреваемый препарат, динамику давления, пульса и сатурации.',
		actionSteps: [
			{
				id: 'anaph_step_1',
				order: 1,
				titleRu: 'Остановить воздействие и уложить горизонтально',
				descriptionRu: 'Уберите раздражитель и инструменты. Опустите спинку кресла горизонтально, слегка приподнимите ноги.',
				isCritical: true,
			},
			{
				id: 'anaph_step_2',
				order: 2,
				titleRu: 'Позвать персонал и вызвать скорую (103/112)',
				descriptionRu: 'Попросите администратора вызвать бригаду скорой и встретить врачей у входа с ключом от домофона.',
				isCritical: true,
			},
			{
				id: 'anaph_step_3',
				order: 3,
				titleRu: 'Освободить дыхательные пути и подать кислород',
				descriptionRu: 'Расстегните воротник, проверьте полость рта. При наличии кислорода подайте через маску.',
				isCritical: true,
			},
			{
				id: 'anaph_step_4',
				order: 4,
				titleRu: 'Применить укладку первой помощи по протоколу клиники',
				descriptionRu: 'Действуйте по утверждённой ламинированной схеме из противошоковой укладки. Запишите реальное время и препараты.',
				isCritical: true,
			},
			{
				id: 'anaph_step_5',
				order: 5,
				titleRu: 'Контролировать дыхание, пульс и давление до приезда скорой',
				descriptionRu: 'Повторяйте замеры каждые несколько минут. Сохраните использованные ампулы и флаконы для бригады.',
				isCritical: true,
			},
		],
	},
	local_anesthetic_toxicity: {
		id: 'local_anesthetic_toxicity',
		nameRu: 'Токсическая реакция на анестетик',
		shortNameRu: 'Токсичность',
		subtitleRu: 'Системная реакция после введения местного анестетика',
		icd10Code: 'T88.5',
		urgencyLevel: 'critical_resuscitation',
		stopWarningRu: 'Немедленно прекратите инъекцию и извлеките иглу. Не оставляйте пациента без наблюдения.',
		callWhenRu: 'Звоните 103/112 сразу при онемении языка, металлическом привкусе, судорогах, нарушении ритма или угнетении сознания.',
		handoverHintRu: 'Назовите препарат, ориентировочный объём введения, время первых симптомов и наличие судорог.',
		actionSteps: [
			{
				id: 'last_step_1',
				order: 1,
				titleRu: 'Остановить инъекцию и убрать инструменты',
				descriptionRu: 'Прекратите введение анестетика, извлеките иглу и изоляцию. Позовите коллег.',
				isCritical: true,
			},
			{
				id: 'last_step_2',
				order: 2,
				titleRu: 'Вызвать реанимационную бригаду (103/112)',
				descriptionRu: 'Сообщите диспетчеру о подозрении на системную токсическую реакцию на местный анестетик.',
				isCritical: true,
			},
			{
				id: 'last_step_3',
				order: 3,
				titleRu: 'Поддержать дыхание и защитить от травмы при судорогах',
				descriptionRu: 'Обеспечьте проходимость дыхательных путей и кислород через маску. При судорогах уберите твёрдые предметы вокруг.',
				isCritical: true,
			},
			{
				id: 'last_step_4',
				order: 4,
				titleRu: 'Контролировать сознание, пульс, дыхание и давление',
				descriptionRu: 'При остановке кровообращения или дыхания начните базовую реанимацию до приезда бригады скорой.',
				isCritical: true,
			},
		],
	},
	syncope_collapse: {
		id: 'syncope_collapse',
		nameRu: 'Обморок / Коллапс',
		shortNameRu: 'Обморок',
		subtitleRu: 'Кратковременная потеря сознания на фоне волнения, боли или духоты',
		icd10Code: 'R55',
		urgencyLevel: 'urgent_monitoring',
		stopWarningRu: 'Не поднимайте пациента резко и не давайте воду до полного возвращения сознания.',
		callWhenRu: 'Звоните 103/112, если сознание не возвращается больше 3 минут, появились судороги, боль в груди или сыпь.',
		handoverHintRu: 'Назовите длительность потери сознания, пульс, давление и реакцию на укладывание.',
		actionSteps: [
			{
				id: 'sync_step_1',
				order: 1,
				titleRu: 'Убрать инструменты и опустить кресло горизонтально',
				descriptionRu: 'Извлеките всё изо рта. Уложите пациента ровно и приподнимите ноги.',
				isCritical: true,
			},
			{
				id: 'sync_step_2',
				order: 2,
				titleRu: 'Освободить дыхание и обеспечить свежий воздух',
				descriptionRu: 'Расстегните воротник и ремень, откройте окно или включите приток воздуха.',
				isCritical: true,
			},
			{
				id: 'sync_step_3',
				order: 3,
				titleRu: 'Проверить дыхание, пульс и давление',
				descriptionRu: 'Измерьте давление и пульс. Если пациент не приходит в себя больше 3 минут — вызовите 103/112.',
				isCritical: false,
			},
			{
				id: 'sync_step_4',
				order: 4,
				titleRu: 'Оставить лёжа после возврата сознания',
				descriptionRu: 'Подержите пациента горизонтально 10–15 минут. Поднимайте медленно и перенесите приём при плохом самочувствии.',
				isCritical: false,
			},
		],
	},
	hypertensive_crisis: {
		id: 'hypertensive_crisis',
		nameRu: 'Гипертонический криз',
		shortNameRu: 'Криз АД',
		subtitleRu: 'Резкий подъём артериального давления с головной болью или тошнотой',
		icd10Code: 'I10',
		urgencyLevel: 'urgent_intervention',
		stopWarningRu: 'Не пытайтесь резко сбить давление. Не продолжайте стоматологическое лечение.',
		callWhenRu: 'Звоните 103/112 сразу при боли в груди, одышке, асимметрии лица, слабости в руке или нарушении речи.',
		handoverHintRu: 'Назовите исходное и повторное давление на обеих руках, пульс и принятые пациентом препараты.',
		actionSteps: [
			{
				id: 'htn_step_1',
				order: 1,
				titleRu: 'Остановить приём и усадить полусидя',
				descriptionRu: 'Уберите изоляцию и инструменты. Усадите пациента полусидя с опущенными ногами в спокойной обстановке.',
				isCritical: true,
			},
			{
				id: 'htn_step_2',
				order: 2,
				titleRu: 'Измерить давление и проверить признаки инсульта',
				descriptionRu: 'Измерьте давление на обеих руках. Проверьте речь, симметрию лица и силу обеих рук.',
				isCritical: true,
			},
			{
				id: 'htn_step_3',
				order: 3,
				titleRu: 'Оценить необходимость вызова 103/112',
				descriptionRu: 'При боли за грудиной, неврологических признаках или отсутствии улучшения вызывайте скорую помощь.',
				isCritical: true,
			},
			{
				id: 'htn_step_4',
				order: 4,
				titleRu: 'Повторять замеры давления каждые 5–10 минут',
				descriptionRu: 'Фиксируйте реальные цифры и самочувствие в бланке для врача скорой или медкарте.',
				isCritical: false,
			},
		],
	},
	angina_myocardial_infarction: {
		id: 'angina_myocardial_infarction',
		nameRu: 'Стенокардия / Подозрение на инфаркт',
		shortNameRu: 'Стенокардия',
		subtitleRu: 'Давящая или сжимающая боль за грудиной, в плече, руке или нижней челюсти',
		icd10Code: 'I21.9',
		urgencyLevel: 'critical_resuscitation',
		stopWarningRu: 'Не разрешайте пациенту вставать или ходить. Не ждите, пока боль пройдёт сама.',
		callWhenRu: 'Звоните 103/112 немедленно при любой давящей боли за грудиной, холодном поте, одышке или страхе.',
		handoverHintRu: 'Назовите точное время начала боли, характер и иррадиацию, давление, пульс и принятые пациентом средства.',
		actionSteps: [
			{
				id: 'acs_step_1',
				order: 1,
				titleRu: 'Остановить лечение и усадить полусидя',
				descriptionRu: 'Уберите изоляцию и инструменты. Обеспечьте полный физический покой, приподнимите головной конец.',
				isCritical: true,
			},
			{
				id: 'acs_step_2',
				order: 2,
				titleRu: 'Немедленно вызвать скорую помощь (103/112)',
				descriptionRu: 'Сообщите о давящей боли за грудиной и подозрении на острый коронарный синдром.',
				isCritical: true,
			},
			{
				id: 'acs_step_3',
				order: 3,
				titleRu: 'Проверить давление и наличие собственных лекарств пациента',
				descriptionRu: 'Уточните давление и какие препараты пациент принимает постоянно. Применяйте лекарства только по протоколу клиники с учётом противопоказаний.',
				isCritical: true,
			},
			{
				id: 'acs_step_4',
				order: 4,
				titleRu: 'Подать кислород и следить за сознанием и дыханием',
				descriptionRu: 'Держите рядом дефибриллятор и укладку. Будьте готовы к базовой реанимации при потере сознания и дыхания.',
				isCritical: true,
			},
		],
	},
	bronchospasm_asthma: {
		id: 'bronchospasm_asthma',
		nameRu: 'Бронхоспазм / Приступ астмы',
		shortNameRu: 'Бронхоспазм',
		subtitleRu: 'Острая одышка с затруднённым выдохом и свистящими хрипами',
		icd10Code: 'J45.9',
		urgencyLevel: 'urgent_intervention',
		stopWarningRu: 'Не укладывайте пациента на спину. Не продолжайте манипуляции в полости рта.',
		callWhenRu: 'Звоните 103/112, если приступ не ослабевает, пациенту трудно говорить фразами или падает сатурация.',
		handoverHintRu: 'Назовите время начала одышки, наличие бронхиальной астмы, сатурацию и использовался ли ингалятор.',
		actionSteps: [
			{
				id: 'asthma_step_1',
				order: 1,
				titleRu: 'Убрать инструменты и усадить с наклоном вперёд',
				descriptionRu: 'Извлеките коффердам и валики. Помогите сесть удобно с опорой руками на подлокотники или колени.',
				isCritical: true,
			},
			{
				id: 'asthma_step_2',
				order: 2,
				titleRu: 'Подать собственный ингалятор пациента или из укладки',
				descriptionRu: 'Используйте быстродействующий ингалятор по назначению врача или утверждённой схеме клиники.',
				isCritical: true,
			},
			{
				id: 'asthma_step_3',
				order: 3,
				titleRu: 'Обеспечить доступ воздуха и кислород',
				descriptionRu: 'Расстегните тесную одежду, откройте окно, контролируйте дыхание и сатурацию.',
				isCritical: true,
			},
			{
				id: 'asthma_step_4',
				order: 4,
				titleRu: 'Вызвать 103/112 при тяжёлом или затяжном приступе',
				descriptionRu: 'Если дыхание не выравнивается или нарастает слабость, немедленно вызывайте скорую.',
				isCritical: true,
			},
		],
	},
	hypoglycemia_diabetic: {
		id: 'hypoglycemia_diabetic',
		nameRu: 'Гипогликемия / Падение сахара',
		shortNameRu: 'Гипогликемия',
		subtitleRu: 'Дрожь, слабость, холодный пот или спутанность сознания у пациента с диабетом',
		icd10Code: 'E16.2',
		urgencyLevel: 'urgent_intervention',
		stopWarningRu: 'Не давайте питьё и еду пациенту с нарушенным сознанием или затруднённым глотанием.',
		callWhenRu: 'Звоните 103/112 при потере сознания, судорогах, спутанности речи или если состояние не улучшается.',
		handoverHintRu: 'Назовите уровень глюкозы по глюкометру, время последнего приёма пищи и наличие диабета.',
		actionSteps: [
			{
				id: 'hypo_step_1',
				order: 1,
				titleRu: 'Остановить лечение и оценить сознание',
				descriptionRu: 'Уберите инструменты. При наличии глюкометра измерьте уровень глюкозы и запишите реальное значение.',
				isCritical: true,
			},
			{
				id: 'hypo_step_2',
				order: 2,
				titleRu: 'Если сознание ясное — дать сладкий напиток или сахар',
				descriptionRu: 'Предложите тёплый сладкий чай, сок или таблетки глюкозы, если пациент уверенно глотает.',
				isCritical: true,
			},
			{
				id: 'hypo_step_3',
				order: 3,
				titleRu: 'Если сознание нарушено — уложить на бок и вызвать 103/112',
				descriptionRu: 'Ничего не вливайте в рот. Следите за проходимостью дыхания и действуйте по протоколу укладки.',
				isCritical: true,
			},
			{
				id: 'hypo_step_4',
				order: 4,
				titleRu: 'Повторить замер глюкозы через 10–15 минут',
				descriptionRu: 'Оставьте пациента под наблюдением до полного восстановления самочувствия или приезда скорой.',
				isCritical: false,
			},
		],
	},
	accidental_swallowing: {
		id: 'accidental_swallowing',
		nameRu: 'Проглатывание / Аспирация инструмента',
		shortNameRu: 'Аспирация',
		subtitleRu: 'Попадание инструмента, бора или коронки в дыхательные пути или пищеварительный тракт',
		icd10Code: 'T17.9',
		urgencyLevel: 'critical_resuscitation',
		stopWarningRu: 'Не вызывайте рвоту. Не давайте есть и пить до осмотра в стационаре.',
		callWhenRu: 'Звоните 103/112 сразу при кашле, удушье, осиплости, боли за грудиной или подозрении на попадание в дыхательные пути.',
		handoverHintRu: 'Опишите точный тип, форму, размер предмета и наличие кашля или затруднения дыхания.',
		actionSteps: [
			{
				id: 'swall_step_1',
				order: 1,
				titleRu: 'Немедленно остановить работу и оценить дыхание',
				descriptionRu: 'Спросите, может ли пациент говорить и дышать. Зафиксируйте время, тип и размер предмета.',
				isCritical: true,
			},
			{
				id: 'swall_step_2',
				order: 2,
				titleRu: 'При удушье без голоса — начать помощь при закупорке дыхательных путей',
				descriptionRu: 'Если пациент не может дышать и кашлять, выполните приём освобождения дыхательных путей и вызовите 103/112.',
				isCritical: true,
			},
			{
				id: 'swall_step_3',
				order: 3,
				titleRu: 'При свободном дыхании — не вызывать рвоту и не кормить',
				descriptionRu: 'Спокойно объясните ситуацию. Острый предмет нельзя выталкивать рвотой.',
				isCritical: true,
			},
			{
				id: 'swall_step_4',
				order: 4,
				titleRu: 'Организовать срочный рентген или осмотр в стационаре',
				descriptionRu: 'Направьте пациента с бригадой скорой или в сопровождении на снимок для точной локализации предмета.',
				isCritical: true,
			},
		],
	},
};

export const EMERGENCY_SCENARIO_LIST: readonly EmergencyScenario[] = Object.values(EMERGENCY_SCENARIOS);
