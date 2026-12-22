import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
	MAX_PG_DUMP_STDERR_BYTES,
	appendCappedStderr,
	buildPgDumpSpawnConfig,
} from "../pgDumpClusterBackup.js";
import { pruneOldBackups, removePartialFile } from "../backupCryptoUtils.js";

describe("Helium-182 API backup security & HDD safety", () => {
	it("1. buildPgDumpSpawnConfig moves URL and libpq conninfo passwords out of argv into PGPASSWORD", () => {
		const urlCfg = buildPgDumpSpawnConfig(
			"postgres://dente_user:s3cr3t%21pass@127.0.0.1:5432/dental_crm?sslmode=require&application_name=dente",
			{},
		);
		assert.equal(urlCfg.env.PGPASSWORD, "s3cr3t!pass");
		assert.equal(urlCfg.env.PGSSLMODE, "require");
		assert.equal(urlCfg.env.PGAPPNAME, "dente");
		assert.equal(
			urlCfg.args.some((a) => a.includes("s3cr3t")),
			false,
			"Password must NEVER appear in pg_dump argv",
		);
		assert.deepEqual(urlCfg.args.slice(0, 8), ["-h", "127.0.0.1", "-p", "5432", "-U", "dente_user", "-d", "dental_crm"]);

		const conninfoCfg = buildPgDumpSpawnConfig(
			"host=127.0.0.1 port=5432 user=dente password='secret with space' dbname=dental_crm",
			{},
		);
		assert.equal(conninfoCfg.env.PGPASSWORD, "secret with space");
		assert.equal(
			conninfoCfg.args.some((a) => a.includes("secret")),
			false,
			"Conninfo password must NEVER appear in pg_dump argv",
		);
	});

	it("2. appendCappedStderr stops accumulating past 4096 bytes", () => {
		const chunks: string[] = [];
		let total = 0;
		total = appendCappedStderr(chunks, total, "A".repeat(3000));
		total = appendCappedStderr(chunks, total, "B".repeat(3000));
		total = appendCappedStderr(chunks, total, "C".repeat(3000));
		assert.equal(total, MAX_PG_DUMP_STDERR_BYTES);
		const joined = chunks.join("");
		assert.equal(joined.length, MAX_PG_DUMP_STDERR_BYTES);
		assert.equal(joined.includes("C"), false);
	});

	it("3. async removePartialFile and pruneOldBackups clean expired backups without throwing on ENOENT", async () => {
		const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-h182-prune-"));
		const prevDir = process.env.DENTE_BACKUP_DIR;
		process.env.DENTE_BACKUP_DIR = dir;
		try {
			await removePartialFile(path.join(dir, "missing.part"));
			const oldFile = path.join(dir, "org_test_backup_old.dentalbackup");
			const freshFile = path.join(dir, "org_test_backup_fresh.dentalbackup");
			await fsp.writeFile(oldFile, "old");
			await fsp.writeFile(freshFile, "fresh");
			const oldTime = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
			await fsp.utimes(oldFile, oldTime, oldTime);

			await pruneOldBackups(30);
			const remaining = await fsp.readdir(dir);
			assert.deepEqual(remaining, ["org_test_backup_fresh.dentalbackup"]);
		} finally {
			if (prevDir === undefined) delete process.env.DENTE_BACKUP_DIR;
			else process.env.DENTE_BACKUP_DIR = prevDir;
			await fsp.rm(dir, { recursive: true, force: true });
		}
	});
});
