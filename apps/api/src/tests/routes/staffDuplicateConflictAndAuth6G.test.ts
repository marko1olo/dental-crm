/**
 * apps/api/src/tests/routes/staffDuplicateConflictAndAuth6G.test.ts
 *
 * 6G Behavioral SUT Tests (real PG18, 100% idempotent across repeated runs):
 * - POST /api/settings/staff returns 409 Conflict (StaffDuplicate) with Russian message
 *   on duplicate email (case-insensitive), phone (last-10-digits normalized), and SNILS
 *   (formatted vs digits-only, valid mod-101 checksums), instead of 500 Internal Server Error.
 * - Non-duplicate staff member after 409 rejections succeeds with 201 (TX/savepoint clean).
 * - Tenant isolation: another organization can create a staff member with the same email/phone/snils (201).
 * - Auth integrity: revoked/unknown staff session still gets 401 invalid_session.
 * - createStaffMemberInDb directly throws StaffDuplicateConflictError (statusCode=409, code="StaffDuplicate").
 *
 * Note on idempotency: audit_events is append-only (FK audit_events_actor_user_id_users_id_fk
 * blocks DELETE on OWNER_A_ID / OWNER_B_ID once STAFF_CREATED / staff_session_revoked rows exist).
 * Therefore each run uses unique per-run email/phone/mod-101 SNILS values while keeping fixed
 * fixtureUuid organizations, and cleans non-owner test users in after().
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { formatSnils, isValidSnils } from "@dental/shared";
import { and, eq, ne, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations, users } from "../../db/schema.js";
import {
	createStaffMemberInDb,
	StaffDuplicateConflictError,
} from "../../db/settingsQuery.js";
import { registerSettingsRoutes } from "../../routes/settings/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	issueStaffSession,
	revokeStaffSession,
} from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "staffDuplicateConflictAndAuth6G";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const OWNER_A_ID = fixtureUuid(NS, 10);
const OWNER_B_ID = fixtureUuid(NS, 11);

/**
 * Generates a valid 11-digit SNILS (PFR mod-101 checksum, number > 001-001-998).
 */
function buildValidSnils(number9: number): { digits: string; formatted: string } {
	const clamped = 2_000_000 + (Math.abs(Math.trunc(number9)) % 990_000_000);
	const base9 = String(clamped).padStart(9, "0");
	let sum = 0;
	for (let i = 0; i < 9; i += 1) {
		sum += Number.parseInt(base9.charAt(i), 10) * (9 - i);
	}
	let checksum: number;
	if (sum < 100) checksum = sum;
	else if (sum === 100 || sum === 101) checksum = 0;
	else {
		const remainder = sum % 101;
		checksum = remainder === 100 || remainder === 101 ? 0 : remainder;
	}
	const digits = `${base9}${String(checksum).padStart(2, "0")}`;
	assert.equal(isValidSnils(digits), true, `Generated SNILS must pass mod-101 check: ${digits}`);
	return { digits, formatted: formatSnils(digits) };
}

function formatRuPhone10(tail10: number): { formatted: string; eightFormat: string } {
	const digits10 = `9${String(Math.abs(Math.trunc(tail10)) % 1_000_000_000).padStart(9, "0")}`;
	return {
		formatted: `+7 (${digits10.slice(0, 3)}) ${digits10.slice(3, 6)}-${digits10.slice(6, 8)}-${digits10.slice(8, 10)}`,
		eightFormat: `8${digits10}`,
	};
}

async function cleanupNonOwnerUsers(orgId: string, ownerId: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx.execute(sql`SAVEPOINT cleanup_non_owner_users`);
		try {
			await tx
				.delete(users)
				.where(and(eq(users.organizationId, orgId), ne(users.id, ownerId)));
			await tx.execute(sql`RELEASE SAVEPOINT cleanup_non_owner_users`);
		} catch (err: unknown) {
			await tx.execute(sql`ROLLBACK TO SAVEPOINT cleanup_non_owner_users`);
			await tx.execute(sql`RELEASE SAVEPOINT cleanup_non_owner_users`);
			const msg = err instanceof Error ? err.message : String(err);
			// Only tolerate FK restrictions from append-only tables on previously created staff.
			if (!msg.includes("audit_events")) {
				throw err;
			}
		}
	});
}

