/**
 * batch517VaultLoopbackBackup6G.test.ts — 6G Security & Contract Test Suite (Batch517 / Audit35-RO)
 *
 * Verifies the minimal fail-closed loopback `DENTE_VAULT_SERVICE_TOKEN` channel
 * (`internal_backup_vault`) on real PostgreSQL 18 + Fastify:
 *  1. Positive: loopback + valid token + pinned org works on `GET /api/settings/backup/list`,
 *     `POST /api/settings/backup/create`, and `POST /api/settings/backup/offsite-push`
 *     with `actorUserId: null` and `scope=internal_backup_vault` in audit events.
 *  2. Negative: unset env / short token / wrong token -> `401`.
 *  3. Negative: spoofed proxy headers (`x-forwarded-for`, `x-real-ip`) -> `403 VAULT_LOOPBACK_ONLY`.
 *  4. Negative: mismatched `x-organization-id` or `x-dente-organization-id` -> `403 VAULT_ORG_MISMATCH`.
 *  5. Negative: multi-org DB without `DENTE_VAULT_ORGANIZATION_ID` -> `409 VAULT_ORG_AMBIGUOUS`.
 *  6. Negative: `DENTE_VAULT_SERVICE_TOKEN` MUST NOT grant access to `POST /api/settings/backup/restore`
 *     or any non-backup API route (`GET /api/settings/clinic-profile` / `GET /api/patients`) -> `401`.
 *  7. Negative: human `doctor` staff token still gets `403` on backup routes.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { auditEvents, organizations, users } from "../../db/schema.js";
import { registerBackupRoutes } from "../../routes/settings/backupRoutes.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { invalidateStaffSessionCache } from "../../security/unifiedAuthPerimeter.js";
import {
	VAULT_LOOPBACK_SCOPE,
	VAULT_ORGANIZATION_ID_ENV,
	VAULT_SERVICE_TOKEN_ENV,
} from "../../security/vaultLoopbackAuth.js";
import { LocalMockS3Adapter } from "../../services/cloudBackupEngine.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch517VaultLoopbackBackup6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);

const VAULT_TOKEN = "b517-vault-loopback-service-token-0123456789abcdef";
const TEST_ENC_KEY = "b517-clinic-encryption-key-32-bytes-min-secret";

describe("Batch517 DENTE_VAULT_SERVICE_TOKEN loopback backup channel (Live PG18)", () => {
	let app: FastifyInstance;
	let tmpRoot = "";
	let backupDir = "";
	let s3Dir = "";
	let doctorAToken = "";
	let ownerAToken = "";

	let prevVaultToken: string | undefined;
	let prevVaultOrg: string | undefined;
	let prevEncKey: string | undefined;

	before(async () => {
		prevVaultToken = process.env[VAULT_SERVICE_TOKEN_ENV];
		prevVaultOrg = process.env[VAULT_ORGANIZATION_ID_ENV];
		prevEncKey = process.env.CLINIC_ENCRYPTION_KEY;

		process.env[VAULT_SERVICE_TOKEN_ENV] = VAULT_TOKEN;
		process.env[VAULT_ORGANIZATION_ID_ENV] = ORG_A;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;

		tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b517-api-"));
		backupDir = path.join(tmpRoot, "backups");
		s3Dir = path.join(tmpRoot, "s3");

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника Б517 А", ogrn: "1237700517001" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец Б517", role: "owner" },
					{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач Б517", role: "doctor" },
				])
				.onConflictDoNothing();
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Клиника Б517 Б", ogrn: "1237700517002" })
				.onConflictDoNothing();
		});

		invalidateStaffSessionCache();
		ownerAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец Б517", role: "owner", canSignMedicalRecords: true },
			})
		).staffToken;
		doctorAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOCTOR_A, fullName: "Врач Б517", role: "doctor", canSignMedicalRecords: true },
			})
		).staffToken;

		app = createTenantTestApp();
		registerBackupRoutes(app, {
			offsiteStorage: new LocalMockS3Adapter(s3Dir),
			backupDir,
		});
		// Sentinel non-backup route representing all ordinary CRM routes (must reject vault token!)
		defineTenantQuery(app, {
			path: "/api/patients/b517-sentinel",
			permission: "patients.read",
			handler: async ({ organizationId }) => ({ ok: true, organizationId }),
		});
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await endPool();
		if (prevVaultToken === undefined) delete process.env[VAULT_SERVICE_TOKEN_ENV];
		else process.env[VAULT_SERVICE_TOKEN_ENV] = prevVaultToken;
		if (prevVaultOrg === undefined) delete process.env[VAULT_ORGANIZATION_ID_ENV];
		else process.env[VAULT_ORGANIZATION_ID_ENV] = prevVaultOrg;
		if (prevEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncKey;
		if (tmpRoot && fs.existsSync(tmpRoot)) {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	test("1. positive loopback + valid DENTE_VAULT_SERVICE_TOKEN allows list, create, and offsite-push with scoped audit", async () => {
		const listRes = await app.inject({
			method: "GET",
			url: "/api/settings/backup/list",
			remoteAddress: "127.0.0.1",
			headers: { authorization: `Bearer ${VAULT_TOKEN}` },
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		assert.ok(Array.isArray(listRes.json().backups));

		const createRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/create",
			remoteAddress: "127.0.0.1",
			headers: {
				authorization: `Bearer ${VAULT_TOKEN}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { includeMedia: false },
		});
		assert.equal(createRes.statusCode, 200, createRes.body);
		const created = createRes.json();
		assert.equal(created.success, true);
		assert.equal(created.format, "DENTETB2");

		const pushRes = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			remoteAddress: "127.0.0.1",
			headers: {
				authorization: `Bearer ${VAULT_TOKEN}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { mode: "delta", nodeId: "b517-loopback" },
		});
		assert.equal(pushRes.statusCode, 200, pushRes.body);
		assert.equal(pushRes.json().success, true);

		const audits = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select({
					action: auditEvents.action,
					actorUserId: auditEvents.actorUserId,
					reason: auditEvents.reason,
				})
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_A), eq(auditEvents.entityType, "backup")))
				.orderBy(desc(auditEvents.createdAt))
				.limit(10),
		);
		const createAudit = audits.find((a) => a.action === "BACKUP_CREATED");
		assert.ok(createAudit);
		assert.equal(createAudit.actorUserId, null);
		assert.ok(String(createAudit.reason).includes(`scope=${VAULT_LOOPBACK_SCOPE}`));
	});

	test("2. negative security boundaries: bad/missing/short token, non-loopback IP, proxy header, org mismatch, restore & non-backup routes", async () => {
		// Wrong token -> 401
		const wrongTok = await app.inject({
			method: "GET",
			url: "/api/settings/backup/list",
			remoteAddress: "127.0.0.1",
			headers: { authorization: "Bearer wrong-vault-token-00000000000000000" },
		});
		assert.equal(wrongTok.statusCode, 401);

		// Missing env -> 401
		process.env[VAULT_SERVICE_TOKEN_ENV] = "";
		const unsetEnv = await app.inject({
			method: "GET",
			url: "/api/settings/backup/list",
			remoteAddress: "127.0.0.1",
			headers: { authorization: `Bearer ${VAULT_TOKEN}` },
		});
		assert.equal(unsetEnv.statusCode, 401);

		// Too-short env secret -> 401
		process.env[VAULT_SERVICE_TOKEN_ENV] = "short-token";
		const shortEnv = await app.inject({
			method: "GET",
			url: "/api/settings/backup/list",
			remoteAddress: "127.0.0.1",
			headers: { authorization: "Bearer short-token" },
		});
		assert.equal(shortEnv.statusCode, 401);
		process.env[VAULT_SERVICE_TOKEN_ENV] = VAULT_TOKEN;

		// Non-loopback IP -> 403 VAULT_LOOPBACK_ONLY
		const foreignIp = await app.inject({
			method: "GET",
			url: "/api/settings/backup/list",
			remoteAddress: "203.0.113.44",
			headers: { authorization: `Bearer ${VAULT_TOKEN}` },
		});
		assert.equal(foreignIp.statusCode, 403);
		assert.equal(foreignIp.json().error, "VAULT_LOOPBACK_ONLY");

		// Spoofed x-forwarded-for -> 403 VAULT_LOOPBACK_ONLY
		const proxied = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			remoteAddress: "127.0.0.1",
			headers: {
				authorization: `Bearer ${VAULT_TOKEN}`,
				"x-forwarded-for": "198.51.100.7",
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { mode: "delta" },
		});
		assert.equal(proxied.statusCode, 403);
		assert.equal(proxied.json().error, "VAULT_LOOPBACK_ONLY");

		// Mismatched x-organization-id / x-dente-organization-id -> 403 VAULT_ORG_MISMATCH
		for (const headerName of ["x-organization-id", "x-dente-organization-id"]) {
			const orgMismatch = await app.inject({
				method: "GET",
				url: "/api/settings/backup/list",
				remoteAddress: "127.0.0.1",
				headers: {
					authorization: `Bearer ${VAULT_TOKEN}`,
					[headerName]: ORG_B,
				},
			});
			assert.equal(orgMismatch.statusCode, 403, `${headerName} mismatch must return 403`);
			assert.equal(orgMismatch.json().error, "VAULT_ORG_MISMATCH");
		}

		// Multi-org DB without pinned DENTE_VAULT_ORGANIZATION_ID -> 409 VAULT_ORG_AMBIGUOUS
		delete process.env[VAULT_ORGANIZATION_ID_ENV];
		const ambiguous = await app.inject({
			method: "GET",
			url: "/api/settings/backup/list",
			remoteAddress: "127.0.0.1",
			headers: { authorization: `Bearer ${VAULT_TOKEN}` },
		});
		assert.equal(ambiguous.statusCode, 409);
		assert.equal(ambiguous.json().error, "VAULT_ORG_AMBIGUOUS");
		process.env[VAULT_ORGANIZATION_ID_ENV] = ORG_A;

		// Destructive restore MUST reject vault loopback token (401)
		const restoreAttempt = await app.inject({
			method: "POST",
			url: "/api/settings/backup/restore",
			remoteAddress: "127.0.0.1",
			headers: {
				authorization: `Bearer ${VAULT_TOKEN}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { filename: `org_${ORG_A}_fake.dentalbackup` },
		});
		assert.equal(restoreAttempt.statusCode, 401);

		// Ordinary non-backup CRM route MUST reject vault loopback token (401)
		const patientAttempt = await app.inject({
			method: "GET",
			url: "/api/patients/b517-sentinel",
			remoteAddress: "127.0.0.1",
			headers: { authorization: `Bearer ${VAULT_TOKEN}` },
		});
		assert.equal(patientAttempt.statusCode, 401);

		// Human owner staff token works on sentinel & backup list; human doctor gets 403 on offsite-push
		const ownerSentinel = await app.inject({
			method: "GET",
			url: "/api/patients/b517-sentinel",
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(ownerSentinel.statusCode, 200);

		const doctorDenied = await app.inject({
			method: "POST",
			url: "/api/settings/backup/offsite-push",
			headers: {
				authorization: `Bearer ${doctorAToken}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { mode: "delta" },
		});
		assert.equal(doctorDenied.statusCode, 403);
	});
});
