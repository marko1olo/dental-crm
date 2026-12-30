import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	bootstrapResponseSchema,
	connectionTestResultSchema,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	clinicEncryptedSecrets,
	clinics,
	egiszOutbox,
	organizations,
	patientInvoices,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import { registerBootstrapRoutes } from "../../routes/bootstrapRoutes.js";
import { registerCatalogsRoutes } from "../../routes/catalogsRoutes.js";
import registerEgiszRoutes from "../../routes/egisz.js";
import { registerInvoiceRoutes } from "../../routes/invoices.js";
import { mdlpRoutes } from "../../routes/mdlp.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { createConnectionTestersRoutes } from "../../routes/settingsV2/connectionTestersRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { MdlpOutboxService } from "../../services/mdlp/mdlpOutboxService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = `horizonBContractsAndTesters:${randomUUID()}`;
const ORG_SOLO_ID = fixtureUuid(NS, 1);
const ORG_CLINIC_ID = fixtureUuid(NS, 2);
const CLINIC_SOLO_ID = fixtureUuid(NS, 3);
const CLINIC_MAIN_ID = fixtureUuid(NS, 4);
const SOLO_DOC_ID = fixtureUuid(NS, 10);
const OWNER_ID = fixtureUuid(NS, 11);
const ADMIN_ID = fixtureUuid(NS, 12);

const PAT_1_ID = fixtureUuid(NS, 20);
const PAT_2_ID = fixtureUuid(NS, 21);
const PAT_3_ID = fixtureUuid(NS, 22);
const PAT_SANDBOX_ID = fixtureUuid(NS, 29);

const INV_1_ID = fixtureUuid(NS, 30);
const INV_2_ID = fixtureUuid(NS, 31);
const INV_3_ID = fixtureUuid(NS, 32);

const VISIT_SANDBOX_ID = fixtureUuid(NS, 40);
const VISIT_LIVE_ID = fixtureUuid(NS, 41);
const OUTBOX_LIVE_ID = fixtureUuid(NS, 50);
const OUTBOX_SANDBOX_ID = fixtureUuid(NS, 51);

const patientEnvelopeSchema = z.object({
	items: z.array(z.object({ id: z.string(), updatedAt: z.string() })),
	hasMore: z.boolean(),
	nextCursorUpdatedAt: z.string().nullable(),
	nextCursorId: z.string().nullable(),
});

const conflictResponseSchema = z.object({
	code: z.string(),
	serverUpdatedAt: z.string(),
	serverEntity: z.object({
		id: z.string(),
		status: z.string().optional(),
		updatedAt: z.string().optional(),
	}),
});

const invoicePageSchema = z.object({
	invoices: z.array(z.object({ id: z.string(), updatedAt: z.string() })),
	hasMore: z.boolean(),
	nextCursorUpdatedAt: z.string().nullable(),
	nextCursorId: z.string().nullable(),
});

const testersListSchema = z.object({
	targets: z.array(z.object({ target: z.string() })),
});

const errorPayloadSchema = z.object({
	error: z.string(),
});

const outboxJournalSchema = z.object({
	items: z.array(z.object({ id: z.string() })),
});

