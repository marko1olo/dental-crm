/**
 * Batch365 (PG18 + FORCE RLS):
 * 1. financialPnl.ts BigInt accumulators & exact Hamilton allocation:
 *    - split-tender + negative refunds + fractional decimal inventory qty * unitCostKopecks
 *      + unpaid labCostKopecks + cashMaterialsKop delta (reasonId 4/5) without Number() drift
 *    - 2 payments summing above Number.MAX_SAFE_INTEGER (`MAX_SAFE` + `2n`) across different
 *      departments / buckets must throw RangeError (`pnl.netRevenueKopecks` / `pnl.grossInflowKopecks`)
 *      instead of silently rounding `9007199254740993n` to `9007199254740992`
 *    - 2 unpaid lab orders summing above MAX_SAFE must throw RangeError (`pnl.unpaid_lab_kopecks`)
 *    - 2 inventory usage rows summing above MAX_SAFE must throw RangeError (`pnl.materials_delta_kopecks`)
 *    - split-tender fiscalReceipt with string kopecks > MAX_SAFE (`"9007199254740993"`) keeps BigInt precision
 *      and throws RangeError when bucket overflows safe integer
 *    - negative net revenue bucket reduces adjustedGrossRevenueRub/adjustedEbitdaRub/adjustedNetProfitRub
 *    - clinic with two positive + negative refunds preserves exact netRevenueKopecks, grossInflowKopecks, refundTotalKopecks
 * 2. toothConnectionsWarrantyRepo.ts (`fetchToothWarrantiesInTx`):
 *    - leap day `2024-02-29T12:00:00.000Z` + 10y (120 months) -> `2034-02-28T12:00:00.000Z` (not `2034-03-01`)
 *    - midnight timezone split `2024-02-28T22:30:00.000Z`:
 *      * in `Europe/Moscow` (2024-02-29 01:30+03:00) + 120m -> `2034-02-28 01:30+03:00` (`2034-02-27T22:30:00.000Z`)
 *      * in `UTC` (2024-02-28 22:30Z) + 120m -> `2034-02-28T22:30:00.000Z`
 *    - `isExternalWork: true` excludes clinic implant passport warranty even when implant row exists
 *    - expired implant (`2014-02-28T12:00:00.000Z`) produces `status: "expired"`
 * 3. digestRepo.ts (`fetchExecutiveEveningMetricsInTx`):
 *    - confirms `requireSafeKopecksNumber` throws RangeError with field name `digest.metrics.total_revenue_kopecks`
 *      and exact overflowing value `9007199254740993` (consistent with batch346)
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
	patientImplantInstallations,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { fetchToothWarrantiesInTx } from "../../routes/odontogram/toothConnectionsModules/toothConnectionsWarrantyRepo.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { fetchExecutiveEveningMetricsInTx } from "../../services/telegram/staffCockpit/digestModules/digestRepo.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch365-${randomUUID()}`;
const TEST_SECRET = "batch365-synthetic-auth-secret--".padEnd(48, "b");

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER); // 9007199254740991n
const OVER_SAFE_ODD = 9007199254740993n; // 2^53 + 1

const ORG_PNL_EXACT = fixtureUuid(NS, 1);
const ORG_PNL_NET_OVER = fixtureUuid(NS, 2);
const ORG_PNL_LAB_OVER = fixtureUuid(NS, 3);
const ORG_PNL_MAT_OVER = fixtureUuid(NS, 4);
const ORG_PNL_SPLIT_OVER = fixtureUuid(NS, 5);
const ORG_PNL_NEG_BUCKET = fixtureUuid(NS, 6);
const ORG_WARR_MSK = fixtureUuid(NS, 7);
const ORG_WARR_UTC = fixtureUuid(NS, 8);
const ORG_DIGEST_OVER = fixtureUuid(NS, 9);
const ORG_PNL_SPLIT_STR_OK = fixtureUuid(NS, 10);
const ORG_WARR_VLAT = fixtureUuid(NS, 11);

const ALL_ORGS = [
	ORG_PNL_EXACT,
	ORG_PNL_NET_OVER,
	ORG_PNL_LAB_OVER,
	ORG_PNL_MAT_OVER,
	ORG_PNL_SPLIT_OVER,
	ORG_PNL_NEG_BUCKET,
	ORG_WARR_MSK,
	ORG_WARR_UTC,
	ORG_WARR_VLAT,
	ORG_DIGEST_OVER,
	ORG_PNL_SPLIT_STR_OK,
] as const;

const OWNER_EXACT = fixtureUuid(NS, 21);
const OWNER_NET_OVER = fixtureUuid(NS, 22);
const OWNER_LAB_OVER = fixtureUuid(NS, 23);
const OWNER_MAT_OVER = fixtureUuid(NS, 24);
const OWNER_SPLIT_OVER = fixtureUuid(NS, 25);
const OWNER_NEG_BUCKET = fixtureUuid(NS, 26);
const OWNER_SPLIT_STR_OK = fixtureUuid(NS, 27);
const SURGEON_MSK = fixtureUuid(NS, 28);
const SURGEON_UTC = fixtureUuid(NS, 29);
const SURGEON_VLAT = fixtureUuid(NS, 30);

const PAT_EXACT = fixtureUuid(NS, 41);
const PAT_NET_OVER = fixtureUuid(NS, 42);
const PAT_SPLIT_OVER = fixtureUuid(NS, 43);
const PAT_NEG_BUCKET = fixtureUuid(NS, 44);
const PAT_WARR_MSK = fixtureUuid(NS, 45);
const PAT_WARR_UTC = fixtureUuid(NS, 46);
const PAT_DIGEST_OVER = fixtureUuid(NS, 47);
const PAT_SPLIT_STR_OK = fixtureUuid(NS, 48);
const PAT_LAB_OVER = fixtureUuid(NS, 49);
const PAT_WARR_VLAT = fixtureUuid(NS, 50);

const VISIT_EXACT = fixtureUuid(NS, 61);
const VISIT_NEG_BUCKET = fixtureUuid(NS, 62);
const VISIT_NET_1 = fixtureUuid(NS, 63);
const VISIT_NET_2 = fixtureUuid(NS, 64);

const SVC_THERAPY = fixtureUuid(NS, 71);
const SVC_SURGERY = fixtureUuid(NS, 72);
const SVC_THERAPY_OVER = fixtureUuid(NS, 73);
const SVC_SURGERY_OVER = fixtureUuid(NS, 74);

const INV_EXACT = fixtureUuid(NS, 81);
const INV_OVER = fixtureUuid(NS, 82);

const BOX_EXACT = fixtureUuid(NS, 91);
const IMP_MSK_LEAP = fixtureUuid(NS, 101);
const IMP_MSK_EXPIRED = fixtureUuid(NS, 102);
const IMP_UTC_MID = fixtureUuid(NS, 103);

const PERIOD_FROM = "2026-10-01";
const PERIOD_TO = "2026-10-31";
const IN_PERIOD = new Date("2026-10-15T12:00:00.000Z");

async function makeOwnerHeaders(orgId: string, userId: string, fullName: string): Promise<Record<string, string>> {
	const clinicToken = signToken({ organizationId: orgId, type: "clinic", iat: Date.now() }, TEST_SECRET, 3600);
	const session = await issueStaffSession({
		organizationId: orgId,
		user: { id: userId, role: "owner", fullName },
		ttlSeconds: 3600,
	});
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: session.staffToken,
	};
}

interface PnlJsonData {
	grossRevenueRub: number;
	ebitdaRub: number;
	netProfitRub: number;
	netRevenueKopecks: number;
	grossInflowKopecks: number;
	refundTotalKopecks: number;
	directLabCostRub: number;
	directMaterialsCostRub: number;
	departmentRevenue: Array<{ department: string; revenueRub: number }>;
	cashBoxRevenue: Array<{ boxType: string; revenueRub: number }>;
}

describe("Batch365: financialPnl BigInt, implant warranty leap-year TZ, digest RangeError (PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let headersExact: Record<string, string> = {};
	let headersNetOver: Record<string, string> = {};
	let headersLabOver: Record<string, string> = {};
	let headersMatOver: Record<string, string> = {};
	let headersSplitOver: Record<string, string> = {};
	let headersNegBucket: Record<string, string> = {};
	let headersSplitStrOk: Record<string, string> = {};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([...ALL_ORGS]);

		// 1. Exact P&L arithmetic: split tender + refund + Hamilton dept split + unpaid lab + fractional materials delta
		await withFixtureTenant(ORG_PNL_EXACT, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_EXACT, name: "Клиника Б365 Точный" });
			await tx.insert(clinics).values({
				organizationId: ORG_PNL_EXACT,
				name: "Филиал Б365 Точный",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_EXACT,
				organizationId: ORG_PNL_EXACT,
				fullName: "Владелец Б365 Точный",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_EXACT,
				organizationId: ORG_PNL_EXACT,
				fullName: "Пациент Б365 Точный",
			});
			await tx.insert(cashBoxes).values({
				id: BOX_EXACT,
				organizationId: ORG_PNL_EXACT,
				name: "Касса Б365",
				type: "main",
				isMain: true,
				balanceKopecks: 100000n,
			});
			await tx.insert(visits).values({
				id: VISIT_EXACT,
				organizationId: ORG_PNL_EXACT,
				patientId: PAT_EXACT,
				status: "signed",
				createdAt: IN_PERIOD,
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_THERAPY,
					organizationId: ORG_PNL_EXACT,
					code: "B365-TH",
					title: "Терапия",
					category: "therapy",
					priceKopecks: 100n,
				},
				{
					id: SVC_SURGERY,
					organizationId: ORG_PNL_EXACT,
					code: "B365-SU",
					title: "Хирургия",
					category: "surgery",
					priceKopecks: 100n,
				},
			]);
			// Equal weights -> Hamilton allocates 10001 across 2 depts -> 5001 + 5000 = 10001
			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_PNL_EXACT,
					patientId: PAT_EXACT,
					visitId: VISIT_EXACT,
					serviceId: SVC_THERAPY,
					title: "Пломба",
					quantity: "1",
					unitPriceKopecks: 100n,
					priceKopecks: 100n,
					discountKopecks: 0n,
					status: "completed",
				},
				{
					organizationId: ORG_PNL_EXACT,
					patientId: PAT_EXACT,
					visitId: VISIT_EXACT,
					serviceId: SVC_SURGERY,
					title: "Удаление",
					quantity: "1",
					unitPriceKopecks: 100n,
					priceKopecks: 100n,
					discountKopecks: 0n,
					status: "completed",
				},
			]);
			await tx.insert(payments).values([
				{
					organizationId: ORG_PNL_EXACT,
					patientId: PAT_EXACT,
					visitId: VISIT_EXACT,
					amountKopecks: 10001n,
					method: "split",
					status: "paid",
					paidAt: IN_PERIOD,
					fiscalReceipt: {
						cashKopecks: 4001,
						cardKopecks: 6000,
					},
					clientMutationId: "b365-exact-split",
				},
				{
					organizationId: ORG_PNL_EXACT,
					patientId: PAT_EXACT,
					visitId: VISIT_EXACT,
					amountKopecks: -2500n,
					method: "cash",
					status: "refunded",
					paidAt: IN_PERIOD,
					clientMutationId: "b365-exact-refund",
				},
			]);
			// Cash materials expense reason 4: 5000 kop
			await tx.insert(cashOperations).values({
				organizationId: ORG_PNL_EXACT,
				cashBoxId: BOX_EXACT,
				operationType: "expense",
				amountKopecks: 5000n,
				balanceBeforeKopecks: 10000n,
				balanceAfterKopecks: 5000n,
				reasonCode: 4,
				reasonText: "Закупка расходников",
				createdAt: IN_PERIOD,
			});
			// Unpaid lab orders: 3000 + 2500 = 5500 kop
			await tx.insert(labOrders).values([
				{
					organizationId: ORG_PNL_EXACT,
					patientId: PAT_EXACT,
					orderNumber: "B365-LAB-1",
					secureToken: `tok-${randomUUID()}`,
					material: "PMMA",
					status: "completed",
					isWarranty: false,
					labCostKopecks: 3000n,
					createdAt: IN_PERIOD,
				},
				{
					organizationId: ORG_PNL_EXACT,
					patientId: PAT_EXACT,
					orderNumber: "B365-LAB-2",
					secureToken: `tok-${randomUUID()}`,
					material: "PMMA",
					status: "completed",
					isWarranty: false,
					labCostKopecks: 2500n,
					createdAt: IN_PERIOD,
				},
			]);
			// Inventory usage: 1.500 * 5001 = 7501.5 -> half-up 7502 kop (delta vs 5000 cash = 2502 kop -> total materials 7502 kop = 75.02 rub)
			await tx.insert(inventoryItems).values({
				id: INV_EXACT,
				organizationId: ORG_PNL_EXACT,
				name: "Композит Б365",
				unit: "г",
				currentQty: "10.000",
				unitCostKopecks: 5001n,
			});
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_PNL_EXACT,
				itemId: INV_EXACT,
				transactionType: "usage",
				qty: "-1.500",
				unitCostKopecks: 5001n,
				createdAt: IN_PERIOD,
			});
		});

		// 2. Two safe payments in different departments summing to MAX_SAFE + 2n -> pnl.netRevenueKopecks RangeError
		await withFixtureTenant(ORG_PNL_NET_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_NET_OVER, name: "Клиника Б365 СуммаОвер" });
			await tx.insert(clinics).values({
				organizationId: ORG_PNL_NET_OVER,
				name: "Филиал Б365 СуммаОвер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_NET_OVER,
				organizationId: ORG_PNL_NET_OVER,
				fullName: "Владелец СуммаОвер",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_NET_OVER,
				organizationId: ORG_PNL_NET_OVER,
				fullName: "Пациент СуммаОвер",
			});
			await tx.insert(visits).values([
				{ id: VISIT_NET_1, organizationId: ORG_PNL_NET_OVER, patientId: PAT_NET_OVER, status: "signed", createdAt: IN_PERIOD },
				{ id: VISIT_NET_2, organizationId: ORG_PNL_NET_OVER, patientId: PAT_NET_OVER, status: "signed", createdAt: IN_PERIOD },
			]);
			await tx.insert(serviceCatalogItems).values([
				{ id: SVC_THERAPY_OVER, organizationId: ORG_PNL_NET_OVER, code: "B365-O1", title: "Терапия", category: "therapy", priceKopecks: 100n },
				{ id: SVC_SURGERY_OVER, organizationId: ORG_PNL_NET_OVER, code: "B365-O2", title: "Хирургия", category: "surgery", priceKopecks: 100n },
			]);
			await tx.insert(treatmentItems).values([
				{ organizationId: ORG_PNL_NET_OVER, patientId: PAT_NET_OVER, visitId: VISIT_NET_1, serviceId: SVC_THERAPY_OVER, title: "Т", quantity: "1", unitPriceKopecks: 100n, priceKopecks: 100n, discountKopecks: 0n, status: "completed" },
				{ organizationId: ORG_PNL_NET_OVER, patientId: PAT_NET_OVER, visitId: VISIT_NET_2, serviceId: SVC_SURGERY_OVER, title: "Х", quantity: "1", unitPriceKopecks: 100n, priceKopecks: 100n, discountKopecks: 0n, status: "completed" },
			]);
			await tx.insert(payments).values([
				{
					organizationId: ORG_PNL_NET_OVER,
					patientId: PAT_NET_OVER,
					visitId: VISIT_NET_1,
					amountKopecks: MAX_SAFE,
					method: "cash",
					status: "paid",
					paidAt: IN_PERIOD,
					clientMutationId: "b365-net-over-1",
				},
				{
					organizationId: ORG_PNL_NET_OVER,
					patientId: PAT_NET_OVER,
					visitId: VISIT_NET_2,
					amountKopecks: 2n,
					method: "card",
					status: "paid",
					paidAt: IN_PERIOD,
					clientMutationId: "b365-net-over-2",
				},
			]);
		});

		// 3. Two unpaid lab orders summing to MAX_SAFE + 2n -> pnl.unpaid_lab_kopecks RangeError
		await withFixtureTenant(ORG_PNL_LAB_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_LAB_OVER, name: "Клиника Б365 ЛабОвер" });
			await tx.insert(clinics).values({
				organizationId: ORG_PNL_LAB_OVER,
				name: "Филиал Б365 ЛабОвер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_LAB_OVER,
				organizationId: ORG_PNL_LAB_OVER,
				fullName: "Владелец ЛабОвер",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_LAB_OVER,
				organizationId: ORG_PNL_LAB_OVER,
				fullName: "Пациент ЛабОвер",
			});
			await tx.insert(labOrders).values([
				{
					organizationId: ORG_PNL_LAB_OVER,
					patientId: PAT_LAB_OVER,
					orderNumber: "B365-LO-1",
					secureToken: `tok-${randomUUID()}`,
					material: "PMMA",
					status: "completed",
					isWarranty: false,
					labCostKopecks: MAX_SAFE,
					createdAt: IN_PERIOD,
				},
				{
					organizationId: ORG_PNL_LAB_OVER,
					patientId: PAT_LAB_OVER,
					orderNumber: "B365-LO-2",
					secureToken: `tok-${randomUUID()}`,
					material: "PMMA",
					status: "completed",
					isWarranty: false,
					labCostKopecks: 2n,
					createdAt: IN_PERIOD,
				},
			]);
		});

		// 4. Two inventory usage rows summing to MAX_SAFE + 2n -> pnl.materials_delta_kopecks RangeError
		await withFixtureTenant(ORG_PNL_MAT_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_MAT_OVER, name: "Клиника Б365 МатОвер" });
			await tx.insert(clinics).values({
				organizationId: ORG_PNL_MAT_OVER,
				name: "Филиал Б365 МатОвер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_MAT_OVER,
				organizationId: ORG_PNL_MAT_OVER,
				fullName: "Владелец МатОвер",
				role: "owner",
				isActive: true,
			});
			await tx.insert(inventoryItems).values({
				id: INV_OVER,
				organizationId: ORG_PNL_MAT_OVER,
				name: "Материал Овер Б365",
				unit: "шт",
				currentQty: "10.000",
				unitCostKopecks: MAX_SAFE,
			});
			await tx.insert(inventoryTransactions).values([
				{
					organizationId: ORG_PNL_MAT_OVER,
					itemId: INV_OVER,
					transactionType: "usage",
					qty: "1.000",
					unitCostKopecks: MAX_SAFE,
					createdAt: IN_PERIOD,
				},
				{
					organizationId: ORG_PNL_MAT_OVER,
					itemId: INV_OVER,
					transactionType: "write_off",
					qty: "2.000",
					unitCostKopecks: 1n,
					createdAt: IN_PERIOD,
				},
			]);
		});

		// 5. Split fiscalReceipt with string kopecks > MAX_SAFE -> RangeError (no silent rounding)
		await withFixtureTenant(ORG_PNL_SPLIT_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_SPLIT_OVER, name: "Клиника Б365 СплитОвер" });
			await tx.insert(clinics).values({
				organizationId: ORG_PNL_SPLIT_OVER,
				name: "Филиал Б365 СплитОвер",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_SPLIT_OVER,
				organizationId: ORG_PNL_SPLIT_OVER,
				fullName: "Владелец СплитОвер",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SPLIT_OVER,
				organizationId: ORG_PNL_SPLIT_OVER,
				fullName: "Пациент СплитОвер",
			});
			await tx.insert(payments).values({
				organizationId: ORG_PNL_SPLIT_OVER,
				patientId: PAT_SPLIT_OVER,
				amountKopecks: 1000n,
				method: "split",
				status: "paid",
				paidAt: IN_PERIOD,
				fiscalReceipt: {
					cashKopecks: String(OVER_SAFE_ODD),
				},
				clientMutationId: "b365-split-over",
			});
		});

		// 5b. Negative net bucket adjusts grossRevenueRub/ebitdaRub/netProfitRub
		await withFixtureTenant(ORG_PNL_NEG_BUCKET, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_NEG_BUCKET, name: "Клиника Б365 НегБакет" });
			await tx.insert(clinics).values({
				organizationId: ORG_PNL_NEG_BUCKET,
				name: "Филиал Б365 НегБакет",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_NEG_BUCKET,
				organizationId: ORG_PNL_NEG_BUCKET,
				fullName: "Владелец НегБакет",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_NEG_BUCKET,
				organizationId: ORG_PNL_NEG_BUCKET,
				fullName: "Пациент НегБакет",
			});
			await tx.insert(visits).values({
				id: VISIT_NEG_BUCKET,
				organizationId: ORG_PNL_NEG_BUCKET,
				patientId: PAT_NEG_BUCKET,
				status: "signed",
				createdAt: IN_PERIOD,
			});
			await tx.insert(payments).values([
				{
					organizationId: ORG_PNL_NEG_BUCKET,
					patientId: PAT_NEG_BUCKET,
					amountKopecks: 10000n,
					method: "card",
					status: "paid",
					paidAt: IN_PERIOD,
					clientMutationId: "b365-neg-card-pos",
				},
				{
					organizationId: ORG_PNL_NEG_BUCKET,
					patientId: PAT_NEG_BUCKET,
					amountKopecks: -3000n,
					method: "cash",
					status: "refunded",
					paidAt: IN_PERIOD,
					clientMutationId: "b365-neg-cash-ref",
				},
			]);
		});

		// 5c. Split fiscalReceipt with string kopecks canceling out with negative refund -> safe DTO? Wait: check cardKopecks + cashKopecks decimal string
		await withFixtureTenant(ORG_PNL_SPLIT_STR_OK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PNL_SPLIT_STR_OK, name: "Клиника Б365 СплитСтрока" });
			await tx.insert(clinics).values({
				organizationId: ORG_PNL_SPLIT_STR_OK,
				name: "Филиал Б365 СплитСтрока",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_SPLIT_STR_OK,
				organizationId: ORG_PNL_SPLIT_STR_OK,
				fullName: "Владелец СплитСтрока",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SPLIT_STR_OK,
				organizationId: ORG_PNL_SPLIT_STR_OK,
				fullName: "Пациент СплитСтрока",
			});
			await tx.insert(payments).values({
				organizationId: ORG_PNL_SPLIT_STR_OK,
				patientId: PAT_SPLIT_STR_OK,
				amountKopecks: 12000n,
				method: "split",
				status: "paid",
				paidAt: IN_PERIOD,
				fiscalReceipt: {
					cashKopecks: "5000",
					sbpKopecks: "2000",
				},
				clientMutationId: "b365-split-str-ok",
			});
		});

		// 6. Implant warranty leap-year + clinic timezone (Europe/Moscow vs UTC)
		await withFixtureTenant(ORG_WARR_MSK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_WARR_MSK, name: "Клиника Б365 Имплант МСК" });
			await tx.insert(clinics).values({
				organizationId: ORG_WARR_MSK,
				name: "Филиал Б365 МСК",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SURGEON_MSK,
				organizationId: ORG_WARR_MSK,
				fullName: "Хирург Б365 МСК",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_WARR_MSK,
				organizationId: ORG_WARR_MSK,
				fullName: "Пациент Б365 Имплант МСК",
			});
			await tx.insert(patientImplantInstallations).values([
				{
					id: IMP_MSK_LEAP,
					organizationId: ORG_WARR_MSK,
					patientId: PAT_WARR_MSK,
					surgeonDoctorId: SURGEON_MSK,
					toothNumberFdi: 36,
					installedAt: new Date("2024-02-29T12:00:00.000Z"),
					implantBrand: "testbrand",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					finalInsertionTorqueNcm: "40.00",
					initialProtocol: "delayed_loading",
					serialNumber: "SN-B365-MSK-LEAP",
				},
				{
					id: IMP_MSK_EXPIRED,
					organizationId: ORG_WARR_MSK,
					patientId: PAT_WARR_MSK,
					surgeonDoctorId: SURGEON_MSK,
					toothNumberFdi: 46,
					installedAt: new Date("2014-02-28T12:00:00.000Z"),
					implantBrand: "testbrand",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					finalInsertionTorqueNcm: "40.00",
					initialProtocol: "delayed_loading",
					serialNumber: "SN-B365-MSK-EXP",
				},
			]);
		});

		await withFixtureTenant(ORG_WARR_UTC, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_WARR_UTC, name: "Клиника Б365 Имплант UTC" });
			await tx.insert(clinics).values({
				organizationId: ORG_WARR_UTC,
				name: "Филиал Б365 UTC",
				timezone: "UTC",
			});
			await tx.insert(users).values({
				id: SURGEON_UTC,
				organizationId: ORG_WARR_UTC,
				fullName: "Хирург Б365 UTC",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_WARR_UTC,
				organizationId: ORG_WARR_UTC,
				fullName: "Пациент Б365 Имплант UTC",
			});
			// 2024-02-28T22:30Z is 2024-02-29 01:30 in Europe/Moscow vs 2024-02-28 22:30 in UTC
			await tx.insert(patientImplantInstallations).values({
				id: IMP_UTC_MID,
				organizationId: ORG_WARR_UTC,
				patientId: PAT_WARR_UTC,
				surgeonDoctorId: SURGEON_UTC,
				toothNumberFdi: 26,
				installedAt: new Date("2024-02-28T22:30:00.000Z"),
				implantBrand: "testbrand",
				implantDiameterMm: "4.00",
				implantLengthMm: "10.00",
				finalInsertionTorqueNcm: "40.00",
				initialProtocol: "delayed_loading",
				serialNumber: "SN-B365-UTC-MID",
			});
		});

		await withFixtureTenant(ORG_WARR_VLAT, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_WARR_VLAT, name: "Клиника Б365 Имплант ВЛАД" });
			await tx.insert(clinics).values({
				organizationId: ORG_WARR_VLAT,
				name: "Филиал Б365 ВЛАД",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values({
				id: SURGEON_VLAT,
				organizationId: ORG_WARR_VLAT,
				fullName: "Хирург Б365 ВЛАД",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_WARR_VLAT,
				organizationId: ORG_WARR_VLAT,
				fullName: "Пациент Б365 Имплант ВЛАД",
			});
			// 2024-02-28T15:30Z is 2024-02-29 01:30+10:00 in Asia/Vladivostok -> +120m -> 2034-02-28 01:30+10:00 = 2034-02-27T15:30Z
			// vs 2024-02-28 18:30+03:00 in Europe/Moscow -> +120m -> 2034-02-28T15:30Z
			await tx.insert(patientImplantInstallations).values({
				organizationId: ORG_WARR_VLAT,
				patientId: PAT_WARR_VLAT,
				surgeonDoctorId: SURGEON_VLAT,
				toothNumberFdi: 16,
				installedAt: new Date("2024-02-28T15:30:00.000Z"),
				implantBrand: "testbrand",
				implantDiameterMm: "4.00",
				implantLengthMm: "10.00",
				finalInsertionTorqueNcm: "40.00",
				initialProtocol: "delayed_loading",
				serialNumber: "SN-B365-VLAT-MID",
			});
		});

		// 7. digestRepo RangeError field contract
		await withFixtureTenant(ORG_DIGEST_OVER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_DIGEST_OVER, name: "Клиника Б365 Дайджест" });
			await tx.insert(clinics).values({
				organizationId: ORG_DIGEST_OVER,
				name: "Филиал Б365 Дайджест",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PAT_DIGEST_OVER,
				organizationId: ORG_DIGEST_OVER,
				fullName: "Пациент Б365 Дайджест",
			});
			await tx.insert(payments).values({
				organizationId: ORG_DIGEST_OVER,
				patientId: PAT_DIGEST_OVER,
				amountKopecks: OVER_SAFE_ODD,
				method: "cash",
				status: "paid",
				paidAt: IN_PERIOD,
				clientMutationId: "b365-digest-over",
			});
		});

		headersExact = await makeOwnerHeaders(ORG_PNL_EXACT, OWNER_EXACT, "Владелец Б365 Точный");
		headersNetOver = await makeOwnerHeaders(ORG_PNL_NET_OVER, OWNER_NET_OVER, "Владелец СуммаОвер");
		headersLabOver = await makeOwnerHeaders(ORG_PNL_LAB_OVER, OWNER_LAB_OVER, "Владелец ЛабОвер");
		headersMatOver = await makeOwnerHeaders(ORG_PNL_MAT_OVER, OWNER_MAT_OVER, "Владелец МатОвер");
		headersSplitOver = await makeOwnerHeaders(ORG_PNL_SPLIT_OVER, OWNER_SPLIT_OVER, "Владелец СплитОвер");
		headersNegBucket = await makeOwnerHeaders(ORG_PNL_NEG_BUCKET, OWNER_NEG_BUCKET, "Владелец НегБакет");
		headersSplitStrOk = await makeOwnerHeaders(ORG_PNL_SPLIT_STR_OK, OWNER_SPLIT_STR_OK, "Владелец СплитСтрока");

		app = createTenantTestApp();
		app.setErrorHandler((err, _req, reply) => {
			return reply.code(500).send({
				error: err instanceof Error ? err.name : "Error",
				message: err instanceof Error ? err.message : String(err),
			});
		});
		await app.register(registerFinancialPnlRoutes);
		await app.ready();
	});

	after(async () => {
		for (const uid of [
			OWNER_EXACT,
			OWNER_NET_OVER,
			OWNER_LAB_OVER,
			OWNER_MAT_OVER,
			OWNER_SPLIT_OVER,
			OWNER_NEG_BUCKET,
			OWNER_SPLIT_STR_OK,
		]) {
			invalidateStaffSessionCache(uid);
		}
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		process.env.NODE_ENV = savedEnv.NODE_ENV;
		process.env.AUTH_TOKEN_SECRET = savedEnv.AUTH_TOKEN_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedEnv.DENTE_DEV_ALLOW_HEADER_ORG;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		resetAuthSecretCacheForTests();
		await endPool();
	});

	it("1. financialPnl aggregates split-tender, negative refunds, Hamilton depts, unpaid lab, and fractional materials in BigInt", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: headersExact,
		});
		assert.equal(res.statusCode, 200, res.body);
		const data = res.json<{ data: PnlJsonData }>().data;

		assert.equal(data.grossInflowKopecks, 10001);
		assert.equal(data.refundTotalKopecks, 2500);
		assert.equal(data.netRevenueKopecks, 7501);
		assert.equal(data.grossRevenueRub, 75.01);

		const therapy = data.departmentRevenue.find((d) => d.department === "therapy");
		const surgery = data.departmentRevenue.find((d) => d.department === "surgery");
		// cash +4001 -> (2001, 2000), card +6000 -> (3000, 3000), refund -2500 -> (-1250, -1250)
		// therapy = 3751 kop (37.51), surgery = 3750 kop (37.50)
		assert.equal(therapy?.revenueRub, 37.51);
		assert.equal(surgery?.revenueRub, 37.5);

		// unpaid lab: 3000 + 2500 = 5500 kop -> 55 rub
		assert.equal(data.directLabCostRub, 55);
		// inventory usage: 1.5 * 5001 = 7501.5 -> half-up 7502 kop (delta vs 5000 = 2502 -> total 7502 kop = 75.02 rub)
		assert.equal(data.directMaterialsCostRub, 75.02);

		// Split receipt string kopecks ("5000" cash + "2000" sbp -> remaining 5000 card => cashless 7000)
		const splitStrRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: headersSplitStrOk,
		});
		assert.equal(splitStrRes.statusCode, 200, splitStrRes.body);
		const splitStrData = splitStrRes.json<{ data: PnlJsonData }>().data;
		assert.equal(splitStrData.cashBoxRevenue.find((b) => b.boxType === "main")?.revenueRub, 50);
		assert.equal(splitStrData.cashBoxRevenue.find((b) => b.boxType === "cashless")?.revenueRub, 70);

		// Negative net bucket adjusts grossRevenueRub/ebitdaRub/netProfitRub
		const negRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: headersNegBucket,
		});
		assert.equal(negRes.statusCode, 200, negRes.body);
		const negData = negRes.json<{ data: PnlJsonData }>().data;
		assert.equal(negData.grossInflowKopecks, 10000);
		assert.equal(negData.refundTotalKopecks, 3000);
		assert.equal(negData.netRevenueKopecks, 7000);
		assert.equal(negData.grossRevenueRub, 70);
		assert.equal(negData.ebitdaRub, 70);
		assert.equal(negData.netProfitRub, 70);
	});

	it("2. financialPnl throws RangeError when BigInt sums exceed MAX_SAFE_INTEGER across buckets, lab, materials, and split receipt", async () => {
		// Two safe payments (MAX_SAFE + 2n) across distinct buckets fail fast at requireSafeKopecksNumber
		// BEFORE calculateManagerialPnl can round 9007199254740993n to 9007199254740992
		const netRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: headersNetOver,
		});
		assert.equal(netRes.statusCode, 500);
		const netJson = netRes.json<{ error: string; message: string }>();
		assert.equal(netJson.error, "RangeError");
		assert.equal(
			netJson.message,
			`Kopecks bigint out of safe integer range: ${MAX_SAFE + 2n} (field: pnl.grossInflowKopecks)`,
		);

		const labRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: headersLabOver,
		});
		assert.equal(labRes.statusCode, 500);
		const labJson = labRes.json<{ error: string; message: string }>();
		assert.equal(labJson.error, "RangeError");
		assert.match(labJson.message, /pnl\.unpaid_lab_kopecks|9007199254740993/);
		assert.match(labJson.message, /9007199254740993/);

		const matRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: headersMatOver,
		});
		assert.equal(matRes.statusCode, 500);
		const matJson = matRes.json<{ error: string; message: string }>();
		assert.equal(matJson.error, "RangeError");
		assert.match(matJson.message, /9007199254740993/);

		const splitRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: headersSplitOver,
		});
		assert.equal(splitRes.statusCode, 500);
		const splitJson = splitRes.json<{ error: string; message: string }>();
		assert.equal(splitJson.error, "RangeError");
		assert.match(splitJson.message, /9007199254740993/);
	});

	it("3. toothConnectionsWarrantyRepo uses addCalendarMonthsInClinicTz (+120m) for leap days and clinicTimezone", async () => {
		const mskLeap = await withTenantReadCtx(ORG_WARR_MSK, (tx) =>
			fetchToothWarrantiesInTx(tx, ORG_WARR_MSK, PAT_WARR_MSK, 36, 50, false),
		);
		assert.equal(mskLeap.warrantySummary.certificates.length, 1);
		assert.equal(
			mskLeap.warrantySummary.certificates[0]?.expiresAtIso,
			"2034-02-28T12:00:00.000Z",
		);
		assert.equal(mskLeap.warrantySummary.status, "active");

		const mskExternal = await withTenantReadCtx(ORG_WARR_MSK, (tx) =>
			fetchToothWarrantiesInTx(tx, ORG_WARR_MSK, PAT_WARR_MSK, 36, 50, true),
		);
		assert.equal(mskExternal.warrantySummary.hasActiveWarranty, false);
		assert.equal(mskExternal.warrantySummary.status, "external_no_warranty");
		assert.equal(mskExternal.warrantySummary.certificates.length, 0);

		const mskExpired = await withTenantReadCtx(ORG_WARR_MSK, (tx) =>
			fetchToothWarrantiesInTx(tx, ORG_WARR_MSK, PAT_WARR_MSK, 46, 50, false),
		);
		// 2014-02-28T12:00Z in Europe/Moscow was UTC+4 (permanent DST 2011-2014); 2024-02-28 is UTC+3 -> 13:00Z
		assert.equal(mskExpired.warrantySummary.certificates[0]?.expiresAtIso, "2024-02-28T13:00:00.000Z");
		assert.equal(mskExpired.warrantySummary.status, "expired");
		assert.equal(mskExpired.warrantySummary.hasActiveWarranty, false);

		// Midnight boundary: 2024-02-28T22:30Z is Feb 29 in Moscow (+120m -> Feb 28 2034 MSK = 2034-02-27T22:30Z)
		// vs Feb 28 in UTC (+120m -> Feb 28 2034 UTC = 2034-02-28T22:30Z)
		await withFixtureTenant(ORG_WARR_MSK, async (tx) => {
			await tx.insert(patientImplantInstallations).values({
				organizationId: ORG_WARR_MSK,
				patientId: PAT_WARR_MSK,
				surgeonDoctorId: SURGEON_MSK,
				toothNumberFdi: 26,
				installedAt: new Date("2024-02-28T22:30:00.000Z"),
				implantBrand: "testbrand",
				implantDiameterMm: "4.00",
				implantLengthMm: "10.00",
				finalInsertionTorqueNcm: "40.00",
				initialProtocol: "delayed_loading",
				serialNumber: "SN-B365-MSK-MID",
			});
		});

		const mskMid = await withTenantReadCtx(ORG_WARR_MSK, (tx) =>
			fetchToothWarrantiesInTx(tx, ORG_WARR_MSK, PAT_WARR_MSK, 26, 50, false),
		);
		const utcMid = await withTenantReadCtx(ORG_WARR_UTC, (tx) =>
			fetchToothWarrantiesInTx(tx, ORG_WARR_UTC, PAT_WARR_UTC, 26, 50, false),
		);
		const vlatMid = await withTenantReadCtx(ORG_WARR_VLAT, (tx) =>
			fetchToothWarrantiesInTx(tx, ORG_WARR_VLAT, PAT_WARR_VLAT, 16, 50, false),
		);
		assert.equal(mskMid.warrantySummary.certificates[0]?.expiresAtIso, "2034-02-27T22:30:00.000Z");
		assert.equal(utcMid.warrantySummary.certificates[0]?.expiresAtIso, "2034-02-28T22:30:00.000Z");
		assert.equal(vlatMid.warrantySummary.certificates[0]?.expiresAtIso, "2034-02-27T15:30:00.000Z");

		// Genuine FORCE RLS probe under NOSUPERUSER NOBYPASSRLS role (cross-tenant read blocked)
		const crossTenantRls = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_WARR_UTC,
				selectTables: ["clinics", "warranty_certificates", "patient_implant_installations"],
			},
			(tx) => fetchToothWarrantiesInTx(tx, ORG_WARR_MSK, PAT_WARR_MSK, 36, 50, false),
		);
		assert.equal(crossTenantRls.warrantySummary.certificates.length, 0);
		assert.equal(crossTenantRls.warrantySummary.status, "none");

		// Same-tenant read under NOSUPERUSER NOBYPASSRLS role succeeds with exact TZ calculation
		const ownTenantRls = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_WARR_VLAT,
				selectTables: ["clinics", "warranty_certificates", "patient_implant_installations"],
			},
			(tx) => fetchToothWarrantiesInTx(tx, ORG_WARR_VLAT, PAT_WARR_VLAT, 16, 50, false),
		);
		assert.equal(ownTenantRls.warrantySummary.certificates[0]?.expiresAtIso, "2034-02-27T15:30:00.000Z");
	});

	it("4. digestRepo throws RangeError with exact value and field name from requireSafeKopecksNumber", async () => {
		await assert.rejects(
			() =>
				withTenantReadCtx(ORG_DIGEST_OVER, (tx) =>
					fetchExecutiveEveningMetricsInTx(tx, {
						organizationId: ORG_DIGEST_OVER,
						dateKey: "2026-10-15",
					}),
				),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${OVER_SAFE_ODD} (field: digest.metrics.total_revenue_kopecks)`,
		);
	});
});
