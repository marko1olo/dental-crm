import { z } from "zod";
import { clinicModeSchema, staffRoleSchema, type ClinicMode } from "../schemas/aiAndEgiszSchemas.js";
import { isValidTimeZone } from "../schemas/speechProviderSchemas.js";
import { isSafePublicHttpsUrl } from "../whitelabel/contracts.js";

export const settingScopeTypeSchema = z.enum(["org", "branch", "workstation", "user"]);
export type SettingScopeType = z.infer<typeof settingScopeTypeSchema>;

const S3_BUCKET_DNS_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const IPV4_LITERAL_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Validates S3/Yandex/Selectel DNS-compliant bucket names (3..63 chars, no uppercase, traversal, dots/hyphens adjacent, or IP literals). */
export function isValidS3BucketName(raw: string): boolean {
	if (raw.length < 3 || raw.length > 63) return false;
	if (!S3_BUCKET_DNS_RE.test(raw)) return false;
	if (raw.includes("..") || raw.includes(".-") || raw.includes("-.")) return false;
	if (IPV4_LITERAL_RE.test(raw)) return false;
	return true;
}

/** Пустая строка или строгое DNS-совместимое имя бакета S3 (3–63 символа, строчные латинские буквы, цифры, точка, дефис). */
export const optionalS3BucketNameSchema = z
	.string()
	.trim()
	.max(63)
	.refine(
		(val) => val === "" || isValidS3BucketName(val),
		"Укажите корректное имя бакета S3 (3–63 символа: строчные латинские буквы, цифры, дефис или точка; без пробелов и путей) или оставьте поле пустым.",
	);

/** Пустая строка или строгий публичный адрес HTTPS без логина, пароля и внутренних/метадата-хостов. */
export const optionalHttpsUrlSchema = z
	.string()
	.trim()
	.max(500)
	.refine((val) => {
		if (val === "") return true;
		if (!isSafePublicHttpsUrl(val)) return false;
		const parsed = new URL(val);
		const host = parsed.hostname.toLowerCase();
		return !parsed.username && !parsed.password && !host.endsWith(".localhost");
	}, "Укажите публичный адрес с https:// (без логина, пароля и локальных адресов) или оставьте поле пустым.");

export const settingTierSchema = z.enum(["basic", "guided", "power_user", "it_admin"]);
export type SettingTier = z.infer<typeof settingTierSchema>;

export const settingsSectionIdSchema = z.enum([
	"profile",
	"clinic",
	"team",
	"clinical",
	"finance",
	"hardware",
	"integrations",
	"ai",
	"data",
	"it_admin",
]);
export type SettingsSectionId = z.infer<typeof settingsSectionIdSchema>;

export const settingDomainIdSchema = z.enum([
	"profile",
	"clinic_branches",
	"schedule_chairs",
	"clinical_emr",
	"finance_cashbox",
	"hardware_lan",
	"integrations_channels",
	"ai_voice",
	"data_backup_security",
]);
export type SettingDomainId = z.infer<typeof settingDomainIdSchema>;

export const settingsSaveModeSchema = z.enum(["instant_optimistic", "dirty_save_bar"]);
export type SettingsSaveMode = z.infer<typeof settingsSaveModeSchema>;

export const settingsStaffRoleSchema = z.enum([
	...staffRoleSchema.options,
	"lab_technician",
	"system_admin",
]);
export type SettingsStaffRole = z.infer<typeof settingsStaffRoleSchema>;

export interface SettingDefinition<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
	/** Стабильный ключ в dot-notation, например "clinical.autonomy.max_doctor_discount_percent" */
	readonly key: string;
	readonly domain: SettingDomainId;
	readonly section: SettingsSectionId;
	readonly subsection: string;
	readonly titleRu: string;
	readonly descriptionRu: string;
	/** Живые русские синонимы для поиска в Настройках и Ctrl+K Omnibar */
	readonly keywordsRu: readonly string[];
	readonly schema: TSchema;
	readonly defaultValue: z.infer<TSchema>;
	/** Разрешённые скоупы в порядке приоритета (от общего к частному) */
	readonly allowedScopes: readonly SettingScopeType[];
	readonly scopes: readonly SettingScopeType[];
	readonly tier: SettingTier;
	readonly saveMode: SettingsSaveMode;
	readonly minRole: SettingsStaffRole;
	readonly permissions: readonly string[];
	readonly readPermission: string;
	readonly writePermission: string;
	readonly hiddenInModes?: readonly ClinicMode[] | undefined;
	readonly isSecret: boolean;
	readonly isItOnly: boolean;
	readonly connectionTesterId?: string | undefined;
	readonly impactWarningRu?: string | undefined;
	readonly exportableInBranchClone: boolean;
}