describe("POST /api/settings/staff — duplicate 409 Conflict & auth integrity (6G, PG18)", () => {
	const runTag = crypto.randomBytes(4).toString("hex");
	const baseSeed = crypto.randomInt(10_000_000, 800_000_000);
	const phoneSeed = crypto.randomInt(10_000_000, 899_000_000);

	const baseEmail = `doctor.dup6g.${runTag}@clinic.local`;
	const dupPhoneEmail = `dup-phone-${runTag}@clinic.local`;
	const dupSnilsEmail = `dup-snils-${runTag}@clinic.local`;
	const uniqueEmail = `petrova.unique6g.${runTag}@clinic.local`;
	const archivedEmail = `archived.rehire6g.${runTag}@clinic.local`;
	const archivedAltEmail = `archived.alt6g.${runTag}@clinic.local`;
	const archivedAltEmail2 = `archived.alt26g.${runTag}@clinic.local`;
	const afterArchivedEmail = `after.archived6g.${runTag}@clinic.local`;
	const afterRevokeEmail = `after-revoke-${runTag}@clinic.local`;

	const basePhone = formatRuPhone10(phoneSeed);
	const altPhone1 = formatRuPhone10(phoneSeed + 1);
	const altPhone2 = formatRuPhone10(phoneSeed + 2);
	const altPhone3 = formatRuPhone10(phoneSeed + 3);
	const archivedPhone = formatRuPhone10(phoneSeed + 4);
	const altPhone4 = formatRuPhone10(phoneSeed + 5);
	const altPhone5 = formatRuPhone10(phoneSeed + 6);
	const altPhone6 = formatRuPhone10(phoneSeed + 7);

	const baseSnils = buildValidSnils(baseSeed);
	const altSnils1 = buildValidSnils(baseSeed + 1);
	const altSnils2 = buildValidSnils(baseSeed + 2);
	const altSnils3 = buildValidSnils(baseSeed + 3);
	const archivedSnils = buildValidSnils(baseSeed + 4);
	const altSnils4 = buildValidSnils(baseSeed + 5);
	const altSnils5 = buildValidSnils(baseSeed + 6);
	const altSnils6 = buildValidSnils(baseSeed + 7);

	let ownerAHeaders: Record<string, string> = {};
	let ownerBHeaders: Record<string, string> = {};
	let ownerASessionId = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await cleanupNonOwnerUsers(ORG_A_ID, OWNER_A_ID);
		await cleanupNonOwnerUsers(ORG_B_ID, OWNER_B_ID);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: "Клиника Дубликаты А",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец А",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});
		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "Клиника Дубликаты Б",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец Б",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		const sessionA = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_A_ID,
				user: { id: OWNER_A_ID, fullName: "Владелец А", role: "owner" },
				tx,
			}),
		);
		ownerASessionId = sessionA.sessionId;
		ownerAHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A_ID }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionA.staffToken,
		};

		const sessionB = await withTenantWriteCtx(ORG_B_ID, (tx) =>
			issueStaffSession({
				organizationId: ORG_B_ID,
				user: { id: OWNER_B_ID, fullName: "Владелец Б", role: "owner" },
				tx,
			}),
		);
		ownerBHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B_ID }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionB.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache();
		await cleanupNonOwnerUsers(ORG_A_ID, OWNER_A_ID);
		await cleanupNonOwnerUsers(ORG_B_ID, OWNER_B_ID);
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("creates initial member (201), returns 409 on duplicate email/phone/snils, allows unique member (201) & cross-tenant duplicate (201)", async () => {
		const app = createTenantTestApp();
		await registerSettingsRoutes(app);
		try {
			const createFirst = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: `Смирнов Алексей Петрович (${runTag})`,
					role: "doctor",
					specialties: ["therapist"],
					email: baseEmail,
					phone: basePhone.formatted,
					snils: baseSnils.formatted,
				},
			});
			assert.equal(createFirst.statusCode, 201, createFirst.body);

			// 1. Duplicate email (case-insensitive) -> 409
			const dupEmail = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: "Врач Почта Дубль",
					role: "doctor",
					specialties: ["therapist"],
					email: baseEmail.toUpperCase(),
					phone: altPhone1.formatted,
					snils: altSnils1.formatted,
				},
			});
			assert.equal(dupEmail.statusCode, 409, dupEmail.body);
			const dupEmailJson = dupEmail.json<{
				error?: string;
				field?: string;
				isArchived?: boolean;
				archivedStaffId?: string;
				message?: string;
			}>();
			assert.equal(dupEmailJson.error, "StaffDuplicate");
			assert.equal(dupEmailJson.field, "email");
			assert.equal(dupEmailJson.isArchived, false);
			assert.equal(dupEmailJson.archivedStaffId, undefined);
			assert.ok(
				typeof dupEmailJson.message === "string" &&
					/[А-Яа-яЁё]/.test(dupEmailJson.message) &&
					!/500|ECONNREFUSED|SQL|Error:/i.test(dupEmailJson.message),
				`Bad duplicate message: ${dupEmailJson.message}`,
			);

			// 2. Duplicate phone (last 10 digits) -> 409
			const dupPhone = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: "Врач Телефон Дубль",
					role: "doctor",
					specialties: ["surgeon"],
					email: dupPhoneEmail,
					phone: basePhone.eightFormat,
					snils: altSnils2.formatted,
				},
			});
			assert.equal(dupPhone.statusCode, 409, dupPhone.body);
			const dupPhoneJson = dupPhone.json<{ error?: string; field?: string }>();
			assert.equal(dupPhoneJson.error, "StaffDuplicate");
			assert.equal(dupPhoneJson.field, "phone");

			// 3. Duplicate SNILS (digits-only vs formatted) -> 409
			const dupSnils = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: "Врач СНИЛС Дубль",
					role: "doctor",
					specialties: ["orthopedist"],
					email: dupSnilsEmail,
					phone: altPhone2.formatted,
					snils: baseSnils.digits,
				},
			});
			assert.equal(dupSnils.statusCode, 409, dupSnils.body);
			const dupSnilsJson = dupSnils.json<{ error?: string; field?: string }>();
			assert.equal(dupSnilsJson.error, "StaffDuplicate");
			assert.equal(dupSnilsJson.field, "snils");

			// 4. Direct DB call throws typed StaffDuplicateConflictError (statusCode=409)
			await assert.rejects(
				() =>
					createStaffMemberInDb(ORG_A_ID, {
						fullName: "Прямой Дубль",
						role: "doctor",
						specialties: ["therapist"],
						email: baseEmail,
						phone: null,
						snils: null,
					}),
				(err: unknown) => {
					assert.ok(err instanceof StaffDuplicateConflictError);
					assert.equal(err.statusCode, 409);
					assert.equal(err.code, "StaffDuplicate");
					assert.equal(err.duplicateField, "email");
					return true;
				},
			);

			// 5. Unique employee succeeds with 201 after prior 409 conflicts
			const createUnique = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: `Петрова Мария Сергеевна (${runTag})`,
					role: "administrator",
					specialties: ["universal"],
					email: uniqueEmail,
					phone: altPhone3.formatted,
					snils: altSnils3.formatted,
				},
			});
			assert.equal(createUnique.statusCode, 201, createUnique.body);

			// 6. Cross-tenant isolation: ORG_B can register identical email/phone/snils -> 201
			const createInOtherOrg = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerBHeaders,
				payload: {
					fullName: `Смирнов Алексей (Другой филиал ${runTag})`,
					role: "doctor",
					specialties: ["therapist"],
					email: baseEmail,
					phone: basePhone.formatted,
					snils: baseSnils.formatted,
				},
			});
			assert.equal(createInOtherOrg.statusCode, 201, createInOtherOrg.body);

			// 6b. Archived staff (isActive = false) duplicate -> 409 with isArchived=true, archivedStaffId & Russian archive guidance
			const archivedFullName = `Волкова Елена Андреевна (${runTag})`;
			const createToArchive = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: archivedFullName,
					role: "doctor",
					specialties: ["therapist"],
					email: archivedEmail,
					phone: archivedPhone.formatted,
					snils: archivedSnils.formatted,
				},
			});
			assert.equal(createToArchive.statusCode, 201, createToArchive.body);
			const archivedStaff = createToArchive.json<{ id: string }>();
			assert.ok(archivedStaff.id);

			const deactivateRes = await app.inject({
				method: "DELETE",
				url: `/api/settings/staff/${archivedStaff.id}`,
				headers: ownerAHeaders,
			});
			assert.equal(deactivateRes.statusCode, 200, deactivateRes.body);
			assert.equal(deactivateRes.json<{ active?: boolean }>().active, false);

			// Re-creating archived staff with same email -> 409 with isArchived=true & archivedStaffId
			const rehireByEmail = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: "Волкова Елена (Повторный найм)",
					role: "doctor",
					specialties: ["therapist"],
					email: archivedEmail.toUpperCase(),
					phone: altPhone4.formatted,
					snils: altSnils4.formatted,
				},
			});
			assert.equal(rehireByEmail.statusCode, 409, rehireByEmail.body);
			const rehireByEmailJson = rehireByEmail.json<{
				error?: string;
				reason?: string;
				field?: string;
				isArchived?: boolean;
				archivedStaffId?: string;
				message?: string;
			}>();
			assert.equal(rehireByEmailJson.error, "StaffDuplicate");
			assert.equal(rehireByEmailJson.reason, "staff_duplicate");
			assert.equal(rehireByEmailJson.field, "email");
			assert.equal(rehireByEmailJson.isArchived, true);
			assert.equal(rehireByEmailJson.archivedStaffId, archivedStaff.id);
			assert.ok(
				typeof rehireByEmailJson.message === "string" &&
					rehireByEmailJson.message.includes(archivedFullName) &&
					rehireByEmailJson.message.includes("Персонал → Архив") &&
					rehireByEmailJson.message.includes("в архиве"),
				`Expected Russian archive guidance message, got: ${rehireByEmailJson.message}`,
			);

			// Re-creating archived staff with same SNILS (digits-only) -> 409 with isArchived=true & archivedStaffId
			const rehireBySnils = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: "Волкова Елена (По СНИЛС)",
					role: "doctor",
					specialties: ["therapist"],
					email: archivedAltEmail,
					phone: altPhone5.formatted,
					snils: archivedSnils.digits,
				},
			});
			assert.equal(rehireBySnils.statusCode, 409, rehireBySnils.body);
			const rehireBySnilsJson = rehireBySnils.json<{
				error?: string;
				field?: string;
				isArchived?: boolean;
				archivedStaffId?: string;
				message?: string;
			}>();
			assert.equal(rehireBySnilsJson.error, "StaffDuplicate");
			assert.equal(rehireBySnilsJson.field, "snils");
			assert.equal(rehireBySnilsJson.isArchived, true);
			assert.equal(rehireBySnilsJson.archivedStaffId, archivedStaff.id);
			assert.ok(rehireBySnilsJson.message?.includes("Архив"));

			// Direct DB call throws StaffDuplicateConflictError with isArchived=true and conflictingStaffId
			await assert.rejects(
				() =>
					createStaffMemberInDb(ORG_A_ID, {
						fullName: "Волкова Прямой Вызов",
						role: "doctor",
						specialties: ["therapist"],
						email: archivedAltEmail2,
						phone: archivedPhone.eightFormat,
						snils: null,
					}),
				(err: unknown) => {
					assert.ok(err instanceof StaffDuplicateConflictError);
					assert.equal(err.statusCode, 409);
					assert.equal(err.duplicateField, "phone");
					assert.equal(err.isArchived, true);
					assert.equal(err.conflictingStaffId, archivedStaff.id);
					assert.ok(err.message.includes("Персонал → Архив"));
					return true;
				},
			);

			// Verify strictly 1 row exists for archived email (no duplicate created, savepoint clean)
			const archivedRowsCount = await withTenantWriteCtx(ORG_A_ID, async (tx) => {
				const rows = await tx
					.select({ id: users.id, isActive: users.isActive })
					.from(users)
					.where(and(eq(users.organizationId, ORG_A_ID), eq(users.email, archivedEmail)));
				return rows;
			});
			assert.equal(archivedRowsCount.length, 1);
			assert.equal(archivedRowsCount[0]?.id, archivedStaff.id);
			assert.equal(archivedRowsCount[0]?.isActive, false);

			// Subsequent valid creation still succeeds (201) after archived 409 savepoint rollback
			const createAfterArchived409 = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: `Соколов Дмитрий Игоревич (${runTag})`,
					role: "doctor",
					specialties: ["surgeon"],
					email: afterArchivedEmail,
					phone: altPhone6.formatted,
					snils: altSnils6.formatted,
				},
			});
			assert.equal(createAfterArchived409.statusCode, 201, createAfterArchived409.body);

			// 7. Revoked session MUST still be rejected with 401 invalid_session
			await revokeStaffSession({
				organizationId: ORG_A_ID,
				userId: OWNER_A_ID,
				sessionId: ownerASessionId,
				reason: "test_revoke",
			});
			const afterRevoke = await app.inject({
				method: "POST",
				url: "/api/settings/staff",
				headers: ownerAHeaders,
				payload: {
					fullName: "Неавторизованный Запрос",
					role: "doctor",
					specialties: ["therapist"],
					email: afterRevokeEmail,
				},
			});
			assert.equal(afterRevoke.statusCode, 401, afterRevoke.body);
			assert.equal(afterRevoke.json<{ error?: string }>().error, "invalid_session");
		} finally {
			await app.close();
		}
	});
});
