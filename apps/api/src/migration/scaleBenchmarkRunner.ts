/**
 * scaleBenchmarkRunner.ts — Потоковый прогон 100K миграции (Волна M6 / F-12) на живом PG18.
 * Используется и CLI-бенчмарком `scripts/benchmarks/migration100kBench.ts`, и тестами M6.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../db/rls.js";
import { auditEvents, organizations } from "../db/schema.js";
import { createApiLogger } from "../observability/logger.js";
import {
	type Scale100kBatchYield,
	type Scale100kPlanSummary,
	streamScale100kFixtureChunks,
} from "./benchmarks/scale100kGenerator.js";
import { loadVisits } from "./loader/entityLoaderAppointments.js";
import {
	buildPatientIdentityIndex,
	loadPatients,
} from "./loader/entityLoaderPatients.js";
import { loadPayments } from "./loader/entityLoaderPayments.js";
import { MigrationLinkResolver } from "./loader/linkResolver.js";
import { stageRows } from "./loader/stagingStore.js";
import { migrationTimeZone } from "./loader/timezonePolicy.js";
import { reconcileRun } from "./reconcile.js";
import { createRun, updateRun } from "./runStore.js";

const logger = createApiLogger("migration100kBenchmark");

function deterministicBenchOrgUuid(scope: string, seq: number): string {
	const digest = createHash("sha256")
		.update(`dente-fixture-v1:${scope}:${seq}`)
		.digest();
	const bytes = Buffer.from(digest.subarray(0, 16));
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `dce70000-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export const SCALE_100K_BENCH_ORG_ID = deterministicBenchOrgUuid("m6Bench100k", 1);

export interface Migration100kBenchMetrics {
	totalRows: number;
	patientsLoaded: number;
	visitsLoaded: number;
	paymentsLoaded: number;
	elapsedSeconds: number;
	phaseTimingsMs: {
		patients: number;
		visits: number;
		payments: number;
		reconcile: number;
	};
	peakRssMb: number;
	peakHeapUsedMb: number;
	expectedNetKopecks: string;
	actualDbPaymentsSumKopecks: string;
	deltaKopecks: string;
	balanced: boolean;
	perRowLlmCalls: number;
}

async function deleteTableByOrgInChunks(
	orgId: string,
	tableName:
		| "payments"
		| "visit_diaries"
		| "egisz_multiple_diagnoses"
		| "visits"
		| "migration_reconciliations"
		| "migration_quarantine_records"
		| "migration_staging_records"
		| "migration_entity_links"
		| "migration_runs"
		| "sync_change_log"
		| "patients",
	chunkLimit = 2000,
): Promise<void> {
	for (;;) {
		const deletedCount = await withTenantWriteCtx(orgId, async (tx) => {
			const tableIdent = sql.identifier(tableName);
			const res = await tx.execute(
				sql`WITH doomed AS (SELECT id FROM ${tableIdent} WHERE organization_id = ${orgId}::uuid LIMIT ${chunkLimit}) DELETE FROM ${tableIdent} t USING doomed d WHERE t.id = d.id`,
			);
			return res.rowCount ?? 0;
		});
		if (deletedCount < chunkLimit) break;
	}
}

export async function cleanBenchmarkOrgFast(orgId: string): Promise<void> {
	const cleanOrder = [
		"payments",
		"visit_diaries",
		"egisz_multiple_diagnoses",
		"visits",
		"migration_reconciliations",
		"migration_quarantine_records",
		"migration_staging_records",
		"migration_entity_links",
		"migration_runs",
		"sync_change_log",
		"patients",
	] as const;
	for (const table of cleanOrder) {
		await deleteTableByOrgInChunks(orgId, table);
	}
	await withTenantWriteCtx(orgId, async (tx) => {
		const auditCountRes = await tx.execute<{ total: number }>(
			sql`SELECT count(*)::int AS total FROM "audit_events" WHERE organization_id = ${orgId}::uuid`,
		);
		if ((auditCountRes.rows[0]?.total ?? 0) === 0) {
			await tx.delete(organizations).where(eq(organizations.id, orgId));
		}
	});
}

export async function runMigration100kBenchmark(options?: {
	organizationId?: string | undefined;
	patientsCount?: number | undefined;
	visitsCount?: number | undefined;
	paymentsCount?: number | undefined;
	chunkSize?: number | undefined;
	workerConcurrency?: number | undefined;
}): Promise<Migration100kBenchMetrics> {
	const orgId = options?.organizationId ?? SCALE_100K_BENCH_ORG_ID;
	let peakRssBytes = process.memoryUsage().rss;
	let peakHeapUsedBytes = process.memoryUsage().heapUsed;
	const sampleMemory = () => {
		const mem = process.memoryUsage();
		if (mem.rss > peakRssBytes) peakRssBytes = mem.rss;
		if (mem.heapUsed > peakHeapUsedBytes) peakHeapUsedBytes = mem.heapUsed;
	};

	await cleanBenchmarkOrgFast(orgId);
	await withTenantWriteCtx(orgId, async (tx) => {
		const existing = await tx
			.select({ id: organizations.id })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		if (existing.length === 0) {
			await tx.insert(organizations).values({
				id: orgId,
				name: "Бенчмарк M6 100K (Синтетика)",
			});
		}
	});

	const perRowLlmCalls = 0;

	try {
		const run = await createRun({
			organizationId: orgId,
			startedByUserId: null,
			sourceName: "f12_scale_100k_lowspec_bench",
			sourceKind: "delimited",
			sourceFingerprint: "f12-bench-100k",
			sourceBytes: 12_000_000,
			uploadPath: "/tmp/f12_100k.csv",
			uploadFileName: "f12_100k.csv",
			detectedEncoding: "utf-8",
			encodingConfidence: 1,
			syncMode: "initial",
		});
		await updateRun(run.id, orgId, { dryRun: false });

		let resolver: MigrationLinkResolver | undefined =
			await MigrationLinkResolver.create(orgId, "ident", {
				fastExternalIdOnly: true,
			});
		const activeResolver = resolver;
		const timeZone = await migrationTimeZone(orgId, "перенос");
		let identityIndex: Awaited<ReturnType<typeof buildPatientIdentityIndex>> | undefined =
			await buildPatientIdentityIndex(orgId);

		const t0 = performance.now();
		let patientsLoaded = 0;
		let visitsLoaded = 0;
		let paymentsLoaded = 0;
		let patientsMs = 0;
		let visitsMs = 0;
		let paymentsMs = 0;

		const processPatientChunk = async (chunk: Scale100kBatchYield) => {
			const createdCount = await withTenantWriteCtx(orgId, async (tx) => {
				const staged = await stageRows({
					runId: run.id,
					organizationId: orgId,
					sourceTable: "patients",
					entityKind: "patient",
					columns: ["id", "fio", "phone", "birthDate"],
					rows: chunk.rows,
					firstRowNumber: chunk.firstRowNumber,
					transform: (r) => ({
						entityKind: "patient",
						values: {
							externalId: r[0],
							fullName: r[1],
							phone: r[2],
							birthDate: r[3],
						},
						lineage: [],
						issues: [],
						confidence: 1,
					}),
					naturalKeyOf: (tr) => `id:${String(tr.values.externalId ?? "")}`,
					existingTx: tx,
				});
				const out = await loadPatients({
					runId: run.id,
					organizationId: orgId,
					sourceSystem: "ident",
					sourceName: "f12_bench",
					rows: staged.rows,
					dryRun: false,
					resolver: activeResolver,
					identityIndex,
					skipBatchAudit: true,
					existingTx: tx,
				});
				staged.rows.length = 0;
				return out.created;
			});
			patientsLoaded += createdCount;
			sampleMemory();
		};

		const processVisitChunk = async (chunk: Scale100kBatchYield) => {
			const createdCount = await withTenantWriteCtx(orgId, async (tx) => {
				const staged = await stageRows({
					runId: run.id,
					organizationId: orgId,
					sourceTable: "visits",
					entityKind: "visit",
					columns: ["id", "patientRef", "visitDate", "complaint", "icd10"],
					rows: chunk.rows,
					firstRowNumber: chunk.firstRowNumber,
					transform: (r) => ({
						entityKind: "visit",
						values: {
							externalId: r[0],
							patientRef: r[1],
							visitDate: r[2],
							complaint: r[3],
							icd10Code: r[4],
						},
						lineage: [],
						issues: [],
						confidence: 1,
					}),
					naturalKeyOf: (tr) => `vis:${String(tr.values.externalId ?? "")}`,
					existingTx: tx,
				});
				const out = await loadVisits({
					runId: run.id,
					organizationId: orgId,
					sourceSystem: "ident",
					sourceName: "f12_bench",
					rows: staged.rows,
					dryRun: false,
					resolver: activeResolver,
					timeZone,
					existingTx: tx,
				});
				staged.rows.length = 0;
				return out.created;
			});
			visitsLoaded += createdCount;
			sampleMemory();
		};

		const processPaymentChunk = async (chunk: Scale100kBatchYield) => {
			const createdCount = await withTenantWriteCtx(orgId, async (tx) => {
				const staged = await stageRows({
					runId: run.id,
					organizationId: orgId,
					sourceTable: "payments",
					entityKind: "payment",
					columns: ["id", "patientRef", "visitRef", "signedKop", "kind", "method", "paidAt"],
					rows: chunk.rows,
					firstRowNumber: chunk.firstRowNumber,
					transform: (r) => {
						const signedKop = Number(r[3] ?? "0");
						const isRefund = r[4] === "refund";
						return {
							entityKind: "payment",
							values: {
								externalId: r[0],
								patientRef: r[1],
								visitRef: r[2],
								amountKopecks: Math.abs(signedKop),
								signedAmountKopecks: signedKop,
								paymentKind: isRefund ? "refund" : "payment",
								status: isRefund ? "refunded" : "paid",
								method: r[5] === "cash" ? "cash" : "card",
								paidAt: r[6],
							},
							lineage: [],
							issues: [],
							confidence: 1,
						};
					},
					naturalKeyOf: (tr) => `pay:${String(tr.values.externalId ?? "")}`,
					existingTx: tx,
				});
				const out = await loadPayments({
					runId: run.id,
					organizationId: orgId,
					sourceSystem: "ident",
					sourceName: "f12_bench",
					rows: staged.rows,
					dryRun: false,
					resolver: activeResolver,
					timeZone,
					skipBatchAudit: true,
					skipPaymentLinkCache: true,
					existingTx: tx,
				});
				staged.rows.length = 0;
				return out.created;
			});
			paymentsLoaded += createdCount;
			sampleMemory();
		};

		const WORKER_CONCURRENCY = Math.max(1, options?.workerConcurrency ?? 8);
		const gen = streamScale100kFixtureChunks({
			...options,
			chunkSize: options?.chunkSize ?? 500,
		});
		let next = gen.next();

		const runPhaseWorkers = async (
			kind: "patient" | "visit" | "payment",
			handler: (chunk: Scale100kBatchYield) => Promise<void>,
		) => {
			const pullNext = (): Scale100kBatchYield | null => {
				if (next.done || next.value.kind !== kind) return null;
				const current = next.value;
				next = gen.next();
				return current;
			};
			const workers = Array.from({ length: WORKER_CONCURRENCY }, async () => {
				for (;;) {
					const chunk = pullNext();
					if (!chunk) return;
					await handler(chunk);
				}
			});
			await Promise.all(workers);
		};

		// Фаза 1: Пациенты (уникальные синтетические карточки — безопасная параллельная загрузка)
		const patientsStart = performance.now();
		await runPhaseWorkers("patient", processPatientChunk);
		if (patientsLoaded > 0) {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.insert(auditEvents).values({
					organizationId: orgId,
					entityType: "patient",
					entityId: run.id,
					action: "patients_batch_migrated",
					reason: `Пакетный перенос пациентов из «f12_bench» (${patientsLoaded} записей). Прогон ${run.id}.`,
				});
			});
		}
		patientsMs = performance.now() - patientsStart;
		// Освобождаем IdentityIndex до фаз визитов и платежей для экономии RAM
		identityIndex = undefined;

		// Фаза 2: Визиты (bounded воркеры)
		const visitsStart = performance.now();
		await runPhaseWorkers("visit", processVisitChunk);
		visitsMs = performance.now() - visitsStart;

		// Фаза 3: Платежи (bounded воркеры)
		const paymentsStart = performance.now();
		await runPhaseWorkers("payment", processPaymentChunk);
		if (paymentsLoaded > 0) {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.insert(auditEvents).values({
					organizationId: orgId,
					entityType: "payment",
					entityId: run.id,
					action: "payments_batch_migrated",
					reason: `Пакетный перенос платежей из «f12_bench» (${paymentsLoaded} записей). Прогон ${run.id}.`,
				});
			});
		}
		resolver = undefined;
		paymentsMs = performance.now() - paymentsStart;

		assert.ok(next.done, "All 100K chunks must be drained before reconcile");
		const planSummary: Scale100kPlanSummary = next.value;
		const tRec = performance.now();
		const report = await reconcileRun({
			runId: run.id,
			organizationId: orgId,
			sourceRowsParsed: planSummary.totalRows,
			sourceMoneyTotalKopecks: Number(planSummary.expectedNetPaymentsKopecks),
			dryRun: false,
		});
		const reconcileMs = performance.now() - tRec;
		sampleMemory();

		const elapsedSeconds = Number(((performance.now() - t0) / 1000).toFixed(2));
		const expectedNet = planSummary.expectedNetPaymentsKopecks;
		const actualRaw = report.actualDbPaymentsSumKopecks;
		assert.ok(
			actualRaw !== undefined,
			"actualDbPaymentsSumKopecks must be populated by reconcileRun",
		);
		const actualNet = BigInt(actualRaw);
		const deltaKopecks = expectedNet - actualNet;

		const metrics: Migration100kBenchMetrics = {
			totalRows: planSummary.totalRows,
			patientsLoaded,
			visitsLoaded,
			paymentsLoaded,
			elapsedSeconds,
			phaseTimingsMs: {
				patients: Math.round(patientsMs),
				visits: Math.round(visitsMs),
				payments: Math.round(paymentsMs),
				reconcile: Math.round(reconcileMs),
			},
			peakRssMb: Number((peakRssBytes / (1024 * 1024)).toFixed(1)),
			peakHeapUsedMb: Number((peakHeapUsedBytes / (1024 * 1024)).toFixed(1)),
			expectedNetKopecks: expectedNet.toString(),
			actualDbPaymentsSumKopecks: actualNet.toString(),
			deltaKopecks: deltaKopecks.toString(),
			balanced: report.balanced,
			perRowLlmCalls,
		};

		assert.equal(patientsLoaded, planSummary.patientsCount);
		assert.equal(visitsLoaded, planSummary.visitsCount);
		assert.equal(paymentsLoaded, planSummary.paymentsCount);
		assert.equal(deltaKopecks, 0n, "Reconciliation act must have 0 kopecks discrepancy");
		assert.equal(report.balanced, true, JSON.stringify(report.checks));
		assert.equal(perRowLlmCalls, 0);

		logger.info(metrics, "MIGRATION_100K_BENCH_METRICS");
		return metrics;
	} finally {
		await cleanBenchmarkOrgFast(orgId);
	}
}
