import type { ClinicMode } from "../schemas/aiAndEgiszSchemas.js";
import { SETTINGS_REGISTRY } from "./registryDefinitions.js";
import {
	settingsStaffRoleSchema,
	type SettingDefinition,
	type SettingDomainId,
	type SettingScopeType,
	type SettingsSectionId,
	type SettingsStaffRole,
	type SettingTier,
} from "./registryTypes.js";

const IT_ADMIN_CAPABLE_ROLES: ReadonlySet<SettingsStaffRole> = new Set([
	"owner",
	"system_admin",
	"head_doctor",
]);

const perms = (...list: string[]): ReadonlySet<string> => new Set(["authenticated", ...list]);

const ROLE_SETTINGS_PERMISSIONS: Record<SettingsStaffRole, ReadonlySet<string>> = {
	owner: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "clinical.write", "finance.read", "finance.write",
		"analytics.read", "payroll.read", "payroll.read.own", "inventory.read",
		"inventory.write", "settings.read", "settings.write", "egisz.submit",
		"communications.read", "communications.write", "agent.read", "agent.write",
		"workstation.read", "workstation.write", "system.it_admin",
		"system.secrets.read", "system.secrets.write",
	),
	system_admin: perms(
		"settings.read", "settings.write", "communications.read", "communications.write",
		"agent.read", "agent.write", "workstation.read", "workstation.write",
		"system.it_admin", "system.secrets.read", "system.secrets.write",
	),
	admin: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "clinical.write", "finance.read", "finance.write",
		"payroll.read", "payroll.read.own", "inventory.read", "inventory.write",
		"settings.read", "settings.write", "egisz.submit", "communications.read",
		"communications.write", "agent.read", "agent.write", "workstation.read",
		"workstation.write",
	),
	head_doctor: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "clinical.write", "finance.read", "analytics.read",
		"payroll.read", "payroll.read.own", "inventory.read", "inventory.write",
		"settings.read", "egisz.submit", "communications.read", "communications.write",
		"agent.read", "agent.write", "workstation.read", "workstation.write", "system.it_admin",
	),
	manager: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "finance.read", "finance.write", "analytics.read",
		"payroll.read", "inventory.read", "inventory.write", "settings.read",
		"communications.read", "communications.write",
	),
	accountant: perms(
		"patients.read", "finance.read", "finance.write", "analytics.read",
		"payroll.read", "payroll.read.own", "inventory.read", "settings.read",
	),
	senior_admin: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "finance.read", "finance.write", "payroll.read.own",
		"inventory.read", "inventory.write", "settings.read", "communications.read",
		"communications.write", "agent.read", "agent.write", "workstation.read", "workstation.write",
	),
	administrator: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "finance.read", "finance.write", "inventory.read",
		"settings.read", "communications.read", "communications.write",
		"agent.read", "agent.write", "workstation.read",
	),
	registrar: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "finance.read", "finance.write", "inventory.read",
		"settings.read", "communications.read", "communications.write",
		"agent.read", "workstation.read",
	),
	doctor: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "clinical.write", "finance.read", "inventory.read",
		"inventory.write", "payroll.read.own", "egisz.submit", "communications.read",
		"agent.read", "agent.write", "workstation.read", "workstation.write",
	),
	senior_nurse: perms(
		"schedule.read", "patients.read", "clinical.read", "inventory.read",
		"inventory.write", "payroll.read.own", "settings.read", "communications.read", "agent.read",
	),
	assistant: perms(
		"schedule.read", "patients.read", "clinical.read", "inventory.read",
		"inventory.write", "payroll.read.own", "communications.read", "agent.read",
	),
	curator: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"clinical.read", "finance.read", "analytics.read",
		"communications.read", "communications.write",
	),
	call_center_operator: perms(
		"schedule.read", "schedule.write", "patients.read", "patients.write",
		"communications.read", "communications.write",
	),
	marketer: perms("analytics.read", "communications.read", "communications.write", "settings.read"),
	dental_technician: perms("inventory.read", "payroll.read.own"),
	lab_technician: perms("inventory.read", "payroll.read.own"),
};

