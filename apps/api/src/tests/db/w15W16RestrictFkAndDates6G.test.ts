import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { pool, requireDatabaseUrl } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	egiszLogs,
	inventorySupplierInvoiceItems,
	inventorySupplierInvoices,
	invoiceItems,
	organizations,
	outpatientVerifications,
	patientBonusBalances,
	patientDrugAllergies,
	patientInvoices,
	patients,
	paymentFiscalLineAllocations,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import {
	addKopecks,
	allocateHamiltonBigInt,
	formatBigIntForJson,
	formatKopecksDecimalString,
	MoneyBigIntError,
	serializeBigIntsForJson,
	subKopecks,
	sumKopecksBigInt,
	toBigIntKopecks,
	toNullableBigIntKopecks,
} from "../../lib/moneyBigint.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

const REPO_ROOT = path.resolve(process.cwd(), "..", "..").endsWith("dental-crm")
	? path.resolve(process.cwd(), "..", "..")
	: path.resolve(process.cwd());

const ORG_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 1);
const CLINIC_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 2);
const DOCTOR_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 3);
const PATIENT_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 10);
const VISIT_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 20);
const INVOICE_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 30);
const INVOICE_ITEM_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 31);
const PAYMENT_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 40);
const ALLOC_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 41);
const VERIF_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 50);
const EGISZ_LOG_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 51);
const ALLERGY_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 52);
const BONUS_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 53);
const SUPPLIER_INV_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 60);
const SUPPLIER_ITEM_ID = fixtureUuid("w15W16RestrictFkAndDates6G", 61);

const PROTECTED_W15_TABLES = [
	"clinic_tax_profiles",
	"payment_fiscal_line_allocations",
	"fiscal_saga_attempts",
	"branch_offline_leases",
	"branch_deposit_escrow_reserves",
	"fleet_upgrade_events",
	"outpatient_templates",
	"outpatient_verifications",
	"egisz_logs",
	"egisz_outbox",
	"fiscal_receipt_queue",
	"advance_deposit_taggings",
	"payroll_clawback_adjustments",
	"invoice_items",
	"visit_examination_photo_links",
	"patient_photo_protocols",
	"document_templates",
	"document_signatures",
	"electronic_prescriptions",
	"electronic_prescription_items",
	"patient_bonus_balances",
	"bonus_transactions",
	"patient_referral_codes",
	"gift_certificates",
	"patient_relationships",
	"inventory_supplier_invoice_items",
	"patient_drug_allergies",
] as const;

const W16_DATE_COLUMNS: ReadonlyArray<readonly [string, string]> = [
	["agent_scheduled_tasks", "spent_today_date"],
	["bank_statement_transactions", "document_date"],
	["bank_statements", "period_start"],
	["bank_statements", "period_end"],
	["dms_billing_registries", "period_start"],
	["dms_billing_registries", "period_end"],
	["dms_billing_registries", "reconciliation_act_date"],
	["dms_guarantee_letters", "issue_date"],
	["dms_guarantee_letters", "patient_birth_date"],
	["dms_guarantee_letters", "valid_from"],
	["dms_guarantee_letters", "valid_until"],
	["dms_registry_items", "service_date"],
	["doctor_shift_rosters", "date_iso"],
	["electronic_prescriptions", "patient_birth_date"],
	["imaging_studies", "dicom_birth_date"],
	["imaging_studies", "study_date"],
	["implant_osseointegration_checkpoints", "due_date"],
	["inventory_supplier_invoice_items", "expiration_date"],
	["inventory_supplier_invoices", "invoice_date"],
	["mdlp_items", "expiration_date"],
	["organizations", "medical_license_issued_at"],
	["ortho_course_milestones", "due_date"],
	["patient_implant_installations", "expiration_date"],
	["patient_implant_passports", "expected_loading_date"],
	["patient_implant_passports", "expiry_date"],
	["patients", "birth_date"],
	["payments", "payer_birth_date"],
	["portal_budget_tokens", "patient_birth_date"],
	["rebooking_conversion_rules", "appointment_date"],
	["treatment_plans", "curator_next_contact_date"],
];

function extractPgCode(error: unknown): string | undefined {
	if (!error || typeof error !== "object") return undefined;
	const direct = Reflect.get(error, "code");
	if (typeof direct === "string") return direct;
	const cause = Reflect.get(error, "cause");
	if (cause && typeof cause === "object") {
		const nested = Reflect.get(cause, "code");
		if (typeof nested === "string") return nested;
	}
	return undefined;
}

