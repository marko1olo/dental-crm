/**
 * agentExcellenceAndMigration6G.test.ts — 6G Backend & Red-Team тесты для:
 * 1. `migrationAiTools.ts` (`initial`/`delta_cutover` контракт, `failedChecks.code`, fallback `ColumnProfile`, `0` ошибок `tsc`).
 * 2. `lookup_patient_360` (BOLA по `organizationId`, скрытие биллинга/P&L для не-соло врача, полный срез для solo_doctor/owner).
 * 3. `apply_visit_bundle` (атомарность TX + rollback при ошибке в середине, единый `batchUndoId`, HARD_LOCK при удалении зуба).
 * 4. `crm_call_batch` (параллельное read-only чтение, лимит `MAX_CRM_CALL_BATCH_ITEMS = 6`, запрет мутаций `BATCH_MUTATION_FORBIDDEN`, RBAC на каждый элемент).
 * 5. `verifyAnswerGrounding` (ловля врущего «записал» при ошибке/confirmation_required, галлюцинированного зуба FDI, суммы в ₽ и UUID).
 * 6. Pre-Attach схем `Decisions #2` в `<turn_context>` хвосте `user` (0 байт дрейфа `system` + `tools[]`!).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	AgentRouterClient,
	type AgentRouterChatParams,
} from "../../agentRouterClient.js";
import {
	setCrmMetaToolEntryResolver,
	setCrmMetaToolExecutor,
	handleCrmCallBatch,
	MAX_CRM_CALL_BATCH_ITEMS,
	crmCallBatchSchema,
} from "../../dentalTools/crmCoreMetaTools.js";
import {
	executeDentalTool,
	getDentalToolEntry,
	isHardLockedDentalTool,
} from "../../dentalTools/index.js";
import {
	handleApplyVisitBundle,
	handleLookupPatient360,
	isApplyVisitBundleHardLocked,
	setAgentExcellenceDeps,
} from "../../dentalTools/databaseModules/agentExcellenceTools.js";
import {
	handleMigrationCommitBundle,
	handleMigrationDeltaCutover,
	handleMigrationDryRunReconcile,
	handleMigrationProbeReadonly,
	setMigrationAiToolDeps,
} from "../../dentalTools/databaseModules/migrationAiTools.js";
import type { DentalToolContext } from "../../dentalTools/types.js";
import {
	buildCompactStaticPrefix,
	getFrozenCoreTools,
} from "../discovery/index.js";
import { GoogleDecisionsClient } from "../../router/googleDecisionsClient.js";
import {
	computeUndoSnapshotHash,
	executeBatchUndo,
	UndoNotFoundError,
} from "../aiUndoLedgerService.js";
import {
	isProviderBudgetExhaustedError,
	runDeterministicClinicalFallback,
} from "../reactFallbackRunner.js";
import { runAgentHarness } from "../sessionLifecycle.js";
import { verifyAnswerGrounding } from "../stepOutcomeBuilder.js";

const ORG_A = "01946000-0000-7000-8000-000000000101";
const ORG_B = "01946000-0000-7000-8000-000000000102";
const PATIENT_1 = "01946000-0000-7000-8000-000000000201";
const VISIT_1 = "01946000-0000-7000-8000-000000000301";
const PLAN_1 = "01946000-0000-7000-8000-000000000401";
const BUNDLE_1 = "01946000-0000-7000-8000-000000000501";
const USER_1 = "01946000-0000-7000-8000-000000000601";
const BATCH_UNDO_1 = "01946000-0000-7000-8000-000000000701";

const OWNER_CTX: DentalToolContext = {
	organizationId: ORG_A,
	userId: USER_1,
	doctorId: USER_1,
	userRole: "owner",
	clinicMode: "small_clinic",
	runtimeMode: "web_browser",
};

const TEAM_DOCTOR_CTX: DentalToolContext = {
	organizationId: ORG_A,
	userId: USER_1,
	doctorId: USER_1,
	userRole: "doctor",
	clinicMode: "small_clinic",
	runtimeMode: "web_browser",
};

const SOLO_DOCTOR_CTX: DentalToolContext = {
	organizationId: ORG_A,
	userId: USER_1,
	doctorId: USER_1,
	userRole: "doctor",
	clinicMode: "solo_doctor",
	runtimeMode: "web_browser",
};

afterEach(() => {
	setMigrationAiToolDeps(null);
	setAgentExcellenceDeps(null);
	setCrmMetaToolExecutor(executeDentalTool);
	setCrmMetaToolEntryResolver(getDentalToolEntry);
});

describe("Block 1 — migrationAiTools contract fixes (initial / delta_cutover / failedChecks.code)", () => {
	it("passes syncMode='initial' for commit, 'delta_cutover' for delta, and maps failedChecks.code", async () => {
		const capturedSyncModes: Array<string | undefined> = [];
		setMigrationAiToolDeps({
			getBundleDetailFn: async () => ({
				bundle: {
					id: BUNDLE_1,
					title: "Перенос",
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
				sources: [
					{
						id: "s1",
						bundleId: BUNDLE_1,
						runId: null,
						runStatus: null,
						sourceKey: "LegacyCols",
						sourceKind: "table",
						detectedEntityKind: "patients",
						loadOrder: 40,
						estimatedRows: 10,
						profile: {
							sourceKey: "LegacyCols",
							rowCount: 10,
							columns: [
								{
									columnName: "RawCol",
									dataType: "string",
									nonNullCount: 10,
									uniqueCount: 8,
									minLength: 1,
									maxLength: 12,
									piiRedacted: true,
									detectedRoleHint: "text:pii_masked",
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
			listWatermarksFn: async () => [
				{
					id: "wm-1",
					sourceSystem: "ident",
					sourceTable: "Patients",
					entityKind: "patient",
					lastBundleId: BUNDLE_1,
					highWatermarkTs: "2026-12-27T00:00:00.000Z",
					highWatermarkId: "100",
					syncedRowCount: 10,
					updatedAt: "2026-12-27T00:00:00.000Z",
				},
			],
			executeBundleFn: async ({ syncMode, bundleId }) => {
				capturedSyncModes.push(syncMode);
				return {
					detail: {
						bundle: {
							id: bundleId,
							title: "Перенос",
							detectedVendorCode: "ident",
							connectorKind: "mssql_ro",
							syncMode: syncMode ?? "initial",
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
					},
					executedRunIds: ["run-1"],
				};
			},
			reconcileBundleFn: async ({ bundleId }) => ({
				bundleId,
				balanced: false,
				sourceMoneyTotalKopecks: "10000",
				loadedMoneyTotalKopecks: "9000",
				quarantinedMoneyTotalKopecks: "1000",
				sourceAdvancesKopecks: "0",
				loadedAdvancesKopecks: "0",
				sourceDebtsKopecks: "0",
				loadedDebtsKopecks: "0",
				runReports: [
					{
						runId: "run-1",
						generatedAt: "2026-12-27T00:00:00.000Z",
						balanced: false,
						checks: [
							{
								code: "money_conservation_kopecks",
								title: "Сверка денег",
								expected: 10000,
								actual: 9000,
								passed: false,
								detail: "Расхождение 1000 коп.",
							},
						],
						entityBreakdown: [],
						sourceMoneyTotalRub: 100,
						loadedMoneyTotalRub: 90,
						quarantinedMoneyTotalRub: 10,
					},
				],
			}),
		});

		const probeOut = await handleMigrationProbeReadonly({ bundleId: BUNDLE_1 }, OWNER_CTX);
		assert.equal(probeOut.success, true);
		const probeCols = probeOut.sources?.[0]?.columns;
		assert.equal(probeCols?.[0]?.columnName, "RawCol");

		const dryRunOut = await handleMigrationDryRunReconcile({ bundleId: BUNDLE_1, runDryRun: false }, OWNER_CTX);
		assert.equal(dryRunOut.success, true);
		assert.deepEqual(dryRunOut.failedChecks, [
			{ runId: "run-1", code: "money_conservation_kopecks", title: "Сверка денег" },
		]);

		const commitOut = await handleMigrationCommitBundle({ bundleId: BUNDLE_1, confirmed: true }, OWNER_CTX);
		assert.equal(commitOut?.success, true);

		const deltaOut = await handleMigrationDeltaCutover({ bundleId: BUNDLE_1, confirmed: true }, OWNER_CTX);
		assert.equal(deltaOut?.success, true);
		assert.equal(deltaOut?.syncMode, "delta_cutover");
		assert.deepEqual(capturedSyncModes, ["initial", "delta_cutover"]);
	});
});

describe("Block 2.1 — lookup_patient_360 (tenant isolation + RBAC billing redaction)", () => {
	function makeFakeReadTx(rowsByCall: unknown[][]) {
		let idx = 0;
		const makeChain = (rows: unknown[]) => {
			const resultPromise = Promise.resolve(rows);
			const chain: Record<string, unknown> = {
				from: () => chain,
				where: () => chain,
				orderBy: () => chain,
				limit: () => resultPromise,
				then: resultPromise.then.bind(resultPromise),
			};
			return chain;
		};
		return {
			select: () => {
				const rows = rowsByCall[idx] ?? [];
				idx += 1;
				return makeChain(rows);
			},
		};
	}

	it("returns full 360 slice with billing for owner and hides billing for team doctor", async () => {
		const baseRows = () => [
			[
				{
					id: PATIENT_1,
					fullName: "Тестов Пациент",
					birthDate: "1990-01-01",
					phone: "+79000000001",
					email: null,
					weightKg: null,
					status: "active",
					notes: null,
				},
			],
			[{ allergenGroup: "penicillin", drugInnLatin: null, severity: "moderate", manifestations: "сыпь" }],
			[
				{ toothNumber: 36, state: "caries", surfaces: ["O"], notes: null },
				{ toothNumber: 11, state: "healthy", surfaces: null, notes: null },
			],
			[{ id: VISIT_1, status: "draft", diagnosis: "K02.1", complaint: "Боль", createdAt: new Date("2026-12-26T10:00:00Z") }],
			[{ id: PLAN_1, name: "Оптимум", status: "Active", alternativeTier: "optimum", totalPriceKopecks: 1500000n }],
			[{ id: "appt-1", startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 90_000_000), status: "planned", reason: "Осмотр", toothNumber: 36 }],
			[{ id: "study-1", kind: "cbct", modality: "CT", title: "КТ верхней челюсти", toothCode: "16", capturedAt: new Date("2026-12-25T10:00:00Z") }],
			[{ id: "inv-1", status: "pending", totalPriceKopecks: 1200000n }],
			[{ amountKopecks: 200000n, status: "paid" }],
		];

		let readCount = 0;
		setAgentExcellenceDeps({
			runReadTx: async (_ctx, fn) => {
				readCount += 1;
				return fn(makeFakeReadTx(baseRows()) as never);
			},
		});

		const ownerOut = (await handleLookupPatient360(
			{ patientId: PATIENT_1, includeBilling: true, includeImaging: true, upcomingDays: 30 },
			OWNER_CTX,
		)) as Record<string, unknown>;
		assert.equal(ownerOut.success, true);
		assert.equal(ownerOut.billingRestrictedForRole, false);
		assert.equal((ownerOut.billing as { balanceDueKopecks: string }).balanceDueKopecks, "1000000");
		assert.equal((ownerOut.teeth as { nonHealthyCount: number }).nonHealthyCount, 1);

		const doctorOut = (await handleLookupPatient360(
			{ patientId: PATIENT_1, includeBilling: true, includeImaging: true, upcomingDays: 30 },
			TEAM_DOCTOR_CTX,
		)) as Record<string, unknown>;
		assert.equal(doctorOut.success, true);
		assert.equal(doctorOut.billingRestrictedForRole, true);
		assert.equal("billing" in doctorOut, false, "Team doctor must NOT receive financial billing summary");

		const soloOut = (await handleLookupPatient360(
			{ patientId: PATIENT_1, includeBilling: true, includeImaging: true, upcomingDays: 30 },
			SOLO_DOCTOR_CTX,
		)) as Record<string, unknown>;
		assert.equal(soloOut.success, true);
		assert.equal(soloOut.billingRestrictedForRole, false);
		assert.equal((soloOut.billing as { balanceDueKopecks: string }).balanceDueKopecks, "1000000");
		assert.equal(readCount, 3);
	});

	it("returns null billing fields (Zero-Seed honesty, not phantom '0 ₽') when patient has 0 invoices & 0 payments", async () => {
		const emptyPatientRows = [
			[
				{
					id: PATIENT_1,
					fullName: "Новый Пациент",
					birthDate: null,
					phone: null,
					email: null,
					weightKg: null,
					status: "active",
					notes: null,
				},
			],
			[],
			[],
			[],
			[],
			[],
			[],
			[],
			[],
		];
		setAgentExcellenceDeps({
			runReadTx: async (_ctx, fn) => fn(makeFakeReadTx(emptyPatientRows) as never),
		});
		const out = (await handleLookupPatient360(
			{ patientId: PATIENT_1, includeBilling: true, includeImaging: true, upcomingDays: 30 },
			SOLO_DOCTOR_CTX,
		)) as Record<string, unknown>;
		assert.equal(out.success, true);
		const billing = out.billing as Record<string, unknown>;
		assert.equal(billing.balanceDueKopecks, null);
		assert.equal(billing.balanceDueFormatted, null);
		assert.match(String(out.summaryRu), /счетов и оплат пока нет/i);
	});

	it("returns NOT_FOUND when patient belongs to another organization (BOLA)", async () => {
		setAgentExcellenceDeps({
			runReadTx: async (_ctx, fn) => fn(makeFakeReadTx([[]]) as never),
		});
		const out = (await handleLookupPatient360(
			{ patientId: PATIENT_1, includeBilling: true, includeImaging: true, upcomingDays: 30 },
			{ ...OWNER_CTX, organizationId: ORG_B },
		)) as Record<string, unknown>;
		assert.equal(out.success, false);
		assert.equal(out.statusCode, 404);
	});
});

describe("Block 2.2 — apply_visit_bundle (single TX rollback + batchUndoId + HARD_LOCK)", () => {
	it("HARD_LOCKs extraction state and rolls back entire TX on mid-bundle failure", async () => {
		assert.equal(
			isApplyVisitBundleHardLocked({ toothUpdates: [{ toothNumber: 48, state: "extracted" }] }),
			true,
		);
		assert.equal(
			isHardLockedDentalTool("apply_visit_bundle", { toothUpdates: [{ toothNumber: 48, state: "extracted" }] }),
			true,
		);
		assert.equal(
			isApplyVisitBundleHardLocked({ toothUpdates: [{ toothNumber: 36, state: "caries" }] }),
			false,
		);

		const lockedRes = (await handleApplyVisitBundle(
			{
				patientId: PATIENT_1,
				toothUpdates: [{ toothNumber: 48, state: "extracted" }],
				confirmed: false,
			},
			OWNER_CTX,
		)) as Record<string, unknown>;
		assert.equal(lockedRes.success, false);
		assert.equal(lockedRes.confirmationRequired, true);

		// Simulate PG18 transaction rollback when plan lookup fails mid-bundle
		let txCommitted = false;
		let txRolledBack = false;
		const executedOps: string[] = [];
		const fakeTx = {
			select: () => {
				const chain: Record<string, unknown> = {
					from: () => chain,
					where: () => chain,
					limit: async () => {
						if (!executedOps.includes("patient_checked")) {
							executedOps.push("patient_checked");
							return [{ id: PATIENT_1 }];
						}
						if (!executedOps.includes("tooth_checked")) {
							executedOps.push("tooth_checked");
							return [];
						}
						// Missing plan in tenant triggers rollback!
						return [];
					},
				};
				return chain;
			},
			insert: () => ({
				values: () => {
					executedOps.push("insert");
					return { returning: async () => [{ id: "row-1", toothNumber: 36, state: "caries" }] };
				},
			}),
			update: () => ({
				set: () => ({
					where: () => ({ returning: async () => [{ id: "row-1" }] }),
				}),
			}),
		};
		const fakeDb = {
			transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
				try {
					const out = await fn(fakeTx);
					txCommitted = true;
					return out;
				} catch (err) {
					txRolledBack = true;
					throw err;
				}
			},
		};

		await assert.rejects(
			() =>
				handleApplyVisitBundle(
					{
						patientId: PATIENT_1,
						planId: PLAN_1,
						batchUndoId: BATCH_UNDO_1,
						toothUpdates: [{ toothNumber: 36, state: "caries", surfaces: ["O"] }],
						planItems: [{ name: "Пломба", priceId: "custom", quantity: 1, unitPriceKopecks: 500000, discountKopecks: 0, phase: 1 }],
						confirmed: true,
					},
					{ ...OWNER_CTX, db: fakeDb as never },
				),
			/PLAN_NOT_FOUND_IN_TENANT/,
		);
		assert.equal(txRolledBack, true);
		assert.equal(txCommitted, false);
	});
});

describe("Block 2.3 — crm_call_batch (parallel read-only + cap + RBAC + mutation ban)", () => {
	it("blocks batch mutations, enforces cap=6, and applies RBAC per item", async () => {
		const tooMany = crmCallBatchSchema.safeParse({
			calls: Array.from({ length: MAX_CRM_CALL_BATCH_ITEMS + 1 }, () => ({
				domain: "patients",
				action: "list_waitlist",
				args: {},
			})),
		});
		assert.equal(tooMany.success, false);

		let execCalls = 0;
		setCrmMetaToolExecutor(async (toolName) => {
			execCalls += 1;
			return { success: true, ok: true, toolName };
		});

		const batchOut = await handleCrmCallBatch(
			{
				calls: [
					{ domain: "patients", action: "list_waitlist", args: {} },
					{ domain: "analytics", action: "get_executive_kpi_pnl", args: {} },
					{ domain: "cashbox", action: "refund_payment", args: { amountKopecks: 1000 } },
				],
			},
			{ ...TEAM_DOCTOR_CTX, userRole: "registrar" },
		);

		assert.equal(batchOut.totalCount, 3);
		assert.equal(batchOut.succeededCount, 1);
		assert.equal(batchOut.failedCount, 2);
		assert.equal(execCalls, 1, "Only permitted read-only item must execute");
		const forbiddenItem = batchOut.results[1];
		const mutationItem = batchOut.results[2];
		assert.ok(forbiddenItem && "code" in forbiddenItem);
		assert.equal(forbiddenItem.code, "FORBIDDEN_ROLE");
		assert.ok(mutationItem && "code" in mutationItem);
		assert.equal(mutationItem.code, "BATCH_MUTATION_FORBIDDEN");

		// Oversized response cap (<= 12 KB)
		setCrmMetaToolExecutor(async () => ({
			success: true,
			ok: true,
			items: Array.from({ length: 100 }, (_, i) => ({
				id: `row-${i}`,
				note: "Длинное описание позиции склада для проверки потолка 12 КБ ".repeat(3),
			})),
		}));
		const bigBatch = await handleCrmCallBatch(
			{
				calls: [
					{ domain: "patients", action: "list_waitlist", args: {} },
					{ domain: "patients", action: "find_duplicates", args: {} },
				],
			},
			OWNER_CTX,
		);
		assert.equal(Reflect.get(bigBatch, "truncated"), true);
		assert.ok(Buffer.byteLength(JSON.stringify(bigBatch), "utf8") <= 12_000);
	});
});

describe("Block 2.4 — verifyAnswerGrounding (anti-hallucination guard)", () => {
	it("catches fake success on failure, pending confirmation, invented FDI tooth, wrong ₽ amount, and fake UUID", () => {
		const failedGuard = verifyAnswerGrounding(
			"Готово: записал кариес на зуб 36 на сумму 15 000 ₽ (ID 01946000-0000-7000-8000-999999999999).",
			[
				{
					tool: "update_tooth_status",
					args: { targetTeeth: [16], state: "caries" },
					result: { success: false, error: "Ошибка сохранения", totalPriceKopecks: 500000 },
				},
			],
		);
		assert.equal(failedGuard.grounded, false);
		assert.match(failedGuard.correctionSuffixRu, /не выполнено/i);
		assert.match(failedGuard.correctionSuffixRu, /36/);
		assert.match(failedGuard.correctionSuffixRu, /15\s*000/);
		assert.match(failedGuard.correctionSuffixRu, /идентификатор/i);

		const pendingGuard = verifyAnswerGrounding("Сохранил запись в базу.", [
			{
				tool: "create_appointment",
				args: { startTime: "2026-12-28T10:00:00Z" },
				result: { status: "confirmation_required", confirmationRequired: true },
			},
		]);
		assert.equal(pendingGuard.grounded, false);
		assert.match(pendingGuard.correctionSuffixRu, /НЕ записано/i);

		const groundedPlainText = verifyAnswerGrounding(
			"Расскажите, какой зуб беспокоит пациента и когда удобно прийти на приём.",
			[
				{
					tool: "patient_search",
					args: { query: "Иванов" },
					result: { found: true, patients: [{ id: PATIENT_1, fullName: "Иванов И." }] },
				},
			],
		);
		assert.equal(groundedPlainText.grounded, true);
		assert.equal(groundedPlainText.correctionSuffixRu, "");

		const groundedOk = verifyAnswerGrounding(
			"Записал кариес на зуб 36, сумма 5 000 ₽ (ID 01946000-0000-7000-8000-000000000999).",
			[
				{
					tool: "update_tooth_status",
					args: { targetTeeth: [36], state: "caries" },
					result: {
						success: true,
						updatedTeeth: [36],
						totalPriceKopecks: 500000,
						recordId: "01946000-0000-7000-8000-000000000999",
					},
				},
			],
		);
		assert.equal(groundedOk.grounded, true);
		assert.equal(groundedOk.correctionSuffixRu, "");

		// Timezone-aware slot grounding (10:00Z = 13:00 in Europe/Moscow; 15:00 must be flagged)
		const slotOkMsk = verifyAnswerGrounding(
			"Записал пациента на 13:00.",
			[
				{
					tool: "create_appointment",
					args: { startTime: "2026-12-28T10:00:00Z" },
					result: { success: true, startTime: "2026-12-28T10:00:00Z" },
				},
			],
			"Europe/Moscow",
		);
		assert.equal(slotOkMsk.grounded, true);

		const slotBadMsk = verifyAnswerGrounding(
			"Записал пациента на 15:00.",
			[
				{
					tool: "create_appointment",
					args: { startTime: "2026-12-28T10:00:00Z" },
					result: { success: true, startTime: "2026-12-28T10:00:00Z" },
				},
			],
			"Europe/Moscow",
		);
		assert.equal(slotBadMsk.grounded, false);
		assert.match(slotBadMsk.correctionSuffixRu, /15:00/);
	});
});

describe("Block 2.6 — executeBatchUndo FK reverse order + BOLA + repeat-click idempotency", () => {
	it("reverts child/financial entities before visits/tooth_states, handles repeat undo safely, and rejects foreign tenant", async () => {
		const revertedOrder: string[] = [];
		const visitSnapshot = {
			id: VISIT_1,
			status: "draft",
			complaint: null,
			anamnesis: null,
			objectiveStatus: null,
			diagnosis: null,
			treatmentPlan: null,
			doctorSummary: null,
			draftAutosave: null,
		};
		const hash = computeUndoSnapshotHash(visitSnapshot);
		const fakeRows = [
			{
				id: "u-tooth",
				organizationId: ORG_A,
				undoBatchId: BATCH_UNDO_1,
				visitId: null,
				patientId: PATIENT_1,
				doctorId: USER_1,
				toolName: "apply_visit_bundle",
				actionSummaryRu: "Зуб 36",
				entityType: "tooth_states",
				entityId: "aaa-tooth",
				operationKind: "insert",
				beforeSnapshotJson: null,
				afterSnapshotJson: { id: "aaa-tooth", patientId: PATIENT_1, toothNumber: 36, state: "caries", surfaces: null, notes: null, clinicalData: null, canalMeasurements: null },
				expectedAfterHash: computeUndoSnapshotHash({ id: "aaa-tooth", patientId: PATIENT_1, toothNumber: 36, state: "caries", surfaces: null, notes: null, clinicalData: null, canalMeasurements: null }),
				status: "applied",
				createdAt: new Date(),
				revertedAt: null,
			},
			{
				id: "u-inv",
				organizationId: ORG_A,
				undoBatchId: BATCH_UNDO_1,
				visitId: null,
				patientId: PATIENT_1,
				doctorId: USER_1,
				toolName: "create_invoice_draft",
				actionSummaryRu: "Счёт",
				entityType: "patient_invoices",
				entityId: "zzz-inv",
				operationKind: "insert",
				beforeSnapshotJson: null,
				afterSnapshotJson: { id: "zzz-inv", patientId: PATIENT_1, visitId: null, totalPriceKopecks: "500000", status: "draft", paidAt: null },
				expectedAfterHash: computeUndoSnapshotHash({ id: "zzz-inv", patientId: PATIENT_1, visitId: null, totalPriceKopecks: "500000", status: "draft", paidAt: null }),
				status: "applied",
				createdAt: new Date(),
				revertedAt: null,
			},
			{
				id: "u-visit",
				organizationId: ORG_A,
				undoBatchId: BATCH_UNDO_1,
				visitId: null,
				patientId: PATIENT_1,
				doctorId: USER_1,
				toolName: "apply_visit_bundle",
				actionSummaryRu: "Визит",
				entityType: "visits",
				entityId: "mmm-visit",
				operationKind: "update",
				beforeSnapshotJson: visitSnapshot,
				afterSnapshotJson: visitSnapshot,
				expectedAfterHash: hash,
				status: "reverted",
				createdAt: new Date(),
				revertedAt: new Date(),
			},
		];

		const makeChain = (rows: unknown[]) => {
			const p = Promise.resolve(rows);
			const chain: Record<string, unknown> = {
				from: () => chain,
				where: () => chain,
				orderBy: () => chain,
				limit: () => chain,
				for: () => p,
				then: p.then.bind(p),
			};
			return chain;
		};
		const fakeTx = {
			select: () => ({
				from: (table: unknown) => {
					const tableName =
						table && typeof table === "object"
							? String(Reflect.get(table, Symbol.for("drizzle:Name")) ?? "")
							: "";
					if (tableName === "ai_action_undo_ledger") {
						return makeChain(fakeRows);
					}
					if (tableName === "patient_invoices") {
						revertedOrder.push("patient_invoices");
						return makeChain([{ id: "zzz-inv", patientId: PATIENT_1, visitId: null, totalPriceKopecks: 500000n, status: "draft", paidAt: null }]);
					}
					if (tableName === "payments" || tableName === "treatment_items" || tableName === "visits") {
						return makeChain([]);
					}
					if (tableName === "tooth_states") {
						revertedOrder.push("tooth_states");
						return makeChain([{ id: "aaa-tooth", patientId: PATIENT_1, toothNumber: 36, state: "caries", surfaces: null, notes: null, clinicalData: null, canalMeasurements: null }]);
					}
					return makeChain([]);
				},
			}),
			delete: () => ({ where: async () => [] }),
			insert: () => ({ values: async () => [] }),
			update: () => ({ set: () => ({ where: async () => [] }) }),
		};

		const undoRes = await executeBatchUndo(fakeTx as never, ORG_A, USER_1, BATCH_UNDO_1, "batch_safe");
		assert.deepEqual(revertedOrder, ["patient_invoices", "tooth_states"], "Invoices must revert before tooth_states regardless of entityId");
		assert.equal(undoRes.revertedCount, 3);

		// Foreign tenant BOLA check (0 rows visible under RLS/org filter)
		const emptyTx = {
			select: () => makeChain([]),
		};
		await assert.rejects(
			() => executeBatchUndo(emptyTx as never, ORG_B, USER_1, BATCH_UNDO_1, "batch_safe"),
			UndoNotFoundError,
		);
	});
});

describe("Block 2.7 — Provider budget exhaustion & litellm error sanitization", () => {
	it("classifies OpenRouter 403 Workspace daily budget exceeded without leaking raw litellm JSON", async () => {
		assert.equal(
			isProviderBudgetExhaustedError(new Error("403 Workspace daily budget exceeded")),
			true,
		);
		assert.equal(isProviderBudgetExhaustedError(new Error("500 Temporary glitch")), false);

		const res = await runDeterministicClinicalFallback(
			{
				messages: [],
				context: OWNER_CTX,
			},
			'litellm.APIConnectionError: {"error":"Workspace daily budget exceeded","key":"redacted"}',
			[],
			undefined,
			false,
		);
		assert.match(res.text, /дневной лимит внешнего провайдера/i);
		assert.match(res.text, /не изменены/i);
		assert.equal(res.text.includes("litellm"), false);
		assert.equal(res.text.includes("{"), false);
	});
});

describe("Block 2.5 — Pre-Attach schemas in <turn_context> (0 bytes KV-cache drift)", () => {
	it("embeds compact domain action schemas into <turn_context> while keeping system & tools[] byte-identical", async () => {
		const observedCalls: AgentRouterChatParams[] = [];
		class StubRouterClient extends AgentRouterClient {
			override async createChatCompletion(params: AgentRouterChatParams) {
				observedCalls.push(params);
				return {
					id: "preattach-1",
					object: "chat.completion",
					created: 1766700000,
					model: params.model ?? "gemini-3.6-flash",
					choices: [
						{
							index: 0,
							message: { role: "assistant" as const, content: "Готово." },
							finish_reason: "stop",
						},
					],
				};
			}
		}

		const decisionsClient = new GoogleDecisionsClient({
			apiKeys: ["sk-test-synthetic-preattach-00001"],
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						answers: {
							route_complexity: { choice: "chairside_fast", confidence: 0.9 },
							prompt_injection_risk: { noul: 0.01, confidence: 0.99 },
							primary_domain: { choice: "patients", confidence: 0.95 },
							secondary_domain: { choice: "odontogram", confidence: 0.8 },
							tertiary_domain: { choice: "patients", confidence: 0.2 },
							needs_multiple_domains: { noul: 0.7, confidence: 0.85 },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});

		const expectedPrefix = buildCompactStaticPrefix("web_browser");
		const expectedTools = JSON.stringify(getFrozenCoreTools("web_browser"));

		await runAgentHarness({
			sessionId: "sess-preattach-kv",
			messages: [{ role: "user", content: "Покажи карту 360 пациента и статус 36 зуба" }],
			context: {
				organizationId: "non-uuid-unit-org",
				userId: USER_1,
				userRole: "doctor",
				clinicMode: "solo_doctor",
				runtimeMode: "web_browser",
			},
			client: new StubRouterClient({ apiKeys: ["sk-test-synthetic-preattach-00002"] }),
			decisionsClient,
			stream: false,
			interactionMode: "agent",
		});

		const sent = observedCalls[0];
		assert.ok(sent);
		assert.equal(
			Buffer.from(sent.messages[0]?.content ?? "", "utf8").compare(Buffer.from(expectedPrefix, "utf8")),
			0,
			"KV-cache static prefix MUST have 0 bytes drift",
		);
		assert.equal(
			Buffer.from(JSON.stringify(sent.tools), "utf8").compare(Buffer.from(expectedTools, "utf8")),
			0,
			"Frozen Core tools[] MUST have 0 bytes drift",
		);
		const lastUserContent = sent.messages[sent.messages.length - 1]?.content ?? "";
		assert.ok(lastUserContent.includes("Готовые схемы выбранных разделов"));
		assert.ok(lastUserContent.includes("patients.lookup_patient_360"));
		assert.ok(lastUserContent.includes("crm_call_batch"));
	});
});
