import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { organizations, users } from "../db/schema.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";
import { registerAppointmentStatusRoutes } from "../routes/appointments/appointmentsStatusRoutes.js";
import { registerCashboxPaymentRoutes } from "../routes/cashbox/cashboxPaymentRoutes.js";
import { register as registerDocumentsCreate } from "../routes/documents/create.js";
import { register as registerDocumentsIssue } from "../routes/documents/issue.js";
import { register as registerDocumentsSignature } from "../routes/documents/signature.js";
import { register as registerDocumentsSignUkep } from "../routes/documents/signUkep.js";
import { register as registerDocumentsVoid } from "../routes/documents/void.js";
import { registerVisitWriteOffHandlers } from "../routes/inventory/consumables/visitWriteOffHandlers.js";
import { stockLedgerRoutes } from "../routes/inventory/stockLedgerRoutes.js";
import { stornoRoutes } from "../routes/inventory/stornoRoutes.js";
import { registerBatchDeductionRoutes } from "../routes/inventory/writeOffModules/writeOffBatchDeduction.js";
import { registerPayrollRoutes } from "../routes/payroll.js";
import { registerPricelistRoutes } from "../routes/pricelist/routeHandlers.js";
import { registerStaffCommissionAndAuthorityRoutes } from "../routes/settings/staff/commissionAndAuthorityRoutes.js";
import { registerStaffMemberRoutes } from "../routes/settings/staff/memberRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";

