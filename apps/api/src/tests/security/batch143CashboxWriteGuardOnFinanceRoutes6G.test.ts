/**
 * batch143CashboxWriteGuardOnFinanceRoutes6G.test.ts
 *
 * Real PG18 + FORCE RLS (`withTxLocalRlsTesterRole`, NOSUPERUSER NOBYPASSRLS) 6G verification
 * for `FINANCE_CASHBOX_WRITE_PERMISSION` across all 10 finance-write route groups (29 routes):
 * 1. Team-clinic `doctor` (`small_clinic` and `network_clinic`) -> 403 `CashboxDoctorForbidden`
 *    strictly BEFORE `Idempotency-Key` / Zod validation / TX acquisition.
 * 2. `solo_doctor` `doctor` -> autonomy preserved (`!= 403 && != 401`, real 200/201/4xx/5xx business responses).
 * 3. `owner`, `accountant`, `admin` in `small_clinic` -> allowed (`!= 403 && != 401`).
 * 4. `head_doctor` and `marketer` (no `finance.write`) -> 403 `PermissionDenied`.
 * 5. `clinic_token` without personal staff session -> 401 `StaffAuthRequired`.
 * 6. Clinical `lab-exchange` actions (`assign`, `revisions`, `sla-alerts/scan`) stay open to team `doctor`.
 * 7. `DemoWriteForbidden` preserved on all 10 groups (`basePermission: "finance.write"` metadata).
 * 8. `allowOpenApiKey: true` preserved on `acquiringRoutes` (`finance:write` passes, `finance:read` gets 403 `INSUFFICIENT_SCOPE`).
 * 9. Live DB `roleMatrixOverrides` revocation blocks `solo_doctor` `doctor` with 403 `PermissionDenied`.
 * 10. Real PG18 `FORCE RLS` check under `withTxLocalRlsTesterRole` (`rolsuper=false, rolbypassrls=false`).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { clinics, organizations, patients, users } from "../../db/schema.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerAcquiringRoutes } from "../../routes/acquiring/acquiringRoutes.js";
import { registerBankStatementsRoutes } from "../../routes/bankStatements.js";
import { registerBillingRoutes } from "../../routes/billingRoutes/billingRouteHandlers.js";
import { registerFamilyGroupWriteRoutes } from "../../routes/family/familyGroupWriteRoutes.js";
import { registerFamilyWalletOperationsRoutes } from "../../routes/family/familyWalletOperationsRoutes.js";
import { registerFamilyWalletRoutes } from "../../routes/family/familyWalletRoutes.js";
import { registerW18FiscalClearingRoutes } from "../../routes/finance/fiscalSagaClearingAcquiringRoutes.js";
import { registerDmsRegistryRoutes } from "../../routes/insuranceRoutes/dmsRegistries/index.js";
import { registerLabExchangeClinicRoutes } from "../../routes/labExchange/labExchangeClinicRoutes.js";
import { registerNetworkPnlAndClearingRoutes } from "../../routes/network/networkPnlAndClearingRoutes.js";
import { registerPaymentSagaRoutes } from "../../routes/payments/paymentSagaRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { createApiKeyInTx } from "../../services/openPlatform/apiKeysService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch143CashboxWriteGuardOnFinanceRoutes6G";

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
const DUMMY_UUID = fixtureUuid(NS, 999);
const DUMMY_UUID_2 = fixtureUuid(NS, 998);

interface GuardedRouteCase {
	readonly group: string;
	readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload: Record<string, unknown>;
}

const GUARDED_FINANCE_WRITE_ROUTES: readonly GuardedRouteCase[] = [
	// 1. Network interbranch advance clearing
	{
		group: "networkPnlAndClearingRoutes",
		method: "POST",
		url: "/api/network/clearing/advance-transfer",
		payload: {},
	},
	// 2. 1C bank statement upload
	{
		group: "bankStatements",
		method: "POST",
		url: "/api/finance/bank-statements/upload",
		payload: {},
	},
	// 3. Family group write routes (6 routes)
	{
		group: "familyGroupWriteRoutes",
		method: "POST",
		url: "/api/finance/family",
		payload: {},
	},
	{
		group: "familyGroupWriteRoutes",
		method: "PUT",
		url: `/api/finance/family/${DUMMY_UUID}`,
		payload: {},
	},
	{
		group: "familyGroupWriteRoutes",
		method: "POST",
		url: `/api/finance/family/${DUMMY_UUID}/members`,
		payload: {},
	},
	{
		group: "familyGroupWriteRoutes",
		method: "DELETE",
		url: `/api/finance/family/${DUMMY_UUID}/members/${DUMMY_UUID_2}`,
		payload: {},
	},
	{
		group: "familyGroupWriteRoutes",
		method: "PATCH",
		url: "/api/finance/family/permissions",
		payload: {},
	},
	{
		group: "familyGroupWriteRoutes",
		method: "DELETE",
		url: `/api/finance/family/${DUMMY_UUID}`,
		payload: {},
	},
	// 4. Family wallet topup
	{
		group: "familyWalletOperationsRoutes",
		method: "POST",
		url: "/api/finance/family/topup",
		payload: {},
	},
	// 5. Family wallet pay
	{
		group: "familyWalletRoutes",
		method: "POST",
		url: "/api/finance/family/pay",
		payload: {},
	},
	// 6. Acquiring create & refund (keep allowOpenApiKey: true)
	{
		group: "acquiringRoutes",
		method: "POST",
		url: "/api/acquiring/payments",
		payload: {
			provider: "tbank",
			patientId: DUMMY_UUID,
			amountKopecks: 100_000,
		},
	},
	{
		group: "acquiringRoutes",
		method: "POST",
		url: `/api/acquiring/payments/tbank/${DUMMY_UUID}/refund`,
		payload: {
			refundKopecks: 50_000,
			reason: "Отмена оплаты",
		},
	},
	// 7. Billing payment routes (2 paths)
	{
		group: "billingRouteHandlers",
		method: "POST",
		url: "/api/payments",
		payload: {},
	},
	{
		group: "billingRouteHandlers",
		method: "POST",
		url: "/api/finance/payments",
		payload: {},
	},
	// 8. W18 fiscal saga, clearing & acquiring reconcile (4 routes)
	{
		group: "fiscalSagaClearingAcquiringRoutes",
		method: "POST",
		url: "/api/v1/finance/fiscal-saga/execute",
		payload: {},
	},
	{
		group: "fiscalSagaClearingAcquiringRoutes",
		method: "POST",
		url: "/api/v1/finance/clearing/entries",
		payload: {},
	},
	{
		group: "fiscalSagaClearingAcquiringRoutes",
		method: "POST",
		url: "/api/v1/finance/clearing/batches/settle",
		payload: {},
	},
	{
		group: "fiscalSagaClearingAcquiringRoutes",
		method: "POST",
		url: "/api/v1/finance/acquiring/reconcile",
		payload: {},
	},
	// 9. Payment saga routes (3 routes)
	{
		group: "paymentSagaRoutes",
		method: "POST",
		url: "/api/payments/sagas/initiate",
		payload: {},
	},
	{
		group: "paymentSagaRoutes",
		method: "POST",
		url: `/api/payments/sagas/${DUMMY_UUID}/confirm-terminal`,
		payload: {},
	},
	{
		group: "paymentSagaRoutes",
		method: "POST",
		url: `/api/payments/sagas/${DUMMY_UUID}/reconcile`,
		payload: {},
	},
	// 10a. DMS claims registries (5 routes)
	{
		group: "dmsRegistries",
		method: "POST",
		url: "/api/insurance/dms-registries",
		payload: {},
	},
	{
		group: "dmsRegistries",
		method: "POST",
		url: `/api/insurance/dms-registries/${DUMMY_UUID}/items`,
		payload: {},
	},
	{
		group: "dmsRegistries",
		method: "POST",
		url: `/api/insurance/dms-registries/${DUMMY_UUID}/submit`,
		payload: {},
	},
	{
		group: "dmsRegistries",
		method: "POST",
		url: `/api/insurance/dms-registries/${DUMMY_UUID}/mee-defects`,
		payload: {},
	},
	{
		group: "dmsRegistries",
		method: "POST",
		url: `/api/insurance/dms-registries/${DUMMY_UUID}/reconcile`,
		payload: {},
	},
	// 10b. Lab exchange financial settlement acts (3 routes)
	{
		group: "labExchangeClinicRoutes",
		method: "POST",
		url: "/api/lab-exchange/acts/generate",
		payload: {},
	},
	{
		group: "labExchangeClinicRoutes",
		method: "POST",
		url: `/api/lab-exchange/acts/${DUMMY_UUID}/approve`,
		payload: {},
	},
	{
		group: "labExchangeClinicRoutes",
		method: "POST",
		url: `/api/lab-exchange/acts/${DUMMY_UUID}/reconcile-payment`,
		payload: {},
	},
];

const CLINICAL_LAB_ROUTES_FOR_TEAM_DOCTOR: readonly GuardedRouteCase[] = [
	{
		group: "labExchangeClinicRoutes (clinical)",
		method: "PATCH",
		url: `/api/lab-exchange/orders/${DUMMY_UUID}/assign`,
		payload: {},
	},
	{
		group: "labExchangeClinicRoutes (clinical)",
		method: "POST",
		url: `/api/lab-exchange/orders/${DUMMY_UUID}/revisions`,
		payload: {},
	},
	{
		group: "labExchangeClinicRoutes (clinical)",
		method: "POST",
		url: "/api/lab-exchange/sla-alerts/scan",
		payload: {},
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

function makeStaffHeaders(token: string, includeIdempotency = true): Record<string, string> {
	return {
		"content-type": "application/json",
		"x-dente-staff-token": token,
		...(includeIdempotency ? { "idempotency-key": randomUUID() } : {}),
	};
}

describe("Batch143: FINANCE_CASHBOX_WRITE_PERMISSION on 10 raw finance.write route groups (6G)", () => {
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
	let openApiWriteKey = "";
	let openApiReadOnlyKey = "";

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
				name: "Batch143 Small Clinic",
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

			const writeKey = await createApiKeyInTx(tx, {
				organizationId: ORG_SMALL_ID,
				actorUserId: SMALL_OWNER_ID,
				input: {
					name: "Batch143 Acquiring Write Key",
					scopes: ["finance:write", "finance:read"],
					rateLimitRpm: 600,
					allowClinicalDiagnoses: false,
				},
			});
			openApiWriteKey = writeKey.plainTextKey;

			const readKey = await createApiKeyInTx(tx, {
				organizationId: ORG_SMALL_ID,
				actorUserId: SMALL_OWNER_ID,
				input: {
					name: "Batch143 Acquiring Read-Only Key",
					scopes: ["finance:read"],
					rateLimitRpm: 600,
					allowClinicalDiagnoses: false,
				},
			});
			openApiReadOnlyKey = readKey.plainTextKey;
		});

		await withFixtureTenant(ORG_NETWORK_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NETWORK_ID,
				name: "Batch143 Network Clinic",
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
				name: "Batch143 Solo Doctor",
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
		await registerNetworkPnlAndClearingRoutes(app);
		await app.register(registerBankStatementsRoutes);
		registerFamilyGroupWriteRoutes(app);
		registerFamilyWalletOperationsRoutes(app);
		registerFamilyWalletRoutes(app);
		await registerAcquiringRoutes(app);
		await registerBillingRoutes(app);
		registerW18FiscalClearingRoutes(app);
		registerPaymentSagaRoutes(app);
		await registerDmsRegistryRoutes(app);
		await registerLabExchangeClinicRoutes(app);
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
				const res = await tx.execute(
					sql`SELECT id::text AS id, clinic_mode FROM organizations ORDER BY id`,
				);
				return res.rows;
			},
		);
		assert.equal(smallVisible.length, 1);
		assert.equal(Reflect.get(smallVisible[0] ?? {}, "id"), ORG_SMALL_ID);
		assert.equal(Reflect.get(smallVisible[0] ?? {}, "clinic_mode"), "small_clinic");

		const soloVisible = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_SOLO_ID, selectTables: ["organizations"] },
			async (tx) => {
				const res = await tx.execute(
					sql`SELECT id::text AS id, clinic_mode FROM organizations ORDER BY id`,
				);
				return res.rows;
			},
		);
		assert.equal(soloVisible.length, 1);
		assert.equal(Reflect.get(soloVisible[0] ?? {}, "id"), ORG_SOLO_ID);
		assert.equal(Reflect.get(soloVisible[0] ?? {}, "clinic_mode"), "solo_doctor");

		const foreignLookup = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_NETWORK_ID, selectTables: ["organizations"] },
			async (tx) => {
				const res = await tx.execute(
					sql`SELECT id::text AS id FROM organizations WHERE id = ${ORG_SOLO_ID}::uuid`,
				);
				return res.rows;
			},
		);
		assert.equal(foreignLookup.length, 0);
	});

	test("2. small_clinic doctor receives 403 CashboxDoctorForbidden on all 29 guarded routes (and before Idempotency-Key on defineTenantMutation)", async () => {
		assert.equal(GUARDED_FINANCE_WRITE_ROUTES.length, 29);
		for (const route of GUARDED_FINANCE_WRITE_ROUTES) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(smallDoctorToken, true),
				payload: route.payload,
			});
			const body = parseJsonObject(res.body);
			assert.equal(
				res.statusCode,
				403,
				`[${route.group}] small_clinic doctor must get 403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
			);
			assert.equal(
				body.error,
				"CashboxDoctorForbidden",
				`[${route.group}] expected CashboxDoctorForbidden on ${route.method} ${route.url}, got ${res.body}`,
			);
		}

		// Without Idempotency-Key header, defineTenantMutation routes still enforce 403 RBAC before 400 IdempotencyKeyRequired.
		for (const mutationRoute of [
			GUARDED_FINANCE_WRITE_ROUTES[0],
			GUARDED_FINANCE_WRITE_ROUTES[1],
			GUARDED_FINANCE_WRITE_ROUTES[2],
			GUARDED_FINANCE_WRITE_ROUTES[9],
			GUARDED_FINANCE_WRITE_ROUTES[13],
			GUARDED_FINANCE_WRITE_ROUTES[21],
			GUARDED_FINANCE_WRITE_ROUTES[26],
		]) {
			if (!mutationRoute) continue;
			const noIdemRes = await app.inject({
				method: mutationRoute.method,
				url: mutationRoute.url,
				headers: makeStaffHeaders(smallDoctorToken, false),
				payload: mutationRoute.payload,
			});
			assert.equal(
				noIdemRes.statusCode,
				403,
				`[${mutationRoute.group}] expected 403 before 400 IdempotencyKeyRequired on ${mutationRoute.url}, got ${noIdemRes.statusCode}: ${noIdemRes.body}`,
			);
			assert.equal(parseJsonObject(noIdemRes.body).error, "CashboxDoctorForbidden");
		}
	});

	test("3. network_clinic doctor receives 403 CashboxDoctorForbidden on all 29 guarded routes", async () => {
		for (const route of GUARDED_FINANCE_WRITE_ROUTES) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(networkDoctorToken, true),
				payload: route.payload,
			});
			const body = parseJsonObject(res.body);
			assert.equal(
				res.statusCode,
				403,
				`[${route.group}] network_clinic doctor must get 403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
			);
			assert.equal(body.error, "CashboxDoctorForbidden");
		}
	});

	test("4. solo_doctor retains full autonomy (!= 403 && != 401) across all 29 guarded routes and succeeds on real family creation", async () => {
		for (const route of GUARDED_FINANCE_WRITE_ROUTES) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(soloDoctorToken, true),
				payload: route.payload,
			});
			assert.ok(
				res.statusCode !== 403 && res.statusCode !== 401,
				`[${route.group}] solo_doctor must NOT get 401/403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
			);
		}

		const createFamilyRes = await app.inject({
			method: "POST",
			url: "/api/finance/family",
			headers: makeStaffHeaders(soloDoctorToken, true),
			payload: {
				name: "Семья Соло Автономия",
				headPatientId: PATIENT_SOLO_ID,
			},
		});
		assert.equal(createFamilyRes.statusCode, 200, createFamilyRes.body);
		const created = parseJsonObject(createFamilyRes.body);
		assert.equal(created.name, "Семья Соло Автономия");
	});

	test("5. small_clinic owner, accountant, and admin retain access (!= 403 && != 401) across all 29 guarded routes", async () => {
		const privilegedRoles = [
			{ name: "owner", token: smallOwnerToken },
			{ name: "accountant", token: smallAccountantToken },
			{ name: "admin", token: smallAdminToken },
		] as const;

		for (const actor of privilegedRoles) {
			for (const route of GUARDED_FINANCE_WRITE_ROUTES) {
				const res = await app.inject({
					method: route.method,
					url: route.url,
					headers: makeStaffHeaders(actor.token, true),
					payload: route.payload,
				});
				assert.ok(
					res.statusCode !== 403 && res.statusCode !== 401,
					`[${route.group}] ${actor.name} must NOT get 401/403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
				);
			}
		}
	});

	test("6. Roles without finance.write (head_doctor, marketer) get 403 PermissionDenied and clinic-only token gets 401 StaffAuthRequired", async () => {
		for (const actor of [
			{ name: "head_doctor", token: smallHeadDoctorToken },
			{ name: "marketer", token: smallMarketerToken },
		] as const) {
			for (const route of [
				GUARDED_FINANCE_WRITE_ROUTES[0],
				GUARDED_FINANCE_WRITE_ROUTES[1],
				GUARDED_FINANCE_WRITE_ROUTES[9],
				GUARDED_FINANCE_WRITE_ROUTES[10],
				GUARDED_FINANCE_WRITE_ROUTES[13],
				GUARDED_FINANCE_WRITE_ROUTES[21],
				GUARDED_FINANCE_WRITE_ROUTES[26],
			]) {
				if (!route) continue;
				const res = await app.inject({
					method: route.method,
					url: route.url,
					headers: makeStaffHeaders(actor.token, true),
					payload: route.payload,
				});
				const body = parseJsonObject(res.body);
				assert.equal(
					res.statusCode,
					403,
					`${actor.name} must get 403 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(body.error, "PermissionDenied");
			}
		}

		for (const route of [
			GUARDED_FINANCE_WRITE_ROUTES[0],
			GUARDED_FINANCE_WRITE_ROUTES[1],
			GUARDED_FINANCE_WRITE_ROUTES[10],
			GUARDED_FINANCE_WRITE_ROUTES[13],
			GUARDED_FINANCE_WRITE_ROUTES[26],
		]) {
			if (!route) continue;
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					"content-type": "application/json",
					"x-dente-clinic-token": smallClinicOnlyToken,
					"idempotency-key": randomUUID(),
				},
				payload: route.payload,
			});
			assert.equal(
				res.statusCode,
				401,
				`bare clinic token must get 401 on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
			);
			assert.equal(parseJsonObject(res.body).error, "StaffAuthRequired");
		}
	});

	test("7. Clinical lab-exchange routes stay accessible (!= 403) to small_clinic doctor", async () => {
		for (const route of CLINICAL_LAB_ROUTES_FOR_TEAM_DOCTOR) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: makeStaffHeaders(smallDoctorToken, true),
				payload: route.payload,
			});
			assert.ok(
				res.statusCode !== 403 && res.statusCode !== 401,
				`Clinical route ${route.method} ${route.url} must remain open to team doctor, got ${res.statusCode}: ${res.body}`,
			);
		}
	});

	test("8. DemoWriteForbidden stays enforced across guarded finance write routes", async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEMO_MODE = "1";
		try {
			for (const route of [
				GUARDED_FINANCE_WRITE_ROUTES[0],
				GUARDED_FINANCE_WRITE_ROUTES[1],
				GUARDED_FINANCE_WRITE_ROUTES[2],
				GUARDED_FINANCE_WRITE_ROUTES[8],
				GUARDED_FINANCE_WRITE_ROUTES[9],
				GUARDED_FINANCE_WRITE_ROUTES[10],
				GUARDED_FINANCE_WRITE_ROUTES[13],
				GUARDED_FINANCE_WRITE_ROUTES[14],
				GUARDED_FINANCE_WRITE_ROUTES[18],
				GUARDED_FINANCE_WRITE_ROUTES[21],
				GUARDED_FINANCE_WRITE_ROUTES[26],
			]) {
				if (!route) continue;
				const res = await app.inject({
					method: route.method,
					url: route.url,
					headers: {
						"content-type": "application/json",
						"x-dente-clinic-token": "demo-showcase-token",
						"x-dente-staff-token": "demo-showcase-staff-token-owner",
						"idempotency-key": randomUUID(),
					},
					payload: route.payload,
				});
				const body = parseJsonObject(res.body);
				assert.equal(
					res.statusCode,
					403,
					`Demo owner token must get 403 DemoWriteForbidden on ${route.method} ${route.url}, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(body.error, "DemoWriteForbidden");
			}
		} finally {
			if (prevDemoMode === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemoMode;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	test("9. Open API key (allowOpenApiKey: true) on acquiringRoutes honors basePermission finance:write scope", async () => {
		const writeRes = await app.inject({
			method: "POST",
			url: "/api/acquiring/payments",
			headers: {
				authorization: `Bearer ${openApiWriteKey}`,
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
			},
			payload: {
				provider: "tbank",
				patientId: DUMMY_UUID,
				amountKopecks: 100_000,
			},
		});
		assert.ok(
			writeRes.statusCode === 501 || writeRes.statusCode === 500,
			`finance:write API key must pass auth and reach acquiring service (501 unconfigured provider or 500 missing APP_URL), got ${writeRes.statusCode}: ${writeRes.body}`,
		);
		assert.equal(parseJsonObject(writeRes.body).error, "ACQUIRING_NOT_CONFIGURED");

		const readOnlyRes = await app.inject({
			method: "POST",
			url: "/api/acquiring/payments",
			headers: {
				authorization: `Bearer ${openApiReadOnlyKey}`,
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
			},
			payload: {
				provider: "tbank",
				patientId: DUMMY_UUID,
				amountKopecks: 100_000,
			},
		});
		assert.equal(readOnlyRes.statusCode, 403, readOnlyRes.body);
		assert.equal(parseJsonObject(readOnlyRes.body).error, "INSUFFICIENT_SCOPE");
	});

	test("10. Live DB roleMatrixOverrides revoking finance.write blocks solo_doctor with 403 PermissionDenied", async () => {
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
				url: "/api/finance/payments",
				headers: makeStaffHeaders(soloDoctorToken, true),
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
});
