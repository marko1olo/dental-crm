/**
 * @file apps/api/src/tests/ai/batch547UntrustedTaintPersistence6G.test.ts
 * @description 6G PostgreSQL 18 + FORCE RLS tests for `untrustedDataGuard` persistence:
 *   1. Persist -> RAM clear -> hydrate restores taint & blocks direct action (403 TAINT_LOCKED).
 *   2. Concurrent separate-TX taint writes merge monotonically via FOR UPDATE G-Set union.
 *   3. Empty label array never clears/shrinks persisted DB taint labels.
 *   4. Cross-tenant isolation under NOSUPERUSER NOBYPASSRLS prevents read/write leaks.
 *   5. Soft-deleted session returns found=false and never hydrates taint or userId.
 *   6. computeNewTaintLabels detects only genuinely new non-empty labels.
 */

import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import Fastify from "fastify";
import { and, eq } from "drizzle-orm";
import {
	clearSessionUntrustedTaint,
	computeNewTaintLabels,
	getSessionTaintLabels,
	hydrateSessionUntrustedTaintFromDb,
	isSessionUntrustedTainted,
	markSessionUntrustedTainted,
	persistSessionUntrustedTaintInTx,
} from "../../ai/c1c4/untrustedDataGuard.js";
import { copilotEventLog, copilotSessions, organizations, users } from "../../db/schema.js";
import { registerAgentRoutes } from "../../routes/agentRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch547TaintPersist";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOC_A = fixtureUuid(NS, 10);
const DOC_B = fixtureUuid(NS, 11);
const SESSION_PERSIST = fixtureUuid(NS, 20);
const SESSION_CONCURRENT = fixtureUuid(NS, 21);
const SESSION_DELETED = fixtureUuid(NS, 22);
const PATIENT_A = fixtureUuid(NS, 30);

