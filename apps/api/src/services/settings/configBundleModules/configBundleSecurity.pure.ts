import {
	isConfigAuditSensitiveKey,
	SETTINGS_BY_KEY,
	type SettingDefinition,
	type SettingScopeType,
	staffRoleSchema,
} from "@dental/shared";
import { z } from "zod";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import type {
	ConfigDiffEntry,
	ConfigDiffRiskLevel,
	ConfigDiffSkippedEntry,
	ConfigDiffUnchangedEntry,
} from "./configBundleTypes.js";

export const SENSITIVE_KEY_PATTERN =
	/(secret|token|password|passwd|api_key|apikey|private_key|webhook_secret|credential|auth_key)/i;

export const roleMatrixOverrideValueSchema = z.union([
	z.enum(["none", "read", "own", "full"]),
	z.boolean(),
]);

export const roleMatrixOverridesSchema = z.record(
	staffRoleSchema,
	z.record(
		z.string().regex(/^[a-z0-9_.]+$/i, "Некорректный ключ права"),
		roleMatrixOverrideValueSchema,
	),
);

export function isProtectedSettingKey(
	key: string,
	def: SettingDefinition | undefined,
): boolean {
	if (SENSITIVE_KEY_PATTERN.test(key)) return true;
	if (!def) return true;
	if (def.isSecret || !def.exportableInBranchClone) return true;
	return false;
}

export function resolveRiskLevel(def: SettingDefinition): ConfigDiffRiskLevel {
	if (
		def.section === "team" ||
		def.section === "finance" ||
		def.section === "clinical" ||
		def.section === "it_admin" ||
		Boolean(def.impactWarningRu)
	) {
		return "critical";
	}
	return "safe";
}

export function stableNormalize(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(stableNormalize);
	}
	if (isPlainRecord(value)) {
		const sorted: Record<string, unknown> = {};
		for (const k of Object.keys(value).sort()) {
			sorted[k] = stableNormalize(value[k]);
		}
		return sorted;
	}
	return value;
}

export function stableValuesEqual(a: unknown, b: unknown): boolean {
	return JSON.stringify(stableNormalize(a)) === JSON.stringify(stableNormalize(b));
}

export function readSanitizedRoleMatrixOverrides(
	rawFlags: unknown,
): Record<string, Record<string, unknown>> | undefined {
	if (!isPlainRecord(rawFlags)) return undefined;
	const rawOverrides = rawFlags.roleMatrixOverrides;
	if (!isPlainRecord(rawOverrides)) return undefined;
	const parsed = roleMatrixOverridesSchema.safeParse(rawOverrides);
	if (!parsed.success) return undefined;
	const out: Record<string, Record<string, unknown>> = {};
	for (const [role, rules] of Object.entries(parsed.data)) {
		out[role] = { ...rules };
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

export function computeConfigBundleDiffEntries(input: {
	readonly bundleSettings: Readonly<Record<string, unknown>>;
	readonly targetScope: SettingScopeType;
	readonly targetResolved: Readonly<Record<string, { value: unknown } | undefined>>;
	readonly explicitTargetKeys: ReadonlySet<string>;
}): {
	readonly added: ConfigDiffEntry[];
	readonly changed: ConfigDiffEntry[];
	readonly unchanged: ConfigDiffUnchangedEntry[];
	readonly skippedProtectedKeys: ConfigDiffSkippedEntry[];
} {
	const added: ConfigDiffEntry[] = [];
	const changed: ConfigDiffEntry[] = [];
	const unchanged: ConfigDiffUnchangedEntry[] = [];
	const skippedProtectedKeys: ConfigDiffSkippedEntry[] = [];

	for (const [key, nextValue] of Object.entries(input.bundleSettings)) {
		const def = SETTINGS_BY_KEY.get(key);
		if (isProtectedSettingKey(key, def) || isConfigAuditSensitiveKey(key)) {
			skippedProtectedKeys.push({
				key,
				titleRu: def?.titleRu ?? key,
				reasonRu: def?.isSecret
					? "Секретный ключ переносится вручную через защищённый сейф."
					: "Параметр исключён из шаблона конфигурации для безопасности.",
			});
			continue;
		}
		if (!def) continue;

		if (!def.allowedScopes.includes(input.targetScope)) {
			skippedProtectedKeys.push({
				key,
				titleRu: def.titleRu,
				reasonRu:
					input.targetScope === "branch"
						? "Параметр задаётся на уровне организации или рабочего места, а не филиала."
						: "Параметр не применим к уровню организации.",
			});
			continue;
		}

		const parsedValue = def.schema.safeParse(nextValue);
		if (!parsedValue.success) {
			skippedProtectedKeys.push({
				key,
				titleRu: def.titleRu,
				reasonRu: "Значение не прошло проверку схемы параметра.",
			});
			continue;
		}

		const currentEntry = input.targetResolved[key];
		const currentValue = currentEntry ? currentEntry.value : def.defaultValue;
		if (stableValuesEqual(currentValue, parsedValue.data)) {
			unchanged.push({
				key,
				titleRu: def.titleRu,
				section: def.section,
				value: currentValue,
			});
			continue;
		}

		const diffEntry: ConfigDiffEntry = {
			key,
			titleRu: def.titleRu,
			section: def.section,
			subsection: def.subsection,
			riskLevel: resolveRiskLevel(def),
			currentValue,
			nextValue: parsedValue.data,
		};

		if (input.explicitTargetKeys.has(key)) {
			changed.push(diffEntry);
		} else {
			added.push(diffEntry);
		}
	}

	return { added, changed, unchanged, skippedProtectedKeys };
}
