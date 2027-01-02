import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { defineTenantMutation } from "../core/routeFactories.js";
import { organizations, users } from "../db/schema.js";
import { authTokenSecret } from "../security/authSecret.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import {
	PERMISSIONS,
	ROLES_IN_MATRIX,
	ROLE_PERMISSIONS,
	enforcePermissionWhenStaffKnown,
	invalidateRoleMatrixCache,
	permissionsForRole,
	roleHasPermission,
	roleHasPermissionWithOverrides,
} from "../security/permissions.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid, withFixtureTenant } from "./support/fixtureOrganizations.js";

const FIXTURE = "permissionsRbacAdminClinical";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const USER_ID = fixtureUuid(FIXTURE, 10);
const ADMIN_BARE_ID = fixtureUuid(FIXTURE, 11);
const ADMIN_CLINICAL_ID = fixtureUuid(FIXTURE, 12);
const ADMIN_ASSISTANT_ID = fixtureUuid(FIXTURE, 13);
const ADMIN_SESSION_BARE = fixtureUuid(FIXTURE, 21);
const ADMIN_SESSION_CLINICAL = fixtureUuid(FIXTURE, 22);
const ADMIN_SESSION_ASSISTANT = fixtureUuid(FIXTURE, 23);

describe("RBAC 12-Role Permission Matrix & Runtime .own Guard (6Г)", () => {
	it("covers all 12 canonical staff roles with explicit permissions and keeps owner omnipotent", () => {
		assert.equal(ROLES_IN_MATRIX.length >= 12, true, "Matrix must cover >=12 clinic roles");
		for (const role of ROLES_IN_MATRIX) {
			const perms = permissionsForRole(role);
			assert.ok(perms.length > 0, `Role ${role} must have defined permissions`);
		}
		for (const perm of PERMISSIONS) {
			assert.equal(roleHasPermission("owner", perm), true, `Owner must hold ${perm}`);
			assert.equal(
				roleHasPermissionWithOverrides("owner", perm, { owner: { [perm]: "none" } }),
				true,
				"Owner remains immune to restrictive roleMatrixOverrides",
			);
		}
	});

	it("withholds analytics.read (P&L) from admin by default while keeping schedule/patients access", () => {
		const adminPerms = ROLE_PERMISSIONS.admin ?? [];
		assert.equal(adminPerms.includes("analytics.read"), false, "admin must NOT have analytics.read by default");
		assert.equal(roleHasPermission("admin", "analytics.read"), false);
		assert.equal(roleHasPermission("administrator", "analytics.read"), false);
		assert.equal(roleHasPermission("registrar", "analytics.read"), false);
		assert.equal(roleHasPermission("admin", "schedule.write"), true);
		assert.equal(roleHasPermission("admin", "patients.write"), true);
	});

	it("resolves aliases and isolates payroll.read.own from full clinic payroll.read", () => {
		assert.equal(roleHasPermission("doctor", "payroll.read.own"), true);
		assert.equal(roleHasPermission("doctor", "payroll.read"), false);
		assert.equal(roleHasPermission("accountant", "payroll.read"), true);
		assert.equal(roleHasPermission("assistant", "schedule.write"), false);
		assert.equal(permissionsForRole("unknown_role_xyz").length, 0);
	});

	it("isolates system.secrets.read/write and system.it_admin across roles and respects explicit false override", () => {
		for (const denied of ["doctor", "registrar", "admin", "accountant", "senior_admin"]) {
			assert.equal(roleHasPermission(denied, "system.secrets.write"), false, `${denied} must not write secrets`);
			assert.equal(roleHasPermission(denied, "system.secrets.read"), false, `${denied} must not read secrets`);
			assert.equal(roleHasPermission(denied, "system.it_admin"), false, `${denied} must not hold system.it_admin`);
		}
		assert.equal(roleHasPermission("owner", "system.secrets.write"), true);
		assert.equal(roleHasPermission("director", "system.secrets.write"), true);
		assert.equal(roleHasPermission("system_admin", "system.secrets.write"), true);
		assert.equal(roleHasPermission("system_admin", "system.secrets.read"), true);
		assert.equal(roleHasPermission("system_admin", "system.it_admin"), true);
		assert.equal(roleHasPermission("head_doctor", "system.it_admin"), true);
		assert.equal(roleHasPermission("head_doctor", "system.secrets.write"), false);

		// Explicit false / "none" override must defeat default allow for non-owner roles
		assert.equal(
			roleHasPermissionWithOverrides("system_admin", "system.secrets.write", {
				system_admin: { "system.secrets.write": false },
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("head_doctor", "system.it_admin", {
				head_doctor: { "system.it_admin": "none" },
			}),
			false,
		);
	});

	it("runtime route guard blocks unauthenticated or clinic-token-only requests on .own routes even with bypass flag", async () => {
		const prevBypass = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = "test";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";

		const app = Fastify();
		app.get("/api/test/enforce-own", async (request, reply) => {
			if (!enforcePermissionWhenStaffKnown(request, reply, "payroll.read.own")) {
				return;
			}
			return reply.send({ ok: true });
		});

		try {
			const secret = authTokenSecret();
			const clinicToken = signToken({ role: "clinic", organizationId: ORG_ID }, secret);
			const doctorToken = signToken({ role: "doctor", organizationId: ORG_ID, userId: USER_ID }, secret);
			const registrarToken = signToken({ role: "registrar", organizationId: ORG_ID, userId: USER_ID }, secret);

			// 1. Clinic token WITHOUT staff token must be rejected 401 (never treated as staff on .own)
			const resClinicOnly = await app.inject({
				method: "GET",
				url: "/api/test/enforce-own",
				headers: { "x-dente-clinic-token": clinicToken },
			});
			assert.equal(resClinicOnly.statusCode, 401);

			// 2. Registrar lacks payroll.read.own -> 403 PermissionDenied
			const resRegistrar = await app.inject({
				method: "GET",
				url: "/api/test/enforce-own",
				headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": registrarToken },
			});
			assert.equal(resRegistrar.statusCode, 403);

			// 3. Doctor holds payroll.read.own -> 200 OK
			const resDoctor = await app.inject({
				method: "GET",
				url: "/api/test/enforce-own",
				headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": doctorToken },
			});
			assert.equal(resDoctor.statusCode, 200);
		} finally {
			await app.close();
			if (prevBypass === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
			else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = prevBypass;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	it("aligns admin_clinical with clinical.write/egisz.submit while strictly denying bare/non-doctor admin", () => {
		// Bare admin must be denied even without context or with permissive roleMatrixOverrides
		assert.equal(roleHasPermissionWithOverrides("admin", "clinical.write", null), false);
		assert.equal(roleHasPermissionWithOverrides("admin", "egisz.submit", null), false);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", {
				admin: { "clinical.write": true },
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "egisz.submit", {
				admin: { "egisz.submit": true },
			}),
			false,
		);

		// Non-medical flag, assistant role, spoofed admin/owner clinicalRole, non-doctor specialty must stay blocked
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: false,
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "egisz.submit", null, {
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: false,
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				clinicalRole: "assistant",
				canSignMedicalRecords: false,
				isMedicalWorker: true,
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "egisz.submit", null, {
				clinicalRole: "assistant",
				canSignMedicalRecords: false,
				isMedicalWorker: true,
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				clinicalRole: "admin",
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				clinicalRole: "owner",
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				isMedicalWorker: true,
				canSignMedicalRecords: false,
			}),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				specialties: ["reception"],
			}),
			false,
		);

		// Doctor-qualified admin matches rbacMatrix doctor rights and respects explicit deny overrides
		const doctorAdminCtx = {
			clinicalRole: "doctor",
			canSignMedicalRecords: true,
			isMedicalWorker: true,
		};
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, doctorAdminCtx),
			true,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "egisz.submit", null, doctorAdminCtx),
			true,
		);
		assert.equal(
			roleHasPermissionWithOverrides(
				"admin",
				"clinical.write",
				{ admin: { "clinical.write": false } },
				doctorAdminCtx,
			),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides(
				"admin",
				"egisz.submit",
				{ admin: { "egisz.submit": false } },
				doctorAdminCtx,
			),
			false,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				clinicalRole: "doctor",
			}),
			true,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "egisz.submit", null, {
				canSignMedicalRecords: true,
			}),
			true,
		);
		assert.equal(
			roleHasPermissionWithOverrides("admin", "clinical.write", null, {
				specialties: ["orthopedist"],
			}),
			true,
		);
	});

	it("cold-cache enforcePermissionWhenStaffKnown blocks bare/assistant admin and allows admin_clinical", async () => {
		invalidateRoleMatrixCache(ORG_ID);
		const app = Fastify();
		app.post("/api/test/enforce-clinical-write", async (request, reply) => {
			if (!enforcePermissionWhenStaffKnown(request, reply, "clinical.write")) {
				return;
			}
			return reply.send({ ok: true });
		});

		try {
			const secret = authTokenSecret();
			const clinicToken = signToken({ role: "clinic", organizationId: ORG_ID }, secret);
			const bareAdminToken = signToken({ role: "admin", organizationId: ORG_ID, userId: ADMIN_BARE_ID }, secret);
			const assistantAdminToken = signToken(
				{
					role: "admin",
					organizationId: ORG_ID,
					userId: ADMIN_ASSISTANT_ID,
					clinicalRole: "assistant",
					canSignMedicalRecords: false,
					isMedicalWorker: true,
				},
				secret,
			);
			const clinicalAdminToken = signToken(
				{
					role: "admin",
					organizationId: ORG_ID,
					userId: ADMIN_CLINICAL_ID,
					clinicalRole: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
				secret,
			);

			assert.equal(
				(
					await app.inject({
						method: "POST",
						url: "/api/test/enforce-clinical-write",
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": bareAdminToken },
					})
				).statusCode,
				403,
			);
			assert.equal(
				(
					await app.inject({
						method: "POST",
						url: "/api/test/enforce-clinical-write",
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": assistantAdminToken },
					})
				).statusCode,
				403,
			);
			assert.equal(
				(
					await app.inject({
						method: "POST",
						url: "/api/test/enforce-clinical-write",
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": clinicalAdminToken },
					})
				).statusCode,
				200,
			);
		} finally {
			await app.close();
		}
	});
});

