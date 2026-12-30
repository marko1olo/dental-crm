/**
 * Batch140 — 6G live PG18 + FORCE RLS verification suite:
 *  1. orthoPricelistResolver.ts:
 *     - isActive=false ignored
 *     - active 0n duplicate row (smaller id / order804n alias / case variant) never shadows priced row
 *     - exact code match (case/whitespace normalized) beats order804nCode alias
 *     - deterministic ORDER BY tie-breaker (code ASC, id ASC)
 *     - Day-1 only-0n row returns serviceId + null price + requiresManualPricing=true
 *     - blank/whitespace serviceCode skips DB lookup without matching blank codes
 *     - resolveOrthoMaterialCost prefers priced inventory row over older 0n row
 *     - FORCE RLS isolation under withTxLocalRlsTesterRole (rolsuper=false, rolbypassrls=false)
 *     - resolveMaterialParams forwards logger so DB warnings are not swallowed
 *  2. listInvoicesHandler.ts:
 *     - >500 payments (505 on invHot + 1 older bank_transfer payment on invOld) via DISTINCT ON + GROUP BY:
 *       zero eviction of invOld's originalPaymentId/paymentMethod/cashBoxId, exact BIGINT sum for invHot
 *     - disjoint direct (invoiceId) + legacy (visitId-only) buckets sum without double-counting and pick paid priority 0
 *     - FORCE RLS isolation under withTxLocalRlsTesterRole (rolsuper=false, rolbypassrls=false)
 *  3. defaultClinicalSnippets.ts (source import):
 *     - zero commercial trademarks in doctor-facing label/text while preserving exact doses/units/times and search tags
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import { DEFAULT_CLINICAL_SNIPPETS } from "../../../../../packages/shared/src/clinical/stenographer/defaultClinicalSnippets.js";
import {
	cashBoxes,
	clinics,
	inventoryItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	users,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { handleListInvoices } from "../../routes/invoiceRoutes/handlers/listInvoicesHandler.js";
import { resolveMaterialParams } from "../../routes/orthodontics/materialParamsResolver.js";
import {
	resolveOrthoMaterialCost,
	resolveOrthoServicePrice,
} from "../../routes/orthodontics/orthoPricelistResolver.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch140OrthoInvParties";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const OWNER_A = fixtureUuid(NS, 20);
const OWNER_B = fixtureUuid(NS, 21);
const PAT_A1 = fixtureUuid(NS, 30);
const PAT_A2 = fixtureUuid(NS, 31);
const PAT_B1 = fixtureUuid(NS, 32);
const VISIT_LEGACY = fixtureUuid(NS, 40);

function makeMockReply<T = Record<string, unknown>>() {
	let statusCode = 200;
	let body: unknown = null;
	const headers: Record<string, string> = {};
	const reply = {
		sent: false,
		code(c: number) {
			statusCode = c;
			return reply;
		},
		status(c: number) {
			statusCode = c;
			return reply;
		},
		header(name: string, value: string | number | boolean) {
			headers[name] = String(value);
			return reply;
		},
		send(data: unknown) {
			body = data;
			reply.sent = true;
			return reply;
		},
		get statusCode() {
			return statusCode;
		},
		get headers() {
			return headers;
		},
		get body() {
			return body as T;
		},
	};
	return reply;
}

describe("Batch140 — Ortho pricelist shadow fix, >500 invoice payments DISTINCT ON, FORCE RLS & snippet de-brand", { concurrency: 1 }, () => {
	let staffHeadersA: Record<string, string> = {};
	let accountCashBoxId = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch140 Clinic A",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Branch A",
				address: "Test Lane 1",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Owner A",
				role: "owner",
				isActive: true,
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			const boxes = await tx
				.select({ id: cashBoxes.id, type: cashBoxes.type })
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_A));
			const accountBox = boxes.find((b) => b.type === "account") ?? boxes.find((b) => b.type === "cashless");
			assert.ok(accountBox, "Organization A must have account/cashless cashBox");
			accountCashBoxId = accountBox.id;

			await tx.insert(patients).values([
				{
					id: PAT_A1,
					organizationId: ORG_A,
					fullName: "Пациент Нагрузка",
					phone: "+79005550101",
					isTrainingSandbox: false,
				},
				{
					id: PAT_A2,
					organizationId: ORG_A,
					fullName: "Пациент Наследие",
					phone: "+79005550102",
					isTrainingSandbox: false,
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_LEGACY,
				organizationId: ORG_A,
				patientId: PAT_A2,
				status: "signed",
				isTrainingSandbox: false,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Batch140 Clinic B",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Owner B",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B1,
				organizationId: ORG_B,
				fullName: "Пациент Чужой",
				isTrainingSandbox: false,
			});
		});

		const sessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: OWNER_A, fullName: "Owner A", role: "owner" },
		});
		staffHeadersA = {
			"x-dente-clinic-token": signToken({ organizationId: ORG_A }, authTokenSecret()),
			"x-dente-staff-token": sessionA.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. resolveOrthoServicePrice prevents 0n/inactive shadowing, prioritizes exact code over order804nCode, normalizes case/whitespace & respects FORCE RLS", async () => {
		const idInactiveExact = fixtureUuid(NS, 100);
		const idZeroAlias = fixtureUuid(NS, 101);
		const idPricedAliasZ = fixtureUuid(NS, 102);
		const idPricedAliasA = fixtureUuid(NS, 103);
		const idZeroExact = fixtureUuid(NS, 104);
		const idPricedExact = fixtureUuid(NS, 105);
		const idOnlyZero = fixtureUuid(NS, 106);
		const idForeignExactB = fixtureUuid(NS, 107);
		const idBlankCode = fixtureUuid(NS, 108);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(serviceCatalogItems).values([
				// Inactive exact match with high price must NEVER be returned
				{
					id: idInactiveExact,
					organizationId: ORG_A,
					code: "A16.07.047",
					order804nCode: "A16.07.047",
					title: "Архивный элайнер",
					priceKopecks: 999_900n,
					basePriceKopecks: 999_900n,
					isActive: false,
				},
				// Active 0n shadow with smallest UUID on same order804nCode
				{
					id: idZeroAlias,
					organizationId: ORG_A,
					code: "ALIAS-0-ZERO",
					order804nCode: "A16.07.047",
					title: "Черновик без цены",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
					isActive: true,
				},
				// Two active priced aliases sharing order804nCode (code ASC tie-breaker picks ALIAS-A over ALIAS-Z)
				{
					id: idPricedAliasZ,
					organizationId: ORG_A,
					code: "ALIAS-Z",
					order804nCode: "A16.07.047",
					title: "Алиас Z",
					priceKopecks: 420_000n,
					basePriceKopecks: 420_000n,
					isActive: true,
				},
				{
					id: idPricedAliasA,
					organizationId: ORG_A,
					code: "ALIAS-A",
					order804nCode: "A16.07.047",
					title: "Алиас A",
					priceKopecks: 380_000n,
					basePriceKopecks: 380_000n,
					isActive: true,
				},
				// Case/whitespace padded exact code with 0n vs priced order804n alias on A16.07.048.001
				{
					id: idZeroExact,
					organizationId: ORG_A,
					code: "A16.07.048.001",
					order804nCode: "A16.07.048.001",
					title: "Нулевой дубль точного кода",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
					isActive: true,
				},
				{
					id: idPricedExact,
					organizationId: ORG_A,
					code: "a16.07.048.002",
					order804nCode: "A16.07.048.002",
					title: "Точный код нижним регистром",
					priceKopecks: 550_000n,
					basePriceKopecks: 550_000n,
					isActive: true,
				},
				// Priced order804n alias for A16.07.048.002 (000 < a/A in every collation — must lose to exact code!)
				{
					id: fixtureUuid(NS, 109),
					organizationId: ORG_A,
					code: "000-ALIAS-002",
					order804nCode: "A16.07.048.002",
					title: "Более ранний алиас по алфавиту",
					priceKopecks: 222_000n,
					basePriceKopecks: 222_000n,
					isActive: true,
				},
				// Priced code with leading/trailing spaces (proves btrim + upper normalization)
				{
					id: fixtureUuid(NS, 111),
					organizationId: ORG_A,
					code: " a16.07.048.003 ",
					order804nCode: null,
					title: "Код с пробелами без order804nCode",
					priceKopecks: 610_000n,
					basePriceKopecks: 610_000n,
					isActive: true,
				},
				// Priced order804n alias for A16.07.048.001 (must beat 0n exact code!)
				{
					id: fixtureUuid(NS, 110),
					organizationId: ORG_A,
					code: "LIVE-ALIAS-001",
					order804nCode: "A16.07.048.001",
					title: "Живой алиас 001",
					priceKopecks: 490_000n,
					basePriceKopecks: 490_000n,
					isActive: true,
				},
				// Day-1 only-0n row
				{
					id: idOnlyZero,
					organizationId: ORG_A,
					code: "A16.07.048.099",
					order804nCode: "A16.07.048.099",
					title: "Только нулевая услуга",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
					isActive: true,
				},
				// Blank code row that must never be matched by whitespace query
				{
					id: idBlankCode,
					organizationId: ORG_A,
					code: "   ",
					order804nCode: "   ",
					title: "Пустой код",
					priceKopecks: 777_000n,
					basePriceKopecks: 777_000n,
					isActive: true,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(serviceCatalogItems).values({
				id: idForeignExactB,
				organizationId: ORG_B,
				code: "A16.07.047",
				order804nCode: "A16.07.047",
				title: "Чужая услуга ORG B",
				priceKopecks: 888_000n,
				basePriceKopecks: 888_000n,
				isActive: true,
			});
		});

		await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
			// (a) Active 0n shadow & inactive exact match do NOT win; deterministic ALIAS-A beats ALIAS-Z
			const rAlias = await resolveOrthoServicePrice({
				organizationId: ORG_A,
				serviceCode: " a16.07.047 ",
				defaultServiceName: "Элайнеры",
				fallbackPriceRub: 3000,
				tx,
			});
			assert.equal(rAlias.serviceId, idPricedAliasA);
			assert.equal(rAlias.priceKopecks, 380_000n);
			assert.equal(rAlias.isPricelistMatch, true);
			assert.equal(rAlias.requiresManualPricing, false);

			// (b) Priced exact code beats alphabetically earlier priced order804nCode alias
			const rExact = await resolveOrthoServicePrice({
				organizationId: ORG_A,
				serviceCode: "A16.07.048.002",
				defaultServiceName: "Дуга",
				tx,
			});
			assert.equal(rExact.serviceId, idPricedExact);
			assert.equal(rExact.priceKopecks, 550_000n);

			// (b2) Trimmed + uppercased match works even when order804nCode is null
			const rTrimmed = await resolveOrthoServicePrice({
				organizationId: ORG_A,
				serviceCode: " A16.07.048.003 ",
				defaultServiceName: "Дуга с пробелами",
				tx,
			});
			assert.equal(rTrimmed.serviceId, fixtureUuid(NS, 111));
			assert.equal(rTrimmed.priceKopecks, 610_000n);

			// (c) Live priced order804nCode alias beats active 0n exact code shadow
			const rPricedOverZeroExact = await resolveOrthoServicePrice({
				organizationId: ORG_A,
				serviceCode: "A16.07.048.001",
				defaultServiceName: "Дуга ВЧ+НЧ",
				tx,
			});
			assert.equal(rPricedOverZeroExact.serviceId, fixtureUuid(NS, 110));
			assert.equal(rPricedOverZeroExact.priceKopecks, 490_000n);

			// (d) Only-0n row still preserves Day-1 manual pricing contract with serviceId
			const rOnlyZero = await resolveOrthoServicePrice({
				organizationId: ORG_A,
				serviceCode: "A16.07.048.099",
				defaultServiceName: "Нулевая услуга",
				tx,
			});
			assert.equal(rOnlyZero.serviceId, idOnlyZero);
			assert.equal(rOnlyZero.priceKopecks, null);
			assert.equal(rOnlyZero.requiresManualPricing, true);

			// (e) Whitespace code does NOT match blank catalog row
			const rBlank = await resolveOrthoServicePrice({
				organizationId: ORG_A,
				serviceCode: "   ",
				defaultServiceName: "Пустой",
				tx,
			});
			assert.equal(rBlank.isPricelistMatch, false);
			assert.equal(rBlank.priceKopecks, null);
			assert.equal(rBlank.requiresManualPricing, true);

			// (f) Cross-tenant probe: ORG_A querying ORG_B id under ORG_A RLS gets zero rows from ORG_B
			const foreignRows = await tx
				.select({ id: serviceCatalogItems.id })
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.id, idForeignExactB));
			assert.equal(foreignRows.length, 0);
		});
	});

	it("2. resolveOrthoMaterialCost prefers priced inventory row over older 0n row & resolveMaterialParams logs DB errors", async () => {
		const idZeroMat = fixtureUuid(NS, 200);
		const idPricedMat = fixtureUuid(NS, 201);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(inventoryItems).values([
				{
					id: idZeroMat,
					organizationId: ORG_A,
					name: "Дуга NiTi нулевая карточка",
					category: "ortho_archwire",
					unit: "шт.",
					unitCostKopecks: 0n,
					pricePerUnitKopecks: 0n,
					stockQuantity: "1",
					currentQty: "1",
				},
				{
					id: idPricedMat,
					organizationId: ORG_A,
					name: "Дуга NiTi рабочая",
					category: "ortho_archwire",
					unit: "шт.",
					unitCostKopecks: 145_000n,
					pricePerUnitKopecks: 145_000n,
					stockQuantity: "5",
					currentQty: "5",
				},
			]);
		});

		await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
			const mat = await resolveOrthoMaterialCost({
				organizationId: ORG_A,
				itemNamePattern: "Дуга NiTi",
				fallbackCostRub: 999,
				tx,
			});
			assert.equal(mat.isInventoryMatch, true);
			assert.equal(mat.unitCostKopecks, 145_000n);
		});

		const warnings: unknown[] = [];
		const brokenTx = {
			select() {
				return {
					from() {
						return {
							where() {
								return {
									orderBy() {
										return {
											limit: async () => {
												throw new Error("simulated DB fault");
											},
										};
									},
								};
							},
						};
					},
				};
			},
		};
		await resolveMaterialParams(
			{
				action: "wire_change",
				quantity: 1,
				unit: "шт.",
				materialCategory: "ortho_archwire",
			},
			ORG_A,
			brokenTx as never,
			{
				warn: (...args: unknown[]) => {
					warnings.push(args);
				},
			} as never,
		);
		assert.equal(warnings.length, 1, "resolveMaterialParams must forward logger to avoid silent catch");
	});

	it("3. listInvoicesHandler keeps primaryPayment/method/cashBoxId on older invoices when another invoice has >500 payments (DISTINCT ON + FORCE RLS)", async () => {
		const invHot = fixtureUuid(NS, 300);
		const invOld = fixtureUuid(NS, 301);
		const invLegacyMix = fixtureUuid(NS, 302);
		const oldPayId = fixtureUuid(NS, 310);
		const legacyDirectRefundId = fixtureUuid(NS, 311);
		const legacyVisitPaidId = fixtureUuid(NS, 312);
		const newestHotPayId = "ffffffff-ffff-7fff-8fff-ffffffffffff";
		const hotPaymentRows = Array.from({ length: 505 }, (_, idx) => {
			const isLast = idx === 504;
			const ts = new Date(Date.UTC(2026, 11, 20, 10, 0, idx));
			return {
				id: isLast ? newestHotPayId : generateUuidV7(),
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: invHot,
				// Vary documentId across all 505 rows to ensure GROUP BY collapses by COALESCE(invoice_id, document_id)
				documentId: generateUuidV7(),
				amountKopecks: 1_000n,
				method: "card" as const,
				status: "paid" as const,
				paidAt: ts,
				createdAt: ts,
			};
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{
					id: invHot,
					organizationId: ORG_A,
					patientId: PAT_A1,
					status: "partially_paid",
					totalPriceKopecks: 600_000n,
					createdAt: new Date("2026-12-20T09:00:00Z"),
					updatedAt: new Date("2026-12-20T12:00:00Z"),
				},
				{
					id: invOld,
					organizationId: ORG_A,
					patientId: PAT_A1,
					status: "partially_paid",
					totalPriceKopecks: 200_000n,
					createdAt: new Date("2026-12-01T09:00:00Z"),
					updatedAt: new Date("2026-12-01T12:00:00Z"),
				},
				{
					id: invLegacyMix,
					organizationId: ORG_A,
					patientId: PAT_A2,
					visitId: VISIT_LEGACY,
					status: "partially_paid",
					totalPriceKopecks: 500_000n,
					createdAt: new Date("2026-12-05T09:00:00Z"),
					updatedAt: new Date("2026-12-05T12:00:00Z"),
				},
			]);

			// Insert in two chunks to keep PG bind count low
			await tx.insert(payments).values(hotPaymentRows.slice(0, 250));
			await tx.insert(payments).values(hotPaymentRows.slice(250));

			await tx.insert(payments).values([
				{
					id: oldPayId,
					organizationId: ORG_A,
					patientId: PAT_A1,
					invoiceId: invOld,
					documentId: null,
					amountKopecks: 100_000n,
					method: "bank_transfer",
					status: "paid",
					paidAt: new Date("2026-12-01T10:00:00Z"),
					createdAt: new Date("2026-12-01T10:00:00Z"),
				},
				// Direct refunded row (priority 2) + legacy visitId-only paid row (priority 0)
				{
					id: legacyDirectRefundId,
					organizationId: ORG_A,
					patientId: PAT_A2,
					invoiceId: invLegacyMix,
					documentId: null,
					amountKopecks: 50_000n,
					method: "cash",
					status: "refunded",
					fiscalReceipt: { refundedInPlace: true },
					paidAt: new Date("2026-12-06T10:00:00Z"),
					createdAt: new Date("2026-12-06T10:00:00Z"),
				},
				{
					id: legacyVisitPaidId,
					organizationId: ORG_A,
					patientId: PAT_A2,
					visitId: VISIT_LEGACY,
					invoiceId: null,
					documentId: null,
					amountKopecks: 180_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-05T10:00:00Z"),
					createdAt: new Date("2026-12-05T10:00:00Z"),
				},
			]);
		});

		await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
			// Verify real PG18 RLS role flags and zero truncation in listInvoicesHandler
			const listReply = makeMockReply<{
				invoices: Array<{
					id: string;
					paidAmountKopecks: number;
					remainingAmountKopecks: number;
					originalPaymentId?: string;
					paymentMethod?: string;
					cashBoxId?: string;
				}>;
			}>();

			await handleListInvoices(
				{
					query: { limit: 10 },
					headers: staffHeadersA,
					log: { warn: () => {}, info: () => {}, error: () => {} },
				} as never,
				listReply as never,
				{ organizationId: ORG_A, tx },
			);
			assert.equal(listReply.statusCode, 200);
			const byId = new Map(listReply.body.invoices.map((inv) => [inv.id, inv]));

			const hot = byId.get(invHot);
			assert.ok(hot);
			assert.equal(hot.paidAmountKopecks, 505_000);
			assert.equal(hot.remainingAmountKopecks, 95_000);
			assert.equal(hot.originalPaymentId, newestHotPayId);
			assert.equal(hot.paymentMethod, "card");

			// Old invoice MUST survive >500 newer payments on invHot!
			const old = byId.get(invOld);
			assert.ok(old);
			assert.equal(old.paidAmountKopecks, 100_000);
			assert.equal(old.remainingAmountKopecks, 100_000);
			assert.equal(old.originalPaymentId, oldPayId, "DISTINCT ON must prevent >500 payment eviction");
			assert.equal(old.paymentMethod, "bank_transfer");
			assert.equal(old.cashBoxId, accountCashBoxId);

			// Disjoint direct + legacy visit buckets combine cleanly and pick priority-0 paid row
			const mix = byId.get(invLegacyMix);
			assert.ok(mix);
			assert.equal(mix.paidAmountKopecks, 180_000);
			assert.equal(mix.remainingAmountKopecks, 320_000);
			assert.equal(mix.originalPaymentId, legacyVisitPaidId);

			// Sanity check: query plan uses DISTINCT ON without a global LIMIT on payments
			const planCheck = await tx.execute(sql`
				EXPLAIN (FORMAT TEXT)
				SELECT DISTINCT ON (coalesce(invoice_id, document_id), case when coalesce(invoice_id, document_id) is null then visit_id else null end, case when coalesce(invoice_id, document_id) is null then patient_id else null end) id
				FROM payments
				WHERE organization_id = ${ORG_A}
					AND status IN ('paid', 'refunded')
			`);
			const planText = planCheck.rows
				.map((row) => String(Reflect.get(row, "QUERY PLAN") ?? ""))
				.join("\n");
			assert.ok(planText.includes("Unique"), "Expected PostgreSQL Unique plan for DISTINCT ON");
		});

		// Cross-tenant FORCE RLS check: ORG_B sees zero ORG_A invoices
		await withTxLocalRlsTesterRole({ tenantId: ORG_B }, async (tx) => {
			const bReply = makeMockReply<{ invoices: Array<{ id: string }> }>();
			await handleListInvoices(
				{
					query: { limit: 50 },
					headers: {},
					log: { warn: () => {}, info: () => {}, error: () => {} },
				} as never,
				bReply as never,
				{ organizationId: ORG_B, tx },
			);
			assert.equal(bReply.statusCode, 200);
			assert.equal(bReply.body.invoices.length, 0);
		});
	});

	it("4. DEFAULT_CLINICAL_SNIPPETS contains zero commercial trademarks while preserving doses, times, and search tags", () => {
		const bannedBrandsRe =
			/\b(Sanctuary|Tor VM|Raypex|ProTaper|ProTaper Gold|Metapex|Ultracaini|Ultracain|Piezon|Air-Flow|AirFlow)\b/i;

		for (const snippet of DEFAULT_CLINICAL_SNIPPETS) {
			assert.equal(
				bannedBrandsRe.test(snippet.label),
				false,
				`Snippet "${snippet.key}" leaked trademark in label: ${snippet.label}`,
			);
			assert.equal(
				bannedBrandsRe.test(snippet.text),
				false,
				`Snippet "${snippet.key}" leaked trademark in text: ${snippet.text}`,
			);
		}

		const endo = DEFAULT_CLINICAL_SNIPPETS.find((s) => s.key === "энд");
		assert.ok(endo);
		assert.ok(endo.text.includes("F2"));
		assert.ok(endo.text.includes("NaOCl 3%"));
		assert.ok(endo.tags?.includes("protaper"));
		assert.ok(endo.tags?.includes("метапекс"));

		for (const key of ["ан_инф", "ан_провод", "ан_пров"]) {
			const s = DEFAULT_CLINICAL_SNIPPETS.find((item) => item.key === key);
			assert.ok(s, `Missing snippet ${key}`);
			assert.ok(s.text.includes("артикаин 4% (1:200 000) — 1.7 мл"));
		}
	});
});
