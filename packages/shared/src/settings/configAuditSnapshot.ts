import { z } from "zod";
import { ROLE_REGISTRY } from "../security/roleRegistry.js";

export const CONFIG_AUDIT_SENSITIVE_KEY_PATTERN =
	/(secret|token|password|passwd|api_key|apikey|private_key|webhook_secret|credential|auth_key)/i;

export const CONFIG_SETTING_VALUE_LABELS_RU: Readonly<Record<string, string>> = {
	light: "Светлая",
	dark: "Тёмная",
	system: "Как в системе",
	compact: "Компактная",
	comfortable: "Обычная",
	shift: "Смена",
	schedule: "Расписание",
	patients: "Пациенты",
	pipeline: "Планы лечения",
	finance: "Финансы",
	"dd.MM.yyyy": "ДД.ММ.ГГГГ",
	"yyyy-MM-dd": "ГГГГ-ММ-ДД",
	solo_doctor: "Соло-врач (1 кресло)",
	one_chair: "Кабинет (1 кресло)",
	small_clinic: "Клиника (2–5 кресел)",
	network_clinic: "Сеть клиник",
	permanent: "Постоянный",
	mixed: "Сменный",
	primary: "Молочный",
	standard_ambulatory: "Стандартный амбулаторный",
	simplified_ambulatory: "Упрощённый",
	implant_extended: "Расширенный (хирургия)",
	usn_income: "УСН Доходы (6%)",
	usn_income_expense: "УСН Доходы минус расходы (15%)",
	psn: "Патентная система",
	osn: "Общая система (ОСН)",
	platforma_ofd: "Платформа ОФД",
	taxcom: "Такском",
	sbis: "СБИС",
	first_ofd: "Первый ОФД",
	kontur_ofd: "Контур.ОФД",
	v1_2: "Формат 1.2 (маркировка)",
	v1_05: "Формат 1.05",
	clinic_absorbs: "За счёт клиники",
	shared_proportional: "Пропорционально",
	doctor_absorbs: "За счёт врача",
	proportional_paid: "Пропорционально оплате",
	after_full_settlement: "После полной оплаты",
	immediate_full: "Сразу полностью",
	server_host: "Главный сервер клиники",
	client_workstation: "Рабочее место",
	kiosk: "Инфокиоск",
	lounge_display: "Экран ожидания",
	second_monitor: "Второй монитор пациента",
	auto: "Автоматически",
	force_low_spec: "Облегчённый режим",
	force_full: "Максимальное качество",
	none: "Не подключено",
	atol: "АТОЛ",
	shtrih_m: "Штрих-М",
	evotor: "Эвотор",
	tcp: "По сети (TCP)",
	usb: "USB",
	com: "COM-порт",
	ez3d: "Vatech Ez3D",
	romexis: "Planmeca Romexis",
	sidexis: "Sirona Sidexis",
	cs3d: "Carestream 3D",
	custom: "Свой просмотрщик",
	sms_ru: "SMS.RU",
	smsc: "SMSC",
	uis: "UIS",
	mango: "Mango Office",
	zadarma: "Zadarma",
	asterisk: "Asterisk",
	rostelecom: "Ростелеком ВАТС",
	beeline: "Билайн ОАТС",
	mts_exolve: "МТС Exolve",
	megafon: "МегаФон ВАТС",
	sipuni: "Sipuni",
	cloud_kassir: "CloudKassir",
	komtet_kassa: "Комтет Касса",
	modul_kassa: "МодульКасса",
	life_pay: "LifePay",
	ofd_ru_ferma: "OFD.ru Ferma",
	orange_data: "OrangeData",
	evotor_cloud: "Эвотор (облако)",
	inventory_readonly: "Только чтение документов",
	mobcashier_preorder: "Предзаказ в «Мобильный кассир»",
	local_kkt: "Локальная касса клиники",
	acquirer_cloud_kkt: "Облачная касса банка",
	ecom_v1: "Новый шлюз",
	legacy_rbs: "Прежний шлюз",
	checkout_session: "Платёжная страница",
	payment_intent: "Встроенная форма",
	cloud_api: "Официальный канал",
	wazzup24: "Wazzup24",
	green_api: "Green-API",
	pact: "Pact",
	radist: "Radist.Online",
	whatsapp: "WhatsApp",
	telegram: "Telegram",
	viber: "Viber",
	vk: "ВКонтакте",
	consultations_only: "Только консультации",
	basic_treatments: "Базовое лечение",
	all_services: "Все услуги",
	fixed_per_visit: "Фиксированная за визит",
	percent_first_visit: "Процент с первого визита",
	connected: "Подключено",
	reauth_required: "Нужен повторный вход",
	expired: "Срок ключа истёк",
	network_error: "Нет связи",
	not_configured: "Не настроено",
	shadow: "Теневой",
	semi_auto: "С подтверждением",
	full_auto: "Полный автопилот",
	disabled: "Отключён",
	rf_only: "Только РФ и локально",
	anonymized_cloud: "Обезличенное облако",
	gemini: "Облачный ассистент (основной)",
	yandexgpt: "YandexGPT",
	gigachat: "GigaChat",
	openai: "OpenAI",
	groq: "Groq",
	ollama: "Локальная модель (ПК)",
	server_managed: "Ключ клиники",
	custom_byok: "Собственный ключ",
	gemini_live: "Потоковая диктовка (основная)",
	yandex_speechkit: "Яндекс Диктовка",
	whisper_local: "Локальная диктовка (ПК)",
	browser_fallback: "Браузерное распознавание",
	standard: "Стандартное",
	high: "Повышенное",
	drill_filter: "Фильтр турбины кабинета",
	confirm_all: "Всегда спрашивать",
	balanced: "Сбалансированный",
	autonomous: "Автономный",
	manual: "Вручную",
	after_shift: "После закрытия смены",
	daily: "Ежедневно",
	yandex_disk: "Яндекс Диск",
	s3_ru: "Облачное хранилище S3",
};

