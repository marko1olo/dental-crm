/**
 * batch522OpsAlertsHttpApi6G.test.ts
 *
 * End-to-end PG18 + FORCE RLS + Fastify HTTP + Idempotency suite for Batch522
 * (`GET /api/clinical/ops-alerts` & `POST /api/clinical/ops-alerts/:id/acknowledge`):
 * 1. Exact SSOT parity between AI tool `get_clinic_operations_snapshot` and HTTP
 *    `GET /api/clinical/ops-alerts` via shared `resolveAlertVisibilityPolicy`
 *    across `doctor`, `solo_doctor`, `registrar`, `senior_admin`, `assistant`,
 *    `accountant`, `marketer`, and `owner`.
 * 2. DB `organizations.clinicMode` wins over stale client claims; filters
 *    `expiresAt > now`, `allowedDomains`, and `targetRoles` BEFORE `LIMIT`,
 *    with deterministic severity + createdAt + id ordering.
 * 3. `excludePatientReplies=true` omits `patient_reply_*` while keeping ops alerts.
 * 4. `POST /api/clinical/ops-alerts/:id/acknowledge`:
 *    - requires personal staffToken (`401` without staffToken);
 *    - requires UUIDv7 `Idempotency-Key` (`400` missing / invalid);
 *    - replays identical request (`200`), rejects conflicting key reuse (`409`);
 *    - cross-org `404` under FORCE RLS;
 *    - foreign domain / foreign `targetRoles` -> `403` (including expired foreign row);
 *    - already resolved / expired row -> `409`;
 *    - idempotent repeat on already acknowledged row -> `200` without losing timestamp.
 * 5. Validation rejects malformed UUID, `limit=999`, and unknown `.strict()` fields (`400`).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { handleGetClinicOpsSnapshot } from "../../ai/dentalTools/databaseModules/patientBillingAndClinicOpsTools.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { registerClinicalOpsAlertsRoutes } from "../../routes/clinicalRoutes/clinicalOpsAlertsHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { isAlertRowVisibleToPolicy, resolveAlertVisibilityPolicy } from "../../services/daemons/proactiveAlertsRepository.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch522OpsAlertsHttpApi";
const ORG_TEAM = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);
const ORG_OTHER = fixtureUuid(NS, 3);

const CLINIC_TEAM = fixtureUuid(NS, 10);
const CLINIC_SOLO = fixtureUuid(NS, 11);
const CLINIC_OTHER = fixtureUuid(NS, 12);

const DOC_TEAM = fixtureUuid(NS, 20);
const OWNER_TEAM = fixtureUuid(NS, 21);
const REG_TEAM = fixtureUuid(NS, 22);
const SR_ADMIN_TEAM = fixtureUuid(NS, 23);
const ASST_TEAM = fixtureUuid(NS, 24);
const ACC_TEAM = fixtureUuid(NS, 25);
const MKT_TEAM = fixtureUuid(NS, 26);
const DOC_SOLO = fixtureUuid(NS, 27);
const OWNER_SOLO = fixtureUuid(NS, 28);
const OWNER_OTHER = fixtureUuid(NS, 29);

const PAT_TEAM = fixtureUuid(NS, 30);

const ALERT_IDS = {
	teamDocImaging: fixtureUuid(NS, 101),
	teamDocEmr: fixtureUuid(NS, 102),
	teamAdminUnbilled: fixtureUuid(NS, 103),
	teamDupPayment: fixtureUuid(NS, 104),
	teamWeeklyRetention: fixtureUuid(NS, 105),
	teamSanpinNoRoles: fixtureUuid(NS, 106),
	teamPatientReply: fixtureUuid(NS, 107),
	teamExpiredDoc: fixtureUuid(NS, 108),
	teamExpiredForeign: fixtureUuid(NS, 109),
	teamAlreadyResolved: fixtureUuid(NS, 110),
	soloDocEmr: fixtureUuid(NS, 121),
	soloSanpinNoRoles: fixtureUuid(NS, 122),
	soloWeeklyRetention: fixtureUuid(NS, 123),
	soloCorporateOnly: fixtureUuid(NS, 126),
	soloForeignRole: fixtureUuid(NS, 124),
	soloExpired: fixtureUuid(NS, 125),
	otherOrgAlert: fixtureUuid(NS, 131),
} as const;

const opsAlertsListSchema = z.object({
	ok: z.boolean(),
	items: z.array(
		z.object({
			id: z.string().uuid(),
			alertDomain: z.string(),
			severity: z.enum(["critical", "warning", "info"]),
			status: z.enum(["active", "acknowledged", "resolved", "dismissed"]),
			title: z.string(),
			message: z.string(),
			taskCode: z.string().nullable(),
			actionKind: z.string().nullable(),
			studyId: z.string().nullable(),
			labOrderId: z.string().nullable(),
			canCloseShiftWithoutBlocking: z.boolean(),
		}),
	),
	activeCount: z.number().int().nonnegative(),
	clinicMode: z.string().nullable(),
});

const ackResponseSchema = z.object({
	success: z.boolean(),
	id: z.string().uuid(),
	status: z.string(),
	acknowledgedAt: z.string().nullable(),
});

const errorSchema = z.object({
	error: z.string(),
});

function makeAuthHeaders(
	orgId: string,
	userId: string,
	role: string,
	extra?: Record<string, string>,
): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken({ organizationId: orgId, userId, role }, secret, 3600),
		"content-type": "application/json",
		...(extra ?? {}),
	};
}

function makeClinicOnlyHeaders(orgId: string): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, secret, 3600),
		"content-type": "application/json",
	};
}

describe("Batch522: /api/clinical/ops-alerts HTTP API, RBAC, Solo Mode, Expiry & Idempotency (6G PG18)", () => {
	let app: FastifyInstance;
	const now = new Date();
	const futureExpiry = new Date(now.getTime() + 48 * 60 * 60_000);
	const pastExpiry = new Date(now.getTime() - 60 * 60_000);

	before(async () => {
		await purgeFixtureOrganizations([ORG_TEAM, ORG_SOLO, ORG_OTHER]);

		await withTenantWriteCtx(ORG_TEAM, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_TEAM,
				name: "Batch522 Team Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_TEAM,
				organizationId: ORG_TEAM,
				name: "Командный филиал 522",
				timezone: "Europe/Moscow",
			});
			await tx.insert(schema.users).values([
				{ id: DOC_TEAM, organizationId: ORG_TEAM, fullName: "Врач 522", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: OWNER_TEAM, organizationId: ORG_TEAM, fullName: "Владелец 522", role: "owner", isMedicalWorker: true, isActive: true },
				{ id: REG_TEAM, organizationId: ORG_TEAM, fullName: "Регистратор 522", role: "registrar", isActive: true },
				{ id: SR_ADMIN_TEAM, organizationId: ORG_TEAM, fullName: "Старший админ 522", role: "senior_admin", isActive: true },
				{ id: ASST_TEAM, organizationId: ORG_TEAM, fullName: "Ассистент 522", role: "assistant", isActive: true },
				{ id: ACC_TEAM, organizationId: ORG_TEAM, fullName: "Бухгалтер 522", role: "accountant", isActive: true },
				{ id: MKT_TEAM, organizationId: ORG_TEAM, fullName: "Маркетолог 522", role: "marketer", isActive: true },
			]);
			await tx.insert(schema.patients).values({
				id: PAT_TEAM,
				organizationId: ORG_TEAM,
				fullName: "Пациент 522",
				birthDate: "1990-02-15",
			});
			await tx.insert(schema.proactiveClinicalAlerts).values([
				{
					id: ALERT_IDS.teamDocEmr,
					organizationId: ORG_TEAM,
					alertDomain: "emr_savior",
					dedupeKey: "b522-doc-emr",
					patientId: PAT_TEAM,
					severity: "warning",
					title: "Медкарта приёма не заполнена",
					message: "Заполните дневник визита (043/у, 804н, 54-ФЗ, emr_savior)",
					payloadJson: { taskCode: "MISSING_EMR_DIARY", actionKind: "open_visit_diary", targetRoles: ["doctor"], canCloseShiftWithoutBlocking: true },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 20_000),
				},
				{
					id: ALERT_IDS.teamDocImaging,
					organizationId: ORG_TEAM,
					alertDomain: "unmatched_imaging",
					dedupeKey: "b522-doc-img",
					severity: "critical",
					title: "Снимок ждёт привязки",
					message: "Проверьте КТ без карты",
					payloadJson: { taskCode: "UNMATCHED_IMAGING", actionKind: "open_imaging_bind_drawer", studyId: fixtureUuid(NS, 200), targetRoles: ["doctor", "registrar", "senior_admin"], canCloseShiftWithoutBlocking: true },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 15_000),
				},
				{
					id: ALERT_IDS.teamAdminUnbilled,
					organizationId: ORG_TEAM,
					alertDomain: "emr_savior",
					dedupeKey: "b522-admin-unbilled",
					patientId: PAT_TEAM,
					severity: "warning",
					title: "Приём завершён без счёта",
					message: "Выставьте счёт пациенту",
					payloadJson: { taskCode: "UNBILLED_COMPLETED_VISIT", actionKind: "open_visit_billing", targetRoles: ["senior_admin", "registrar"], hasTreatmentItems: true },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 10_000),
				},
				{
					id: ALERT_IDS.teamDupPayment,
					organizationId: ORG_TEAM,
					alertDomain: "duplicate_payment_conflict",
					dedupeKey: "b522-dup-pay",
					patientId: PAT_TEAM,
					severity: "critical",
					title: "Повторная оплата по счёту",
					message: "Сверьте оплату в кассе",
					payloadJson: { targetRoles: ["senior_admin", "accountant", "owner"] },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 8_000),
				},
				{
					id: ALERT_IDS.teamSanpinNoRoles,
					organizationId: ORG_TEAM,
					alertDomain: "sanpin_inventory",
					dedupeKey: "b522-sanpin-empty",
					severity: "warning",
					title: "Сверка склада 522",
					message: "Проверьте расходники",
					// Fail-closed Audit41-RO §1.1: missing/empty targetRoles must stay hidden from non-owner roles.
					payloadJson: {},
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 6_000),
				},
				{
					id: ALERT_IDS.teamPatientReply,
					organizationId: ORG_TEAM,
					alertDomain: "patient_reply_urgent_pain",
					dedupeKey: "b522-reply-pain",
					patientId: PAT_TEAM,
					severity: "critical",
					title: "Острая боль",
					message: "Перезвоните пациенту",
					payloadJson: { targetRoles: ["doctor", "registrar", "senior_admin"] },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 4_000),
				},
				{
					id: ALERT_IDS.teamWeeklyRetention,
					organizationId: ORG_TEAM,
					alertDomain: "weekly_retention",
					dedupeKey: "b522-weekly-ret",
					severity: "info",
					title: "Воронка удержания",
					message: "Есть незавершённые планы",
					payloadJson: { targetRoles: ["marketer", "manager", "owner"] },
					status: "active",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 1_000),
				},
				{
					id: ALERT_IDS.teamExpiredDoc,
					organizationId: ORG_TEAM,
					alertDomain: "emr_savior",
					dedupeKey: "b522-exp-doc",
					severity: "warning",
					title: "Истёкшая задача врача",
					message: "Не должна показываться",
					payloadJson: { targetRoles: ["doctor", "owner"] },
					status: "active",
					expiresAt: pastExpiry,
					createdAt: new Date(now.getTime() - 500),
				},
				{
					id: ALERT_IDS.teamExpiredForeign,
					organizationId: ORG_TEAM,
					alertDomain: "weekly_retention",
					dedupeKey: "b522-exp-foreign",
					severity: "info",
					title: "Истёкшая чужая задача",
					message: "403 до проверки expiresAt",
					payloadJson: {},
					status: "active",
					expiresAt: pastExpiry,
					createdAt: new Date(now.getTime() - 400),
				},
				{
					id: ALERT_IDS.teamAlreadyResolved,
					organizationId: ORG_TEAM,
					alertDomain: "emr_savior",
					dedupeKey: "b522-resolved",
					severity: "info",
					title: "Уже закрытая задача",
					message: "Автоматически закрыта",
					payloadJson: { targetRoles: ["doctor", "owner"] },
					status: "resolved",
					expiresAt: futureExpiry,
					createdAt: new Date(now.getTime() - 300),
				},
			]);
		});

		await withTenantWriteCtx(ORG_SOLO, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_SOLO,
				name: "Batch522 Solo Clinic",
				clinicMode: "solo_doctor",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_SOLO,
				organizationId: ORG_SOLO,
				name: "Кабинет соло 522",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(schema.users).values([
				{ id: DOC_SOLO, organizationId: ORG_SOLO, fullName: "Соло Врач 522", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: OWNER_SOLO, organizationId: ORG_SOLO, fullName: "Соло Владелец 522", role: "owner", isMedicalWorker: true, isActive: true },
			]);
			await tx.insert(schema.proactiveClinicalAlerts).values([
				{
					id: ALERT_IDS.soloDocEmr,
					organizationId: ORG_SOLO,
					alertDomain: "emr_savior",
					dedupeKey: "b522-solo-emr",
					severity: "warning",
					title: "Соло дневник",
					message: "Виден соло-врачу",
					payloadJson: { targetRoles: ["doctor"] },
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_IDS.soloSanpinNoRoles,
					organizationId: ORG_SOLO,
					alertDomain: "sanpin_inventory",
					dedupeKey: "b522-solo-sanpin",
					severity: "warning",
					title: "Соло склад",
					message: "Без targetRoles",
					payloadJson: {},
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_IDS.soloWeeklyRetention,
					organizationId: ORG_SOLO,
					alertDomain: "weekly_retention",
					dedupeKey: "b522-solo-ret",
					severity: "info",
					title: "Воронка удержания соло",
					message: "Видна в solo_doctor (Batch534)",
					payloadJson: { targetRoles: ["doctor"] },
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_IDS.soloCorporateOnly,
					organizationId: ORG_SOLO,
					alertDomain: "conversion_drop",
					dedupeKey: "b522-solo-corp-only",
					severity: "info",
					title: "Чужой корпоративный алерт",
					message: "Скрыт в solo_doctor",
					payloadJson: {},
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_IDS.soloForeignRole,
					organizationId: ORG_SOLO,
					alertDomain: "emr_savior",
					dedupeKey: "b522-solo-foreign",
					severity: "warning",
					title: "Чужая роль координатора",
					message: "Скрыта в solo_doctor",
					payloadJson: { targetRoles: ["senior_admin", "registrar"] },
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_IDS.soloExpired,
					organizationId: ORG_SOLO,
					alertDomain: "emr_savior",
					dedupeKey: "b522-solo-exp",
					severity: "warning",
					title: "Истёкшая соло",
					message: "Скрыта",
					payloadJson: { targetRoles: ["doctor"] },
					status: "active",
					expiresAt: pastExpiry,
				},
			]);
		});

		await withTenantWriteCtx(ORG_OTHER, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_OTHER,
				name: "Batch522 Other Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_OTHER,
				organizationId: ORG_OTHER,
				name: "Чужой филиал 522",
				timezone: "UTC",
			});
			await tx.insert(schema.users).values({
				id: OWNER_OTHER,
				organizationId: ORG_OTHER,
				fullName: "Владелец другой 522",
				role: "owner",
				isActive: true,
			});
			await tx.insert(schema.proactiveClinicalAlerts).values({
				id: ALERT_IDS.otherOrgAlert,
				organizationId: ORG_OTHER,
				alertDomain: "emr_savior",
				dedupeKey: "b522-other",
				severity: "warning",
				title: "Чужая организация",
				message: "Нельзя видеть из ORG_TEAM",
				payloadJson: { targetRoles: ["doctor", "owner"] },
				status: "active",
				expiresAt: futureExpiry,
			});
		});

		app = await createIdempotentTenantTestApp();
		await registerClinicalOpsAlertsRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_TEAM, ORG_SOLO, ORG_OTHER]);
		await endPool();
	});

	it("1. maintains exact parity between HTTP GET /api/clinical/ops-alerts and AI get_clinic_operations_snapshot across roles and solo_doctor", async () => {
		const matrix = [
			{ orgId: ORG_TEAM, userId: DOC_TEAM, role: "doctor", expectIds: [ALERT_IDS.teamDocImaging, ALERT_IDS.teamPatientReply, ALERT_IDS.teamDocEmr] },
			{ orgId: ORG_TEAM, userId: REG_TEAM, role: "registrar", expectIds: [ALERT_IDS.teamDocImaging, ALERT_IDS.teamPatientReply, ALERT_IDS.teamAdminUnbilled] },
			{ orgId: ORG_TEAM, userId: SR_ADMIN_TEAM, role: "senior_admin", expectIds: [ALERT_IDS.teamDocImaging, ALERT_IDS.teamDupPayment, ALERT_IDS.teamPatientReply, ALERT_IDS.teamAdminUnbilled] },
			{ orgId: ORG_TEAM, userId: ASST_TEAM, role: "assistant", expectIds: [] },
			{ orgId: ORG_TEAM, userId: ACC_TEAM, role: "accountant", expectIds: [ALERT_IDS.teamDupPayment] },
			{ orgId: ORG_TEAM, userId: MKT_TEAM, role: "marketer", expectIds: [ALERT_IDS.teamWeeklyRetention] },
			{
				orgId: ORG_TEAM,
				userId: OWNER_TEAM,
				role: "owner",
				expectIds: [
					ALERT_IDS.teamDocImaging,
					ALERT_IDS.teamDupPayment,
					ALERT_IDS.teamPatientReply,
					ALERT_IDS.teamDocEmr,
					ALERT_IDS.teamAdminUnbilled,
					ALERT_IDS.teamSanpinNoRoles,
					ALERT_IDS.teamWeeklyRetention,
				],
			},
			{ orgId: ORG_SOLO, userId: DOC_SOLO, role: "doctor", expectIds: [ALERT_IDS.soloDocEmr, ALERT_IDS.soloWeeklyRetention] },
			{ orgId: ORG_SOLO, userId: OWNER_SOLO, role: "owner", expectIds: [ALERT_IDS.soloDocEmr, ALERT_IDS.soloWeeklyRetention] },
		] as const;

		for (const row of matrix) {
			const res = await app.inject({
				method: "GET",
				url: "/api/clinical/ops-alerts?status=active&limit=50",
				headers: makeAuthHeaders(row.orgId, row.userId, row.role),
			});
			assert.equal(res.statusCode, 200, `${row.role}@${row.orgId} status`);
			const parsed = opsAlertsListSchema.parse(res.json());
			const httpIds = parsed.items.map((i) => i.id).sort();
			const expectedSorted = [...row.expectIds].sort();
			assert.deepEqual(httpIds, expectedSorted, `HTTP visibility mismatch for ${row.role}`);
			assert.equal(parsed.activeCount, parsed.items.length);

			// Roles with clinical.read compare 1:1 against AI tool (exact shared SSOT policy).
			if (row.role !== "accountant" && row.role !== "marketer") {
				const aiRes = await handleGetClinicOpsSnapshot(
					{ sections: ["alerts"], limitPerSection: 25 },
					{
						organizationId: row.orgId,
						userId: row.userId,
						userRole: row.role,
						// Pass stale clinicMode to verify DB organizations.clinicMode wins in both paths.
						clinicMode: "small_clinic",
					},
				);
				assert.equal(aiRes.success, true, `AI tool failed for ${row.role}`);
				if (aiRes.success) {
					assert.deepEqual(
						aiRes.activeAlerts.map((a) => a.id).sort(),
						httpIds,
						`AI vs HTTP drift detected for ${row.role}`,
					);
				}
			}
		}
	});

	it("2. enforces severity ordering and filtering BEFORE LIMIT, excludes expired rows even for status=all, and supports excludePatientReplies", async () => {
		// Newest row is weekly_retention (info); doctor with limit=1 must still get critical unmatched_imaging.
		const docLimit1 = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts?status=active&limit=1&excludePatientReplies=true",
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor"),
		});
		assert.equal(docLimit1.statusCode, 200);
		const docParsed = opsAlertsListSchema.parse(docLimit1.json());
		assert.deepEqual(docParsed.items.map((i) => i.id), [ALERT_IDS.teamDocImaging]);
		assert.equal(docParsed.items[0]?.taskCode, "UNMATCHED_IMAGING");

		// excludePatientReplies=true hides patient_reply_urgent_pain but preserves operational tasks.
		const docNoReplies = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts?status=active&limit=50&excludePatientReplies=true",
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor"),
		});
		assert.equal(docNoReplies.statusCode, 200);
		const noRepliesParsed = opsAlertsListSchema.parse(docNoReplies.json());
		assert.deepEqual(
			noRepliesParsed.items.map((i) => i.id),
			[ALERT_IDS.teamDocImaging, ALERT_IDS.teamDocEmr],
		);
		const sanitizedEmrMsg = noRepliesParsed.items[1]?.message ?? "";
		for (const banned of ["043/у", "804н", "54-ФЗ", "emr_savior"]) {
			assert.equal(sanitizedEmrMsg.includes(banned), false, `HTTP response leaked ${banned}: ${sanitizedEmrMsg}`);
		}
		assert.ok(sanitizedEmrMsg.includes("Медицинская карта приёма"));
		assert.ok(sanitizedEmrMsg.includes("Прейскурант"));
		assert.ok(sanitizedEmrMsg.includes("Касса"));
		assert.ok(sanitizedEmrMsg.includes("незаполненный дневник"));

		// status=all still hides expired alerts even for owner.
		const ownerAll = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts?status=all&limit=50",
			headers: makeAuthHeaders(ORG_TEAM, OWNER_TEAM, "owner"),
		});
		assert.equal(ownerAll.statusCode, 200);
		const ownerAllIds = new Set(opsAlertsListSchema.parse(ownerAll.json()).items.map((i) => i.id));
		assert.equal(ownerAllIds.has(ALERT_IDS.teamExpiredDoc), false);
		assert.equal(ownerAllIds.has(ALERT_IDS.teamExpiredForeign), false);
		assert.equal(ownerAllIds.has(ALERT_IDS.teamAlreadyResolved), true);
		assert.equal(ownerAllIds.has(ALERT_IDS.otherOrgAlert), false);

		// Verify solo_doctor policy alias parity on pure helper.
		const soloAliasPolicy = resolveAlertVisibilityPolicy("solo_doctor", true);
		assert.deepEqual(soloAliasPolicy?.matchRoles, ["doctor"]);
		assert.equal(
			isAlertRowVisibleToPolicy(
				{ alertDomain: "emr_savior", payloadJson: { targetRoles: ["doctor"] }, expiresAt: futureExpiry },
				soloAliasPolicy,
			),
			true,
		);
		assert.equal(
			isAlertRowVisibleToPolicy(
				{ alertDomain: "weekly_retention", payloadJson: { targetRoles: ["doctor"] }, expiresAt: futureExpiry },
				soloAliasPolicy,
			),
			true,
		);
		assert.equal(
			isAlertRowVisibleToPolicy(
				{ alertDomain: "conversion_drop", payloadJson: {}, expiresAt: futureExpiry },
				soloAliasPolicy,
			),
			false,
		);
	});

	it("3. blocks clinicToken-only requests and rejects malformed query params / UUIDs", async () => {
		const noStaff = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts",
			headers: makeClinicOnlyHeaders(ORG_TEAM),
		});
		assert.equal(noStaff.statusCode, 401);

		const badLimit = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts?limit=500",
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor"),
		});
		assert.equal(badLimit.statusCode, 400);

		const extraQuery = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts?clinicMode=solo_doctor",
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor"),
		});
		assert.equal(extraQuery.statusCode, 400);

		const badId = await app.inject({
			method: "POST",
			url: "/api/clinical/ops-alerts/not-a-uuid/acknowledge",
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(badId.statusCode, 400);
	});

	it("4. acknowledge enforces required UUIDv7 Idempotency-Key, replay/conflict, cross-org 404, foreign 403, and 409 for closed/expired rows", async () => {
		// Missing Idempotency-Key -> 400
		const missingKey = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamDocEmr}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor"),
			payload: {},
		});
		assert.equal(missingKey.statusCode, 400);
		assert.equal(errorSchema.parse(missingKey.json()).error, "IdempotencyKeyRequired");

		// Invalid Idempotency-Key -> 400
		const invalidKey = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamDocEmr}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": "bad-key",
			}),
			payload: {},
		});
		assert.equal(invalidKey.statusCode, 400);
		assert.equal(errorSchema.parse(invalidKey.json()).error, "InvalidIdempotencyKey");

		// Cross-org -> 404 (FORCE RLS + organizationId check)
		const crossOrg = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.otherOrgAlert}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, OWNER_TEAM, "owner", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(crossOrg.statusCode, 404);

		// Foreign domain (doctor trying weekly_retention) -> 403
		const foreignDomain = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamWeeklyRetention}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(foreignDomain.statusCode, 403);

		// Expired foreign domain still returns 403 (never leaks expiry state)
		const expiredForeign = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamExpiredForeign}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(expiredForeign.statusCode, 403);

		// Foreign targetRoles within allowed domain (doctor trying senior_admin/registrar alert) -> 403
		const foreignRole = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamAdminUnbilled}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(foreignRole.statusCode, 403);

		// Solo owner trying corporate-only conversion_drop -> 403
		const soloOwnerCorporate = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.soloCorporateOnly}/acknowledge`,
			headers: makeAuthHeaders(ORG_SOLO, OWNER_SOLO, "owner", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(soloOwnerCorporate.statusCode, 403);

		// Expired own row -> 409 AlertExpired
		const expiredOwn = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamExpiredDoc}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(expiredOwn.statusCode, 409);
		assert.equal(errorSchema.parse(expiredOwn.json()).error, "AlertExpired");

		// Already resolved row -> 409 AlertAlreadyClosed (never overwritten back to acknowledged)
		const alreadyResolved = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamAlreadyResolved}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(alreadyResolved.statusCode, 409);
		assert.equal(errorSchema.parse(alreadyResolved.json()).error, "AlertAlreadyClosed");

		// Valid acknowledge + idempotency replay
		const ackKey = generateUuidV7();
		const ackFirst = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamDocEmr}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": ackKey,
			}),
			payload: {},
		});
		assert.equal(ackFirst.statusCode, 200);
		const ackData1 = ackResponseSchema.parse(ackFirst.json());
		assert.equal(ackData1.status, "acknowledged");
		assert.ok(ackData1.acknowledgedAt);

		const ackReplay = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamDocEmr}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": ackKey,
			}),
			payload: {},
		});
		assert.equal(ackReplay.statusCode, 200);
		const ackData2 = ackResponseSchema.parse(ackReplay.json());
		assert.equal(ackData2.acknowledgedAt, ackData1.acknowledgedAt);

		// Conflict: reuse same Idempotency-Key on a different URL/payload -> 409
		const ackConflict = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamDocImaging}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": ackKey,
			}),
			payload: {},
		});
		assert.equal(ackConflict.statusCode, 409);

		// Repeat with fresh key on already acknowledged row -> 200 without clobbering timestamp
		const ackRepeatFresh = await app.inject({
			method: "POST",
			url: `/api/clinical/ops-alerts/${ALERT_IDS.teamDocEmr}/acknowledge`,
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor", {
				"Idempotency-Key": generateUuidV7(),
			}),
			payload: {},
		});
		assert.equal(ackRepeatFresh.statusCode, 200);
		assert.equal(
			ackResponseSchema.parse(ackRepeatFresh.json()).acknowledgedAt,
			ackData1.acknowledgedAt,
		);

		// Confirm DB persisted acknowledgedByUserId and active list drops the acknowledged item
		const [dbRow] = await withTenantReadCtx(ORG_TEAM, (tx) =>
			tx
				.select({
					status: schema.proactiveClinicalAlerts.status,
					acknowledgedByUserId: schema.proactiveClinicalAlerts.acknowledgedByUserId,
				})
				.from(schema.proactiveClinicalAlerts)
				.where(
					and(
						eq(schema.proactiveClinicalAlerts.organizationId, ORG_TEAM),
						eq(schema.proactiveClinicalAlerts.id, ALERT_IDS.teamDocEmr),
					),
				),
		);
		assert.equal(dbRow?.status, "acknowledged");
		assert.equal(dbRow?.acknowledgedByUserId, DOC_TEAM);

		const afterList = await app.inject({
			method: "GET",
			url: "/api/clinical/ops-alerts?status=active&limit=50&excludePatientReplies=true",
			headers: makeAuthHeaders(ORG_TEAM, DOC_TEAM, "doctor"),
		});
		assert.equal(afterList.statusCode, 200);
		assert.deepEqual(
			opsAlertsListSchema.parse(afterList.json()).items.map((i) => i.id),
			[ALERT_IDS.teamDocImaging],
		);
	});
});
