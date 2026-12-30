/**
 * d01D16FinancialPerimeterHardening.test.ts — Интеграционный 6Г PG18-тест на закрытие
 * двух P1-мин финансового периметра (D-01 & D-16):
 *
 * 1. D-01: ни один финансовый/кассовый/биллинговый/сменный/рассрочный/аналитический
 *    маршрут не принимает голый `clinic_token` без `staffToken` (401 StaffAuthRequired),
 *    а `solo_doctor` с валидной staff-сессией проходит кассу и P&L-аналитику (Мандат 8n).
 * 2. D-01 RBAC: `registrar`, многокресельный `doctor`, `assistant`, `curator` получают 403
 *    на запрещённых им финансовых/P&L-маршрутах, тогда как `owner` и `accountant` проходят.
 * 3. D-16 (Fail-Closed 400): все 12 переведённых на `idempotency: "required_header"`
 *    маршрутов отклоняют отсутствие или невалидный UUID `Idempotency-Key` с HTTP 400
 *    ДО записи в PG18 (0 новых строк и неизменный баланс).
 * 4. D-16 (Replay & Payload Collision 409): повтор с тем же `Idempotency-Key` и телом
 *    возвращает кэшированный ответ (`idempotency-replayed: true`, строго 1 запись в БД,
 *    баланс меняется ровно 1 раз), а тот же ключ с другой суммой/телом — строго 409 Conflict.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	accountingPeriods,
	cashBoxes,
	cashOperations,
	clinics,
	installmentContracts,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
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
} from "../../tests/support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../../tests/support/rlsTesterRole.js";
import { createTenantTestApp } from "../../tests/support/tenantTestApp.js";
import { registerAccountingPeriodsRoutes } from "../accountingPeriodsRoutes.js";
import { registerCuratorRoutes } from "../analytics/curatorRoutes.js";
import { registerDashboardRoutes } from "../analytics/dashboardRoutes.js";
import { registerRebookingRoutes } from "../analytics/rebookingRoutes.js";
import { registerUtilizationRoutes } from "../analytics/utilizationRoutes.js";
import { registerBillingRoutes } from "../billingRoutes/billingRouteHandlers.js";
import { registerCashboxPaymentRoutes } from "../cashbox/cashboxPaymentRoutes.js";
import { registerCashboxRefundRoutes } from "../cashbox/cashboxRefundRoutes.js";
import { registerCashTransferRoutes } from "../cashbox/cashboxShiftModules/cashTransferRoutes.js";
import { registerShiftLifecycleRoutes } from "../cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { registerShiftReconciliationRoutes } from "../cashbox/cashboxShiftModules/shiftReconciliationRoutes.js";

const NS = "d01D16FinancialPerimeterHardening";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 3);
const INVOICE_ID = fixtureUuid(NS, 4);
const OWNER_ID = fixtureUuid(NS, 10);
const ACCOUNTANT_ID = fixtureUuid(NS, 11);
const REGISTRAR_ID = fixtureUuid(NS, 12);
const DOCTOR_ID = fixtureUuid(NS, 13);
const ASSISTANT_ID = fixtureUuid(NS, 14);
const CURATOR_ID = fixtureUuid(NS, 15);

const SOLO_ORG_ID = fixtureUuid(NS, 20);
const SOLO_CLINIC_ID = fixtureUuid(NS, 21);
const SOLO_DOCTOR_ID = fixtureUuid(NS, 22);

const DUMMY_UUID = "00000000-0000-4000-8000-000000000d16";

const errorBodySchema = z.object({
	error: z.string(),
	message: z.string().optional(),
});

const cashBoxesResponseSchema = z.object({
	data: z.array(
		z.object({
			id: z.string().uuid(),
			type: z.string(),
			balanceKopecks: z.union([z.number(), z.string()]).optional(),
		}),
	),
	total: z.number().int().min(1),
});

const cashboxPaymentResponseSchema = z.object({
	success: z.literal(true),
	data: z.object({
		id: z.string().uuid(),
	}),
});

const installmentResponseSchema = z.object({
	success: z.literal(true),
	contract: z.object({
		id: z.string().uuid(),
	}),
});

const invoicePayResponseSchema = z.object({
	id: z.string().uuid(),
});

describe("D-01 & D-16 Financial Perimeter Hardening (PG18 6G)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let soloClinicToken = "";
	let ownerHeaders: Record<string, string> = {};
	let accountantHeaders: Record<string, string> = {};
	let registrarHeaders: Record<string, string> = {};
	let doctorHeaders: Record<string, string> = {};
	let assistantHeaders: Record<string, string> = {};
	let curatorHeaders: Record<string, string> = {};
	let soloDoctorHeaders: Record<string, string> = {};

	let mainBoxId = "";
	let extraBoxId = "";

	let savedNodeEnv: string | undefined;
	let savedUnguardedReads: string | undefined;
	let savedUnguardedMutations: string | undefined;
	let savedDevHeaderOrg: string | undefined;

	async function readCashBoxBalanceKopecks(boxId: string): Promise<bigint> {
		const [row] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(and(eq(cashBoxes.id, boxId), eq(cashBoxes.organizationId, ORG_ID)))
				.limit(1),
		);
		assert.ok(row, `Cash box ${boxId} must exist in PG18`);
		return BigInt(row.balanceKopecks ?? 0);
	}

	async function countTableRows(): Promise<{
		payments: number;
		cashOperations: number;
		installments: number;
		accountingPeriods: number;
	}> {
		return withTenantReadCtx(ORG_ID, async (tx) => {
			const payRows = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(eq(payments.organizationId, ORG_ID));
			const opRows = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_ID));
			const instRows = await tx
				.select({ id: installmentContracts.id })
				.from(installmentContracts)
				.where(eq(installmentContracts.organizationId, ORG_ID));
			const periodRows = await tx
				.select({ id: accountingPeriods.id })
				.from(accountingPeriods)
				.where(eq(accountingPeriods.organizationId, ORG_ID));
			return {
				payments: payRows.length,
				cashOperations: opRows.length,
				installments: instRows.length,
				accountingPeriods: periodRows.length,
			};
		});
	}

	before(async () => {
		savedNodeEnv = process.env.NODE_ENV;
		savedUnguardedReads = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		savedUnguardedMutations = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		savedDevHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		process.env.NODE_ENV = "test";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		for (const uid of [
			OWNER_ID,
			ACCOUNTANT_ID,
			REGISTRAR_ID,
			DOCTOR_ID,
			ASSISTANT_ID,
			CURATOR_ID,
		]) {
			invalidateStaffSessionCache(uid, ORG_ID);
		}
		invalidateStaffSessionCache(SOLO_DOCTOR_ID, SOLO_ORG_ID);

		await purgeFixtureOrganizations([ORG_ID, SOLO_ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника D01-D16 Финансовый Периметр",
					clinicMode: "network_clinic",
					currencyCode: "RUB",
					minorUnitDigits: 2,
					displayFractionDigits: 2,
					regulatoryProfile: "rf_323fz",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Клиника D01-D16 Финансовый Периметр",
						clinicMode: "network_clinic",
					},
				});
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный филиал D01-D16",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						email: "owner@d01d16.local",
						fullName: "Владелец Клиники",
						role: "owner",
						isActive: true,
					},
					{
						id: ACCOUNTANT_ID,
						organizationId: ORG_ID,
						email: "accountant@d01d16.local",
						fullName: "Главный Бухгалтер",
						role: "accountant",
						isActive: true,
					},
					{
						id: REGISTRAR_ID,
						organizationId: ORG_ID,
						email: "registrar@d01d16.local",
						fullName: "Регистратор Ресепшена",
						role: "registrar",
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						email: "doctor@d01d16.local",
						fullName: "Врач Терапевт",
						role: "doctor",
						isActive: true,
					},
					{
						id: ASSISTANT_ID,
						organizationId: ORG_ID,
						email: "assistant@d01d16.local",
						fullName: "Ассистент Врача",
						role: "assistant",
						isActive: true,
					},
					{
						id: CURATOR_ID,
						organizationId: ORG_ID,
						email: "curator@d01d16.local",
						fullName: "Куратор Лечения",
						role: "curator",
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Петров Иван Алексеевич",
					phone: "+79995550116",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientInvoices)
				.values({
					id: INVOICE_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					totalPriceKopecks: 500_000n,
					status: "draft",
				})
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(SOLO_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: SOLO_ORG_ID,
					name: "Соло Кабинет D01-D16",
					clinicMode: "solo_doctor",
					currencyCode: "RUB",
					minorUnitDigits: 2,
					displayFractionDigits: 2,
					regulatoryProfile: "rf_323fz",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Соло Кабинет D01-D16",
						clinicMode: "solo_doctor",
					},
				});
			await tx
				.insert(clinics)
				.values({
					id: SOLO_CLINIC_ID,
					organizationId: SOLO_ORG_ID,
					name: "Соло Кабинет",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: SOLO_DOCTOR_ID,
					organizationId: SOLO_ORG_ID,
					email: "solo@d01d16.local",
					fullName: "Соло Врач",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		soloClinicToken = signToken({ organizationId: SOLO_ORG_ID }, secret, 3600);

		const makeHeaders = async (
			orgId: string,
			cToken: string,
			user: { id: string; role: string; fullName: string },
		): Promise<Record<string, string>> => {
			const session = await issueStaffSession({
				organizationId: orgId,
				user,
			});
			return {
				[CLINIC_TOKEN_HEADER]: cToken,
				[STAFF_TOKEN_HEADER]: session.staffToken,
				authorization: `Bearer ${session.staffToken}`,
			};
		};

		ownerHeaders = await makeHeaders(ORG_ID, clinicToken, {
			id: OWNER_ID,
			role: "owner",
			fullName: "Владелец Клиники",
		});
		accountantHeaders = await makeHeaders(ORG_ID, clinicToken, {
			id: ACCOUNTANT_ID,
			role: "accountant",
			fullName: "Главный Бухгалтер",
		});
		registrarHeaders = await makeHeaders(ORG_ID, clinicToken, {
			id: REGISTRAR_ID,
			role: "registrar",
			fullName: "Регистратор Ресепшена",
		});
		doctorHeaders = await makeHeaders(ORG_ID, clinicToken, {
			id: DOCTOR_ID,
			role: "doctor",
			fullName: "Врач Терапевт",
		});
		assistantHeaders = await makeHeaders(ORG_ID, clinicToken, {
			id: ASSISTANT_ID,
			role: "assistant",
			fullName: "Ассистент Врача",
		});
		curatorHeaders = await makeHeaders(ORG_ID, clinicToken, {
			id: CURATOR_ID,
			role: "curator",
			fullName: "Куратор Лечения",
		});
		soloDoctorHeaders = await makeHeaders(SOLO_ORG_ID, soloClinicToken, {
			id: SOLO_DOCTOR_ID,
			role: "doctor",
			fullName: "Соло Врач",
		});

		app = createTenantTestApp();
		await registerCashboxPaymentRoutes(app);
		await registerCashboxRefundRoutes(app);
		registerShiftLifecycleRoutes(app);
		registerShiftReconciliationRoutes(app);
		registerCashTransferRoutes(app);
		await registerBillingRoutes(app);
		await registerAccountingPeriodsRoutes(app);
		await registerDashboardRoutes(app);
		await registerCuratorRoutes(app);
		await registerRebookingRoutes(app);
		await registerUtilizationRoutes(app);
		await app.ready();

		// Инициализируем 6 касс клиники от имени владельца
		const boxesRes = await app.inject({
			method: "GET",
			url: "/api/cash/cash-box",
			headers: ownerHeaders,
		});
		assert.equal(boxesRes.statusCode, 200, boxesRes.body);
		const parsedBoxes = cashBoxesResponseSchema.parse(boxesRes.json());
		const mainBox = parsedBoxes.data.find((b) => b.type === "main");
		const extraBox = parsedBoxes.data.find((b) => b.type === "extra");
		assert.ok(mainBox && extraBox, "Clinic must have main and extra cash boxes");
		mainBoxId = mainBox.id;
		extraBoxId = extraBox.id;
	});

	after(async () => {
		for (const uid of [
			OWNER_ID,
			ACCOUNTANT_ID,
			REGISTRAR_ID,
			DOCTOR_ID,
			ASSISTANT_ID,
			CURATOR_ID,
		]) {
			invalidateStaffSessionCache(uid, ORG_ID);
		}
		invalidateStaffSessionCache(SOLO_DOCTOR_ID, SOLO_ORG_ID);
		await app.close();
		await purgeFixtureOrganizations([ORG_ID, SOLO_ORG_ID]);

		if (savedNodeEnv === undefined) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = savedNodeEnv;
		}
		if (savedUnguardedReads === undefined) {
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		} else {
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = savedUnguardedReads;
		}
		if (savedUnguardedMutations === undefined) {
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		} else {
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = savedUnguardedMutations;
		}
		if (savedDevHeaderOrg === undefined) {
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		} else {
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedDevHeaderOrg;
		}
	});

	it("1. D-01: bare clinic_token without staffToken gets 401 StaffAuthRequired on every financial, cashbox, shift, installment, billing & P&L route (solo_doctor with staffToken passes)", async () => {
		const readRoutes = [
			"/api/cash/cash-box",
			"/api/cash/expense-reasons",
			"/api/cash/operation-list",
			`/api/cashbox/patients/${PATIENT_ID}/balance`,
			"/api/cashbox/shifts",
			"/api/cashbox/shift",
			"/api/fiscal/x-report",
			"/api/installments",
			`/api/installments/${DUMMY_UUID}`,
			"/api/billing/payments",
			"/api/payments",
			"/api/analytics/dashboard",
			"/api/analytics/curators",
			"/api/analytics/rebooking-conversion",
			"/api/analytics/utilization",
		];

		for (const url of readRoutes) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			});
			assert.equal(
				res.statusCode,
				401,
				`GET ${url} accepted bare clinic_token with ${res.statusCode}: ${res.body}`,
			);
			const body = errorBodySchema.parse(res.json());
			assert.equal(
				body.error,
				"StaffAuthRequired",
				`GET ${url} returned unexpected 401 error: ${res.body}`,
			);
		}

		const writeRoutes: ReadonlyArray<{
			method: "POST" | "PATCH";
			url: string;
			payload: Record<string, unknown>;
		}> = [
			{ method: "PATCH", url: `/api/cash/cash-box/${mainBoxId}`, payload: { name: "Test" } },
			{ method: "POST", url: "/api/cashbox/payments", payload: {} },
			{ method: "POST", url: "/api/cashbox/refund", payload: {} },
			{ method: "POST", url: "/api/cash/cash-introduction", payload: {} },
			{ method: "POST", url: "/api/cash/cash-withdrawal", payload: {} },
			{ method: "POST", url: "/api/cash/cash-transfer", payload: {} },
			{ method: "POST", url: "/api/installments", payload: {} },
			{ method: "POST", url: "/api/finance/payments", payload: {} },
			{ method: "POST", url: "/api/finance/accounting-periods/close", payload: { periodMonth: "2026-01" } },
			{ method: "POST", url: "/api/finance/accounting-periods/reopen", payload: { periodMonth: "2026-01" } },
		];

		for (const route of writeRoutes) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: route.payload,
			});
			assert.equal(
				res.statusCode,
				401,
				`${route.method} ${route.url} accepted bare clinic_token with ${res.statusCode}: ${res.body}`,
			);
			const body = errorBodySchema.parse(res.json());
			assert.equal(body.error, "StaffAuthRequired");
		}

		// Mandate 8n: solo_doctor with valid staffToken passes cashbox & P&L, bare solo clinic_token gets 401
		for (const url of [
			"/api/cash/cash-box",
			"/api/analytics/dashboard",
			"/api/analytics/utilization",
		]) {
			const bareSoloRes = await app.inject({
				method: "GET",
				url,
				headers: { [CLINIC_TOKEN_HEADER]: soloClinicToken },
			});
			assert.equal(bareSoloRes.statusCode, 401, `Bare solo clinic_token must get 401 on ${url}`);

			const soloStaffRes = await app.inject({
				method: "GET",
				url,
				headers: soloDoctorHeaders,
			});
			assert.equal(
				soloStaffRes.statusCode,
				200,
				`solo_doctor with valid staffToken must access ${url}, got ${soloStaffRes.statusCode}: ${soloStaffRes.body}`,
			);
		}
	});

	it("2. D-01 RBAC: unauthorized staff roles get 403 on P&L, accounting periods, cashbox reads/writes while owner & accountant succeed", async () => {
		const pnlRoutes = [
			"/api/analytics/dashboard",
			"/api/analytics/rebooking-conversion",
			"/api/analytics/utilization",
		];

		for (const url of pnlRoutes) {
			for (const [roleName, hdrs] of [
				["registrar", registrarHeaders],
				["multi_chair_doctor", doctorHeaders],
				["assistant", assistantHeaders],
				["curator", curatorHeaders],
			] as const) {
				const denied = await app.inject({ method: "GET", url, headers: hdrs });
				assert.equal(
					denied.statusCode,
					403,
					`${roleName} must be denied P&L route ${url} with 403, got ${denied.statusCode}: ${denied.body}`,
				);
			}

			for (const [roleName, hdrs] of [
				["owner", ownerHeaders],
				["accountant", accountantHeaders],
			] as const) {
				const allowed = await app.inject({ method: "GET", url, headers: hdrs });
				assert.equal(
					allowed.statusCode,
					200,
					`${roleName} must access P&L route ${url}, got ${allowed.statusCode}: ${allowed.body}`,
				);
			}
		}

		// Curator funnel (/api/analytics/curators): registrar & assistant denied (403), owner/accountant/curator allowed (200)
		for (const [roleName, hdrs] of [
			["registrar", registrarHeaders],
			["assistant", assistantHeaders],
		] as const) {
			const denied = await app.inject({ method: "GET", url: "/api/analytics/curators", headers: hdrs });
			assert.equal(
				denied.statusCode,
				403,
				`${roleName} must be denied curator funnel /api/analytics/curators with 403, got ${denied.statusCode}: ${denied.body}`,
			);
		}
		for (const [roleName, hdrs] of [
			["owner", ownerHeaders],
			["accountant", accountantHeaders],
			["curator", curatorHeaders],
		] as const) {
			const allowed = await app.inject({ method: "GET", url: "/api/analytics/curators", headers: hdrs });
			assert.equal(
				allowed.statusCode,
				200,
				`${roleName} must access curator funnel /api/analytics/curators, got ${allowed.statusCode}: ${allowed.body}`,
			);
		}

		// Accounting periods close: registrar & multi-chair doctor -> 403, owner -> 200
		for (const [roleName, hdrs] of [
			["registrar", registrarHeaders],
			["doctor", doctorHeaders],
			["assistant", assistantHeaders],
		] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/finance/accounting-periods/close",
				headers: { ...hdrs, "idempotency-key": generateUuidV7() },
				payload: { periodMonth: "2025-11" },
			});
			assert.equal(
				res.statusCode,
				403,
				`${roleName} must get 403 on accounting-periods/close, got ${res.statusCode}: ${res.body}`,
			);
		}

		// Assistant (no finance.read/finance.write) -> 403 on cashbox/billing/shifts/installments
		for (const url of [
			"/api/cash/cash-box",
			"/api/cash/operation-list",
			"/api/cashbox/shifts",
			"/api/cashbox/shift",
			"/api/fiscal/x-report",
			"/api/installments",
			"/api/billing/payments",
		]) {
			const denied = await app.inject({ method: "GET", url, headers: assistantHeaders });
			assert.equal(
				denied.statusCode,
				403,
				`assistant must get 403 on ${url}, got ${denied.statusCode}: ${denied.body}`,
			);

			const ownerOk = await app.inject({ method: "GET", url, headers: ownerHeaders });
			assert.equal(
				ownerOk.statusCode,
				200,
				`owner must get 200 on ${url}, got ${ownerOk.statusCode}: ${ownerOk.body}`,
			);

			const accountantOk = await app.inject({ method: "GET", url, headers: accountantHeaders });
			assert.equal(
				accountantOk.statusCode,
				200,
				`accountant must get 200 on ${url}, got ${accountantOk.statusCode}: ${accountantOk.body}`,
			);
		}

		// Curator has finance.read (200 on GET), but NO finance.write (403 on shift close, transfer, refund)
		const curatorReadRes = await app.inject({
			method: "GET",
			url: "/api/cash/cash-box",
			headers: curatorHeaders,
		});
		assert.equal(curatorReadRes.statusCode, 200);

		for (const writeCase of [
			{ url: "/api/cashbox/shift/close", payload: {} },
			{ url: "/api/cash/cash-transfer", payload: { fromCashBoxId: mainBoxId, toCashBoxId: extraBoxId, amountRub: 100 } },
			{ url: "/api/cashbox/refund", payload: { amountRub: 100 } },
			{ url: "/api/cashbox/payments", payload: { amountRub: 100, method: "cash" } },
		]) {
			const curatorWriteDenied = await app.inject({
				method: "POST",
				url: writeCase.url,
				headers: { ...curatorHeaders, "idempotency-key": generateUuidV7() },
				payload: writeCase.payload,
			});
			assert.equal(
				curatorWriteDenied.statusCode,
				403,
				`curator must get 403 on POST ${writeCase.url}, got ${curatorWriteDenied.statusCode}: ${curatorWriteDenied.body}`,
			);
		}
	});

	it("3. D-16: all hardened monetary & analytics mutations reject missing or invalid Idempotency-Key with 400 and write 0 DB rows", async () => {
		const countsBefore = await countTableRows();
		const mainBalanceBefore = await readCashBoxBalanceKopecks(mainBoxId);

		const mutations: ReadonlyArray<{
			method: "POST" | "PATCH";
			url: string;
			payload: Record<string, unknown>;
		}> = [
			{
				method: "PATCH",
				url: `/api/cash/cash-box/${mainBoxId}`,
				payload: { name: "Попытка без ключа" },
			},
			{
				method: "POST",
				url: "/api/cashbox/payments",
				payload: { patientId: PATIENT_ID, amountRub: 1500, method: "cash" },
			},
			{
				method: "POST",
				url: "/api/cashbox/refund",
				payload: { cashBoxId: mainBoxId, amountRub: 500, method: "cash", reasonText: "Возврат без ключа" },
			},
			{
				method: "POST",
				url: "/api/cash/cash-introduction",
				payload: { cashBoxId: mainBoxId, amountRub: 5000, reasonText: "Внесение без ключа" },
			},
			{
				method: "POST",
				url: "/api/cash/cash-withdrawal",
				payload: { cashBoxId: mainBoxId, amountRub: 500, reasonText: "Инкассация без ключа" },
			},
			{
				method: "POST",
				url: "/api/cash/cash-transfer",
				payload: {
					fromCashBoxId: mainBoxId,
					toCashBoxId: extraBoxId,
					amountRub: 500,
					reasonText: "Перевод без ключа",
				},
			},
			{
				method: "POST",
				url: "/api/installments",
				payload: {
					patientId: PATIENT_ID,
					totalAmountRub: 9000,
					downPaymentRub: 1000,
					monthsCount: 3,
				},
			},
			{
				method: "POST",
				url: "/api/finance/accounting-periods/close",
				payload: { periodMonth: "2025-12" },
			},
			{
				method: "POST",
				url: "/api/finance/accounting-periods/reopen",
				payload: { periodMonth: "2025-12" },
			},
			{
				method: "PATCH",
				url: "/api/analytics/curators/stage",
				payload: { patientId: PATIENT_ID, stage: "consulted" },
			},
			{
				method: "POST",
				url: "/api/analytics/rebooking-conversion",
				payload: { patientId: PATIENT_ID, patientName: "Петров И.А." },
			},
		];

		for (const item of mutations) {
			const missingRes = await app.inject({
				method: item.method,
				url: item.url,
				headers: ownerHeaders,
				payload: item.payload,
			});
			assert.equal(
				missingRes.statusCode,
				400,
				`${item.method} ${item.url} without Idempotency-Key must return 400, got ${missingRes.statusCode}: ${missingRes.body}`,
			);
			assert.equal(
				errorBodySchema.parse(missingRes.json()).error,
				"IdempotencyKeyRequired",
				`${item.method} ${item.url} returned unexpected error code for missing key: ${missingRes.body}`,
			);

			const invalidRes = await app.inject({
				method: item.method,
				url: item.url,
				headers: { ...ownerHeaders, "idempotency-key": "not-a-valid-uuid-key" },
				payload: item.payload,
			});
			assert.equal(
				invalidRes.statusCode,
				400,
				`${item.method} ${item.url} with non-UUID Idempotency-Key must return 400, got ${invalidRes.statusCode}: ${invalidRes.body}`,
			);
			assert.equal(
				errorBodySchema.parse(invalidRes.json()).error,
				"InvalidIdempotencyKey",
				`${item.method} ${item.url} returned unexpected error code for invalid key: ${invalidRes.body}`,
			);
		}

		// Domain-managed finance/payments also rejects missing Idempotency-Key/clientMutationId with 400
		const financeMissingKey = await app.inject({
			method: "POST",
			url: "/api/finance/payments",
			headers: ownerHeaders,
			payload: { patientId: PATIENT_ID, documentId: INVOICE_ID, amountRub: 5000, method: "card" },
		});
		assert.equal(financeMissingKey.statusCode, 400, financeMissingKey.body);
		assert.equal(financeMissingKey.json().code, "IdempotencyKeyRequired");

		// Removed 2FP alias POST /api/invoices/:id/pay returns 404
		const removedInvoicePay = await app.inject({
			method: "POST",
			url: `/api/invoices/${INVOICE_ID}/pay`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { patientId: PATIENT_ID, amountRub: 5000, method: "card" },
		});
		assert.equal(removedInvoicePay.statusCode, 404);

		const countsAfter = await countTableRows();
		const mainBalanceAfter = await readCashBoxBalanceKopecks(mainBoxId);
		assert.deepEqual(
			countsAfter,
			countsBefore,
			"Rejected 400 mutations without Idempotency-Key must write 0 rows to PG18",
		);
		assert.equal(mainBalanceAfter, mainBalanceBefore, "Cash box balance must stay unchanged after 400 rejections");
	});

	it("4. D-16: identical Idempotency-Key replays exactly once (no double-spend) and same key with modified amount returns 409 Conflict across all 6 financial domains", async () => {
		// 4.1 Cash introduction: 10,000 RUB -> replay -> 409 on different amount
		const introKey = generateUuidV7();
		const introPayload = {
			cashBoxId: mainBoxId,
			amountRub: 10_000,
			reasonText: "Внесение D-16",
		};
		const intro1 = await app.inject({
			method: "POST",
			url: "/api/cash/cash-introduction",
			headers: { ...ownerHeaders, "idempotency-key": introKey },
			payload: introPayload,
		});
		assert.equal(intro1.statusCode, 200, intro1.body);
		assert.equal(await readCashBoxBalanceKopecks(mainBoxId), 1_000_000n);

		const intro2 = await app.inject({
			method: "POST",
			url: "/api/cash/cash-introduction",
			headers: { ...ownerHeaders, "idempotency-key": introKey },
			payload: introPayload,
		});
		assert.equal(intro2.statusCode, 200, intro2.body);
		assert.equal(intro2.headers["idempotency-replayed"], "true");
		assert.equal(
			await readCashBoxBalanceKopecks(mainBoxId),
			1_000_000n,
			"Replay of cash-introduction must NOT double-credit balance",
		);

		const introCollision = await app.inject({
			method: "POST",
			url: "/api/cash/cash-introduction",
			headers: { ...ownerHeaders, "idempotency-key": introKey },
			payload: { ...introPayload, amountRub: 99_999 },
		});
		assert.equal(
			introCollision.statusCode,
			409,
			`Same Idempotency-Key with different amount must return 409, got ${introCollision.statusCode}: ${introCollision.body}`,
		);
		assert.equal(await readCashBoxBalanceKopecks(mainBoxId), 1_000_000n);

		// 4.2 Cash transfer: 2,500 RUB main -> extra -> replay -> 409 on different amount
		const transferKey = generateUuidV7();
		const transferPayload = {
			fromCashBoxId: mainBoxId,
			toCashBoxId: extraBoxId,
			amountRub: 2_500,
			reasonText: "Перевод D-16",
		};
		const transfer1 = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...ownerHeaders, "idempotency-key": transferKey },
			payload: transferPayload,
		});
		assert.equal(transfer1.statusCode, 200, transfer1.body);
		assert.equal(await readCashBoxBalanceKopecks(mainBoxId), 750_000n);
		assert.equal(await readCashBoxBalanceKopecks(extraBoxId), 250_000n);

		const transfer2 = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...ownerHeaders, "idempotency-key": transferKey },
			payload: transferPayload,
		});
		assert.equal(transfer2.statusCode, 200, transfer2.body);
		assert.equal(transfer2.headers["idempotency-replayed"], "true");
		assert.equal(await readCashBoxBalanceKopecks(mainBoxId), 750_000n);
		assert.equal(await readCashBoxBalanceKopecks(extraBoxId), 250_000n);

		const transferCollision = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...ownerHeaders, "idempotency-key": transferKey },
			payload: { ...transferPayload, amountRub: 4_000 },
		});
		assert.equal(transferCollision.statusCode, 409, transferCollision.body);

		// 4.3 Cashbox payment: 3,000 RUB cash -> replay -> 409 on different amount
		const paymentKey = generateUuidV7();
		const paymentPayload = {
			patientId: PATIENT_ID,
			amountRub: 3_000,
			method: "cash",
		};
		const pay1 = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...ownerHeaders, "idempotency-key": paymentKey },
			payload: paymentPayload,
		});
		assert.ok(pay1.statusCode === 200 || pay1.statusCode === 201, pay1.body);
		const parsedPay1 = cashboxPaymentResponseSchema.parse(pay1.json());
		const balanceAfterPay = await readCashBoxBalanceKopecks(mainBoxId);
		assert.equal(balanceAfterPay, 1_050_000n);

		const pay2 = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...ownerHeaders, "idempotency-key": paymentKey },
			payload: paymentPayload,
		});
		assert.equal(pay2.statusCode, pay1.statusCode, pay2.body);
		assert.equal(pay2.headers["idempotency-replayed"], "true");
		assert.equal(await readCashBoxBalanceKopecks(mainBoxId), 1_050_000n);

		const payCollision = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...ownerHeaders, "idempotency-key": paymentKey },
			payload: { ...paymentPayload, amountRub: 9_999 },
		});
		assert.equal(payCollision.statusCode, 409, payCollision.body);

		// 4.4 Cashbox refund: 1,000 RUB cash against parsedPay1.data.id -> replay -> 409 on different amount
		const refundKey = generateUuidV7();
		const refundPayload = {
			cashBoxId: mainBoxId,
			paymentId: parsedPay1.data.id,
			patientId: PATIENT_ID,
			amountRub: 1_000,
			method: "cash",
			reasonText: "Частичный возврат D-16",
		};
		const ref1 = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: { ...ownerHeaders, "idempotency-key": refundKey },
			payload: refundPayload,
		});
		assert.equal(ref1.statusCode, 200, ref1.body);
		assert.equal(await readCashBoxBalanceKopecks(mainBoxId), 950_000n);

		const ref2 = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: { ...ownerHeaders, "idempotency-key": refundKey },
			payload: refundPayload,
		});
		assert.equal(ref2.statusCode, 200, ref2.body);
		assert.equal(ref2.headers["idempotency-replayed"], "true");
		assert.equal(await readCashBoxBalanceKopecks(mainBoxId), 950_000n);

		const refCollision = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: { ...ownerHeaders, "idempotency-key": refundKey },
			payload: { ...refundPayload, amountRub: 1_500 },
		});
		assert.equal(refCollision.statusCode, 409, refCollision.body);

		// 4.5 Installments contract: 12,000 RUB -> replay -> 409 on different totalAmountRub
		const instKey = generateUuidV7();
		const instPayload = {
			patientId: PATIENT_ID,
			totalAmountRub: 12_000,
			downPaymentRub: 2_000,
			monthsCount: 3,
		};
		const inst1 = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...ownerHeaders, "idempotency-key": instKey },
			payload: instPayload,
		});
		assert.equal(inst1.statusCode, 201, inst1.body);
		const parsedInst1 = installmentResponseSchema.parse(inst1.json());

		const inst2 = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...ownerHeaders, "idempotency-key": instKey },
			payload: instPayload,
		});
		assert.equal(inst2.statusCode, 201, inst2.body);
		assert.equal(inst2.headers["idempotency-replayed"], "true");
		assert.equal(
			installmentResponseSchema.parse(inst2.json()).contract.id,
			parsedInst1.contract.id,
		);
		const instCount = (await countTableRows()).installments;
		assert.equal(instCount, 1, "Installment replay must keep strictly 1 contract row in PG18");

		const instCollision = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...ownerHeaders, "idempotency-key": instKey },
			payload: { ...instPayload, totalAmountRub: 24_000 },
		});
		assert.equal(instCollision.statusCode, 409, instCollision.body);

		// 4.6 Invoice pay via canonical POST /api/finance/payments: 5,000 RUB card -> replay -> 409 on different amountRub
		const invPayKey = generateUuidV7();
		const invPayPayload = {
			patientId: PATIENT_ID,
			documentId: INVOICE_ID,
			amountRub: 5_000,
			method: "card",
		};
		const inv1 = await app.inject({
			method: "POST",
			url: "/api/finance/payments",
			headers: { ...ownerHeaders, "idempotency-key": invPayKey },
			payload: invPayPayload,
		});
		assert.equal(inv1.statusCode, 201, inv1.body);
		const parsedInv1 = invoicePayResponseSchema.parse(inv1.json());

		const inv2 = await app.inject({
			method: "POST",
			url: "/api/finance/payments",
			headers: { ...ownerHeaders, "idempotency-key": invPayKey },
			payload: invPayPayload,
		});
		assert.equal(inv2.statusCode, 200, inv2.body);
		assert.equal(inv2.headers["idempotency-replayed"], "true");
		assert.equal(invoicePayResponseSchema.parse(inv2.json()).id, parsedInv1.id);

		const invCollision = await app.inject({
			method: "POST",
			url: "/api/finance/payments",
			headers: { ...ownerHeaders, "idempotency-key": invPayKey },
			payload: { ...invPayPayload, amountRub: 7_777 },
		});
		assert.equal(invCollision.statusCode, 409, invCollision.body);

		// 4.7 Accounting period close: 2026-01 -> replay -> 409 on different periodMonth
		const periodKey = generateUuidV7();
		const period1 = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/close",
			headers: { ...ownerHeaders, "idempotency-key": periodKey },
			payload: { periodMonth: "2026-01", notes: "Закрытие января D-16" },
		});
		assert.equal(period1.statusCode, 200, period1.body);

		const period2 = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/close",
			headers: { ...ownerHeaders, "idempotency-key": periodKey },
			payload: { periodMonth: "2026-01", notes: "Закрытие января D-16" },
		});
		assert.equal(period2.statusCode, 200, period2.body);
		assert.equal(period2.headers["idempotency-replayed"], "true");

		const periodCollision = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/close",
			headers: { ...ownerHeaders, "idempotency-key": periodKey },
			payload: { periodMonth: "2026-02", notes: "Другой месяц" },
		});
		assert.equal(periodCollision.statusCode, 409, periodCollision.body);

		// 4.8 Verify exact DB invoice payment count (1 payment for INVOICE_ID, zero double-spend)
		const invoicePaymentsInDb = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: payments.id })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_ID), eq(payments.invoiceId, INVOICE_ID))),
		);
		assert.equal(
			invoicePaymentsInDb.length,
			1,
			"Invoice pay replay + collision must leave strictly 1 payment row in PG18",
		);
	});

	it("5. FORCE RLS and spoofed x-organization-id/organizationid never leak ORG_ID financial records to unauth or SOLO_ORG_ID", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		for (const url of ["/api/cash/cash-box", "/api/analytics/dashboard"]) {
			const unauthRes = await app.inject({
				method: "GET",
				url,
				headers: spoofHeaders,
			});
			assert.equal(unauthRes.statusCode, 401, `Unauth spoof GET ${url} must return 401: ${unauthRes.body}`);
		}

		const unauthWriteRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
			payload: { patientId: PATIENT_ID, amountRub: 100, method: "cash" },
		});
		assert.equal(unauthWriteRes.statusCode, 401, `Unauth spoof POST must return 401: ${unauthWriteRes.body}`);

		const soloOpsSpoof = await app.inject({
			method: "GET",
			url: "/api/cash/operation-list",
			headers: { ...soloDoctorHeaders, ...spoofHeaders },
		});
		assert.equal(soloOpsSpoof.statusCode, 200, soloOpsSpoof.body);
		for (const forbidden of [ORG_ID, mainBoxId, extraBoxId, PATIENT_ID, "Внесение D-16"]) {
			assert.equal(
				soloOpsSpoof.body.includes(forbidden),
				false,
				`Spoofed operation-list leaked ${forbidden}`,
			);
		}

		const soloPaymentsSpoof = await app.inject({
			method: "GET",
			url: "/api/billing/payments",
			headers: { ...soloDoctorHeaders, ...spoofHeaders },
		});
		assert.equal(soloPaymentsSpoof.statusCode, 200, soloPaymentsSpoof.body);
		for (const forbidden of [ORG_ID, PATIENT_ID, INVOICE_ID]) {
			assert.equal(
				soloPaymentsSpoof.body.includes(forbidden),
				false,
				`Spoofed billing/payments leaked ${forbidden}`,
			);
		}

		const soloRefundSpoof = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: { ...soloDoctorHeaders, ...spoofHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				cashBoxId: mainBoxId,
				patientId: PATIENT_ID,
				amountRub: 100,
				method: "cash",
				reasonText: "Попытка возврата чужой клиники",
			},
		});
		assert.equal(
			soloRefundSpoof.statusCode,
			404,
			`Cross-tenant refund spoof must return 404, got ${soloRefundSpoof.statusCode}: ${soloRefundSpoof.body}`,
		);

		const rlsTables = [
			"patients",
			"payments",
			"patient_invoices",
			"cash_operations",
			"installment_contracts",
		] as const;

		await withTxLocalRlsTesterRole(
			{ tenantId: SOLO_ORG_ID, selectTables: rlsTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: cashOperations.id }).from(cashOperations).where(eq(cashOperations.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: installmentContracts.id }).from(installmentContracts).where(eq(installmentContracts.organizationId, ORG_ID))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: rlsTables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID))).length,
					1,
				);
				assert.ok(
					(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID))).length >= 1,
				);
				assert.ok(
					(await tx.select({ id: cashOperations.id }).from(cashOperations).where(eq(cashOperations.organizationId, ORG_ID))).length >= 1,
				);
				assert.ok(
					(await tx.select({ id: installmentContracts.id }).from(installmentContracts).where(eq(installmentContracts.organizationId, ORG_ID))).length >= 1,
				);
			},
		);
	});
});
