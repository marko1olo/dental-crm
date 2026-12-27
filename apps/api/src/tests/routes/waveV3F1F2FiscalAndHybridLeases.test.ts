import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	allocateMixedReceiptBigInt,
	allocateMonotonicRefundByItemsBigInt,
	computeKnd1151156MedicalBaseFromAllocations,
	type HamiltonItemInputBigInt,
} from "@dental/shared";
import { dbRaw } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	branchDepositEscrowReserves,
	branchOfflineLeases,
	clinicTaxProfiles,
	clinics,
	familyGroups,
	fiscalSagaAttempts,
	fleetUpgradeEvents,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	paymentFiscalLineAllocations,
	payments,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerHealthRoutes } from "../../routes/health.js";
import {
	createDefaultLanFiscalSagaTransport,
	registerV3F1F2FiscalAndFleetRoutes,
} from "../../routes/fiscal/v3F1F2FiscalAndFleetRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { buildAndPersistMixedPaymentFiscalPayloadInTx } from "../../services/fiscal/invoiceMixedFiscalBuilder.js";
import {
	executePaymentFiscalSaga,
	issueCorrectionReceiptForSaga,
	probeUnknownFiscalSaga,
	type FiscalSagaTransport,
} from "../../services/fiscal/paymentFiscalSagaService.js";
import { ResourceLeaseArbitrator } from "../../services/fiscal/resourceGovernorService.js";
import {
	assertValidBranchLeaseSignature,
	HybridBranchLeaseError,
	verifyBranchLeaseSignature,
} from "../../services/fiscal/hybridBranchLeaseService.js";
import { resolveClinicTaxProfile } from "../../services/fiscal/taxProfileResolver.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

function makeUuidV7(): string {
	const ms = BigInt(Date.now());
	const bytes = randomBytes(16);
	bytes[0] = Number((ms >> 40n) & 0xffn);
	bytes[1] = Number((ms >> 32n) & 0xffn);
	bytes[2] = Number((ms >> 24n) & 0xffn);
	bytes[3] = Number((ms >> 16n) & 0xffn);
	bytes[4] = Number((ms >> 8n) & 0xffn);
	bytes[5] = Number(ms & 0xffn);
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function extractPgErrorCode(err: unknown): unknown {
	if (!err || typeof err !== "object") return undefined;
	const direct = Reflect.get(err, "code");
	if (typeof direct === "string") return direct;
	const cause = Reflect.get(err, "cause");
	if (cause && typeof cause === "object") {
		return Reflect.get(cause, "code");
	}
	return undefined;
}

function readBoolField(row: unknown, field: string): boolean {
	if (!row || typeof row !== "object") return false;
	return Boolean(Reflect.get(row, field));
}

function parseJsonBody(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object body, received ${raw}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

const TEST_SECRET = "test-secret-wave-v3f1f2-synthetic-key-do-not-use-prod";

const ORG_A = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 1);
const ORG_B = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 2);
const CLINIC_A1 = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 11);
const CLINIC_A2 = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 12);
const USER_ADMIN_A = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 21);
const SESSION_A = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 22);
const PATIENT_A = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 31);
const FAMILY_GROUP_A = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 41);
const INVOICE_A = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 51);
const PAYMENT_A = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 61);
const INVOICE_ITEM_MED = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 71);
const INVOICE_ITEM_RETAIL = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 72);

