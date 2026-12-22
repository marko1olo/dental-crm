import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { organizations, users } from "../db/schema.js";
import { registerCryptoProNativeRoutes } from "../routes/cryptoProNativeRoutes.js";
import { registerDiaryRevisionRoutes } from "../routes/diary/revisionRoutes.js";
import { registerStageAndMaterialRoutes } from "../routes/orthodontics/stageRoutes.js";
import { registerPaymentSagaRoutes } from "../routes/payments/paymentSagaRoutes.js";
import { registerSbpRoutes } from "../routes/sbp/sbpRouteHandlers.js";
import { registerShiftRoutes } from "../routes/shifts/index.js";
import { registerSurgeryRoutes } from "../routes/surgery/index.js";
import { registerTelegramTreatmentPlanCloserRoutes } from "../routes/telegramTreatmentPlanCloser.js";
import { registerDmsAndCorporateRoutes } from "../routes/v3b4/dmsAndCorporateRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, getRequestIdentity, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";

const ORG_ID = randomUUID();
const STAFF_USER_ID = randomUUID();
const STAFF_SESSION_ID = randomUUID();
const DUMMY_UUID = "00000000-0000-4000-8000-000000000203";
const ADMIN_SECRET = "h203-admin-secret-bypass-regression-guard-0123456789";

interface RouteProbe {
	label: string;
	method: "GET" | "POST";
	url: string;
	payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	{ label: "surgery templates", method: "GET", url: "/api/surgery/protocols/templates" },
	{ label: "surgery protocol", method: "POST", url: "/api/surgery/protocols", payload: {} },
	{ label: "surgery quick-deduct", method: "POST", url: "/api/surgery/materials/quick-deduct", payload: {} },
	{ label: "surgery inventory", method: "GET", url: "/api/surgery/materials/overdraft-status" },
	{ label: "diary revisions", method: "GET", url: `/api/diaries/${DUMMY_UUID}/revisions` },
	{ label: "diary revise", method: "POST", url: `/api/diaries/${DUMMY_UUID}/revise`, payload: {} },
	{ label: "crypto status", method: "GET", url: "/api/crypto/status" },
	{ label: "cryptopro native status", method: "GET", url: "/api/cryptopro/native/status" },
	{ label: "payment saga initiate", method: "POST", url: "/api/payments/sagas/initiate", payload: {} },
	{ label: "sbp generate qr", method: "POST", url: "/api/sbp/generate-qr", payload: {} },
	{ label: "shifts auto-close-check", method: "POST", url: "/api/shifts/auto-close-check", payload: {} },
	{ label: "telegram pending plans", method: "GET", url: `/api/telegram/treatment-plans/pending/${DUMMY_UUID}` },
	{ label: "telegram installment-calc", method: "POST", url: `/api/telegram/treatment-plans/${DUMMY_UUID}/installment-calc`, payload: {} },
	{ label: "telegram send-followup", method: "POST", url: `/api/telegram/treatment-plans/${DUMMY_UUID}/send-followup`, payload: {} },
	{ label: "ortho deduct-materials", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/deduct-materials`, payload: {} },
	{ label: "ortho stages advance", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/stages/advance`, payload: {} },
	{ label: "ortho rebracket", method: "POST", url: `/api/orthodontics/${DUMMY_UUID}/rebracket`, payload: {} },
	{ label: "dms parse-document", method: "POST", url: "/api/insurance/guarantee-letters/parse-document", payload: {} },
	{ label: "dms coverage-check", method: "POST", url: "/api/insurance/coverage-check", payload: {} },
	{ label: "corporate contracts list", method: "GET", url: "/api/corporate-contracts" },
	{ label: "corporate contracts create", method: "POST", url: "/api/corporate-contracts", payload: {} },
	{ label: "corporate members add", method: "POST", url: `/api/corporate-contracts/${DUMMY_UUID}/members`, payload: {} },
	{ label: "corporate settle copay", method: "POST", url: `/api/corporate-contracts/${DUMMY_UUID}/settle-copay`, payload: {} },
	{ label: "corporate monthly act", method: "POST", url: `/api/corporate-contracts/${DUMMY_UUID}/monthly-act`, payload: {} },
];

describe("Helium-203 allowAdminSecretBypass removal regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;

	before(async () => {
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();
		await dbRaw.insert(organizations).values({
			id: ORG_ID,
			name: "Helium-203 Auth Regression Clinic",
			inn: "7700000203",
		});
		await dbRaw.insert(users).values({
			id: STAFF_USER_ID,
			organizationId: ORG_ID,
			fullName: "Владелец Тестовый",
			role: "owner",
			loginId: `h203-owner-${STAFF_USER_ID.slice(0, 8)}`,
			currentSessionId: STAFF_SESSION_ID,
			isActive: true,
		});
		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		staffToken = signToken(
			{
				userId: STAFF_USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				sessionId: STAFF_SESSION_ID,
			},
			authTokenSecret(),
		);

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerSurgeryRoutes(app);
		registerDiaryRevisionRoutes(app);
		await registerCryptoProNativeRoutes(app);
		registerPaymentSagaRoutes(app);
		registerSbpRoutes(app);
		await registerShiftRoutes(app);
		await registerTelegramTreatmentPlanCloserRoutes(app);
		registerStageAndMaterialRoutes(app);
		await registerDmsAndCorporateRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await dbRaw.delete(users).where(eq(users.organizationId, ORG_ID));
		await dbRaw.delete(organizations).where(eq(organizations.id, ORG_ID));
		if (prevSecret === undefined) {
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		} else {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		}
		resetAuthSecretCacheForTests();
	});

	test("x-dente-admin-secret alone without staffToken is rejected with 401/403 on every hardened route", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					"content-type": "application/json",
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 401 || res.statusCode === 403,
				true,
				`${probe.label}: expected 401/403 without staffToken, got ${res.statusCode} (${res.body})`,
			);
			assert.notEqual(
				res.body.includes("OrgRequired"),
				true,
				`${probe.label}: admin secret must not bypass AuthRequired into OrgRequired`,
			);
		}
	});

	test("valid staffToken + clinicToken pass authentication (never AuthRequired/StaffAuthRequired) on every hardened route", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000203",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid staffToken unexpectedly returned 401 (${res.body})`,
			);
			assert.notEqual(
				res.body.includes("StaffAuthRequired"),
				true,
				`${probe.label}: valid staffToken rejected as StaffAuthRequired`,
			);
		}
	});
});
