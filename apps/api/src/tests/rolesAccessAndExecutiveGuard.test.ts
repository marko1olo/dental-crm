import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { organizations, users } from "../db/schema/auth.js";
import { ROLE_PERMISSIONS } from "../security/permissionsModules/permissionMatrix.js";
import { requireExecutiveAccess } from "../routes/analytics/executiveAccessGuard.js";
import { registerRevenueAndDebtReportsRoutes } from "../routes/reports/revenueAndDebtReportsRoutes.js";
import { cacheHeadersPlugin, clearAllCache } from "../plugins/cacheHeaders.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

describe("API 12-role Permission Matrix & Executive Access Guard", () => {
	it("grants analytics.read to accountant and denies analytics.read for reception roles", () => {
		assert.ok(ROLE_PERMISSIONS.accountant);
		assert.ok(ROLE_PERMISSIONS.senior_admin);
		assert.ok(ROLE_PERMISSIONS.administrator);
		assert.ok(ROLE_PERMISSIONS.registrar);
		assert.ok(ROLE_PERMISSIONS.accountant.includes("analytics.read"));
		assert.ok(!ROLE_PERMISSIONS.senior_admin.includes("analytics.read"));
		assert.ok(!ROLE_PERMISSIONS.administrator.includes("analytics.read"));
		assert.ok(!ROLE_PERMISSIONS.registrar.includes("analytics.read"));
	});

	it("allows accountant and rejects reception roles with 403 in requireExecutiveAccess", async () => {
		const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
		const mutatedAuthSecret = !prevAuthSecret;
		const orgId = fixtureUuid("execGuardRoles", 1);
		const accountantId = fixtureUuid("execGuardRoles", 10);
		const receptionUsers = [
			{ role: "administrator", id: fixtureUuid("execGuardRoles", 20) },
			{ role: "senior_admin", id: fixtureUuid("execGuardRoles", 21) },
			{ role: "registrar", id: fixtureUuid("execGuardRoles", 22) },
		] as const;
		let app: ReturnType<typeof Fastify> | null = null;
		let dbTouched = false;

		try {
			if (!prevAuthSecret) {
				process.env.AUTH_TOKEN_SECRET = "test-only-synthetic-secret-32chars-min";
			}
			const secret = authTokenSecret();
			const clinicToken = signToken({ organizationId: orgId, kind: "clinic" }, secret);

			await purgeFixtureOrganizations([orgId]);
			dbTouched = true;
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Тест Матрицы Ролей",
					clinicMode: "small_clinic",
				});
				await tx.insert(users).values([
					{
						id: accountantId,
						organizationId: orgId,
						fullName: "Волкова Н. И.",
						role: "accountant",
						isActive: true,
					},
					...receptionUsers.map((u) => ({
						id: u.id,
						organizationId: orgId,
						fullName: `Смирнова А. П. (${u.role})`,
						role: u.role,
						isActive: true,
					})),
				]);
			});

			app = Fastify();
			app.get("/test-exec", async (request, reply) => {
				const ok = await requireExecutiveAccess(request, reply);
				if (!ok) return;
				return reply.send({ ok: true, organizationId: ok });
			});

			const accountantToken = (
				await issueStaffSession({
					organizationId: orgId,
					user: {
						id: accountantId,
						fullName: "Волкова Н. И.",
						role: "accountant",
					},
				})
			).staffToken;
			const accountantRes = await app.inject({
				method: "GET",
				url: "/test-exec",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: accountantToken,
				},
			});
			assert.equal(accountantRes.statusCode, 200, accountantRes.body);

			for (const receptionUser of receptionUsers) {
				const receptionToken = (
					await issueStaffSession({
						organizationId: orgId,
						user: {
							id: receptionUser.id,
							fullName: `Смирнова А. П. (${receptionUser.role})`,
							role: receptionUser.role,
						},
					})
				).staffToken;
				const deniedRes = await app.inject({
					method: "GET",
					url: "/test-exec",
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: receptionToken,
					},
				});
				assert.equal(
					deniedRes.statusCode,
					403,
					`Expected 403 for role ${receptionUser.role}, got ${deniedRes.statusCode}: ${deniedRes.body}`,
				);
			}
		} finally {
			invalidateStaffSessionCache(accountantId, orgId);
			for (const receptionUser of receptionUsers) {
				invalidateStaffSessionCache(receptionUser.id, orgId);
			}
			if (dbTouched) {
				await purgeFixtureOrganizations([orgId]);
			}
			if (app) {
				await app.close();
			}
			if (prevAuthSecret === undefined) {
				delete process.env.AUTH_TOKEN_SECRET;
			} else {
				process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
			}
			if (mutatedAuthSecret) {
				resetAuthSecretCacheForTests();
			}
		}
	});

	it("blocks admin and curator from executive financial reports (8n) while allowing doctor only in solo_doctor mode", async () => {
		const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
		const mutatedAuthSecret = !prevAuthSecret;
		const orgId = fixtureUuid("execGuardSolo", 1);
		const multiOrgId = fixtureUuid("execGuardMulti", 2);
		const adminUserId = fixtureUuid("execGuardSolo", 30);
		const curatorUserId = fixtureUuid("execGuardSolo", 31);
		const soloDoctorId = fixtureUuid("execGuardSolo", 40);
		const multiDoctorId = fixtureUuid("execGuardMulti", 41);
		let app: ReturnType<typeof Fastify> | null = null;
		let dbUp = true;

		try {
			if (!prevAuthSecret) {
				process.env.AUTH_TOKEN_SECRET = "test-only-synthetic-secret-32chars-min";
			}
			const secret = authTokenSecret();
			const clinicToken = signToken({ organizationId: orgId, kind: "clinic" }, secret);
			const multiClinicToken = signToken({ organizationId: multiOrgId, kind: "clinic" }, secret);

			app = Fastify();
			app.get("/test-exec", async (request, reply) => {
				const ok = await requireExecutiveAccess(request, reply);
				if (!ok) return;
				return reply.send({ ok: true, organizationId: ok });
			});
			await registerRevenueAndDebtReportsRoutes(app);

			try {
				await purgeFixtureOrganizations([orgId, multiOrgId]);
				await withFixtureTenant(orgId, async (tx) => {
					await tx.insert(organizations).values({
						id: orgId,
						name: "Соло Клиника Тест",
						clinicMode: "solo_doctor",
					});
					await tx.insert(users).values([
						{
							id: adminUserId,
							organizationId: orgId,
							fullName: "Тест Ограничения Прав (admin)",
							role: "admin",
							isActive: true,
						},
						{
							id: curatorUserId,
							organizationId: orgId,
							fullName: "Тест Ограничения Прав (curator)",
							role: "curator",
							isActive: true,
						},
						{
							id: soloDoctorId,
							organizationId: orgId,
							fullName: "Соло Врач И. И.",
							role: "doctor",
							isActive: true,
						},
					]);
				});
				await withFixtureTenant(multiOrgId, async (tx) => {
					await tx.insert(organizations).values({
						id: multiOrgId,
						name: "Сеть Клиник Тест",
						clinicMode: "small_clinic",
					});
					await tx.insert(users).values({
						id: multiDoctorId,
						organizationId: multiOrgId,
						fullName: "Врач Сети И. И.",
						role: "doctor",
						isActive: true,
					});
				});
			} catch (err) {
				if (!isDatabaseUnavailable(err)) throw err;
				dbUp = false;
			}

			assert.ok(dbUp, "PostgreSQL 18 недоступен для теста requireExecutiveAccess");
			for (const denied of [
				{ role: "admin", userId: adminUserId },
				{ role: "curator", userId: curatorUserId },
			] as const) {
				const token = (
					await issueStaffSession({
						organizationId: orgId,
						user: {
							id: denied.userId,
							fullName: `Тест Ограничения Прав (${denied.role})`,
							role: denied.role,
						},
					})
				).staffToken;
				for (const path of ["/api/reports/revenue", "/api/reports/receivables"]) {
					const res = await app.inject({
						method: "GET",
						url: path,
						headers: {
							[CLINIC_TOKEN_HEADER]: clinicToken,
							[STAFF_TOKEN_HEADER]: token,
						},
					});
					assert.equal(
						res.statusCode,
						403,
						`Expected 403 for ${denied.role} on ${path}, got ${res.statusCode}: ${res.body}`,
					);
				}
			}

			const soloDoctorToken = (
				await issueStaffSession({
					organizationId: orgId,
					user: {
						id: soloDoctorId,
						fullName: "Соло Врач И. И.",
						role: "doctor",
					},
				})
			).staffToken;
			const soloRes = await app.inject({
				method: "GET",
				url: "/test-exec",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: soloDoctorToken,
				},
			});
			assert.equal(
				soloRes.statusCode,
				200,
				`Expected 200 for doctor in solo_doctor clinicMode, got ${soloRes.statusCode}: ${soloRes.body}`,
			);

			const multiDoctorToken = (
				await issueStaffSession({
					organizationId: multiOrgId,
					user: {
						id: multiDoctorId,
						fullName: "Врач Сети И. И.",
						role: "doctor",
					},
				})
			).staffToken;
			const multiRes = await app.inject({
				method: "GET",
				url: "/test-exec",
				headers: {
					[CLINIC_TOKEN_HEADER]: multiClinicToken,
					[STAFF_TOKEN_HEADER]: multiDoctorToken,
				},
			});
			assert.equal(
				multiRes.statusCode,
				403,
				`Expected 403 for doctor in small_clinic clinicMode, got ${multiRes.statusCode}: ${multiRes.body}`,
			);
		} finally {
			invalidateStaffSessionCache(adminUserId, orgId);
			invalidateStaffSessionCache(curatorUserId, orgId);
			invalidateStaffSessionCache(soloDoctorId, orgId);
			invalidateStaffSessionCache(multiDoctorId, multiOrgId);
			if (dbUp) {
				await purgeFixtureOrganizations([orgId, multiOrgId]);
			}
			if (app) {
				await app.close();
			}
			if (prevAuthSecret === undefined) {
				delete process.env.AUTH_TOKEN_SECRET;
			} else {
				process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
			}
			if (mutatedAuthSecret) {
				resetAuthSecretCacheForTests();
			}
		}
	});

	it("isolates cacheHeadersPlugin ETag cache by user.role so owner never gets doctor cached entry", async () => {
		clearAllCache();
		const app = Fastify();
		app.addHook("onRequest", async (request) => {
			const role = request.headers["x-test-role"];
			if (typeof role === "string" && role.length > 0) {
				request.user = {
					id: "01900000-0000-7000-8000-000000000055",
					userId: "01900000-0000-7000-8000-000000000055",
					organizationId: "01900000-0000-7000-8000-000000000099",
					role,
				};
			}
		});
		await app.register(cacheHeadersPlugin);
		app.get("/api/nomenclature", async (request) => {
			return { role: request.user?.role ?? "anon" };
		});

		try {
			const docRes = await app.inject({
				method: "GET",
				url: "/api/nomenclature",
				headers: {
					"x-organization-id": "01900000-0000-7000-8000-000000000099",
					"x-test-role": "doctor",
				},
			});
			assert.equal(docRes.statusCode, 200);
			assert.deepEqual(docRes.json(), { role: "doctor" });
			const docEtag = docRes.headers.etag;
			assert.equal(typeof docEtag, "string");

			const ownerRes = await app.inject({
				method: "GET",
				url: "/api/nomenclature",
				headers: {
					"x-organization-id": "01900000-0000-7000-8000-000000000099",
					"x-test-role": "owner",
					"if-none-match": String(docEtag),
				},
			});
			assert.equal(ownerRes.statusCode, 200);
			assert.deepEqual(ownerRes.json(), { role: "owner" });
		} finally {
			clearAllCache();
			await app.close();
		}
	});
});