const FIXTURE_NS = `h206-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const OWNER_SESSION_ID = randomUUID();
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_SESSION_ID = randomUUID();
const DUMMY_UUID = "00000000-0000-4000-8000-000000000206";
const ADMIN_SECRET = "h206-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h206-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h206-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// cashbox/cashboxPaymentRoutes.ts (3 flags)
	{ label: "cash-box list", method: "GET", url: "/api/cash/cash-box" },
	{ label: "cash expense-reasons", method: "GET", url: "/api/cash/expense-reasons" },
	{ label: "cash operation-list", method: "GET", url: "/api/cash/operation-list" },
	// payroll.ts (2 flags)
	{ label: "payroll doctors list", method: "GET", url: "/api/v1/doctors" },
	{ label: "doctor-portal today-summary", method: "GET", url: "/api/doctor-portal/today-summary" },
	// documents/{create,issue,void,signUkep,signature}.ts (5 flags)
	{ label: "documents create", method: "POST", url: "/api/documents", payload: {} },
	{ label: "documents issue", method: "POST", url: `/api/documents/${DUMMY_UUID}/issue`, payload: {} },
	{ label: "documents void", method: "POST", url: `/api/documents/${DUMMY_UUID}/void`, payload: {} },
	{ label: "documents sign-ukep", method: "POST", url: `/api/documents/${DUMMY_UUID}/sign-ukep`, payload: {} },
	{ label: "documents pep-sms send", method: "POST", url: "/api/documents/pep-sms/send", payload: {} },
	{ label: "documents pep-sms verify", method: "POST", url: "/api/documents/pep-sms/verify", payload: {} },
	{ label: "documents signature", method: "POST", url: `/api/documents/${DUMMY_UUID}/signature`, payload: {} },
	// settings/staff/commissionAndAuthorityRoutes.ts (2 flags)
	{ label: "staff commissions list", method: "GET", url: "/api/settings/staff/commissions" },
	{ label: "staff commission update", method: "PUT", url: `/api/settings/staff/${DUMMY_UUID}/commission`, payload: {} },
	{ label: "staff authority update", method: "PUT", url: `/api/settings/staff/${DUMMY_UUID}/authority`, payload: {} },
	{ label: "role-matrix read", method: "GET", url: "/api/settings/role-matrix" },
	{ label: "role-matrix update", method: "PUT", url: "/api/settings/role-matrix", payload: {} },
	// settings/staff/memberRoutes.ts (1 flag)
	{ label: "staff create", method: "POST", url: "/api/settings/staff", payload: {} },
	{ label: "staff credentials", method: "POST", url: `/api/settings/staff/${DUMMY_UUID}/credentials`, payload: {} },
	{ label: "staff working-hours", method: "PUT", url: `/api/settings/staff/${DUMMY_UUID}/working-hours`, payload: {} },
	{ label: "staff profile update", method: "PUT", url: `/api/settings/staff/${DUMMY_UUID}`, payload: {} },
	{ label: "staff deactivate", method: "DELETE", url: `/api/settings/staff/${DUMMY_UUID}` },
	// appointments/appointmentsStatusRoutes.ts (1 flag)
	{ label: "appointment status patch", method: "PATCH", url: `/api/appointments/${DUMMY_UUID}/status`, payload: {} },
	// pricelist/routeHandlers.ts (2 flags)
	{ label: "pricelist list", method: "GET", url: "/api/pricelist" },
	{ label: "pricing catalog list", method: "GET", url: "/api/pricing/catalog" },
	{ label: "pricelist categories", method: "GET", url: "/api/pricelist/categories" },
	{ label: "pricelist create", method: "POST", url: "/api/pricelist", payload: {} },
	{ label: "pricelist get", method: "GET", url: `/api/pricelist/${DUMMY_UUID}` },
	{ label: "pricelist put", method: "PUT", url: `/api/pricelist/${DUMMY_UUID}`, payload: {} },
	{ label: "pricelist patch", method: "PATCH", url: `/api/pricelist/${DUMMY_UUID}`, payload: {} },
	{ label: "pricelist delete", method: "DELETE", url: `/api/pricelist/${DUMMY_UUID}` },
	{ label: "pricelist bom get", method: "GET", url: `/api/pricelist/${DUMMY_UUID}/bom` },
	{ label: "pricelist bom put", method: "PUT", url: `/api/pricelist/${DUMMY_UUID}/bom`, payload: {} },
	{ label: "pricelist analyze", method: "POST", url: "/api/pricelist/analyze", payload: {} },
	{ label: "pricelist parse-file", method: "POST", url: "/api/pricelist/parse-file", payload: {} },
	{ label: "pricelist scan-and-import", method: "POST", url: "/api/pricelist/scan-and-import", payload: {} },
	{ label: "pricelist batch-import", method: "POST", url: "/api/pricelist/batch-import", payload: {} },
	{ label: "pricelist seed-standard-catalog", method: "POST", url: "/api/pricelist/seed-standard-catalog", payload: {} },
	{ label: "pricelist seed-baseline-804n", method: "POST", url: "/api/pricelist/seed-baseline-804n", payload: {} },
	{ label: "pricelist seed", method: "POST", url: "/api/pricelist/seed", payload: {} },
	{ label: "pricelist export", method: "GET", url: "/api/pricelist/export" },
	{ label: "pricelist bulk-adjust", method: "POST", url: "/api/pricelist/bulk-adjust", payload: {} },
	// inventory/stornoRoutes.ts (/:organizationId/storno удалён по 2FP)
	{ label: "inventory overdraft-alert org", method: "POST", url: `/${ORG_ID}/overdraft-alert`, payload: {} },
	{ label: "inventory overdraft-alert", method: "POST", url: "/overdraft-alert", payload: {} },
	{ label: "inventory storno", method: "POST", url: "/storno", payload: {} },
	// inventory/stockLedgerRoutes.ts (only /:organizationId/* routes remain after a067383d51)
	{ label: "inventory batch-adjust org", method: "POST", url: `/${ORG_ID}/stock/batch-adjust`, payload: {} },
	{ label: "inventory item stock org", method: "PATCH", url: `/${ORG_ID}/${DUMMY_UUID}/stock`, payload: {} },
	// inventory/writeOffModules/writeOffBatchDeduction.ts
	{ label: "inventory shift-batch-deduct", method: "POST", url: "/shift-batch-deduct", payload: {} },
	{ label: "inventory shift-summary", method: "GET", url: "/shift-summary" },
	{ label: "inventory quick-writeoff-standard-kit", method: "POST", url: `/${ORG_ID}/quick-writeoff-standard-kit`, payload: {} },
	{ label: "inventory quick-writeoff-carpules org", method: "POST", url: `/${ORG_ID}/quick-writeoff-carpules`, payload: {} },
	{ label: "inventory quick-writeoff-carpules", method: "POST", url: "/quick-writeoff-carpules", payload: {} },
	{ label: "inventory quick-writeoff-shift-bundle", method: "POST", url: `/${ORG_ID}/quick-writeoff-shift-bundle`, payload: {} },
	{ label: "inventory quick-writeoff-visit-bundle org", method: "POST", url: `/${ORG_ID}/quick-writeoff-visit-bundle`, payload: {} },
	{ label: "inventory quick-writeoff-visit-bundle", method: "POST", url: "/quick-writeoff-visit-bundle", payload: {} },
	{ label: "inventory quick-writeoff-surgery", method: "POST", url: "/quick-writeoff-surgery", payload: {} },
	{ label: "inventory quick-writeoff-hygiene", method: "POST", url: "/quick-writeoff-hygiene", payload: {} },
	{ label: "inventory quick-writeoff-package org", method: "POST", url: `/${ORG_ID}/quick-writeoff-package`, payload: {} },
	{ label: "inventory quick-writeoff-package", method: "POST", url: "/quick-writeoff-package", payload: {} },
	{ label: "inventory quick-writeoff-emergency-antishock", method: "POST", url: "/quick-writeoff-emergency-antishock", payload: {} },
	// inventory/consumables/visitWriteOffHandlers.ts (canonical live route only)
	{ label: "consumables apply-deduction", method: "POST", url: "/consumables/apply-deduction", payload: {} },
];

const FOREIGN_ORG_SCOPED_PROBES: readonly RouteProbe[] = [
	{ label: "foreign stock batch-adjust", method: "POST", url: `/${FOREIGN_ORG_ID}/stock/batch-adjust`, payload: {} },
	{ label: "foreign stock patch", method: "PATCH", url: `/${FOREIGN_ORG_ID}/${DUMMY_UUID}/stock`, payload: {} },
	{ label: "foreign quick-writeoff-carpules", method: "POST", url: `/${FOREIGN_ORG_ID}/quick-writeoff-carpules`, payload: {} },
	{ label: "foreign quick-writeoff-visit-bundle", method: "POST", url: `/${FOREIGN_ORG_ID}/quick-writeoff-visit-bundle`, payload: {} },
];

describe("Helium-206 allowAdminSecretBypass Batch 2 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevClinicEncKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevClinicEncKeys = process.env.CLINIC_ENCRYPTION_KEYS;
	const prevEncKeysJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		await dbRaw.insert(organizations).values([
			{ id: ORG_ID, name: "Helium-206 Batch 2 Clinic", inn: "7700000206" },
			{ id: FOREIGN_ORG_ID, name: "Helium-206 Foreign Clinic", inn: "7700000207" },
		]);
		await dbRaw.insert(users).values([
			{
				id: OWNER_USER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Тестовый Б2",
				role: "owner",
				currentSessionId: OWNER_SESSION_ID,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			},
			{
				id: REVOKED_USER_ID,
				organizationId: ORG_ID,
				fullName: "Отозванная Сессия Б2",
				role: "owner",
				currentSessionId: randomUUID(),
				isActive: true,
			},
		]);

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		staffToken = signToken(
			{
				userId: OWNER_USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: OWNER_SESSION_ID,
			},
			authTokenSecret(),
		);
		revokedStaffToken = signToken(
			{
				userId: REVOKED_USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				sessionId: REVOKED_SESSION_ID,
			},
			authTokenSecret(),
		);

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerCashboxPaymentRoutes(app);
		await registerPayrollRoutes(app);
		await registerDocumentsCreate(app);
		await registerDocumentsIssue(app);
		await registerDocumentsVoid(app);
		await registerDocumentsSignUkep(app);
		await registerDocumentsSignature(app);
		registerStaffCommissionAndAuthorityRoutes(app);
		registerStaffMemberRoutes(app);
		registerAppointmentStatusRoutes(app, async (_req, reply) =>
			reply.code(200).send({ ok: true }),
		);
		await registerPricelistRoutes(app);
		await app.register(stornoRoutes);
		await app.register(stockLedgerRoutes);
		await registerBatchDeductionRoutes(app);
		await app.register(async (instance) => {
			await registerVisitWriteOffHandlers(instance);
		}, { prefix: "/consumables" });
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		await dbRaw.delete(users).where(eq(users.organizationId, ORG_ID));
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevClinicEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncKey;
		if (prevClinicEncKeys === undefined) delete process.env.CLINIC_ENCRYPTION_KEYS;
		else process.env.CLINIC_ENCRYPTION_KEYS = prevClinicEncKeys;
		if (prevEncKeysJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevEncKeysJson;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with forged/valid x-dente-admin-secret returns 401/403 on every route", async () => {
		for (const probe of HARDENED_PROBES) {
			for (const secretHeader of ["forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						"x-dente-admin-secret": secretHeader,
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode === 401 || res.statusCode === 403,
					true,
					`${probe.label} (${secretHeader}): expected 401/403, got ${res.statusCode} (${res.body})`,
				);
				assert.equal(
					res.body.includes("OrgRequired"),
					false,
					`${probe.label}: admin secret bypassed AuthRequired into OrgRequired`,
				);
			}
		}
	});

	test("NODE_ENV=production: clinicToken + x-dente-admin-secret without staffToken never grants admin_secret bypass on staff-required routes", async () => {
		const staffRequired: readonly RouteProbe[] = [
			{ label: "documents void", method: "POST", url: `/api/documents/${DUMMY_UUID}/void`, payload: {} },
			{ label: "documents pep-sms send", method: "POST", url: "/api/documents/pep-sms/send", payload: {} },
			{ label: "documents pep-sms verify", method: "POST", url: "/api/documents/pep-sms/verify", payload: {} },
			{ label: "documents signature", method: "POST", url: `/api/documents/${DUMMY_UUID}/signature`, payload: {} },
			{ label: "staff commissions", method: "GET", url: "/api/settings/staff/commissions" },
			{ label: "staff create", method: "POST", url: "/api/settings/staff", payload: {} },
			{ label: "staff credentials", method: "POST", url: `/api/settings/staff/${DUMMY_UUID}/credentials`, payload: {} },
			{ label: "staff working-hours", method: "PUT", url: `/api/settings/staff/${DUMMY_UUID}/working-hours`, payload: {} },
			{ label: "staff profile update", method: "PUT", url: `/api/settings/staff/${DUMMY_UUID}`, payload: {} },
			{ label: "staff deactivate", method: "DELETE", url: `/api/settings/staff/${DUMMY_UUID}` },
		];
		for (const probe of staffRequired) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: expected 401 StaffAuthRequired, got ${res.statusCode} (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				true,
				`${probe.label}: expected StaffAuthRequired error body, got ${res.body}`,
			);
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 on hardened routes", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "cash-box list", method: "GET", url: "/api/cash/cash-box" },
			{ label: "payroll doctors", method: "GET", url: "/api/v1/doctors" },
			{ label: "documents create", method: "POST", url: "/api/documents", payload: {} },
			{ label: "staff commissions", method: "GET", url: "/api/settings/staff/commissions" },
			{ label: "appointment status", method: "PATCH", url: `/api/appointments/${DUMMY_UUID}/status`, payload: {} },
			{ label: "pricelist list", method: "GET", url: "/api/pricelist" },
			{ label: "inventory storno", method: "POST", url: "/storno", payload: {} },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: revoked session must return 401, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: foreign organizationId in route params returns 403", async () => {
		for (const probe of FOREIGN_ORG_SCOPED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000206",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign org, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: active staffToken + clinicToken pass authentication on every hardened route", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000207",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid active staffToken returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit AuthRequired`,
			);
		}
	});

	test("NODE_ENV=production: removed duplicate /consumables/:orgId/* and unparameterized inventory aliases return 404 while canonical routes stay live", async () => {
		const removedProbes: readonly RouteProbe[] = [
			{ label: "consumables deduct visit", method: "POST", url: `/consumables/${ORG_ID}/deduct/visit`, payload: { visitId: DUMMY_UUID } },
			{ label: "consumables check-availability", method: "POST", url: `/consumables/${ORG_ID}/check-availability`, payload: { items: [] } },
			{ label: "consumables alerts", method: "GET", url: `/consumables/${ORG_ID}/alerts` },
			{ label: "consumables emergency-writeoff", method: "POST", url: `/consumables/${ORG_ID}/deduct/emergency-writeoff`, payload: { items: [] } },
			{ label: "consumables quick-writeoff-carpules", method: "POST", url: `/consumables/${ORG_ID}/quick-writeoff-carpules`, payload: { carpulesCount: 1 } },
			{ label: "consumables quick-writeoff-visit-bundle", method: "POST", url: `/consumables/${ORG_ID}/quick-writeoff-visit-bundle`, payload: { visitType: "therapy" } },
			{ label: "consumables quick-writeoff-emergency-antishock", method: "POST", url: `/consumables/${ORG_ID}/quick-writeoff-emergency-antishock`, payload: {} },
			{ label: "inventory unparameterized batch-adjust", method: "POST", url: "/stock/batch-adjust", payload: {} },
			{ label: "inventory unparameterized item stock", method: "PATCH", url: `/${DUMMY_UUID}/stock`, payload: {} },
			{ label: "inventory org-scoped storno", method: "POST", url: `/${ORG_ID}/storno`, payload: {} },
		];
		for (const probe of removedProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000209",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				404,
				`Expected removed duplicate ${probe.label} (${probe.method} ${probe.url}) to return 404, got ${res.statusCode}`,
			);
		}
	});

	test("NODE_ENV=production: removed orphan POST /api/pricelist/ingest returns 404 even with active staffToken", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/pricelist/ingest",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
				"idempotency-key": "01940000-0000-7000-8000-000000000208",
			},
			payload: { rawContent: "A16.07.002 Пломба 4500" },
		});
		assert.equal(res.statusCode, 404, `Expected removed /api/pricelist/ingest to return 404, got ${res.statusCode}`);
	});
});
