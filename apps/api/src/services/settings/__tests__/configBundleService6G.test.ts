import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SETTINGS_BY_KEY, SETTINGS_REGISTRY } from "@dental/shared";
import {
	buildFallbackSnapshotFromSettingsAuditRows,
	cleanAndResummarizeAuditSnapshot,
	prepareConfigBundleApplyPlan,
	sanitizeAuditSnapshotDiffItems,
} from "../configBundleModules/configBundleAuditSnapshot.pure.js";
import {
	computeConfigBundleDiffEntries,
	isProtectedSettingKey,
	readSanitizedRoleMatrixOverrides,
	resolveRiskLevel,
	stableNormalize,
	stableValuesEqual,
} from "../configBundleModules/configBundleSecurity.pure.js";
import {
	CONFIG_BUNDLE_ROLE_MATRIX_SETTING_KEY,
	ConfigBundleValidationError,
} from "../configBundleModules/configBundleTypes.js";

function pickExportableSetting(scope: "branch" | "org") {
	const found = SETTINGS_REGISTRY.find(
		(def) =>
			!def.isSecret &&
			def.exportableInBranchClone &&
			def.allowedScopes.includes(scope) &&
			typeof def.defaultValue === "boolean",
	);
	assert.ok(found, `Expected boolean exportable setting for scope ${scope}`);
	return found;
}

