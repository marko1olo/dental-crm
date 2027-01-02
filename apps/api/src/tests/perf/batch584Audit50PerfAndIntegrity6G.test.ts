/**
 * batch584Audit50PerfAndIntegrity6G.test.ts
 *
 * Live PG18 + Fastify + FORCE RLS 6G suite for Batch584 (Audit50-RO):
 * 1. handleUpdateInventoryItem preserves omitted expirationDate, criticalThreshold, sku, barcode,
 *    lotNumber; explicit null clears nullable fields, explicit 0 sets threshold=0, bad date -> 400.
 * 2. bankStatements replay (existingStatement branch) enforces limit(1000) + truncated=true,
 *    computes exact SQL SUM totalMatchedKopecks beyond row 1000, and rejects unsafe BIGINT (>2^53).
 * 3. nextFreeSlots filters doctorShiftRosters & scheduleTimeReservations to the merged offset windows
 *    (±1d/±2d TZ buffer), honors Asia/Vladivostok & Europe/Samara cross-midnight intervals, ignores
 *    historical 2020 rows, and respects global wildcard reservations with 0 active chairs.
 * 4. processExpiredBonuses processes >200 patients via keyset cursor batches (LIMIT 200 per short TX)
 *    without dropping records or looping infinitely on non-expired tz-window rows.
 * 5. insuranceAnalyticsHandlers returns exact Map/Set totals, matches exact & substring exclusions,
 *    and sets truncated=true + X-Dente-Truncated header when dms_guarantee_letters > 5000.
 * 6. utilizationRoutes aggregates expenses in PG18 SQL (GROUP BY reason_code, metadata->>'category')
 *    matching manual kopeck math and excluding sandbox, stornoed, and refund expenses.
 * 7. executiveDoctorsQuery returns empty initials ("") instead of phantom "ВК" when fullName is blank.
 * 8. onboardingV2 & onboarding/complete batch-insert >10 services, staff/invites, and chairs
 *    with case-insensitive service code dedup and preserved invite order.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	calculateChairHourlyCost,
	generateUuidV7,
	sha256Hex,
	shiftCalendarDay,
} from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	bankStatements,
	bankStatementTransactions,
	bonusTransactions,
	cashBoxes,
	cashOperations,
	chairs,
	clinics,
	dmsGuaranteeLetters,
	doctorShiftRosters,
	insuranceContracts,
	inventoryItems,
	organizations,
	patientBonusBalances,
	patients,
	scheduleTimeReservations,
	serviceCatalogItems,
	treatmentItems,
	userInvitations,
	users,
	visits,
} from "../../db/schema.js";
import { registerUtilizationRoutes, sumExpenseCategoryKopecks } from "../../routes/analytics/utilizationRoutes.js";
import { queryExecutiveDepartmentsAndDoctors } from "../../routes/analytics/executiveDoctorsQuery.js";
import { registerAppointmentsRoutes } from "../../routes/appointments/appointmentsMutationRoutes.js";
import { registerBankStatementsRoutes } from "../../routes/bankStatements.js";
import { registerInsuranceAnalyticsRoutes } from "../../routes/insuranceRoutes/insuranceAnalyticsHandlers.js";
import { handleUpdateInventoryItem } from "../../routes/inventory/itemCatalog/itemCatalogMutations.js";
import {
	EXPIRED_BONUS_BATCH_SIZE,
	processExpiredBonuses,
	processPatientExpiredBonuses,
} from "../../routes/loyaltyModules/bonusBalanceService.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch584-${randomUUID()}`;
const TEST_SECRET = "batch584-synthetic-secret-".padEnd(48, "k");

const ORG_INV = fixtureUuid(NS, 1);
const ORG_BANK = fixtureUuid(NS, 2);
const ORG_SLOTS = fixtureUuid(NS, 3);
const ORG_SLOTS_ZERO_CHAIRS = fixtureUuid(NS, 4);
const ORG_BONUS = fixtureUuid(NS, 5);
const ORG_DMS = fixtureUuid(NS, 6);
const ORG_UTIL = fixtureUuid(NS, 7);
const ORG_EXEC = fixtureUuid(NS, 8);
const ORG_ONB_V2 = fixtureUuid(NS, 9);
const ORG_ONB_V1 = fixtureUuid(NS, 10);

const ALL_ORGS = [
	ORG_INV,
	ORG_BANK,
	ORG_SLOTS,
	ORG_SLOTS_ZERO_CHAIRS,
	ORG_BONUS,
	ORG_DMS,
	ORG_UTIL,
	ORG_EXEC,
	ORG_ONB_V2,
	ORG_ONB_V1,
];

function formatYmdInTz(date: Date, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
}

function build1CStatement(marker: string): string {
	return `1CClientBankExchange
ВерсияФормата=1.03
Кодировка=Windows
Отправитель=ООО "ДЕНТЕ B584 ${marker}"
Получатель=Банк
ДатаСоздания=16.11.2026
ВремяСоздания=12:00:00
ДатаНачала=01.11.2026
ДатаКонца=16.11.2026
РасчСчет=40702810938000012345
СекцияРасчСчет
ДатаНачала=01.11.2026
ДатаКонца=16.11.2026
РасчСчет=40702810938000012345
НачальныйОстаток=100000.00
ВсегоПоступило=50000.00
ВсегоСписано=20000.00
КонечныйОстаток=130000.00
КонецРасчСчет
СекцияДокумент=Платежное поручение
Номер=584
Дата=05.11.2026
Сумма=50000.00
ПлательщикРасчСчет=40702810111111111111
Плательщик=ООО "Контрагент"
ПлательщикИНН=7701234567
ПлательщикКПП=770101001
ПолучательРасчСчет=40702810938000012345
Получатель=ООО "ДЕНТЕ B584 ${marker}"
ПолучательИНН=7707083893
ПолучательКПП=770701001
НазначениеПлатежа=Оплата B584 ${marker}
КонецДокумента
КонецФайла`;
}

function makeHeaders(clinicToken: string, staffToken: string, withIdem = false): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		authorization: `Bearer ${staffToken}`,
		...(withIdem ? { "idempotency-key": generateUuidV7() } : {}),
	};
}

describe("Batch584 Audit50-RO: Perf, Batching, BigInt & Partial Update Integrity (PG18 6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};

	let app: FastifyInstance;
	const createdSessions: Array<{ userId: string; orgId: string }> = [];
	const auth = new Map<string, { clinicToken: string; staffToken: string }>();

	async function seedOwner(orgId: string, name: string, userId: string) {
		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(users).values({
				id: userId,
				organizationId: orgId,
				fullName: name,
				role: "owner",
				isActive: true,
			});
		});
		const session = await issueStaffSession({
			organizationId: orgId,
			user: { id: userId, fullName: name, role: "owner" },
		});
		createdSessions.push({ userId, orgId });
		auth.set(orgId, {
			clinicToken: signToken({ organizationId: orgId }, TEST_SECRET, 3600),
			staffToken: session.staffToken,
		});
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations(ALL_ORGS);

		app = await createIdempotentTenantTestApp();
		await registerBankStatementsRoutes(app);
		await registerAppointmentsRoutes(app);
		await registerInsuranceAnalyticsRoutes(app);
		await registerUtilizationRoutes(app);
		await registerOnboardingRoutes(app);
		app.put<{ Params: { orgId: string; itemId: string } }>(
			"/_test/inventory/:orgId/:itemId",
			(req, reply) => handleUpdateInventoryItem(req.params.orgId, req.params.itemId, req.body, reply),
		);
		await app.ready();
	});

	after(async () => {
		for (const s of createdSessions) {
			invalidateStaffSessionCache(s.userId, s.orgId);
		}
		await app?.close();
		try {
			await purgeFixtureOrganizations(ALL_ORGS);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			const causeCode =
				typeof err === "object" && err !== null && "cause" in err && typeof err.cause === "object" && err.cause !== null && "code" in err.cause
					? String(err.cause.code)
					: "";
			if (!msg.includes("23503") && causeCode !== "23503") {
				throw err;
			}
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. handleUpdateInventoryItem preserves omitted expirationDate/criticalThreshold/sku/barcode/lotNumber and honors explicit null/0", async () => {
		const itemId = fixtureUuid(NS, 101);
		await withFixtureTenant(ORG_INV, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_INV, name: "Склад B584" });
			await tx.insert(inventoryItems).values({
				id: itemId,
				organizationId: ORG_INV,
				name: "Композит Исходный",
				unit: "шпр",
				criticalThreshold: "12",
				minQty: "12",
				sku: "SKU-584",
				barcode: "4600000058401",
				lotNumber: "LOT-584-A",
				expirationDate: "2028-05-15",
				unitCostKopecks: 250_000n,
				pricePerUnitKopecks: 250_000n,
				pricePerUnit: "2500",
			});
		});

		// Omitted fields must NOT be wiped to null/0
		const m1 = await app.inject({
			method: "PUT",
			url: `/_test/inventory/${ORG_INV}/${itemId}`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: { name: "Композит Переименованный" },
		});
		assert.equal(m1.statusCode, 200, m1.body);
		await withFixtureTenant(ORG_INV, async (tx) => {
			const [row] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.ok(row);
			assert.equal(row.name, "Композит Переименованный");
			assert.equal(row.expirationDate, "2028-05-15");
			assert.equal(Number(row.criticalThreshold), 12);
			assert.equal(Number(row.minQty), 12);
			assert.equal(row.sku, "SKU-584");
			assert.equal(row.barcode, "4600000058401");
			assert.equal(row.lotNumber, "LOT-584-A");
			assert.equal(row.unitCostKopecks, 250_000n);
		});

		// Explicit null clears expirationDate & sku; explicit 0 sets threshold=0; omitted barcode/lotNumber stay intact
		const m2 = await app.inject({
			method: "PUT",
			url: `/_test/inventory/${ORG_INV}/${itemId}`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				name: "Композит Очищенный",
				expirationDate: null,
				criticalThreshold: 0,
				sku: null,
			},
		});
		assert.equal(m2.statusCode, 200, m2.body);
		await withFixtureTenant(ORG_INV, async (tx) => {
			const [row] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, itemId));
			assert.ok(row);
			assert.equal(row.expirationDate, null);
			assert.equal(Number(row.criticalThreshold), 0);
			assert.equal(Number(row.minQty), 0);
			assert.equal(row.sku, null);
			assert.equal(row.barcode, "4600000058401");
			assert.equal(row.lotNumber, "LOT-584-A");
		});

		// Invalid calendar date returns 400
		const m3 = await app.inject({
			method: "PUT",
			url: `/_test/inventory/${ORG_INV}/${itemId}`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: { name: "Композит", expirationDate: "2027-02-31" },
		});
		assert.equal(m3.statusCode, 400, m3.body);
	});

	test("2. bankStatements replay caps at 1000 with truncated=true, sums matched via SQL BigInt across >1000 rows, and rejects unsafe BIGINT", async () => {
		const userId = fixtureUuid(NS, 201);
		const stmtId = fixtureUuid(NS, 202);
		const unsafeStmtId = fixtureUuid(NS, 203);
		const content = build1CStatement("REPLAY-TRUNC");
		const sourceHash = sha256Hex(content.replace(/\r\n/g, "\n").trim());
		const unsafeContent = build1CStatement("UNSAFE-BIGINT");
		const unsafeHash = sha256Hex(unsafeContent.replace(/\r\n/g, "\n").trim());

		await withFixtureTenant(ORG_BANK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BANK, name: "Банк B584" });
			await tx.insert(bankStatements).values([
				{
					id: stmtId,
					organizationId: ORG_BANK,
					sourceFilename: "big.txt",
					sourceHash,
					bankAccountNumber: "40702810938000012345",
					openingBalanceKopecks: 100_000n,
					closingBalanceKopecks: 200_000n,
					totalIncomingKopecks: 150_000n,
					totalOutgoingKopecks: 50_000n,
					transactionCount: 1005,
					matchedCount: 5,
					unmatchedCount: 1000,
				},
				{
					id: unsafeStmtId,
					organizationId: ORG_BANK,
					sourceFilename: "unsafe.txt",
					sourceHash: unsafeHash,
					bankAccountNumber: "40702810938000012345",
					openingBalanceKopecks: 9_007_199_254_740_993n,
					closingBalanceKopecks: 0n,
					totalIncomingKopecks: 0n,
					totalOutgoingKopecks: 0n,
					transactionCount: 0,
					matchedCount: 0,
					unmatchedCount: 0,
				},
			]);

			const t0 = Date.UTC(2026, 10, 1, 0, 0, 0);
			const rows: Array<typeof bankStatementTransactions.$inferInsert> = [];
			for (let i = 0; i < 1005; i++) {
				// Last 5 rows (index 1000..1004, beyond the 1000-row page!) are matched
				const isMatched = i >= 1000;
				rows.push({
					organizationId: ORG_BANK,
					statementId: stmtId,
					txFingerprint: `fp-b584-${i}`,
					documentNumber: String(i + 1),
					documentDate: "2026-11-05",
					direction: "expense",
					amountKopecks: isMatched ? 123_45n : 100n,
					matchStatus: isMatched ? "matched" : "unmatched",
					createdAt: new Date(t0 + i * 1000),
				});
			}
			for (let i = 0; i < rows.length; i += 250) {
				await tx.insert(bankStatementTransactions).values(rows.slice(i, i + 250));
			}
		});
		await seedOwner(ORG_BANK, "Бухгалтер B584", userId);
		const creds = auth.get(ORG_BANK);
		assert.ok(creds);

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/finance/bank-statements/upload",
			headers: makeHeaders(creds.clinicToken, creds.staffToken, true),
			payload: { content, filename: "big_retry.txt" },
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		const replayJson = replayRes.json<{
			deduplicated: boolean;
			truncated: boolean;
			transactions: unknown[];
			matching: { totalMatchedKopecks: number };
		}>();
		assert.equal(replayJson.deduplicated, true);
		assert.equal(replayJson.truncated, true);
		assert.equal(replayJson.transactions.length, 1000);
		assert.equal(replayJson.matching.totalMatchedKopecks, 5 * 123_45);

		const detailRes = await app.inject({
			method: "GET",
			url: `/api/finance/bank-statements/${stmtId}`,
			headers: makeHeaders(creds.clinicToken, creds.staffToken),
		});
		assert.equal(detailRes.statusCode, 200, detailRes.body);
		const detailJson = detailRes.json<{ truncated: boolean; transactions: unknown[] }>();
		assert.equal(detailJson.truncated, true);
		assert.equal(detailJson.transactions.length, 1000);

		const unsafeRes = await app.inject({
			method: "POST",
			url: "/api/finance/bank-statements/upload",
			headers: makeHeaders(creds.clinicToken, creds.staffToken, true),
			payload: { content: unsafeContent, filename: "unsafe.txt" },
		});
		assert.equal(unsafeRes.statusCode, 500, "Unsafe BIGINT (>MAX_SAFE_INTEGER) must fail loudly instead of rounding");
	});

	test("3. next-free-slots filters rosters/reservations by window, handles Asia/Vladivostok & Europe/Samara midnight, and respects 0-chair global reservation", async () => {
		const userId = fixtureUuid(NS, 301);
		const clinicId = fixtureUuid(NS, 302);
		const chairId = fixtureUuid(NS, 303);
		const patientId = fixtureUuid(NS, 304);
		const userZeroId = fixtureUuid(NS, 311);
		const clinicZeroId = fixtureUuid(NS, 312);

		const todayVlad = formatYmdInTz(new Date(), "Asia/Vladivostok");
		const day5 = shiftCalendarDay(todayVlad, 5);
		const day4 = shiftCalendarDay(todayVlad, 4);
		const day7 = shiftCalendarDay(todayVlad, 7);

		await withFixtureTenant(ORG_SLOTS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SLOTS,
				name: "Слоты Владивосток B584",
				clinicSchedule: {
					workdayStart: "08:00",
					workdayEnd: "17:00",
					workingDays: [0, 1, 2, 3, 4, 5, 6],
				},
			});
			await tx.insert(clinics).values({
				id: clinicId,
				organizationId: ORG_SLOTS,
				name: "Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(chairs).values({
				id: chairId,
				organizationId: ORG_SLOTS,
				clinicId,
				name: "Кресло Восток",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: patientId,
				organizationId: ORG_SLOTS,
				fullName: "Пациент Слоты",
				phone: "+79005840001",
			});
		});
		await seedOwner(ORG_SLOTS, "Врач Владивосток", userId);

		await withFixtureTenant(ORG_SLOTS, async (tx) => {
			// Cross-midnight appointment: 23:30 day4 -> 09:00 day5 (+10:00)
			await tx.insert(appointments).values({
				organizationId: ORG_SLOTS,
				patientId,
				doctorUserId: userId,
				chairId,
				status: "planned",
				startsAt: new Date(`${day4}T23:30:00+10:00`),
				endsAt: new Date(`${day5}T09:00:00+10:00`),
				reason: "Переход через полночь",
			});

			// In-window reservation 09:00-10:00 on day5 + historical 2020 reservation that must be ignored
			await tx.insert(scheduleTimeReservations).values([
				{
					organizationId: ORG_SLOTS,
					chairName: "Кресло Восток",
					reservationType: "maintenance",
					startTime: `${day5}T09:00:00+10:00`,
					endTime: `${day5}T10:00:00+10:00`,
					bookingLocked: true,
					note: "Стерилизация",
				},
				{
					organizationId: ORG_SLOTS,
					chairName: "Все кресла",
					reservationType: "maintenance",
					startTime: "2020-01-01T00:00:00+10:00",
					endTime: "2020-01-01T23:59:00+10:00",
					bookingLocked: true,
					note: "Архив 2020",
				},
			]);

			// In-window roster 09:30-12:00 on day7 + historical 2020 roster that must be ignored
			await tx.insert(doctorShiftRosters).values([
				{
					id: `b584-old-${randomUUID()}`,
					organizationId: ORG_SLOTS,
					clinicId,
					doctorId: userId,
					doctorName: "Врач Владивосток",
					dateIso: "2020-01-01",
					startTime: "15:00",
					endTime: "16:00",
				},
				{
					id: `b584-d7-${randomUUID()}`,
					organizationId: ORG_SLOTS,
					clinicId,
					doctorId: userId,
					doctorName: "Врач Владивосток",
					dateIso: day7,
					startTime: "09:30",
					endTime: "12:00",
				},
			]);
		});

		const creds = auth.get(ORG_SLOTS);
		assert.ok(creds);
		const res = await app.inject({
			method: "GET",
			url: `/api/appointments/next-free-slots?doctorId=${userId}&offsetsDays=5,7&durationMinutes=30`,
			headers: makeHeaders(creds.clinicToken, creds.staffToken),
		});
		assert.equal(res.statusCode, 200, res.body);
		const slots = res.json<{ slots: Array<{ offsetDays: number; localTime: string; actualDate: string }> }>().slots;
		const s5 = slots.find((s) => s.offsetDays === 5);
		const s7 = slots.find((s) => s.offsetDays === 7);
		assert.ok(s5 && s7);
		assert.equal(s5.actualDate, day5);
		assert.equal(s5.localTime, "10:00", "Must skip cross-midnight appt (08:00-09:00) and reservation (09:00-10:00)");
		assert.equal(s7.actualDate, day7);
		assert.equal(s7.localTime, "09:30", "Must honor in-window doctorShiftRoster");

		// 0 active chairs in Europe/Samara (+04:00) still blocks global wildcard reservation stored in UTC
		const todaySamara = formatYmdInTz(new Date(), "Europe/Samara");
		const samaraDay3 = shiftCalendarDay(todaySamara, 3);
		const samaraStartUtc = new Date(`${samaraDay3}T09:00:00+04:00`).toISOString();
		const samaraEndUtc = new Date(`${samaraDay3}T10:30:00+04:00`).toISOString();
		await withFixtureTenant(ORG_SLOTS_ZERO_CHAIRS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SLOTS_ZERO_CHAIRS,
				name: "Самара 0 кресел B584",
				clinicSchedule: {
					workdayStart: "09:00",
					workdayEnd: "18:00",
					workingDays: [0, 1, 2, 3, 4, 5, 6],
				},
			});
			await tx.insert(clinics).values({
				id: clinicZeroId,
				organizationId: ORG_SLOTS_ZERO_CHAIRS,
				name: "Самара",
				timezone: "Europe/Samara",
			});
			await tx.insert(scheduleTimeReservations).values({
				organizationId: ORG_SLOTS_ZERO_CHAIRS,
				chairName: "Все кресла",
				reservationType: "maintenance",
				startTime: samaraStartUtc,
				endTime: samaraEndUtc,
				bookingLocked: true,
				note: "Санация клиники",
			});
		});
		await seedOwner(ORG_SLOTS_ZERO_CHAIRS, "Врач Самара", userZeroId);
		const zeroCreds = auth.get(ORG_SLOTS_ZERO_CHAIRS);
		assert.ok(zeroCreds);
		const zeroRes = await app.inject({
			method: "GET",
			url: `/api/appointments/next-free-slots?doctorId=${userZeroId}&offsetsDays=3&durationMinutes=30`,
			headers: makeHeaders(zeroCreds.clinicToken, zeroCreds.staffToken),
		});
		assert.equal(zeroRes.statusCode, 200, zeroRes.body);
		const zeroSlot = zeroRes.json<{ slots: Array<{ localTime: string; chairId: string | null }> }>().slots[0];
		assert.ok(zeroSlot);
		assert.equal(zeroSlot.localTime, "10:30");
		assert.equal(zeroSlot.chairId, null);

		// Wide sparse offsets [0, 365] must NOT truncate day 365 behind middle-year rows
		const day365 = shiftCalendarDay(todayVlad, 365);
		await withFixtureTenant(ORG_SLOTS, async (tx) => {
			await tx.insert(scheduleTimeReservations).values({
				organizationId: ORG_SLOTS,
				chairName: "Кресло Восток",
				reservationType: "maintenance",
				startTime: `${day365}T08:00:00+10:00`,
				endTime: `${day365}T10:00:00+10:00`,
				bookingLocked: true,
				note: "Ремонт через год",
			});
		});
		const sparseRes = await app.inject({
			method: "GET",
			url: `/api/appointments/next-free-slots?doctorId=${userId}&offsetsDays=0,365&durationMinutes=30`,
			headers: makeHeaders(creds.clinicToken, creds.staffToken),
		});
		assert.equal(sparseRes.statusCode, 200, sparseRes.body);
		const sparseSlots = sparseRes.json<{ slots: Array<{ offsetDays: number; actualDate: string; localTime: string }> }>().slots;
		const slot365 = sparseSlots.find((s) => s.offsetDays === 365);
		assert.ok(slot365, "Sparse offset 365 must return a free slot");
		assert.equal(slot365.actualDate, day365);
		assert.equal(slot365.localTime, "10:00", "Day 365 reservation must be honored without middle-year truncation");
	});

	test("4. processExpiredBonuses keyset-batches >200 patients without losing records or looping on non-expired tz-window row", async () => {
		const count = EXPIRED_BONUS_BATCH_SIZE + 10; // 210 > 200
		const asOf = new Date("2026-12-10T12:00:00.000Z");
		const expiredAt = new Date("2026-12-05T12:00:00.000Z");
		// Inside +24h tzWindowCutoff, yet still in future in UTC/Moscow (must NOT expire and must NOT loop!)
		const notYetExpiredAt = new Date("2026-12-11T08:00:00.000Z");
		const keepPatientId = fixtureUuid(NS, 499);

		await withFixtureTenant(ORG_BONUS, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BONUS, name: "Бонусы B584" });
			const patRows: Array<typeof patients.$inferInsert> = [];
			const balRows: Array<typeof patientBonusBalances.$inferInsert> = [];
			const txRows: Array<typeof bonusTransactions.$inferInsert> = [];

			for (let i = 0; i < count; i++) {
				const pid = fixtureUuid(NS, 1000 + i);
				patRows.push({
					id: pid,
					organizationId: ORG_BONUS,
					fullName: `Пациент Бонус ${i}`,
					phone: `+7900584${String(i).padStart(4, "0")}`,
				});
				balRows.push({
					organizationId: ORG_BONUS,
					patientId: pid,
					activePoints: "50.00",
					lifetimeEarnedPoints: "50.00",
				});
				txRows.push({
					organizationId: ORG_BONUS,
					patientId: pid,
					amountPoints: "50.00",
					balanceAfterPoints: "50.00",
					type: "accrual_promo",
					expiresAt: expiredAt,
					unspentPoints: "50.00",
					description: "Промо 50",
				});
			}
			patRows.push({
				id: keepPatientId,
				organizationId: ORG_BONUS,
				fullName: "Пациент Не Истёк",
				phone: "+79005849999",
			});
			balRows.push({
				organizationId: ORG_BONUS,
				patientId: keepPatientId,
				activePoints: "100.00",
				lifetimeEarnedPoints: "100.00",
			});
			txRows.push({
				organizationId: ORG_BONUS,
				patientId: keepPatientId,
				amountPoints: "100.00",
				balanceAfterPoints: "100.00",
				type: "accrual_promo",
				expiresAt: notYetExpiredAt,
				unspentPoints: "100.00",
				description: "Свежие 100",
			});

			await tx.insert(patients).values(patRows);
			await tx.insert(patientBonusBalances).values(balRows);
			await tx.insert(bonusTransactions).values(txRows);
		});

		const poisonedPatientId = fixtureUuid(NS, 1005);
		const poisonRun = await processExpiredBonuses(ORG_BONUS, asOf, undefined, null, {
			processPatientFn: async (tx, orgId, patientId, date, actorId) => {
				if (patientId === poisonedPatientId) {
					// Real PostgreSQL statement error poisons the active TX unless wrapped in withSavepoint!
					await tx.execute(sql`SELECT 1 / 0`);
				}
				return processPatientExpiredBonuses(tx, orgId, patientId, date, actorId);
			},
		});
		assert.equal(poisonRun.processedPatients, count - 1);
		assert.equal(poisonRun.totalExpiredPoints, (count - 1) * 50);
		assert.equal(poisonRun.expiredTransactionsCount, count - 1);
		assert.deepEqual(poisonRun.failedPatientIds, [poisonedPatientId]);

		const cleanupRun = await processExpiredBonuses(ORG_BONUS, asOf);
		assert.equal(cleanupRun.processedPatients, 1);
		assert.equal(cleanupRun.totalExpiredPoints, 50);
		assert.equal(cleanupRun.expiredTransactionsCount, 1);

		const secondRun = await processExpiredBonuses(ORG_BONUS, asOf);
		assert.equal(secondRun.processedPatients, 0);
		assert.equal(secondRun.totalExpiredPoints, 0);

		await withFixtureTenant(ORG_BONUS, async (tx) => {
			const [keepBal] = await tx
				.select()
				.from(patientBonusBalances)
				.where(eq(patientBonusBalances.patientId, keepPatientId));
			assert.equal(Number(keepBal?.activePoints), 100);
		});
	});

	test("5. insuranceAnalyticsHandlers computes exact Map/Set exclusions & franchise totals and reports truncated=true beyond 5000 letters", async () => {
		const userId = fixtureUuid(NS, 501);
		const clinicId = fixtureUuid(NS, 502);
		const contractId = fixtureUuid(NS, 503);
		const patientId = fixtureUuid(NS, 504);
		const visitId = fixtureUuid(NS, 505);
		const todayIso = formatYmdInTz(new Date(), "Europe/Moscow");

		await withFixtureTenant(ORG_DMS, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_DMS, name: "ДМС B584" });
			await tx.insert(clinics).values({
				id: clinicId,
				organizationId: ORG_DMS,
				name: "ДМС Филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(insuranceContracts).values({
				id: contractId,
				organizationId: ORG_DMS,
				companyName: "СОГАЗ",
				coverageTherapyPct: 100,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: patientId,
				organizationId: ORG_DMS,
				fullName: "Застрахованный Тест",
				phone: "+79005841111",
				administrativeProfile: { insurancePolicyNumber: "POL-584", insuranceContractId: contractId },
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_DMS,
				patientId,
				status: "signed",
				signedAt: new Date(),
			});
			await tx.insert(dmsGuaranteeLetters).values({
				organizationId: ORG_DMS,
				contractId,
				patientId,
				patientFullName: "Застрахованный Тест",
				policyNumber: "POL-584",
				insurerKey: "sogaz",
				insurerName: "СОГАЗ",
				letterNumber: "GP-ACTIVE-1",
				issueDate: todayIso,
				validFrom: todayIso,
				validUntil: shiftCalendarDay(todayIso, 30),
				maxCoverageKopecks: 500_000n,
				usedAmountKopecks: 0n,
				franchisePct: 20,
				programExclusions: ["отбеливание"],
				status: "active",
			});
			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_DMS,
					patientId,
					visitId,
					title: "Лечение кариеса",
					quantity: "1",
					unitPriceKopecks: 100_000n,
					priceKopecks: 100_000n,
					discountKopecks: 0n,
					status: "completed",
				},
				{
					organizationId: ORG_DMS,
					patientId,
					visitId,
					title: "Кабинетное отбеливание",
					quantity: "1",
					unitPriceKopecks: 200_000n,
					priceKopecks: 200_000n,
					discountKopecks: 0n,
					status: "completed",
				},
			]);
		});
		await seedOwner(ORG_DMS, "Админ ДМС B584", userId);
		const creds = auth.get(ORG_DMS);
		assert.ok(creds);

		const smallRes = await app.inject({
			method: "GET",
			url: `/api/insurance/registry?insurerKey=sogaz&contractId=${contractId}`,
			headers: makeHeaders(creds.clinicToken, creds.staffToken),
		});
		assert.equal(smallRes.statusCode, 200, smallRes.body);
		const smallJson = smallRes.json<{
			truncated: boolean;
			totals: { totalGrossKopecks: number; totalPatientPaidKopecks: number; totalInsurerClaimKopecks: number };
		}>();
		assert.equal(smallJson.truncated, false);
		// 100_000 covered at 20% franchise -> patient 20_000, insurer 80_000; 200_000 excluded -> patient 200_000, insurer 0
		assert.equal(smallJson.totals.totalGrossKopecks, 300_000);
		assert.equal(smallJson.totals.totalPatientPaidKopecks, 220_000);
		assert.equal(smallJson.totals.totalInsurerClaimKopecks, 80_000);

		// Insert 5001 extra letters to prove real PG18 truncation detection + X-Dente-Truncated header
		await withFixtureTenant(ORG_DMS, async (tx) => {
			const bulk: Array<typeof dmsGuaranteeLetters.$inferInsert> = [];
			for (let i = 0; i < 5001; i++) {
				bulk.push({
					organizationId: ORG_DMS,
					contractId,
					patientId,
					patientFullName: "Застрахованный Тест",
					policyNumber: "POL-584",
					insurerKey: "sogaz",
					insurerName: "СОГАЗ",
					letterNumber: `GP-BULK-${i}`,
					issueDate: todayIso,
					validFrom: todayIso,
					validUntil: todayIso,
					maxCoverageKopecks: 1000n,
					usedAmountKopecks: 0n,
					status: "draft",
				});
			}
			for (let i = 0; i < bulk.length; i += 250) {
				await tx.insert(dmsGuaranteeLetters).values(bulk.slice(i, i + 250));
			}
		});

		const truncJsonRes = await app.inject({
			method: "GET",
			url: `/api/insurance/registry?insurerKey=sogaz&contractId=${contractId}`,
			headers: makeHeaders(creds.clinicToken, creds.staffToken),
		});
		assert.equal(truncJsonRes.statusCode, 200, truncJsonRes.body);
		assert.equal(truncJsonRes.json<{ truncated: boolean }>().truncated, true);

		const truncCsvRes = await app.inject({
			method: "GET",
			url: `/api/insurance/registry?insurerKey=sogaz&contractId=${contractId}&format=csv`,
			headers: makeHeaders(creds.clinicToken, creds.staffToken),
		});
		assert.equal(truncCsvRes.statusCode, 200);
		assert.equal(truncCsvRes.headers["x-dente-truncated"], "true");
	});

	test("6. utilizationRoutes SQL GROUP BY matches manual kopeck totals and excludes sandbox/refund/storno expenses", async () => {
		const userId = fixtureUuid(NS, 601);
		const clinicId = fixtureUuid(NS, 602);
		const chairId = fixtureUuid(NS, 603);
		const boxId = fixtureUuid(NS, 604);
		const sandboxPatId = fixtureUuid(NS, 605);
		const stornoedOpId = fixtureUuid(NS, 606);

		// Unit check precedence: category='rent' beats reasonCode=1 (payroll)
		const prec = sumExpenseCategoryKopecks([
			{ category: "rent", reasonCode: 1, totalKopecks: "50000" },
			{ category: null, reasonCode: 7, totalKopecks: 10000n },
		]);
		assert.equal(prec.rentKopecks, 50_000);
		assert.equal(prec.payrollKopecks, 0);
		assert.equal(prec.utilitiesKopecks, 10_000);

		const now = new Date();
		const inMonth = new Date(now.getTime() - 60_000);
		await withFixtureTenant(ORG_UTIL, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_UTIL,
				name: "Загрузка B584",
				clinicSchedule: {
					workdayStart: "09:00",
					workdayEnd: "17:00",
					workingDays: [0, 1, 2, 3, 4, 5, 6],
				},
			});
			await tx.insert(clinics).values({
				id: clinicId,
				organizationId: ORG_UTIL,
				name: "Филиал Загрузка",
				timezone: "UTC",
			});
			await tx.insert(chairs).values({
				id: chairId,
				organizationId: ORG_UTIL,
				clinicId,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(cashBoxes).values({
				id: boxId,
				organizationId: ORG_UTIL,
				name: "Основная",
				type: "main",
				balanceKopecks: 0n,
			});
			await tx.insert(patients).values({
				id: sandboxPatId,
				organizationId: ORG_UTIL,
				fullName: "Учебный Пациент",
				phone: "+79005846666",
				isTrainingSandbox: true,
			});
			await tx.insert(cashOperations).values([
				{
					organizationId: ORG_UTIL,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 1_200_000n,
					reasonCode: 100,
					metadata: { category: "rent" },
					createdAt: inMonth,
				},
				{
					organizationId: ORG_UTIL,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 800_000n,
					reasonCode: 1,
					metadata: { category: "rent" }, // category precedence -> rent
					createdAt: inMonth,
				},
				{
					organizationId: ORG_UTIL,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 300_000n,
					reasonCode: 7,
					metadata: {},
					createdAt: inMonth,
				},
				// Excluded: sandbox patient expense
				{
					organizationId: ORG_UTIL,
					cashBoxId: boxId,
					patientId: sandboxPatId,
					operationType: "expense",
					amountKopecks: 99_999_999n,
					reasonCode: 100,
					metadata: { category: "rent" },
					createdAt: inMonth,
				},
				// Excluded: refund flag
				{
					organizationId: ORG_UTIL,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 88_888_888n,
					reasonCode: 6,
					metadata: { isRefund: true, category: "marketing" },
					createdAt: inMonth,
				},
				// Excluded: stornoed expense
				{
					id: stornoedOpId,
					organizationId: ORG_UTIL,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 77_777_777n,
					reasonCode: 4,
					metadata: { category: "sanpin" },
					createdAt: inMonth,
				},
				{
					organizationId: ORG_UTIL,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 0n,
					reasonCode: 4,
					metadata: { isStorno: true, originalCashOperationId: stornoedOpId },
					createdAt: inMonth,
				},
			]);
		});
		await seedOwner(ORG_UTIL, "Владелец Загрузка B584", userId);
		const creds = auth.get(ORG_UTIL);
		assert.ok(creds);

		const utilRes = await app.inject({
			method: "GET",
			url: "/api/analytics/utilization?range=month",
			headers: makeHeaders(creds.clinicToken, creds.staffToken),
		});
		assert.equal(utilRes.statusCode, 200, utilRes.body);
		const utilData = utilRes.json<{
			data: { chairHourlyNominalCostRub: number };
		}>().data;

		const dayOfMonth = now.getUTCDate();
		const expected = calculateChairHourlyCost({
			activeChairsCount: 1,
			workingDaysPerMonth: dayOfMonth,
			workingHoursPerDay: 8,
			chairUtilizationRate: 0,
			monthlyRentRub: 20_000,
			monthlyUtilitiesRub: 3_000,
			monthlyAdministrativePayrollRub: 0,
			monthlyEquipmentDepreciationRub: 0,
			monthlySanpinSterilizationRub: 0,
			monthlyMarketingAndOtherRub: 0,
		});
		assert.equal(utilData.chairHourlyNominalCostRub, expected.hourlyCostNominalRub);
	});

	test("7. executiveDoctorsQuery does NOT emit phantom 'ВК' initials for doctor with blank fullName", async () => {
		const blankDocId = fixtureUuid(NS, 701);
		const namedDocId = fixtureUuid(NS, 702);
		const patId = fixtureUuid(NS, 703);
		const base = new Date("2026-12-10T09:00:00.000Z");

		await withFixtureTenant(ORG_EXEC, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_EXEC, name: "Инициалы B584" });
			await tx.insert(users).values([
				{ id: blankDocId, organizationId: ORG_EXEC, fullName: "   ", role: "doctor", isActive: true },
				{ id: namedDocId, organizationId: ORG_EXEC, fullName: "Иванова Мария", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values({
				id: patId,
				organizationId: ORG_EXEC,
				fullName: "Пациент Экс",
				phone: "+79005847777",
			});
			await tx.insert(appointments).values([
				{
					organizationId: ORG_EXEC,
					patientId: patId,
					doctorUserId: blankDocId,
					startsAt: base,
					endsAt: new Date(base.getTime() + 30 * 60_000),
					status: "completed",
				},
				{
					organizationId: ORG_EXEC,
					patientId: patId,
					doctorUserId: namedDocId,
					startsAt: new Date(base.getTime() + 3_600_000),
					endsAt: new Date(base.getTime() + 5_400_000),
					status: "completed",
				},
			]);
		});

		const result = await queryExecutiveDepartmentsAndDoctors(
			ORG_EXEC,
			new Date("2026-12-01T00:00:00.000Z"),
			new Date("2026-12-31T23:59:59.999Z"),
		);
		const blank = result.topDoctors.find((d) => d.doctorUserId === blankDocId);
		const named = result.topDoctors.find((d) => d.doctorUserId === namedDocId);
		assert.ok(blank && named);
		assert.equal(blank.name, "");
		assert.equal(blank.initials, "");
		assert.equal(named.initials, "ИМ");
	});

	test("8. onboarding v2 & v1 batch-insert >10 services, staff/invites, and chairs with dedup and preserved order", async () => {
		const ownerV2Id = fixtureUuid(NS, 801);
		const ownerV1Id = fixtureUuid(NS, 802);

		await withFixtureTenant(ORG_ONB_V2, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ONB_V2, name: "Онбординг V2 B584" });
		});
		await seedOwner(ORG_ONB_V2, "Владелец V2", ownerV2Id);
		const v2Creds = auth.get(ORG_ONB_V2);
		assert.ok(v2Creds);

		const selectedServices = Array.from({ length: 14 }, (_, i) => ({
			code: `SVC-${String(i + 1).padStart(2, "0")}`,
			title: `Услуга ${i + 1}`,
			category: "therapy" as const,
			specialty: "therapist" as const,
			basePriceKopecks: (i + 1) * 100_000,
			durationMinutes: 30,
		}));
		// Add case-variant duplicate code to verify dedup before batch insert
		selectedServices.push({
			code: "svc-01",
			title: "Дубль услуги 1",
			category: "therapy" as const,
			specialty: "therapist" as const,
			basePriceKopecks: 100_000,
			durationMinutes: 30,
		});

		const staffPayload = Array.from({ length: 12 }, (_, i) => ({
			fullName: `Сотрудник B584 ${i + 1}`,
			role: "doctor" as const,
			specialty: "therapist" as const,
			email: `doc${i + 1}@b584.example`,
		}));

		const chairsPayload = Array.from({ length: 12 }, (_, i) => ({
			name: `Кабинет B584-${i + 1}`,
		}));

		const v2Res = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: makeHeaders(v2Creds.clinicToken, v2Creds.staffToken, true),
			payload: {
				profile: { name: "Клиника Батч V2 B584", timezone: "Europe/Moscow" },
				mode: "clinic",
				chairs: chairsPayload,
				selectedServices,
				staff: staffPayload,
			},
		});
		assert.equal(v2Res.statusCode, 200, v2Res.body);
		const v2Json = v2Res.json<{
			servicesCreatedCount: number;
			staffCreatedCount: number;
			chairsCount: number;
			pendingInvites: Array<{ email: string }>;
		}>();
		assert.equal(v2Json.servicesCreatedCount, 14);
		assert.equal(v2Json.staffCreatedCount, 12);
		assert.equal(v2Json.chairsCount, 12);
		assert.equal(v2Json.pendingInvites.length, 12);
		assert.equal(v2Json.pendingInvites[0]?.email, "doc1@b584.example");
		assert.equal(v2Json.pendingInvites[11]?.email, "doc12@b584.example");

		await withFixtureTenant(ORG_ONB_V2, async (tx) => {
			const svcs = await tx
				.select({ code: serviceCatalogItems.code })
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_ONB_V2));
			const invites = await tx
				.select({ email: userInvitations.email })
				.from(userInvitations)
				.where(eq(userInvitations.organizationId, ORG_ONB_V2));
			assert.equal(svcs.length, 14);
			assert.equal(invites.length, 12);
		});

		// Re-submitting onboarding v2 with fresh Idempotency-Key must NOT duplicate services, staff, invites, or chairs
		const v2RepeatRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: makeHeaders(v2Creds.clinicToken, v2Creds.staffToken, true),
			payload: {
				profile: { name: "Клиника Батч V2 B584", timezone: "Europe/Moscow" },
				mode: "clinic",
				chairs: chairsPayload,
				selectedServices,
				staff: staffPayload,
			},
		});
		assert.equal(v2RepeatRes.statusCode, 200, v2RepeatRes.body);
		const v2RepeatJson = v2RepeatRes.json<{
			servicesCreatedCount: number;
			staffCreatedCount: number;
			chairsCount: number;
		}>();
		assert.equal(v2RepeatJson.servicesCreatedCount, 0);
		assert.equal(v2RepeatJson.staffCreatedCount, 0);
		assert.equal(v2RepeatJson.chairsCount, 12);

		// Onboarding v1 batch chair inserts with duplicate name dedup
		await withFixtureTenant(ORG_ONB_V1, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ONB_V1, name: "Онбординг V1 B584" });
		});
		await seedOwner(ORG_ONB_V1, "Владелец V1", ownerV1Id);
		const v1Creds = auth.get(ORG_ONB_V1);
		assert.ok(v1Creds);

		const v1Chairs = Array.from({ length: 11 }, (_, i) => ({ name: `Кресло V1-${i + 1}` }));
		v1Chairs.push({ name: "Кресло V1-1" });

		const v1Res = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: makeHeaders(v1Creds.clinicToken, v1Creds.staffToken, true),
			payload: {
				profile: { clinicName: "Клиника Батч V1 B584", timezone: "Europe/Moscow" },
				chairs: v1Chairs,
			},
		});
		assert.equal(v1Res.statusCode, 200, v1Res.body);

		await withFixtureTenant(ORG_ONB_V1, async (tx) => {
			const rows = await tx
				.select({ name: chairs.name })
				.from(chairs)
				.where(eq(chairs.organizationId, ORG_ONB_V1));
			assert.equal(rows.length, 11);
		});
	});
});
