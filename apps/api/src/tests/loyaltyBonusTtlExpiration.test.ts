/**
 * apps/api/src/tests/loyaltyBonusTtlExpiration.test.ts
 * Red Team Inquisitor Test Suite: TTL Expiration, FIFO Deduction, and JIT Evaluation [LOY-04].
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	bonusTransactions,
	organizations,
	patientBonusBalances,
	patients,
	users,
} from "../db/schema.js";
import { registerLoyaltyRoutes } from "../routes/loyalty.js";
import {
	executeBonusAccrual,
	getPatientBonusBalance,
	processExpiredBonuses,
} from "../routes/loyaltyModules/bonusBalanceService.js";
import { executeBonusRedeem } from "../routes/loyaltyModules/bonusRedemptionService.js";
import { authTokenSecret } from "../security/authSecret.js";
import { invalidateStaffSessionCache, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NAMESPACE = "loyaltyTtlExpiration";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const PATIENT_A = fixtureUuid(NAMESPACE, 2);
const PATIENT_B = fixtureUuid(NAMESPACE, 3);
const OWNER_ID = fixtureUuid(NAMESPACE, 4);

const clinicToken = signToken(
	{ organizationId: ORG_ID, role: "clinic" },
	authTokenSecret(),
	3600,
);
const ORG_HEADERS = {
	"x-dente-clinic-token": clinicToken,
	"x-organization-id": ORG_ID,
};

describe("Loyalty Bonus TTL Expiration & FIFO Red Team Inquest [LOY-04]", () => {
	let app: FastifyInstance;
	let staffHeaders: Record<string, string> = ORG_HEADERS;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Лояльности DENTE",
			});

			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				email: "owner-loyalty-ttl@dente.local",
				fullName: "Владелец Лояльности",
				role: "owner",
				isActive: true,
			});

			await tx.insert(patients).values([
				{
					id: PATIENT_A,
					organizationId: ORG_ID,
					fullName: "Пациент А (Сгорающие бонусы)",
					phone: "+79001112233",
					status: "active",
				},
				{
					id: PATIENT_B,
					organizationId: ORG_ID,
					fullName: "Пациент Б (FIFO списание)",
					phone: "+79004445566",
					status: "active",
				},
			]);
		});
		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				role: "owner",
				fullName: "Владелец Лояльности",
			},
		});
		staffHeaders = {
			...ORG_HEADERS,
			[STAFF_TOKEN_HEADER]: session.staffToken,
			authorization: `Bearer ${session.staffToken}`,
		};

		app = createTenantTestApp();
		await registerLoyaltyRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		await app?.close();
	});

	test("1. JIT TTL Evaluation: чтение баланса сжигает просроченные баллы и обновляет lifetimeExpiredPoints", async () => {
		const pastDate = new Date(Date.now() - 10 * 86400000); // 10 дней назад истекли
		const futureDate = new Date(Date.now() + 60 * 86400000); // еще 60 дней активны

		// Начисляем 500 баллов, которые УЖЕ истекли
		await executeBonusAccrual({
			orgId: ORG_ID,
			patientId: PATIENT_A,
			amountPoints: 500,
			description: "Старые баллы (истекшие)",
			txType: "accrual_promo",
			expiresAt: pastDate,
		});

		// Начисляем 1000 свежих баллов
		await executeBonusAccrual({
			orgId: ORG_ID,
			patientId: PATIENT_A,
			amountPoints: 1000,
			description: "Свежие баллы",
			txType: "accrual_cashback",
			expiresAt: futureDate,
		});

		// Делаем вызов через API GET /api/loyalty/balance/:patientId
		const res = await app.inject({
			method: "GET",
			url: `/api/loyalty/balance/${PATIENT_A}`,
			headers: ORG_HEADERS,
		});

		assert.equal(res.statusCode, 200, `Ошибка получения баланса: ${res.body}`);
		const body = res.json();

		// Проверяем: 500 баллов сгорели, активно ровно 1000 баллов!
		assert.equal(body.activePoints, 1000, "Активные баллы должны быть ровно 1000 после сгорания 500");
		assert.equal(body.lifetimeEarnedPoints, 1500, "Всего начислено должно быть 1500");
		assert.equal(body.lifetimeExpiredPoints, 500, "Сгорело должно быть ровно 500 баллов");
		assert.equal(body.nearestExpiringPoints, 1000, "Ближайшие к сгоранию баллы — 1000");
		assert.ok(body.daysUntilNearestExpiration > 0, "Должно остаться > 0 дней до сгорания свежих баллов");

		// Проверяем таблицу bonus_transactions: появилась запись с type = 'expired'
		const txs = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(bonusTransactions)
				.where(
					and(
						eq(bonusTransactions.organizationId, ORG_ID),
						eq(bonusTransactions.patientId, PATIENT_A),
						eq(bonusTransactions.type, "expired"),
					),
				),
		);

		assert.equal(txs.length, 1, "Должна быть ровно 1 запись типа 'expired'");
		const firstTx = txs[0];
		assert.ok(firstTx);
		assert.equal(Number(firstTx.amountPoints), -500);
		assert.equal(Number(firstTx.balanceAfterPoints), 1000);
	});

	test("2. Blind-Spot #1 (FIFO): списание баллов сначала списывает ранние начисления", async () => {
		const batch1Exp = new Date(Date.now() + 10 * 86400000); // сгорит через 10 дней
		const batch2Exp = new Date(Date.now() + 90 * 86400000); // сгорит через 90 дней

		// Пациент Б: начисление 300 баллов со сроком 10 дней
		await executeBonusAccrual({
			orgId: ORG_ID,
			patientId: PATIENT_B,
			amountPoints: 300,
			description: "Ранняя пачка (10 дней)",
			txType: "accrual_promo",
			expiresAt: batch1Exp,
		});

		// Начисление 700 баллов со сроком 90 дней
		await executeBonusAccrual({
			orgId: ORG_ID,
			patientId: PATIENT_B,
			amountPoints: 700,
			description: "Поздняя пачка (90 дней)",
			txType: "accrual_cashback",
			expiresAt: batch2Exp,
		});

		// Пациент списывает 400 баллов
		const redeemRes = await executeBonusRedeem({
			orgId: ORG_ID,
			patientId: PATIENT_B,
			invoiceAmountRub: 1000,
			pointsToRedeem: 400,
			allowFullCoverage: true,
			description: "Оплата услуг клиники",
		});

		assert.equal("success" in redeemRes && redeemRes.success, true);
		assert.equal("newActivePoints" in redeemRes && redeemRes.newActivePoints, 600);

		// Проверяем unspentPoints в транзакциях:
		// Ранняя пачка (300 б.) должна быть полностью списана (unspentPoints = 0)
		// Поздняя пачка (700 б.) должна иметь остаток 600 б. (unspentPoints = 600)
		const txRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(bonusTransactions)
				.where(
					and(
						eq(bonusTransactions.organizationId, ORG_ID),
						eq(bonusTransactions.patientId, PATIENT_B),
						eq(bonusTransactions.type, "accrual_promo"),
					),
				),
		);
		assert.equal(txRows.length, 1);
		const firstTxRow = txRows[0];
		assert.ok(firstTxRow);
		assert.equal(Number(firstTxRow.unspentPoints), 0, "Ранняя пачка 300 б. должна быть списана первой в 0");

		const txRows2 = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(bonusTransactions)
				.where(
					and(
						eq(bonusTransactions.organizationId, ORG_ID),
						eq(bonusTransactions.patientId, PATIENT_B),
						eq(bonusTransactions.type, "accrual_cashback"),
					),
				),
		);
		assert.equal(txRows2.length, 1);
		const firstTxRow2 = txRows2[0];
		assert.ok(firstTxRow2);
		assert.equal(Number(firstTxRow2.unspentPoints), 600, "Из второй пачки списано 100, осталось 600");

		// Если теперь наступит дата batch1Exp + 1 день, сгорать нечему — ранние баллы уже были потрачены пациентом!
		const simFutureDate = new Date(batch1Exp.getTime() + 86400000);
		const balanceAfterDate = await getPatientBonusBalance({
			orgId: ORG_ID,
			patientId: PATIENT_B,
			asOfDate: simFutureDate,
		});

		assert.equal(balanceAfterDate?.activePoints, 600, "Баллы не должны сгореть повторно, так как ранние уже потрачены");
		assert.equal(balanceAfterDate?.lifetimeExpiredPoints, 0, "Сгоревших баллов 0");
	});

	test("3. Blind-Spot #2: Защита от отрицательного баланса при сгорании", async () => {
		const PATIENT_C = fixtureUuid(NAMESPACE, 4);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_C,
				organizationId: ORG_ID,
				fullName: "Пациент В (Защита от минуса)",
				phone: "+79007778899",
				status: "active",
			});
		});

		const pastDate = new Date(Date.now() - 5 * 86400000);

		// Создаем начисление на 1000 баллов, которое истекло
		await executeBonusAccrual({
			orgId: ORG_ID,
			patientId: PATIENT_C,
			amountPoints: 1000,
			description: "Баллы 1000",
			txType: "accrual_manual_admin",
			expiresAt: pastDate,
		});

		// Искусственно уменьшаем activePoints в balance до 200 (например, часть была списана внешней операцией)
		await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.update(patientBonusBalances)
				.set({ activePoints: "200.00" })
				.where(
					and(
						eq(patientBonusBalances.organizationId, ORG_ID),
						eq(patientBonusBalances.patientId, PATIENT_C),
					),
				),
		);

		// Сгорание не должно уводить activePoints в -800, а строго в 0!
		const res = await processExpiredBonuses(ORG_ID, new Date());
		assert.ok(res.totalExpiredPoints > 0);

		const [balance] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientBonusBalances)
				.where(
					and(
						eq(patientBonusBalances.organizationId, ORG_ID),
						eq(patientBonusBalances.patientId, PATIENT_C),
					),
				),
		);

		assert.equal(Number(balance?.activePoints), 0, "Баланс должен стать строго 0, а не уйти в минус");
		assert.equal(Number(balance?.lifetimeExpiredPoints), 200, "Списано по факту 200");
	});

	test("4. Пакетный фоновый крон-эндпоинт POST /api/loyalty/process-expired", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/loyalty/process-expired",
			headers: ORG_HEADERS,
			payload: {
				asOfDate: new Date().toISOString(),
			},
		});

		assert.equal(res.statusCode, 200, `Ошибка фонового крона: ${res.body}`);
		const body = res.json();
		assert.equal(body.success, true);
		assert.ok(typeof body.processedPatients === "number");
		assert.ok(typeof body.totalExpiredPoints === "number");
		assert.ok(typeof body.expiredTransactionsCount === "number");
	});

	test("5. [W12-FIN-03] Холд баллов резервирует unspentPoints и защищает их от сгорания при processExpiredBonuses", async () => {
		const PATIENT_HOLD = fixtureUuid(NAMESPACE, 5);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_HOLD,
				organizationId: ORG_ID,
				fullName: "Пациент Г (Защита холда от TTL)",
				phone: "+79009998877",
				status: "active",
			});
		});

		const soonExp = new Date(Date.now() + 2 * 86400000);
		await executeBonusAccrual({
			orgId: ORG_ID,
			patientId: PATIENT_HOLD,
			amountPoints: 500,
			description: "Скоро сгорающие баллы",
			txType: "accrual_promo",
			expiresAt: soonExp,
		});

		// Голый clinic_token без личной сессии сотрудника должен получать 401
		const unauthHoldRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/hold",
			headers: {
				...ORG_HEADERS,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000800",
			},
			payload: {
				patientId: PATIENT_HOLD,
				invoiceAmountRub: 1000,
				pointsToHold: 300,
				allowFullCoverage: true,
				description: "Попытка без staff-токена",
			},
		});
		assert.equal(unauthHoldRes.statusCode, 401, unauthHoldRes.body);

		// Холдируем 300 из 500 баллов с валидной сессией сотрудника
		const holdRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/hold",
			headers: {
				...staffHeaders,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000801",
			},
			payload: {
				patientId: PATIENT_HOLD,
				invoiceAmountRub: 1000,
				pointsToHold: 300,
				allowFullCoverage: true,
				description: "Холд 300 б.",
			},
		});
		assert.equal(holdRes.statusCode, 200, holdRes.body);
		const holdId = holdRes.json().holdId;

		// Наступает дата после soonExp -> сгореть должны только свободные 200 б., а 300 б. в холде защищены
		const afterExp = new Date(soonExp.getTime() + 86400000);
		await processExpiredBonuses(ORG_ID, afterExp);

		const [balAfterExp] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientBonusBalances)
				.where(and(eq(patientBonusBalances.organizationId, ORG_ID), eq(patientBonusBalances.patientId, PATIENT_HOLD))),
		);
		assert.equal(Number(balAfterExp?.activePoints), 0);
		assert.equal(Number(balAfterExp?.pendingPoints), 300);
		assert.equal(Number(balAfterExp?.lifetimeExpiredPoints), 200, "Сгореть должны только свободные 200 баллов, но не 300 в холде");

		// Подтверждаем холд -> pendingPoints становится 0, lifetimeSpentPoints = 300
		const confirmRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/confirm",
			headers: staffHeaders,
			payload: { holdId },
		});
		assert.equal(confirmRes.statusCode, 200, confirmRes.body);
		assert.equal(confirmRes.json().newPendingPoints, 0);
	});

	test("6. bonus_transactions.created_by_id records real staff userId and keeps null for system/clinicToken actions", async () => {
		const PATIENT_ACTOR = fixtureUuid(NAMESPACE, 6);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_ACTOR,
				organizationId: ORG_ID,
				fullName: "Пациент Аудита Бонусов",
				phone: "+79001119988",
				status: "active",
			});
		});

		const staffAccrueRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue",
			headers: {
				...staffHeaders,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000901",
			},
			payload: {
				patientId: PATIENT_ACTOR,
				amountPoints: 250,
				description: "Ручное начисление сотрудником",
				expiresInDays: 30,
			},
		});
		assert.equal(staffAccrueRes.statusCode, 201, staffAccrueRes.body);

		const clinicOnlyRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue",
			headers: {
				...ORG_HEADERS,
				"Idempotency-Key": "00000000-0000-7000-8000-000000000902",
			},
			payload: {
				patientId: PATIENT_ACTOR,
				amountPoints: 100,
				description: "Системное начисление без сотрудника",
				expiresInDays: 30,
			},
		});
		assert.equal(clinicOnlyRes.statusCode, 201, clinicOnlyRes.body);

		const rows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({
					description: bonusTransactions.description,
					createdById: bonusTransactions.createdById,
				})
				.from(bonusTransactions)
				.where(and(eq(bonusTransactions.organizationId, ORG_ID), eq(bonusTransactions.patientId, PATIENT_ACTOR))),
		);
		const staffRow = rows.find((r) => r.description === "Ручное начисление сотрудником");
		const sysRow = rows.find((r) => r.description === "Системное начисление без сотрудника");
		assert.equal(staffRow?.createdById, OWNER_ID);
		assert.equal(sysRow?.createdById, null);

		const [jitExpired] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ createdById: bonusTransactions.createdById })
				.from(bonusTransactions)
				.where(
					and(
						eq(bonusTransactions.organizationId, ORG_ID),
						eq(bonusTransactions.patientId, PATIENT_A),
						eq(bonusTransactions.type, "expired"),
					),
				),
		);
		assert.equal(jitExpired?.createdById, null);
	});
});
