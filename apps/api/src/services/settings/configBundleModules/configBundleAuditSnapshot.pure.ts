import {
	buildConfigAuditSummaryLineRu,
	configAuditSnapshotSchema,
	formatConfigSettingValueRu,
	isConfigAuditSensitiveKey,
	SETTINGS_BY_KEY,
	type ConfigAuditSnapshot,
	type ConfigAuditSnapshotDiffItem,
	type SettingScopeType,
} from "@dental/shared";
import {
	isProtectedSettingKey,
	resolveRiskLevel,
} from "./configBundleSecurity.pure.js";
import {
	CONFIG_BUNDLE_ROLE_MATRIX_SETTING_KEY,
	ConfigBundleValidationError,
	type ConfigDiffSkippedEntry,
	type PlannedSettingBatchItem,
	type SettingsAuditRowProjection,
} from "./configBundleTypes.js";

export function prepareConfigBundleApplyPlan(input: {
	readonly selectedKeys: readonly string[];
	readonly bundleSettings: Readonly<Record<string, unknown>>;
	readonly targetScope: SettingScopeType;
	readonly targetScopeId: string;
	readonly effectiveBefore: Readonly<Record<string, { value: unknown } | undefined>>;
	readonly explicitTargetKeys: ReadonlySet<string>;
}): {
	readonly items: PlannedSettingBatchItem[];
	readonly skippedProtectedKeys: ConfigDiffSkippedEntry[];
	readonly addedSnapshotItems: ConfigAuditSnapshotDiffItem[];
	readonly changedSnapshotItems: ConfigAuditSnapshotDiffItem[];
} {
	const items: PlannedSettingBatchItem[] = [];
	const skippedProtectedKeys: ConfigDiffSkippedEntry[] = [];
	const addedSnapshotItems: ConfigAuditSnapshotDiffItem[] = [];
	const changedSnapshotItems: ConfigAuditSnapshotDiffItem[] = [];
	const seenKeys = new Set<string>();

	for (const key of input.selectedKeys) {
		if (seenKeys.has(key)) continue;
		seenKeys.add(key);

		const def = SETTINGS_BY_KEY.get(key);
		if (isProtectedSettingKey(key, def) || isConfigAuditSensitiveKey(key)) {
			skippedProtectedKeys.push({
				key,
				titleRu: def?.titleRu ?? key,
				reasonRu:
					"Секретный или защищённый параметр не может быть перезаписан через конфигурационный пакет.",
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
						? "Параметр задаётся на уровне организации и пропущен при применении к филиалу."
						: "Параметр не применим к уровню организации.",
			});
			continue;
		}

		if (!(key in input.bundleSettings)) {
			skippedProtectedKeys.push({
				key,
				titleRu: def.titleRu,
				reasonRu: "Ключ отсутствует в переданном конфигурационном пакете.",
			});
			continue;
		}

		const rawValue = input.bundleSettings[key];
		const parsed = def.schema.safeParse(rawValue);
		if (!parsed.success) {
			throw new ConfigBundleValidationError(
				`Недопустимое значение для "${def.titleRu}" (${key}): ${parsed.error.issues[0]?.message ?? "ошибка схемы"}`,
			);
		}

		const currentEntry = input.effectiveBefore[key];
		const beforeValue = currentEntry ? currentEntry.value : def.defaultValue;
		const afterValue = parsed.data;
		const diffItem: ConfigAuditSnapshotDiffItem = {
			key,
			titleRu: def.titleRu,
			section: def.section,
			subsection: def.subsection,
			riskLevel: resolveRiskLevel(def),
			beforeValue,
			afterValue,
			beforeTextRu: formatConfigSettingValueRu(beforeValue),
			afterTextRu: formatConfigSettingValueRu(afterValue),
		};
		if (input.explicitTargetKeys.has(key)) {
			changedSnapshotItems.push(diffItem);
		} else {
			addedSnapshotItems.push(diffItem);
		}

		items.push({
			scopeType: input.targetScope,
			scopeId: input.targetScopeId,
			key,
			value: afterValue,
		});
	}

	return {
		items,
		skippedProtectedKeys,
		addedSnapshotItems,
		changedSnapshotItems,
	};
}

