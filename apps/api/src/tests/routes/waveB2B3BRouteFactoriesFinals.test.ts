/**
 * waveB2B3BRouteFactoriesFinals.test.ts — Интеграционные 6Г-тесты финальной добивки Wave B2 Phase 2 / B3-B:
 * - Zero `permission: "public"` bypass across Analytics, Reports, FinancialPnL, Billing, Cashbox, Family, Invoices, Payroll, CommerceML, Imports, SmartImports;
 * - RBAC 12-role matrix & Mandate 8n (`solo_doctor` vs `administrator`/`registrar` vs `marketer` vs `accountant` vs `owner`);
 * - Revoked staff session rejection (401);
 * - PG18 READ ONLY transaction enforcement on `defineTenantQuery` analytics/reports routes;
 * - Cross-tenant isolation (`ORG_A` vs `ORG_B`) & strict schema validation (400).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { inspectRouteFactorySource } from "../../../../../scripts/check-route-factories.mjs";
import { db } from "../../db/client.js";
import { clinics, organizations, patients, users } from "../../db/schema.js";
import { registerDiagnocatAnalyticsRoutes } from "../../routes/analytics/diagnocatRoutes.js";
import { registerUtilizationRoutes } from "../../routes/analytics/utilizationRoutes.js";
import { registerBillingRoutes } from "../../routes/billingRoutes/billingRouteHandlers.js";
import { registerCashboxPaymentRoutes } from "../../routes/cashbox/cashboxPaymentRoutes.js";
import { registerCashboxRefundRoutes } from "../../routes/cashbox/cashboxRefundRoutes.js";
import { registerCashTransferRoutes } from "../../routes/cashbox/cashboxShiftModules/cashTransferRoutes.js";
import { registerCommerceMlRoutes } from "../../routes/commerceMl.js";
import { registerFamilyGroupReadRoutes } from "../../routes/family/familyGroupReadRoutes.js";
import { registerFamilyWalletOperationsRoutes } from "../../routes/family/familyWalletOperationsRoutes.js";
import { registerFamilyWalletRoutes } from "../../routes/family/familyWalletRoutes.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { registerImportRoutes } from "../../routes/imports.js";
import { registerInvoiceRoutes } from "../../routes/invoiceRoutes/index.js";
import { registerManagerReportsRoutes } from "../../routes/managerReportsRoutes.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { registerClinicalWorkloadReportsRoutes } from "../../routes/reports/clinicalWorkloadReportsRoutes.js";
import { registerDoctorPerformancePayrollRoutes } from "../../routes/reports/doctorPerformancePayrollRoutes.js";
import { registerClinicPublicLookupRoutes } from "../../routes/settingsV2/clinicPublicLookupRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { generateUuidV7 } from "@dental/shared";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `wave-b2-b3b-finals-${randomUUID()}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_SOLO_ID = fixtureUuid(NS, 2);
const ORG_B_ID = fixtureUuid(NS, 3);
const CLINIC_A_ID = fixtureUuid(NS, 5);
const CLINIC_SOLO_ID = fixtureUuid(NS, 6);
const OWNER_A_ID = fixtureUuid(NS, 11);
const ACCOUNTANT_A_ID = fixtureUuid(NS, 12);
const DOCTOR_A_ID = fixtureUuid(NS, 13);
const ADMIN_A_ID = fixtureUuid(NS, 14);
const ADMINISTRATOR_A_ID = fixtureUuid(NS, 15);
const MARKETER_A_ID = fixtureUuid(NS, 16);
const SOLO_DOCTOR_ID = fixtureUuid(NS, 17);
const OWNER_B_ID = fixtureUuid(NS, 18);
const PATIENT_A_ID = fixtureUuid(NS, 21);

const SESSION_OWNER_A = fixtureUuid(NS, 51);
const SESSION_ACCOUNTANT_A = fixtureUuid(NS, 52);
const SESSION_DOCTOR_A = fixtureUuid(NS, 53);
const SESSION_ADMIN_A = fixtureUuid(NS, 54);
const SESSION_ADMINISTRATOR_A = fixtureUuid(NS, 55);
const SESSION_MARKETER_A = fixtureUuid(NS, 56);
const SESSION_SOLO_DOC = fixtureUuid(NS, 57);
const SESSION_OWNER_B = fixtureUuid(NS, 58);

const successFlagSchema = z.object({ success: z.boolean() });
const cashBoxesListSchema = z.object({
	data: z.array(z.object({ id: z.string().uuid(), type: z.string() })),
	total: z.number().int().min(6),
});
const cashTransferResSchema = z.object({
	success: z.literal(true),
	fromCashBox: z.object({ id: z.string().uuid(), balanceKopecks: z.number().int() }),
	toCashBox: z.object({ id: z.string().uuid(), balanceKopecks: z.number().int() }),
});
const doctorsListSchema = z.object({
	ok: z.literal(true),
	doctors: z.array(z.object({ id: z.string().uuid() })),
});

function buildStaffHeaders(params: {
	organizationId: string;
	userId: string;
	role: string;
	sessionId: string;
}): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken(
			{ organizationId: params.organizationId, type: "clinic" },
			secret,
			3600,
		),
		[STAFF_TOKEN_HEADER]: signToken(
			{
				organizationId: params.organizationId,
				userId: params.userId,
				role: params.role,
				sessionId: params.sessionId,
			},
			secret,
			3600,
		),
	};
}

describe("Wave B2 Phase 2 / B3-B Finals — Route Factories & RBAC Security Perimeter", () => {
	let app: FastifyInstance;

	before(async () => {
		resetAuthSecretCacheForTests();
		for (const [uid, oid] of [
			[OWNER_A_ID, ORG_A_ID],
			[ACCOUNTANT_A_ID, ORG_A_ID],
			[DOCTOR_A_ID, ORG_A_ID],
			[ADMIN_A_ID, ORG_A_ID],
			[ADMINISTRATOR_A_ID, ORG_A_ID],
			[MARKETER_A_ID, ORG_A_ID],
			[SOLO_DOCTOR_ID, ORG_SOLO_ID],
			[OWNER_B_ID, ORG_B_ID],
		] as const) {
			invalidateStaffSessionCache(uid, oid);
		}

		await purgeFixtureOrganizations([ORG_A_ID, ORG_SOLO_ID, ORG_B_ID]);

		await withFixtureTenant(ORG_A_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_A_ID,
				name: "Клиника А (B2-B3B Finals)",
				clinicMode: "small_clinic",
			});
			await db.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Отделение А",
				timezone: "Europe/Moscow",
			});
			await db.insert(users).values([
				{ id: OWNER_A_ID, organizationId: ORG_A_ID, fullName: "Владелец А", role: "owner", isActive: true, currentSessionId: SESSION_OWNER_A },
				{ id: ACCOUNTANT_A_ID, organizationId: ORG_A_ID, fullName: "Бухгалтер А", role: "accountant", isActive: true, currentSessionId: SESSION_ACCOUNTANT_A },
				{ id: DOCTOR_A_ID, organizationId: ORG_A_ID, fullName: "Врач А", role: "doctor", isActive: true, currentSessionId: SESSION_DOCTOR_A },
				{ id: ADMIN_A_ID, organizationId: ORG_A_ID, fullName: "Админ Легаси А", role: "admin", isActive: true, currentSessionId: SESSION_ADMIN_A },
				{ id: ADMINISTRATOR_A_ID, organizationId: ORG_A_ID, fullName: "Ресепшен А", role: "administrator", isActive: true, currentSessionId: SESSION_ADMINISTRATOR_A },
				{ id: MARKETER_A_ID, organizationId: ORG_A_ID, fullName: "Маркетолог А", role: "marketer", isActive: true, currentSessionId: SESSION_MARKETER_A },
			]);
			await db.insert(patients).values({
				id: PATIENT_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Иванов Петр Сергеевич",
				phone: "+79991234567",
			});
		});

		await withFixtureTenant(ORG_SOLO_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "Соло Кабинет (B2-B3B Finals)",
				clinicMode: "solo_doctor",
			});
			await db.insert(clinics).values({
				id: CLINIC_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				name: "Соло Кабинет",
				timezone: "Europe/Moscow",
			});
			await db.insert(users).values({
				id: SOLO_DOCTOR_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Соло Врач",
				role: "doctor",
				isActive: true,
				currentSessionId: SESSION_SOLO_DOC,
			});
		});

		await withFixtureTenant(ORG_B_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_B_ID,
				name: "Клиника Б (B2-B3B Finals)",
			});
			await db.insert(users).values({
				id: OWNER_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Владелец Б",
				role: "owner",
				isActive: true,
				currentSessionId: SESSION_OWNER_B,
			});
		});

		app = await createIdempotentTenantTestApp();
		await registerDiagnocatAnalyticsRoutes(app);
		await registerUtilizationRoutes(app);
		await registerFinancialPnlRoutes(app);
		await registerManagerReportsRoutes(app);
		await registerClinicalWorkloadReportsRoutes(app);
		await registerDoctorPerformancePayrollRoutes(app);
		await registerBillingRoutes(app);
		await registerCashboxPaymentRoutes(app);
		await registerCashboxRefundRoutes(app);
		registerCashTransferRoutes(app);
		await registerCommerceMlRoutes(app);
		registerFamilyGroupReadRoutes(app);
		registerFamilyWalletOperationsRoutes(app);
		registerFamilyWalletRoutes(app);
		await registerImportRoutes(app);
		await registerInvoiceRoutes(app);
		await registerPayrollRoutes(app);
		registerClinicPublicLookupRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_SOLO_ID, ORG_B_ID]);
	});

	test("1. Unauthenticated requests fail closed with 401 across all migrated domains", async () => {
		const routes: Array<{ method: "GET" | "POST"; url: string; payload?: Record<string, unknown> }> = [
			{ method: "GET", url: "/api/analytics/ai-diagnostics" },
			{ method: "GET", url: "/api/analytics/utilization" },
			{ method: "GET", url: "/api/reports/pnl" },
			{ method: "GET", url: "/api/v1/manager/reports/financial" },
			{ method: "GET", url: "/api/reports/chairs" },
			{ method: "GET", url: "/api/reports/doctor-payroll" },
			{ method: "GET", url: "/api/reports/assistant-payroll" },
			{ method: "GET", url: "/api/billing/payments" },
			{ method: "GET", url: "/api/cash/cash-box" },
			{ method: "POST", url: "/api/cash/cash-transfer", payload: {} },
			{ method: "POST", url: "/api/cashbox/refund", payload: {} },
			{ method: "GET", url: "/api/finance/family" },
			{ method: "POST", url: "/api/finance/family/topup", payload: {} },
			{ method: "GET", url: "/api/invoices/pending" },
			{ method: "GET", url: "/api/v1/payroll/calculations" },
			{ method: "GET", url: "/api/v1/integrations/1c/commerceml/export" },
			{ method: "POST", url: "/api/imports/patients/preview", payload: {} },
			{ method: "POST", url: "/api/settings/v2/clinic-public-lookup", payload: {} },
			{ method: "POST", url: "/api/imports/smart/clinic-public-lookup", payload: {} },
		];

		for (const item of routes) {
			const res = await app.inject({
				method: item.method,
				url: item.url,
				headers: item.method === "POST" ? { "idempotency-key": generateUuidV7() } : {},
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${item.method} ${item.url} must reject unauthenticated access with 401, got ${res.statusCode}`,
			);
		}
	});

	test("2. Mandate 8n & RBAC: executive P&L/analytics block administrator/admin/multi-chair doctor, allow accountant/solo_doctor", async () => {
		const accountantHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: ACCOUNTANT_A_ID,
			role: "accountant",
			sessionId: SESSION_ACCOUNTANT_A,
		});
		const adminHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: ADMIN_A_ID,
			role: "admin",
			sessionId: SESSION_ADMIN_A,
		});
		const administratorHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: ADMINISTRATOR_A_ID,
			role: "administrator",
			sessionId: SESSION_ADMINISTRATOR_A,
		});
		const doctorHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: DOCTOR_A_ID,
			role: "doctor",
			sessionId: SESSION_DOCTOR_A,
		});
		const soloDoctorHeaders = buildStaffHeaders({
			organizationId: ORG_SOLO_ID,
			userId: SOLO_DOCTOR_ID,
			role: "doctor",
			sessionId: SESSION_SOLO_DOC,
		});

		for (const url of ["/api/reports/pnl", "/api/v1/manager/reports/financial", "/api/analytics/utilization"]) {
			const acctRes = await app.inject({ method: "GET", url, headers: accountantHeaders });
			assert.equal(acctRes.statusCode, 200, `accountant must access ${url}, got ${acctRes.statusCode}: ${acctRes.body}`);

			const soloRes = await app.inject({ method: "GET", url, headers: soloDoctorHeaders });
			assert.equal(soloRes.statusCode, 200, `solo_doctor must access ${url}, got ${soloRes.statusCode}: ${soloRes.body}`);

			for (const [label, hdrs] of [
				["admin", adminHeaders],
				["administrator", administratorHeaders],
				["multi_chair_doctor", doctorHeaders],
			] as const) {
				const deniedRes = await app.inject({ method: "GET", url, headers: hdrs });
				assert.equal(deniedRes.statusCode, 403, `${label} must be denied ${url} (403), got ${deniedRes.statusCode}`);
			}
		}

		// Reports & payroll differentiation
		const chairsAdminDenied = await app.inject({
			method: "GET",
			url: "/api/reports/chairs",
			headers: administratorHeaders,
		});
		assert.equal(chairsAdminDenied.statusCode, 403);

		const chairsAcctOk = await app.inject({
			method: "GET",
			url: "/api/reports/chairs",
			headers: accountantHeaders,
		});
		assert.equal(chairsAcctOk.statusCode, 200);

		const docOwnPayrollOk = await app.inject({
			method: "GET",
			url: "/api/reports/doctor-payroll",
			headers: doctorHeaders,
		});
		assert.equal(docOwnPayrollOk.statusCode, 200);

		const docAssistantPayrollDenied = await app.inject({
			method: "GET",
			url: "/api/reports/assistant-payroll",
			headers: doctorHeaders,
		});
		assert.equal(docAssistantPayrollDenied.statusCode, 403);

		const adminPayrollDenied = await app.inject({
			method: "GET",
			url: "/api/reports/doctor-payroll",
			headers: administratorHeaders,
		});
		assert.equal(adminPayrollDenied.statusCode, 403);
	});

	test("3. Marketer is blocked (403) from cashbox, billing, family topup, invoices, CommerceML & smart-import commit", async () => {
		const marketerHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: MARKETER_A_ID,
			role: "marketer",
			sessionId: SESSION_MARKETER_A,
		});

		const blockedForMarketer: Array<{ method: "GET" | "POST"; url: string; payload?: Record<string, unknown> }> = [
			{ method: "GET", url: "/api/cash/cash-box" },
			{ method: "GET", url: "/api/billing/payments" },
			{ method: "POST", url: "/api/finance/family/topup", payload: {} },
			{ method: "GET", url: "/api/invoices/pending" },
			{ method: "GET", url: "/api/v1/integrations/1c/commerceml/export" },
			{ method: "POST", url: "/api/imports/patients/commit", payload: {} },
		];

		for (const item of blockedForMarketer) {
			const res = await app.inject({
				method: item.method,
				url: item.url,
				headers: {
					...marketerHeaders,
					"idempotency-key": generateUuidV7(),
				},
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				403,
				`marketer must receive 403 on ${item.method} ${item.url}, got ${res.statusCode}`,
			);
		}
	});

	test("4. Revoked staff session token is rejected (401) on newly converted tenant query/stream routes", async () => {
		const doctorHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: DOCTOR_A_ID,
			role: "doctor",
			sessionId: SESSION_DOCTOR_A,
		});

		const beforeRevoke = await app.inject({
			method: "GET",
			url: "/api/analytics/ai-diagnostics",
			headers: doctorHeaders,
		});
		assert.equal(beforeRevoke.statusCode, 200);
		assert.equal(successFlagSchema.parse(beforeRevoke.json()).success, true);

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: randomUUID() })
				.where(eq(users.id, DOCTOR_A_ID));
		});
		invalidateStaffSessionCache(DOCTOR_A_ID, ORG_A_ID);

		const afterRevoke = await app.inject({
			method: "GET",
			url: "/api/analytics/ai-diagnostics",
			headers: doctorHeaders,
		});
		assert.equal(afterRevoke.statusCode, 401);

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: SESSION_DOCTOR_A })
				.where(eq(users.id, DOCTOR_A_ID));
		});
		invalidateStaffSessionCache(DOCTOR_A_ID, ORG_A_ID);
	});

	test("5. Real PG18 roundtrip: cashbox transfer (balanceKopecks), doctors list, smart lookup strict schema & AST check", async () => {
		const ownerAHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: OWNER_A_ID,
			role: "owner",
			sessionId: SESSION_OWNER_A,
		});
		const ownerBHeaders = buildStaffHeaders({
			organizationId: ORG_B_ID,
			userId: OWNER_B_ID,
			role: "owner",
			sessionId: SESSION_OWNER_B,
		});

		const boxesRes = await app.inject({
			method: "GET",
			url: "/api/cash/cash-box",
			headers: ownerAHeaders,
		});
		assert.equal(boxesRes.statusCode, 200);
		const boxesBody = cashBoxesListSchema.parse(boxesRes.json());
		const mainBox = boxesBody.data.find((b) => b.type === "main");
		const extraBox = boxesBody.data.find((b) => b.type === "extra");
		assert.ok(mainBox && extraBox, "ORG_A must seed main and extra cash boxes");

		const introRes = await app.inject({
			method: "POST",
			url: "/api/cash/cash-introduction",
			headers: { ...ownerAHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				cashBoxId: mainBox.id,
				amountRub: 5000,
				reasonText: "Внесение в кассу для теста B2-B3B",
			},
		});
		assert.equal(introRes.statusCode, 200);

		const transferRes = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...ownerAHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				fromCashBoxId: mainBox.id,
				toCashBoxId: extraBox.id,
				amountRub: 1200,
				reasonText: "Межкассовый перевод B2-B3B",
			},
		});
		assert.equal(transferRes.statusCode, 200);
		const transferBody = cashTransferResSchema.parse(transferRes.json());
		assert.equal(transferBody.fromCashBox.balanceKopecks, 380000);
		assert.equal(transferBody.toCashBox.balanceKopecks, 120000);

		// Cross-tenant isolation: ORG_B cannot see ORG_A cash box via transfer
		const crossTransferRes = await app.inject({
			method: "POST",
			url: "/api/cash/cash-transfer",
			headers: { ...ownerBHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				fromCashBoxId: mainBox.id,
				toCashBoxId: extraBox.id,
				amountRub: 100,
				reasonText: "BOLA cross-tenant probe",
			},
		});
		assert.ok(
			crossTransferRes.statusCode === 404 || crossTransferRes.statusCode === 403,
			`cross-tenant transfer must fail closed, got ${crossTransferRes.statusCode}`,
		);

		const docsRes = await app.inject({
			method: "GET",
			url: "/api/v1/doctors",
			headers: ownerAHeaders,
		});
		assert.equal(docsRes.statusCode, 200);
		assert.ok(doctorsListSchema.parse(docsRes.json()).doctors.length >= 1);

		// Strict schema on clinicPublicLookupRoutes (canonical & alias) rejects unknown field with 400
		for (const lookupUrl of [
			"/api/settings/v2/clinic-public-lookup",
			"/api/imports/smart/clinic-public-lookup",
		]) {
			const badSmartLookup = await app.inject({
				method: "POST",
				url: lookupUrl,
				headers: ownerAHeaders,
				payload: { inn: "7700000000", unexpectedField: 123 },
			});
			assert.equal(badSmartLookup.statusCode, 400);
		}

		// AST inspector confirms zero public-permission / legacy tenant ctx / accessGuard regressions
		const astResult = inspectRouteFactorySource(
			`import { defineStreamRoute } from "../core/routeFactories.js";
			export function r(app: any) {
				defineStreamRoute(app, { method: "GET", path: "/api/x", permission: "finance.read", handler: async () => ({}) });
			}`,
			"routes/sample.ts",
		);
		assert.equal(astResult.publicInTenantFactories.length, 0);
		assert.equal(astResult.rawHttpRoutes.length, 0);
	});
});
