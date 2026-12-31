/**
 * migrationAiTools6G.test.ts — Регрессионные и Red-Team тесты для 7 AI-инструментов Omni-Migrator 2.0 (08Z MIG-GAP-5):
 * 1. Паритет Frozen Core (24/25/38) сохранён; 7 migration_* инструментов доступны через реестр и crm_discover/crm_call.
 * 2. migration_commit_bundle и migration_delta_cutover заблокированы HARD_LOCK без подтверждения (и в ToolDispatcher, и напрямую).
 * 3. migration_probe_readonly и migration_prepare_bundle_plan гарантируют Zero-PII (0 сырых ФИО/телефонов/паспортов, forceMaskPii: true).
 * 4. rf_only блокирует любые вызовы зарубежных LLM в migration/llmClient.ts и передаёт allowLlm: false в probeBundleFn.
 * 5. RBAC fail-closed: не-owner/doctor (в командной клинике) получает 403 FORBIDDEN_ROLE.
 * 6. web_browser и android_capacitor не получают desktop_native ФС-поиск (DESKTOP_DENIED).
 * 7. import_clinic_data_file честно ограничивает supportedModes: ["desktop_native"] и 50 MiB.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { z } from "zod";
import { requestLlmJson } from "../../../../migration/llmClient.js";
import { findCrmActionSpec } from "../../../harness/discovery/index.js";
import { getFrozenCoreTools } from "../../../harness/discovery/frozenCoreContract.js";
import { ToolDispatcher } from "../../../harness/toolDispatcher.js";
import { runWithAiPrivacyContext } from "../../../privacy/aiPrivacyFirewall.js";
import { dentalToolsRegistry, executeDentalTool, isHardLockedDentalTool } from "../../index.js";
import type { DentalToolContext } from "../../types.js";
import type { ToolErrorOutcome } from "../domainToolGuards.js";
import { importClinicDataFileTool, MAX_IMPORT_FILE_BYTES } from "../importClinicDataFileTool.js";
import {
	handleMigrationApplyClarification,
	handleMigrationCommitBundle,
	handleMigrationDeltaCutover,
	handleMigrationDiscoverSources,
	handleMigrationDryRunReconcile,
	handleMigrationPrepareBundlePlan,
	handleMigrationProbeReadonly,
	migrationAiToolsRegistry,
	setMigrationAiToolDeps,
} from "../migrationAiTools.js";

const ORG_ID = "01945000-0000-7000-8000-000000000701";
const BUNDLE_ID = "01945000-0000-7000-8000-000000000702";
const USER_ID = "01945000-0000-7000-8000-000000000703";

const OWNER_DESKTOP_CTX: DentalToolContext = {
	organizationId: ORG_ID,
	userId: USER_ID,
	userRole: "owner",
	clinicMode: "small_clinic",
	runtimeMode: "desktop_native",
	allowLocalExecution: true,
};

const OWNER_WEB_CTX: DentalToolContext = {
	organizationId: ORG_ID,
	userId: USER_ID,
	userRole: "owner",
	clinicMode: "small_clinic",
	runtimeMode: "web_browser",
};

const TEAM_DOCTOR_CTX: DentalToolContext = {
	organizationId: ORG_ID,
	userId: USER_ID,
	userRole: "doctor",
	clinicMode: "small_clinic",
	runtimeMode: "desktop_native",
};

afterEach(() => {
	setMigrationAiToolDeps(null);
});

function assertToolErrorOutcome(val: unknown): asserts val is ToolErrorOutcome {
	assert.ok(
		typeof val === "object" &&
			val !== null &&
			"success" in val &&
			val.success === false &&
			"code" in val &&
			typeof val.code === "string" &&
			"statusCode" in val &&
			typeof val.statusCode === "number",
		`Expected ToolErrorOutcome, got: ${JSON.stringify(val)}`,
	);
}

describe("Wave 10 / 08Z MIG-GAP-5 — 7 AI Migration Tools (HARD_LOCK + Forced Zero-PII + rf_only)", () => {
	it("1. Preserves Frozen Core 25/26/39 byte contract and registers all 9 migration_* tools", () => {
		assert.equal(getFrozenCoreTools("web_browser").length, 25);
		assert.equal(getFrozenCoreTools("android_capacitor").length, 26);
		assert.equal(getFrozenCoreTools("desktop_native").length, 39);

		const expected = [
			"migration_discover_sources",
			"migration_probe_readonly",
			"migration_prepare_bundle_plan",
			"migration_apply_clarification",
			"migration_dry_run_reconcile",
			"migration_get_reconciliation",
			"migration_commit_bundle",
			"migration_delta_cutover",
			"migration_list_watermarks",
		];
		const registryNames = new Set(dentalToolsRegistry.map((t) => t.name));
		for (const name of expected) {
			assert.equal(registryNames.has(name), true, `Missing ${name} in dentalToolsRegistry`);
		}
		assert.equal(migrationAiToolsRegistry.length, 9);
		assert.deepEqual(importClinicDataFileTool.supportedModes, ["desktop_native"]);
		assert.equal(MAX_IMPORT_FILE_BYTES, 50 * 1024 * 1024);
	});

	it("2. Blocks migration_commit_bundle and migration_delta_cutover with HARD_LOCK even in autonomous mode", async () => {
		assert.equal(isHardLockedDentalTool("migration_commit_bundle", { bundleId: BUNDLE_ID }), true);
		assert.equal(isHardLockedDentalTool("migration_delta_cutover", { bundleId: BUNDLE_ID }), true);

		let executeCalls = 0;
		setMigrationAiToolDeps({
			executeBundleFn: async () => {
				executeCalls += 1;
				throw new Error("Must never run without confirmation");
			},
			listWatermarksFn: async () => [],
			getBundleDetailFn: async () => null,
		});

		const commitDirect = await handleMigrationCommitBundle({ bundleId: BUNDLE_ID }, OWNER_DESKTOP_CTX);
		assertToolErrorOutcome(commitDirect);
		assert.equal(commitDirect.success, false);
		assert.equal(commitDirect.confirmationRequired, true);

		const deltaDirect = await handleMigrationDeltaCutover({ bundleId: BUNDLE_ID }, OWNER_DESKTOP_CTX);
		assertToolErrorOutcome(deltaDirect);
		assert.equal(deltaDirect.success, false);
		assert.equal(deltaDirect.confirmationRequired, true);

		const dispatcher = new ToolDispatcher(OWNER_DESKTOP_CTX, false, undefined, "autonomous");
		const commitDispatch = await dispatcher.dispatchToolCall({
			id: "call_mig_commit_1",
			type: "function",
			function: {
				name: "migration_commit_bundle",
				arguments: JSON.stringify({ bundleId: BUNDLE_ID, confirmed: true }),
			},
		});
		assert.equal(commitDispatch.isConfirmationRequired, true);

		const deltaDispatch = await dispatcher.dispatchToolCall({
			id: "call_mig_delta_1",
			type: "function",
			function: {
				name: "migration_delta_cutover",
				arguments: JSON.stringify({ bundleId: BUNDLE_ID, confirmed: true }),
			},
		});
		assert.equal(deltaDispatch.isConfirmationRequired, true);
		assert.equal(executeCalls, 0);
	});

	it("3. Enforces Zero-PII in migration_probe_readonly and migration_prepare_bundle_plan (0 raw names/phones/passports)", async () => {
		const rawFio = "Иванова Мария Петровна";
		const rawPhone = "+79161234567";
		const rawPassport = "45 10 123456";

		setMigrationAiToolDeps({
			getBundleDetailFn: async () => ({
				bundle: {
					id: BUNDLE_ID,
					title: "IDENT пилот",
					detectedVendorCode: "ident",
					connectorKind: "mssql_ro",
					syncMode: "initial",
					parentBundleId: null,
					confidenceRoute: "human_quiz",
					overallConfidence: 0.72,
					status: "needs_clarification",
					fkGraph: { edges: [], topologicalOrder: ["Patients"], unresolvedCycles: [] },
					createdAt: "2026-12-27T00:00:00.000Z",
					updatedAt: "2026-12-27T00:00:00.000Z",
				},
				sources: [
					{
						id: "src-1",
						bundleId: BUNDLE_ID,
						runId: null,
						runStatus: null,
						sourceKey: "Patients",
						sourceKind: "table",
						detectedEntityKind: "patients",
						loadOrder: 40,
						estimatedRows: 1200,
						profile: {
							sourceKey: "Patients",
							rowCount: 1200,
							columns: [
								{
									columnName: "FullName",
									dataType: "string",
									nonNullCount: 1200,
									uniqueCount: 1180,
									minLength: 10,
									maxLength: 42,
									piiRedacted: true,
									detectedRoleHint: "full_name_ru:pii_masked",
								},
							],
							moneyColumnsDetected: [],
							inferredEntityKind: "patients",
							inferredLoadOrder: 40,
						},
						sha256: null,
						sourceMoneyTotalKopecks: null,
						sourceAdvancesKopecks: null,
						sourceDebtsKopecks: null,
						createdAt: "2026-12-27T00:00:00.000Z",
					},
				],
				watermarks: [],
			}),
			probeBundleFn: async ({ allowLlm }) => {
				assert.equal(allowLlm, false, "rf_only must disable external LLM");
				return {
					bundle: {
						id: BUNDLE_ID,
						title: "IDENT пилот",
						detectedVendorCode: "ident",
						connectorKind: "mssql_ro",
						syncMode: "initial",
						parentBundleId: null,
						confidenceRoute: "human_quiz",
						overallConfidence: 0.72,
						status: "needs_clarification",
						fkGraph: null,
						createdAt: "2026-12-27T00:00:00.000Z",
						updatedAt: "2026-12-27T00:00:00.000Z",
					},
					detectedVendorName: "IDENT (Айдент)",
					confidenceRoute: "human_quiz",
					overallConfidence: 0.72,
					dryRunPreview: {
						sourceMoneyTotalKopecks: "0",
						sourceAdvancesKopecks: "0",
						sourceDebtsKopecks: "0",
						estimatedPatients: 1200,
						estimatedDoctors: 0,
						estimatedServices: 0,
						estimatedVisits: 0,
						estimatedInvoicesAndPayments: 0,
						estimatedDocumentsAndImages: 0,
					},
					clarificationSession: {
						policy: {
							autoApproveThreshold: 0.92,
							criticalFieldThreshold: 0.95,
							maxQuestionsPerSession: 10,
							zeroLossFallback: "archive_to_legacy_metadata",
						},
						totalDetectedItems: 1,
						autoApprovedCount: 0,
						pendingQuestions: [
							{
								questionId: "q1",
								kind: "money_unit",
								sourceTable: "Payments",
								sourceColumn: "DopSum",
								priorityScore: 10,
								impactRowsCount: 500,
								modelConfidence: 0.5,
								isCriticalTrigger: true,
								titleTemplateRu: "Суммы в {{columnName}} ({{tableName}}) в рублях или копейках?",
								titleRu: `Суммы в DopSum (${rawFio} ${rawPhone} ${rawPassport}) в рублях?`,
								explanationRu: "Проверка единиц.",
								inlineExamples: [rawFio, rawPhone, rawPassport],
								options: [
									{
										optionId: "rub",
										labelRu: "В рублях",
										hintRu: "",
										isRecommended: true,
										isSafeDontKnow: false,
										effect: { moneyUnit: "rubles_decimal" },
									},
									{
										optionId: "kop",
										labelRu: "В копейках",
										hintRu: "",
										isRecommended: false,
										isSafeDontKnow: false,
										effect: { moneyUnit: "kopecks" },
									},
								],
								dependsOnQuestionIds: [],
								llmFormatted: false,
							},
						],
						resolvedQuestions: [],
						deductionLog: [],
						legacyMetadataColumns: [],
					},
					sourcesPreview: [
						{
							sourceKey: "Patients",
							runId: "01945000-0000-7000-8000-000000000799",
							detectedEntityKind: "patients",
							estimatedRows: 1200,
							columns: [
								{
									sourceColumn: "FullName",
									targetField: "patient.fullName",
									confidence: 0.95,
									decidedBy: "vendor_profile",
									sampleValues: [rawFio, rawPhone, rawPassport],
								},
							],
							sampleRows: [{ FullName: rawFio, Phone: rawPhone, Passport: rawPassport }],
						},
					],
					spec: {
						version: 2,
						vendorCode: "ident",
						sourceOrder: ["Patients"],
						allowLlm: false,
						openingBalancesPolicy: "import_as_deposit_and_debt",
						tableOverrides: [],
					},
				};
			},
		});

		const probeOut = await handleMigrationProbeReadonly({ bundleId: BUNDLE_ID }, OWNER_DESKTOP_CTX);
		assert.equal(probeOut.success, true);
		const probeStr = JSON.stringify(probeOut);
		assert.equal(probeOut.forceMaskPii, true);
		assert.equal(probeOut.rawRowsIncluded, false);
		assert.equal(probeStr.includes(rawFio), false);
		assert.equal(probeStr.includes(rawPhone), false);
		assert.equal(probeStr.includes(rawPassport), false);

		const planOut = await runWithAiPrivacyContext(
			{ organizationId: ORG_ID, privacyMode: "rf_only", feature: "test" },
			() => handleMigrationPrepareBundlePlan({ bundleId: BUNDLE_ID, allowLlm: true }, OWNER_DESKTOP_CTX),
		);
		assert.equal(planOut.success, true);
		const planStr = JSON.stringify(planOut);
		assert.equal(planOut.forceMaskPii, true);
		assert.equal(planOut.externalLlmBlocked, true);
		assert.equal(planOut.llmUsedForMapping, false);
		assert.equal(planStr.includes(rawFio), false);
		assert.equal(planStr.includes(rawPhone), false);
		assert.equal(planStr.includes(rawPassport), false);
	});

	it("4. rf_only forces 0 external LLM calls in migration/llmClient.ts", async () => {
		let gatewayCalls = 0;
		const llmRes = await runWithAiPrivacyContext(
			{ organizationId: ORG_ID, privacyMode: "rf_only", feature: "migration_test" },
			() =>
				requestLlmJson({
					systemPrompt: "schema mapping",
					userPrompt: '{"columns":["DopSum"]}',
					schema: z.object({ ok: z.boolean() }),
					gateway: {
						generateStructuredJson: async (schema) => {
							gatewayCalls += 1;
							return { data: schema.parse({ ok: true }), rawText: '{"ok":true}' };
						},
					},
				}),
		);
		assert.equal(llmRes.ok, false);
		assert.equal(llmRes.model, "rf_local_only");
		assert.equal(gatewayCalls, 0);
	});

	it("5. RBAC fail-closed (team doctor gets 403) and web/android get DESKTOP_DENIED on discover", async () => {
		const doctorCommit = await handleMigrationCommitBundle(
			{ bundleId: BUNDLE_ID, confirmed: true },
			TEAM_DOCTOR_CTX,
		);
		assertToolErrorOutcome(doctorCommit);
		assert.equal(doctorCommit.success, false);
		assert.equal(doctorCommit.code, "FORBIDDEN_ROLE");
		assert.equal(doctorCommit.statusCode, 403);

		const doctorProbe = await handleMigrationProbeReadonly({ bundleId: BUNDLE_ID }, TEAM_DOCTOR_CTX);
		assertToolErrorOutcome(doctorProbe);
		assert.equal(doctorProbe.success, false);
		assert.equal(doctorProbe.statusCode, 403);

		const webDiscover = await handleMigrationDiscoverSources({ maxDepth: 3 }, OWNER_WEB_CTX);
		assert.equal(webDiscover.success, false);
		assert.equal(webDiscover.code, "DESKTOP_DENIED");

		const androidDiscover = (await executeDentalTool(
			"migration_discover_sources",
			{ maxDepth: 3 },
			{ ...OWNER_WEB_CTX, runtimeMode: "android_capacitor" },
		)) as Record<string, unknown>;
		assert.equal(androidDiscover.success, false);
		assert.equal(androidDiscover.code, "DESKTOP_DENIED");
	});

	it("6. Covers clarify, dry-run reconcile, and delta watermark prerequisite honestly", async () => {
		setMigrationAiToolDeps({
			clarifyBundleFn: async () => ({
				bundle: {
					id: BUNDLE_ID,
					title: "IDENT",
					detectedVendorCode: "ident",
					connectorKind: "mssql_ro",
					syncMode: "initial",
					parentBundleId: null,
					confidenceRoute: "autopilot",
					overallConfidence: 0.96,
					status: "ready_for_commit",
					fkGraph: null,
					createdAt: "2026-12-27T00:00:00.000Z",
					updatedAt: "2026-12-27T00:00:00.000Z",
				},
				clarificationSession: {
					policy: {
						autoApproveThreshold: 0.92,
						criticalFieldThreshold: 0.95,
						maxQuestionsPerSession: 10,
						zeroLossFallback: "archive_to_legacy_metadata",
					},
					totalDetectedItems: 1,
					autoApprovedCount: 1,
					pendingQuestions: [],
					resolvedQuestions: [],
					deductionLog: [],
					legacyMetadataColumns: [],
				},
				deducedCount: 2,
				readyForAutopilot: true,
			}),
			executeBundleFn: async ({ dryRun, bundleId }) => ({
				detail: {
					bundle: {
						id: bundleId,
						title: "IDENT",
						detectedVendorCode: "ident",
						connectorKind: "mssql_ro",
						syncMode: dryRun ? "initial" : "delta_cutover",
						parentBundleId: null,
						confidenceRoute: "autopilot",
						overallConfidence: 0.96,
						status: dryRun ? "ready_for_commit" : "completed",
						fkGraph: null,
						createdAt: "2026-12-27T00:00:00.000Z",
						updatedAt: "2026-12-27T00:00:00.000Z",
					},
					sources: [],
					watermarks: [],
				},
				executedRunIds: ["01945000-0000-7000-8000-000000000750"],
			}),
			reconcileBundleFn: async ({ bundleId }) => ({
				bundleId,
				balanced: true,
				sourceMoneyTotalKopecks: "150000",
				loadedMoneyTotalKopecks: "150000",
				quarantinedMoneyTotalKopecks: "0",
				sourceAdvancesKopecks: "50000",
				loadedAdvancesKopecks: "50000",
				sourceDebtsKopecks: "0",
				loadedDebtsKopecks: "0",
				runReports: [],
			}),
			getBundleDetailFn: async () => ({
				bundle: {
					id: BUNDLE_ID,
					title: "IDENT",
					detectedVendorCode: "ident",
					connectorKind: "mssql_ro",
					syncMode: "initial",
					parentBundleId: null,
					confidenceRoute: "autopilot",
					overallConfidence: 0.96,
					status: "completed",
					fkGraph: null,
					createdAt: "2026-12-27T00:00:00.000Z",
					updatedAt: "2026-12-27T00:00:00.000Z",
				},
				sources: [],
				watermarks: [],
			}),
			listWatermarksFn: async () => [],
		});

		const clarifyOut = await handleMigrationApplyClarification(
			{
				bundleId: BUNDLE_ID,
				answer: { questionId: "q1", selectedOptionId: "rub" },
			},
			OWNER_DESKTOP_CTX,
		);
		assert.equal(clarifyOut.success, true);
		assert.equal(clarifyOut.deducedCount, 2);
		assert.equal(clarifyOut.readyForAutopilot, true);

		const dryRunOut = await handleMigrationDryRunReconcile(
			{ bundleId: BUNDLE_ID, runDryRun: true },
			OWNER_DESKTOP_CTX,
		);
		assert.equal(dryRunOut.success, true);
		assert.equal(dryRunOut.balanced, true);
		assert.equal(dryRunOut.sourceAdvancesKopecks, "50000");

		// Verify domainCatalog separates POST .../execute from GET .../reconciliation
		const postDryRunSpec = findCrmActionSpec("settings_ops", "migration_dry_run_reconcile");
		const getReconSpec = findCrmActionSpec("settings_ops", "migration_get_reconciliation");
		assert.equal(postDryRunSpec?.method, "POST");
		assert.deepEqual(postDryRunSpec?.routePrefixes, ["/api/migration/bundles/{bundleId}/execute"]);
		assert.equal(postDryRunSpec?.permission, "settings.write");
		assert.equal(getReconSpec?.method, "GET");
		assert.deepEqual(getReconSpec?.routePrefixes, ["/api/migration/bundles/{bundleId}/reconciliation"]);
		assert.equal(getReconSpec?.permission, "settings.read");

		const readOnlyCtx: DentalToolContext = {
			...TEAM_DOCTOR_CTX,
			userRole: "manager",
		};
		const readReconOut = await handleMigrationDryRunReconcile(
			{ bundleId: BUNDLE_ID, runDryRun: false },
			readOnlyCtx,
		);
		assert.equal(readReconOut.success, true);
		const doctorReconDenied = await handleMigrationDryRunReconcile(
			{ bundleId: BUNDLE_ID, runDryRun: false },
			TEAM_DOCTOR_CTX,
		);
		assertToolErrorOutcome(doctorReconDenied);
		assert.equal(doctorReconDenied.success, false);
		assert.equal(doctorReconDenied.statusCode, 403);
		const readOnlyDryRunDenied = await handleMigrationDryRunReconcile(
			{ bundleId: BUNDLE_ID, runDryRun: true },
			readOnlyCtx,
		);
		assertToolErrorOutcome(readOnlyDryRunDenied);
		assert.equal(readOnlyDryRunDenied.success, false);
		assert.equal(readOnlyDryRunDenied.statusCode, 403);

		const deltaNoWatermark = await handleMigrationDeltaCutover(
			{ bundleId: BUNDLE_ID, confirmed: true },
			OWNER_DESKTOP_CTX,
		);
		assertToolErrorOutcome(deltaNoWatermark);
		assert.equal(deltaNoWatermark.success, false);
		assert.equal(deltaNoWatermark.code, "VALIDATION_ERROR");
	});

	it("7. Emits dryRunBalanced=false and reconciliationWarnings when commit balance diffs are non-zero", async () => {
		let reconcileCalls = 0;
		setMigrationAiToolDeps({
			executeBundleFn: async ({ bundleId }) => ({
				detail: {
					bundle: {
						id: bundleId,
						title: "IDENT",
						detectedVendorCode: "ident",
						connectorKind: "mssql_ro",
						syncMode: "initial",
						parentBundleId: null,
						confidenceRoute: "human_quiz",
						overallConfidence: 0.85,
						status: "completed",
						fkGraph: null,
						createdAt: "2026-12-27T00:00:00.000Z",
						updatedAt: "2026-12-27T00:00:00.000Z",
					},
					sources: [],
					watermarks: [],
				},
				executedRunIds: ["01945000-0000-7000-8000-000000000760"],
			}),
			reconcileBundleFn: async ({ bundleId }) => {
				reconcileCalls += 1;
				return {
					bundleId,
					balanced: false,
					sourceMoneyTotalKopecks: "150000",
					loadedMoneyTotalKopecks: "140000",
					quarantinedMoneyTotalKopecks: "10000",
					sourceAdvancesKopecks: "50000",
					loadedAdvancesKopecks: "40000",
					sourceDebtsKopecks: "20000",
					loadedDebtsKopecks: "25000",
					runReports: [],
				};
			},
		});

		const commitOut = await handleMigrationCommitBundle(
			{ bundleId: BUNDLE_ID, confirmed: true },
			OWNER_DESKTOP_CTX,
		);
		assert.equal(reconcileCalls, 2);
		assert.equal(commitOut?.success, true);
		assert.equal(commitOut?.dryRunBalanced, false);
		assert.equal(commitOut?.balanced, false);
		const warnings = Array.isArray(commitOut?.reconciliationWarnings)
			? commitOut.reconciliationWarnings.join("\n")
			: "";
		assert.match(warnings, /Перед записью.*не сошёлся/);
		assert.match(warnings, /расхождение общей суммы.*-10000 коп\./);
		assert.match(warnings, /расхождение авансов.*-10000 коп\./);
		assert.match(warnings, /расхождение долгов.*5000 коп\./);
		assert.match(warnings, /в карантине осталось 10000 коп\./);
		assert.match(warnings, /После записи.*не сошёлся/);
	});
});
