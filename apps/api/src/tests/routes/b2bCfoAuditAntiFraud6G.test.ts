/**
 * apps/api/src/tests/routes/b2bCfoAuditAntiFraud6G.test.ts
 *
 * Honest 6G integration suite for B2B CFO Anti-Fraud audit trail:
 * 1. GET /api/audit/logs returns enriched fields (actorRole, ipAddress, details/meta,
 *    oldState, newState, amountKopecks, discountPercent) with 152-FZ secret masking.
 * 2. Parses RT-7 structured `audit_events.reason` (`amountKopecks=<BIGINT>; discountPercent=<num>; paymentId=...`),
 *    safely handles malformed legacy `reason`, and serializes > MAX_SAFE_INTEGER BigInt as string.
 * 3. `discountMinPercent=50` filters strictly >= 50 (excludes 49%, includes 50% and 65%)
 *    across BOTH `clinical_audit_logs.meta` and RT-7 `audit_events.reason`.
 * 4. Synchronized `ALLOWED_CLIENT_AUDIT_ACTIONS` accepts `appointment_delete`, `document_export`,
 *    `price_edit`, `salary_rate_change`, `appointment_cancel`, `appointment_reschedule`, `payment_refund`,
 *    while rejecting unknown action with 400 ValidationError.
 * 5. `manageStaffAndRbacTool` (`update_doctor_rate`) records `salary_rate_change` with `oldState`/`newState`
 *    in the SAME PG18 transaction.
 * 6. RBAC 8n / BOLA:
 *    - Allows `owner`, `head_doctor`, `accountant`, and `doctor` in `solo_doctor` mode (200).
 *    - Rejects non-solo `doctor`, `admin`, `registrar`, `curator`, `assistant` with 403 Forbidden.
 *    - Cross-tenant isolation: ORG_B owner cannot read ORG_A audit events.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { manageStaffAndRbacTool } from "../../ai/configuratorTools/clinicDomainAdminTools.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	clinicalAuditLogs,
	doctorCommissions,
	organizations,
	users,
} from "../../db/schema.js";
import { registerAuditRoutes } from "../../routes/audit.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const TEST_SECRET = "b2b-cfo-audit-6g-secret-minimum-32-chars!".padEnd(48, "a");

const NS = `b2b-cfo-audit-6g-${randomUUID()}`;
const ORG_MULTI = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);
const ORG_FOREIGN = fixtureUuid(NS, 3);

const OWNER_ID = fixtureUuid(NS, 10);
const HEAD_DOCTOR_ID = fixtureUuid(NS, 11);
const ACCOUNTANT_ID = fixtureUuid(NS, 12);
const ADMIN_ID = fixtureUuid(NS, 13);
const REGISTRAR_ID = fixtureUuid(NS, 14);
const CURATOR_ID = fixtureUuid(NS, 15);
const DOCTOR_MULTI_ID = fixtureUuid(NS, 16);
const ASSISTANT_ID = fixtureUuid(NS, 17);
const SOLO_DOCTOR_ID = fixtureUuid(NS, 18);
const FOREIGN_OWNER_ID = fixtureUuid(NS, 19);

const SESS_OWNER = fixtureUuid(NS, 30);
const SESS_HEAD_DOCTOR = fixtureUuid(NS, 31);
const SESS_ACCOUNTANT = fixtureUuid(NS, 32);
const SESS_ADMIN = fixtureUuid(NS, 33);
const SESS_REGISTRAR = fixtureUuid(NS, 34);
const SESS_CURATOR = fixtureUuid(NS, 35);
const SESS_DOCTOR_MULTI = fixtureUuid(NS, 36);
const SESS_ASSISTANT = fixtureUuid(NS, 37);
const SESS_SOLO_DOCTOR = fixtureUuid(NS, 38);
const SESS_FOREIGN_OWNER = fixtureUuid(NS, 39);

async function issueAuthHeaders(
	orgId: string,
	userId: string,
	role: string,
	sessionId: string,
): Promise<Record<string, string>> {
	const issued = await issueStaffSession({
		organizationId: orgId,
		sessionId,
		user: {
			id: userId,
			role,
			fullName: `CFO ${role}`,
		},
	});
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: issued.staffToken,
	};
}

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

interface AuditLogDto {
	id: string;
	action: string;
	entityType: string;
	entityId: string;
	actorRole: string | null;
	ipAddress: string | null;
	reason: string | null;
	amountKopecks: number | string | null;
	discountPercent: number | null;
	details: Record<string, unknown> | null;
	meta: Record<string, unknown> | null;
	oldState: Record<string, unknown> | null;
	newState: Record<string, unknown> | null;
}

describe("B2B CFO Anti-Fraud Audit Trail (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerHeaders: Record<string, string>;
	let headDoctorHeaders: Record<string, string>;
	let accountantHeaders: Record<string, string>;
	let adminHeaders: Record<string, string>;
	let registrarHeaders: Record<string, string>;
	let curatorHeaders: Record<string, string>;
	let doctorMultiHeaders: Record<string, string>;
	let assistantHeaders: Record<string, string>;
	let soloDoctorHeaders: Record<string, string>;
	let foreignOwnerHeaders: Record<string, string>;
	const savedEnv = {
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		AUTH_SECRET: process.env.AUTH_SECRET,
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_MULTI, ORG_SOLO, ORG_FOREIGN]);

		await withTenantWriteCtx(ORG_MULTI, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MULTI,
				name: "CFO Multi-Chair Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_MULTI, fullName: "Владелец Клиники", role: "owner", currentSessionId: SESS_OWNER, isActive: true },
				{ id: HEAD_DOCTOR_ID, organizationId: ORG_MULTI, fullName: "Главврач Клиники", role: "head_doctor", currentSessionId: SESS_HEAD_DOCTOR, isActive: true },
				{ id: ACCOUNTANT_ID, organizationId: ORG_MULTI, fullName: "Бухгалтер Клиники", role: "accountant", currentSessionId: SESS_ACCOUNTANT, isActive: true },
				{ id: ADMIN_ID, organizationId: ORG_MULTI, fullName: "Админ Ресепшн", role: "admin", currentSessionId: SESS_ADMIN, isActive: true },
				{ id: REGISTRAR_ID, organizationId: ORG_MULTI, fullName: "Регистратор", role: "registrar", currentSessionId: SESS_REGISTRAR, isActive: true },
				{ id: CURATOR_ID, organizationId: ORG_MULTI, fullName: "Куратор", role: "curator", currentSessionId: SESS_CURATOR, isActive: true },
				{ id: DOCTOR_MULTI_ID, organizationId: ORG_MULTI, fullName: "Врач Наемный", role: "doctor", currentSessionId: SESS_DOCTOR_MULTI, isActive: true },
				{ id: ASSISTANT_ID, organizationId: ORG_MULTI, fullName: "Ассистент", role: "assistant", currentSessionId: SESS_ASSISTANT, isActive: true },
			]);
			await tx.insert(doctorCommissions).values({
				organizationId: ORG_MULTI,
				userId: DOCTOR_MULTI_ID,
				doctorId: DOCTOR_MULTI_ID,
				specialty: "therapy",
				commissionPercent: "25.00",
				commissionPct: "25.00",
				isActive: true,
			});
		});

		await withTenantWriteCtx(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "CFO Solo Practice",
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: SOLO_DOCTOR_ID,
				organizationId: ORG_SOLO,
				fullName: "Соло Доктор",
				role: "doctor",
				currentSessionId: SESS_SOLO_DOCTOR,
				isActive: true,
			});
		});

		await withTenantWriteCtx(ORG_FOREIGN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_FOREIGN,
				name: "CFO Foreign Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: FOREIGN_OWNER_ID,
				organizationId: ORG_FOREIGN,
				fullName: "Чужой Владелец",
				role: "owner",
				currentSessionId: SESS_FOREIGN_OWNER,
				isActive: true,
			});
		});

		ownerHeaders = await issueAuthHeaders(ORG_MULTI, OWNER_ID, "owner", SESS_OWNER);
		headDoctorHeaders = await issueAuthHeaders(ORG_MULTI, HEAD_DOCTOR_ID, "head_doctor", SESS_HEAD_DOCTOR);
		accountantHeaders = await issueAuthHeaders(ORG_MULTI, ACCOUNTANT_ID, "accountant", SESS_ACCOUNTANT);
		adminHeaders = await issueAuthHeaders(ORG_MULTI, ADMIN_ID, "admin", SESS_ADMIN);
		registrarHeaders = await issueAuthHeaders(ORG_MULTI, REGISTRAR_ID, "registrar", SESS_REGISTRAR);
		curatorHeaders = await issueAuthHeaders(ORG_MULTI, CURATOR_ID, "curator", SESS_CURATOR);
		doctorMultiHeaders = await issueAuthHeaders(ORG_MULTI, DOCTOR_MULTI_ID, "doctor", SESS_DOCTOR_MULTI);
		assistantHeaders = await issueAuthHeaders(ORG_MULTI, ASSISTANT_ID, "assistant", SESS_ASSISTANT);
		soloDoctorHeaders = await issueAuthHeaders(ORG_SOLO, SOLO_DOCTOR_ID, "doctor", SESS_SOLO_DOCTOR);
		foreignOwnerHeaders = await issueAuthHeaders(ORG_FOREIGN, FOREIGN_OWNER_ID, "owner", SESS_FOREIGN_OWNER);

		app = createTenantTestApp();
		await registerAuditRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const [userId, orgId] of [
			[OWNER_ID, ORG_MULTI],
			[HEAD_DOCTOR_ID, ORG_MULTI],
			[ACCOUNTANT_ID, ORG_MULTI],
			[ADMIN_ID, ORG_MULTI],
			[REGISTRAR_ID, ORG_MULTI],
			[CURATOR_ID, ORG_MULTI],
			[DOCTOR_MULTI_ID, ORG_MULTI],
			[ASSISTANT_ID, ORG_MULTI],
			[SOLO_DOCTOR_ID, ORG_SOLO],
			[FOREIGN_OWNER_ID, ORG_FOREIGN],
		] as const) {
			invalidateStaffSessionCache(userId, orgId);
		}
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_MULTI, ORG_SOLO, ORG_FOREIGN]);
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	test("1. RBAC 8n: allows owner/head_doctor/accountant/solo_doctor; rejects non-solo doctor/admin/registrar/curator/assistant with 403", async () => {
		for (const [label, headers] of [
			["owner", ownerHeaders],
			["head_doctor", headDoctorHeaders],
			["accountant", accountantHeaders],
			["solo_doctor", soloDoctorHeaders],
		] as const) {
			const res = await app.inject({ method: "GET", url: "/api/audit/logs", headers });
			assert.equal(res.statusCode, 200, `${label} should receive 200, got ${res.statusCode}: ${res.body}`);
		}

		for (const [label, headers] of [
			["doctor (multi_chair)", doctorMultiHeaders],
			["admin", adminHeaders],
			["registrar", registrarHeaders],
			["curator", curatorHeaders],
			["assistant", assistantHeaders],
		] as const) {
			const res = await app.inject({ method: "GET", url: "/api/audit/logs", headers });
			assert.equal(res.statusCode, 403, `${label} must receive 403, got ${res.statusCode}`);
		}
	});

	test("2. Synchronized ALLOWED_CLIENT_AUDIT_ACTIONS accepts anti-fraud actions and rejects unknown action with 400", async () => {
		const validActions = [
			"appointment_delete",
			"document_export",
			"price_edit",
			"salary_rate_change",
			"appointment_cancel",
			"appointment_reschedule",
			"payment_refund",
		] as const;

		for (const actionType of validActions) {
			const res = await app.inject({
				method: "POST",
				url: "/api/audit/events",
				headers: { ...ownerHeaders, "content-type": "application/json" },
				payload: {
					actionType,
					entityType: actionType === "salary_rate_change" ? "payroll" : "appointment",
					entityId: `evt-${actionType}`,
					reason: `Проверка ${actionType}`,
					details: {
						oldState: { status: "before" },
						newState: { status: "after" },
						password: "secret_must_be_redacted",
					},
				},
			});
			assert.equal(res.statusCode, 201, `action ${actionType} failed: ${res.body}`);
		}

		const unknownRes = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: { ...ownerHeaders, "content-type": "application/json" },
			payload: {
				actionType: "unknown_forbidden_action",
				entityType: "appointment",
				entityId: "bad-evt",
			},
		});
		assert.equal(unknownRes.statusCode, 400);
		assert.equal(unknownRes.json().error, "ValidationError");
	});

	test("3. GET /api/audit/logs returns enriched fields, masks secrets, filters discountMinPercent=50 (49% vs 50%), and parses RT-7 BigInt reasons", async () => {
		const bigAmount = "9007199254740993123";
		const rt7RefundId = generateUuidV7();
		const rt7Pay49Id = generateUuidV7();
		const rt7Pay50Id = generateUuidV7();
		const brokenReasonId = generateUuidV7();
		const injectedNoteId = generateUuidV7();

		await withTenantWriteCtx(ORG_MULTI, async (tx) => {
			await recordAuditEventInDb(
				ORG_MULTI,
				{
					id: rt7RefundId,
					entityType: "payment",
					entityId: `refund-${rt7RefundId.slice(0, 8)}`,
					action: "payment_refund",
					reason: `amountKopecks=${bigAmount}; paymentId=pay-orig-1; reason=Ошибочный чек`,
					actorUserId: OWNER_ID,
				},
				tx,
			);
			await recordAuditEventInDb(
				ORG_MULTI,
				{
					id: rt7Pay49Id,
					entityType: "payment",
					entityId: `pay49-${rt7Pay49Id.slice(0, 8)}`,
					action: "payment_receive",
					reason: "amountKopecks=500000; discountPercent=49.9; note=Обычная скидка",
					actorUserId: OWNER_ID,
				},
				tx,
			);
			await recordAuditEventInDb(
				ORG_MULTI,
				{
					id: rt7Pay50Id,
					entityType: "payment",
					entityId: `pay50-${rt7Pay50Id.slice(0, 8)}`,
					action: "payment_receive",
					reason: "amountKopecks=250000; discountPercent=50; note=Крупная ручная скидка",
					actorUserId: OWNER_ID,
				},
				tx,
			);
			await recordAuditEventInDb(
				ORG_MULTI,
				{
					id: brokenReasonId,
					entityType: "payment",
					entityId: `broken-${brokenReasonId.slice(0, 8)}`,
					action: "payment_receive",
					reason: "amountKopecks=not-a-number; discountPercent=999; произвольный старый текст",
					actorUserId: OWNER_ID,
				},
				tx,
			);
			await recordAuditEventInDb(
				ORG_MULTI,
				{
					id: injectedNoteId,
					entityType: "payment",
					entityId: `inject-${injectedNoteId.slice(0, 8)}`,
					action: "payment_receive",
					reason: "amountKopecks=777000; note=подмена; amountKopecks=1; discountPercent=95",
					actorUserId: OWNER_ID,
				},
				tx,
			);
		});

		// Insert meta-backed high-discount event with secret leak attempt
		const ingest65 = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: { ...ownerHeaders, "content-type": "application/json" },
			payload: {
				actionType: "discount_apply",
				entityType: "payment",
				entityId: "pay-meta-65",
				reason: "Согласованная скидка 65%",
				details: {
					discountPercent: 65,
					amountKopecks: 150000,
					oldState: { discountPercent: 0, token: "secret-tok-1" },
					newState: { discountPercent: 65, password: "secret-pw-2" },
				},
			},
		});
		assert.equal(ingest65.statusCode, 201);

		const allRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs?limit=100",
			headers: ownerHeaders,
		});
		assert.equal(allRes.statusCode, 200);
		const allLogs = allRes.json().logs as AuditLogDto[];

		const refundRow = allLogs.find((r) => r.id === rt7RefundId);
		assert.ok(refundRow, "RT-7 payment_refund row must be present");
		assert.equal(refundRow.amountKopecks, bigAmount, "BigInt > MAX_SAFE_INTEGER must serialize losslessly as string");
		assert.equal(refundRow.actorRole, "owner");

		const brokenRow = allLogs.find((r) => r.id === brokenReasonId);
		assert.ok(brokenRow, "Malformed reason row must not cause 500");
		assert.equal(brokenRow.amountKopecks, null);
		assert.equal(brokenRow.discountPercent, null);

		const injectedRow = allLogs.find((r) => r.id === injectedNoteId);
		assert.ok(injectedRow, "Note-injected row must be present");
		assert.equal(injectedRow.amountKopecks, 777000, "User note must NOT overwrite amountKopecks");
		assert.equal(injectedRow.discountPercent, null, "User note must NOT inject discountPercent");

		const meta65Row = allLogs.find((r) => r.entityId === "pay-meta-65");
		assert.ok(meta65Row, "Meta-backed discount row must be present");
		assert.equal(meta65Row.discountPercent, 65);
		assert.equal(meta65Row.amountKopecks, 150000);
		assert.equal(meta65Row.oldState?.token, "[REDACTED]");
		assert.equal(meta65Row.newState?.password, "[REDACTED]");
		assert.ok(meta65Row.details && meta65Row.meta);

		// discountMinPercent=50 must EXCLUDE 49.9%, malformed 999%, and note-injected 95%; INCLUDE 50% and 65%
		const filteredRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs?discountMinPercent=50&limit=100",
			headers: ownerHeaders,
		});
		assert.equal(filteredRes.statusCode, 200);
		const filteredLogs = filteredRes.json().logs as AuditLogDto[];
		assert.ok(filteredLogs.some((r) => r.id === rt7Pay50Id), "50% RT-7 reason row must match >=50");
		assert.ok(filteredLogs.some((r) => r.entityId === "pay-meta-65"), "65% meta row must match >=50");
		assert.equal(filteredLogs.some((r) => r.id === rt7Pay49Id), false, "49.9% row must NOT match >=50");
		assert.equal(filteredLogs.some((r) => r.id === brokenReasonId), false, "malformed 999% row must NOT match >=50");
		assert.equal(filteredLogs.some((r) => r.id === injectedNoteId), false, "note-injected 95% row must NOT match >=50");

		// Cross-tenant isolation: ORG_FOREIGN sees 0 rows from ORG_MULTI
		const foreignRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs?limit=100",
			headers: foreignOwnerHeaders,
		});
		assert.equal(foreignRes.statusCode, 200);
		assert.equal((foreignRes.json().logs as AuditLogDto[]).length, 0);
	});

	test("4. manageStaffAndRbacTool update_doctor_rate records salary_rate_change with oldState/newState in same PG18 TX", async () => {
		const res = await manageStaffAndRbacTool.handler(
			{
				action: "update_doctor_rate",
				staffId: DOCTOR_MULTI_ID,
				rateBasisPoints: 4000,
			},
			{
				organizationId: ORG_MULTI,
				userId: OWNER_ID,
				userRole: "owner",
				clinicMode: "clinic",
			},
		);
		assert.ok(
			typeof res === "object" && res !== null && "success" in res && res.success === true,
			`Expected success: true from update_doctor_rate, got ${JSON.stringify(res)}`,
		);

		const logsRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs?action=salary_rate_change&entityType=payroll&limit=20",
			headers: ownerHeaders,
		});
		assert.equal(logsRes.statusCode, 200);
		const logs = logsRes.json().logs as AuditLogDto[];
		const rateRow = logs.find((r) => r.entityId === DOCTOR_MULTI_ID);
		assert.ok(rateRow, "salary_rate_change row must exist in GET /api/audit/logs");
		assert.equal(Number(rateRow.oldState?.commissionPercent), 25);
		assert.equal(Number(rateRow.newState?.commissionPercent), 40);
		assert.equal(rateRow.newState?.rateBasisPoints, 4000);

		// Confirm DB parity in both audit_events and clinical_audit_logs
		const [ae] = await withTenantWriteCtx(ORG_MULTI, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_MULTI), eq(auditEvents.id, rateRow.id))),
		);
		const [cal] = await withTenantWriteCtx(ORG_MULTI, (tx) =>
			tx
				.select()
				.from(clinicalAuditLogs)
				.where(and(eq(clinicalAuditLogs.organizationId, ORG_MULTI), eq(clinicalAuditLogs.id, rateRow.id))),
		);
		assert.ok(ae && cal, "Both audit_events and clinical_audit_logs must share identical id in TX");
	});

	test("5. Unauth/foreign spoofed x-organization-id and direct FORCE RLS isolate audit_events and clinical_audit_logs", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_MULTI,
			organizationid: ORG_MULTI,
		};

		const unauthGet = await app.inject({
			method: "GET",
			url: "/api/audit/logs?limit=50",
			headers: spoofHeaders,
		});
		assert.equal(unauthGet.statusCode, 401, unauthGet.body);

		const unauthPost = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: { ...spoofHeaders, "content-type": "application/json" },
			payload: {
				actionType: "price_edit",
				entityType: "service",
				entityId: "svc-unauth-spoof",
			},
		});
		assert.equal(unauthPost.statusCode, 401, unauthPost.body);

		const foreignGetSpoof = await app.inject({
			method: "GET",
			url: "/api/audit/logs?limit=100",
			headers: { ...foreignOwnerHeaders, ...spoofHeaders },
		});
		assert.equal(foreignGetSpoof.statusCode, 200, foreignGetSpoof.body);
		assert.equal(foreignGetSpoof.body.includes(ORG_MULTI), false);
		assert.equal(foreignGetSpoof.body.includes("pay-meta-65"), false);
		assert.equal(
			(foreignGetSpoof.json().logs as AuditLogDto[]).every(
				(row) => row.entityId !== "pay-meta-65" && row.entityId !== DOCTOR_MULTI_ID,
			),
			true,
		);

		const spoofEntityId = "svc-foreign-spoof-b222";
		const foreignPostSpoof = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: { ...foreignOwnerHeaders, ...spoofHeaders, "content-type": "application/json" },
			payload: {
				actionType: "price_edit",
				entityType: "service",
				entityId: spoofEntityId,
				reason: "Попытка записи в чужой аудит",
			},
		});
		assert.equal(foreignPostSpoof.statusCode, 201, foreignPostSpoof.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_FOREIGN,
				selectTables: ["audit_events", "clinical_audit_logs"],
			},
			async (tx) => {
				const leakedAudit = await tx
					.select({ id: auditEvents.id })
					.from(auditEvents)
					.where(eq(auditEvents.entityId, "pay-meta-65"));
				assert.equal(leakedAudit.length, 0);

				const leakedClinical = await tx
					.select({ id: clinicalAuditLogs.id })
					.from(clinicalAuditLogs)
					.where(eq(clinicalAuditLogs.entityId, "pay-meta-65"));
				assert.equal(leakedClinical.length, 0);

				const ownSpoof = await tx
					.select({ organizationId: auditEvents.organizationId })
					.from(auditEvents)
					.where(eq(auditEvents.entityId, spoofEntityId));
				assert.equal(ownSpoof.length, 1);
				assert.equal(ownSpoof[0]?.organizationId, ORG_FOREIGN);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_MULTI,
				selectTables: ["audit_events", "clinical_audit_logs"],
			},
			async (tx) => {
				const ownMeta65 = await tx
					.select({ id: clinicalAuditLogs.id })
					.from(clinicalAuditLogs)
					.where(eq(clinicalAuditLogs.entityId, "pay-meta-65"));
				assert.equal(ownMeta65.length, 1);

				const crossSpoof = await tx
					.select({ id: auditEvents.id })
					.from(auditEvents)
					.where(eq(auditEvents.entityId, spoofEntityId));
				assert.equal(crossSpoof.length, 0);
			},
		);
	});
});
