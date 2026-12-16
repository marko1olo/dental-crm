/**
 * apps/api/src/tests/compliance/s30PlanDiscountAndInvoiceConsistency.test.ts
 *
 * S30 Чинильщик: красно-зелёные пробы домена «Планы лечения, цены и скидки».
 *
 * S30-F-01 [P0] setPlanDiscountMode: скидка должна считаться от СТРОКИ
 * (unit × quantity), синхронно в `discount` И `discountKopecks`, а
 * `planDiscountKopecks` — из фактических строчных скидок; итог утверждённой
 * сметы обязан совпадать со счётом (createInvoiceForApprovedPlan).
 *
 * S30-F-04 [P1] Создание плана: приоритет скидок — канонический
 * calculateEffectivePlanDiscount (процент приоритетнее рубля), а не локальная
 * копия с обратным приоритетом.
 *
 * S30-F-02 [P1] Create-контракт: discountMode/priceFreezePolicy — строгие
 * enum'ы, опечатка не доезжает до БД молча.
 *
 * S30-F-07 [P1] Слепок заморозки цен снимается с BIGINT-копеек
 * (priceKopecks/discountKopecks), рублёвые поля — производные.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	organizations,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/planApprovedInvoiceService.js";
import { registerOdontogramRoutes } from "../../routes/odontogram.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "s30PlanDiscountInvoiceConsistency";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
const PATIENT_ID = fixtureUuid(NAMESPACE, 10);

describe("S30: Планы лечения — скидки, заморозка цен и консистентность счёта", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let doctorToken = "";
	let databaseReady = true;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";

		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				databaseReady = false;
				return;
			}
			throw err;
		}

		app = await createTenantTestApp();
		await registerPatientRoutes(app);
		await registerOdontogramRoutes(app);
		await app.register(treatmentPlanRoutes);
		await app.ready();

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret);
		doctorToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" },
			secret,
		);

		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника S30 (скидки и смета)",
			});
			await db.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Д-р Сметкин С. С.",
				role: "doctor",
				isActive: true,
			});
			await db.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Скидкин П. П.",
				birthDate: "1985-03-03",
				phone: "+79995556677",
			});
		});
	});

	after(async () => {
		if (app) {
			try {
				await app.close();
			} catch (err) {
				console.warn("[S30] app.close() failed:", err);
			}
		}
		if (databaseReady) {
			try {
				await purgeFixtureOrganizations([ORG_ID]);
			} catch (err) {
				console.error("[S30] fixture purge failed:", err);
				throw err;
			}
		}
	});

	/**
	 * Смета-пример из досье S30-F-01: одна позиция 1 000 ₽ × 3, скидка плана 10%.
	 * Контракт patientDebtCore: скидка задана СТРОКОЙ целиком → 10% от 3 000 ₽ = 300 ₽,
	 * строка = 2 700 ₽. Счёт обязан совпасть со сметой.
	 */
	async function seedPlanWithItem(planId: string, overrides?: { priceRub?: number; priceKopecks?: bigint }) {
		const priceRub = overrides?.priceRub ?? 1000;
		const priceKopecks = overrides?.priceKopecks ?? BigInt(priceRub * 100);
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(treatmentPlans).values({
				id: planId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				name: "План S30 — согласованность скидки",
				status: "Approved",
				approvedAt: new Date(),
				totalPrice: "3000.00",
				totalPriceKopecks: 300_000n,
				discountMode: "plan_fixed",
				version: 1,
			});
			await db.insert(treatmentPlanItemsNew).values({
				organizationId: ORG_ID,
				planId,
				priceId: "custom::Позиция S30",
				toothNumber: 16,
				quantity: 3,
				price: priceRub.toFixed(2),
				discount: "0",
				priceKopecks,
				discountKopecks: 0n,
				phase: 1,
			});
		});
	}

	function discountModeUrl(planId: string): string {
		return `/api/patients/${PATIENT_ID}/treatment-plans/${planId}/discount-mode`;
	}

	function authHeaders() {
		return {
			"x-dente-clinic-token": clinicToken,
			"x-dente-staff-token": doctorToken,
		};
	}

	it("S30-F-01: скидка 10% на строке 1000₽×3 → строчная скидка 300₽, discountKopecks синхронен, смета = счёт", async (t) => {
		if (!databaseReady) {
			t.skip("PostgreSQL недоступен");
			return;
		}

		const planId = fixtureUuid(NAMESPACE, 30);
		await seedPlanWithItem(planId);

		const res = await app.inject({
			method: "POST",
			url: discountModeUrl(planId),
			headers: authHeaders(),
			payload: { discountMode: "plan_fixed", planDiscountPercent: 10 },
		});
		assert.equal(res.statusCode, 200, `Ожидался 200, получено ${res.statusCode}: ${res.body}`);
		assert.equal(res.json().totalPriceRub, 2700, "строка 3000₽ − 10% = 2700₽");
		assert.equal(res.json().totalDiscountRub, 300, "скидка строки = 10% от 3000₽ = 300₽");

		// Строки: скидка строчная (300₽), а не пер-юнит (100₽); копейки синхронны рублям
		const [item] = await db
			.select()
			.from(treatmentPlanItemsNew)
			.where(eq(treatmentPlanItemsNew.planId, planId));
		assert.equal(item.discount, "300.00", "скидка от СТРОКИ (unit×qty), а не за единицу");
		assert.equal(Number(item.discountKopecks), 30_000, "discountKopecks синхронен discount");
		assert.equal(Number(item.priceKopecks), 100_000);

		// План: общая скидка — сумма фактических строчных скидок (300₽, а не 300₽×qty)
		const [plan] = await db.select().from(treatmentPlans).where(eq(treatmentPlans.id, planId));
		assert.equal(Number(plan.planDiscountKopecks), 30_000);
		assert.equal(Number(plan.totalPriceKopecks), 270_000);

		// Смета = счёт: счёт утверждённого плана строится по тем же копейкам строк
		const invoice = await createInvoiceForApprovedPlan(db, {
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			planId,
			planName: plan.name,
			discountMode: plan.discountMode,
			planDiscountPercent: Number(plan.planDiscountPercent ?? 0),
			planDiscountKopecks: plan.planDiscountKopecks,
			totalPriceKopecks: plan.totalPriceKopecks,
		});
		assert.equal(invoice.totalAmountRub, 2700, "итог счёта обязан совпасть с итогом сметы");
	});

	it("S30-F-01: режим none обнуляет скидку синхронно в рублях и копейках", async (t) => {
		if (!databaseReady) {
			t.skip("PostgreSQL недоступен");
			return;
		}

		const planId = fixtureUuid(NAMESPACE, 31);
		await seedPlanWithItem(planId);

		const res = await app.inject({
			method: "POST",
			url: discountModeUrl(planId),
			headers: authHeaders(),
			payload: { discountMode: "none" },
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json().totalPriceRub, 3000);

		const [item] = await db
			.select()
			.from(treatmentPlanItemsNew)
			.where(eq(treatmentPlanItemsNew.planId, planId));
		assert.equal(item.discount, "0.00");
		assert.equal(Number(item.discountKopecks), 0, "discountKopecks не должен оставаться протухшим");
	});

	it("S30-F-07: слепок заморозки цен берёт копейки из BIGINT, а не из float-рублей", async (t) => {
		if (!databaseReady) {
			t.skip("PostgreSQL недоступен");
			return;
		}

		const planId = fixtureUuid(NAMESPACE, 32);
		// Симуляция рассинхрона dual-write: numeric отстаёт от BIGINT-копеек.
		await seedPlanWithItem(planId, { priceRub: 999, priceKopecks: 100_000n });

		const { issuePriceFreezeToken } = await import("../../db/priceFreezeTokensQuery.js");
		const token = await issuePriceFreezeToken(db, {
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			planId,
			policyKind: "standard_30_days",
		});

		assert.equal(token.itemsCount, 1);
		const frozen = (token as unknown as { frozenPrices?: unknown }).frozenPrices;
		assert.equal(frozen, undefined, "функция возвращает itemsCount; слепок читаем через GET");

		const statusRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/treatment-plans/${planId}/price-freeze`,
			headers: authHeaders(),
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		const prices = statusRes.json().token.frozenPrices as Array<{
			lockedUnitPriceRub: number;
			lockedUnitPriceKopecks: number;
		}>;
		assert.equal(prices.length, 1);
		assert.equal(
			prices[0].lockedUnitPriceKopecks,
			100_000,
			"юридический слепок фиксирует BIGINT-копейки (1000.00₽), а не устаревший numeric",
		);
		assert.equal(prices[0].lockedUnitPriceRub, 1000, "рубль — производный от копеек");
	});

	it("S30-F-02/F-04: create — строгий enum discountMode и канонический приоритет скидки (процент > рубль)", async (t) => {
		if (!databaseReady) {
			t.skip("PostgreSQL недоступен");
			return;
		}

		// Опечатка режима не должна молча доезжать до БД
		const typoRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: authHeaders(),
			payload: {
				patientId: PATIENT_ID,
				name: "План с опечаткой режима",
				discountMode: "Plan_Fixed",
				items: [{ price: 1000, quantity: 1 }],
			},
		});
		assert.equal(
			typoRes.statusCode,
			400,
			`опечатка discountMode должна отлониться на валидации, получено ${typoRes.statusCode}: ${typoRes.body}`,
		);

		// Канонический приоритет: приBoth rub и percent — процент, как в апдейте/счёте
		const createRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: authHeaders(),
			payload: {
				patientId: PATIENT_ID,
				name: "План S30 — приоритет скидки",
				discountMode: "plan_fixed",
				planDiscountRub: 5000,
				planDiscountPercent: 10,
				items: [{ price: 1000, quantity: 1 }],
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = createRes.json().treatmentPlan;
		assert.equal(
			Number(created.totalPriceKopecks),
			90_000,
			"10% от 1000₽ — процент приоритетнее рубля (канон calculateEffectivePlanDiscount)",
		);
		assert.equal(Number(created.planDiscountKopecks), 10_000);
	});
});
