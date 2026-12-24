import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../db/rls.js";
import { clinics, organizations, users } from "../db/schema.js";
import { assertPersistenceModeOnBoot } from "../env/requiredEnv.js";
import { isStatePersistenceDisabled } from "../persistentState.js";
import { registerAcquiringRoutes } from "../routes/acquiring/acquiringRoutes.js";
import { registerCuratorRoutes } from "../routes/analytics/curatorRoutes.js";
import { registerRebookingRoutes } from "../routes/analytics/rebookingRoutes.js";
import { registerBillingRoutes } from "../routes/billingRoutes/billingRouteHandlers.js";
import { registerShiftReconciliationRoutes } from "../routes/cashbox/cashboxShiftModules/shiftReconciliationRoutes.js";
import { registerSupplierInvoiceReceiptExecution } from "../routes/inventory/supplierInvoices/invoiceStatusAndApproval.js";
import { registerInvoiceRoutes } from "../routes/invoiceRoutes/index.js";
import { registerLoyaltyLedgerRoutes } from "../routes/loyaltyModules/loyaltyLedgerRoutes.js";
import { registerPaymentSagaRoutes } from "../routes/payments/paymentSagaRoutes.js";
import { registerShiftRoutes } from "../routes/shifts/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "neon19D01D13SecurityHardening";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000919";

const SOLO_ORG_ID = fixtureUuid(NS, 10);
const SOLO_CLINIC_ID = fixtureUuid(NS, 11);
const SOLO_DOCTOR_ID = fixtureUuid(NS, 12);

interface WriteRouteCase {
	readonly label: string;
	readonly method: "POST" | "PUT" | "PATCH";
	readonly url: string;
	readonly payload: Record<string, unknown>;
}

const WRITE_ROUTES: readonly WriteRouteCase[] = [
	{ label: "billing payments", method: "POST", url: "/api/billing/payments", payload: {} },
	{ label: "payments alias", method: "POST", url: "/api/payments", payload: {} },
	{ label: "finance payments alias", method: "POST", url: "/api/finance/payments", payload: {} },
	{ label: "invoice pay", method: "POST", url: `/api/invoices/${DUMMY_UUID}/pay`, payload: {} },
	{ label: "fiscal x-report post", method: "POST", url: "/api/fiscal/x-report", payload: {} },
	{ label: "acquiring payments", method: "POST", url: "/api/acquiring/payments", payload: {} },
	{
		label: "acquiring refund",
		method: "POST",
		url: "/api/acquiring/payments/tbank/p-1/refund",
		payload: {},
	},
	{ label: "acquiring probe", method: "POST", url: "/api/acquiring/probe/tbank", payload: {} },
	{ label: "payment saga initiate", method: "POST", url: "/api/payments/sagas/initiate", payload: {} },
	{
		label: "payment saga confirm",
		method: "POST",
		url: `/api/payments/sagas/${DUMMY_UUID}/confirm-terminal`,
		payload: {},
	},
	{
		label: "payment saga reconcile",
		method: "POST",
		url: `/api/payments/sagas/${DUMMY_UUID}/reconcile`,
		payload: {},
	},
	{ label: "invoices validate-plan", method: "POST", url: "/api/invoices/validate-plan", payload: {} },
	{
		label: "invoices generate-from-plan",
		method: "POST",
		url: "/api/invoices/generate-from-plan",
		payload: {},
	},
	{ label: "invoices create", method: "POST", url: "/api/invoices", payload: {} },
	{
		label: "visit invoice create",
		method: "POST",
		url: `/api/visits/${DUMMY_UUID}/invoice`,
		payload: {},
	},
	{ label: "invoices patch", method: "PATCH", url: `/api/invoices/${DUMMY_UUID}`, payload: {} },
	{ label: "invoices put", method: "PUT", url: `/api/invoices/${DUMMY_UUID}`, payload: {} },
	{ label: "loyalty redeem", method: "POST", url: "/api/loyalty/redeem", payload: {} },
	{ label: "loyalty hold", method: "POST", url: "/api/loyalty/hold", payload: {} },
	{ label: "loyalty confirm", method: "POST", url: "/api/loyalty/confirm", payload: {} },
	{ label: "loyalty release", method: "POST", url: "/api/loyalty/release", payload: {} },
	{
		label: "inventory acceptance-waybill",
		method: "POST",
		url: "/api/inventory/acceptance-waybill",
		payload: {},
	},
	{
		label: "analytics curators stage",
		method: "PATCH",
		url: "/api/analytics/curators/stage",
		payload: {},
	},
	{
		label: "analytics rebooking-conversion post",
		method: "POST",
		url: "/api/analytics/rebooking-conversion",
		payload: {},
	},
	{ label: "shifts auto-close-check", method: "POST", url: "/api/shifts/auto-close-check", payload: {} },
	{
		label: "shifts send-shift-summary",
		method: "POST",
		url: "/api/shifts/send-shift-summary",
		payload: { channel: "journal" },
	},
];