export function sanitizeAuditSnapshotDiffItems(
	items: readonly ConfigAuditSnapshotDiffItem[],
): ConfigAuditSnapshotDiffItem[] {
	return items.filter((item) => {
		const def = SETTINGS_BY_KEY.get(item.key);
		return (
			!isProtectedSettingKey(item.key, def) &&
			!isConfigAuditSensitiveKey(item.key)
		);
	});
}

export function cleanAndResummarizeAuditSnapshot(
	snap: ConfigAuditSnapshot,
): ConfigAuditSnapshot {
	const cleanAdded = sanitizeAuditSnapshotDiffItems(snap.added);
	const cleanChanged = sanitizeAuditSnapshotDiffItems(snap.changed);
	return {
		...snap,
		added: cleanAdded,
		changed: cleanChanged,
		summaryLineRu: buildConfigAuditSummaryLineRu({
			targetScope: snap.targetScope,
			targetBranchName: snap.targetBranchName,
			added: cleanAdded,
			changed: cleanChanged,
			roleMatrixUpdated: snap.roleMatrixUpdated,
		}),
	};
}

export function buildFallbackSnapshotFromSettingsAuditRows(input: {
	readonly batchId: string;
	readonly rows: ReadonlyArray<SettingsAuditRowProjection>;
	readonly orgName: string;
	readonly branchNamesById: ReadonlyMap<string, string>;
}): ConfigAuditSnapshot | null {
	const first = input.rows[0];
	if (!first) return null;

	const targetScope: "org" | "branch" =
		first.scopeType === "branch" ? "branch" : "org";
	const targetClinicId = targetScope === "branch" ? first.scopeId : null;
	const targetBranchName = targetClinicId
		? (input.branchNamesById.get(targetClinicId) ?? null)
		: null;

	const added: ConfigAuditSnapshotDiffItem[] = [];
	const changed: ConfigAuditSnapshotDiffItem[] = [];
	let roleMatrixUpdated = false;
	let revertedAt: string | null = null;
	let revertBatchId: string | null = null;

	for (const row of input.rows) {
		if (row.revertedAt && !revertedAt) {
			revertedAt = row.revertedAt.toISOString();
			revertBatchId = row.revertBatchId ?? null;
		}
		if (row.settingKey === CONFIG_BUNDLE_ROLE_MATRIX_SETTING_KEY) {
			roleMatrixUpdated = true;
			continue;
		}
		const def = SETTINGS_BY_KEY.get(row.settingKey);
		if (
			row.isSecret ||
			isProtectedSettingKey(row.settingKey, def) ||
			isConfigAuditSensitiveKey(row.settingKey)
		) {
			continue;
		}
		if (!def) continue;

		const item: ConfigAuditSnapshotDiffItem = {
			key: row.settingKey,
			titleRu: def.titleRu,
			section: def.section,
			subsection: def.subsection,
			riskLevel: resolveRiskLevel(def),
			beforeValue: row.oldValueJson ?? def.defaultValue,
			afterValue: row.newValueJson,
			beforeTextRu: formatConfigSettingValueRu(row.oldValueJson, {
				isSecret: row.isSecret,
				emptyLabel: "По умолчанию",
			}),
			afterTextRu: formatConfigSettingValueRu(row.newValueJson, {
				isSecret: row.isSecret,
				emptyLabel: "По умолчанию",
			}),
		};
		if (row.oldValueJson === null) {
			added.push(item);
		} else {
			changed.push(item);
		}
	}

	const summaryLineRu = buildConfigAuditSummaryLineRu({
		targetScope,
		targetBranchName,
		added,
		changed,
		roleMatrixUpdated,
	});

	return configAuditSnapshotSchema.parse({
		batchId: input.batchId,
		targetScope,
		targetClinicId,
		targetBranchName,
		sourceOrganizationName: input.orgName,
		sourceBranchName: null,
		actorUserId: first.actorUserId ?? null,
		actorDisplayName: first.actorDisplayName ?? null,
		appliedAt: first.createdAt.toISOString(),
		appliedCount: added.length + changed.length,
		roleMatrixUpdated,
		revertedAt,
		revertBatchId,
		reason: first.reason ?? null,
		summaryLineRu,
		added,
		changed,
		skippedProtectedCount: 0,
	});
}
