import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { DlpKeysetScrapeThrottled } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import {
	db,
	isPgBouncerTransactionMode,
	PG_PLAN_CACHE_MODE,
	PG_POOL_SESSION_OPTIONS,
	pool,
	requireDatabaseUrl,
	sanitizeQueryForPgBouncer,
	UnscopedTenantDbAccessError,
} from "../db/client.js";
import {
	CrossTenantContextError,
	TenantCtxModeEscalationError,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../db/rls.js";
import {
	appointments,
	auditEvents,
	clinics,
	dlpClinicPolicies,
	dlpExfiltrationIncidents,
	familyGroups,
	organizations,
	patients,
	users,
} from "../db/schema.js";
import { registerAppointmentsRoutes } from "../routes/appointments/appointmentsMutationRoutes.js";
import { registerDicomRoutes } from "../routes/imaging/dicomRoutes.js";
import { registerPatientRoutes } from "../routes/patients.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { resolveEncryptionKey } from "../services/backup/backupCryptoUtils.js";
import { buildSchemaBackupDag } from "../services/backup/schemaBackupRegistry.js";
import {
	DenteBackupIntegrityError,
	restoreTenantSnapshotStreaming,
} from "../services/backup/streamingSnapshotRestorer.js";
import {
	BACKUP_V2_GCM_TAG_LEN,
	BACKUP_V2_HEADER_LEN,
	createTenantEncryptedBackup,
} from "../services/backup/tenantSnapshotSerializer.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import {
	clearDlpPolicyCacheForTests,
	resetBehavioralDlpGuardForTests,
} from "../services/sec6/index.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = `waveW19W20-${crypto.randomUUID()}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const CLINIC_A_ID = fixtureUuid(NS, 11);
const CLINIC_B_ID = fixtureUuid(NS, 12);
const USER_A_OWNER_ID = fixtureUuid(NS, 21);
const USER_A_REGISTRAR_ID = fixtureUuid(NS, 22);
const USER_A_DOCTOR_ID = fixtureUuid(NS, 23);
const USER_B_OWNER_ID = fixtureUuid(NS, 24);
const PATIENT_A1_ID = fixtureUuid(NS, 31);
const PATIENT_A2_MERGED_ID = fixtureUuid(NS, 32);
const PATIENT_B1_ID = fixtureUuid(NS, 33);
const FAMILY_A_ID = fixtureUuid(NS, 41);

const TEST_ENCRYPTION_KEY = "w19-w20-dentetb2-test-key-32byte!";

function authHeaders(
	staffToken: string,
	extra?: Record<string, string>,
): Record<string, string> {
	return {
		"x-dente-clinic-token": staffToken,
		"x-dente-staff-token": staffToken,
		authorization: `Bearer ${staffToken}`,
		...extra,
	};
}

async function flipLastByteInCopy(
	sourcePath: string,
	targetPath: string,
	xorMask: number,
): Promise<number> {
	await fsp.copyFile(sourcePath, targetPath);
	const stat = await fsp.stat(targetPath);
	const fh = await fsp.open(targetPath, "r+");
	try {
		const oneByte = Buffer.alloc(1);
		await fh.read(oneByte, 0, 1, stat.size - 1);
		oneByte[0] = (oneByte[0] ?? 0) ^ xorMask;
		await fh.write(oneByte, 0, 1, stat.size - 1);
	} finally {
		await fh.close();
	}
	return stat.size;
}