export interface DefineSettingInput<TSchema extends z.ZodTypeAny> {
	readonly key: string;
	readonly domain: SettingDomainId;
	readonly section: SettingsSectionId;
	readonly subsection: string;
	readonly titleRu: string;
	readonly descriptionRu: string;
	readonly keywordsRu: readonly string[];
	readonly schema: TSchema;
	readonly defaultValue: z.infer<TSchema>;
	readonly allowedScopes: readonly SettingScopeType[];
	readonly tier: SettingTier;
	readonly saveMode: SettingsSaveMode;
	readonly minRole?: SettingsStaffRole | undefined;
	readonly readPermission: string;
	readonly writePermission: string;
	readonly hiddenInModes?: readonly ClinicMode[] | undefined;
	readonly isSecret?: boolean | undefined;
	readonly isItOnly?: boolean | undefined;
	readonly connectionTesterId?: string | undefined;
	readonly impactWarningRu?: string | undefined;
	readonly exportableInBranchClone: boolean;
}

/** Создаёт строго типизированный дескриптор настройки для реестра. */
export function defineSetting<TSchema extends z.ZodTypeAny>(
	input: DefineSettingInput<TSchema>,
): SettingDefinition<TSchema> {
	const isItOnly = input.isItOnly ?? input.tier === "it_admin";
	const isSecret = input.isSecret ?? false;
	const minRole: SettingsStaffRole = input.minRole ?? (isItOnly ? "system_admin" : "owner");
	const permissions =
		input.readPermission === input.writePermission
			? [input.readPermission]
			: [input.readPermission, input.writePermission];

	return {
		key: input.key,
		domain: input.domain,
		section: input.section,
		subsection: input.subsection,
		titleRu: input.titleRu,
		descriptionRu: input.descriptionRu,
		keywordsRu: input.keywordsRu,
		schema: input.schema,
		defaultValue: input.defaultValue,
		allowedScopes: input.allowedScopes,
		scopes: input.allowedScopes,
		tier: input.tier,
		saveMode: input.saveMode,
		minRole,
		permissions,
		readPermission: input.readPermission,
		writePermission: input.writePermission,
		isSecret,
		isItOnly,
		exportableInBranchClone: input.exportableInBranchClone,
		...(input.hiddenInModes !== undefined ? { hiddenInModes: input.hiddenInModes } : {}),
		...(input.connectionTesterId !== undefined
			? { connectionTesterId: input.connectionTesterId }
			: {}),
		...(input.impactWarningRu !== undefined ? { impactWarningRu: input.impactWarningRu } : {}),
	};
}

export interface ResolvedSettingValue<T = unknown> {
	readonly key: string;
	readonly effectiveValue: T;
	readonly sourceScope: SettingScopeType | "default" | "env_fallback";
	readonly sourceScopeId: string | null;
	readonly isOverriddenAtRequestedScope: boolean;
	readonly inheritedValue?: T | undefined;
	readonly updatedAt: string | null;
	readonly updatedByDisplayName: string | null;
}

export interface SettingsSectionMeta {
	readonly id: SettingsSectionId;
	readonly titleRu: string;
	readonly descriptionRu: string;
	readonly hiddenByDefault: boolean;
	readonly hiddenInSoloMode: boolean;
}

export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
	{
		id: "profile",
		titleRu: "Мой профиль",
		descriptionRu: "Личные данные, тема оформления, звуки, автоблокировка и календарь.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "clinic",
		titleRu: "Клиника и филиалы",
		descriptionRu: "Масштаб, юридические реквизиты, брендинг бланков, филиалы, кресла и график.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "team",
		titleRu: "Команда и права",
		descriptionRu: "Сотрудники, приглашения, смены и гибкая матрица прав доступа.",
		hiddenByDefault: false,
		hiddenInSoloMode: true,
	},
	{
		id: "clinical",
		titleRu: "Прайс и приём",
		descriptionRu: "Прейскурант, автономия врача, зубная формула, бланки и расход материалов.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "finance",
		titleRu: "Финансы и касса",
		descriptionRu: "Налогообложение, чеки, эквайринг, СБП, зарплата врачей и рассрочки.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "hardware",
		titleRu: "Оборудование и этот ПК",
		descriptionRu: "Паспорт рабочего места, фискальный регистратор, принтеры, визиографы и производительность.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "integrations",
		titleRu: "Связь и интеграции",
		descriptionRu: "Напоминания, мессенджеры, телефония, онлайн-запись и внешние сервисы.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "ai",
		titleRu: "ИИ-ассистент и голос",
		descriptionRu: "Приватность данных, провайдеры ИИ, голосовая диктовка и уровень доверия.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "data",
		titleRu: "Данные, бэкапы и аудит",
		descriptionRu: "Перенос базы, резервное копирование, журнал действий и история настроек.",
		hiddenByDefault: false,
		hiddenInSoloMode: false,
	},
	{
		id: "it_admin",
		titleRu: "Инженерная консоль",
		descriptionRu: "Технический пульт: сейф секретов, клонирование филиалов, очереди и диагностика.",
		hiddenByDefault: true,
		hiddenInSoloMode: true,
	},
] as const;