describe("RBAC admin_clinical on defineTenantMutation (PG18)", () => {
	const app = Fastify({ logger: false });
	let clinicToken = "";
	let bareAdminToken = "";
	let assistantAdminToken = "";
	let clinicalAdminToken = "";

	before(async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "RBAC Admin Clinical Test Clinic" })
				.onConflictDoNothing();
			for (const [id, email, fullName, _clinicalRole, canSign, isMed, sessionId] of [
				[ADMIN_BARE_ID, "bare-admin@rbac.local", "Админ без клинической роли", null, false, false, ADMIN_SESSION_BARE],
				[ADMIN_ASSISTANT_ID, "assistant-admin@rbac.local", "Админ-ассистент", "assistant", false, true, ADMIN_SESSION_ASSISTANT],
				[ADMIN_CLINICAL_ID, "clinical-admin@rbac.local", "Админ-врач", "doctor", true, true, ADMIN_SESSION_CLINICAL],
			] as const) {
				await tx
					.insert(users)
					.values({
						id,
						organizationId: ORG_ID,
						email,
						fullName,
						passwordHash: "synthetic-hash",
						role: "admin",
						canSignMedicalRecords: canSign,
						isMedicalWorker: isMed,
						isActive: true,
						currentSessionId: sessionId,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: ORG_ID,
							role: "admin",
							canSignMedicalRecords: canSign,
							isMedicalWorker: isMed,
							isActive: true,
							currentSessionId: sessionId,
						},
					});
			}
		});
		invalidateStaffSessionCache(ADMIN_BARE_ID, ORG_ID);
		invalidateStaffSessionCache(ADMIN_ASSISTANT_ID, ORG_ID);
		invalidateStaffSessionCache(ADMIN_CLINICAL_ID, ORG_ID);
		invalidateRoleMatrixCache(ORG_ID);

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		bareAdminToken = signToken(
			{ organizationId: ORG_ID, userId: ADMIN_BARE_ID, role: "admin", sessionId: ADMIN_SESSION_BARE },
			secret,
			3600,
		);
		assistantAdminToken = signToken(
			{
				organizationId: ORG_ID,
				userId: ADMIN_ASSISTANT_ID,
				role: "admin",
				clinicalRole: "assistant",
				canSignMedicalRecords: false,
				isMedicalWorker: true,
				sessionId: ADMIN_SESSION_ASSISTANT,
			},
			secret,
			3600,
		);
		clinicalAdminToken = signToken(
			{
				organizationId: ORG_ID,
				userId: ADMIN_CLINICAL_ID,
				role: "admin",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: ADMIN_SESSION_CLINICAL,
			},
			secret,
			3600,
		);

		defineTenantMutation(app, {
			method: "POST",
			path: "/api/test/rbac-clinical-write",
			permission: "clinical.write",
			authOptions: { allowClinicTokenWithoutStaff: false },
			idempotency: "optional_header",
			handler: async ({ principal }) => ({ ok: true, role: principal.role }),
		});
		defineTenantMutation(app, {
			method: "POST",
			path: "/api/test/rbac-egisz-submit",
			permission: "egisz.submit",
			authOptions: { allowClinicTokenWithoutStaff: false },
			idempotency: "optional_header",
			handler: async ({ principal }) => ({ ok: true, role: principal.role }),
		});
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_BARE_ID, ORG_ID);
		invalidateStaffSessionCache(ADMIN_ASSISTANT_ID, ORG_ID);
		invalidateStaffSessionCache(ADMIN_CLINICAL_ID, ORG_ID);
		invalidateRoleMatrixCache(ORG_ID);
		await app.close();
	});

	it("returns 403 for bare admin and assistant admin, 200 for doctor-qualified admin on clinical.write and egisz.submit", async () => {
		for (const url of ["/api/test/rbac-clinical-write", "/api/test/rbac-egisz-submit"]) {
			assert.equal(
				(
					await app.inject({
						method: "POST",
						url,
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": bareAdminToken },
					})
				).statusCode,
				403,
				`bare admin must get 403 on ${url}`,
			);
			assert.equal(
				(
					await app.inject({
						method: "POST",
						url,
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": assistantAdminToken },
					})
				).statusCode,
				403,
				`assistant admin must get 403 on ${url}`,
			);
			assert.equal(
				(
					await app.inject({
						method: "POST",
						url,
						headers: { "x-dente-clinic-token": clinicToken, "x-dente-staff-token": clinicalAdminToken },
					})
				).statusCode,
				200,
				`doctor-qualified admin must get 200 on ${url}`,
			);
		}
	});
});
