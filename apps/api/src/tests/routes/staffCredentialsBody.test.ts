/**
 * СТОРОЖ ТЕЛА POST /api/settings/staff/:staffId/credentials.
 *
 * Раньше: bare cast
 *   (request.body as { email?: string; password?: string; pinCode?: string }) ?? {}
 * Null body не ронял (?? {}), но number/object в email/password/pinCode →
 * TypeError на .toLowerCase() / hashCredential ДО try/catch → 500.
 *
 * Zod parseSettingsPayload после auth-first:
 *   null/non-object/typed non-string → 400 SettingsValidationError
 *   {} / пустые поля → 400 «Не переданы данные для обновления.»
 *
 * Auth-first: requireSettingsAccess до parse. Секрет задан на прогон;
 * DENTAL_STATE_PERSISTENCE=off — org без PostgreSQL (как body-only proofs).
 * Не ходим в updateStaffCredentialsInDb: только ветки 400/403/503 до hash.
 *
 * ЗАПУСК: cd apps/api && npx tsx --test src/tests/routes/staffCredentialsBody.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations, users } from "../../db/schema.js";
import { registerSettingsRoutes } from "../../routes/settings.js";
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
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const STAFF_ID = fixtureUuid("staff-credentials", 99);
const OWNER_ID = fixtureUuid("staff-credentials-owner", 1);
const ORG_ID = fixtureUuid("staff-credentials-org", 1);
const CREDENTIALS_URL = `/api/settings/staff/${STAFF_ID}/credentials`;

const EMPTY_UPDATE_MESSAGE = "Не переданы данные для обновления.";

describe("Staff credentials — body guard (null/typed → 400, не 500)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let doctorToken = "";
	const savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		for (const key of [
			"NODE_ENV",
			"DENTE_SETTINGS_ADMIN_SECRET",
			"DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS",
			"DENTAL_STATE_PERSISTENCE",
			"DENTE_DEV_ALLOW_HEADER_ORG",
		]) {
			savedEnv[key] = process.env[key];
		}

		process.env.NODE_ENV = "test";
		delete process.env.DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS;

		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Тест Доступов",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Тест",
						role: "owner",
						isActive: true,
					},
					{
						id: STAFF_ID,
						organizationId: ORG_ID,
						fullName: "Врач Тест",
						role: "doctor",
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret);
		const ownerSession = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец Тест", role: "owner" },
				tx,
			}),
		);
		const doctorSession = await withTenantWriteCtx(ORG_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_ID,
				user: { id: STAFF_ID, fullName: "Врач Тест", role: "doctor" },
				tx,
			}),
		);
		ownerToken = ownerSession.staffToken;
		doctorToken = doctorSession.staffToken;

		app = createTenantTestApp();
		await registerSettingsRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});

	async function postCredentials(
		opts: {
			body?: unknown;
			rawPayload?: string | Buffer | null;
			authMode?: "owner" | "doctor" | "none";
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
		};
		const mode = opts.authMode ?? "owner";
		if (mode === "owner") {
			headers[CLINIC_TOKEN_HEADER] = clinicToken;
			headers[STAFF_TOKEN_HEADER] = ownerToken;
		} else if (mode === "doctor") {
			headers[CLINIC_TOKEN_HEADER] = clinicToken;
			headers[STAFF_TOKEN_HEADER] = doctorToken;
		}
		const injectOpts: {
			method: "POST";
			url: string;
			headers: Record<string, string>;
			payload?: string | object | Buffer;
		} = {
			method: "POST",
			url: CREDENTIALS_URL,
			headers,
		};
		if (opts.rawPayload !== undefined) {
			if (opts.rawPayload !== null) injectOpts.payload = opts.rawPayload;
		} else if (opts.body !== undefined) {
			if (
				typeof opts.body === "string" ||
				Buffer.isBuffer(opts.body) ||
				(opts.body !== null && typeof opts.body === "object")
			) {
				injectOpts.payload = opts.body;
			}
		}
		return withFixtureTenant(ORG_ID, async () => {
			const response = await app.inject(injectOpts);
			let json: Record<string, unknown> = {};
			try {
				const parsed: unknown = JSON.parse(response.body);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
					json = parsed as Record<string, unknown>;
				}
			} catch {
				json = {};
			}
			return { statusCode: response.statusCode, json, body: response.body };
		});
	}

	test("без токена сотрудника → 401 AuthRequired; врач → 403 PermissionDenied (auth-first)", async () => {
		const unauth = await postCredentials({
			body: { email: "a@b.c" },
			authMode: "none",
		});
		assert.equal(
			unauth.statusCode,
			401,
			`без токена HTTP ${unauth.statusCode}: ${unauth.body}`,
		);
		assert.equal(unauth.json.error, "AuthRequired");

		const forbidden = await postCredentials({
			body: { email: "a@b.c" },
			authMode: "doctor",
		});
		assert.equal(
			forbidden.statusCode,
			403,
			`doctor HTTP ${forbidden.statusCode}: ${forbidden.body}`,
		);
		assert.equal(forbidden.json.error, "PermissionDenied");
	});

	test("JSON null body → 400 SettingsValidationError, не 500", async () => {
		const refused = await postCredentials({ rawPayload: "null" });
		assert.equal(
			refused.statusCode,
			400,
			`null body дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "SettingsValidationError");
		assert.ok(
			typeof refused.json.message === "string" &&
				/[А-Яа-яЁё]/.test(refused.json.message),
			`message должен быть русским: ${refused.json.message}`,
		);
	});

	test("пустое {} → 400 «Не переданы данные для обновления.», не 500", async () => {
		const refused = await postCredentials({ body: {} });
		assert.equal(
			refused.statusCode,
			400,
			`пустой body дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "SettingsValidationError");
		assert.equal(refused.json.message, EMPTY_UPDATE_MESSAGE);
	});

	test("email number → 400, не 500 TypeError toLowerCase", async () => {
		const refused = await postCredentials({ body: { email: 12345 } });
		assert.equal(
			refused.statusCode,
			400,
			`email number дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "SettingsValidationError");
		assert.notEqual(refused.json.error, "InternalError");
	});

	test("password object → 400, не 500 hashCredential TypeError", async () => {
		const refused = await postCredentials({
			body: { password: { nested: true } },
		});
		assert.equal(
			refused.statusCode,
			400,
			`password object дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "SettingsValidationError");
	});

	test("pinCode array → 400, не 500", async () => {
		const refused = await postCredentials({ body: { pinCode: ["1", "2"] } });
		assert.equal(
			refused.statusCode,
			400,
			`pinCode array дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "SettingsValidationError");
	});
});
