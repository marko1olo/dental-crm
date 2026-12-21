import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { organizations, patients, users } from "../../db/schema.js";
import { registerTasksRoutes } from "../../routes/tasks.js";
import { registerTelegramAccountVerify2faRoute } from "../../routes/telegram/telegramAccountVerify2faRoute.js";
import { registerTemplateManagerRoutes } from "../../routes/whatsappModules/templateManagerRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { TelegramAccountService } from "../../services/telegram/TelegramAccountService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "p1-routes-idemp-auth";
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 3);

describe("P1 Routes Idempotency, Validation & Identity Hardening Suite", () => {
	let app: FastifyInstance;
	let headers: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника П1 Тест Идемпотентности",
			});
			await db.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Врач Тестов И.А.",
				role: "doctor",
				isActive: true,
			});
			await db.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Задач А.Б.",
				phone: "+79990001122",
			});
		});

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID, type: "clinic" }, secret, 3600);
		const staffToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" },
			secret,
			3600,
		);
		headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			"content-type": "application/json",
		};

		app = await createIdempotentTenantTestApp();
		await registerTasksRoutes(app);
		await registerTemplateManagerRoutes(app);
		await registerTelegramAccountVerify2faRoute(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. Tasks CRUD under idempotencyPlugin executes cleanly without false 409 and validates DELETE UUID", async () => {
		const taskDtoSchema = z.object({
			id: z.string().uuid(),
			title: z.string(),
			status: z.string(),
		});
		const errorDtoSchema = z.object({ error: z.string() });
		const deleteDtoSchema = z.object({ success: z.boolean() });

		// Validation error on POST /api/tasks returns 400 fast (< 500ms, no deadlock)
		const badPostStart = performance.now();
		const badPostRes = await app.inject({
			method: "POST",
			url: "/api/tasks",
			headers: {
				...headers,
				"idempotency-key": randomUUID(),
			},
			payload: { title: "", patientId: "not-a-uuid" },
		});
		assert.ok(performance.now() - badPostStart < 500);
		assert.equal(badPostRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(badPostRes.json()).error, "ValidationError");

		// Invalid query param on GET /api/tasks returns 400 fast (< 500ms, no deadlock)
		const badGetStart = performance.now();
		const badGetRes = await app.inject({
			method: "GET",
			url: "/api/tasks?unknownFilter=1",
			headers,
		});
		assert.ok(performance.now() - badGetStart < 500);
		assert.equal(badGetRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(badGetRes.json()).error, "ValidationError");

		const createKey = randomUUID();
		const createRes = await app.inject({
			method: "POST",
			url: "/api/tasks",
			headers: {
				...headers,
				"idempotency-key": createKey,
			},
			payload: {
				title: "Перезвонить после имплантации",
				patientId: PATIENT_ID,
				priority: "high",
			},
		});
		assert.equal(createRes.statusCode, 201, `Expected 201, got ${createRes.statusCode}: ${createRes.body}`);
		const created = taskDtoSchema.parse(createRes.json());
		assert.ok(created.id);
		assert.equal(created.status, "pending");

		// Exact replay returns cached 201 without duplicate creation
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/tasks",
			headers: {
				...headers,
				"idempotency-key": createKey,
			},
			payload: {
				title: "Перезвонить после имплантации",
				patientId: PATIENT_ID,
				priority: "high",
			},
		});
		assert.equal(replayRes.statusCode, 201);
		assert.equal(replayRes.headers["idempotency-replayed"], "true");
		assert.equal(taskDtoSchema.parse(replayRes.json()).id, created.id);

		// PATCH status update executes without false 409
		const patchRes = await app.inject({
			method: "PATCH",
			url: `/api/tasks/${created.id}`,
			headers: {
				...headers,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "completed" },
		});
		assert.equal(patchRes.statusCode, 200, `Expected 200 on PATCH, got ${patchRes.statusCode}: ${patchRes.body}`);
		assert.equal(taskDtoSchema.parse(patchRes.json()).status, "completed");

		// PATCH missing task returns 404 TaskNotFound fast (< 500ms); removed PUT alias returns 404
		const missingPatchRes = await app.inject({
			method: "PATCH",
			url: `/api/tasks/${randomUUID()}`,
			headers: {
				...headers,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "completed" },
		});
		assert.equal(missingPatchRes.statusCode, 404);
		assert.equal(errorDtoSchema.parse(missingPatchRes.json()).error, "TaskNotFound");

		const removedPutRes = await app.inject({
			method: "PUT",
			url: `/api/tasks/${created.id}`,
			headers: {
				...headers,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "completed" },
		});
		assert.equal(removedPutRes.statusCode, 404);

		const deleteHeaders = {
			[CLINIC_TOKEN_HEADER]: headers[CLINIC_TOKEN_HEADER] ?? "",
			[STAFF_TOKEN_HEADER]: headers[STAFF_TOKEN_HEADER] ?? "",
		};

		// Invalid UUID in DELETE returns 400 ValidationError (not unhandled 500 ZodError)
		const badDeleteRes = await app.inject({
			method: "DELETE",
			url: "/api/tasks/not-a-uuid",
			headers: {
				...deleteHeaders,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(badDeleteRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(badDeleteRes.json()).error, "ValidationError");

		// Valid DELETE executes without false 409
		const deleteRes = await app.inject({
			method: "DELETE",
			url: `/api/tasks/${created.id}`,
			headers: {
				...deleteHeaders,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(deleteRes.statusCode, 200, `Expected 200 on DELETE, got ${deleteRes.statusCode}: ${deleteRes.body}`);
		assert.equal(deleteDtoSchema.parse(deleteRes.json()).success, true);
	});

	it("2. WhatsApp templates sync under idempotencyPlugin executes cleanly without false 409", async () => {
		const syncKey = randomUUID();
		const firstRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: {
				...headers,
				"idempotency-key": syncKey,
			},
			payload: {},
		});
		assert.equal(firstRes.statusCode, 200, `Expected 200, got ${firstRes.statusCode}: ${firstRes.body}`);
		const firstBody = z.object({ ok: z.boolean(), count: z.number() }).parse(firstRes.json());
		assert.equal(firstBody.ok, true);
		assert.ok(firstBody.count >= 6);

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: {
				...headers,
				"idempotency-key": syncKey,
			},
			payload: {},
		});
		assert.equal(replayRes.statusCode, 200);
		assert.equal(replayRes.headers["idempotency-replayed"], "true");
	});

	it("3. Telegram verify-2fa ignores spoofed x-user-id / x-clinic-id headers and requires verified identity", async () => {
		const originalVerify2fa = TelegramAccountService.verify2fa;
		let capturedParams: { organizationId: string; userId?: string | null; clinicId?: string | null } | null = null;
		TelegramAccountService.verify2fa = async (params) => {
			capturedParams = {
				organizationId: params.organizationId,
				userId: params.userId ?? null,
				clinicId: params.clinicId ?? null,
			};
			return {
				ok: true,
				connected: true,
				account: {
					id: "acc-1",
					phone: params.phone,
					firstName: null,
					lastName: null,
					username: null,
					avatarUrl: null,
					status: "online",
					is2faEnabled: true,
					connectedAt: new Date().toISOString(),
					lastActiveAt: new Date().toISOString(),
				},
			};
		};

		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/telegram/account/verify-2fa",
				headers: {
					...headers,
					"idempotency-key": randomUUID(),
					"x-user-id": "00000000-0000-0000-0000-00000000dead",
					"x-clinic-id": "00000000-0000-0000-0000-00000000beef",
				},
				payload: {
					phone: "+79997778892",
					password: "secret-2fa-password",
				},
			});
			assert.equal(res.statusCode, 200);
			assert.deepEqual(capturedParams, {
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				clinicId: ORG_ID,
			});
		} finally {
			TelegramAccountService.verify2fa = originalVerify2fa;
		}
	});

	it("4. External ProDoctorov/MedFlex and Telegram webhooks are exempt from Idempotency-Key requirement", async () => {
		const webhookPaths = [
			"/api/integrations/prodoctorov/webhook",
			"/api/integrations/prodoctorov/clinic-123/webhook",
			"/api/integrations/prodoctorov/webhook/booking",
			"/api/integrations/prodoctorov/clinic-123/webhook/booking",
			"/api/integrations/medflex/webhook",
			"/api/integrations/medflex/clinic-456/webhook/booking",
			"/api/telegram/webhook",
			"/api/telegram/webhook/bot-secret",
			"/api/telegram/webhook/clinic-1/bot-2",
			"/api/telegram/webhook/token/opaque-token-123",
		];
		const webhookApp = await createIdempotentTenantTestApp();
		try {
			for (const url of webhookPaths) {
				webhookApp.post(url, async () => ({ ok: true, url }));
			}
			await webhookApp.ready();

			for (const url of webhookPaths) {
				const res = await webhookApp.inject({
					method: "POST",
					url,
					headers: { "content-type": "application/json" },
					payload: { update_id: 1 },
				});
				assert.equal(
					res.statusCode,
					200,
					`Webhook ${url} must bypass Idempotency-Key check, got ${res.statusCode}: ${res.body}`,
				);
			}
		} finally {
			await webhookApp.close();
		}
	});
});