describe("configBundleService 6G pure security & diff/apply planner suite", () => {
	it("protects secret/sensitive keys and resolves risk levels", () => {
		assert.equal(isProtectedSettingKey("custom_api_token", undefined), true);
		assert.equal(isProtectedSettingKey("unknown_key", undefined), true);

		const branchSetting = pickExportableSetting("branch");
		assert.equal(isProtectedSettingKey(branchSetting.key, branchSetting), false);

		const teamOrFinance = SETTINGS_REGISTRY.find(
			(d) => d.section === "finance" || d.section === "team",
		);
		assert.ok(teamOrFinance);
		assert.equal(resolveRiskLevel(teamOrFinance), "critical");
	});

	it("normalizes nested objects deterministically and validates roleMatrixOverrides", () => {
		const normA = stableNormalize({ b: 2, a: { y: 1, x: 0 } });
		const normB = stableNormalize({ a: { x: 0, y: 1 }, b: 2 });
		assert.equal(stableValuesEqual(normA, normB), true);
		assert.equal(stableValuesEqual({ a: 1 }, { a: 2 }), false);

		const validMatrix = readSanitizedRoleMatrixOverrides({
			roleMatrixOverrides: {
				doctor: { "billing.refund": "none", "emr.sign": true },
			},
		});
		assert.deepEqual(validMatrix, {
			doctor: { "billing.refund": "none", "emr.sign": true },
		});

		assert.equal(
			readSanitizedRoleMatrixOverrides({
				roleMatrixOverrides: { doctor: { "bad key!": "none" } },
			}),
			undefined,
		);
	});

	it("computeConfigBundleDiffEntries separates added, changed, unchanged, and skipped entries", () => {
		const branchBoolA = pickExportableSetting("branch");
		const nextBoolA = !Boolean(branchBoolA.defaultValue);

		const orgOnlySetting = SETTINGS_REGISTRY.find(
			(d) =>
				!d.isSecret &&
				d.exportableInBranchClone &&
				d.allowedScopes.includes("org") &&
				!d.allowedScopes.includes("branch"),
		);

		const branchBoolB = SETTINGS_REGISTRY.find(
			(d) =>
				d.key !== branchBoolA.key &&
				!d.isSecret &&
				d.exportableInBranchClone &&
				d.allowedScopes.includes("branch") &&
				typeof d.defaultValue === "boolean",
		);
		assert.ok(branchBoolB);

		const bundleSettings: Record<string, unknown> = {
			[branchBoolA.key]: nextBoolA,
			[branchBoolB.key]: branchBoolB.defaultValue,
			"telegram.bot_token": "secret-leak-attempt",
			...(orgOnlySetting ? { [orgOnlySetting.key]: orgOnlySetting.defaultValue } : {}),
		};

		const diff = computeConfigBundleDiffEntries({
			bundleSettings,
			targetScope: "branch",
			targetResolved: {
				[branchBoolA.key]: { value: branchBoolA.defaultValue },
				[branchBoolB.key]: { value: branchBoolB.defaultValue },
			},
			explicitTargetKeys: new Set([branchBoolA.key]),
		});

		assert.equal(diff.changed.length, 1);
		assert.equal(diff.changed[0]?.key, branchBoolA.key);
		assert.equal(diff.unchanged.some((u) => u.key === branchBoolB.key), true);
		assert.equal(
			diff.skippedProtectedKeys.some((s) => s.key === "telegram.bot_token"),
			true,
		);
		if (orgOnlySetting) {
			assert.equal(
				diff.skippedProtectedKeys.some((s) => s.key === orgOnlySetting.key),
				true,
			);
		}
	});

	it("prepareConfigBundleApplyPlan deduplicates keys, skips protected keys, and throws on invalid schema value", () => {
		const branchBool = pickExportableSetting("branch");
		const nextVal = !Boolean(branchBool.defaultValue);

		const plan = prepareConfigBundleApplyPlan({
			selectedKeys: [
				branchBool.key,
				branchBool.key,
				"webhook_secret",
				"non.existent.key",
			],
			bundleSettings: {
				[branchBool.key]: nextVal,
				webhook_secret: "12345",
			},
			targetScope: "branch",
			targetScopeId: "clinic-1",
			effectiveBefore: {
				[branchBool.key]: { value: branchBool.defaultValue },
			},
			explicitTargetKeys: new Set(),
		});

		assert.equal(plan.items.length, 1);
		assert.equal(plan.addedSnapshotItems.length, 1);
		assert.equal(plan.changedSnapshotItems.length, 0);
		assert.equal(plan.skippedProtectedKeys.length, 2);
		assert.equal(
			plan.skippedProtectedKeys.some((s) => s.key === "webhook_secret"),
			true,
		);
		assert.equal(
			plan.skippedProtectedKeys.some((s) => s.key === "non.existent.key"),
			true,
		);

		assert.throws(
			() =>
				prepareConfigBundleApplyPlan({
					selectedKeys: [branchBool.key],
					bundleSettings: { [branchBool.key]: "invalid-non-boolean" },
					targetScope: "branch",
					targetScopeId: "clinic-1",
					effectiveBefore: {},
					explicitTargetKeys: new Set(),
				}),
			ConfigBundleValidationError,
		);
	});

	it("sanitizes audit snapshot diffs and builds fallback snapshots without protected keys", () => {
		const branchBool = pickExportableSetting("branch");
		const def = SETTINGS_BY_KEY.get(branchBool.key);
		assert.ok(def);

		const filtered = sanitizeAuditSnapshotDiffItems([
			{
				key: branchBool.key,
				titleRu: def.titleRu,
				section: def.section,
				subsection: def.subsection,
				riskLevel: "safe",
				beforeValue: def.defaultValue,
				afterValue: !Boolean(def.defaultValue),
				beforeTextRu: "Нет",
				afterTextRu: "Да",
			},
			{
				key: "kkt_api_key",
				titleRu: "Secret",
				section: "finance",
				subsection: "kkt",
				riskLevel: "critical",
				beforeValue: "***",
				afterValue: "***",
				beforeTextRu: "***",
				afterTextRu: "***",
			},
		]);
		assert.equal(filtered.length, 1);
		assert.equal(filtered[0]?.key, branchBool.key);

		assert.equal(
			buildFallbackSnapshotFromSettingsAuditRows({
				batchId: "b-empty",
				rows: [],
				orgName: "Org",
				branchNamesById: new Map(),
			}),
			null,
		);

		const now = new Date("2026-12-15T10:00:00.000Z");
		const clinicUuid = "00000000-0000-4000-8000-000000000002";
		const orgUuid = "00000000-0000-4000-8000-000000000003";
		const fallback = buildFallbackSnapshotFromSettingsAuditRows({
			batchId: "00000000-0000-4000-8000-000000000001",
			orgName: "Клиника Тест",
			branchNamesById: new Map([[clinicUuid, "Филиал Центр"]]),
			rows: [
				{
					batchId: "00000000-0000-4000-8000-000000000001",
					scopeType: "branch",
					scopeId: clinicUuid,
					settingKey: branchBool.key,
					isSecret: false,
					oldValueJson: null,
					newValueJson: !Boolean(def.defaultValue),
					changeSource: "branch_clone",
					actorUserId: null,
					actorDisplayName: "Админ",
					reason: "Тест",
					createdAt: now,
					revertedAt: null,
					revertBatchId: null,
				},
				{
					batchId: "00000000-0000-4000-8000-000000000001",
					scopeType: "org",
					scopeId: orgUuid,
					settingKey: CONFIG_BUNDLE_ROLE_MATRIX_SETTING_KEY,
					isSecret: false,
					oldValueJson: null,
					newValueJson: {},
					changeSource: "branch_clone",
					actorUserId: null,
					actorDisplayName: "Админ",
					reason: "Тест",
					createdAt: now,
					revertedAt: null,
					revertBatchId: null,
				},
			],
		});

		assert.ok(fallback);
		assert.equal(fallback.targetBranchName, "Филиал Центр");
		assert.equal(fallback.added.length, 1);
		assert.equal(fallback.roleMatrixUpdated, true);

		const cleaned = cleanAndResummarizeAuditSnapshot(fallback);
		assert.equal(cleaned.added.length, 1);
		assert.ok(cleaned.summaryLineRu.length > 0);
	});
});