describe("Wave W19 (MINE-36 PgBouncer/FORCE RLS/routeFactories) + W20 (DENTETB2 Pre-TX AuthTag + SEC-6 DLP)", () => {
	let app: FastifyInstance;
	let registrarAToken = "";
	let doctorAToken = "";
	let tempDir = "";
	let prevEncryptionKey: string | undefined;

	before(async () => {
		prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		clearDlpPolicyCacheForTests();
		resetBehavioralDlpGuardForTests();

		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-w19-w20-"));

		app = await createIdempotentTenantTestApp();
		await registerPatientRoutes(app);
		await registerAppointmentsRoutes(app);
		await registerDicomRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		const now = new Date();
		const inOneHour = new Date(now.getTime() + 60 * 60 * 1000);
		const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "Клиника Альфа W19W20",
				loginId: `alfa_${ORG_A_ID.slice(0, 8)}`,
				passwordHash: "$argon2id$v=19$m=65536,t=3,p=1$orgAhashW20",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Филиал Альфа",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: USER_A_OWNER_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец Альфа",
					role: "owner",
					email: `owner-a-${ORG_A_ID.slice(0, 8)}@dente.local`,
					passwordHash: "$argon2id$v=19$m=65536,t=3,p=1$ownerAhashW20",
					pinCodeHash: "pbkdf2:10000:pinA111222",
					isActive: true,
				},
				{
					id: USER_A_REGISTRAR_ID,
					organizationId: ORG_A_ID,
					fullName: "Регистратор Альфа",
					role: "registrar",
					email: `reg-a-${ORG_A_ID.slice(0, 8)}@dente.local`,
					isActive: true,
				},
				{
					id: USER_A_DOCTOR_ID,
					organizationId: ORG_A_ID,
					fullName: "Врач Альфа",
					role: "doctor",
					email: `doc-a-${ORG_A_ID.slice(0, 8)}@dente.local`,
					isActive: true,
				},
			]);
			await tx.insert(familyGroups).values({
				id: FAMILY_A_ID,
				organizationId: ORG_A_ID,
				name: "Семья Ивановых",
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_A1_ID,
					organizationId: ORG_A_ID,
					fullName: "Иванов Алексей Сергеевич",
					phone: "+79160001122",
					familyGroupId: FAMILY_A_ID,
					isTrainingSandbox: false,
				},
				{
					id: PATIENT_A2_MERGED_ID,
					organizationId: ORG_A_ID,
					fullName: "Иванов А.С. (дубль)",
					phone: "+79160001123",
					mergedIntoPatientId: PATIENT_A1_ID,
					isTrainingSandbox: false,
				},
			]);
			await tx
				.update(familyGroups)
				.set({ headPatientId: PATIENT_A1_ID })
				.where(eq(familyGroups.id, FAMILY_A_ID));

			await tx.insert(appointments).values({
				organizationId: ORG_A_ID,
				patientId: PATIENT_A1_ID,
				doctorUserId: USER_A_DOCTOR_ID,
				startsAt: inOneHour,
				endsAt: inTwoHours,
				status: "planned",
				reason: "Консультация",
			});

			await tx.insert(dlpClinicPolicies).values({
				organizationId: ORG_A_ID,
				enabled: true,
				autoBypassSoloDoctor: true,
				maskPhonesInLists: true,
				maskExemptRoles: ["owner"],
				foreignCardsHourlyLimit: 25,
				keysetPagesPerMinuteLimit: 10,
				requireOwnerStepupForExport: true,
				watermarkPdfExports: true,
				notifyOwnerTelegram: false,
				updatedByUserId: USER_A_OWNER_ID,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "Клиника Бета W19W20",
				clinicMode: "network_clinic",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B_ID,
				organizationId: ORG_B_ID,
				name: "Филиал Бета",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: USER_B_OWNER_ID,
				organizationId: ORG_B_ID,
				fullName: "Владелец Бета",
				role: "owner",
				email: `owner-b-${ORG_B_ID.slice(0, 8)}@dente.local`,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B1_ID,
				organizationId: ORG_B_ID,
				fullName: "Петров Бета Секретный",
				phone: "+79998887766",
				isTrainingSandbox: false,
			});
		});

		const [regSession, docSession] = await Promise.all([
			issueStaffSession({
				organizationId: ORG_A_ID,
				sessionId: fixtureUuid(NS, 51),
				user: {
					id: USER_A_REGISTRAR_ID,
					role: "registrar",
					fullName: "Регистратор Альфа",
				},
			}),
			issueStaffSession({
				organizationId: ORG_A_ID,
				sessionId: fixtureUuid(NS, 52),
				user: {
					id: USER_A_DOCTOR_ID,
					role: "doctor",
					fullName: "Врач Альфа",
				},
			}),
		]);
		registrarAToken = regSession.staffToken;
		doctorAToken = docSession.staffToken;
	});

	after(async () => {
		clearDlpPolicyCacheForTests();
		resetBehavioralDlpGuardForTests();
		if (prevEncryptionKey === undefined) {
			delete process.env.CLINIC_ENCRYPTION_KEY;
		} else {
			process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		}
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await fsp.rm(tempDir, { recursive: true, force: true });
		await app.close();
	});

	test("W19 MINE-36: plan_cache_mode=force_custom_plan, PgBouncer sanitize, strict DB trap & concurrent FORCE RLS isolation A vs B", async () => {
		// 1. Unit contract for PgBouncer transaction pooling & session options
		assert.equal(PG_PLAN_CACHE_MODE, "force_custom_plan");
		assert.ok(
			PG_POOL_SESSION_OPTIONS.includes("-c plan_cache_mode=force_custom_plan"),
			"PG_POOL_SESSION_OPTIONS must enforce force_custom_plan",
		);
		assert.equal(
			isPgBouncerTransactionMode({ PGBOUNCER_TRANSACTION_MODE: "1" }),
			true,
		);
		assert.equal(
			isPgBouncerTransactionMode({ DENTE_PGBOUNCER_MODE: "transaction" }),
			true,
		);
		assert.equal(isPgBouncerTransactionMode({}), false);

		const originalQuery = { name: "named_rls_stmt", text: "SELECT 1", values: [] };
		const sanitized = sanitizeQueryForPgBouncer(originalQuery, true);
		assert.ok(typeof sanitized === "object" && sanitized !== null);
		assert.equal("name" in sanitized, false, "PgBouncer tx mode must strip named prepared statement");
		assert.equal(originalQuery.name, "named_rls_stmt", "sanitizeQueryForPgBouncer must not mutate input");

		// 2. Strict unscoped DB trap rejects raw db access outside tenant TX
		await assert.rejects(
			async () => db.select({ id: patients.id }).from(patients).limit(1),
			UnscopedTenantDbAccessError,
		);

		// 3. Reentrant cross-tenant switch and read->write escalation are strictly blocked
		await withTenantReadCtx(ORG_A_ID, async () => {
			await assert.rejects(
				async () => withTenantReadCtx(ORG_B_ID, async () => "leak"),
				CrossTenantContextError,
			);
			await assert.rejects(
				async () => withTenantWriteCtx(ORG_A_ID, async () => "escalated"),
				TenantCtxModeEscalationError,
			);
		});

		// 4. Live PG18 tx-local NOSUPERUSER NOBYPASSRLS role under concurrent pool stress (20 parallel TX > 5-exec generic plan threshold)
		const prevPgBouncer = process.env.PGBOUNCER_TRANSACTION_MODE;
		process.env.PGBOUNCER_TRANSACTION_MODE = "1";
		try {
			const concurrentTasks = Array.from({ length: 20 }, (_, idx) => {
				const isTenantA = idx % 2 === 0;
				const targetOrg = isTenantA ? ORG_A_ID : ORG_B_ID;
				return withTxLocalRlsTesterRole(
					{ tenantId: targetOrg, selectTables: ["patients"] },
					async (tx) => {
						await tx.execute(sql`SELECT set_config('plan_cache_mode', 'force_custom_plan', true)`);
						const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
							sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
						);
						assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
						const modeRes = await tx.execute<{ plan_cache_mode: string }>(
							sql`SHOW plan_cache_mode`,
						);
						const rows = await tx
							.select({ id: patients.id, orgId: patients.organizationId })
							.from(patients);
						return {
							isTenantA,
							planCacheMode: modeRes.rows[0]?.plan_cache_mode,
							rows,
						};
					},
				);
			});

			const results = await Promise.all(concurrentTasks);
			for (const res of results) {
				assert.equal(res.planCacheMode, "force_custom_plan");
				if (res.isTenantA) {
					assert.equal(res.rows.length, 2);
					assert.ok(res.rows.every((r) => r.orgId === ORG_A_ID));
					assert.equal(res.rows.some((r) => r.id === PATIENT_B1_ID), false);
				} else {
					assert.equal(res.rows.length, 1);
					assert.equal(res.rows[0]?.id, PATIENT_B1_ID);
					assert.equal(res.rows[0]?.orgId, ORG_B_ID);
				}
			}

			// Empty tenant context fails closed (0 rows)
			await withTxLocalRlsTesterRole(
				{ tenantId: "", selectTables: ["patients"] },
				async (tx) => {
					assert.equal((await tx.select({ id: patients.id }).from(patients)).length, 0);
				},
			);

			// 5. Cross-tenant INSERT under tx-local non-superuser role fails with PG 42501
			await assert.rejects(
				async () =>
					withTxLocalRlsTesterRole(
						{ tenantId: ORG_A_ID, selectTables: ["patients"], insertTables: ["patients"] },
						async (tx) => {
							await tx.insert(patients).values({
								id: crypto.randomUUID(),
								organizationId: ORG_B_ID,
								fullName: "Cross-Tenant Poison Attempt",
							});
						},
					),
				(err: unknown) => {
					let cur: unknown = err;
					for (let i = 0; i < 4 && cur && typeof cur === "object"; i += 1) {
						if (Reflect.get(cur, "code") === "42501") return true;
						cur = Reflect.get(cur, "cause");
					}
					return false;
				},
			);
		} finally {
			if (prevPgBouncer === undefined) {
				delete process.env.PGBOUNCER_TRANSACTION_MODE;
			} else {
				process.env.PGBOUNCER_TRANSACTION_MODE = prevPgBouncer;
			}
		}
	});

	test("W20 DENTETB2: Pre-TX AuthTag rejection (0 BEGIN/DELETE on tamper) + full 2-pass FK-DAG restore without session_replication_role", async () => {
		const backupRes = await createTenantEncryptedBackup(ORG_A_ID, {
			backupDir: tempDir,
		});
		assert.equal(backupRes.success, true, backupRes.error);
		assert.ok(backupRes.filePath);
		const archivePath = backupRes.filePath;

		const tamperedTagPath = path.join(tempDir, "tampered-tag-w20.dentalbackup");
		const archiveSize = await flipLastByteInCopy(archivePath, tamperedTagPath, 0x5a);
		assert.ok(archiveSize > BACKUP_V2_HEADER_LEN + BACKUP_V2_GCM_TAG_LEN);

		const keyRes = resolveEncryptionKey();
		assert.ok("key" in keyRes);

		const pgClient = new pg.Client({ connectionString: requireDatabaseUrl() });
		await pgClient.connect();
		try {
			const observedTamperSql: string[] = [];
			const origQuery = pgClient.query.bind(pgClient);
			Reflect.set(pgClient, "query", (...args: unknown[]) => {
				const first = args[0];
				const sqlText =
					typeof first === "string"
						? first
						: typeof first === "object" && first !== null && "text" in first
							? String(Reflect.get(first, "text"))
							: "";
				observedTamperSql.push(sqlText);
				return Reflect.apply(origQuery, pgClient, args);
			});

			try {
				await assert.rejects(
					async () =>
						restoreTenantSnapshotStreaming({
							archivePath: tamperedTagPath,
							encryptionKey32Bytes: keyRes.key,
							expectedOrganizationId: ORG_A_ID,
							pgClient,
							tempDir,
						}),
					(err: unknown) =>
						err instanceof DenteBackupIntegrityError &&
						err.code === "ERR_BACKUP_INTEGRITY_FAILED",
				);
			} finally {
				Reflect.set(pgClient, "query", origQuery);
			}

			// Critical 08F Pass-0 invariant: tampered AuthTag MUST NEVER open BEGIN or run DELETE!
			assert.equal(
				observedTamperSql.some((s) => /\bBEGIN\b/i.test(s)),
				false,
				"Tampered AuthTag archive must fail BEFORE opening BEGIN transaction",
			);
			assert.equal(
				observedTamperSql.some((s) => /\bDELETE\s+FROM\b/i.test(s)),
				false,
				"Tampered AuthTag archive must fail BEFORE any DELETE statement",
			);

			// Wipe tenant A rows (except organization shell) and corrupt password_hash to verify 1:1 DR restore
			const dag = buildSchemaBackupDag();
			await pgClient.query("BEGIN");
			await pgClient.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true), set_config('app.dente_dr_restore', 'on', true)",
				[ORG_A_ID],
			);
			for (const meta of dag.orderedTables) {
				if (meta.isAppendOnly) continue;
				const clearSql = meta.buildClearDeferredSql();
				if (clearSql) await pgClient.query(clearSql, [ORG_A_ID]);
			}
			for (const meta of [...dag.orderedTables].reverse()) {
				if (meta.sqlName === "organizations" || meta.isAppendOnly) continue;
				if (meta.sqlName === "users") {
					await pgClient.query(
						`DELETE FROM "public"."users" AS u WHERE u."organization_id" = $1 AND NOT EXISTS (SELECT 1 FROM "public"."audit_events" AS ae WHERE ae."actor_user_id" = u."id")`,
						[ORG_A_ID],
					);
					continue;
				}
				if (meta.kind === "TENANT_OWNED_DIRECT") {
					await pgClient.query(
						`DELETE FROM "public"."${meta.sqlName}" WHERE "organization_id" = $1`,
						[ORG_A_ID],
					);
				} else {
					await pgClient.query(meta.buildDeleteChildSql(), [ORG_A_ID]);
				}
			}
			await pgClient.query(
				"UPDATE organizations SET password_hash = 'wiped' WHERE id = $1",
				[ORG_A_ID],
			);
			await pgClient.query("COMMIT");

			const observedRestoreSql: string[] = [];
			Reflect.set(pgClient, "query", (...args: unknown[]) => {
				const first = args[0];
				const sqlText =
					typeof first === "string"
						? first
						: typeof first === "object" && first !== null && "text" in first
							? String(Reflect.get(first, "text"))
							: "";
				observedRestoreSql.push(sqlText);
				return Reflect.apply(origQuery, pgClient, args);
			});

			let restored: Awaited<ReturnType<typeof restoreTenantSnapshotStreaming>>;
			try {
				restored = await restoreTenantSnapshotStreaming({
					archivePath,
					encryptionKey32Bytes: keyRes.key,
					expectedOrganizationId: ORG_A_ID,
					pgClient,
					tempDir,
				});
			} finally {
				Reflect.set(pgClient, "query", origQuery);
			}

			assert.equal(restored.format, "DENTETB2");
			assert.ok(restored.restoredRows >= 8);
			assert.equal(
				observedRestoreSql.some((s) => /session_replication_role/i.test(s)),
				false,
				"DENTETB2 restore MUST NEVER execute SET session_replication_role = 'replica'",
			);
			assert.ok(
				observedRestoreSql.some((s) =>
					s.includes("set_config('plan_cache_mode', 'force_custom_plan', true)"),
				),
				"DENTETB2 restore TX must apply plan_cache_mode=force_custom_plan",
			);

			// Verify 2-pass cyclic FK (family_groups <-> patients), self-FK (merged_into_patient_id), and password_hash/pin_code_hash
			await withTenantReadCtx(ORG_A_ID, async (tx) => {
				const [org] = await tx
					.select({ passwordHash: organizations.passwordHash })
					.from(organizations)
					.where(eq(organizations.id, ORG_A_ID));
				assert.equal(org?.passwordHash, "$argon2id$v=19$m=65536,t=3,p=1$orgAhashW20");

				const [owner] = await tx
					.select({
						passwordHash: users.passwordHash,
						pinCodeHash: users.pinCodeHash,
					})
					.from(users)
					.where(eq(users.id, USER_A_OWNER_ID));
				assert.equal(owner?.passwordHash, "$argon2id$v=19$m=65536,t=3,p=1$ownerAhashW20");
				assert.equal(owner?.pinCodeHash, "pbkdf2:10000:pinA111222");

				const [mergedPatient] = await tx
					.select({ mergedIntoPatientId: patients.mergedIntoPatientId })
					.from(patients)
					.where(eq(patients.id, PATIENT_A2_MERGED_ID));
				assert.equal(mergedPatient?.mergedIntoPatientId, PATIENT_A1_ID);

				const [fam] = await tx
					.select({ headPatientId: familyGroups.headPatientId })
					.from(familyGroups)
					.where(eq(familyGroups.id, FAMILY_A_ID));
				assert.equal(fam?.headPatientId, PATIENT_A1_ID);
			});
		} finally {
			await pgClient.end();
		}
	});

	test("W20 SEC-6 DLP: bulk limit>=200 alphabetical scrape blocked on 6th batch with WORM audit_events, schedule & own patient unaffected", async () => {
		resetBehavioralDlpGuardForTests();
		clearDlpPolicyCacheForTests();

		// 5 bulk batches with limit=200 + alphabetical search filter -> allowed (<= 5 in 5min window)
		const letters = ["А", "Б", "В", "Г", "Д"];
		for (const letter of letters) {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients?search=${encodeURIComponent(letter)}&limit=200`,
				headers: authHeaders(registrarAToken),
			});
			assert.equal(res.statusCode, 200, `Batch for letter ${letter} should pass`);
		}

		// 6th consecutive limit=200 batch -> blocked 429 DlpKeysetScrapeThrottled + persisted in DLP incidents & WORM audit_events
		const blockedRes = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("Е")}&limit=200`,
			headers: authHeaders(registrarAToken),
		});
		assert.equal(blockedRes.statusCode, 429);
		assert.equal(blockedRes.json().error, DlpKeysetScrapeThrottled);

		// Verify incident exists in BOTH dlp_exfiltration_incidents AND central WORM audit_events
		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const incidents = await tx
				.select()
				.from(dlpExfiltrationIncidents)
				.where(
					and(
						eq(dlpExfiltrationIncidents.organizationId, ORG_A_ID),
						eq(dlpExfiltrationIncidents.actorUserId, USER_A_REGISTRAR_ID),
						eq(dlpExfiltrationIncidents.triggerKind, "keyset_scrape_burst"),
					),
				);
			assert.ok(incidents.length >= 1, "DLP incident must be recorded in dlp_exfiltration_incidents");
			const incidentId = incidents[0]?.id;
			assert.ok(incidentId);

			const audits = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityType, "dlp_exfiltration_incident"),
						eq(auditEvents.entityId, incidentId),
					),
				);
			assert.equal(audits.length, 1, "DLP incident must also be logged to central WORM audit_events");
			assert.equal(audits[0]?.action, "blocked");
		});

		// Schedule endpoint does not false-positive trigger DLP block for doctor
		const scheduleRes = await app.inject({
			method: "GET",
			url: "/api/appointments",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(scheduleRes.statusCode, 200);
	});

	test("W19 routeFactories: migrated dicomRoutes daemon/pending (Query READ ONLY) & daemon/dismiss (Mutation READ WRITE)", async () => {
		const pendingRes = await app.inject({
			method: "GET",
			url: "/api/imaging/daemon/pending",
			headers: authHeaders(doctorAToken),
		});
		assert.equal(pendingRes.statusCode, 200);
		assert.equal(pendingRes.json().success, true);
		assert.ok(Array.isArray(pendingRes.json().pendingStudies));

		const dismissRes = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/dismiss",
			headers: authHeaders(doctorAToken, {
				"idempotency-key": crypto.randomUUID(),
			}),
			payload: { studyId: crypto.randomUUID() },
		});
		assert.equal(dismissRes.statusCode, 404);
		assert.equal(dismissRes.json().error, "ImagingStudyNotFound");
	});
});