export function isConfigAuditSensitiveKey(key: string): boolean {
	return CONFIG_AUDIT_SENSITIVE_KEY_PATTERN.test(key);
}

export function formatConfigSettingValueRu(
	value: unknown,
	options: {
		readonly isSecret?: boolean | undefined;
		readonly emptyLabel?: string | undefined;
		readonly maxLen?: number | undefined;
	} = {},
): string {
	if (options.isSecret) return "Скрыто";
	if (value === null || value === undefined) {
		return options.emptyLabel ?? "По умолчанию";
	}
	if (typeof value === "boolean") {
		return value ? "Включено" : "Выключено";
	}
	if (typeof value === "number") {
		return String(value);
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.length === 0) return options.emptyLabel ?? "Не задано";
		const mapped = CONFIG_SETTING_VALUE_LABELS_RU[trimmed] ?? trimmed;
		const maxLen = options.maxLen ?? 64;
		return mapped.length > maxLen ? `${mapped.slice(0, maxLen - 1)}…` : mapped;
	}
	if (Array.isArray(value)) {
		if (value.length === 0) return "Пусто";
		const allPrimitive = value.every(
			(item) =>
				typeof item === "string" ||
				typeof item === "number" ||
				typeof item === "boolean",
		);
		if (allPrimitive && value.length <= 4) {
			const formatted = value
				.map((item) => formatConfigSettingValueRu(item, { maxLen: 24 }))
				.join(", ");
			const maxLen = options.maxLen ?? 64;
			return formatted.length > maxLen
				? `${formatted.slice(0, maxLen - 1)}…`
				: formatted;
		}
		return `Список (${value.length})`;
	}
	if (typeof value === "object") {
		const entries = Object.entries(value);
		if (entries.length === 0) return "Пусто";
		if (
			"start" in value &&
			"end" in value &&
			typeof value.start === "string" &&
			typeof value.end === "string"
		) {
			return `${value.start}–${value.end}`;
		}
		return `Параметры (${entries.length})`;
	}
	return String(value);
}

export const configAuditSnapshotDiffItemSchema = z
	.object({
		key: z.string(),
		titleRu: z.string(),
		section: z.string(),
		subsection: z.string(),
		riskLevel: z.enum(["safe", "critical"]),
		beforeValue: z.unknown(),
		afterValue: z.unknown(),
		beforeTextRu: z.string(),
		afterTextRu: z.string(),
	})
	.strict();
export type ConfigAuditSnapshotDiffItem = z.infer<
	typeof configAuditSnapshotDiffItemSchema
>;

export const configAuditSnapshotSchema = z
	.object({
		batchId: z.string().uuid(),
		targetScope: z.enum(["org", "branch"]),
		targetClinicId: z.string().uuid().nullable(),
		targetBranchName: z.string().nullable(),
		sourceOrganizationName: z.string(),
		sourceBranchName: z.string().nullable(),
		actorUserId: z.string().uuid().nullable(),
		actorDisplayName: z.string().nullable(),
		appliedAt: z.string(),
		appliedCount: z.number().int().nonnegative(),
		roleMatrixUpdated: z.boolean(),
		revertedAt: z.string().nullable(),
		revertBatchId: z.string().uuid().nullable(),
		reason: z.string().nullable(),
		summaryLineRu: z.string(),
		added: z.array(configAuditSnapshotDiffItemSchema),
		changed: z.array(configAuditSnapshotDiffItemSchema),
		skippedProtectedCount: z.number().int().nonnegative().default(0),
	})
	.strict();
export type ConfigAuditSnapshot = z.infer<typeof configAuditSnapshotSchema>;

const MAX_SUMMARY_DELTAS = 5;

