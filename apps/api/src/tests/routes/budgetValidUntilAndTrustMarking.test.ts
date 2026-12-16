/**
 * F31 / R20 P1-4 — Гейт срока годности сметы (validUntil) и честная маркировка
 * уровня доверия подписи при authMethod:"none".
 *
 * ДО (дефект): протухшую смету можно подписать (200); подпись без верификации
 * личности неотличима от верифицированной ПЭП.
 * ПОСЛЕ (фикс): протухшая смета — 410 BudgetExpired с датой истечения; подпись
 * при authMethod:"none" несёт trustLevel "anonymous_consent" (НЕ ПЭП) в jsonb
 * подписи и в аудите; легитимный анонимный флоу остаётся рабочим; верифициро-
 * ванный путь помечается "verified".
 *
 * Сервер решает бизнес-правило, не клиент: гейт живёт в сервисе внутри
 * FOR UPDATE-транзакции, сравнение — по календарному дню в поясе клиники.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	organizations,
	patients,
	portalBudgetTokens,
	treatmentPlans,
} from "../../db/schema.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { PortalBudgetService } from "../../services/portalBudgetService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "budgetValidUntilTrustMarking";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const PATIENT_ID = fixtureUuid(NAMESPACE, 2);
const PLAN_ID = fixtureUuid(NAMESPACE, 3);

const FAKE_SIGNATURE =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** Календарный день в поясе клиники (дефолт clinics.timezone — Europe/Samara). */
function dayKeyInClinicTz(moment: Date, offsetDays = 0): string {
	const shifted = new Date(moment.getTime() + offsetDays * 86_400_000);
	const samara = new Intl.DateTimeFormat("en-CA", {
		timeZone: "Europe/Samara",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(shifted);
	return samara;
}

describe("F31: budget validUntil expiry gate + anonymous consent trust marking", () => {
	let app: FastifyInstance;

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.NODE_ENV = "development";

		app = createTenantTestApp();
		await app.register(publicBudgetRoutes);
		await app.ready();

		try {
			await db.delete(portalBudgetTokens).where(eq(portalBudgetTokens.organizationId, ORG_ID));
			await db.delete(treatmentPlans).where(eq(treatmentPlans.id, PLAN_ID));
			await purgeFixtureOrganizations([ORG_ID]);

			await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(organizations)
					.values({ id: ORG_ID, name: "Клиника ДЕНТЕ F31" })
					.onConflictDoNothing();
				// Пациент БЕЗ телефона и даты рождения → resolveAuthMethod = "none"
				await db
					.insert(patients)
					.values({
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Орлова Елена Викторовна",
					})
					.onConflictDoNothing();
				await db.insert(treatmentPlans).values({
					id: PLAN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "План F31",
					title: "План F31",
					status: "Draft",
					totalPrice: "10000.00",
					totalPriceKopecks: 1_000_000n,
				});
			});
		} catch (err) {
			console.error("Fixture setup failure:", err);
			throw err;
		}
	});

	after(async () => {
		try {
			await db.delete(portalBudgetTokens).where(eq(portalBudgetTokens.organizationId, ORG_ID));
			await db.delete(treatmentPlans).where(eq(treatmentPlans.id, PLAN_ID));
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (cleanupErr) {
			console.error("Fixture cleanup failure:", cleanupErr);
		}
		await app.close();
	});

	async function readTokenRow(token: string) {
		return withTenantReadCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select()
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, token))
				.limit(1);
			return row ?? null;
		});
	}

	async function readLatestAuditReason(entityId: string): Promise<string | null> {
		return withTenantReadCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select({ reason: auditEvents.reason })
				.from(auditEvents)
				.where(and(eq(auditEvents.action, "BUDGET_SIGNED_REMOTE"), eq(auditEvents.entityId, entityId)))
				.orderBy(desc(auditEvents.createdAt))
				.limit(1);
			return row?.reason ?? null;
		});
	}

	test("1. ПОСЛЕ: подпись протухшей сметы — 410 BudgetExpired с датой истечения (до фикса: 200)", async () => {
		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			patientFirstName: "Елена",
			doctorName: "Д-р F31",
			clinicName: "Клиника ДЕНТЕ F31",
			authMethod: "none",
			validUntil: new Date(Date.now() - 24 * 3600_000).toISOString(), // вчера
			items: [{ title: "Лечение", toothNumber: 46, priceRub: 10000 }],
			totalPriceRub: 10000,
		});

		const res = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${gen.token}/sign`,
			payload: { signaturePng: FAKE_SIGNATURE, signerName: "Орлова Елена" },
		});

		assert.equal(res.statusCode, 410);
		const body = JSON.parse(res.payload);
		assert.equal(body.error, "BudgetExpired");
		assert.ok(
			/\d{2}\.\d{2}\.\d{4}/.test(body.validUntil ?? ""),
			"отказ обязан содержать дату истечения",
		);
		assert.ok(
			/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/.test(body.attemptedAt ?? ""),
			"отказ обязан содержать дату попытки",
		);

		// Смета не подписана: статус не принят, план не утверждён
		const row = await readTokenRow(gen.token);
		assert.notEqual(row?.status, "accepted");
		const [plan] = await db
			.select({ status: treatmentPlans.status })
			.from(treatmentPlans)
			.where(eq(treatmentPlans.id, PLAN_ID));
		assert.notEqual(plan?.status, "Approved");
	});

	test("2. ГРАНИЦА: смета, действующая до конца сегодняшнего дня, подписывается легитимно", async () => {
		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			patientFirstName: "Елена",
			doctorName: "Д-р F31",
			clinicName: "Клиника ДЕНТЕ F31",
			authMethod: "none",
			// +1 час: тот же или следующий календарный день в поясе клиники —
			// гейт по календарному дню пропускает, гейт по сырым UTC-мгновениям
			// (неправильный) мог бы отрезать
			validUntil: new Date(Date.now() + 3600_000).toISOString(),
			items: [{ title: "Лечение", toothNumber: 46, priceRub: 10000 }],
			totalPriceRub: 10000,
		});

		const res = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${gen.token}/sign`,
			payload: { signaturePng: FAKE_SIGNATURE, signerName: "Орлова Елена" },
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.payload);
		assert.equal(body.status, "accepted");
	});

	test("3. ПОСЛЕ: аноним без верификации — подпись маркирована anonymous_consent, НЕ ПЭП (до фикса: ПЭП-класс)", async () => {
		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			patientFirstName: "Елена",
			doctorName: "Д-р F31",
			clinicName: "Клиника ДЕНТЕ F31",
			authMethod: "none",
			validUntil: new Date(Date.now() + 24 * 3600_000).toISOString(),
			items: [{ title: "Лечение", toothNumber: 46, priceRub: 10000 }],
			totalPriceRub: 10000,
		});

		// Анонимный флоу: НИКАКОЙ верификации, сразу подписание — обязан работать
		const res = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${gen.token}/sign`,
			payload: { signaturePng: FAKE_SIGNATURE, signerName: "Орлова Елена" },
		});

		assert.equal(res.statusCode, 200, "легитимный анонимный флоу обязан остаться зелёным");
		const body = JSON.parse(res.payload);
		assert.equal(body.status, "accepted");

		// Честная маркировка уровня доверия в результирующем документе (jsonb подписи)
		const row = await readTokenRow(gen.token);
		assert.equal(row?.status, "accepted");
		const signature = row?.signature as Record<string, unknown> | null;
		assert.equal(signature?.trustLevel, "anonymous_consent");
		assert.equal(signature?.legalSignatureClass, "anonymous_click_consent");
		assert.notEqual(signature?.legalSignatureClass, "pep_63fz_portal");

		// Аудит честно называет подпись анонимным согласием
		const reason = await readLatestAuditReason(PLAN_ID);
		assert.ok(reason?.includes("анонимное согласие"), `аудит обязан маркировать анонимное согласие: ${reason}`);
		assert.ok(reason?.includes("НЕ ПЭП"), `аудит обязан отрицать ПЭП: ${reason}`);

		// План утверждён — легитимный бизнес-исход сохранён
		const [plan] = await db
			.select({ status: treatmentPlans.status })
			.from(treatmentPlans)
			.where(eq(treatmentPlans.id, PLAN_ID));
		assert.equal(plan?.status, "Approved");
	});

	test("4. ПОСЛЕ: верифицированный путь (phone_last4) — trustLevel verified, регрессии нет", async () => {
		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			patientPhone: "+7 (999) 555-31-31",
			patientFirstName: "Елена",
			doctorName: "Д-р F31",
			clinicName: "Клиника ДЕНТЕ F31",
			authMethod: "phone_last4",
			validUntil: new Date(Date.now() + 24 * 3600_000).toISOString(),
			items: [{ title: "Лечение", toothNumber: 46, priceRub: 10000 }],
			totalPriceRub: 10000,
		});

		const verifyRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${gen.token}/verify`,
			payload: { phoneDigits: "3131" },
		});
		assert.equal(verifyRes.statusCode, 200);
		const sessionToken = JSON.parse(verifyRes.payload).sessionToken as string;

		const res = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${gen.token}/sign`,
			headers: { authorization: `Bearer ${sessionToken}` },
			payload: { signaturePng: FAKE_SIGNATURE, signerName: "Орлова Елена" },
		});
		assert.equal(res.statusCode, 200);

		const row = await readTokenRow(gen.token);
		const signature = row?.signature as Record<string, unknown> | null;
		assert.equal(signature?.trustLevel, "verified");
		assert.equal(signature?.legalSignatureClass, "pep_63fz_portal");
	});

	test("5. ОПЦИОНАЛЬНО: несовпадение signerName с ФИО при анонимной подписи фиксируется, но не блокирует", async () => {
		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			patientFirstName: "Елена",
			doctorName: "Д-р F31",
			clinicName: "Клиника ДЕНТЕ F31",
			authMethod: "none",
			validUntil: new Date(Date.now() + 24 * 3600_000).toISOString(),
			items: [{ title: "Лечение", toothNumber: 46, priceRub: 10000 }],
			totalPriceRub: 10000,
		});

		const res = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${gen.token}/sign`,
			payload: { signaturePng: FAKE_SIGNATURE, signerName: "Вася Пупкин" },
		});

		// Анонимный флоу легитимен: несовпадение имени НЕ блокирует
		assert.equal(res.statusCode, 200);

		const row = await readTokenRow(gen.token);
		const signature = row?.signature as Record<string, unknown> | null;
		assert.equal(signature?.signerNameMismatch, true, "несовпадение обязано быть зафиксировано");
		assert.equal(signature?.trustLevel, "anonymous_consent");
	});

	test("6. ОПЦИОНАЛЬНО: совпадение signerName с ФИО не ставит mismatch-маркер", async () => {
		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			patientFirstName: "Елена",
			doctorName: "Д-р F31",
			clinicName: "Клиника ДЕНТЕ F31",
			authMethod: "none",
			validUntil: new Date(Date.now() + 24 * 3600_000).toISOString(),
			items: [{ title: "Лечение", toothNumber: 46, priceRub: 10000 }],
			totalPriceRub: 10000,
		});

		const res = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${gen.token}/sign`,
			// Регистр и лишний пробел не должны давать ложного несовпадения
			payload: { signaturePng: FAKE_SIGNATURE, signerName: "  елена  " },
		});
		assert.equal(res.statusCode, 200);

		const row = await readTokenRow(gen.token);
		const signature = row?.signature as Record<string, unknown> | null;
		assert.equal(signature?.signerNameMismatch, undefined);
	});
});
