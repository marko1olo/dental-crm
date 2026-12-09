import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import zlib from "node:zlib";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { db, pool, requireDatabaseUrl } from "../../../db/client.js";
import { organizations, patients } from "../../../db/schema.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { resolveEncryptionKey } from "../backupCryptoUtils.js";
import { restoreTenantSnapshotStreaming } from "../streamingSnapshotRestorer.js";
import {
	BACKUP_FORMAT_V2,
	BACKUP_V2_HEADER_LEN,
	BACKUP_V2_MAGIC,
	createTenantEncryptedBackup,
} from "../tenantSnapshotSerializer.js";

const FIXTURE_ORG = fixtureUuid(import.meta.url, 0);
const FIXTURE_PATIENT = fixtureUuid(import.meta.url, 1);

function resolveOrProvisionTestKey(): { key: Buffer; restoreEnv: () => void } {
	const existing = resolveEncryptionKey();
	if ("key" in existing) {
		return { key: existing.key, restoreEnv: () => {} };
	}
	const prev = process.env.CLINIC_ENCRYPTION_KEY;
	process.env.CLINIC_ENCRYPTION_KEY = "wave-b1-streaming-restorer-32byte-key";
	const afterSet = resolveEncryptionKey();
	if (!("key" in afterSet)) {
		throw new Error(afterSet.error);
	}
	return {
		key: afterSet.key,
		restoreEnv: () => {
			if (prev === undefined) {
				delete process.env.CLINIC_ENCRYPTION_KEY;
			} else {
				process.env.CLINIC_ENCRYPTION_KEY = prev;
			}
		},
	};
}

function buildEncryptedArchiveWithFrames(
	frames: readonly Record<string, unknown>[],
	tableCount: number,
	encryptionKey: Buffer,
): Buffer {
	const ndjson = `${frames.map((f) => JSON.stringify(f)).join("\n")}\n`;
	const compressed = zlib.gzipSync(Buffer.from(ndjson, "utf8"));
	const salt = crypto.randomBytes(16);
	const iv = crypto.randomBytes(12);
	const headerBuf = Buffer.alloc(BACKUP_V2_HEADER_LEN);
	BACKUP_V2_MAGIC.copy(headerBuf, 0);
	salt.copy(headerBuf, 8);
	iv.copy(headerBuf, 24);
	headerBuf.writeUInt32BE(tableCount, 36);
	headerBuf.writeUInt32BE(0, 40);

	const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
	cipher.setAAD(headerBuf);
	const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
	const authTag = cipher.getAuthTag();
	return Buffer.concat([headerBuf, encrypted, authTag]);
}

