import assert from "node:assert";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import Fastify from "fastify";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { organizations, users } from "../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../../tests/support/fixtureOrganizations.js";
import { createTenantTestApp } from "../../../tests/support/tenantTestApp.js";
import { hashCredential } from "../../../utils/cryptoHelper.js";
import { issueStaffSession } from "../../../security/staffSessionService.js";
import { handleUniversalLogin } from "./universalLoginHandlers.js";

/**
 * S15-01 FAIL-CLOSED: сбой выпуска staff-сессии не должен выпускать токен-сироту
 * (подписанный токен без строки в staff_sessions, живёт 7 дней), а ветка
 * «клиника без активного владельца» не должна выдавать сессию с userId == orgId.
 */
describe("universal login fail-closed (S15-01)", () => {
	let app: ReturnType<typeof Fastify>;
	let testIndex = 1;
	const purgeableOrgIds: string[] = [];

	function nextOrgId(): string {
		const id = fixtureUuid("universalLoginHandlers.failClosed.test.ts", testIndex++);
		purgeableOrgIds.push(id);
		return id;
	}

	beforeEach(() => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = "test-secret";
		app = createTenantTestApp();
		app.post("/api/auth/login", async (request, reply) =>
			handleUniversalLogin(request, reply),
		);
	});

	afterEach(async () => {
		await app.close();
		mock.restoreAll();
		if (purgeableOrgIds.length > 0) {
			await purgeFixtureOrganizations(purgeableOrgIds);
			purgeableOrgIds.length = 0;
		}
	});

	async function seedClinicWithOwner(input: {
		orgId: string;
		email: string;
		password: string;
	}): Promise<string> {
		const { orgId, email, password } = input;
		const passwordHash = await hashCredential(password);
		const ownerId = fixtureUuid(
			"universalLoginHandlers.failClosed.test.ts",
			testIndex++,
		);
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "Fail-Closed Test Org",
				loginId: email,
				email,
				passwordHash,
			});
			await tx.insert(users).values({
				id: ownerId,
				organizationId: orgId,
				fullName: "Владелец Fail-Closed",
				email,
				role: "owner",
				isActive: true,
				passwordHash,
			});
		});
		return ownerId;
	}

	async function seedClinicWithoutUsers(input: {
		orgId: string;
		email: string;
		password: string;
	}): Promise<void> {
		const { orgId, email, password } = input;
		const passwordHash = await hashCredential(password);
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "Fail-Closed Ownerless Org",
				loginId: email,
				email,
				passwordHash,
			});
		});
	}

	test("issueStaffSession failure on clinic login returns 503 without any token", async () => {
		const orgId = nextOrgId();
		const email = "fail_closed_clinic@example.com";
		const password = "password123";
		await seedClinicWithOwner({ orgId, email, password });

		const failingIssue = mock.fn(
			async () => await Promise.reject(new Error("session store down")),
		);

		app.route({
			method: "POST",
			url: "/api/auth/login-mock-fail",
			handler: async (request, reply) =>
				handleUniversalLogin(request, reply, {
					issueStaffSession: failingIssue as unknown as typeof issueStaffSession,
				}),
		});

		const response = await app.inject({
			method: "POST",
			url: "/api/auth/login-mock-fail",
			payload: { email, password },
		});

		assert.strictEqual(failingIssue.mock.callCount(), 1);
		assert.strictEqual(response.statusCode, 503);
		assert.strictEqual(response.headers["set-cookie"], undefined);
		const body = response.json();
		assert.strictEqual(body.staffToken, undefined);
		assert.strictEqual(body.clinicToken, undefined);
		assert.strictEqual(body.error, "SessionUnavailable");
	});

	test("clinic login without an active owner user does not issue a userId=orgId session", async () => {
		const orgId = nextOrgId();
		const email = "ownerless_clinic@example.com";
		const password = "password123";
		await seedClinicWithoutUsers({ orgId, email, password });

		const issueSpy = mock.fn((input: Parameters<typeof issueStaffSession>[0]) =>
			issueStaffSession(input),
		);

		app.route({
			method: "POST",
			url: "/api/auth/login-ownerless",
			handler: async (request, reply) =>
				handleUniversalLogin(request, reply, {
					issueStaffSession: issueSpy as unknown as typeof issueStaffSession,
				}),
		});

		const response = await app.inject({
			method: "POST",
			url: "/api/auth/login-ownerless",
			payload: { email, password },
		});

		assert.strictEqual(issueSpy.mock.callCount(), 0);
		assert.strictEqual(response.statusCode, 503);
		assert.strictEqual(response.headers["set-cookie"], undefined);
		const body = response.json();
		assert.strictEqual(body.staffToken, undefined);
		assert.strictEqual(body.clinicToken, undefined);
	});

	test("issueStaffSession failure on user email login returns 503 without any token", async () => {
		const orgId = nextOrgId();
		const email = "fail_closed_user@example.com";
		const password = "password123";
		await seedClinicWithOwner({ orgId, email, password });

		const failingIssue = mock.fn(
			async () => await Promise.reject(new Error("session store down")),
		);

		app.route({
			method: "POST",
			url: "/api/auth/login-user-fail",
			handler: async (request, reply) =>
				handleUniversalLogin(request, reply, {
					issueStaffSession: failingIssue as unknown as typeof issueStaffSession,
				}),
		});

		const response = await app.inject({
			method: "POST",
			url: "/api/auth/login-user-fail",
			payload: { email, password },
		});

		assert.strictEqual(failingIssue.mock.callCount(), 1);
		assert.strictEqual(response.statusCode, 503);
		assert.strictEqual(response.headers["set-cookie"], undefined);
		const body = response.json();
		assert.strictEqual(body.staffToken, undefined);
		assert.strictEqual(body.clinicToken, undefined);
	});

	test("happy path still issues a staff session when issuance succeeds", async () => {
		const orgId = nextOrgId();
		const email = "happy_path_clinic@example.com";
		const password = "password123";
		await seedClinicWithOwner({ orgId, email, password });

		const response = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: { email, password },
		});

		assert.strictEqual(response.statusCode, 200);
		const body = response.json();
		assert.ok(body.staffToken);
		assert.ok(body.clinicToken);
		assert.strictEqual(body.user.id !== orgId, true);
	});
});