export function formatBranchNameLabelRu(
	branchName: string | null | undefined,
): string {
	const trimmed = typeof branchName === "string" ? branchName.trim() : "";
	if (!trimmed) return "Филиал";
	return /^филиал(?:\s|$|[«"(-])/i.test(trimmed)
		? trimmed
		: `Филиал «${trimmed}»`;
}

export function formatBranchTargetPhraseRu(
	branchName: string | null | undefined,
): string {
	const trimmed = typeof branchName === "string" ? branchName.trim() : "";
	if (!trimmed) return "филиал";
	return /^филиал(?:\s|$|[«"(-])/i.test(trimmed)
		? `«${trimmed}»`
		: `филиал «${trimmed}»`;
}

export function buildConfigAuditSummaryLineRu(input: {
	readonly targetScope: "org" | "branch";
	readonly targetBranchName: string | null;
	readonly added: readonly ConfigAuditSnapshotDiffItem[];
	readonly changed: readonly ConfigAuditSnapshotDiffItem[];
	readonly roleMatrixUpdated: boolean;
}): string {
	const targetLabel =
		input.targetScope === "branch" && input.targetBranchName
			? `Клонирование в ${formatBranchTargetPhraseRu(input.targetBranchName)}`
			: "Применение конфигурации организации";

	const deltaParts: string[] = [];
	for (const item of [...input.changed, ...input.added]) {
		if (isConfigAuditSensitiveKey(item.key)) continue;
		deltaParts.push(`${item.titleRu}: ${item.beforeTextRu} → ${item.afterTextRu}`);
	}
	if (input.roleMatrixUpdated) {
		deltaParts.push("Матрица прав ролей: Прежние правила → Обновлена");
	}

	if (deltaParts.length === 0) {
		return `${targetLabel} (без изменённых параметров)`;
	}

	const shown = deltaParts.slice(0, MAX_SUMMARY_DELTAS);
	const extra = deltaParts.length - shown.length;
	const suffix = extra > 0 ? ` и ещё ${extra}` : "";
	return `${targetLabel} (${deltaParts.length} изм.): ${shown.join("; ")}${suffix}`;
}

export function formatConfigAuditSnapshotMarkdown(
	snapshot: ConfigAuditSnapshot,
): string {
	const lines: string[] = [];
	const targetTitle =
		snapshot.targetScope === "branch" && snapshot.targetBranchName
			? formatBranchNameLabelRu(snapshot.targetBranchName)
			: "Вся организация";
	const sourceTitle = snapshot.sourceBranchName
		? `${snapshot.sourceOrganizationName} / ${formatBranchNameLabelRu(snapshot.sourceBranchName)}`
		: snapshot.sourceOrganizationName;

	lines.push("# Отчёт об изменении конфигурации клиники");
	lines.push("");
	lines.push(`- **Дата и время:** ${snapshot.appliedAt}`);
	lines.push(`- **Источник шаблона:** ${sourceTitle}`);
	lines.push(`- **Цель применения:** ${targetTitle}`);
	lines.push(
		`- **Инициатор:** ${snapshot.actorDisplayName ?? ROLE_REGISTRY.admin.labelRu}`,
	);
	lines.push(`- **Применено параметров:** ${snapshot.appliedCount}`);
	lines.push(
		`- **Матрица прав ролей:** ${snapshot.roleMatrixUpdated ? "Обновлена" : "Без изменений"}`,
	);
	if (snapshot.revertedAt) {
		lines.push(`- **Статус:** Откачено (${snapshot.revertedAt})`);
	}
	if (snapshot.reason) {
		lines.push(`- **Комментарий:** ${snapshot.reason}`);
	}
	lines.push("");
	lines.push("## Краткая сводка");
	lines.push("");
	lines.push(snapshot.summaryLineRu);
	lines.push("");

	const allItems = [
		...snapshot.changed.map((item) => ({ kind: "Изменено", item })),
		...snapshot.added.map((item) => ({ kind: "Добавлено", item })),
	].filter(({ item }) => !isConfigAuditSensitiveKey(item.key));

	if (allItems.length > 0) {
		lines.push("## Детали изменений");
		lines.push("");
		lines.push("| Тип | Параметр | Уровень | Было | Стало |");
		lines.push("|---|---|---|---|---|");
		for (const { kind, item } of allItems) {
			const risk = item.riskLevel === "critical" ? "Критическое" : "Безопасное";
			const safeBefore = item.beforeTextRu.replace(/\|/g, "\\|");
			const safeAfter = item.afterTextRu.replace(/\|/g, "\\|");
			const safeTitle = item.titleRu.replace(/\|/g, "\\|");
			lines.push(
				`| ${kind} | ${safeTitle} | ${risk} | ${safeBefore} | ${safeAfter} |`,
			);
		}
		lines.push("");
	}

	if (snapshot.skippedProtectedCount > 0) {
		lines.push(
			`> Примечание: пропущено защищённых или секретных параметров: ${snapshot.skippedProtectedCount}. Секретные ключи задаются отдельно в защищённом сейфе.`,
		);
		lines.push("");
	}

	return lines.join("\n");
}
