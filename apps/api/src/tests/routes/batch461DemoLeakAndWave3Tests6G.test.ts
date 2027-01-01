import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { DEMO_SHOWCASE_ORG_ID, generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import {
	organizations,
	patientInvoices,
	patients,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { registerClinicalAiRoutes } from "../../routes/ai/clinicalAiRoutes.js";
import { registerPatientPhotoRoutes } from "../../routes/patients/photoRoutes.js";
import { registerSurgeryRoutes } from "../../routes/surgery/index.js";
import { renderDenteTelegramMessagePreview } from "../../routes/telegram/canonicalStore/telegramOutboxMessages.js";
import {
	denteTelegramBotSettings,
	inMemoryDomainState,
} from "../../routes/telegram/canonicalStore/telegramRuntimeDefaults.js";
import { requireTelegramControlPlaneAccess } from "../../routes/telegram/telegramControlPlaneGuard.js";
import { seedDemoDataForPreset } from "../../routes/workspaceProfileRoutes/workspaceProfileHandlers.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import { issueStaffSession, revokeAllStaffSessionsForUser } from "../../security/staffSessionService.js";
import { buildLowInventoryAlert } from "../../services/telegram/staffCockpit/digestModules/digestService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch461DemoLeak6G";
const ORG_A_ID = fixtureUuid(NS, 1);
const MISSING_ORG_ID = fixtureUuid(NS, 2);
const OWNER_A_ID = fixtureUuid(NS, 3);
const INACTIVE_A_ID = fixtureUuid(NS, 4);
const REVOKED_A_ID = fixtureUuid(NS, 5);
const MISSING_USER_ID = fixtureUuid(NS, 6);
const PATIENT_A_ID = fixtureUuid(NS, 7);
const SEED_EMPTY_ORG_ID = fixtureUuid(NS, 8);
const LEGACY_SESSION_USER_ID = fixtureUuid(NS, 9);
const DEMO_PATIENT_FIXTURE_ID = fixtureUuid(NS, 10);

const TEST_SECRET = "batch461-demo-leak-synthetic-secret-0123456789abcdef";

const sessionCheckBodySchema = z.object({
	orgId: z.string().nullable(),
	userId: z.string(),
	sessionId: z.string().nullable(),
});

const surgeryProtocolRespSchema = z.object({
	protocol: z.object({
		operationPriceKopecks: z.string(),
		invoiceId: z.string().nullable(),
		unresolvedServices: z.array(z.unknown()),
	}),
});

const errorRespSchema = z.object({
	error: z.string(),
	message: z.string(),
});

describe("Batch461 — isDemoShowcaseMode() org isolation, 2FP clinicalAi route, and honest invalid_session messages", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerTokenA = "";
	let revokedTokenA = "";
	let inactiveTokenA = "";
	let missingOrgToken = "";
	let missingUserToken = "";
	let supersededToken = "";

	const prevNodeEnv = process.env.NODE_ENV;
	const prevDemoLogin = process.env.DENTE_ALLOW_DEMO_LOGIN;
	const prevDemoMode = process.env.DENTE_DEMO_MODE;
	const prevDemoShowcase = process.env.DENTE_DEMO_SHOWCASE;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevTgSecret = process.env.DENTE_TELEGRAM_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_ALLOW_DEMO_LOGIN = "1";
		process.env.DENTE_DEMO_MODE = "1";
		process.env.DENTE_DEMO_SHOWCASE = "true";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_TELEGRAM_ADMIN_SECRET = "batch461-tg-admin-secret-0123456789abcdef";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A_ID, SEED_EMPTY_ORG_ID]);

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: "Реальная Клиника Б461",
					inn: "7700000461",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Владелец Б461",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: INACTIVE_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Отключенный Б461",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: false,
						currentSessionId: "sess-inactive-b461",
					},
					{
						id: REVOKED_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Отозванный Б461",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: LEGACY_SESSION_USER_ID,
						organizationId: ORG_A_ID,
						fullName: "Легаси Сессия Б461",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						currentSessionId: "newer-device-session-b461",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент Реальный Б461",
					phone: "+79990000461",
					status: "active",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(SEED_EMPTY_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: SEED_EMPTY_ORG_ID,
					name: "Пустая Реальная Клиника Б461",
					inn: "7700000462",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A_ID }, secret);

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: {
				id: OWNER_A_ID,
				fullName: "Владелец Б461",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		ownerTokenA = ownerIssued.staffToken;

		const revokedIssued = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: {
				id: REVOKED_A_ID,
				fullName: "Отозванный Б461",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		revokedTokenA = revokedIssued.staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_A_ID,
			userId: REVOKED_A_ID,
			reason: "batch461_revoked_test",
		});

		inactiveTokenA = signToken(
			{
				organizationId: ORG_A_ID,
				userId: INACTIVE_A_ID,
				role: "doctor",
				sessionId: "sess-inactive-b461",
			},
			secret,
		);
		missingOrgToken = signToken(
			{
				organizationId: MISSING_ORG_ID,
				userId: OWNER_A_ID,
				role: "owner",
				sessionId: "sess-missing-org-b461",
			},
			secret,
		);
		missingUserToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: MISSING_USER_ID,
				role: "doctor",
				sessionId: "sess-missing-user-b461",
			},
			secret,
		);
		supersededToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: LEGACY_SESSION_USER_ID,
				role: "doctor",
				sessionId: "old-device-session-b461",
			},
			secret,
		);

		app = Fastify({ logger: false });
		await registerSurgeryRoutes(app);
		registerPatientPhotoRoutes(app);
		await registerClinicalAiRoutes(app);
		app.get(
			"/test/tg-guard",
			{ preHandler: requireTelegramControlPlaneAccess },
			async () => ({ ok: true }),
		);
		app.post("/test/session-check", async (req, reply) => {
			const parsed = sessionCheckBodySchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: "BadTestBody" });
			}
			const ok = await verifyActiveStaffSession(
				req,
				reply,
				parsed.data.orgId,
				parsed.data.userId,
				parsed.data.sessionId,
			);
			if (!ok) return reply;
			return reply.send({ ok: true });
		});
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_A_ID, SEED_EMPTY_ORG_ID]);
		await withFixtureTenant(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			await tx
				.delete(patients)
				.where(
					and(
						eq(patients.organizationId, DEMO_SHOWCASE_ORG_ID),
						eq(patients.id, DEMO_PATIENT_FIXTURE_ID),
					),
				);
		});
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevDemoLogin === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
		else process.env.DENTE_ALLOW_DEMO_LOGIN = prevDemoLogin;
		if (prevDemoMode === undefined) delete process.env.DENTE_DEMO_MODE;
		else process.env.DENTE_DEMO_MODE = prevDemoMode;
		if (prevDemoShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
		else process.env.DENTE_DEMO_SHOWCASE = prevDemoShowcase;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevTgSecret === undefined) delete process.env.DENTE_TELEGRAM_ADMIN_SECRET;
		else process.env.DENTE_TELEGRAM_ADMIN_SECRET = prevTgSecret;
		resetAuthSecretCacheForTests();
	});

	test("1. surgery POST /api/surgery/protocols does NOT bill demo prices to real ORG_A even with DENTE_ALLOW_DEMO_LOGIN=1", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/surgery/protocols",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_A_ID,
				normId: "surgery_extraction_simple",
				toothNumberFdi: 36,
				teeth: [36],
				protocolText: "Тестовый протокол удаления 36 зуба без прайса",
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		const json = surgeryProtocolRespSchema.parse(res.json());
		assert.equal(json.protocol.operationPriceKopecks, "0");
		assert.equal(json.protocol.invoiceId, null);
		assert.ok(json.protocol.unresolvedServices.length > 0);

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			const invoices = await tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(eq(patientInvoices.organizationId, ORG_A_ID));
			const items = await tx
				.select({ id: treatmentItems.id })
				.from(treatmentItems)
				.where(eq(treatmentItems.organizationId, ORG_A_ID));
			assert.equal(invoices.length, 0);
			assert.equal(items.length, 0);
		});
	});

	test("2. seedDemoDataForPreset does NOT seed fake patients/visits into a real empty org when DENTE_ALLOW_DEMO_LOGIN=1", async () => {
		await seedDemoDataForPreset(SEED_EMPTY_ORG_ID, "solo_therapist", 1);
		await withFixtureTenant(SEED_EMPTY_ORG_ID, async (tx) => {
			const seededPatients = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, SEED_EMPTY_ORG_ID));
			const seededVisits = await tx
				.select({ id: visits.id })
				.from(visits)
				.where(eq(visits.organizationId, SEED_EMPTY_ORG_ID));
			assert.equal(seededPatients.length, 0);
			assert.equal(seededVisits.length, 0);
		});
	});

	test("3. digestService buildLowInventoryAlert never leaks DEMO_INVENTORY_SHORTAGES into real ORG_A", async () => {
		const realResult = await withFixtureTenant(ORG_A_ID, async (tx) => {
			let divZeroErr: unknown = null;
			try {
				await tx.execute(sql`SELECT 1/0`);
			} catch (err) {
				divZeroErr = err;
			}
			assert.ok(divZeroErr, "Expected PG18 aborted transaction state");
			return buildLowInventoryAlert({
				organizationId: ORG_A_ID,
				tx,
			});
		});
		assert.equal(realResult.isShortage, false);
		assert.equal(realResult.anestheticsCount, 0);
		assert.equal(realResult.consumablesCount, 0);

		const demoResult = await withFixtureTenant(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			let divZeroErr: unknown = null;
			try {
				await tx.execute(sql`SELECT 1/0`);
			} catch (err) {
				divZeroErr = err;
			}
			assert.ok(divZeroErr, "Expected PG18 aborted transaction state");
			return buildLowInventoryAlert({
				organizationId: DEMO_SHOWCASE_ORG_ID,
				tx,
			});
		});
		assert.equal(demoResult.isShortage, true);
		assert.ok(demoResult.anestheticsCount + demoResult.consumablesCount > 0);
	});

	test("4. photoRoutes rejects non-UUID placeholders on real ORG_A (404) and allows only DEMO_SHOWCASE_ORG_ID", async () => {
		for (const pid of ["test", "chairside", "chairside-unassigned"]) {
			const realRes = await app.inject({
				method: "GET",
				url: `/api/patients/${pid}/photos`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: ownerTokenA,
				},
			});
			assert.equal(realRes.statusCode, 404, `real ORG_A /${pid}/photos must 404, got ${realRes.statusCode}`);

			const demoRes = await app.inject({
				method: "GET",
				url: `/api/patients/${pid}/photos`,
				headers: {
					[CLINIC_TOKEN_HEADER]: "demo-showcase-token",
					[STAFF_TOKEN_HEADER]: "demo-showcase-staff-token-therapist",
				},
			});
			assert.equal(demoRes.statusCode, 200, `demo org /${pid}/photos must 200, got ${demoRes.statusCode}`);
		}
	});

	test("5. telegramControlPlaneGuard blocks mixed demo clinicToken + real staffToken", async () => {
		const mixedRes = await app.inject({
			method: "GET",
			url: "/test/tg-guard",
			headers: {
				[CLINIC_TOKEN_HEADER]: "demo-showcase-token",
				[STAFF_TOKEN_HEADER]: ownerTokenA,
			},
		});
		assert.equal(mixedRes.statusCode, 403, mixedRes.body);
	});

	test("6. telegramOutboxMessages preview never falls back to Samara demo clinicName for real ORG_A", () => {
		const emptyState = {
			...inMemoryDomainState,
			clinicProfile: { ...inMemoryDomainState.clinicProfile, clinicName: "" },
		};
		const realPreview = renderDenteTelegramMessagePreview(
			{ templateKind: "appointment_reminder" },
			{ ...denteTelegramBotSettings, organizationId: ORG_A_ID },
			emptyState,
		);
		assert.equal(realPreview.text.includes("Стоматология, 1 кабинет"), false);

		const demoPreview = renderDenteTelegramMessagePreview(
			{ templateKind: "appointment_reminder" },
			{ ...denteTelegramBotSettings, organizationId: DEMO_SHOWCASE_ORG_ID },
			emptyState,
		);
		assert.equal(demoPreview.text.includes("Стоматология, 1 кабинет"), true);
	});

	test("7. Dead route POST /api/ai/treatment-plan-validate-and-comment returns 404 after 2FP removal", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/ai/treatment-plan-validate-and-comment",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
			},
			payload: {},
		});
		assert.equal(res.statusCode, 404);
	});

	test("8. verifyActiveStaffSession returns honest Russian message per failure reason (not always 'other device')", async () => {
		const cases: ReadonlyArray<{
			readonly label: string;
			readonly orgId: string | null;
			readonly userId: string;
			readonly sessionId: string | null;
			readonly token: string;
			readonly expectedMessage: string;
		}> = [
			{
				label: "missing organization",
				orgId: MISSING_ORG_ID,
				userId: OWNER_A_ID,
				sessionId: "sess-missing-org-b461",
				token: missingOrgToken,
				expectedMessage: "Клиника не найдена. Войдите в рабочий кабинет заново.",
			},
			{
				label: "missing user in existing org",
				orgId: ORG_A_ID,
				userId: MISSING_USER_ID,
				sessionId: "sess-missing-user-b461",
				token: missingUserToken,
				expectedMessage: "Сотрудник не найден в этой клинике. Войдите заново.",
			},
			{
				label: "inactive user",
				orgId: ORG_A_ID,
				userId: INACTIVE_A_ID,
				sessionId: "sess-inactive-b461",
				token: inactiveTokenA,
				expectedMessage: "Учётная запись сотрудника отключена. Обратитесь к руководителю клиники.",
			},
			{
				label: "revoked staff session",
				orgId: ORG_A_ID,
				userId: REVOKED_A_ID,
				sessionId: "sess-revoked-b461",
				token: revokedTokenA,
				expectedMessage: "Сессия завершена. Войдите заново.",
			},
			{
				label: "superseded legacy session",
				orgId: ORG_A_ID,
				userId: LEGACY_SESSION_USER_ID,
				sessionId: "old-device-session-b461",
				token: supersededToken,
				expectedMessage: "Выполнен вход с другого устройства. Текущая сессия завершена.",
			},
		];

		for (const c of cases) {
			const res = await app.inject({
				method: "POST",
				url: "/test/session-check",
				headers: { [STAFF_TOKEN_HEADER]: c.token },
				payload: {
					orgId: c.orgId,
					userId: c.userId,
					sessionId: c.sessionId,
				},
			});
			assert.equal(res.statusCode, 401, `${c.label}: expected 401`);
			const json = errorRespSchema.parse(res.json());
			assert.equal(json.error, "invalid_session", c.label);
			assert.equal(json.message, c.expectedMessage, c.label);
		}
	});
});