const CYRILLIC_TO_LATIN: Readonly<Record<string, string>> = {
	а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
	и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
	с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh",
	щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

const SYNONYM_EXPANSIONS: Readonly<Record<string, readonly string[]>> = {
	timezone: ["часовой пояс", "пояс", "время"],
	"таймзона": ["часовой пояс", "пояс"],
	atol: ["атол", "ккт"],
	"атол": ["atol", "ккт", "фискальный регистратор"],
	"тормозит": ["слабый компьютер", "производительность", "размытие", "лаги"],
	"лаги": ["тормозит", "слабый компьютер", "производительность"],
	low_spec: ["слабый компьютер", "тормозит"],
	"low-spec": ["слабый компьютер", "тормозит"],
	telegram: ["телеграм", "бот"],
	whatsapp: ["ватсап"],
	gemini: ["джемини", "ии"],
	backup: ["бэкап", "резервная копия"],
	"бэкап": ["резервная копия", "архив"],
	dark: ["тёмная тема", "темная тема"],
	sbp: ["сбп", "qr"],
};

function normalizeSearchText(raw: string): string {
	return raw.trim().toLowerCase().replace(/ё/g, "е");
}

function transliterateRuToLatin(text: string): string {
	let out = "";
	for (const ch of text) {
		out += CYRILLIC_TO_LATIN[ch] ?? ch;
	}
	return out;
}

export interface SettingVisibilityOptions {
	readonly role?: SettingsStaffRole | string | undefined;
	readonly scope?: SettingScopeType | undefined;
	readonly clinicMode?: ClinicMode | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly showItAdmin?: boolean | undefined;
	readonly domain?: SettingDomainId | undefined;
	readonly section?: SettingsSectionId | undefined;
	readonly tier?: SettingTier | undefined;
	readonly includeSecrets?: boolean | undefined;
}

function normalizeRoleForSettings(rawRole: string): SettingsStaffRole | null {
	const parsed = settingsStaffRoleSchema.safeParse(rawRole.trim().toLowerCase());
	return parsed.success ? parsed.data : null;
}

export function canRoleAccessSetting(
	definition: SettingDefinition,
	options?: SettingVisibilityOptions,
): boolean {
	const showItAdmin = options?.showItAdmin === true;
	if ((definition.isItOnly || definition.tier === "it_admin") && !showItAdmin) {
		return false;
	}
	if (options?.scope && !definition.allowedScopes.includes(options.scope)) return false;
	if (options?.clinicMode && definition.hiddenInModes?.includes(options.clinicMode)) return false;
	if (options?.isSoloDoctor && definition.hiddenInModes?.includes("solo_doctor")) return false;
	if (options?.domain && definition.domain !== options.domain) return false;
	if (options?.section && definition.section !== options.section) return false;
	if (options?.tier && definition.tier !== options.tier) return false;
	if (options?.includeSecrets === false && definition.isSecret) return false;
	if (!options?.role) return true;

	const role = normalizeRoleForSettings(options.role);
	if (!role) return false;
	if (definition.isItOnly && !IT_ADMIN_CAPABLE_ROLES.has(role)) return false;
	if (options.isSoloDoctor && (role === "doctor" || role === "owner") && !definition.isItOnly) {
		return true;
	}
	return ROLE_SETTINGS_PERMISSIONS[role].has(definition.readPermission);
}

export type SettingsSearchMatchField =
	| "key"
	| "titleRu"
	| "keywordsRu"
	| "descriptionRu"
	| "subsection"
	| "all";

export interface SettingsSearchResult {
	readonly definition: SettingDefinition;
	readonly score: number;
	readonly matchedIn: SettingsSearchMatchField;
}

export interface SettingsSearchOptions extends SettingVisibilityOptions {
	readonly query?: string | undefined;
	readonly limit?: number | undefined;
}

function expandTokenVariants(token: string): readonly string[] {
	const variants = new Set<string>([token, transliterateRuToLatin(token)]);
	const synonyms = SYNONYM_EXPANSIONS[token];
	if (synonyms) {
		for (const synonym of synonyms) {
			variants.add(normalizeSearchText(synonym));
		}
	}
	return Array.from(variants);
}

function scoreEntryAgainstTokens(
	definition: SettingDefinition,
	tokens: readonly string[],
): { readonly matched: boolean; readonly score: number; readonly matchedIn: SettingsSearchMatchField } {
	const keyNorm = normalizeSearchText(definition.key);
	const titleNorm = normalizeSearchText(definition.titleRu);
	const descNorm = normalizeSearchText(definition.descriptionRu);
	const subsectionNorm = normalizeSearchText(definition.subsection);
	const keywordsNorm = definition.keywordsRu.map(normalizeSearchText);
	const titleLatin = transliterateRuToLatin(titleNorm);
	const keywordsLatin = keywordsNorm.map(transliterateRuToLatin);

	let totalScore = 0;
	let primaryField: SettingsSearchMatchField = "descriptionRu";

	for (const token of tokens) {
		const variants = expandTokenVariants(token);
		let tokenBest = 0;
		let tokenField: SettingsSearchMatchField | null = null;

		for (const variant of variants) {
			if (keyNorm === variant && 120 > tokenBest) {
				tokenBest = 120;
				tokenField = "key";
			} else if (keyNorm.includes(variant) && 85 > tokenBest) {
				tokenBest = 85;
				tokenField = "key";
			}
			if (titleNorm.startsWith(variant) && 95 > tokenBest) {
				tokenBest = 95;
				tokenField = "titleRu";
			} else if ((titleNorm.includes(variant) || titleLatin.includes(variant)) && 75 > tokenBest) {
				tokenBest = 75;
				tokenField = "titleRu";
			}
			for (let i = 0; i < keywordsNorm.length; i += 1) {
				const kw = keywordsNorm[i];
				const kwLat = keywordsLatin[i];
				if ((kw === variant || kwLat === variant) && 90 > tokenBest) {
					tokenBest = 90;
					tokenField = "keywordsRu";
				} else if ((kw?.includes(variant) || kwLat?.includes(variant)) && 70 > tokenBest) {
					tokenBest = 70;
					tokenField = "keywordsRu";
				}
			}
			if (subsectionNorm.includes(variant) && 50 > tokenBest) {
				tokenBest = 50;
				tokenField = "subsection";
			}
			if (descNorm.includes(variant) && 40 > tokenBest) {
				tokenBest = 40;
				tokenField = "descriptionRu";
			}
		}

		if (tokenField === null || tokenBest === 0) {
			return { matched: false, score: 0, matchedIn: "descriptionRu" };
		}
		totalScore += tokenBest;
		if (tokenField === "key" || tokenField === "titleRu" || tokenField === "keywordsRu") {
			primaryField = tokenField;
		}
	}

	return { matched: true, score: totalScore, matchedIn: primaryField };
}

export function searchSettingsRegistry(
	options?: SettingsSearchOptions,
): readonly SettingsSearchResult[] {
	const limit = options?.limit ?? 50;
	const tokens = normalizeSearchText(options?.query ?? "")
		.split(/\s+/)
		.map((t) => t.trim())
		.filter((t) => t.length > 0);

	const results: SettingsSearchResult[] = [];
	for (const definition of SETTINGS_REGISTRY) {
		if (!canRoleAccessSetting(definition, options)) continue;
		if (tokens.length === 0) {
			results.push({ definition, score: 1, matchedIn: "all" });
			continue;
		}
		const scored = scoreEntryAgainstTokens(definition, tokens);
		if (scored.matched) {
			results.push({ definition, score: scored.score, matchedIn: scored.matchedIn });
		}
	}

	results.sort((a, b) => b.score - a.score || a.definition.key.localeCompare(b.definition.key));
	return results.slice(0, Math.max(0, limit));
}
