/**
 * batch93RolesSsotCommit3A6G.test.ts
 *
 * Behavioral & integration tests for Roles SSOT Commit 3A:
 * - `ROLE_METADATA_REGISTRY` 1:1 parity with `ROLE_REGISTRY` (`title`, `shortTitle`, `category`).
 * - `normalizeStaffRole` / `normalizeStaffRoleStrict` / `normalizeStaffRoleToCanonical` fail-closed
 *   behavior: zero escalation of `admin`, `system_admin`, `chief`, `sanitary`, `superadmin`, or
 *   prototype keys to `owner`/`registrar`/`assistant`.
 * - `canViewManagementNotes` powered by `resolveRoleStrict`.
 * - `staffTasksEngine` collision elimination (`taskAssigneeRoleSchema` instead of colliding
 *   `staffRoleSchema` / `StaffRole`) and `STAFF_TASK_ROLE_LABELS_RU` parity with `ROLE_REGISTRY`.
 * - `pipelineStageHandler` (`resolveLabActorTypeForRole`, `resolveLabEventActor`,
 *   `handleUpdatePipelineStage` via Fastify inject) using SSOT `resolveRoleStrict` + `ROLE_REGISTRY`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
	GRANULAR_STAFF_ROLES,
	ROLE_METADATA_REGISTRY,
	ROLE_REGISTRY,
	STAFF_TASK_ROLE_LABELS_RU,
	canAccessFullPatientPii,
	canEditManagementNotes,
	canManageStaffAuthority,
	canSignMedicalRecords,
	canViewFinancialReports,
	canViewManagementNotes,
	generateUuidV7,
	hasPermission,
	normalizeStaffRole,
	normalizeStaffRoleStrict,
	normalizeStaffRoleToCanonical,
	staffRoleSchema,
	taskAssigneeRoleSchema,
} from "@dental/shared";
import {
	handleUpdatePipelineStage,
	resolveLabActorTypeForRole,
	resolveLabEventActor,
} from "../../routes/lab/pipelineModules/pipelineStageHandler.js";

function parseJsonRecord(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	assert.equal(typeof parsed, "object");
	assert.notEqual(parsed, null);
	assert.equal(Array.isArray(parsed), false);
	return Object.fromEntries(Object.entries(parsed));
}

describe("Batch93 — Roles SSOT Commit 3A (shared + lab pipeline)", () => {
	it("derives ROLE_METADATA_REGISTRY title, shortTitle, and category directly from ROLE_REGISTRY", () => {
		for (const role of GRANULAR_STAFF_ROLES) {
			const meta = ROLE_METADATA_REGISTRY[role];
			const canonical = ROLE_REGISTRY[role];
			assert.equal(meta.title, canonical.labelRu, `title mismatch for ${role}`);
			assert.equal(meta.shortTitle, canonical.shortLabelRu, `shortTitle mismatch for ${role}`);
			assert.equal(meta.category, canonical.category, `category mismatch for ${role}`);
			assert.ok(meta.description.trim().length > 0, `empty description for ${role}`);
		}
	});

	it("fails closed in normalizeStaffRoleStrict / normalizeStaffRole without escalating admin or legacy junk", () => {
		const mustBeNull = [
			"admin",
			"ADMIN",
			"  admin  ",
			"system_admin",
			"superadmin",
			"chief",
			"sanitary",
			"unknown_role",
			"",
			"   ",
			null,
			undefined,
			"__proto__",
			"constructor",
			"toString",
		] as const;

		for (const bad of mustBeNull) {
			assert.equal(normalizeStaffRoleStrict(bad), null, `strict expected null for ${String(bad)}`);
			assert.equal(normalizeStaffRole(bad), null, `normalize expected null for ${String(bad)}`);
		}

		// No hidden escalation to owner/P&L/medical signing/PII/authority for admin or unknown
		for (const restricted of ["admin", "system_admin", "superadmin", "unknown_role", ""] as const) {
			assert.equal(canViewFinancialReports(restricted), false, `PnL leak for ${restricted}`);
			assert.equal(canSignMedicalRecords(restricted), false, `signing leak for ${restricted}`);
			assert.equal(canAccessFullPatientPii(restricted), false, `PII leak for ${restricted}`);
			assert.equal(canManageStaffAuthority(restricted), false, `authority leak for ${restricted}`);
			assert.equal(hasPermission(restricted, "schedule.manage", "read"), false, `schedule leak for ${restricted}`);
		}

		// Valid SSOT aliases resolve accurately, including radiologist/dentist/reception/bookkeeper
		assert.equal(normalizeStaffRoleStrict("director"), "owner");
		assert.equal(normalizeStaffRoleStrict("chief_doctor"), "head_doctor");
		assert.equal(normalizeStaffRoleStrict("chief_medical_officer"), "head_doctor");
		assert.equal(normalizeStaffRoleStrict("dentist"), "doctor");
		assert.equal(normalizeStaffRoleStrict("radiologist"), "doctor");
		assert.equal(normalizeStaffRoleStrict("implantologist"), "doctor");
		assert.equal(normalizeStaffRoleStrict("nurse"), "senior_nurse");
		assert.equal(normalizeStaffRoleStrict("head_nurse"), "senior_nurse");
		assert.equal(normalizeStaffRoleStrict("reception"), "registrar");
		assert.equal(normalizeStaffRoleStrict("admin_reception"), "registrar");
		assert.equal(normalizeStaffRoleStrict("bookkeeper"), "accountant");
		assert.equal(normalizeStaffRoleStrict("network_callcenter"), "call_center_operator");
		assert.equal(normalizeStaffRoleStrict("lab_technician"), "dental_technician");
		assert.equal(normalizeStaffRoleStrict("ztl"), "dental_technician");
		// Non-escalating compatibility bridges
		assert.equal(normalizeStaffRoleStrict("manager"), "senior_admin");
		assert.equal(normalizeStaffRoleStrict("administrator"), "registrar");
	});

	it("fails closed in normalizeStaffRoleToCanonical without escalating admin/chief/sanitary", () => {
		for (const bad of [
			"admin",
			"ADMIN",
			"system_admin",
			"chief",
			"sanitary",
			"superadmin",
			"unknown_hacker_role",
			"",
			"   ",
			null,
			undefined,
			"__proto__",
			"constructor",
		] as const) {
			assert.equal(
				normalizeStaffRoleToCanonical(bad),
				"unknown",
				`canonical expected unknown for ${String(bad)}`,
			);
		}

		assert.equal(normalizeStaffRoleToCanonical("owner"), "owner");
		assert.equal(normalizeStaffRoleToCanonical("director"), "owner");
		assert.equal(normalizeStaffRoleToCanonical("head_doctor"), "doctor");
		assert.equal(normalizeStaffRoleToCanonical("radiologist"), "doctor");
		assert.equal(normalizeStaffRoleToCanonical("senior_admin"), "administrator");
		assert.equal(normalizeStaffRoleToCanonical("administrator"), "administrator");
		assert.equal(normalizeStaffRoleToCanonical("network_callcenter"), "administrator");
		assert.equal(normalizeStaffRoleToCanonical("senior_nurse"), "assistant");
		assert.equal(normalizeStaffRoleToCanonical("lab_technician"), "assistant");
		assert.equal(normalizeStaffRoleToCanonical("manager"), "manager");
		assert.equal(normalizeStaffRoleToCanonical("bookkeeper"), "manager");
		assert.equal(normalizeStaffRoleToCanonical("marketer"), "manager");
		assert.equal(normalizeStaffRoleToCanonical("curator"), "curator");
		assert.equal(normalizeStaffRoleToCanonical("coordinator"), "curator");
	});

	it("enforces SSOT resolveRoleStrict in canViewManagementNotes and canEditManagementNotes", () => {
		for (const allowed of [
			"owner",
			"  OWNER  ",
			"director",
			"head_doctor",
			"chief_doctor",
			"chief_medical_officer",
		]) {
			assert.equal(canViewManagementNotes(allowed), true, `view should allow ${allowed}`);
			assert.equal(canEditManagementNotes(allowed), true, `edit should allow ${allowed}`);
		}

		for (const denied of [
			"admin",
			"system_admin",
			"doctor",
			"senior_admin",
			"manager",
			"accountant",
			"superadmin",
			"chief",
			"unknown",
			"",
			null,
			undefined,
			"__proto__",
		]) {
			assert.equal(canViewManagementNotes(denied), false, `view must deny ${String(denied)}`);
			assert.equal(canEditManagementNotes(denied), false, `edit must deny ${String(denied)}`);
		}
	});

	it("exposes unified 16-role staffRoleSchema alongside separate 7-role taskAssigneeRoleSchema and aligned labels", () => {
		assert.equal(staffRoleSchema.options.length, 16);
		assert.deepEqual(taskAssigneeRoleSchema.options, [
			"doctor",
			"administrator",
			"assistant",
			"nurse",
			"coordinator",
			"technician",
			"management",
		]);
		assert.equal(STAFF_TASK_ROLE_LABELS_RU.doctor, ROLE_REGISTRY.doctor.labelRu);
		assert.equal(STAFF_TASK_ROLE_LABELS_RU.assistant, ROLE_REGISTRY.assistant.labelRu);
		assert.equal(STAFF_TASK_ROLE_LABELS_RU.nurse, "Медицинская сестра");
		assert.equal(STAFF_TASK_ROLE_LABELS_RU.admin, "Администратор");
		assert.equal(STAFF_TASK_ROLE_LABELS_RU.all, "Любой сотрудник");
	});

	it("maps lab actor types honestly via resolveRoleStrict without misattributing admin as clinic_doctor", () => {
		assert.equal(resolveLabActorTypeForRole("admin"), "clinic_staff");
		assert.equal(resolveLabActorTypeForRole("system_admin"), "clinic_staff");
		assert.equal(resolveLabActorTypeForRole("superadmin"), "clinic_staff");
		assert.equal(resolveLabActorTypeForRole("unknown"), "clinic_staff");
		assert.equal(resolveLabActorTypeForRole(""), "clinic_staff");
		assert.equal(resolveLabActorTypeForRole(null), "clinic_staff");
		assert.equal(resolveLabActorTypeForRole(undefined), "clinic_staff");
		assert.equal(resolveLabActorTypeForRole("__proto__"), "clinic_staff");

		assert.equal(resolveLabActorTypeForRole("owner"), "clinic_doctor");
		assert.equal(resolveLabActorTypeForRole("director"), "clinic_doctor");
		assert.equal(resolveLabActorTypeForRole("head_doctor"), "clinic_doctor");
		assert.equal(resolveLabActorTypeForRole("doctor"), "clinic_doctor");
		assert.equal(resolveLabActorTypeForRole("radiologist"), "clinic_doctor");
		assert.equal(resolveLabActorTypeForRole("orthopedist"), "clinic_doctor");

		assert.equal(resolveLabActorTypeForRole("assistant"), "clinic_assistant");
		assert.equal(resolveLabActorTypeForRole("senior_nurse"), "clinic_assistant");
		assert.equal(resolveLabActorTypeForRole("nurse"), "clinic_assistant");
		assert.equal(resolveLabActorTypeForRole("head_nurse"), "clinic_assistant");

		assert.equal(resolveLabActorTypeForRole("dental_technician"), "dental_technician");
		assert.equal(resolveLabActorTypeForRole("lab_technician"), "dental_technician");
		assert.equal(resolveLabActorTypeForRole("ztl"), "dental_technician");
	});

	it("uses ROLE_REGISTRY.labelRu and fail-closed fallback in resolveLabEventActor", async () => {
		const dummyTx = Object.freeze({});
		const orgId = generateUuidV7();
		const callResolve = async (user: Record<string, unknown>) =>
			Reflect.apply(resolveLabEventActor, undefined, [{ headers: {}, user }, dummyTx, orgId]);

		const doctorActor = await callResolve({ role: "radiologist" });
		assert.equal(doctorActor.actorType, "clinic_doctor");
		assert.equal(doctorActor.actorName, ROLE_REGISTRY.doctor.labelRu);

		const adminActor = await callResolve({ role: "admin" });
		assert.equal(adminActor.actorType, "clinic_staff");
		assert.equal(adminActor.actorName, ROLE_REGISTRY.admin.labelRu);

		const unknownActor = await callResolve({ role: "not_a_real_role" });
		assert.equal(unknownActor.actorType, "clinic_staff");
		assert.equal(unknownActor.actorName, "Кабинет клиники");

		const namedActor = await callResolve({ role: "doctor", fullName: "Тестовый Врач" });
		assert.equal(namedActor.actorType, "clinic_doctor");
		assert.equal(namedActor.actorName, "Тестовый Врач");
	});

	it("rejects unknown, superadmin, and bare admin roles with 403 in handleUpdatePipelineStage", async () => {
		const app = Fastify({ logger: false });
		const orgId = generateUuidV7();

		app.addHook("preHandler", async (request) => {
			const injectedRole = request.headers["x-test-role"];
			if (typeof injectedRole === "string") {
				request.user = { role: injectedRole };
			}
		});
		app.post("/api/test/lab-stage/:id", async (request, reply) =>
			handleUpdatePipelineStage(request, reply, { organizationId: orgId }),
		);
		await app.ready();

		try {
			for (const deniedRole of ["unknown", "superadmin", "admin", "marketer", "registrar"]) {
				const res = await app.inject({
					method: "POST",
					url: `/api/test/lab-stage/${generateUuidV7()}`,
					headers: {
						"x-test-role": deniedRole,
						"idempotency-key": generateUuidV7(),
					},
					payload: { stage: "cad_modeling" },
				});
				assert.equal(res.statusCode, 403, `Expected 403 for role=${deniedRole}, got ${res.statusCode}: ${res.body}`);
				const body = parseJsonRecord(res.body);
				assert.equal(body.error, "PermissionDenied");
			}

			// Positive RBAC control: doctor passes RBAC and hits UUID validation (400), never 403
			const doctorRes = await app.inject({
				method: "POST",
				url: "/api/test/lab-stage/not-a-uuid",
				headers: {
					"x-test-role": "doctor",
					"idempotency-key": generateUuidV7(),
				},
				payload: { stage: "cad_modeling" },
			});
			assert.equal(doctorRes.statusCode, 400, doctorRes.body);
			const doctorBody = parseJsonRecord(doctorRes.body);
			assert.equal(doctorBody.error, "ValidationError");
		} finally {
			await app.close();
		}
	});
});