export const connectionTestStatusSchema = z.enum([
	"ok",
	"not_configured",
	"offline",
	"error",
]);
export type ConnectionTestStatus = z.infer<typeof connectionTestStatusSchema>;

export const connectionTestResultSchema = z
	.object({
		ok: z.boolean(),
		status: connectionTestStatusSchema.optional(),
		latencyMs: z.number().int().nonnegative(),
		checkedAt: z.string(),
		summaryRu: z.string(),
		remediationHintRu: z.string().optional(),
		technicalDetail: z
			.object({
				code: z.string(),
				httpStatus: z.number().int().optional(),
				endpointRedacted: z.string().optional(),
			})
			.strict()
			.optional(),
		metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
	})
	.strict();
export type ConnectionTestResult = z.infer<typeof connectionTestResultSchema>;

export const settingsBatchUpdateSchema = z
	.object({
		scopeType: settingScopeTypeSchema,
		scopeId: z.string().uuid(),
		reason: z.string().trim().max(300).optional(),
		source: z
			.enum(["ui", "onboarding", "ai_copilot", "json_import", "branch_clone", "api"])
			.default("ui"),
		changes: z
			.array(
				z
					.object({
						key: z.string().min(3).max(160),
						action: z.enum(["set", "reset_to_inherited"]).default("set"),
						value: z.unknown().optional(),
					})
					.strict(),
			)
			.min(1)
			.max(100),
	})
	.strict();
export type SettingsBatchUpdateInput = z.infer<typeof settingsBatchUpdateSchema>;

export const clinicConfigBundleV2Schema = z
	.object({
		schemaVersion: z.literal(2),
		exportedAt: z.string().datetime(),
		sourceOrganizationName: z.string(),
		sourceBranchName: z.string().nullable(),
		scope: z.enum(["org", "branch"]),
		settings: z.record(z.string(), z.unknown()),
		roleMatrixOverrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
		chairs: z
			.array(
				z
					.object({
						name: z.string(),
						specialty: z.string().optional(),
						workingHours: z.unknown().optional(),
					})
					.strict(),
			)
			.optional(),
		requiredSecretKeys: z.array(z.string()),
	})
	.strict();
export type ClinicConfigBundleV2 = z.infer<typeof clinicConfigBundleV2Schema>;

export const onboardingCompleteV2Schema = z
	.object({
		profile: z
			.object({
				clinicName: z.string().trim().min(1).max(160),
				phone: z.string().trim().max(40).default(""),
				timezone: z
					.string()
					.trim()
					.min(3)
					.max(80)
					.refine(isValidTimeZone, "Укажите корректный часовой пояс.")
					.default("Europe/Moscow"),
				mode: clinicModeSchema,
				specialties: z.array(z.string()).default(["therapy", "hygiene"]),
				inn: z.string().trim().max(12).optional(),
				kpp: z.string().trim().max(9).optional(),
				ogrn: z.string().trim().max(15).optional(),
				legalAddress: z.string().trim().max(500).optional(),
				signatoryName: z.string().trim().max(200).optional(),
			})
			.strict(),
		chairs: z
			.array(
				z
					.object({
						name: z.string().trim().min(1).max(120),
						specialty: z.string().trim().max(64).default("therapist"),
						isDefault: z.boolean().default(false),
					})
					.strict(),
			)
			.min(1)
			.max(30),
		schedule: z
			.object({
				workdayStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
				workdayEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
				workingDays: z.array(z.number().int().min(0).max(6)).min(1),
				defaultVisitMinutes: z.number().int().min(10).max(180).default(30),
				appointmentBufferMinutes: z.number().int().min(0).max(60).default(5),
			})
			.strict(),
		starterServices: z
			.array(
				z
					.object({
						code: z.string().trim().min(1).max(64),
						title: z.string().trim().min(1).max(240),
						category: z.string().trim().min(1).max(80),
						specialty: z.string().trim().max(80).optional(),
						priceKopecks: z.number().int().nonnegative(),
						durationMinutes: z.number().int().positive().max(360).default(30),
						taxDeductible: z.boolean().default(true),
					})
					.strict(),
			)
			.max(200)
			.optional(),
		initialTeam: z
			.array(
				z
					.object({
						fullName: z.string().trim().min(2).max(160),
						role: settingsStaffRoleSchema,
						generatePin: z.boolean().default(true),
					})
					.strict(),
			)
			.max(50)
			.optional(),
		detectedWorkstation: z
			.object({
				deviceFingerprint: z.string().min(8).max(128),
				displayName: z.string().min(1).max(120),
				selectedDevicePresets: z.array(z.string()).default([]),
			})
			.strict()
			.optional(),
	})
	.strict();
export type OnboardingCompleteV2Input = z.infer<typeof onboardingCompleteV2Schema>;