describe("Wave B1: streamingSnapshotRestorer migrationHead guard & fsync backup", () => {
	let dbAvailable = false;
	let tempDir = "";

	before(async () => {
		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b1-restore-"));
		try {
			await pool.query("SELECT 1");
			dbAvailable = true;

			await purgeFixtureOrganizations([FIXTURE_ORG]);
			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: FIXTURE_ORG,
						name: "Backup Guard Clinic",
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: FIXTURE_PATIENT,
						organizationId: FIXTURE_ORG,
						fullName: "Existing Preserved Patient",
					})
					.onConflictDoNothing();
			});
		} catch (err: unknown) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		if (dbAvailable) {
			try {
				await purgeFixtureOrganizations([FIXTURE_ORG]);
			} catch (err: unknown) {
				process.stderr.write(
					`[streamingSnapshotRestorerMigrationHead.test] cleanup err: ${String(err)}\n`,
				);
			}
		}
		if (tempDir) {
			try {
				await fsp.rm(tempDir, { recursive: true, force: true });
			} catch (rmErr: unknown) {
				process.stderr.write(
					`[streamingSnapshotRestorerMigrationHead.test] tempDir cleanup err: ${String(rmErr)}\n`,
				);
			}
		}
	});

	test("rejects archive with future migrationHead BEFORE BEGIN and BEFORE DELETE of existing tenant data", async () => {
		assert.equal(dbAvailable, true, "PostgreSQL 18 must be available for streaming snapshot migrationHead test");

		const keyInfo = resolveOrProvisionTestKey();
		const futureArchivePath = path.join(tempDir, "future_migration.dentalbackup");
		const payload = buildEncryptedArchiveWithFrames(
			[
				{
					kind: "header",
					format: BACKUP_FORMAT_V2,
					organizationId: FIXTURE_ORG,
					createdAt: new Date().toISOString(),
					migrationHead: "9999_future_schema_breaking_change.sql",
					tableOrder: ["organizations", "patients"],
				},
				{
					kind: "footer",
					totalTables: 0,
					totalRows: 0,
				},
			],
			0,
			keyInfo.key,
		);
		await fsp.writeFile(futureArchivePath, payload);

		const pgClient = new pg.Client({ connectionString: requireDatabaseUrl() });
		await pgClient.connect();

		const observedSql: string[] = [];
		const origQuery = pgClient.query.bind(pgClient);
		Reflect.set(pgClient, "query", (...args: unknown[]) => {
			const first = args[0];
			const sqlText =
				typeof first === "string"
					? first
					: typeof first === "object" && first !== null && "text" in first
						? String(Reflect.get(first, "text"))
						: "";
			observedSql.push(sqlText);
			return Reflect.apply(origQuery, pgClient, args);
		});

		try {
			await assert.rejects(
				async () =>
					await restoreTenantSnapshotStreaming({
						archivePath: futureArchivePath,
						encryptionKey32Bytes: keyInfo.key,
						expectedOrganizationId: FIXTURE_ORG,
						pgClient,
						tempDir,
					}),
				/Incompatible backup archive.*migrationHead=9999_future_schema_breaking_change\.sql/,
			);

			assert.equal(
				observedSql.some((s) => /\bBEGIN\b/i.test(s)),
				false,
				"Restore MUST NOT open BEGIN transaction before migrationHead is validated",
			);
			assert.equal(
				observedSql.some((s) => /\bDELETE\s+FROM\b/i.test(s)),
				false,
				"Restore MUST NOT execute DELETE before migrationHead is validated",
			);

			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				const [stillPresent] = await tx
					.select()
					.from(patients)
					.where(eq(patients.id, FIXTURE_PATIENT));
				assert.ok(
					stillPresent,
					"Existing tenant patient must remain untouched after future migrationHead rejection",
				);
				assert.equal(stillPresent.fullName, "Existing Preserved Patient");
			});
		} finally {
			Reflect.set(pgClient, "query", origQuery);
			keyInfo.restoreEnv();
			await pgClient.end();
		}
	});

	test("createTenantEncryptedBackup (fh.sync) + restoreTenantSnapshotStreaming round-trips and disables statement_timeout in restore TX", async () => {
		assert.equal(dbAvailable, true, "PostgreSQL 18 must be available for streaming snapshot round-trip test");

		const keyInfo = resolveOrProvisionTestKey();
		const backupDir = path.join(tempDir, "backups");

		const pgClient = new pg.Client({ connectionString: requireDatabaseUrl() });
		await pgClient.connect();

		try {
			const backupResult = await createTenantEncryptedBackup(FIXTURE_ORG, {
				databaseUrl: requireDatabaseUrl(),
				backupDir,
			});

			assert.ok(backupResult.filePath);
			const dirEntries = await fsp.readdir(backupDir);
			assert.equal(
				dirEntries.some((name) => name.endsWith(".part")),
				false,
				"No .part temp files should remain after fh.sync + rename",
			);

			// Delete the seeded patient, then restore from backup
			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				await tx.delete(patients).where(eq(patients.id, FIXTURE_PATIENT));
				const [afterDelete] = await tx
					.select()
					.from(patients)
					.where(eq(patients.id, FIXTURE_PATIENT));
				assert.equal(afterDelete, undefined);
			});

			const restoreQueries: string[] = [];
			const origQuery = pgClient.query.bind(pgClient);
			Reflect.set(pgClient, "query", (...args: unknown[]) => {
				const first = args[0];
				const sqlText =
					typeof first === "string"
						? first
						: typeof first === "object" && first !== null && "text" in first
							? String(Reflect.get(first, "text"))
							: "";
				restoreQueries.push(sqlText);
				return Reflect.apply(origQuery, pgClient, args);
			});

			try {
				const restored = await restoreTenantSnapshotStreaming({
					archivePath: backupResult.filePath,
					encryptionKey32Bytes: keyInfo.key,
					expectedOrganizationId: FIXTURE_ORG,
					pgClient,
					tempDir,
				});
				assert.equal(restored.format, "DENTETB2");
				assert.ok(restored.restoredRows >= 1);
				assert.ok(
					restoreQueries.some((s) =>
						s.includes("set_config('statement_timeout', '0', true)"),
					),
					"Restore transaction must explicitly set statement_timeout = '0'",
				);
			} finally {
				Reflect.set(pgClient, "query", origQuery);
			}

			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				const [restoredPatient] = await tx
					.select()
					.from(patients)
					.where(eq(patients.id, FIXTURE_PATIENT));
				assert.ok(restoredPatient);
				assert.equal(restoredPatient.fullName, "Existing Preserved Patient");
			});
		} finally {
			keyInfo.restoreEnv();
			await pgClient.end();
		}
	});
});