describe("Waves W15 & W16 — RESTRICT FKs (0341), DATE/TIMESTAMPTZ (0342), moneyBigint & PG18 6G Suite", () => {
	before(async () => {
		requireDatabaseUrl();
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "W15/W16 Test Clinic",
					loginId: `w15w16-${ORG_ID.slice(0, 8)}`,
					medicalLicenseIssuedAt: "2024-04-15",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "W15/W16 Branch",
					timezone: "Asia/Kamchatka",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Тестовый",
					role: "doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Рестрикт Тестович",
					birthDate: "1990-05-15",
					phone: "+79005551516",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "signed",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientInvoices)
				.values({
					id: INVOICE_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					totalPriceKopecks: 150_000n,
					status: "paid",
				})
				.onConflictDoNothing();
			await tx
				.insert(invoiceItems)
				.values({
					id: INVOICE_ITEM_ID,
					organizationId: ORG_ID,
					invoiceId: INVOICE_ID,
					name: "Профессиональная гигиена",
					unitPriceKopecks: 150_000n,
					totalPriceKopecks: 150_000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(payments)
				.values({
					id: PAYMENT_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					invoiceId: INVOICE_ID,
					amountKopecks: 150_000n,
					method: "card",
					status: "paid",
					fiscalReceiptIssuedAt: "2026-12-09T12:30:00.000Z",
					payerBirthDate: "1985-03-20",
				})
				.onConflictDoNothing();
			await tx
				.insert(paymentFiscalLineAllocations)
				.values({
					id: ALLOC_ID,
					organizationId: ORG_ID,
					paymentId: PAYMENT_ID,
					invoiceId: INVOICE_ID,
					invoiceItemId: INVOICE_ITEM_ID,
					receiptRole: "sell",
					itemName: "Профессиональная гигиена",
					vatRate: "vat_none",
					unitPriceKopecks: 150_000n,
					lineGrossKopecks: 150_000n,
					lineNetKopecks: 150_000n,
					cardKopecks: 150_000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(outpatientVerifications)
				.values({
					id: VERIF_ID,
					organizationId: ORG_ID,
					visitId: VISIT_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					status: "approved",
					editableDeadline: new Date("2026-12-31T23:59:59.000Z"),
				})
				.onConflictDoNothing();
			await tx
				.insert(egiszLogs)
				.values({
					id: EGISZ_LOG_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					status: "Sent",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientDrugAllergies)
				.values({
					id: ALLERGY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					allergenGroup: "penicillins",
					reactionSeverity: "severe",
					clinicalManifestations: "Urticaria",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientBonusBalances)
				.values({
					id: BONUS_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					activePoints: "250.00",
				})
				.onConflictDoNothing();
			await tx
				.insert(inventorySupplierInvoices)
				.values({
					id: SUPPLIER_INV_ID,
					organizationId: ORG_ID,
					invoiceNumber: "SUP-W15-001",
					supplierName: "МедСнаб Тест",
					invoiceDate: "2026-12-01",
					totalAmountKopecks: 500_000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(inventorySupplierInvoiceItems)
				.values({
					id: SUPPLIER_ITEM_ID,
					invoiceId: SUPPLIER_INV_ID,
					itemName: "Композит Filtek",
					unitPriceKopecks: 500_000n,
					lineTotalKopecks: 500_000n,
					expirationDate: "2028-06-30",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Live PG18 catalog has 0 ON DELETE CASCADE constraints across all 27 protected financial/clinical tables", async () => {
		const res = await pool.query<{
			table_name: string;
			conname: string;
			confdeltype: string;
		}>(
			`SELECT conrelid::regclass::text AS table_name, conname, confdeltype
			 FROM pg_constraint
			 WHERE contype = 'f'
			   AND confdeltype = 'c'
			   AND conrelid::regclass::text = ANY($1)
			 ORDER BY table_name, conname`,
			[[...PROTECTED_W15_TABLES]],
		);
		assert.deepEqual(
			res.rows,
			[],
			`Expected 0 CASCADE FKs on protected tables, found: ${JSON.stringify(res.rows)}`,
		);

		// Verify RESTRICT ('r') actually replaced CASCADE on key fiscal & clinical constraints
		const restrictRes = await pool.query<{
			table_name: string;
			conname: string;
			confdeltype: string;
		}>(
			`SELECT conrelid::regclass::text AS table_name, conname, confdeltype
			 FROM pg_constraint
			 WHERE contype = 'f'
			   AND confdeltype = 'r'
			   AND conrelid::regclass::text = ANY($1)`,
			[[...PROTECTED_W15_TABLES]],
		);
		assert.ok(
			restrictRes.rows.length >= 25,
			`Expected >= 25 RESTRICT FKs on protected tables, got ${restrictRes.rows.length}`,
		);
	});

	test("2. Physical DELETE of patient/visit/invoice/payment/supplier_invoice with children fails with PG 23503/23001 and preserves trail", async () => {
		const assertDeleteBlockedFk = async (
			label: string,
			fn: () => Promise<unknown>,
			expectedCodes: readonly string[] = ["23503", "23001"],
		): Promise<string> => {
			let capturedCode = "";
			await assert.rejects(
				fn,
				(err: unknown) => {
					const code = extractPgCode(err);
					assert.ok(
						code !== undefined && expectedCodes.includes(code),
						`${label}: expected PG FK/RESTRICT violation (${expectedCodes.join("|")}), got ${String(code)} (${String(err)})`,
					);
					capturedCode = code;
					return true;
				},
				`${label}: DELETE must be rejected by FK/RESTRICT constraint`,
			);
			return capturedCode;
		};

		// 2a. Patient with payments + EMR verifications + EGISZ logs + allergies + bonuses
		// PG18 checks ON DELETE RESTRICT (23001) before ON DELETE NO ACTION (23503)
		await assertDeleteBlockedFk("DELETE patient", () =>
			withTenantWriteCtx(ORG_ID, (tx) =>
				tx.delete(patients).where(eq(patients.id, PATIENT_ID)),
			),
		);

		// 2a-bis. Separate patient with ONLY a payment (NO ACTION FK) specifically proves PG 23503
		const payOnlyPatientId = fixtureUuid("w15W16RestrictFkAndDates6G", 91);
		const payOnlyPaymentId = fixtureUuid("w15W16RestrictFkAndDates6G", 92);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: payOnlyPatientId,
					organizationId: ORG_ID,
					fullName: "Пациент Только Платёж",
					birthDate: "1992-07-04",
				})
				.onConflictDoNothing();
			await tx
				.insert(payments)
				.values({
					id: payOnlyPaymentId,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: payOnlyPatientId,
					amountKopecks: 50_000n,
					method: "cash",
					status: "paid",
				})
				.onConflictDoNothing();
		});
		const code23503 = await assertDeleteBlockedFk(
			"DELETE patient with payment (23503)",
			() =>
				withTenantWriteCtx(ORG_ID, (tx) =>
					tx.delete(patients).where(eq(patients.id, payOnlyPatientId)),
				),
			["23503"],
		);
		assert.equal(code23503, "23503");

		// 2b. Visit with outpatient_verifications + egisz_logs (RESTRICT -> 23001/23503)
		await assertDeleteBlockedFk("DELETE visit", () =>
			withTenantWriteCtx(ORG_ID, (tx) =>
				tx.delete(visits).where(eq(visits.id, VISIT_ID)),
			),
		);

		// 2c. Payment with payment_fiscal_line_allocations (RESTRICT -> 23001/23503)
		await assertDeleteBlockedFk("DELETE payment", () =>
			withTenantWriteCtx(ORG_ID, (tx) =>
				tx.delete(payments).where(eq(payments.id, PAYMENT_ID)),
			),
		);

		// 2d. Patient invoice with invoice_items (RESTRICT -> 23001/23503)
		await assertDeleteBlockedFk("DELETE patient_invoice", () =>
			withTenantWriteCtx(ORG_ID, (tx) =>
				tx.delete(patientInvoices).where(eq(patientInvoices.id, INVOICE_ID)),
			),
		);

		// 2e. Supplier invoice with inventory_supplier_invoice_items (RESTRICT -> 23001/23503)
		await assertDeleteBlockedFk("DELETE inventory_supplier_invoice", () =>
			withTenantWriteCtx(ORG_ID, (tx) =>
				tx
					.delete(inventorySupplierInvoices)
					.where(eq(inventorySupplierInvoices.id, SUPPLIER_INV_ID)),
			),
		);

		// Confirm every protected child row survived untouched
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [alloc] = await tx
				.select({ id: paymentFiscalLineAllocations.id })
				.from(paymentFiscalLineAllocations)
				.where(eq(paymentFiscalLineAllocations.id, ALLOC_ID));
			const [verif] = await tx
				.select({ id: outpatientVerifications.id })
				.from(outpatientVerifications)
				.where(eq(outpatientVerifications.id, VERIF_ID));
			const [egisz] = await tx
				.select({ id: egiszLogs.id })
				.from(egiszLogs)
				.where(eq(egiszLogs.id, EGISZ_LOG_ID));
			const [allergy] = await tx
				.select({ id: patientDrugAllergies.id })
				.from(patientDrugAllergies)
				.where(eq(patientDrugAllergies.id, ALLERGY_ID));
			const [invItem] = await tx
				.select({ id: invoiceItems.id })
				.from(invoiceItems)
				.where(eq(invoiceItems.id, INVOICE_ITEM_ID));
			assert.equal(alloc?.id, ALLOC_ID);
			assert.equal(verif?.id, VERIF_ID);
			assert.equal(egisz?.id, EGISZ_LOG_ID);
			assert.equal(allergy?.id, ALLERGY_ID);
			assert.equal(invItem?.id, INVOICE_ITEM_ID);
		});
	});

	test("3. Live PG18 W16 column types: 30 native DATE + 1 TIMESTAMPTZ, views intact, birthDate TZ-invariant", async () => {
		const res = await pool.query<{
			table_name: string;
			column_name: string;
			data_type: string;
		}>(
			`SELECT table_name, column_name, data_type
			 FROM information_schema.columns
			 WHERE table_schema = 'public'
			   AND (table_name, column_name) IN (
			     SELECT t, c FROM unnest($1::text[], $2::text[]) AS u(t, c)
			   )`,
			[
				[...W16_DATE_COLUMNS.map(([t]) => t), "payments"],
				[...W16_DATE_COLUMNS.map(([, c]) => c), "fiscal_receipt_issued_at"],
			],
		);
		const typeByKey = new Map(
			res.rows.map((r) => [`${r.table_name}.${r.column_name}`, r.data_type]),
		);

		for (const [tbl, col] of W16_DATE_COLUMNS) {
			assert.equal(
				typeByKey.get(`${tbl}.${col}`),
				"date",
				`Expected ${tbl}.${col} to be native PG DATE`,
			);
		}
		assert.equal(
			typeByKey.get("payments.fiscal_receipt_issued_at"),
			"timestamp with time zone",
			"Expected payments.fiscal_receipt_issued_at to be TIMESTAMPTZ",
		);

		// Dependent views recreated & queryable
		const viewRes = await pool.query<{ viewname: string }>(
			`SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname IN ('doctor_shifts', 'radiology_studies') ORDER BY viewname`,
		);
		assert.deepEqual(
			viewRes.rows.map((r) => r.viewname),
			["doctor_shifts", "radiology_studies"],
		);

		// birth_date stays strictly '1990-05-15' under America/New_York and Asia/Kamchatka session timezones!
		for (const sessionTz of ["America/New_York", "UTC", "Asia/Kamchatka"]) {
			const birthStr = await withTenantReadCtx(ORG_ID, async (tx) => {
				await tx.execute(sql`SELECT set_config('TimeZone', ${sessionTz}, true)`);
				const [row] = await tx
					.select({ birthDate: patients.birthDate })
					.from(patients)
					.where(eq(patients.id, PATIENT_ID));
				return row?.birthDate ?? null;
			});
			assert.equal(
				birthStr,
				"1990-05-15",
				`birth_date shifted under session TZ=${sessionTz}`,
			);
		}

		// Native PG DATE rejects impossible calendar dates like '2026-02-31' with 22008
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_ID, (tx) =>
					tx
						.update(patients)
						.set({ birthDate: "2026-02-31" })
						.where(eq(patients.id, PATIENT_ID)),
				),
			(err: unknown) => {
				const code = extractPgCode(err);
				assert.ok(
					code === "22008" || code === "22007",
					`Expected PG date error 22008/22007 for 2026-02-31, got ${String(code)}`,
				);
				return true;
			},
		);

		// GIN search expression using dente_date_iso_immutable works cleanly
		const searchHit = await withTenantReadCtx(ORG_ID, async (tx) => {
			const r = await tx.execute<{ id: string }>(sql`
				SELECT id::text AS id
				FROM patients
				WHERE organization_id = ${ORG_ID}::uuid
				  AND coalesce(public.dente_date_iso_immutable(birth_date), '') ILIKE '%1990-05-15%'
			`);
			return r.rows;
		});
		assert.equal(searchHit.length, 1);
		assert.equal(searchHit[0]?.id, PATIENT_ID);
	});

	test("4. DDL 0341 and 0342 are 100% idempotent when re-executed inside rolled-back PG18 transactions", async () => {
		const sql0341 = readFileSync(
			path.join(REPO_ROOT, "apps/api/drizzle/0341_restrict_fk_finance_clinical.sql"),
			"utf8",
		);
		const sql0342 = readFileSync(
			path.join(REPO_ROOT, "apps/api/drizzle/0342_normalize_text_dates_and_tz.sql"),
			"utf8",
		);

		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(sql0341);
			await client.query(sql0342);
			const check = await client.query<{ still_text: number }>(
				`SELECT count(*)::int AS still_text
				 FROM information_schema.columns
				 WHERE table_schema = 'public'
				   AND table_name = 'patients'
				   AND column_name = 'birth_date'
				   AND data_type = 'text'`,
			);
			assert.equal(check.rows[0]?.still_text, 0, "patients.birth_date must remain DATE after re-running 0342");
			await client.query("ROLLBACK");
		} finally {
			client.release();
		}
	});

	test("5. moneyBigint.ts pure BigInt arithmetic, >MAX_SAFE_INTEGER precision, Hamilton allocator & zero BigInt.prototype.toJSON", () => {
		// Ensure BigInt.prototype.toJSON was NOT monkey-patched!
		assert.equal(
			Reflect.get(BigInt.prototype, "toJSON"),
			undefined,
			"BigInt.prototype.toJSON must never be monkey-patched",
		);

		// Above Number.MAX_SAFE_INTEGER (9_007_199_254_740_991) without 1-kopeck drift
		const hugeA = toBigIntKopecks("9007199254740999");
		const hugeB = toBigIntKopecks(1_000_000);
		assert.equal(addKopecks(hugeA, hugeB), 9_007_199_255_740_999n);
		assert.equal(subKopecks(hugeA, 9n), 9_007_199_254_740_990n);
		assert.equal(formatBigIntForJson(hugeA), "9007199254740999");
		assert.equal(
			formatKopecksDecimalString(hugeA),
			"90071992547409.99",
		);
		assert.equal(formatKopecksDecimalString(-500_005n), "-5000.05");
		assert.equal(formatKopecksDecimalString(0n), "0.00");
		assert.equal(formatKopecksDecimalString(5n), "0.05");

		// Reject floats, NaN, unsafe numbers, malformed strings
		assert.throws(() => toBigIntKopecks(12.34), MoneyBigIntError);
		assert.throws(() => toBigIntKopecks(Number.NaN), MoneyBigIntError);
		assert.throws(() => toBigIntKopecks(Number.MAX_SAFE_INTEGER + 2), MoneyBigIntError);
		assert.throws(() => toBigIntKopecks("12.50"), MoneyBigIntError);
		assert.throws(() => toBigIntKopecks(""), MoneyBigIntError);
		assert.equal(toNullableBigIntKopecks(""), null);
		assert.equal(toNullableBigIntKopecks(null), null);

		// Deep DTO serialization works with JSON.stringify
		const dto = serializeBigIntsForJson({
			totalKopecks: hugeA,
			refundKopecks: -500_000n,
			items: [{ lineNetKopecks: 0n }],
		});
		const serialized = JSON.stringify(dto);
		assert.equal(
			serialized,
			'{"totalKopecks":"9007199254740999","refundKopecks":"-500000","items":[{"lineNetKopecks":"0"}]}',
		);

		// Hamilton allocator: 100n across [1n, 1n, 1n] => [34n, 33n, 33n] (exact sum = 100n)
		const split3 = allocateHamiltonBigInt(100n, [1n, 1n, 1n]);
		assert.deepEqual(split3, [34n, 33n, 33n]);
		assert.equal(sumKopecksBigInt(split3), 100n);

		// Huge refund split across unequal weights: exact sum preserved
		const hugeRefund = -9_007_199_254_740_999n;
		const refundSplit = allocateHamiltonBigInt(hugeRefund, [17n, 29n, 54n]);
		assert.equal(sumKopecksBigInt(refundSplit), hugeRefund);
		assert.ok(refundSplit.every((v) => v <= 0n));
	});
});