describe("Neon-19 D-01: write routes reject bare clinic_token and accept real staff session", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let soloClinicToken = "";
	let soloDoctorToken = "";
	let savedUnguardedReads: string | undefined;
	let savedUnguardedMutations: string | undefined;
	let savedDevHeaderOrg: string | undefined;

	before(async () => {
		savedUnguardedReads = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		savedUnguardedMutations = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		savedDevHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		await purgeFixtureOrganizations([ORG_ID, SOLO_ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Neon-19 Security Test Clinic",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Neon-19",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				email: "owner@neon19.local",
				fullName: "Владелец Neon-19",
				role: "owner",
				isActive: true,
			});
		});
		await withTenantWriteCtx(SOLO_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: SOLO_ORG_ID,
				name: "Neon-19 Solo Doctor Clinic",
				clinicMode: "solo_doctor",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: SOLO_CLINIC_ID,
				organizationId: SOLO_ORG_ID,
				name: "Кабинет Соло Neon-19",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SOLO_DOCTOR_ID,
				organizationId: SOLO_ORG_ID,
				email: "solo@neon19.local",
				fullName: "Соло Врач Neon-19",
				role: "doctor",
				isActive: true,
			});
		});

		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				role: "owner",
				fullName: "Владелец Neon-19",
			},
		});
		const soloSession = await issueStaffSession({
			organizationId: SOLO_ORG_ID,
			user: {
				id: SOLO_DOCTOR_ID,
				role: "doctor",
				fullName: "Соло Врач Neon-19",
			},
		});
		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		staffToken = session.staffToken;
		soloClinicToken = signToken({ organizationId: SOLO_ORG_ID }, secret, 3600);
		soloDoctorToken = soloSession.staffToken;

		app = createTenantTestApp();
		await registerBillingRoutes(app);
		registerShiftReconciliationRoutes(app);
		await registerAcquiringRoutes(app);
		registerPaymentSagaRoutes(app);
		await registerInvoiceRoutes(app);
		await registerLoyaltyLedgerRoutes(app);
		await app.register(
			async (inv) => {
				registerSupplierInvoiceReceiptExecution(inv);
			},
			{ prefix: "/api/inventory" },
		);
		await registerCuratorRoutes(app);
		await registerRebookingRoutes(app);
		await registerShiftRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID);
		invalidateStaffSessionCache(SOLO_DOCTOR_ID);
		await app.close();
		await purgeFixtureOrganizations([ORG_ID, SOLO_ORG_ID]);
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

	it("rejects bare clinic_token with 401 StaffAuthRequired on every hardened write route", async () => {
		for (const route of WRITE_ROUTES) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
				},
				payload: route.payload,
			});
			assert.equal(
				res.statusCode,
				401,
				`${route.label} (${route.method} ${route.url}) accepted bare clinic_token with status ${res.statusCode}: ${res.body}`,
			);
			const parsed: unknown = JSON.parse(res.body);
			const errorCode =
				parsed && typeof parsed === "object" && "error" in parsed
					? String(parsed.error)
					: "";
			assert.equal(
				errorCode,
				"StaffAuthRequired",
				`${route.label} returned unexpected 401 error code: ${res.body}`,
			);
		}
	});

	it("allows valid owner staff session past the auth gate on hardened write routes", async () => {
		for (const route of WRITE_ROUTES) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					authorization: `Bearer ${staffToken}`,
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
				},
				payload: route.payload,
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${route.label} (${route.method} ${route.url}) rejected valid owner staff session with 401: ${res.body}`,
			);
			assert.notEqual(
				res.statusCode,
				403,
				`${route.label} (${route.method} ${route.url}) rejected valid owner staff session with 403: ${res.body}`,
			);
		}
	});

	it("solo_doctor with valid staff session passes clinical/rebooking auth gates, while bare solo clinic_token gets 401", async () => {
		const bareRes = await app.inject({
			method: "POST",
			url: "/api/analytics/rebooking-conversion",
			headers: {
				[CLINIC_TOKEN_HEADER]: soloClinicToken,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: {},
		});
		assert.equal(bareRes.statusCode, 401, bareRes.body);

		const soloRoutes: readonly WriteRouteCase[] = [
			{
				label: "solo rebooking conversion",
				method: "POST",
				url: "/api/analytics/rebooking-conversion",
				payload: {},
			},
			{
				label: "solo invoice generate",
				method: "POST",
				url: "/api/invoices/generate-from-plan",
				payload: {},
			},
			{
				label: "solo shifts send summary",
				method: "POST",
				url: "/api/shifts/send-shift-summary",
				payload: { channel: "journal" },
			},
		];
		for (const route of soloRoutes) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: soloClinicToken,
					[STAFF_TOKEN_HEADER]: soloDoctorToken,
					authorization: `Bearer ${soloDoctorToken}`,
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
				},
				payload: route.payload,
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${route.label} rejected solo_doctor staff session with 401: ${res.body}`,
			);
			assert.notEqual(
				res.statusCode,
				403,
				`${route.label} rejected solo_doctor staff session with 403: ${res.body}`,
			);
		}
	});

	it("enforces staff session on financial & executive read routes while keeping non-financial read routes working with clinic_token", async () => {
		const clinicReadPaths = [
			"/api/invoices",
			`/api/loyalty/transactions/${DUMMY_UUID}`,
		];
		for (const url of clinicReadPaths) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
				},
			});
			assert.notEqual(
				res.statusCode,
				401,
				`GET ${url} unexpectedly failed auth with clinic_token: ${res.body}`,
			);
			assert.notEqual(
				res.statusCode,
				403,
				`GET ${url} unexpectedly failed RBAC with clinic_token: ${res.body}`,
			);
		}
		const staffRequiredReadPaths = [
			"/api/billing/payments",
			"/api/fiscal/x-report",
			"/api/analytics/curators",
			"/api/analytics/rebooking-conversion",
		];
		for (const url of staffRequiredReadPaths) {
			const resNoStaff = await app.inject({
				method: "GET",
				url,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			});
			assert.equal(
				resNoStaff.statusCode,
				401,
				`GET ${url} must reject bare clinic_token with 401 StaffAuthRequired (D-01)`,
			);
			const resStaff = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					authorization: `Bearer ${staffToken}`,
				},
			});
			assert.notEqual(
				resStaff.statusCode,
				401,
				`GET ${url} unexpectedly failed auth with valid owner staff session: ${resStaff.body}`,
			);
			assert.notEqual(
				resStaff.statusCode,
				403,
				`GET ${url} unexpectedly failed RBAC with valid owner staff session: ${resStaff.body}`,
			);
		}
	});

	it("W71 D-01/D-18: rejects demo tokens in prod/unset NODE_ENV, enforces requireStaffToken & DemoWriteForbidden, and blocks real+demo token mixing with 403", async () => {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevDemoMode = process.env.DENTE_DEMO_MODE;
		const prevAllowDemoLogin = process.env.DENTE_ALLOW_DEMO_LOGIN;
		const prevDemoShowcase = process.env.DENTE_DEMO_SHOWCASE;

		try {
			// 1. NODE_ENV=production or unset -> 401 on demo tokens even if DENTE_DEMO_MODE=1
			process.env.DENTE_DEMO_MODE = "1";
			for (const envVal of ["production", undefined] as const) {
				if (envVal === undefined) delete process.env.NODE_ENV;
				else process.env.NODE_ENV = envVal;

				const prodDemoRes = await app.inject({
					method: "POST",
					url: "/api/billing/payments",
					headers: {
						[CLINIC_TOKEN_HEADER]: "demo-showcase-token-owner",
						[STAFF_TOKEN_HEADER]: "demo-showcase-staff-token-owner",
						"content-type": "application/json",
						"idempotency-key": generateUuidV7(),
					},
					payload: {},
				});
				assert.equal(
					prodDemoRes.statusCode,
					401,
					`Demo tokens must return 401 when NODE_ENV=${String(envVal)}, got ${prodDemoRes.statusCode}: ${prodDemoRes.body}`,
				);
			}

			// 2. In dev/test + DENTE_DEMO_MODE=1: bare demo clinic token gets 401 StaffAuthRequired on requireStaffToken routes
			process.env.NODE_ENV = "test";
			process.env.DENTE_DEMO_MODE = "1";
			for (const url of ["/api/billing/payments", "/api/invoices", "/api/shifts/auto-close-check"]) {
				const bareDemoRes = await app.inject({
					method: "POST",
					url,
					headers: {
						[CLINIC_TOKEN_HEADER]: "demo-showcase-token-owner",
						"content-type": "application/json",
						"idempotency-key": generateUuidV7(),
					},
					payload: {},
				});
				assert.equal(
					bareDemoRes.statusCode,
					401,
					`Bare demo clinic token on ${url} must return 401, got ${bareDemoRes.statusCode}: ${bareDemoRes.body}`,
				);
				const parsed: unknown = JSON.parse(bareDemoRes.body);
				assert.equal(
					parsed && typeof parsed === "object" && "error" in parsed ? parsed.error : null,
					"StaffAuthRequired",
				);
			}

			// 3. In dev/test + DENTE_DEMO_MODE=1: demo staff token gets 403 DemoWriteForbidden on financial write routes
			for (const url of ["/api/billing/payments", "/api/invoices", "/api/acquiring/payments"]) {
				const demoWriteRes = await app.inject({
					method: "POST",
					url,
					headers: {
						[CLINIC_TOKEN_HEADER]: "demo-showcase-token",
						[STAFF_TOKEN_HEADER]: "demo-showcase-staff-token-owner",
						"content-type": "application/json",
						"idempotency-key": generateUuidV7(),
					},
					payload: {},
				});
				assert.equal(
					demoWriteRes.statusCode,
					403,
					`Demo staff token on financial write ${url} must return 403 DemoWriteForbidden, got ${demoWriteRes.statusCode}: ${demoWriteRes.body}`,
				);
				const parsed: unknown = JSON.parse(demoWriteRes.body);
				assert.equal(
					parsed && typeof parsed === "object" && "error" in parsed ? parsed.error : null,
					"DemoWriteForbidden",
				);
			}

			// 4. Mixing real signed token + demo token -> 403 CrossTenantTokenMismatch (all header combinations)
			const mixCases: ReadonlyArray<Record<string, string>> = [
				{
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: "demo-showcase-staff-token-owner",
				},
				{
					[CLINIC_TOKEN_HEADER]: "demo-showcase-token",
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				{
					[CLINIC_TOKEN_HEADER]: clinicToken,
					authorization: "Bearer demo-showcase-staff-token-owner",
				},
				{
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					authorization: "Bearer demo-showcase-token-owner",
				},
			];
			for (const mixHeaders of mixCases) {
				const mixRes = await app.inject({
					method: "POST",
					url: "/api/billing/payments",
					headers: {
						...mixHeaders,
						"content-type": "application/json",
						"idempotency-key": generateUuidV7(),
					},
					payload: {},
				});
				assert.equal(
					mixRes.statusCode,
					403,
					`Mixed real+demo tokens must return 403 CrossTenantTokenMismatch, got ${mixRes.statusCode}: ${mixRes.body}`,
				);
				const parsed: unknown = JSON.parse(mixRes.body);
				assert.equal(
					parsed && typeof parsed === "object" && "error" in parsed ? parsed.error : null,
					"CrossTenantTokenMismatch",
				);
			}
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevDemoMode === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemoMode;
			if (prevAllowDemoLogin === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
			else process.env.DENTE_ALLOW_DEMO_LOGIN = prevAllowDemoLogin;
			if (prevDemoShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
			else process.env.DENTE_DEMO_SHOWCASE = prevDemoShowcase;
		}
	});
});

describe("Neon-19 D-13: assertPersistenceModeOnBoot and isStatePersistenceDisabled", () => {
	it("throws when DENTAL_STATE_PERSISTENCE=off|memory in production, staging, empty or unset NODE_ENV", () => {
		const disallowedEnvs: ReadonlyArray<NodeJS.ProcessEnv> = [
			{ NODE_ENV: "production", DENTAL_STATE_PERSISTENCE: "off" },
			{ NODE_ENV: "production", DENTAL_STATE_PERSISTENCE: "memory" },
			{ NODE_ENV: "staging", DENTAL_STATE_PERSISTENCE: "off" },
			{ NODE_ENV: "staging", DENTAL_STATE_PERSISTENCE: "memory" },
			{ NODE_ENV: "", DENTAL_STATE_PERSISTENCE: "off" },
			{ NODE_ENV: "   ", DENTAL_STATE_PERSISTENCE: "off" },
			{ DENTAL_STATE_PERSISTENCE: "off" },
			{ DENTAL_STATE_PERSISTENCE: "memory" },
		];
		for (const env of disallowedEnvs) {
			assert.throws(
				() => assertPersistenceModeOnBoot(env),
				/DENTAL_STATE_PERSISTENCE=(off|memory)/,
				`Expected boot failure for NODE_ENV=${JSON.stringify(env.NODE_ENV)}`,
			);
		}
	});

	it("allows DENTAL_STATE_PERSISTENCE=off|memory in test and development, and allows on/unset in production", () => {
		const allowedCases: ReadonlyArray<{ env: NodeJS.ProcessEnv; expectDisabled: boolean }> = [
			{ env: { NODE_ENV: "test", DENTAL_STATE_PERSISTENCE: "off" }, expectDisabled: true },
			{ env: { NODE_ENV: "test", DENTAL_STATE_PERSISTENCE: "memory" }, expectDisabled: true },
			{ env: { NODE_ENV: "development", DENTAL_STATE_PERSISTENCE: "off" }, expectDisabled: true },
			{ env: { NODE_ENV: "development", DENTAL_STATE_PERSISTENCE: "memory" }, expectDisabled: true },
			{ env: { NODE_ENV: "production", DENTAL_STATE_PERSISTENCE: "on" }, expectDisabled: false },
			{ env: { NODE_ENV: "production" }, expectDisabled: false },
			{ env: {}, expectDisabled: false },
		];
		for (const { env, expectDisabled } of allowedCases) {
			assert.strictEqual(
				assertPersistenceModeOnBoot(env),
				undefined,
				`Unexpected boot failure for ${JSON.stringify(env)}`,
			);
			assert.strictEqual(isStatePersistenceDisabled(env), expectDisabled);
			if (expectDisabled) {
				assert.throws(
					() => assertPersistenceModeOnBoot({ ...env, NODE_ENV: "production" }),
					/DENTAL_STATE_PERSISTENCE=(off|memory)/,
				);
			}
		}
	});

	it("isStatePersistenceDisabled acts as SSOT predicate", () => {
		assert.equal(isStatePersistenceDisabled({ DENTAL_STATE_PERSISTENCE: "off" }), true);
		assert.equal(isStatePersistenceDisabled({ DENTAL_STATE_PERSISTENCE: "memory" }), true);
		assert.equal(isStatePersistenceDisabled({ DENTAL_STATE_PERSISTENCE: "on" }), false);
		assert.equal(isStatePersistenceDisabled({}), false);
	});
});