describe("Batch547 — untrustedDataGuard PG18 persistence, concurrency & cross-tenant RLS (6G)", () => {
	let clinicTokenA = "";
	let tokenDocA = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Batch547 Clinic A" });
			await tx.insert(users).values({
				id: DOC_A,
				organizationId: ORG_A,
				email: "doc-a-b547@test.local",
				fullName: "Врач Тест А",
				role: "doctor",
				passwordHash: "unused",
				isActive: true,
			});
			await tx.insert(copilotSessions).values([
				{
					id: SESSION_PERSIST,
					organizationId: ORG_A,
					userId: DOC_A,
					title: "Сессия сохранения taint",
					taintedLabels: [],
				},
				{
					id: SESSION_CONCURRENT,
					organizationId: ORG_A,
					userId: DOC_A,
					title: "Сессия конкурентного слияния",
					taintedLabels: [],
				},
				{
					id: SESSION_DELETED,
					organizationId: ORG_A,
					userId: DOC_A,
					title: "Удалённая сессия",
					taintedLabels: ["deleted_session_secret_label"],
					deletedAt: new Date(),
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Batch547 Clinic B" });
			await tx.insert(users).values({
				id: DOC_B,
				organizationId: ORG_B,
				email: "doc-b-b547@test.local",
				fullName: "Врач Тест Б",
				role: "doctor",
				passwordHash: "unused",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		tokenDocA = signToken(
			{ organizationId: ORG_A, userId: DOC_A, role: "doctor" },
			secret,
			3600,
		);
	});

	afterEach(() => {
		clearSessionUntrustedTaint(SESSION_PERSIST);
		clearSessionUntrustedTaint(SESSION_CONCURRENT);
		clearSessionUntrustedTaint(SESSION_DELETED);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. Persists taint to copilot_sessions + copilot_event_log, survives RAM wipe, and blocks /api/agent/action with 403 TAINT_LOCKED", async () => {
		const saved = await withFixtureTenant(ORG_A, (tx) =>
			persistSessionUntrustedTaintInTx(
				tx,
				ORG_A,
				SESSION_PERSIST,
				["mcp:external_pdf"],
				{ userId: DOC_A, runtimeMode: "web_browser" },
			),
		);
		assert.deepEqual(saved, ["mcp:external_pdf"]);

		// Simulate server restart: wipe in-memory guard cache completely
		clearSessionUntrustedTaint(SESSION_PERSIST);
		assert.equal(isSessionUntrustedTainted(SESSION_PERSIST), false);

		const hydrated = await withFixtureTenant(ORG_A, (tx) =>
			hydrateSessionUntrustedTaintFromDb(tx, ORG_A, SESSION_PERSIST),
		);
		assert.equal(hydrated.found, true);
		assert.equal(hydrated.userId, DOC_A);
		assert.equal(hydrated.tainted, true);
		assert.deepEqual(hydrated.taintedLabels, ["mcp:external_pdf"]);
		assert.equal(isSessionUntrustedTainted(SESSION_PERSIST), true);

		const eventRows = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({
					eventType: copilotEventLog.eventType,
					taintedLabels: copilotEventLog.taintedLabels,
				})
				.from(copilotEventLog)
				.where(
					and(
						eq(copilotEventLog.organizationId, ORG_A),
						eq(copilotEventLog.sessionId, SESSION_PERSIST),
					),
				),
		);
		assert.ok(eventRows.length >= 1);
		assert.deepEqual(eventRows[0]?.taintedLabels, ["mcp:external_pdf"]);

		// Wipe RAM again and verify HTTP route hydrates from PG18 and enforces 403 TAINT_LOCKED
		clearSessionUntrustedTaint(SESSION_PERSIST);
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();
		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: tokenDocA,
					"Content-Type": "application/json",
				},
				payload: {
					sessionId: SESSION_PERSIST,
					toolName: "update_tooth_status",
					args: { patientId: PATIENT_A, toothNumber: 36, state: "caries" },
					confirmed: true,
				},
			});
			assert.equal(res.statusCode, 403, res.body);
			assert.equal((res.json() as { code?: string }).code, "TAINT_LOCKED");
		} finally {
			await app.close();
		}
	});

	it("2. Concurrent taint writes merge monotonically without losing labels, and empty array never clears taint", async () => {
		const [res1, res2] = await Promise.all([
			withFixtureTenant(ORG_A, (tx) =>
				persistSessionUntrustedTaintInTx(
					tx,
					ORG_A,
					SESSION_CONCURRENT,
					["skill_script:alpha"],
					{ userId: DOC_A, runtimeMode: "web_browser" },
				),
			),
			withFixtureTenant(ORG_A, (tx) =>
				persistSessionUntrustedTaintInTx(
					tx,
					ORG_A,
					SESSION_CONCURRENT,
					["mcp_resource:beta"],
					{ userId: DOC_A, runtimeMode: "web_browser" },
				),
			),
		]);
		assert.ok(res1.length >= 1 && res2.length >= 1);

		// Calling persist with [] must NEVER erase persisted labels in PG18
		const afterEmpty = await withFixtureTenant(ORG_A, (tx) =>
			persistSessionUntrustedTaintInTx(tx, ORG_A, SESSION_CONCURRENT, [], {
				userId: DOC_A,
			}),
		);
		assert.deepEqual([...afterEmpty].sort(), ["mcp_resource:beta", "skill_script:alpha"]);

		clearSessionUntrustedTaint(SESSION_CONCURRENT);
		const reloaded = await withFixtureTenant(ORG_A, (tx) =>
			hydrateSessionUntrustedTaintFromDb(tx, ORG_A, SESSION_CONCURRENT),
		);
		assert.equal(reloaded.found, true);
		assert.equal(reloaded.tainted, true);
		assert.deepEqual([...reloaded.taintedLabels].sort(), ["mcp_resource:beta", "skill_script:alpha"]);
	});

	it("3. Cross-tenant isolation under NOSUPERUSER NOBYPASSRLS blocks ORG_B from reading or mutating ORG_A taint", async () => {
		// Ensure ORG_A session has a label first
		markSessionUntrustedTainted(SESSION_PERSIST, "mcp:org_a_only");
		await withFixtureTenant(ORG_A, (tx) =>
			persistSessionUntrustedTaintInTx(tx, ORG_A, SESSION_PERSIST, ["mcp:org_a_only"], {
				userId: DOC_A,
			}),
		);
		clearSessionUntrustedTaint(SESSION_PERSIST);

		const foreignHydrate = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["copilot_sessions"] },
			(tx) => hydrateSessionUntrustedTaintFromDb(tx, ORG_B, SESSION_PERSIST),
		);
		assert.equal(foreignHydrate.found, false);
		assert.equal(foreignHydrate.userId, null);
		assert.equal(foreignHydrate.tainted, false);
		assert.deepEqual(foreignHydrate.taintedLabels, []);
		assert.equal(isSessionUntrustedTainted(SESSION_PERSIST), false);

		const foreignPersist = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["copilot_sessions"],
				updateTables: ["copilot_sessions"],
			},
			(tx) =>
				persistSessionUntrustedTaintInTx(
					tx,
					ORG_B,
					SESSION_PERSIST,
					["evil:cross_tenant"],
					{ userId: DOC_B },
				),
		);
		assert.deepEqual(foreignPersist, []);

		// App-level defense-in-depth: even if tx RLS context is ORG_A, mismatched organizationId=ORG_B must fail closed
		const mismatchedOrgArg = await withFixtureTenant(ORG_A, (tx) =>
			hydrateSessionUntrustedTaintFromDb(tx, ORG_B, SESSION_PERSIST),
		);
		assert.equal(mismatchedOrgArg.found, false);
		assert.equal(mismatchedOrgArg.userId, null);
		assert.equal(mismatchedOrgArg.tainted, false);
		assert.deepEqual(mismatchedOrgArg.taintedLabels, []);
		assert.equal(isSessionUntrustedTainted(SESSION_PERSIST), false);

		// Verify ORG_A row was untouched by ORG_B
		clearSessionUntrustedTaint(SESSION_PERSIST);
		const verifyOrgA = await withFixtureTenant(ORG_A, (tx) =>
			hydrateSessionUntrustedTaintFromDb(tx, ORG_A, SESSION_PERSIST),
		);
		assert.equal(verifyOrgA.taintedLabels.includes("evil:cross_tenant"), false);
		assert.equal(verifyOrgA.taintedLabels.includes("mcp:org_a_only"), true);
	});

	it("4. Soft-deleted session returns found=false and never hydrates taint or owner userId", async () => {
		const res = await withFixtureTenant(ORG_A, (tx) =>
			hydrateSessionUntrustedTaintFromDb(tx, ORG_A, SESSION_DELETED),
		);
		assert.equal(res.found, false);
		assert.equal(res.userId, null);
		assert.equal(res.tainted, false);
		assert.deepEqual(getSessionTaintLabels(SESSION_DELETED), []);
	});

	it("5. computeNewTaintLabels detects only genuinely new non-empty labels", () => {
		assert.deepEqual(
			computeNewTaintLabels(["a", "b"], ["b", "c", "", "   ", "d"]),
			["c", "d"],
		);
		assert.deepEqual(computeNewTaintLabels(["a", "b"], ["a", "b"]), []);
	});

	it("6. Bounded taint_labels JSONB pins taint_overflow_locked when exceeding 64 labels (Audit41-RO §2.9)", async () => {
		const overflowLabels = Array.from({ length: 80 }, (_, idx) => `ext:src_${idx}`);
		const saved = await withFixtureTenant(ORG_A, (tx) =>
			persistSessionUntrustedTaintInTx(
				tx,
				ORG_A,
				SESSION_CONCURRENT,
				overflowLabels,
				{ userId: DOC_A, runtimeMode: "web_browser" },
			),
		);
		assert.ok(saved.length <= 64, `Expected <= 64 labels, got ${saved.length}`);
		assert.equal(saved.includes("taint_overflow_locked"), true);

		clearSessionUntrustedTaint(SESSION_CONCURRENT);
		const reloaded = await withFixtureTenant(ORG_A, (tx) =>
			hydrateSessionUntrustedTaintFromDb(tx, ORG_A, SESSION_CONCURRENT),
		);
		assert.equal(reloaded.tainted, true);
		assert.equal(reloaded.taintedLabels.includes("taint_overflow_locked"), true);
		assert.ok(reloaded.taintedLabels.length <= 64);
	});
});
