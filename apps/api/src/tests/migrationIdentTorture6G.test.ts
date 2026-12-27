/**
 * 08Z MIG-GAP-6 — Synthetic Multi-Version IDENT Torture Suite (6G, real PG18 + real migration engine).
 *
 * Strictly NO mocks of SUT: runs directly against:
 *   - apps/api/src/migration/encoding.ts (Windows-1251 & CP866 auto-detection)
 *   - apps/api/src/migration/vendorProfiles/profiles/ident.ts & matcher.ts (v1/v2 + custom columns)
 *   - apps/api/src/migration/fkGraphInference.ts (zero-LLM PK/FK graph recovery)
 *   - apps/api/src/migration/sourceMoney.ts (strict BigInt kopecks, zero float drift)
 *   - apps/api/src/migration/loader.ts (stageRows, loadPatients, loadServices, loadPayments)
 *   - apps/api/src/migration/deltaCutover.ts (re-run idempotency, 0 duplicates, conflict preservation)
 *   - apps/api/src/migration/reconcile.ts (reconcileRun: 0-kopeck delta on advances & debts)
 *   - apps/api/src/services/imports/identParser.ts (IDENT JSON parser + «Ё»/hyphenated names)
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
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
	serviceCatalogItems,
} from "../db/schema.js";
import { IdentJsonParser } from "../services/imports/identParser.js";
import { decodeSourceBuffer } from "../migration/encoding.js";
import { inferFkGraphFromTables } from "../migration/fkGraphInference.js";
import {
	loadPatients,
	loadPayments,
	loadServices,
	MigrationLinkResolver,
	stageRows,
} from "../migration/loader.js";
import { reconcileRun } from "../migration/reconcile.js";
import { createRun, updateRun } from "../migration/runStore.js";
import {
	StreamingSourceMoneyAccumulator,
	sourceMoneyTotalFromRows,
} from "../migration/sourceMoney.js";
import { matchVendorProfile } from "../migration/vendorProfiles.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "migrationIdentTorture6G";
const ORG_ID = fixtureUuid(NS, 1);

function encodeSingleByte(text: string, encoding: "windows-1251" | "ibm866"): Buffer {
	const decoder = new TextDecoder(encoding);
	const reverse = new Map<number, number>();
	for (let b = 0x80; b <= 0xff; b += 1) {
		const ch = decoder.decode(Uint8Array.of(b));
		const cp = ch.codePointAt(0);
		if (cp !== undefined && !reverse.has(cp)) reverse.set(cp, b);
	}
	const bytes: number[] = [];
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0x3f;
		bytes.push(cp <= 0x7f ? cp : (reverse.get(cp) ?? 0x3f));
	}
	return Buffer.from(bytes);
}

async function createWritableRun(sourceName: string, syncMode: "initial" | "delta_cutover" = "initial") {
	const created = await createRun({
		organizationId: ORG_ID,
		startedByUserId: null,
		sourceName,
		sourceKind: "delimited",
		sourceFingerprint: `${sourceName}-fp`,
		sourceBytes: 256,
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
		await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));
		await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID));
	});
}

describe("08Z MIG-GAP-6: Synthetic Multi-Version IDENT Torture Suite (6G, real PG18)", { concurrency: 1 }, () => {
	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_ID]);
		await cleanupOrg();
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника IDENT Torture 6G" })
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await cleanupOrg();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("Scenario 1 (IDENT v1): Persons/Patients/Receptions/Orders/Bills/Payments/Services + SalaryPrice/FormulaRTF + cp1251/cp866 + 'Ё'/double surname", () => {
		// Vendor profile matches IDENT v1 MS SQL tables & SalaryPrice / FormulaRTF columns
		const patientsMatch = matchVendorProfile(
			["ID_Patients", "ID_Person", "CardNumber", "Surname", "Name", "Patronymic", "BirthDay", "MobilePhone"],
			"Patients",
		);
		assert.equal(patientsMatch.profile?.code, "ident");
		assert.equal(patientsMatch.entityKind, "patient");

		const servicesMatch = matchVendorProfile(
			["ID_Services", "Code804n", "ServiceName", "Price", "SalaryPrice"],
			"Services",
		);
		assert.equal(servicesMatch.profile?.code, "ident");
		assert.equal(servicesMatch.entityKind, "service");

		const toothMatch = matchVendorProfile(
			["ID_Patients", "ToothNumber", "Condition", "FormulaRTF"],
			"Orders",
		);
		assert.equal(toothMatch.profile?.code, "ident");
		assert.equal(toothMatch.entityKind, "tooth_state");

		const paymentsMatch = matchVendorProfile(
			["ID_Payments", "ID_Patients", "ID_Bills", "PaySum", "PayType", "PaidDate"],
			"Payments",
		);
		assert.equal(paymentsMatch.profile?.code, "ident");
		assert.equal(paymentsMatch.entityKind, "payment");

		// Zero-LLM FK graph inference recovers load order: Persons/Patients -> Receptions -> Orders -> Bills -> Payments
		const graph = inferFkGraphFromTables([
			{
				tableName: "Payments",
				inferredRole: "payments",
				columns: ["ID_Payments", "ID_Bills", "ID_Patients", "PaySum"],
				rows: [
					["PAY-1", "BILL-1", "PAT-1", "5500.00"],
					["PAY-2", "BILL-2", "PAT-2", "3200.50"],
				],
			},
			{
				tableName: "Bills",
				inferredRole: "invoices",
				columns: ["ID_Bills", "ID_Orders", "ID_Patients", "TotalSum"],
				rows: [
					["BILL-1", "ORD-1", "PAT-1", "5500.00"],
					["BILL-2", "ORD-2", "PAT-2", "3200.50"],
				],
			},
			{
				tableName: "Orders",
				inferredRole: "visits",
				columns: ["ID_Orders", "ID_Receptions", "ID_Patients", "FormulaRTF"],
				rows: [
					["ORD-1", "REC-1", "PAT-1", "{\\rtf1\\ansi\\ansicpg1251 зуб 36 пломба}"],
					["ORD-2", "REC-2", "PAT-2", "{\\rtf1\\ansi\\ansicpg1251 зуб 11 коронка}"],
				],
			},
			{
				tableName: "Receptions",
				inferredRole: "appointments",
				columns: ["ID_Receptions", "ID_Patients", "PlanStart"],
				rows: [
					["REC-1", "PAT-1", "2026-09-10 10:00"],
					["REC-2", "PAT-2", "2026-09-11 11:00"],
				],
			},
			{
				tableName: "Patients",
				inferredRole: "patients",
				columns: ["ID_Patients", "FullName", "MobilePhone"],
				rows: [
					["PAT-1", "Салтыкова-Щедрина Алёна Фёдоровна", "+79161112233"],
					["PAT-2", "Пётр Соловьёв-Седой", "+79164445566"],
				],
			},
		]);
		assert.deepEqual(graph.loadOrder, ["Patients", "Receptions", "Orders", "Bills", "Payments"]);
		assert.equal(graph.brokenCycles.length, 0);

		// Windows-1251 and CP866 edge chars: «Ё», «ё», double hyphenated surnames, №
		const sampleRu =
			"ФИО;Карта;Примечание\r\n" +
			"Салтыкова-Щедрина Алёна Фёдоровна;№101;Приём пациента на осмотр, жалоб нет, лечение зуба\r\n" +
			"Соловьёв-Седой Пётр Семёнович;№102;Повторный осмотр и контрольный снимок корня зуба";
		const decoded1251 = decodeSourceBuffer(encodeSingleByte(sampleRu, "windows-1251"));
		assert.equal(decoded1251.encoding, "windows-1251");
		assert.equal(decoded1251.replacementCharCount, 0);
		assert.ok(decoded1251.text.includes("Салтыкова-Щедрина Алёна Фёдоровна"));
		assert.ok(decoded1251.text.includes("Соловьёв-Седой Пётр Семёнович"));

		const decoded866 = decodeSourceBuffer(encodeSingleByte(sampleRu, "ibm866"));
		assert.equal(decoded866.encoding, "ibm866");
		assert.equal(decoded866.replacementCharCount, 0);
		assert.ok(decoded866.text.includes("Алёна Фёдоровна"));
		assert.ok(decoded866.text.includes("Семёнович"));

		// IDENT JSON parser preserves «Ё» and hyphenated surnames + exact integer kopecks
		const parsedJson = IdentJsonParser.parse({
			version: "IDENT-v1",
			patients: [
				{ id: "P-1", fio: "Салтыкова-Щедрина Алёна Фёдоровна", phone: "8 (916) 111-22-33", balance: "0,10" },
			],
			pricelist: [
				{ id: "S-1", code: "A16.07.002.001", title: "Восстановление зуба", price: "4 500,20", costPrice: "1 200,05" },
			],
		});
		assert.equal(parsedJson.patients[0]?.fullName, "Салтыкова-Щедрина Алёна Фёдоровна");
		assert.equal(parsedJson.patients[0]?.balanceKopecks, 10);
		assert.equal(parsedJson.priceList[0]?.priceKopecks, 450020);
		assert.equal(parsedJson.priceList[0]?.costKopecks, 120005);
	});

	test("Scenario 2 (IDENT v2 custom columns): DopSum/BonusBal detection gap probe + strict BigInt kopecks (0.1 + 0.2 === 0.3)", () => {
		// Document honestly whether ident.ts recognizes clinic-custom DopSum/BonusBal columns without LLM
		const customMatch = matchVendorProfile(
			["ID_Patients", "FullName", "DopSum", "BonusBal"],
			"Patients_v2",
		);
		assert.equal(customMatch.profile?.code, "ident");
		const hasDopSumRule = Boolean(
			customMatch.profile?.rules.patient?.some((r) =>
				r.columns.some((c) => c.toLowerCase() === "dopsum" || c.toLowerCase() === "bonusbal"),
			),
		);
		// Record real fact: custom columns DopSum / BonusBal are NOT in static ident.ts rules (handled by Zero-PII LLM / quiz)
		assert.equal(
			hasDopSumRule,
			false,
			"If DopSum/BonusBal were added to ident.ts, update this regression assertion and 08Z MIG-GAP-6!",
		);

		// Exact BigInt arithmetic: 0.1 + 0.2 === 0.3 (10 + 20 === 30 kopecks), null/0 vs negative debt vs unreadable cell
		const rows = [
			["0.10"],
			["0.20"],
			["0,00"],
			[""],
			["-150.55"],
		];
		const total = sourceMoneyTotalFromRows(rows, 0);
		assert.equal(total.totalKopecks, -15025);
		assert.equal(total.unreadableCells, 0);
		assert.equal(total.parsedCells, 4);

		const acc = new StreamingSourceMoneyAccumulator("DopSum");
		acc.addBatch(["DopSum"], [["0.1"], ["0.2"]]);
		const streamed = acc.finalize();
		assert.equal(streamed.totalKopecks, 30n);
		assert.equal(streamed.meta.sourceMoneyTotalKopecks, "30");

		// Unreadable non-empty cell must fail-closed to null (never silently coerce to 0)
		const poisoned = sourceMoneyTotalFromRows([["100.00"], ["бонусами"]], 0);
		assert.equal(poisoned.totalKopecks, null);
		assert.equal(poisoned.unreadableCells, 1);
	});

	test("Scenario 3 (PG18 Fiscalization + Delta Cutover Idempotency + 0-kopeck Reconciliation Act)", async () => {
		const resolver = await MigrationLinkResolver.create(ORG_ID, "ident");
		const initRun = await createWritableRun("ident_v2_initial", "initial");

		const patRows = [
			["IDENT-P1", "Аксёнова Дарья Фёдоровна", "+79160001101", "1992-03-14"],
			["IDENT-P2", "Салтыков-Щедрин Лев", "+79160001102", "1985-11-02"],
		];
		const patStage = await stageRows({
			runId: initRun.id,
			organizationId: ORG_ID,
			sourceTable: "Patients",
			entityKind: "patient",
			columns: ["ID_Patients", "FullName", "MobilePhone", "BirthDay"],
			rows: patRows,
			firstRowNumber: 2,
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
		});
		const patOut = await loadPatients({
			runId: initRun.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "IDENT v2",
			rows: patStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(patOut.created, 2);

		const srvStage = await stageRows({
			runId: initRun.id,
			organizationId: ORG_ID,
			sourceTable: "Services",
			entityKind: "service",
			columns: ["ID_Services", "Code804n", "ServiceName", "Price", "SalaryPrice"],
			rows: [["IDENT-S1", "A16.07.002.001", "Восстановление зуба пломбой", "5000.00", "3500.00"]],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "service",
				values: {
					externalId: r[0],
					code: r[1],
					name: r[2],
					priceKopecks: 500000,
					salaryPriceKopecks: 350000,
					category: "терапия",
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `srv:${String(tr.values.externalId ?? "")}`,
		});
		const srvOut = await loadServices({
			runId: initRun.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "IDENT v2",
			rows: srvStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(srvOut.created, 1);

		// Verify loadServices persists SalaryPrice into service_catalog_items.salary_price_kopecks
		const [loadedSrv] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					code: serviceCatalogItems.code,
					basePriceKopecks: serviceCatalogItems.basePriceKopecks,
					salaryPriceKopecks: serviceCatalogItems.salaryPriceKopecks,
				})
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_ID)),
		);
		assert.equal(loadedSrv?.basePriceKopecks, 500000n);
		assert.equal(loadedSrv?.salaryPriceKopecks, 350000n);

		// Payments with exact kopecks (10 + 20 = 30 kopecks advance + 150005 kopecks advance + 450050 payment + 25019 debt)
		const payPayloads = [
			{
				ext: "IDENT-PAY-1",
				pat: "IDENT-P1",
				kind: "payment",
				amountKop: 450050,
				signedKop: 450050,
				raw: "4500.50",
				date: "2026-09-10",
			},
			{
				ext: "IDENT-ADV-1",
				pat: "IDENT-P1",
				kind: "opening_advance",
				amountKop: 10,
				signedKop: 10,
				raw: "0.10",
				date: "2026-09-11",
			},
			{
				ext: "IDENT-ADV-2",
				pat: "IDENT-P2",
				kind: "opening_advance",
				amountKop: 20,
				signedKop: 20,
				raw: "0.20",
				date: "2026-09-11",
			},
			{
				ext: "IDENT-DEBT-1",
				pat: "IDENT-P2",
				kind: "opening_debt",
				amountKop: 25019,
				signedKop: 25019,
				raw: "250.19",
				date: "2026-09-12",
			},
		];
		const payStage = await stageRows({
			runId: initRun.id,
			organizationId: ORG_ID,
			sourceTable: "Payments",
			entityKind: "payment",
			columns: ["ID_Payments", "ID_Patients", "PaySum", "PaidDate"],
			rows: payPayloads.map((p) => [p.ext, p.pat, p.raw, p.date]),
			firstRowNumber: 2,
			transform: (r) => {
				const spec = payPayloads.find((p) => p.ext === r[0])!;
				return {
					entityKind: "payment",
					values: {
						externalId: spec.ext,
						patientRef: spec.pat,
						amountKopecks: spec.amountKop,
						signedAmountKopecks: spec.signedKop,
						paymentKind: spec.kind,
						method: "card",
						paidAt: spec.date,
						...(spec.kind === "opening_advance"
							? { legacyFiscalDocNumber: `FD-${spec.ext}`, legacyFiscalReceiptDate: spec.date }
							: {}),
					},
					lineage: [],
					issues: [],
					confidence: 1,
				};
			},
			naturalKeyOf: (tr) => `pay:${String(tr.values.externalId ?? "")}`,
		});
		const payOut = await loadPayments({
			runId: initRun.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "IDENT v2",
			rows: payStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(payOut.created, 4);
		assert.equal(payOut.failed, 0);

		// Fiscal invariant: every migrated opening_advance MUST have legacyAdvanceAlreadyFiscalized = true
		const advRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					amountKopecks: payments.amountKopecks,
					legacyAdvanceAlreadyFiscalized: payments.legacyAdvanceAlreadyFiscalized,
					legacyAdvanceRemainingKopecks: payments.legacyAdvanceRemainingKopecks,
					legacyFiscalDocNumber: payments.legacyFiscalDocNumber,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.legacyAdvanceAlreadyFiscalized, true),
					),
				),
		);
		assert.equal(advRows.length, 2);
		const advSumKop = advRows.reduce((acc, r) => acc + (r.amountKopecks ?? 0n), 0n);
		assert.equal(advSumKop, 30n, "0.10 + 0.20 must equal exactly 30 kopecks (BIGINT)");
		assert.ok(advRows.every((r) => r.legacyFiscalDocNumber !== null));
		assert.ok(advRows.every((r) => r.legacyAdvanceRemainingKopecks === r.amountKopecks));

		// Reconciliation Act: 0 kopecks delta across payments, advances, and debts
		const recon = await reconcileRun({
			runId: initRun.id,
			organizationId: ORG_ID,
			sourceRowsParsed: patStage.rows.length + srvStage.rows.length + payStage.rows.length,
			sourceMoneyTotalKopecks: 450050 + 10 + 20, // 450080 (excluding opening_debt invoice)
			dryRun: false,
		});
		assert.equal(recon.balanced, true, JSON.stringify(recon.checks));
		assert.equal(recon.actualDbPaymentsSumKopecks, "450080");
		assert.equal(recon.loadedAdvancesKopecks, "30");
		assert.equal(recon.loadedDebtsKopecks, "25019");

		// Re-run deltaCutover on IDENTICAL rows -> 0 duplicates, 0 extra patients/payments!
		const deltaRun = await createWritableRun("ident_v2_delta_rerun", "delta_cutover");
		const deltaPatStage = await stageRows({
			runId: deltaRun.id,
			organizationId: ORG_ID,
			sourceTable: "Patients",
			entityKind: "patient",
			columns: ["ID_Patients", "FullName", "MobilePhone", "BirthDay"],
			rows: patRows,
			firstRowNumber: 2,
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
		});
		const deltaPatOut = await loadPatients({
			runId: deltaRun.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "IDENT v2",
			rows: deltaPatStage.rows,
			dryRun: false,
			syncMode: "delta_cutover",
			resolver,
		});
		assert.equal(deltaPatOut.created, 0);
		assert.equal(deltaPatOut.duplicates, 2);

		const deltaPayStage = await stageRows({
			runId: deltaRun.id,
			organizationId: ORG_ID,
			sourceTable: "Payments",
			entityKind: "payment",
			columns: ["ID_Payments", "ID_Patients", "PaySum", "PaidDate"],
			rows: payPayloads.map((p) => [p.ext, p.pat, p.raw, p.date]),
			firstRowNumber: 2,
			transform: (r) => {
				const spec = payPayloads.find((p) => p.ext === r[0])!;
				return {
					entityKind: "payment",
					values: {
						externalId: spec.ext,
						patientRef: spec.pat,
						amountKopecks: spec.amountKop,
						signedAmountKopecks: spec.signedKop,
						paymentKind: spec.kind,
						method: "card",
						paidAt: spec.date,
					},
					lineage: [],
					issues: [],
					confidence: 1,
				};
			},
			naturalKeyOf: (tr) => `pay:${String(tr.values.externalId ?? "")}`,
		});
		const deltaPayOut = await loadPayments({
			runId: deltaRun.id,
			organizationId: ORG_ID,
			sourceSystem: "ident",
			sourceName: "IDENT v2",
			rows: deltaPayStage.rows,
			dryRun: false,
			syncMode: "delta_cutover",
			resolver,
		});
		assert.equal(deltaPayOut.created, 0);
		assert.equal(deltaPayOut.duplicates, 4);

		const [patCount, payCount, invCount] = await withTenantReadCtx(ORG_ID, async (tx) => {
			const p = await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID));
			const py = await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID));
			const inv = await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID));
			return [p.length, py.length, inv.length] as const;
		});
		assert.equal(patCount, 2, "Delta cutover re-run must create 0 duplicate patients");
		assert.equal(payCount, 3, "Delta cutover re-run must create 0 duplicate payments");
		assert.equal(invCount, 1, "Delta cutover re-run must create 0 duplicate opening debt invoices");

		// Keep explicit non-unused reference to withTenantWriteCtx
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			const existing = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_ID));
			assert.equal(existing.length, 1);
		});
	});
});
