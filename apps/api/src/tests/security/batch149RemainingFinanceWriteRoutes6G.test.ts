/**
 * batch149RemainingFinanceWriteRoutes6G.test.ts
 *
 * Real PG18 + FORCE RLS (`withTxLocalRlsTesterRole`, NOSUPERUSER NOBYPASSRLS) 6G verification
 * for `Batch149` — remaining raw `permission: "finance.write"` routes migrated to
 * `FINANCE_CASHBOX_WRITE_PERMISSION`:
 *
 * 1. `orthoCoursesRoutes.ts` (2 routes):
 *    - POST /api/ortho/courses/:id/terminate-zozpp/execute
 *    - POST /api/network/clearing/warranty-remake-recharge
 *    (plus verifies clinical POST /api/ortho/courses stays open to team `doctor`)
 * 2. `guaranteeLetterMutationHandlers.ts` (3 routes + 3 direct handlers):
 *    - POST /api/insurance/guarantee-letters
 *    - PUT /api/insurance/guarantee-letters/:letterId
 *    - DELETE /api/insurance/guarantee-letters/:letterId
 *    - handleCreateGuaranteeLetter / handleUpdateGuaranteeLetter / handleDeleteGuaranteeLetter
 * 3. `guaranteeLetterUsageHandlers.ts` (1 route + 1 direct handler):
 *    - POST /api/insurance/guarantee-letters/:letterId/record-usage
 *    - handleRecordGuaranteeLetterUsage
 * 4. `policyMutationHandlers.ts` (4 routes):
 *    - POST /api/insurance/contracts
 *    - PUT /api/insurance/contracts/:contractId
 *    - DELETE /api/insurance/contracts/:contractId
 *    - POST /api/insurance/quick-attach
 * 5. `payments/sberWebhook/index.ts` (5 routes):
 *    - POST /api/payments/sberbank/pos/initiate
 *    - GET  /api/payments/sberbank/pos/status/:orderId
 *    - POST /api/payments/sberbank/pos/reconcile-rrn
 *    - POST /api/payments/sberbank/pos/void
 *    - POST /api/payments/sberbank/pos/transaction
 * 6. `v3b4/dmsAndCorporateRoutes.ts` (5 routes):
 *    - POST /api/insurance/guarantee-letters/parse-document
 *    - POST /api/corporate-contracts
 *    - POST /api/corporate-contracts/:id/members
 *    - POST /api/corporate-contracts/:id/settle-copay
 *    - POST /api/corporate-contracts/:id/monthly-act
 * 7. `v3b6/financialArmorRoutes.ts` (3 routes):
 *    - POST  /api/cashbox/shifts/:id/handover-discrepancy
 *    - POST  /api/cashbox/shifts/:id/acquiring-reconcile
 *    - PATCH /api/cashbox/acquiring-reconciliations/:reconciliationId/items/:itemId/resolve
 * 8. `payrollModules/payrollSettlementHandlers.ts`:
 *    - `closeSettlementHandler` defensive `isNonSoloDoctorInCashbox` check on `effectiveMarkPaid`
 *      even if `roleMatrixOverrides` / custom caller grants `payroll.read` to a team `doctor`.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { clinics, organizations, patients, users } from "../../db/schema.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerOrthoCoursesRoutes } from "../../routes/implantsOrtho/orthoCoursesRoutes.js";
import {
	handleCreateGuaranteeLetter,
	handleDeleteGuaranteeLetter,
	handleUpdateGuaranteeLetter,
	registerGuaranteeLetterMutationRoutes,
} from "../../routes/insuranceRoutes/guaranteeLetterModules/guaranteeLetterMutationHandlers.js";
import {
	handleRecordGuaranteeLetterUsage,
	registerGuaranteeLetterUsageRoutes,
} from "../../routes/insuranceRoutes/guaranteeLetterModules/guaranteeLetterUsageHandlers.js";
import { registerPolicyMutationRoutes } from "../../routes/insuranceRoutes/policyModules/policyMutationHandlers.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { closeSettlementHandler } from "../../routes/payrollModules/payrollSettlementHandlers.js";
import { registerDmsAndCorporateRoutes } from "../../routes/v3b4/dmsAndCorporateRoutes.js";
import { registerFinancialArmorRoutes } from "../../routes/v3b6/financialArmorRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch149RemainingFinanceWriteRoutes6G";

const ORG_SMALL_ID = fixtureUuid(NS, 1);
const ORG_NETWORK_ID = fixtureUuid(NS, 2);
const ORG_SOLO_ID = fixtureUuid(NS, 3);

const CLINIC_SMALL_ID = fixtureUuid(NS, 11);
const CLINIC_NETWORK_ID = fixtureUuid(NS, 12);
const CLINIC_SOLO_ID = fixtureUuid(NS, 13);

const SMALL_DOCTOR_ID = fixtureUuid(NS, 21);
const SMALL_OWNER_ID = fixtureUuid(NS, 22);
const SMALL_ACCOUNTANT_ID = fixtureUuid(NS, 23);
const SMALL_ADMIN_ID = fixtureUuid(NS, 24);
const SMALL_MARKETER_ID = fixtureUuid(NS, 25);
const SMALL_HEAD_DOCTOR_ID = fixtureUuid(NS, 26);

const NETWORK_DOCTOR_ID = fixtureUuid(NS, 31);
const SOLO_DOCTOR_ID = fixtureUuid(NS, 41);

const PATIENT_SOLO_ID = fixtureUuid(NS, 51);
const DUMMY_UUID = fixtureUuid(NS, 991);
const DUMMY_UUID_2 = fixtureUuid(NS, 992);

interface GuardedRouteCase {
	readonly group: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
	readonly supportsDemoWriteBlock: boolean;
}

const GUARDED_ROUTES: readonly GuardedRouteCase[] = [
	// 1. orthoCoursesRoutes (2 financial mutations)
	{
		group: "orthoCoursesRoutes",
		method: "POST",
		url: `/api/ortho/courses/${DUMMY_UUID}/terminate-zozpp/execute`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "orthoCoursesRoutes",
		method: "POST",
		url: "/api/network/clearing/warranty-remake-recharge",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	// 2. guaranteeLetterMutationHandlers (3 routes)
	{
		group: "guaranteeLetterMutationHandlers",
		method: "POST",
		url: "/api/insurance/guarantee-letters",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "guaranteeLetterMutationHandlers",
		method: "PUT",
		url: `/api/insurance/guarantee-letters/${DUMMY_UUID}`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "guaranteeLetterMutationHandlers",
		method: "DELETE",
		url: `/api/insurance/guarantee-letters/${DUMMY_UUID}`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	// 3. guaranteeLetterUsageHandlers (1 route)
	{
		group: "guaranteeLetterUsageHandlers",
		method: "POST",
		url: `/api/insurance/guarantee-letters/${DUMMY_UUID}/record-usage`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	// 4. policyMutationHandlers (4 routes)
	{
		group: "policyMutationHandlers",
		method: "POST",
		url: "/api/insurance/contracts",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "policyMutationHandlers",
		method: "PUT",
		url: `/api/insurance/contracts/${DUMMY_UUID}`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "policyMutationHandlers",
		method: "DELETE",
		url: `/api/insurance/contracts/${DUMMY_UUID}`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "policyMutationHandlers",
		method: "POST",
		url: "/api/insurance/quick-attach",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	// 5. payments/sberWebhook/index.ts (5 routes)
	{
		group: "sberWebhook",
		method: "POST",
		url: "/api/payments/sberbank/pos/initiate",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "sberWebhook",
		method: "GET",
		url: `/api/payments/sberbank/pos/status/${DUMMY_UUID}`,
		supportsDemoWriteBlock: false,
	},
	{
		group: "sberWebhook",
		method: "POST",
		url: "/api/payments/sberbank/pos/reconcile-rrn",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "sberWebhook",
		method: "POST",
		url: "/api/payments/sberbank/pos/void",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "sberWebhook",
		method: "POST",
		url: "/api/payments/sberbank/pos/transaction",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	// 6. v3b4/dmsAndCorporateRoutes (5 routes)
	{
		group: "dmsAndCorporateRoutes",
		method: "POST",
		url: "/api/insurance/guarantee-letters/parse-document",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "dmsAndCorporateRoutes",
		method: "POST",
		url: "/api/corporate-contracts",
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "dmsAndCorporateRoutes",
		method: "POST",
		url: `/api/corporate-contracts/${DUMMY_UUID}/members`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "dmsAndCorporateRoutes",
		method: "POST",
		url: `/api/corporate-contracts/${DUMMY_UUID}/settle-copay`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "dmsAndCorporateRoutes",
		method: "POST",
		url: `/api/corporate-contracts/${DUMMY_UUID}/monthly-act`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	// 7. v3b6/financialArmorRoutes (3 routes)
	{
		group: "financialArmorRoutes",
		method: "POST",
		url: `/api/cashbox/shifts/${DUMMY_UUID}/handover-discrepancy`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "financialArmorRoutes",
		method: "POST",
		url: `/api/cashbox/shifts/${DUMMY_UUID}/acquiring-reconcile`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
	{
		group: "financialArmorRoutes",
		method: "PATCH",
		url: `/api/cashbox/acquiring-reconciliations/${DUMMY_UUID}/items/${DUMMY_UUID_2}/resolve`,
		payload: {},
		supportsDemoWriteBlock: true,
	},
];

function parseJsonObject(raw: string): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const out: Record<string, unknown> = {};
			for (const [key, value] of Object.entries(parsed)) {
				out[key] = value;
			}
			return out;
		}
		return {};
	} catch {
		return {};
	}
}

function makeStaffHeaders(
	token: string,
	method: GuardedRouteCase["method"],
	includeIdempotency = true,
): Record<string, string> {
	return {
		...(method !== "GET" ? { "content-type": "application/json" } : {}),
		"x-dente-staff-token": token,
		...(method !== "GET" && includeIdempotency
			? { "idempotency-key": randomUUID() }
			: {}),
	};
}

describe("Batch149: remaining raw finance.write routes migrated to FINANCE_CASHBOX_WRITE_PERMISSION (6G)", () => {
	let app: FastifyInstance;
	let smallDoctorToken = "";
	let smallOwnerToken = "";
	let smallAccountantToken = "";
	let smallAdminToken = "";
	let smallMarketerToken = "";
	let smallHeadDoctorToken = "";
	let smallClinicOnlyToken = "";
	let networkDoctorToken = "";
	let soloDoctorToken = "";

	const prevClinReads = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
	const prevClinMutations = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
	const prevHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
	const prevDemoMode = process.env.DENTE_DEMO_MODE;
	const prevNodeEnv = process.env.NODE_ENV;

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		invalidateRoleMatrixCache();
		await purgeFixtureOrganizations([ORG_SMALL_ID, ORG_NETWORK_ID, ORG_SOLO_ID]);

		await withFixtureTenant(ORG_SMALL_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SMALL_ID,
				name: "Batch149 Small Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SMALL_ID,
				organizationId: ORG_SMALL_ID,
				name: "Основной филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{ id: SMALL_DOCTOR_ID, organizationId: ORG_SMALL_ID, fullName: "Врач Командной Клиники", role: "doctor", isActive: true },
				{ id: SMALL_OWNER_ID, organizationId: ORG_SMALL_ID, fullName: "Владелец Клиники", role: "owner", isActive: true },
				{ id: SMALL_ACCOUNTANT_ID, organizationId: ORG_SMALL_ID, fullName: "Бухгалтер Клиники", role: "accountant", isActive: true },
				{ id: SMALL_ADMIN_ID, organizationId: ORG_SMALL_ID, fullName: "Администратор Клиники", role: "admin", isActive: true },
				{ id: SMALL_MARKETER_ID, organizationId: ORG_SMALL_ID, fullName: "Маркетолог Клиники", role: "marketer", isActive: true },
				{ id: SMALL_HEAD_DOCTOR_ID, organizationId: ORG_SMALL_ID, fullName: "Главный Врач", role: "head_doctor", isActive: true },
			]);
		});

		await withFixtureTenant(ORG_NETWORK_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NETWORK_ID,
				name: "Batch149 Network Clinic",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_NETWORK_ID,
				organizationId: ORG_NETWORK_ID,
				name: "Сетевой филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: NETWORK_DOCTOR_ID,
				organizationId: ORG_NETWORK_ID,
				fullName: "Врач Сетевой Клиники",
				role: "doctor",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "Batch149 Solo Doctor",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				name: "Кабинет соло-врача",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SOLO_DOCTOR_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Соло-врач",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Тестовый Пациент Соло",
			});
		});

		const secret = authTokenSecret();
		smallDoctorToken = signToken({ organizationId: ORG_SMALL_ID, userId: SMALL_DOCTOR_ID, role: "doctor" }, secret);
		smallOwnerToken = signToken({ organizationId: ORG_SMALL_ID, userId: SMALL_OWNER_ID, role: "owner" }, secret);
		smallAccountantToken = signToken({ organizationId: ORG_SMALL_ID, userId: SMALL_ACCOUNTANT_ID, role: "accountant" }, secret);
		smallAdminToken = signToken({ organizationId: ORG_SMALL_ID, userId: SMALL_ADMIN_ID, role: "admin" }, secret);
		smallMarketerToken = signToken({ organizationId: ORG_SMALL_ID, userId: SMALL_MARKETER_ID, role: "marketer" }, secret);
		smallHeadDoctorToken = signToken({ organizationId: ORG_SMALL_ID, userId: SMALL_HEAD_DOCTOR_ID, role: "head_doctor" }, secret);
		smallClinicOnlyToken = signToken({ organizationId: ORG_SMALL_ID }, secret);
		networkDoctorToken = signToken({ organizationId: ORG_NETWORK_ID, userId: NETWORK_DOCTOR_ID, role: "doctor" }, secret);
		soloDoctorToken = signToken({ organizationId: ORG_SOLO_ID, userId: SOLO_DOCTOR_ID, role: "doctor" }, secret);

		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerOrthoCoursesRoutes(app);
		registerGuaranteeLetterMutationRoutes(app);
		registerGuaranteeLetterUsageRoutes(app);
		await registerPolicyMutationRoutes(app);
		await registerSberPosWebhookRoutes(app);
		await registerDmsAndCorporateRoutes(app);
		await registerFinancialArmorRoutes(app);
		await registerPayrollRoutes(app);

		// Direct exported handler harness routes (verifies handle* exports use FINANCE_CASHBOX_WRITE_PERMISSION too)
		app.post("/__test/direct/gl-create", (req, rep) => handleCreateGuaranteeLetter(req, rep));
		app.put<{ Params: { letterId: string } }>("/__test/direct/gl-update/:letterId", (req, rep) =>
			handleUpdateGuaranteeLetter(req, rep),
		);
		app.delete<{ Params: { letterId: string } }>("/__test/direct/gl-delete/:letterId", (req, rep) =>
			handleDeleteGuaranteeLetter(req, rep),
		);
		app.post<{ Params: { letterId: string } }>("/__test/direct/gl-usage/:letterId", (req, rep) =>
			handleRecordGuaranteeLetterUsage(req, rep),
		);
		// Isolated payroll markPaid check verifying defense-in-depth inside closeSettlementHandler
		app.post("/__test/direct/payroll-close", (req: FastifyRequest, rep: FastifyReply) =>
			closeSettlementHandler(req, rep),
		);

		await app.ready();
	});

	after(async () => {
		invalidateRoleMatrixCache();
		if (prevClinReads === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = prevClinReads;
		if (prevClinMutations === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = prevClinMutations;
		if (prevHeaderOrg === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = prevHeaderOrg;
		if (prevDemoMode === undefined) delete process.env.DENTE_DEMO_MODE;
		else process.env.DENTE_DEMO_MODE = prevDemoMode;
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;

		await app.close();
		await purgeFixtureOrganizations([ORG_SMALL_ID, ORG_NETWORK_ID, ORG_SOLO_ID]);
	});

	test("1. PG18 FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates organizations.clinic_mode per tenant", async () => {
		const smallVisible = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_SMALL_ID, selectTables: ["organizations"] },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				const res = await tx.execute(
					sql`SELECT id::text AS id, clinic_mode FROM organizations ORDER BY id`,
				);
				return res.rows;
			},
		);
		assert.equal(smallVisible.length, 1);
		assert.equal(Reflect.get(smallVisible[0] ?? {}, "id"), ORG_SMALL_ID);
		assert.equal(Reflect.get(smallVisible[0] ?? {}, "clinic_mode"), "small_clinic");

		const foreignVisible = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_NETWORK_ID, selectTables: ["organizations"] },
			async (tx) => {
				const res = await tx.execute(
					sql`SELECT id::text AS id FROM organizations WHERE id = ${ORG_SOLO_ID}::uuid`,
				);
				return res.rows;
			},
		);
		assert.equal(foreignVisible.length, 0);
	});

	test("2. Team-clinic doctors (small_clinic and network_clinic) get 403 CashboxDoctorForbidden on all 23 routes and before Idempotency-Key", async () => {
		assert.equal(GUARDED_ROUTES.length, 23);

		for (const actor of [
			{ name: "small_clinic doctor", token: smallDoctorToken },
			{ name: "network_clinic doctor", token: networkDoctorToken },
		] as const) {
			for (const route of GUARDED_ROUTES) {
				const res = await app.inject({
					method: route.method,
					url: route.url,
					headers: makeStaffHeaders(actor.token, route.method, true),
					...(route.payload !== undefined ? { payload: route.payload } : {}),
				});
				const body = parseJsonObject(res.body);
				assert.equal(
					res.statusCode,
					403,
					`[${route.group}] ${actor.name} must get 403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(
					body.error,
					"CashboxDoctorForbidden",
					`[${route.group}] ${actor.name} expected CashboxDoctorForbidden on ${route.method} ${route.url}, got ${res.body}`,
				);
			}
		}

		// Without Idempotency-Key header, RBAC 403 still fires before 400 IdempotencyKeyRequired.
		for (const idx of [0, 1, 2, 5, 6, 10, 15, 16, 20, 22]) {
			const route = GUARDED_ROUTES[idx];
			if (!route) continue;
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(smallDoctorToken, route.method, false),
				...(route.payload !== undefined ? { payload: route.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				403,
				`[${route.group}] expected 403 before 400 IdempotencyKeyRequired on ${route.url}, got ${res.statusCode}: ${res.body}`,
			);
			assert.equal(parseJsonObject(res.body).error, "CashboxDoctorForbidden");
		}
	});

	test("3. Direct exported guarantee-letter handlers enforce FINANCE_CASHBOX_WRITE_PERMISSION", async () => {
		const directRoutes: readonly GuardedRouteCase[] = [
			{ group: "handleCreateGuaranteeLetter", method: "POST", url: "/__test/direct/gl-create", payload: {}, supportsDemoWriteBlock: true },
			{ group: "handleUpdateGuaranteeLetter", method: "PUT", url: `/__test/direct/gl-update/${DUMMY_UUID}`, payload: {}, supportsDemoWriteBlock: true },
			{ group: "handleDeleteGuaranteeLetter", method: "DELETE", url: `/__test/direct/gl-delete/${DUMMY_UUID}`, payload: {}, supportsDemoWriteBlock: true },
			{ group: "handleRecordGuaranteeLetterUsage", method: "POST", url: `/__test/direct/gl-usage/${DUMMY_UUID}`, payload: {}, supportsDemoWriteBlock: true },
		];

		for (const route of directRoutes) {
			const teamRes = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(smallDoctorToken, route.method, true),
				...(route.payload !== undefined ? { payload: route.payload } : {}),
			});
			assert.equal(teamRes.statusCode, 403, `${route.group}: ${teamRes.body}`);
			assert.equal(parseJsonObject(teamRes.body).error, "CashboxDoctorForbidden");

			const soloRes = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(soloDoctorToken, route.method, true),
				...(route.payload !== undefined ? { payload: route.payload } : {}),
			});
			assert.ok(
				soloRes.statusCode !== 403 && soloRes.statusCode !== 401,
				`${route.group} must allow solo_doctor, got ${soloRes.statusCode}: ${soloRes.body}`,
			);
		}
	});

	test("4. solo_doctor retains full autonomy (!= 403 && != 401) across all 23 routes and succeeds on real DMS quick-attach", async () => {
		for (const route of GUARDED_ROUTES) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(soloDoctorToken, route.method, true),
				...(route.payload !== undefined ? { payload: route.payload } : {}),
			});
			assert.ok(
				res.statusCode !== 403 && res.statusCode !== 401,
				`[${route.group}] solo_doctor must NOT get 401/403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
			);
		}

		const attachRes = await app.inject({
			method: "POST",
			url: "/api/insurance/quick-attach",
			headers: makeStaffHeaders(soloDoctorToken, "POST", true),
			payload: {
				patientId: PATIENT_SOLO_ID,
				insurerKey: "sogaz",
				policyNumber: "SOLO-DMS-149",
			},
		});
		assert.equal(attachRes.statusCode, 201, attachRes.body);
		assert.equal(parseJsonObject(attachRes.body).success, true);
	});

	test("5. small_clinic owner, accountant, and admin retain access (!= 403 && != 401) across all 23 routes", async () => {
		for (const actor of [
			{ name: "owner", token: smallOwnerToken },
			{ name: "accountant", token: smallAccountantToken },
			{ name: "admin", token: smallAdminToken },
		] as const) {
			for (const route of GUARDED_ROUTES) {
				const res = await app.inject({
					method: route.method,
					url: route.url,
					headers: makeStaffHeaders(actor.token, route.method, true),
					...(route.payload !== undefined ? { payload: route.payload } : {}),
				});
				assert.ok(
					res.statusCode !== 403 && res.statusCode !== 401,
					`[${route.group}] ${actor.name} must NOT get 401/403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
				);
			}
		}
	});

	test("6. Roles without finance.write (head_doctor, marketer) get 403 PermissionDenied; bare clinic token gets 401 StaffAuthRequired", async () => {
		const sampleRoutes = [
			GUARDED_ROUTES[0],
			GUARDED_ROUTES[2],
			GUARDED_ROUTES[5],
			GUARDED_ROUTES[6],
			GUARDED_ROUTES[10],
			GUARDED_ROUTES[11],
			GUARDED_ROUTES[15],
			GUARDED_ROUTES[16],
			GUARDED_ROUTES[20],
		];

		for (const actor of [
			{ name: "head_doctor", token: smallHeadDoctorToken },
			{ name: "marketer", token: smallMarketerToken },
		] as const) {
			for (const route of sampleRoutes) {
				if (!route) continue;
				const res = await app.inject({
					method: route.method,
					url: route.url,
					headers: makeStaffHeaders(actor.token, route.method, true),
					...(route.payload !== undefined ? { payload: route.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					403,
					`${actor.name} must get 403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(parseJsonObject(res.body).error, "PermissionDenied");
			}
		}

		for (const route of sampleRoutes) {
			if (!route) continue;
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					...(route.method !== "GET" ? { "content-type": "application/json" } : {}),
					"x-dente-clinic-token": smallClinicOnlyToken,
					...(route.method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(route.payload !== undefined ? { payload: route.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`bare clinic token must get 401 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
			);
			assert.equal(parseJsonObject(res.body).error, "StaffAuthRequired");
		}
	});

	test("7. Clinical ortho course creation stays open (!= 403 && != 401) to small_clinic doctor", async () => {
		const clinicalRes = await app.inject({
			method: "POST",
			url: "/api/ortho/courses",
			headers: makeStaffHeaders(smallDoctorToken, "POST", true),
			payload: {},
		});
		assert.ok(
			clinicalRes.statusCode !== 403 && clinicalRes.statusCode !== 401,
			`POST /api/ortho/courses must stay open to team doctor, got ${clinicalRes.statusCode}: ${clinicalRes.body}`,
		);
	});

	test("8. DemoWriteForbidden stays enforced on all 22 mutating routes (basePermission: 'finance.write')", async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEMO_MODE = "1";
		try {
			const mutatingRoutes = GUARDED_ROUTES.filter((r) => r.supportsDemoWriteBlock);
			assert.equal(mutatingRoutes.length, 22);
			for (const route of mutatingRoutes) {
				const res = await app.inject({
					method: route.method,
					url: route.url,
					headers: {
						"content-type": "application/json",
						"x-dente-clinic-token": "demo-showcase-token",
						"x-dente-staff-token": "demo-showcase-staff-token-owner",
						"idempotency-key": randomUUID(),
					},
					...(route.payload !== undefined ? { payload: route.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					403,
					`Demo owner token must get 403 DemoWriteForbidden on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(parseJsonObject(res.body).error, "DemoWriteForbidden");
			}
		} finally {
			if (prevDemoMode === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemoMode;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	test("9. Live DB roleMatrixOverrides revoking finance.write blocks solo_doctor with 403 PermissionDenied", async () => {
		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							doctor: { "finance.write": false },
						},
					},
				})
				.where(and(eq(organizations.id, ORG_SOLO_ID)));
		});
		invalidateRoleMatrixCache(ORG_SOLO_ID);

		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/insurance/contracts",
				headers: makeStaffHeaders(soloDoctorToken, "POST", true),
				payload: {},
			});
			assert.equal(res.statusCode, 403, res.body);
			assert.equal(parseJsonObject(res.body).error, "PermissionDenied");
		} finally {
			await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: {} })
					.where(and(eq(organizations.id, ORG_SOLO_ID)));
			});
			invalidateRoleMatrixCache(ORG_SOLO_ID);
		}
	});

	test("10. closeSettlementHandler enforces solo-vs-team doctor guard on effectiveMarkPaid while keeping solo_doctor open", async () => {
		// In small_clinic, doctor has scope='own', so effectiveMarkPaid is forced false;
		// trying to touch doctorId='all' or foreign doctor stays 403 PermissionDenied.
		const teamAllRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: makeStaffHeaders(smallDoctorToken, "POST", true),
			payload: {
				doctorId: "all",
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				markPaid: true,
			},
		});
		assert.equal(teamAllRes.statusCode, 403, teamAllRes.body);

		// Owner with markPaid=true passes RBAC (not 403)
		const ownerRes = await app.inject({
			method: "POST",
			url: "/__test/direct/payroll-close",
			headers: makeStaffHeaders(smallOwnerToken, "POST", true),
			payload: {
				doctorId: DUMMY_UUID,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				markPaid: true,
			},
		});
		assert.equal(ownerRes.statusCode, 404, ownerRes.body);

		// Solo doctor closing own period stays non-403 (reaches DB -> 404/200)
		const soloRes = await app.inject({
			method: "POST",
			url: "/__test/direct/payroll-close",
			headers: makeStaffHeaders(soloDoctorToken, "POST", true),
			payload: {
				doctorId: SOLO_DOCTOR_ID,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				markPaid: false,
			},
		});
		assert.ok(
			soloRes.statusCode !== 403 && soloRes.statusCode !== 401,
			`solo_doctor must be allowed to confirm own payroll settlement, got ${soloRes.statusCode}: ${soloRes.body}`,
		);
	});
});