describe("Horizon-B Backend Contracts: Bootstrap, Keyset+409, Catalogs ETag, 10 Testers & Sandbox Tails", () => {
	let app: FastifyInstance;
	let soloToken: string;
	let ownerToken: string;
	let adminToken: string;
	let mockFetchBehaviour: "ok" | "unauthorized" | "timeout" = "ok";
	let lastFetchUrl = "";

	before(async () => {
		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx.execute(sql`SELECT 1`);
		});

		await purgeFixtureOrganizations([ORG_SOLO_ID, ORG_CLINIC_ID]);

		const t1 = new Date("2026-11-01T10:00:00.000Z");
		const t2 = new Date("2026-11-02T10:00:00.000Z");
		const t3 = new Date("2026-11-03T10:00:00.000Z");

		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "Кабинет доктора Соло",
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: { onboardingCompleted: true },
				createdAt: t1,
				updatedAt: t1,
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				name: "Соло Кабинет",
				timezone: "Europe/Moscow",
				portalAccentHex: "#0d9488",
				createdAt: t1,
			});
			await tx.insert(users).values({
				id: SOLO_DOC_ID,
				organizationId: ORG_SOLO_ID,
				email: "solo-horizonb@dente.ru",
				fullName: "Врач Соло В.С.",
				role: "doctor",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_CLINIC_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CLINIC_ID,
				name: "Клиника Горизонт",
				inn: "7707083893",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { onboardingCompleted: false, hasMultipleChairs: true },
				createdAt: t1,
				updatedAt: t1,
			});
			await tx.insert(clinics).values({
				id: CLINIC_MAIN_ID,
				organizationId: ORG_CLINIC_ID,
				name: "Клиника Горизонт Центр",
				timezone: "Europe/Samara",
				createdAt: t1,
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_CLINIC_ID,
					email: "owner-horizonb@dente.ru",
					fullName: "Владелец Горизонта О.В.",
					role: "owner",
					isActive: true,
				},
				{
					id: ADMIN_ID,
					organizationId: ORG_CLINIC_ID,
					email: "admin-horizonb@dente.ru",
					fullName: "Регистратор С.А.",
					role: "administrator",
					isActive: true,
				},
			]);

			await tx.insert(patients).values([
				{
					id: PAT_1_ID,
					organizationId: ORG_CLINIC_ID,
					fullName: "Пациент Первый",
					phone: "+79001110001",
					status: "active",
					isTrainingSandbox: false,
					createdAt: t1,
					updatedAt: t1,
				},
				{
					id: PAT_2_ID,
					organizationId: ORG_CLINIC_ID,
					fullName: "Пациент Второй",
					phone: "+79001110002",
					status: "active",
					isTrainingSandbox: false,
					createdAt: t2,
					updatedAt: t2,
				},
				{
					id: PAT_3_ID,
					organizationId: ORG_CLINIC_ID,
					fullName: "Пациент Третий",
					phone: "+79001110003",
					status: "active",
					isTrainingSandbox: false,
					createdAt: t3,
					updatedAt: t3,
				},
				{
					id: PAT_SANDBOX_ID,
					organizationId: ORG_CLINIC_ID,
					fullName: "Учебный Пациент Песочницы",
					phone: "+79009999999",
					status: "active",
					isTrainingSandbox: true,
					createdAt: t1,
					updatedAt: t1,
				},
			]);

			await tx.insert(patientInvoices).values([
				{
					id: INV_1_ID,
					organizationId: ORG_CLINIC_ID,
					patientId: PAT_1_ID,
					totalPriceKopecks: 150_000n,
					status: "draft",
					isTrainingSandbox: false,
					createdAt: t1,
					updatedAt: t1,
				},
				{
					id: INV_2_ID,
					organizationId: ORG_CLINIC_ID,
					patientId: PAT_2_ID,
					totalPriceKopecks: 250_000n,
					status: "issued",
					isTrainingSandbox: false,
					createdAt: t2,
					updatedAt: t2,
				},
				{
					id: INV_3_ID,
					organizationId: ORG_CLINIC_ID,
					patientId: PAT_3_ID,
					totalPriceKopecks: 350_000n,
					status: "paid",
					isTrainingSandbox: false,
					createdAt: t3,
					updatedAt: t3,
				},
			]);

			await tx.insert(visits).values([
				{
					id: VISIT_LIVE_ID,
					organizationId: ORG_CLINIC_ID,
					patientId: PAT_1_ID,
					diagnosis: "K02.1 Кариес дентина",
					status: "signed",
					isTrainingSandbox: false,
					createdAt: t1,
				},
				{
					id: VISIT_SANDBOX_ID,
					organizationId: ORG_CLINIC_ID,
					patientId: PAT_SANDBOX_ID,
					diagnosis: "K02.1 Учебный приём",
					status: "signed",
					isTrainingSandbox: true,
					createdAt: t1,
				},
			]);

			await tx.insert(egiszOutbox).values([
				{
					id: OUTBOX_LIVE_ID,
					organizationId: ORG_CLINIC_ID,
					visitId: VISIT_LIVE_ID,
					patientId: PAT_1_ID,
					doctorId: OWNER_ID,
					dedupeKey: `live-${OUTBOX_LIVE_ID}`,
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "a".repeat(64),
					doctorSignaturePkcs7: "MOCK-PKCS7-LIVE",
					doctorCertSerial: "11223344",
					doctorCertSubject: "CN=Doctor Live",
					status: "queued",
					createdAt: t1,
					updatedAt: t1,
				},
				{
					id: OUTBOX_SANDBOX_ID,
					organizationId: ORG_CLINIC_ID,
					visitId: VISIT_SANDBOX_ID,
					patientId: PAT_SANDBOX_ID,
					doctorId: OWNER_ID,
					dedupeKey: `sb-${OUTBOX_SANDBOX_ID}`,
					payloadXml: "<ClinicalDocument/>",
					payloadHashSha256: "b".repeat(64),
					doctorSignaturePkcs7: "MOCK-PKCS7-SB",
					doctorCertSerial: "55667788",
					doctorCertSubject: "CN=Doctor Sandbox",
					status: "queued",
					createdAt: t1,
					updatedAt: t1,
				},
			]);
		});

		soloToken = signToken(
			{ organizationId: ORG_SOLO_ID, userId: SOLO_DOC_ID, role: "doctor" },
			authTokenSecret(),
		);
		ownerToken = signToken(
			{ organizationId: ORG_CLINIC_ID, userId: OWNER_ID, role: "owner" },
			authTokenSecret(),
		);
		adminToken = signToken(
			{ organizationId: ORG_CLINIC_ID, userId: ADMIN_ID, role: "administrator" },
			authTokenSecret(),
		);

		const diFetch: typeof fetch = async (input) => {
			lastFetchUrl =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			if (mockFetchBehaviour === "timeout") {
				const err = new Error("Request timed out");
				err.name = "TimeoutError";
				throw err;
			}
			if (mockFetchBehaviour === "unauthorized") {
				return new Response("Unauthorized", { status: 401 });
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};

		app = await createIdempotentTenantTestApp();
		registerBootstrapRoutes(app);
		registerCatalogsRoutes(app);
		await registerPatientRoutes(app);
		await registerInvoiceRoutes(app);
		createConnectionTestersRoutes({ fetchFn: diFetch })(app);
		await registerEgiszRoutes(app);
		await app.register(mdlpRoutes);
		await app.ready();
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_SOLO_ID, ORG_CLINIC_ID]);
		await closeAllTenantTestApps();
	});

	it("1. GET /api/bootstrap stays < 15KB and projects clinicMode, capabilities & permissions accurately", async () => {
		const soloRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: { authorization: `Bearer ${soloToken}` },
		});
		assert.equal(soloRes.statusCode, 200);
		assert.ok(Buffer.byteLength(soloRes.body, "utf8") < 15_360);
		const soloData = bootstrapResponseSchema.parse(soloRes.json());
		assert.equal(soloData.organization.clinicMode, "solo_doctor");
		assert.equal(soloData.organization.timezone, "Europe/Moscow");
		assert.equal(soloData.capabilities.isSoloDoctor, true);
		assert.equal(soloData.capabilities.hasAssistants, false);
		assert.equal(soloData.capabilities.hasPayroll, false);
		assert.equal(soloData.capabilities.hasPnl, false);
		assert.equal(soloData.staff.authorityFlags.canManageMoney, true);
		assert.equal(soloData.onboarding.completed, true);

		const ownerRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(ownerRes.statusCode, 200);
		assert.ok(Buffer.byteLength(ownerRes.body, "utf8") < 15_360);
		const ownerData = bootstrapResponseSchema.parse(ownerRes.json());
		assert.equal(ownerData.capabilities.isSoloDoctor, false);
		assert.equal(ownerData.capabilities.multiChair, true);
		assert.equal(ownerData.capabilities.hasPayroll, true);
		assert.equal(ownerData.capabilities.hasPnl, true);

		const adminRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: { authorization: `Bearer ${adminToken}` },
		});
		assert.equal(adminRes.statusCode, 200);
		const adminParsed = bootstrapResponseSchema.safeParse(adminRes.json());
		assert.ok(
			adminParsed.success,
			`Bootstrap admin schema invalid: ${adminRes.body}`,
		);
		assert.equal(adminParsed.data.capabilities.hasPnl, false);
	});

	it("2. GET /api/catalogs/:catalogKind serves heavy dictionaries with ETag, 304 Not Modified, and 404 for unknown", async () => {
		for (const kind of ["mkb10", "consent-templates", "warranty-presets", "clinical-bundles"]) {
			const res = await app.inject({
				method: "GET",
				url: `/api/catalogs/${kind}`,
				headers: { authorization: `Bearer ${ownerToken}` },
			});
			assert.equal(res.statusCode, 200, `Expected 200 for ${kind}`);
			const etag = String(res.headers.etag ?? "");
			assert.ok(etag.length > 6);
			assert.match(String(res.headers["cache-control"] ?? ""), /max-age=300/);

			const notModifiedRes = await app.inject({
				method: "GET",
				url: `/api/catalogs/${kind}`,
				headers: {
					authorization: `Bearer ${ownerToken}`,
					"if-none-match": etag,
				},
			});
			assert.equal(notModifiedRes.statusCode, 304, `Expected 304 for ${kind}`);
			assert.equal(notModifiedRes.body, "");
		}

		const unknownRes = await app.inject({
			method: "GET",
			url: "/api/catalogs/nonexistent-catalog",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(unknownRes.statusCode, 404);
	});

	it("3. Patients & Invoices keyset pagination (updated_at, id) + optimistic 409 CONFLICT enforcement", async () => {
		const p1Res = await app.inject({
			method: "GET",
			url: "/api/patients?limit=2&sortBy=updatedAt&envelope=true",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(p1Res.statusCode, 200);
		assert.equal(p1Res.headers["x-has-more"], "true");
		const p1Body = patientEnvelopeSchema.parse(p1Res.json());
		assert.equal(p1Body.items.length, 2);
		assert.equal(p1Body.hasMore, true);
		assert.ok(p1Body.nextCursorUpdatedAt);
		assert.ok(p1Body.nextCursorId);

		const p2Res = await app.inject({
			method: "GET",
			url: `/api/patients?limit=2&cursorUpdatedAt=${encodeURIComponent(p1Body.nextCursorUpdatedAt)}&cursorId=${encodeURIComponent(p1Body.nextCursorId)}&envelope=true`,
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(p2Res.statusCode, 200);
		const p2Body = patientEnvelopeSchema.parse(p2Res.json());
		const p1Ids = new Set(p1Body.items.map((x) => x.id));
		for (const item of p2Body.items) {
			assert.equal(p1Ids.has(item.id), false, "Keyset Page 2 must not overlap Page 1");
		}

		const stalePatientRes = await app.inject({
			method: "PATCH",
			url: `/api/patients/${PAT_1_ID}`,
			headers: {
				authorization: `Bearer ${ownerToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				notes: "Устаревшее обновление",
				expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
			},
		});
		assert.equal(stalePatientRes.statusCode, 409);
		const stalePatientJson = conflictResponseSchema.parse(stalePatientRes.json());
		assert.equal(stalePatientJson.code, "CONFLICT");
		assert.equal(stalePatientJson.serverEntity.id, PAT_1_ID);

		const freshPatientRes = await app.inject({
			method: "PATCH",
			url: `/api/patients/${PAT_1_ID}`,
			headers: {
				authorization: `Bearer ${ownerToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				notes: "Актуальное обновление",
				expectedUpdatedAt: stalePatientJson.serverUpdatedAt,
			},
		});
		assert.equal(freshPatientRes.statusCode, 200);

		const i1Res = await app.inject({
			method: "GET",
			url: "/api/invoices?limit=2&sortBy=updatedAt",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(i1Res.statusCode, 200);
		const i1Json = invoicePageSchema.parse(i1Res.json());
		assert.equal(i1Json.invoices.length, 2);
		assert.equal(i1Json.hasMore, true);
		assert.equal(i1Json.invoices[0]?.id, INV_3_ID);
		assert.equal(i1Json.invoices[1]?.id, INV_2_ID);
		assert.ok(i1Json.nextCursorUpdatedAt);
		assert.ok(i1Json.nextCursorId);

		const i2Res = await app.inject({
			method: "GET",
			url: `/api/invoices?limit=2&cursorUpdatedAt=${encodeURIComponent(i1Json.nextCursorUpdatedAt)}&cursorId=${encodeURIComponent(i1Json.nextCursorId)}`,
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(i2Res.statusCode, 200);
		const i2Json = invoicePageSchema.parse(i2Res.json());
		assert.equal(i2Json.invoices.length, 1);
		assert.equal(i2Json.invoices[0]?.id, INV_1_ID);
		assert.equal(i2Json.hasMore, false);

		const staleInvRes = await app.inject({
			method: "PATCH",
			url: `/api/invoices/${INV_1_ID}`,
			headers: {
				authorization: `Bearer ${ownerToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				status: "issued",
				expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
			},
		});
		assert.equal(staleInvRes.statusCode, 409);
		const staleInvJson = conflictResponseSchema.parse(staleInvRes.json());
		assert.equal(staleInvJson.code, "CONFLICT");
		assert.equal(staleInvJson.serverEntity.id, INV_1_ID);

		const okInvRes = await app.inject({
			method: "PATCH",
			url: `/api/invoices/${INV_1_ID}`,
			headers: {
				authorization: `Bearer ${ownerToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				status: "issued",
				expectedUpdatedAt: staleInvJson.serverUpdatedAt,
			},
		});
		assert.equal(okInvRes.statusCode, 200);

		const paidMutateRes = await app.inject({
			method: "PATCH",
			url: `/api/invoices/${INV_3_ID}`,
			headers: {
				authorization: `Bearer ${ownerToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "cancelled" },
		});
		assert.equal(paidMutateRes.statusCode, 409);
	});

	it("4. 10 Connection Testers never fake ok:true when unconfigured, enforce SSRF & timeout, and stamp lastVerifiedAt", async () => {
		const listRes = await app.inject({
			method: "GET",
			url: "/api/settings/v2/test-connection",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(listRes.statusCode, 200);
		const listJson = testersListSchema.parse(listRes.json());
		assert.equal(listJson.targets.length, 10);

		for (const item of listJson.targets) {
			const res = await app.inject({
				method: "POST",
				url: `/api/settings/v2/test-connection/${item.target}`,
				headers: { authorization: `Bearer ${ownerToken}` },
			});
			assert.equal(res.statusCode, 200, `Expected 200 diagnostic JSON for ${item.target}`);
			const parsed = connectionTestResultSchema.parse(res.json());
			assert.equal(parsed.ok, false, `${item.target} must NEVER fake ok:true when unconfigured`);
			assert.ok(
				parsed.status === "not_configured" || parsed.status === "offline",
				`Unexpected status ${parsed.status} for unconfigured ${item.target}`,
			);
			assert.ok(parsed.summaryRu.length > 5);
		}

		lastFetchUrl = "";
		const ssrfRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/backup_storage",
			headers: { authorization: `Bearer ${ownerToken}` },
			payload: { endpointUrl: "http://169.254.169.254/latest/meta-data/" },
		});
		assert.equal(ssrfRes.statusCode, 200);
		const ssrfParsed = connectionTestResultSchema.parse(ssrfRes.json());
		assert.equal(ssrfParsed.ok, false);
		assert.equal(ssrfParsed.status, "error");
		assert.equal(lastFetchUrl, "");

		await withFixtureTenant(ORG_CLINIC_ID, async (tx) => {
			await upsertClinicSecret({
				organizationId: ORG_CLINIC_ID,
				scopeType: "org",
				scopeId: ORG_CLINIC_ID,
				secretKey: "integrations.telegram.bot_token",
				providerGroup: "messengers",
				plaintextValue: "123456:TEST_BOT_TOKEN_FOR_PROBE",
				actorUserId: OWNER_ID,
				tx,
			});
		});

		mockFetchBehaviour = "ok";
		const tgOkRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_telegram",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(tgOkRes.statusCode, 200);
		const tgOkParsed = connectionTestResultSchema.parse(tgOkRes.json());
		assert.equal(tgOkParsed.ok, true);
		assert.equal(tgOkParsed.status, "ok");

		const [secretRow] = await withFixtureTenant(ORG_CLINIC_ID, (tx) =>
			tx
				.select({
					lastVerifiedAt: clinicEncryptedSecrets.lastVerifiedAt,
					lastVerifyOk: clinicEncryptedSecrets.lastVerifyOk,
				})
				.from(clinicEncryptedSecrets)
				.where(
					and(
						eq(clinicEncryptedSecrets.organizationId, ORG_CLINIC_ID),
						eq(clinicEncryptedSecrets.secretKey, "integrations.telegram.bot_token"),
					),
				),
		);
		assert.ok(secretRow?.lastVerifiedAt);
		assert.equal(secretRow?.lastVerifyOk, true);

		// Replacing a secret value must clear stale verification flags so UI never shows green "Подключено"
		await withFixtureTenant(ORG_CLINIC_ID, async (tx) => {
			await upsertClinicSecret({
				organizationId: ORG_CLINIC_ID,
				scopeType: "org",
				scopeId: ORG_CLINIC_ID,
				secretKey: "integrations.telegram.bot_token",
				providerGroup: "messengers",
				plaintextValue: "654321:ROTATED_TEST_BOT_TOKEN",
				actorUserId: OWNER_ID,
				tx,
			});
		});

		const [resetSecretRow] = await withFixtureTenant(ORG_CLINIC_ID, (tx) =>
			tx
				.select({
					lastVerifiedAt: clinicEncryptedSecrets.lastVerifiedAt,
					lastVerifyOk: clinicEncryptedSecrets.lastVerifyOk,
					lastVerifyMessage: clinicEncryptedSecrets.lastVerifyMessage,
				})
				.from(clinicEncryptedSecrets)
				.where(
					and(
						eq(clinicEncryptedSecrets.organizationId, ORG_CLINIC_ID),
						eq(clinicEncryptedSecrets.secretKey, "integrations.telegram.bot_token"),
					),
				),
		);
		assert.equal(resetSecretRow?.lastVerifiedAt, null);
		assert.equal(resetSecretRow?.lastVerifyOk, null);
		assert.equal(resetSecretRow?.lastVerifyMessage, null);

		mockFetchBehaviour = "timeout";
		const tgTimeoutRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_telegram",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(tgTimeoutRes.statusCode, 200);
		const tgTimeoutParsed = connectionTestResultSchema.parse(tgTimeoutRes.json());
		assert.equal(tgTimeoutParsed.ok, false);
		assert.equal(tgTimeoutParsed.status, "offline");
		assert.equal(tgTimeoutParsed.technicalDetail?.code, "TIMEOUT_5S");
	});

	it("5. Training sandbox tails are strictly blocked/excluded in EGISZ & MDLP (403 TrainingSandboxBlocked)", async () => {
		const cdaRes = await app.inject({
			method: "GET",
			url: `/api/egisz/visits/${VISIT_SANDBOX_ID}/cda`,
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(cdaRes.statusCode, 403);
		assert.equal(errorPayloadSchema.parse(cdaRes.json()).error, "TrainingSandboxBlocked");

		const outboxListRes = await app.inject({
			method: "GET",
			url: "/api/egisz/outbox",
			headers: { authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(outboxListRes.statusCode, 200);
		const outboxItems = outboxJournalSchema.parse(outboxListRes.json()).items;
		assert.ok(outboxItems.some((i) => i.id === OUTBOX_LIVE_ID));
		assert.equal(
			outboxItems.some((i) => i.id === OUTBOX_SANDBOX_ID),
			false,
			"Sandbox row must not appear in EGISZ outbox journal",
		);

		const egiszSendRes = await app.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: {
				authorization: `Bearer ${ownerToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				patientId: PAT_SANDBOX_ID,
				visitId: VISIT_SANDBOX_ID,
			},
		});
		assert.equal(egiszSendRes.statusCode, 403);
		assert.equal(errorPayloadSchema.parse(egiszSendRes.json()).error, "TrainingSandboxBlocked");

		const mdlpDisposeRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/batch-disposal",
			headers: {
				authorization: `Bearer ${ownerToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				patientId: PAT_SANDBOX_ID,
				visitId: VISIT_SANDBOX_ID,
				items: [
					{
						rawBarcode: "0104607027760015215abc123def456",
						patientId: PAT_SANDBOX_ID,
						visitId: VISIT_SANDBOX_ID,
					},
				],
			},
		});
		assert.equal(mdlpDisposeRes.statusCode, 403);
		assert.equal(errorPayloadSchema.parse(mdlpDisposeRes.json()).error, "TrainingSandboxBlocked");

		const mdlpSvc = new MdlpOutboxService();
		const enqueueRes = await withFixtureTenant(ORG_CLINIC_ID, (tx) =>
			mdlpSvc.enqueueVisitOutbox(tx, {
				organizationId: ORG_CLINIC_ID,
				visitId: VISIT_SANDBOX_ID,
				patientId: PAT_SANDBOX_ID,
				carpulesCount: 1,
				drugName: "Articaini",
			}),
		);
		assert.equal(enqueueRes.enqueued, false);
		assert.equal(enqueueRes.reason, "TRAINING_SANDBOX_SKIPPED");
	});
});