describe("Horizon V3-F1/F2: Mixed VAT 2026, Hamilton-Hare BigInt, PaymentFiscalSaga, Branch Escrow Leases & PG18 RLS", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let adminTokenA = "";
	let needsRlsRoleSwitch = false;
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();
		clearInMemoryIdempotencyCache();

		const roleCheck = await dbRaw.execute(
			sql`SELECT (rolsuper OR rolbypassrls) AS needs_role_switch FROM pg_roles WHERE rolname = current_user`,
		);
		needsRlsRoleSwitch = readBoolField(roleCheck.rows[0], "needs_role_switch");

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника V3F1F2-А",
					inn: "7701000001",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values([
					{
						id: CLINIC_A1,
						organizationId: ORG_A,
						name: "Филиал Основной (ИНН 1)",
						legalInn: "7701000001",
						timezone: "Europe/Moscow",
					},
					{
						id: CLINIC_A2,
						organizationId: ORG_A,
						name: "Филиал Второй (ИНН 2)",
						legalInn: "7702000002",
						timezone: "Europe/Moscow",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_ADMIN_A,
					organizationId: ORG_A,
					fullName: "Админ Тестовый",
					role: "admin",
					passwordHash: "synthetic-hash-v3f1f2",
					currentSessionId: SESSION_A,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(familyGroups)
				.values({
					id: FAMILY_GROUP_A,
					organizationId: ORG_A,
					name: "Семья Тестовых",
					balance: "1000.00",
					balanceKopecks: 100_000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A,
					organizationId: ORG_A,
					familyGroupId: FAMILY_GROUP_A,
					fullName: "Тестов Михаил Сергеевич",
					birthDate: "1990-02-10",
					phone: "+79990001122",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientInvoices)
				.values({
					id: INVOICE_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					totalPriceKopecks: 550_000n,
					status: "issued",
				})
				.onConflictDoNothing();
			await tx
				.insert(invoiceItems)
				.values([
					{
						id: INVOICE_ITEM_MED,
						organizationId: ORG_A,
						invoiceId: INVOICE_A,
						name: "Удаление зуба сложное",
						quantity: "1.00",
						unitPriceKopecks: 500_000n,
						totalPriceKopecks: 500_000n,
						fiscalCategory: "medical_service",
						allowCheckDiscount: true,
						isMedicalTaxDeductible: true,
						taxDeductionCode: "01",
					},
					{
						id: INVOICE_ITEM_RETAIL,
						organizationId: ORG_A,
						invoiceId: INVOICE_A,
						name: "Зубная паста Marvis 85ml",
						quantity: "1.00",
						unitPriceKopecks: 50_000n,
						totalPriceKopecks: 50_000n,
						fiscalCategory: "retail_goods",
						allowCheckDiscount: true,
						isMedicalTaxDeductible: false,
						taxDeductionCode: null,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(payments)
				.values({
					id: PAYMENT_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					invoiceId: INVOICE_A,
					amountKopecks: 550_000n,
					method: "card",
					status: "paid",
					paidAt: new Date(),
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника V3F1F2-B",
					inn: "7709999999",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
		});

		clinicTokenA = signToken(
			{
				organizationId: ORG_A,
				clinicName: "Клиника V3F1F2-А",
				type: "clinic_session",
			},
			TEST_SECRET,
		);
		adminTokenA = signToken(
			{
				userId: USER_ADMIN_A,
				organizationId: ORG_A,
				role: "admin",
				sessionId: SESSION_A,
				type: "staff_session",
			},
			TEST_SECRET,
		);

		app = await createIdempotentTenantTestApp();
		registerHealthRoutes(app);
		registerV3F1F2FiscalAndFleetRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		process.env = originalEnv;
		resetAuthSecretCacheForTests();
		clearInMemoryIdempotencyCache();
	});

	it("1. PG18 FORCE RLS dente_rls_tester blocks cross-tenant reads & writes (42501) across all 6 tables of 0333-0334", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(clinicTaxProfiles).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				taxSystem: "usn_income",
				usnVatRegime: "usn_7",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_7",
				effectiveFrom: "2026-01-01",
			});

			await tx.insert(paymentFiscalLineAllocations).values({
				organizationId: ORG_A,
				paymentId: PAYMENT_A,
				invoiceId: INVOICE_A,
				invoiceItemId: INVOICE_ITEM_MED,
				receiptRole: "sell",
				itemName: "Удаление зуба сложное",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "01",
				vatRate: "vat_none",
				quantityMilli: 1000,
				unitPriceKopecks: 500_000n,
				lineGrossKopecks: 500_000n,
				lineNetKopecks: 500_000n,
				cardKopecks: 500_000n,
			});

			await tx.insert(fiscalSagaAttempts).values({
				organizationId: ORG_A,
				invoiceId: INVOICE_A,
				paymentId: PAYMENT_A,
				operationType: "sell",
				attemptEpoch: 1,
				externalRequestId: randomUUID(),
				idempotencyKey: makeUuidV7(),
				state: "FISCAL_CONFIRMED",
				receiptTotalKopecks: 550_000n,
				payloadSha256: "b".repeat(64),
			});

			const [leaseRow] = await tx
				.insert(branchOfflineLeases)
				.values({
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					deviceId: "pos-rls-probe",
					legalInn: "7701000001",
					leaseEpoch: 1,
					status: "active",
					expiresAt: new Date(Date.now() + 3600_000),
					ed25519KeyId: "k1",
					ed25519SignatureB64: "sig",
					payloadSha256: "c".repeat(64),
				})
				.returning();

			assert.ok(leaseRow);
			await tx.insert(branchDepositEscrowReserves).values({
				organizationId: ORG_A,
				leaseId: leaseRow.id,
				clinicId: CLINIC_A1,
				walletSourceType: "family_group",
				walletId: FAMILY_GROUP_A,
				sourceLegalInn: "7701000001",
				offlineSpendReserveKopecks: 10_000n,
			});

			await tx.insert(fleetUpgradeEvents).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				deviceId: "pos-rls-probe",
				targetVersion: "2.6.0",
				targetSlot: "slot_b",
				stage: "preflight_check",
			});

			// Clean up this synthetic lease so concurrency test starts with full 100,000 wallet balance
			await tx
				.update(branchDepositEscrowReserves)
				.set({ status: "released" })
				.where(eq(branchDepositEscrowReserves.leaseId, leaseRow.id));
		});

		const f1f2Tables = [
			"clinic_tax_profiles",
			"payment_fiscal_line_allocations",
			"fiscal_saga_attempts",
			"branch_offline_leases",
			"branch_deposit_escrow_reserves",
			"fleet_upgrade_events",
		] as const;

		// Positive control: ORG_A sees its own rows under tx-local non-superuser role
		const ownCount = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: f1f2Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				return (await tx.select().from(clinicTaxProfiles)).length;
			},
		);
		assert.ok(ownCount >= 1, "ORG_A must see its own clinic_tax_profiles row under tx-local FORCE RLS role");

		// Empty tenant context fails closed (DDL 0359 added NULLIF + InitPlan — returns 0 rows directly with no 22P02)
		const unscopedCount = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: f1f2Tables },
			async (tx) => (await tx.select().from(clinicTaxProfiles)).length,
		);
		assert.equal(unscopedCount, 0, "Empty tenant context must see 0 clinic_tax_profiles rows with no 22P02");

		const leakedCount = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: f1f2Tables },
			async (tx) => {
				const r1 = await tx.select().from(clinicTaxProfiles);
				const r2 = await tx.select().from(paymentFiscalLineAllocations);
				const r3 = await tx.select().from(fiscalSagaAttempts);
				const r4 = await tx.select().from(branchOfflineLeases);
				const r5 = await tx.select().from(branchDepositEscrowReserves);
				const r6 = await tx.select().from(fleetUpgradeEvents);
				return r1.length + r2.length + r3.length + r4.length + r5.length + r6.length;
			},
		);
		assert.equal(leakedCount, 0, "ORG_B under tx-local RLS role must see 0 rows of ORG_A");

		await assert.rejects(
			async () => {
				await withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["clinic_tax_profiles"],
						insertTables: ["clinic_tax_profiles"],
					},
					async (tx) => {
						await tx.insert(clinicTaxProfiles).values({
							organizationId: ORG_A,
							taxSystem: "osn",
							usnVatRegime: "standard_10_22",
							medicalVatExempt: true,
							retailDefaultVatRate: "vat_22",
							effectiveFrom: "2026-01-01",
						});
					},
				);
			},
			(err: unknown) => extractPgErrorCode(err) === "42501",
			"Cross-tenant insert under tx-local RLS role must fail with SQLSTATE 42501",
		);
	});

	it("2. Mixed VAT 2026 (5%/7%/22%) + 200-case BigInt Hamilton-Hare 0-kopeck invariants & KND 1151156 retail exclusion", async () => {
		// Deterministic pseudo-random PRNG (mulberry32) for repeatable 200-check stress
		let seed = 0x54455354;
		const nextInt = (min: number, max: number): number => {
			seed = (seed + 0x6d2b79f5) | 0;
			let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
			return min + Math.floor(u * (max - min + 1));
		};

		for (let i = 0; i < 200; i += 1) {
			const count = nextInt(2, 6);
			const items: HamiltonItemInputBigInt[] = [];
			let eligibleNet = 0n;
			let totalAfterLineDiscount = 0n;

			for (let j = 0; j < count; j += 1) {
				const unit = BigInt(nextInt(100, 150_000));
				const qty = nextInt(1, 5);
				const gross = unit * BigInt(qty);
				const lineDisc = BigInt(nextInt(0, Number(gross / 4n)));
				const afterLine = gross - lineDisc;
				const allowCheckDiscount = j === 0 ? true : nextInt(0, 1) === 1;
				const isRetail = j % 2 === 1;
				if (allowCheckDiscount) eligibleNet += afterLine;
				totalAfterLineDiscount += afterLine;

				items.push({
					lineId: `line-${i}-${j}`,
					name: isRetail ? `Ирригатор ${j}` : `Услуга ${j}`,
					fiscalCategory: isRetail ? "retail_goods" : "medical_service",
					paymentSubject: isRetail ? "commodity" : "service",
					tag1212: isRetail ? 1 : 4,
					vatRate: isRetail ? (i % 3 === 0 ? "vat_5" : i % 3 === 1 ? "vat_7" : "vat_22") : "vat_none",
					unitPriceKopecks: unit,
					quantity: qty,
					lineDiscountKopecks: lineDisc,
					allowCheckDiscount,
					isMedicalTaxDeductible: !isRetail,
					taxDeductionCode: !isRetail ? "01" : null,
				});
			}

			const globalDiscount =
				eligibleNet > 0n ? BigInt(nextInt(0, Number(eligibleNet / 5n))) : 0n;
			const afterDiscounts = totalAfterLineDiscount - globalDiscount;
			const loyaltyBonus =
				afterDiscounts > 0n ? BigInt(nextInt(0, Number(afterDiscounts / 6n))) : 0n;
			const totalNet = afterDiscounts - loyaltyBonus;

			const cash = totalNet / 5n;
			const card = totalNet / 3n;
			const sbp = totalNet / 4n;
			const adv = totalNet - cash - card - sbp;

			const res = allocateMixedReceiptBigInt({
				items,
				globalDiscountKopecks: globalDiscount,
				loyaltyBonusKopecks: loyaltyBonus,
				tenders: {
					cashKopecks: cash,
					cardKopecks: card,
					sbpKopecks: sbp,
					advanceKopecks: adv,
					creditKopecks: 0n,
				},
			});

			assert.equal(res.totalNetKopecks, totalNet, `Iter ${i}: totalNet mismatch`);

			let sumLines = 0n;
			let colCash = 0n;
			let colCard = 0n;
			let colSbp = 0n;
			let colAdv = 0n;
			for (const line of res.lines) {
				assert.equal(
					line.unitPriceKopecks * line.quantity,
					line.lineNetKopecks,
					`Iter ${i}: tag1079 * tag1023 != tag1043 on ${line.name}`,
				);
				const rowTenderSum =
					line.tenders.cashKopecks +
					line.tenders.cardKopecks +
					line.tenders.sbpKopecks +
					line.tenders.advanceKopecks +
					line.tenders.creditKopecks;
				assert.equal(rowTenderSum, line.lineNetKopecks, `Iter ${i}: row tender mismatch`);
				sumLines += BigInt(line.lineNetKopecks);
				colCash += BigInt(line.tenders.cashKopecks);
				colCard += BigInt(line.tenders.cardKopecks);
				colSbp += BigInt(line.tenders.sbpKopecks);
				colAdv += BigInt(line.tenders.advanceKopecks);
			}
			assert.equal(sumLines, totalNet);
			assert.equal(colCash, cash);
			assert.equal(colCard, card);
			assert.equal(colSbp, sbp);
			assert.equal(colAdv, adv);
		}

		// Verify TaxProfileResolver clinic override + HTTP mixed-receipt preview + KND 1151156 exclusion
		const profileRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/tax-profiles",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A1,
				taxSystem: "osn",
				usnVatRegime: "standard_10_22",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_22",
				effectiveFrom: "2026-02-01",
			},
		});
		assert.equal(profileRes.statusCode, 200);

		const resolved = await withTenantReadCtx(ORG_A, (tx) =>
			resolveClinicTaxProfile(tx, ORG_A, CLINIC_A1, "2026-06-01"),
		);
		assert.equal(resolved.usnVatRegime, "standard_10_22");
		assert.equal(resolved.retailDefaultVatRate, "vat_22");

		const previewResp = await app.inject({
			method: "POST",
			url: "/api/cashbox/mixed-receipt/preview",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A1,
				operationDate: "2026-06-01",
				globalDiscountKopecks: 1001,
				loyaltyBonusKopecks: 500,
				tenders: {
					cashKopecks: 100_000,
					cardKopecks: 448_499,
					sbpKopecks: 0,
					advanceKopecks: 0,
					creditKopecks: 0,
				},
				items: [
					{
						lineId: "med-1",
						name: "Имплантация Osstem",
						fiscalCategory: "medical_service",
						unitPriceKopecks: 250_000,
						quantity: 2,
						allowCheckDiscount: true,
						isMedicalTaxDeductible: true,
						taxDeductionCode: "01",
					},
					{
						lineId: "retail-1",
						name: "Паста Curaprox",
						fiscalCategory: "marked_goods",
						unitPriceKopecks: 50_000,
						quantity: 1,
						allowCheckDiscount: true,
						isMedicalTaxDeductible: true, // Intentionally true in input to prove solver forces false!
						markingCode: "0104601653035828215test",
					},
				],
			},
		});
		assert.equal(previewResp.statusCode, 200, previewResp.body);
		const previewJson = parseJsonBody(previewResp.body);
		const totals = Reflect.get(previewJson, "totals");
		assert.ok(totals && typeof totals === "object");
		assert.equal(Reflect.get(totals, "totalNetKopecks"), 548_499);
		const lines = Reflect.get(previewJson, "lines");
		assert.ok(Array.isArray(lines));
		const retailLines = lines.filter(
			(l) => l && typeof l === "object" && Reflect.get(l, "fiscalCategory") === "marked_goods",
		);
		assert.equal(retailLines.length, 1);
		assert.equal(Reflect.get(retailLines[0], "vatRate"), "vat_22");
		assert.equal(Reflect.get(retailLines[0], "tag1212"), 33);
		assert.equal(Reflect.get(retailLines[0], "isMedicalTaxDeductible"), false);

		// Monotonic partial refund + KND 1151156 medical base ignoring retail refund
		const kndCheck = computeKnd1151156MedicalBaseFromAllocations([
			{
				receiptRole: "sell",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "01",
				lineNetKopecks: 500_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 0,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
			{
				receiptRole: "sell",
				fiscalCategory: "retail_goods",
				isMedicalTaxDeductible: false,
				taxDeductionCode: null,
				lineNetKopecks: 50_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 50_000,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
		]);
		assert.equal(kndCheck.standardCode01Kopecks, 500_000);
		assert.equal(kndCheck.excludedRetailKopecks, 0);

		const refundSplit = allocateMonotonicRefundByItemsBigInt({
			existingAllocations: [
				{
					id: "alloc-1",
					itemName: "Паста Curaprox",
					fiscalCategory: "retail_goods",
					vatRate: "vat_22",
					isMedicalTaxDeductible: false,
					cashKopecks: 10_000n,
					cardKopecks: 40_000n,
					sbpKopecks: 0n,
					advanceKopecks: 0n,
					creditKopecks: 0n,
					refundedCashKopecks: 10_000n,
					refundedCardKopecks: 15_000n,
					refundedSbpKopecks: 0n,
					refundedAdvanceKopecks: 0n,
					refundedCreditKopecks: 0n,
				},
			],
			requestedItems: [{ allocationId: "alloc-1", refundAmountKopecks: 20_000n }],
		});
		assert.equal(refundSplit.totalTenders.cashKopecks, 0n);
		assert.equal(refundSplit.totalTenders.cardKopecks, 20_000n);
		assert.equal(refundSplit.medicalRefundDeductionDeltaKopecks, 0n);

		// Also verify DB invoiceMixedFiscalBuilder persists mixed allocations cleanly
		const builtFromInvoice = await withTenantWriteCtx(ORG_A, (tx) =>
			buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A,
				clinicId: CLINIC_A1,
				paymentId: PAYMENT_A,
				invoiceId: INVOICE_A,
				patientId: PATIENT_A,
				cashierFullName: "Кассир",
				totalKopecks: 550_000,
				cashKopecks: 0,
				cardKopecks: 550_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Счёт",
			}),
		);
		assert.equal(builtFromInvoice.knd1151156MedicalBaseKopecks, 500_000);
		assert.equal(builtFromInvoice.excludedRetailKopecks, 50_000);

		const persistedAllocs = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: paymentFiscalLineAllocations.id })
				.from(paymentFiscalLineAllocations)
				.where(eq(paymentFiscalLineAllocations.paymentId, PAYMENT_A)),
		);
		const firstAllocId = persistedAllocs[0]?.id;
		assert.ok(firstAllocId);
		const refundPreviewResp = await app.inject({
			method: "POST",
			url: "/api/cashbox/refunds/preview-by-items",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				paymentId: PAYMENT_A,
				items: [{ allocationId: firstAllocId, refundAmountKopecks: 100_000 }],
			},
		});
		assert.equal(refundPreviewResp.statusCode, 200, refundPreviewResp.body);
		const refundPreviewJson = parseJsonBody(refundPreviewResp.body);
		const rpTotals = Reflect.get(refundPreviewJson, "totals");
		assert.ok(rpTotals && typeof rpTotals === "object");
		assert.equal(Reflect.get(rpTotals, "totalRefundKopecks"), 100_000);
	});

	it("3. PaymentFiscalSaga blocks phantom receipts on timeout & recovers cleanly via FN archive 0xFF0A / ATOL 404 / FFD 1.2 correction", async () => {
		const sagaInvoice = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 81);
		const sagaPayment = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 82);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(patientInvoices)
				.values({
					id: sagaInvoice,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					totalPriceKopecks: 200_000n,
					status: "paid",
				})
				.onConflictDoNothing();
			await tx
				.insert(payments)
				.values({
					id: sagaPayment,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					invoiceId: sagaInvoice,
					amountKopecks: 200_000n,
					method: "online",
					status: "paid",
					paidAt: new Date(),
				})
				.onConflictDoNothing();
		});

		let externalSendCalls = 0;
		const timeoutTransport: FiscalSagaTransport = {
			async sendReceipt() {
				externalSendCalls += 1;
				return {
					status: "unknown_timeout",
					errorCode: "KKT_SOCKET_TIMEOUT",
					errorMessage: "ATOL HTTP socket timed out after FN write",
				};
			},
			async probeUnknownReceipt() {
				return { outcome: "still_pending_ambiguous" };
			},
		};

		const payloadSnapshot = { invoiceId: sagaInvoice, totalKopecks: 200_000 };

		const firstRun = await executePaymentFiscalSaga({
			organizationId: ORG_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			invoiceId: sagaInvoice,
			paymentId: sagaPayment,
			operationType: "sell",
			idempotencyKey: makeUuidV7(),
			totalKopecks: 200_000,
			expectedFnSerial: "9999078900012345",
			lastKnownFdBeforeSend: 400,
			receiptPayloadSnapshot: payloadSnapshot,
			transport: timeoutTransport,
		});
		assert.equal(firstRun.outcome, "unknown_timeout_probe_required");
		assert.equal(firstRun.attempt.state, "KKT_UNKNOWN_TIMEOUT");
		assert.equal(externalSendCalls, 1);

		// Retry WITHOUT probing MUST NOT send a second fiscal receipt!
		const secondRun = await executePaymentFiscalSaga({
			organizationId: ORG_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			invoiceId: sagaInvoice,
			paymentId: sagaPayment,
			operationType: "sell",
			idempotencyKey: makeUuidV7(),
			totalKopecks: 200_000,
			expectedFnSerial: "9999078900012345",
			lastKnownFdBeforeSend: 400,
			receiptPayloadSnapshot: payloadSnapshot,
			transport: timeoutTransport,
		});
		assert.equal(secondRun.outcome, "unknown_timeout_probe_required");
		assert.equal(secondRun.idempotentReplay, true);
		assert.equal(externalSendCalls, 1, "Must NEVER emit duplicate receipt while KKT_UNKNOWN_TIMEOUT");

		// Probe via HTTP using FN archive 0xFF0A match -> transitions to FISCAL_CONFIRMED
		const probeResp = await app.inject({
			method: "POST",
			url: `/api/fiscal/sagas/${firstRun.attempt.id}/probe-fn`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				fnArchiveMatch: {
					fnNumber: "9999078900012345",
					fdNumber: 401,
					fpd: "3918471029",
					totalKopecks: 200_000,
					payloadSha256: firstRun.attempt.payloadSha256,
				},
			},
		});
		assert.equal(probeResp.statusCode, 200, probeResp.body);
		const probeJson = parseJsonBody(probeResp.body);
		const probedAttempt = Reflect.get(probeJson, "attempt");
		assert.ok(probedAttempt && typeof probedAttempt === "object");
		assert.equal(Reflect.get(probedAttempt, "state"), "FISCAL_CONFIRMED");
		assert.equal(Reflect.get(probedAttempt, "matchedBy"), "fn_archive_0xff0a");
		assert.equal(Reflect.get(probedAttempt, "confirmedFdNumber"), 401);

		// Also test ATOL 404 probe -> FAILED_REVERSIBLE + self-correction receipt issuance
		const sagaInvoice2 = fixtureUuid("waveV3F1F2FiscalAndHybridLeases", 83);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(patientInvoices)
				.values({
					id: sagaInvoice2,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PATIENT_A,
					totalPriceKopecks: 150_000n,
					status: "paid",
				})
				.onConflictDoNothing();
		});
		const timeoutRun2 = await executePaymentFiscalSaga({
			organizationId: ORG_A,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			invoiceId: sagaInvoice2,
			operationType: "sell",
			idempotencyKey: makeUuidV7(),
			totalKopecks: 150_000,
			lastKnownFdBeforeSend: 500,
			receiptPayloadSnapshot: { invoiceId: sagaInvoice2, totalKopecks: 150_000 },
			transport: timeoutTransport,
		});
		const probedNotFound = await probeUnknownFiscalSaga({
			organizationId: ORG_A,
			sagaAttemptId: timeoutRun2.attempt.id,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			request: { atolUuidProbeStatus: "not_found_404" },
		});
		assert.equal(probedNotFound.state, "FAILED_REVERSIBLE");

		const corrTransport: FiscalSagaTransport = {
			async sendReceipt() {
				return {
					status: "confirmed",
					fnNumber: "9999078900012345",
					fdNumber: 502,
					fpd: "98123412",
				};
			},
			async probeUnknownReceipt() {
				return { outcome: "confirmed", matchedBy: "atol_uuid_get" };
			},
		};
		const correctionAttempt = await issueCorrectionReceiptForSaga({
			organizationId: ORG_A,
			sagaAttemptId: timeoutRun2.attempt.id,
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			request: {
				correctionBasis: "self_detected",
				additionalAttribute1192: "99887766",
			},
			transport: corrTransport,
		});
		assert.equal(correctionAttempt.state, "SELF_CORRECTION_ISSUED");
		assert.equal(correctionAttempt.operationType, "sell_correction");
		assert.equal(correctionAttempt.matchedBy, "correction_receipt");
	});

	it("4. Branch Offline Lease enforces concurrent escrow lock (anti-double-spend), Cross-INN 54-FZ shield & idempotent settle", async () => {
		// Wallet has 100,000 kopecks. Two concurrent devices request 70,000 kopecks each at the exact same moment!
		const [res1, res2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/sync/branch-lease/refresh",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: adminTokenA,
					"Idempotency-Key": makeUuidV7(),
				},
				payload: {
					clinicId: CLINIC_A1,
					deviceId: "branch-a1-pos-1",
					ttlMinutes: 180,
					escrowRequests: [
						{
							walletSourceType: "family_group",
							walletId: FAMILY_GROUP_A,
							requestedReserveKopecks: 70_000,
						},
					],
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/sync/branch-lease/refresh",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: adminTokenA,
					"Idempotency-Key": makeUuidV7(),
				},
				payload: {
					clinicId: CLINIC_A1,
					deviceId: "branch-a1-pos-2",
					ttlMinutes: 180,
					escrowRequests: [
						{
							walletSourceType: "family_group",
							walletId: FAMILY_GROUP_A,
							requestedReserveKopecks: 70_000,
						},
					],
				},
			}),
		]);

		const statuses = [res1.statusCode, res2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(
			statuses,
			[200, 409],
			`Expected exactly one 200 and one 409 on concurrent escrow, got [${statuses.join(", ")}]`,
		);

		const winningResp = res1.statusCode === 200 ? res1 : res2;
		const winJson = parseJsonBody(winningResp.body);
		const winLease = Reflect.get(winJson, "lease");
		assert.ok(winLease && typeof winLease === "object");
		const leaseId = String(Reflect.get(winLease, "id"));
		const issuedSignatureB64 = String(Reflect.get(winLease, "ed25519SignatureB64") ?? "");
		const issuedPayload = String(Reflect.get(winJson, "canonicalPayload") ?? "");
		const issuedPublicKeyPem = String(Reflect.get(winJson, "signingPublicKeyPem") ?? "");
		assert.ok(issuedSignatureB64.length > 0);
		assert.ok(issuedPayload.length > 0);
		assert.ok(issuedPublicKeyPem.includes("BEGIN PUBLIC KEY"));

		// Real Ed25519 verification + negative tamper / foreign key / corrupted sig / expiry tests
		assert.equal(
			verifyBranchLeaseSignature({
				canonicalPayload: issuedPayload,
				signatureB64: issuedSignatureB64,
				publicKeyPem: issuedPublicKeyPem,
			}),
			true,
			"Valid Ed25519 lease signature must verify cleanly",
		);
		const verifiedEnvelope = assertValidBranchLeaseSignature({
			canonicalPayload: issuedPayload,
			signatureB64: issuedSignatureB64,
			publicKeyPem: issuedPublicKeyPem,
		});
		assert.equal(verifiedEnvelope.leaseId, leaseId);

		// 1) Tamper 1 byte in canonicalPayload
		const tamperedPayload =
			issuedPayload.slice(0, -2) +
			(issuedPayload.at(-2) === "}" ? "]" : "}") +
			issuedPayload.slice(-1);
		assert.equal(
			verifyBranchLeaseSignature({
				canonicalPayload: tamperedPayload,
				signatureB64: issuedSignatureB64,
				publicKeyPem: issuedPublicKeyPem,
			}),
			false,
		);
		assert.throws(
			() =>
				assertValidBranchLeaseSignature({
					canonicalPayload: tamperedPayload,
					signatureB64: issuedSignatureB64,
					publicKeyPem: issuedPublicKeyPem,
				}),
			(err: unknown) =>
				err instanceof HybridBranchLeaseError &&
				err.code === "LEASE_SIGNATURE_INVALID" &&
				/Подпись оффлайн-аренды.*недействительна/i.test(err.message),
		);

		// 2) Foreign Ed25519 public key
		const foreignKeyPem = generateKeyPairSync("ed25519")
			.publicKey.export({ type: "spki", format: "pem" })
			.toString();
		assert.equal(
			verifyBranchLeaseSignature({
				canonicalPayload: issuedPayload,
				signatureB64: issuedSignatureB64,
				publicKeyPem: foreignKeyPem,
			}),
			false,
		);
		assert.throws(
			() =>
				assertValidBranchLeaseSignature({
					canonicalPayload: issuedPayload,
					signatureB64: issuedSignatureB64,
					publicKeyPem: foreignKeyPem,
				}),
			(err: unknown) =>
				err instanceof HybridBranchLeaseError &&
				err.code === "LEASE_SIGNATURE_INVALID" &&
				/чужой публичный ключ/i.test(err.message),
		);

		// 3) Corrupted Ed25519 signature bytes
		const rawSigBytes = Buffer.from(issuedSignatureB64, "base64");
		rawSigBytes[0] = (rawSigBytes[0] ?? 0) ^ 0xff;
		const corruptedSigB64 = rawSigBytes.toString("base64");
		assert.equal(
			verifyBranchLeaseSignature({
				canonicalPayload: issuedPayload,
				signatureB64: corruptedSigB64,
				publicKeyPem: issuedPublicKeyPem,
			}),
			false,
		);
		assert.throws(
			() =>
				assertValidBranchLeaseSignature({
					canonicalPayload: issuedPayload,
					signatureB64: "corrupted-short",
					publicKeyPem: issuedPublicKeyPem,
				}),
			(err: unknown) =>
				err instanceof HybridBranchLeaseError &&
				err.code === "LEASE_SIGNATURE_INVALID",
		);

		// 4) Expired lease payload (valid signature, but expiresAtIso in the past vs `now`)
		const pastDueNow = new Date(Date.parse(verifiedEnvelope.expiresAtIso) + 60_000);
		assert.throws(
			() =>
				assertValidBranchLeaseSignature({
					canonicalPayload: issuedPayload,
					signatureB64: issuedSignatureB64,
					publicKeyPem: issuedPublicKeyPem,
					now: pastDueNow,
				}),
			(err: unknown) =>
				err instanceof HybridBranchLeaseError &&
				err.code === "LEASE_EXPIRED" &&
				/Срок действия оффлайн-аренды филиала истёк/i.test(err.message),
		);

		// Cross-INN shield: CLINIC_A2 has INN 7702000002 while active reserve has INN 7701000001
		const crossInnResp = await app.inject({
			method: "POST",
			url: "/api/sync/branch-lease/refresh",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A2,
				deviceId: "branch-a2-pos-1",
				ttlMinutes: 180,
				escrowRequests: [
					{
						walletSourceType: "family_group",
						walletId: FAMILY_GROUP_A,
						requestedReserveKopecks: 10_000,
					},
				],
			},
		});
		assert.equal(crossInnResp.statusCode, 409);
		const crossJson = parseJsonBody(crossInnResp.body);
		assert.equal(Reflect.get(crossJson, "error"), "ESCROW_CROSS_INN_VIOLATION");

		// Settle 35,000 kopecks with replayable mutationId -> debits wallet ONCE to 65,000
		const settleMutationId = "offline-mut-001";
		const settle1 = await app.inject({
			method: "POST",
			url: "/api/sync/branch-lease/settle",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				leaseId,
				mutations: [
					{
						mutationId: settleMutationId,
						walletSourceType: "family_group",
						walletId: FAMILY_GROUP_A,
						spentKopecks: 35_000,
					},
				],
				releaseUnusedEscrow: true,
			},
		});
		assert.equal(settle1.statusCode, 200, settle1.body);

		// Re-send SAME mutationId with a new Idempotency-Key to test domain-level settledMutationIds deduplication!
		const settle2 = await app.inject({
			method: "POST",
			url: "/api/sync/branch-lease/settle",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				leaseId,
				mutations: [
					{
						mutationId: settleMutationId,
						walletSourceType: "family_group",
						walletId: FAMILY_GROUP_A,
						spentKopecks: 35_000,
					},
				],
				releaseUnusedEscrow: true,
			},
		});
		assert.equal(settle2.statusCode, 200, settle2.body);
		const settle2Json = parseJsonBody(settle2.body);
		assert.equal(Reflect.get(settle2Json, "idempotentReplay"), true);

		const fgAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ balanceKopecks: familyGroups.balanceKopecks })
				.from(familyGroups)
				.where(eq(familyGroups.id, FAMILY_GROUP_A)),
		);
		assert.equal(fgAfter[0]?.balanceKopecks, 65_000n);

		// Regression tests for Red-Team findings #2, #3, #4:
		// Partial settle (releaseUnusedEscrow: false) MUST NOT trigger double-spend in PG18 trigger,
		// and 2 mutations on the same wallet MUST accumulate spentOfflineKopecks & detect overdraft.
		const partialRefresh = await app.inject({
			method: "POST",
			url: "/api/sync/branch-lease/refresh",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A1,
				deviceId: "branch-a1-pos-partial",
				ttlMinutes: 180,
				escrowRequests: [
					{
						walletSourceType: "family_group",
						walletId: FAMILY_GROUP_A,
						requestedReserveKopecks: 50_000,
					},
				],
			},
		});
		assert.equal(partialRefresh.statusCode, 200, partialRefresh.body);
		const partialLeaseId = String(
			Reflect.get(Reflect.get(parseJsonBody(partialRefresh.body), "lease") ?? {}, "id"),
		);

		// Wallet has 65,000; reserve is 50,000. Spending 30,000 leaves wallet=35,000 and unspent reserve=20,000 (<= 35,000!)
		const partialSettle = await app.inject({
			method: "POST",
			url: "/api/sync/branch-lease/settle",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				leaseId: partialLeaseId,
				mutations: [
					{
						mutationId: "partial-mut-1",
						walletSourceType: "family_group",
						walletId: FAMILY_GROUP_A,
						spentKopecks: 30_000,
					},
				],
				releaseUnusedEscrow: false,
			},
		});
		assert.equal(partialSettle.statusCode, 200, partialSettle.body);
		const psJson = parseJsonBody(partialSettle.body);
		assert.equal(Reflect.get(psJson, "overdraftDetected"), false);

		// Now try 2 mutations in one settle (15,000 + 15,000 = 30,000 > remaining 20,000 reserve) -> overdraft MUST trigger!
		const overdraftSettle = await app.inject({
			method: "POST",
			url: "/api/sync/branch-lease/settle",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				leaseId: partialLeaseId,
				mutations: [
					{
						mutationId: "partial-mut-2a",
						walletSourceType: "family_group",
						walletId: FAMILY_GROUP_A,
						spentKopecks: 15_000,
					},
					{
						mutationId: "partial-mut-2b",
						walletSourceType: "family_group",
						walletId: FAMILY_GROUP_A,
						spentKopecks: 15_000,
					},
				],
				releaseUnusedEscrow: true,
			},
		});
		assert.equal(overdraftSettle.statusCode, 200, overdraftSettle.body);
		const odJson = parseJsonBody(overdraftSettle.body);
		assert.equal(Reflect.get(odJson, "overdraftDetected"), true);
	});

	it("5. ResourceLeaseArbitrator (4 GB potato RAM), /api/health/ready & fleet upgrade events HTTP", async () => {
		const arbitrator = new ResourceLeaseArbitrator("potato_4gb");
		let slicerEvicted = false;

		// Fill potato pool (448 MB) with P1 + P2 workloads: 320 (stt) + 64 (cbct) + 64 (backup) = 448 MB
		const stt = arbitrator.acquireLease({
			workload: "stt_on_device",
			holderId: "whisper-worker",
			requestedRamMb: 320,
			ttlMs: 30_000,
		});
		assert.equal(stt.granted, true);

		const slicer = arbitrator.acquireLease(
			{
				workload: "cbct_slicer",
				holderId: "cbct-1",
				requestedRamMb: 64,
				ttlMs: 20_000,
			},
			{
				onEvict: () => {
					slicerEvicted = true;
				},
			},
		);
		assert.equal(slicer.granted, true);

		const backup = arbitrator.acquireLease({
			workload: "backup_vault",
			holderId: "backup-1",
			requestedRamMb: 64,
			ttlMs: 40_000,
		});
		assert.equal(backup.granted, true);
		assert.equal(arbitrator.getSnapshot().availableRamMb, 0);

		// Oversized CBCT slicer > 64 MB cap must fail immediately
		const oversized = arbitrator.acquireLease({
			workload: "cbct_slicer",
			holderId: "cbct-greedy",
			requestedRamMb: 128,
			ttlMs: 30_000,
		});
		assert.equal(oversized.granted, false);
		assert.equal(oversized.reason, "denied_hard_cap");

		// Urgent P0 kkt_fiscal MUST preempt P2 workload cleanly!
		const kktLease = arbitrator.acquireLease({
			workload: "kkt_fiscal",
			holderId: "atol-print-job",
			requestedRamMb: 64,
			ttlMs: 30_000,
		});
		assert.equal(kktLease.granted, true);
		assert.equal(kktLease.lease?.preemptedLeaseIds.length, 1);
		assert.equal(slicerEvicted, true);

		// Readiness probe GET /api/health/ready
		const readyResp = await app.inject({
			method: "GET",
			url: "/api/health/ready",
		});
		assert.equal(readyResp.statusCode, 200, readyResp.body);
		const readyJson = parseJsonBody(readyResp.body);
		assert.equal(Reflect.get(readyJson, "ok"), true);
		assert.equal(Reflect.get(readyJson, "dbReady"), true);
		assert.equal(Reflect.get(readyJson, "migrationsOk"), true);
		assert.equal(Reflect.get(readyJson, "rlsGuardActive"), true);

		// Fleet upgrade telemetry POST + GET
		const postEvt = await app.inject({
			method: "POST",
			url: "/api/fleet/upgrade-events",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"Idempotency-Key": makeUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A1,
				deviceId: "front-desk-pc-01",
				targetVersion: "2.6.0",
				previousVersion: "2.5.0",
				targetSlot: "slot_b",
				stage: "committed",
				freeDiskBytes: 25_000_000_000,
				pgdataSizeBytes: 500_000_000,
			},
		});
		assert.equal(postEvt.statusCode, 200, postEvt.body);

		const listEvt = await app.inject({
			method: "GET",
			url: "/api/fleet/upgrade-events?deviceId=front-desk-pc-01",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
			},
		});
		assert.equal(listEvt.statusCode, 200, listEvt.body);
		const listJson = parseJsonBody(listEvt.body);
		const events = Reflect.get(listJson, "events");
		assert.ok(Array.isArray(events) && events.length >= 1);
	});

	it("W6: LAN correction transport rejects missing VAT snapshot and preserves OSN + vat_20 (no vat_none downgrade)", async () => {
		const prevModel = process.env.KKT_MODEL;
		const prevHost = process.env.KKT_LAN_HOST;
		const prevPort = process.env.KKT_LAN_PORT;
		const capturedTasks: Array<Record<string, unknown>> = [];
		const { createServer } = await import("node:http");
		const server = createServer((req, res) => {
			if (req.method === "GET") {
				res.writeHead(404, { "Content-Type": "application/json" });
				res.end(JSON.stringify({}));
				return;
			}
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
					request?: Array<Record<string, unknown>>;
				};
				if (parsed.request?.[0]) capturedTasks.push(parsed.request[0]);
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						results: [
							{
								status: "ready",
								result: {
									errorCode: 0,
									fnNumber: "9960440302145896",
									fiscalDocumentNumber: 777,
									fiscalDocumentSign: "11223344",
								},
							},
						],
					}),
				);
			});
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		process.env.KKT_MODEL = "atol_web_server";
		process.env.KKT_LAN_HOST = "127.0.0.1";
		process.env.KKT_LAN_PORT = String(addr.port);

		try {
			const transport = createDefaultLanFiscalSagaTransport();
			const controller = new AbortController();

			// Negative: missing VAT rate must fail closed instead of fabricating vat_none
			const rejected = await transport.sendReceipt({
				externalRequestId: makeUuidV7(),
				operationType: "sell_correction",
				totalKopecks: 200_000,
				payload: {
					baseReceiptSnapshot: {
						taxationSystem: "osn",
						patientId: makeUuidV7(),
						electronicCardKopecks: 200_000,
					},
				},
				signal: controller.signal,
			});
			assert.equal(rejected.status, "rejected_pre_fiscal");
			assert.equal(rejected.errorCode, "CORRECTION_VAT_UNKNOWN");
			assert.equal(capturedTasks.length, 0);

			// Positive: explicit OSN + vat_20 snapshot emits ATOL vat20 (never none)
			const ok = await transport.sendReceipt({
				externalRequestId: makeUuidV7(),
				operationType: "sell_correction",
				totalKopecks: 200_000,
				payload: {
					baseReceiptSnapshot: {
						taxationSystem: "osn",
						patientId: makeUuidV7(),
						electronicCardKopecks: 200_000,
						items: [{ vatRate: "vat_20" }],
					},
				},
				signal: controller.signal,
			});
			assert.equal(ok.status, "confirmed");
			assert.equal(capturedTasks.length, 1);
			const taskItems = capturedTasks[0]?.items as Array<{ tax?: { type?: string } }> | undefined;
			assert.equal(capturedTasks[0]?.taxationType, "osn");
			assert.equal(taskItems?.[0]?.tax?.type, "vat20");
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			if (prevModel === undefined) delete process.env.KKT_MODEL;
			else process.env.KKT_MODEL = prevModel;
			if (prevHost === undefined) delete process.env.KKT_LAN_HOST;
			else process.env.KKT_LAN_HOST = prevHost;
			if (prevPort === undefined) delete process.env.KKT_LAN_PORT;
			else process.env.KKT_LAN_PORT = prevPort;
		}
	});
});
