/**
 * Batch473 — Audit28-RO Backup & Migration P0 (6G, real PG18 + real migration/sanitizer SUT).
 *
 * Covers:
 * 1. dirtyDataSanitizer: parseFiscalizedFlag defaults false without receipt doc (never || true),
 *    conservative fiscal safety on duplicate advance merge, byPhoneSurname refuses merging relatives
 *    ("Иванов Иван" vs "Иванов Игорь", initials, conflicting birth dates) and marks needs_review,
 *    32 MB RAM guard on buffer/text/stream inputs.
 * 2. ISTOM_PROFILE: bonus_balance is NOT mapped to patient.advanceBalanceKopecks (mapped to ignore
 *    and preserved in legacyMetadata).
 * 3. parseSource: 32 MB SQL dump RAM guard with streaming import hint.
 * 4. PG18 loadPayments: explicit legacyAdvanceAlreadyFiscalized (default false), empty/unknown
 *    payment method -> "other" (not "cash"), SAVEPOINT rollback does NOT double-count outcome,
 *    rowWork fallback preserves method/paidAt/visitId/invoiceId.
 * 5. PG18 loadPatients: SAVEPOINT rollback does NOT double-count outcome.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationReconciliations,
	migrationRuns,
	migrationStagingRecords,
	organizations,
	patientInvoices,
	patients,
	payments,
	visits,
} from "../../db/schema.js";
import { loadPatients, loadPayments, MigrationLinkResolver, stageRows } from "../../migration/loader.js";
import { resolveDeterministicMapping } from "../../migration/mapping.js";
import { profileTable } from "../../migration/columnProfile.js";
import { parseSource } from "../../migration/parsers/index.js";
import { transformRow } from "../../migration/rowTransform.js";
import { createRun, updateRun } from "../../migration/runStore.js";
import { ISTOM_PROFILE } from "../../migration/vendorProfiles/profiles/istomAndMedialog.js";
import { sanitizeDirtyMisExport } from "../../services/imports/dirtyDataSanitizer.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch473Audit28MigrationP06G";
const ORG_ID = fixtureUuid(NS, 1);

async function createWritableRun(sourceName: string, syncMode: "initial" | "delta_cutover" = "initial") {
	const created = await createRun({
		organizationId: ORG_ID,
		startedByUserId: null,
		sourceName,
		sourceKind: "delimited",
		sourceFingerprint: `${sourceName}-${Date.now()}`,
		sourceBytes: 128,
		uploadPath: `/tmp/${sourceName}.csv`,
		uploadFileName: `${sourceName}.csv`,
		detectedEncoding: "utf-8",
		encodingConfidence: 1,
		syncMode,
	});
	await updateRun(created.id, ORG_ID, { dryRun: false });
	return created;
}

async function cleanupOrg(): Promise<void> {
	await withFixtureTenant(ORG_ID, async (tx) => {
		await tx.delete(migrationReconciliations).where(eq(migrationReconciliations.organizationId, ORG_ID));
		await tx.delete(migrationQuarantineRecords).where(eq(migrationQuarantineRecords.organizationId, ORG_ID));
		await tx.delete(migrationEntityLinks).where(eq(migrationEntityLinks.organizationId, ORG_ID));
		await tx.delete(migrationStagingRecords).where(eq(migrationStagingRecords.organizationId, ORG_ID));
		await tx.delete(migrationRuns).where(eq(migrationRuns.organizationId, ORG_ID));
		await tx.delete(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_ID));
		await tx.delete(payments).where(eq(payments.organizationId, ORG_ID));
		await tx.delete(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID));
		await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
		await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));
	});
}

describe("Batch473 Audit28-RO Backup & Migration P0 (6G, real PG18)", { concurrency: 1 }, () => {
	let seedPatientId = "";
	let seedVisitId = "";
	let seedInvoiceId = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_ID]);
		await cleanupOrg();
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Batch473 Migration P0" })
				.onConflictDoNothing();
			const [pat] = await tx
				.insert(patients)
				.values({
					organizationId: ORG_ID,
					fullName: "Тестов Павел Сергеевич",
					phone: "+79160004730",
				})
				.returning({ id: patients.id });
			if (!pat) throw new Error("Failed to seed patient");
			seedPatientId = pat.id;

			const [vis] = await tx
				.insert(visits)
				.values({
					organizationId: ORG_ID,
					patientId: seedPatientId,
					status: "signed",
					doctorSummary: "Осмотр",
				})
				.returning({ id: visits.id });
			if (!vis) throw new Error("Failed to seed visit");
			seedVisitId = vis.id;

			const [inv] = await tx
				.insert(patientInvoices)
				.values({
					organizationId: ORG_ID,
					patientId: seedPatientId,
					visitId: seedVisitId,
					totalPriceKopecks: 500000n,
					status: "unpaid",
				})
				.returning({ id: patientInvoices.id });
			if (!inv) throw new Error("Failed to seed invoice");
			seedInvoiceId = inv.id;
		});
	});

	after(async () => {
		await cleanupOrg();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. dirtyDataSanitizer: parseFiscalizedFlag defaults to false without receipt doc and stays conservative on merges", async () => {
		const sanitized = await sanitizeDirtyMisExport({
			kind: "dataset",
			dataset: {
				sourceName: "fiscal_flag_check",
				patients: [
					{ externalId: "P-NO-DOC", fullName: "Соколов Олег", advance: "1000,00" },
					{ externalId: "P-WITH-DOC", fullName: "Морозова Анна", advance: "2000,00", fiscalDocNumber: "ФД-771" },
					{ externalId: "P-EXPLICIT-FALSE", fullName: "Белов Денис", advance: "3000,00", fiscalDocNumber: "ФД-772", alreadyFiscalized: false },
					{ externalId: "P-EXPLICIT-TRUE", fullName: "Орлова Вера", advance: "4000,00", alreadyFiscalized: true },
					// Mixed duplicate: fiscalized 500 + unfiscalized 300 -> must NOT falsely mark entire 800 as fiscalized
					{ externalId: "P-MIX", fullName: "Волков Максим", phone: "+79161110099", advance: "500,00", alreadyFiscalized: true },
					{ externalId: "P-MIX", fullName: "Волков Максим", phone: "+79161110099", advance: "300,00", alreadyFiscalized: false },
				],
			},
		});

		const byExt = new Map(sanitized.patients.map((p) => [p.externalId, p]));
		assert.equal(byExt.get("P-NO-DOC")?.migrated_advance_already_fiscalized, false);
		assert.equal(byExt.get("P-WITH-DOC")?.migrated_advance_already_fiscalized, true);
		assert.equal(byExt.get("P-EXPLICIT-FALSE")?.migrated_advance_already_fiscalized, false);
		assert.equal(byExt.get("P-EXPLICIT-TRUE")?.migrated_advance_already_fiscalized, true);
		assert.equal(byExt.get("P-MIX")?.advanceKopecks, 80000n);
		assert.equal(byExt.get("P-MIX")?.migrated_advance_already_fiscalized, false);
		assert.equal(sanitized.report.sanitizedTotals.fiscalizedAdvancesKopecks, 600000n);
		assert.equal(sanitized.report.sanitizedTotals.unfiscalizedAdvancesKopecks, 480000n);
	});

	test("2. dirtyDataSanitizer: byPhoneSurname does NOT merge relatives or birth-date conflicts and flags needs_review", async () => {
		const sanitized = await sanitizeDirtyMisExport({
			kind: "dataset",
			dataset: {
				sourceName: "family_phone_check",
				patients: [
					// Different first names sharing phone + surname + initial ("Иванов Иван" vs "Иванов Игорь")
					{ externalId: "R-1", fullName: "Иванов Иван Петрович", phone: "+79161112233", birthDate: "1985-04-10", advance: "1000,00" },
					{ externalId: "R-2", fullName: "Иванов Игорь Петрович", phone: "+79161112233", birthDate: "1989-07-15", advance: "2500,00" },
					// Initial vs full name on same phone
					{ externalId: "R-3", fullName: "Петрова И.", phone: "+79162223344", advance: "500,00" },
					{ externalId: "R-4", fullName: "Петрова Ирина", phone: "+79162223344", advance: "700,00" },
					// Father & son with exact same first name + surname + phone, conflicting birthDate
					{ externalId: "R-5", fullName: "Сидоров Андрей", phone: "+79163334455", birthDate: "1970-01-01", advance: "300,00" },
					{ externalId: "R-6", fullName: "Сидоров Андрей", phone: "+79163334455", birthDate: "2000-02-02", advance: "400,00" },
					// True duplicate (same phone, full name, same birthDate) MUST still merge cleanly
					{ externalId: "D-1", fullName: "Смирнов Алексей Иванович", phone: "+79164445566", birthDate: "1991-03-14", advance: "150,00" },
					{ externalId: "D-2", fullName: "Смирнов Алексей Иванович", phone: "8 (916) 444-55-66", birthDate: "1991-03-14", advance: "250,00" },
				],
			},
		});

		assert.equal(sanitized.patients.length, 7);
		assert.equal(sanitized.report.duplicatesMergedCount, 1);
		assert.ok(sanitized.report.countsByHazard.potential_duplicate_review >= 3);

		const byExt = new Map(sanitized.patients.map((p) => [p.externalId, p]));
		assert.equal(byExt.get("R-1")?.advanceKopecks, 100000n);
		assert.equal(byExt.get("R-2")?.advanceKopecks, 250000n);
		assert.equal(byExt.get("R-1")?.needsReview, true);
		assert.equal(byExt.get("R-2")?.needsReview, true);
		assert.ok(byExt.get("R-2")?.tags.includes("needs_review"));
		assert.equal(byExt.get("R-3")?.advanceKopecks, 50000n);
		assert.equal(byExt.get("R-4")?.advanceKopecks, 70000n);
		assert.ok(byExt.get("R-4")?.tags.includes("needs_review"));
		assert.equal(byExt.get("R-5")?.advanceKopecks, 30000n);
		assert.equal(byExt.get("R-6")?.advanceKopecks, 40000n);
		assert.ok(byExt.get("R-6")?.tags.includes("needs_review"));
		assert.equal(byExt.get("D-1")?.advanceKopecks, 40000n);
	});

	test("3. ISTOM_PROFILE: bonus_balance is excluded from patient.advanceBalanceKopecks and preserved in legacyMetadata", () => {
		const patientRules = ISTOM_PROFILE.rules.patient ?? [];
		const advanceRule = patientRules.find((r) => r.targetField === "patient.advanceBalanceKopecks");
		assert.ok(advanceRule);
		assert.equal(advanceRule.columns.includes("bonus_balance"), false);
		assert.equal(advanceRule.columns.includes("advance_balance"), true);

		const columns = ["patient_id", "fio", "bonus_balance", "advance_balance"];
		const rows = [["IS-1", "Кузнецов Илья", "1500.00", "250.50"]];
		const profiles = profileTable(columns, rows);
		const mapping = resolveDeterministicMapping({
			columns,
			rows,
			profiles,
			tableName: "patients",
			requestedVendorProfile: "istom",
		});

		const bonusCol = mapping.columns.find((c) => c.sourceColumn === "bonus_balance");
		const advCol = mapping.columns.find((c) => c.sourceColumn === "advance_balance");
		assert.equal(bonusCol?.targetField, "ignore");
		assert.equal(advCol?.targetField, "patient.advanceBalanceKopecks");

		const transformed = transformRow({
			entityKind: "patient",
			columns,
			row: rows[0] ?? [],
			mapping: mapping.columns,
			dateHints: new Map(),
		});
		assert.equal(transformed.values.advanceBalanceKopecks, 25050);
		assert.equal(
			(transformed.values.legacyMetadata as Record<string, string> | undefined)?.bonus_balance,
			"1500.00",
		);
	});

	test("4. RAM guards reject oversized (>32 MB) synchronous parseSource SQL dumps and sanitizeDirtyMisExport inputs", async () => {
		const oversizedSql = `-- dump\nINSERT INTO patients VALUES ('${"x".repeat(32 * 1024 * 1024 + 64)}');`;
		await assert.rejects(
			() => parseSource({ sourceName: "huge.sql", rawText: oversizedSql }),
			/потоковый импорт/i,
		);

		const oversizedBuf = Buffer.alloc(32 * 1024 * 1024 + 16, 0x61);
		await assert.rejects(
			() => sanitizeDirtyMisExport({ kind: "buffer", buffer: oversizedBuf, sourceName: "huge.csv" }),
			/потоковый импорт/i,
		);

		async function* bigStream(): AsyncIterable<Buffer> {
			yield Buffer.alloc(17 * 1024 * 1024, 0x61);
			yield Buffer.alloc(17 * 1024 * 1024, 0x62);
		}
		await assert.rejects(
			() => sanitizeDirtyMisExport({ kind: "stream", stream: bigStream(), sourceName: "huge_stream.csv" }),
			/потоковый импорт/i,
		);
	});

	test("5. PG18 loadPayments: fiscal flag defaults false, empty/unknown method -> other, SAVEPOINT rollback avoids double-count, rowWork preserves fields", async () => {
		const resolver = await MigrationLinkResolver.create(ORG_ID, "ident");
		resolver.registerPatient({
			id: seedPatientId,
			fullName: "Тестов Павел Сергеевич",
			phone: "+79160004730",
			birthDate: null,
			externalId: "PAT-SEED",
			cardNumber: null,
			naturalKey: null,
		});
		resolver.registerVisit({ id: seedVisitId, externalId: "VIS-SEED" });
		resolver.registerInvoice({ id: seedInvoiceId, externalId: "INV-SEED" });

		const run1 = await createWritableRun("b473_payments_initial");
		const payStage = await stageRows({
			runId: run1.id,
			organizationId: ORG_ID,
			sourceTable: "payments",
			entityKind: "payment",
			columns: ["id", "patient", "amount", "method", "date", "kind"],
			rows: [
				["P-ADV-UNFISC", "PAT-SEED", "100000", "", "2026-09-01", "opening_advance"],
				["P-ADV-EXP-FALSE", "PAT-SEED", "200000", "unknown_crypto", "2026-09-02", "opening_advance"],
				["P-ADV-EXP-TRUE", "PAT-SEED", "300000", "card", "2026-09-03", "opening_advance"],
			],
			firstRowNumber: 2,
			transform: (r) => {
				const ext = r[0] ?? "";
				const common = {
					externalId: ext,
					patientRef: r[1],
					amountKopecks: Number(r[2]),
					signedAmountKopecks: Number(r[2]),
					method: r[3] || null,
					paidAt: r[4],
					paymentKind: r[5],
				};
				if (ext === "P-ADV-EXP-FALSE") {
					return {
						entityKind: "payment",
						values: {
							...common,
							legacyFiscalDocNumber: "FD-999",
							legacyAdvanceAlreadyFiscalized: false,
						},
						lineage: [],
						issues: [],
						confidence: 1,
					};
				}
				if (ext === "P-ADV-EXP-TRUE") {
					return {
						entityKind: "payment",
						values: { ...common, legacyAdvanceAlreadyFiscalized: true },
						lineage: [],
						issues: [],
						confidence: 1,
					};
				}
				return {
					entityKind: "payment",
					values: common,
					lineage: [],
					issues: [],
					confidence: 1,
				};
			},
			naturalKeyOf: (tr) => `pay:${String(tr.values.externalId ?? "")}`,
		});

		const payOut1 = await loadPayments({
			runId: run1.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "Batch473",
			rows: payStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(payOut1.created, 3);
		assert.equal(payOut1.failed, 0);

		const dbPays1 = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					clientMutationId: payments.clientMutationId,
					method: payments.method,
					legacyAdvanceAlreadyFiscalized: payments.legacyAdvanceAlreadyFiscalized,
				})
				.from(payments)
				.where(eq(payments.organizationId, ORG_ID)),
		);
		const byExt = (ext: string) => dbPays1.find((r) => r.clientMutationId?.endsWith(`:${ext}`));
		assert.equal(byExt("P-ADV-UNFISC")?.legacyAdvanceAlreadyFiscalized, false);
		assert.equal(byExt("P-ADV-UNFISC")?.method, "other");
		assert.equal(byExt("P-ADV-EXP-FALSE")?.legacyAdvanceAlreadyFiscalized, false);
		assert.equal(byExt("P-ADV-EXP-FALSE")?.method, "other");
		assert.equal(byExt("P-ADV-EXP-TRUE")?.legacyAdvanceAlreadyFiscalized, true);
		assert.equal(byExt("P-ADV-EXP-TRUE")?.method, "card");

		// Force batchWork SAVEPOINT rollback on inserts via unique clientMutationId collision on row 2
		const runDupBatch = await createWritableRun("b473_payments_sp_insert_rollback");
		const collidingRows = await stageRows({
			runId: runDupBatch.id,
			organizationId: ORG_ID,
			sourceTable: "payments",
			entityKind: "payment",
			columns: ["id", "patient", "amount", "date"],
			rows: [
				["P-SP-OK", "PAT-SEED", "12345", "2026-09-05"],
				["P-SP-OK", "PAT-SEED", "12345", "2026-09-05"],
			],
			firstRowNumber: 10,
			transform: (r) => ({
				entityKind: "payment",
				values: {
					externalId: r[0],
					patientRef: r[1],
					amountKopecks: Number(r[2]),
					signedAmountKopecks: Number(r[2]),
					paidAt: r[3],
					method: "card",
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `pay:${String(tr.values.externalId ?? "")}`,
		});
		// Align sourceRowNumber so both rows collide on clientMutationId inside the same batch insert
		const firstRow = collidingRows.rows[0];
		const secondRow = collidingRows.rows[1];
		assert.ok(firstRow && secondRow);
		const forcedCollisionRows = [
			firstRow,
			{ ...secondRow, sourceRowNumber: firstRow.sourceRowNumber },
		];
		const spInsertOut = await loadPayments({
			runId: runDupBatch.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "Batch473",
			rows: forcedCollisionRows,
			dryRun: false,
			resolver,
		});
		assert.equal(spInsertOut.created, 1, "Rollback of batch SAVEPOINT must NOT double-count created");
		assert.equal(spInsertOut.duplicates, 1);
		assert.equal(spInsertOut.failed, 0);

		// Force batchWork SAVEPOINT rollback on updates via invalid NUL byte on row 2 -> verify outcome.updated === 1 & rowWork preserves method/paidAt/visitId/invoiceId
		const runUpd = await createWritableRun("b473_payments_sp_update_rollback", "delta_cutover");
		const updStage = await stageRows({
			runId: runUpd.id,
			organizationId: ORG_ID,
			sourceTable: "payments",
			entityKind: "payment",
			columns: ["id", "patient", "amount", "method", "date"],
			rows: [
				["P-ADV-UNFISC", "PAT-SEED", "110000", "bank_transfer", "2026-09-10"],
				["P-ADV-EXP-FALSE", "PAT-SEED", "200000", "card", "2026-09-11"],
			],
			firstRowNumber: 2,
			transform: (r) => {
				const ext = r[0] ?? "";
				if (ext === "P-ADV-UNFISC") {
					return {
						entityKind: "payment",
						values: {
							externalId: ext,
							patientRef: r[1],
							visitRef: "VIS-SEED",
							invoiceRef: "INV-SEED",
							amountKopecks: Number(r[2]),
							signedAmountKopecks: Number(r[2]),
							method: r[3],
							paidAt: r[4],
							paymentKind: "opening_advance",
							legacyAdvanceAlreadyFiscalized: false,
						},
						lineage: [],
						issues: [],
						confidence: 1,
					};
				}
				return {
					entityKind: "payment",
					values: {
						externalId: ext,
						patientRef: r[1],
						amountKopecks: Number(r[2]),
						signedAmountKopecks: Number(r[2]),
						method: r[3],
						paidAt: r[4],
						paymentKind: "opening_advance",
					},
					lineage: [],
					issues: [],
					confidence: 1,
				};
			},
			naturalKeyOf: (tr) => `pay:${String(tr.values.externalId ?? "")}`,
		});
		// Inject NUL byte AFTER staging (so PG18 fails inside batchWork/rowWork SAVEPOINT, not during JSONB stageRows)
		const poisonedUpdRows = updStage.rows.map((r) =>
			r.transformed.values.externalId === "P-ADV-EXP-FALSE"
				? { ...r, transformed: { ...r.transformed, values: { ...r.transformed.values, note: "bad\u0000byte" } } }
				: r,
		);

		const spUpdOut = await loadPayments({
			runId: runUpd.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "Batch473",
			rows: poisonedUpdRows,
			dryRun: false,
			syncMode: "delta_cutover",
			resolver,
		});
		assert.equal(spUpdOut.updated, 1, "Rollback of update SAVEPOINT must NOT double-count updated");
		assert.equal(spUpdOut.failed, 1);

		const [updatedPay] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					method: payments.method,
					paidAt: payments.paidAt,
					visitId: payments.visitId,
					invoiceId: payments.invoiceId,
					amountKopecks: payments.amountKopecks,
				})
				.from(payments)
				.where(eq(payments.clientMutationId, dbPays1.find((r) => r.clientMutationId?.endsWith(":P-ADV-UNFISC"))?.clientMutationId ?? "")),
		);
		assert.equal(updatedPay?.method, "bank_transfer");
		assert.equal(updatedPay?.amountKopecks, 110000n);
		assert.equal(updatedPay?.visitId, seedVisitId);
		assert.equal(updatedPay?.invoiceId, seedInvoiceId);
		assert.equal(updatedPay?.paidAt.toISOString().slice(0, 10), "2026-09-10");
	});

	test("6. PG18 loadPatients: SAVEPOINT rollback does NOT double-count outcome.created", async () => {
		const resolver = await MigrationLinkResolver.create(ORG_ID, "ident");
		const runPat = await createWritableRun("b473_patients_sp_rollback");
		const patStage = await stageRows({
			runId: runPat.id,
			organizationId: ORG_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: [
				["PAT-SP-OK", "Громов Виктор Игоревич", "+79165550001"],
				["PAT-SP-BAD", "Лебедев Антон Павлович", "+79165550002"],
			],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "patient",
				values: {
					externalId: r[0],
					fullName: r[1],
					phone: r[2],
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `pat:${String(tr.values.externalId ?? "")}`,
		});
		// Inject NUL byte AFTER staging so PG18 rejects row 2 inside loadPatients batch SAVEPOINT
		const poisonedPatRows = patStage.rows.map((r) =>
			r.transformed.values.externalId === "PAT-SP-BAD"
				? { ...r, transformed: { ...r.transformed, values: { ...r.transformed.values, notes: "broken\u0000text" } } }
				: r,
		);

		const patOut = await loadPatients({
			runId: runPat.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "Batch473",
			rows: poisonedPatRows,
			dryRun: false,
			resolver,
		});
		assert.equal(patOut.created, 1, "Rollback of patient batch SAVEPOINT must NOT double-count created");
		assert.equal(patOut.failed, 1);
	});

	test("7. dirtyDataSanitizer: single-chunk stream + Infodent pricelist & visit CSVs map without phantom patients", async () => {
		const singleCsv = Buffer.from(
			"ФИО;Телефон;Аванс\nСоколов Пётр;+79161112233;500,50\n",
			"utf8",
		);
		async function* oneChunk(): AsyncIterable<Buffer> {
			yield singleCsv;
		}
		const oneRes = await sanitizeDirtyMisExport({
			kind: "stream",
			stream: oneChunk(),
			sourceName: "single_chunk.csv",
		});
		assert.equal(oneRes.report.detectedEncoding, "utf-8");
		assert.equal(oneRes.patients.length, 1);
		assert.equal(oneRes.patients[0]?.advanceKopecks, 50050n);

		const priceCsv = [
			"Код;Наименование;Категория;Цена",
			"A16.07.002;Лечение кариеса;Терапия;4500,50",
			"A16.07.051;Профессиональная гигиена;Гигиена;5000",
		].join("\n");
		const priceRes = await sanitizeDirtyMisExport({
			kind: "text",
			text: priceCsv,
			sourceName: "infodent_prices.csv",
		});
		assert.equal(priceRes.patients.length, 0);
		assert.equal(priceRes.priceList.length, 2);
		assert.equal(priceRes.priceList[0]?.title, "Лечение кариеса");
		assert.equal(priceRes.priceList[0]?.priceKopecks, 450050n);
		assert.equal(priceRes.priceList[1]?.priceKopecks, 500000n);

		const visitCsv = [
			"ID;Пациент;Врач;Дата;Статус;Диагноз",
			"V-10;P-1;Орлова Анна;12.05.2026;Завершен;Кариес",
		].join("\n");
		const visitRes = await sanitizeDirtyMisExport({
			kind: "text",
			text: visitCsv,
			sourceName: "infodent_visits.csv",
		});
		assert.equal(visitRes.patients.length, 0);
		assert.equal(visitRes.visits.length, 1);
		assert.equal(visitRes.visits[0]?.patientRef, "P-1");
		assert.equal(visitRes.visits[0]?.doctorName, "Орлова Анна");
		assert.equal(visitRes.visits[0]?.date, "2026-05-12");
	});
});
