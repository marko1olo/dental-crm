import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";
import yauzl from "yauzl";
import yazl from "yazl";
import denteMigrateCli from "../bin/dente-migrate.cjs";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PATH = path.resolve(__dirname, "..", "bin", "dente-migrate.cjs");
const BUILD_SCRIPT_PATH = path.resolve(__dirname, "..", "scripts", "build-dente-migrate.mjs");
const { parseCliArgs, sanitizeDiagnostic } = denteMigrateCli;

/**
 * Minimal standards-compliant STORE ZIP writer using Node 24 `zlib.crc32`,
 * allowing tests to craft adversarial entries (`../../evil.txt`, Unix symlinks)
 * that `yazl` itself rightfully refuses to emit.
 */
function buildRawZipArchive(zipPath, entries) {
	const localChunks = [];
	const centralChunks = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const dataBuf = Buffer.from(entry.content, "utf8");
		const crc = zlib.crc32(dataBuf) >>> 0;
		const externalAttr = (entry.externalAttr ?? 0) >>> 0;

		const localHdr = Buffer.alloc(30);
		localHdr.writeUInt32LE(0x04034b50, 0);
		localHdr.writeUInt16LE(20, 4);
		localHdr.writeUInt16LE(0, 6);
		localHdr.writeUInt16LE(0, 8);
		localHdr.writeUInt16LE(0, 10);
		localHdr.writeUInt16LE(0, 12);
		localHdr.writeUInt32LE(crc, 14);
		localHdr.writeUInt32LE(dataBuf.length, 18);
		localHdr.writeUInt32LE(dataBuf.length, 22);
		localHdr.writeUInt16LE(nameBuf.length, 26);
		localHdr.writeUInt16LE(0, 28);
		localChunks.push(localHdr, nameBuf, dataBuf);

		const cdHdr = Buffer.alloc(46);
		cdHdr.writeUInt32LE(0x02014b50, 0);
		cdHdr.writeUInt16LE(0x031e, 4); // version made by: Unix
		cdHdr.writeUInt16LE(20, 6);
		cdHdr.writeUInt16LE(0, 8);
		cdHdr.writeUInt16LE(0, 10);
		cdHdr.writeUInt16LE(0, 12);
		cdHdr.writeUInt16LE(0, 14);
		cdHdr.writeUInt32LE(crc, 16);
		cdHdr.writeUInt32LE(dataBuf.length, 20);
		cdHdr.writeUInt32LE(dataBuf.length, 24);
		cdHdr.writeUInt16LE(nameBuf.length, 28);
		cdHdr.writeUInt16LE(0, 30);
		cdHdr.writeUInt16LE(0, 32);
		cdHdr.writeUInt16LE(0, 34);
		cdHdr.writeUInt16LE(0, 36);
		cdHdr.writeUInt32LE(externalAttr, 38);
		cdHdr.writeUInt32LE(offset, 42);
		centralChunks.push(cdHdr, nameBuf);

		offset += localHdr.length + nameBuf.length + dataBuf.length;
	}

	const centralBuf = Buffer.concat(centralChunks);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(centralBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);

	fs.writeFileSync(zipPath, Buffer.concat([...localChunks, centralBuf, eocd]));
}

async function runCli(args, envOverrides = {}) {
	try {
		const res = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
			encoding: "utf8",
			timeout: 20_000,
			env: { ...process.env, ...envOverrides },
		});
		return { exitCode: 0, stdout: res.stdout, stderr: res.stderr };
	} catch (err) {
		return {
			exitCode: typeof err.code === "number" ? err.code : 1,
			stdout: String(err.stdout || ""),
			stderr: String(err.stderr || ""),
		};
	}
}

function createIdentSqliteFixture(dbPath) {
	const db = new DatabaseSync(dbPath);
	try {
		db.exec(`
			CREATE TABLE Patients (
				ID INTEGER PRIMARY KEY,
				FullName TEXT NOT NULL,
				Phone TEXT,
				updated_at TEXT NOT NULL
			);
			CREATE TABLE Services (
				ID INTEGER PRIMARY KEY,
				Title TEXT NOT NULL,
				Price TEXT NOT NULL
			);
			CREATE TABLE Payments (
				ID INTEGER PRIMARY KEY,
				PatientID INTEGER NOT NULL REFERENCES Patients(ID),
				Amount TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);
		`);
		const insPatient = db.prepare(
			"INSERT INTO Patients (ID, FullName, Phone, updated_at) VALUES (?, ?, ?, ?)",
		);
		insPatient.run(1, "Фёдорова Алёна Ёлкина", "+79161234567", "2026-12-20T10:15:00Z");
		insPatient.run(2, "Семёнов Пётр", "+79995551122", "2026-12-21T14:00:00Z");

		const insSvc = db.prepare("INSERT INTO Services (ID, Title, Price) VALUES (?, ?, ?)");
		insSvc.run(1, "Прицельный снимок", "0.10");
		insSvc.run(2, "Консультация", "0.20");

		const insPay = db.prepare(
			"INSERT INTO Payments (ID, PatientID, Amount, updated_at) VALUES (?, ?, ?, ?)",
		);
		insPay.run(1, 1, "0.10", "2026-12-20T10:30:00Z");
		insPay.run(2, 2, "0.20", "2026-12-21T15:00:00Z");
	} finally {
		db.close();
	}
}

async function readZipEntriesMap(zipPath) {
	return await new Promise((resolve, reject) => {
		yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipfile) => {
			if (openErr || !zipfile) {
				reject(openErr || new Error("Cannot open zip"));
				return;
			}
			const map = new Map();
			zipfile.on("error", reject);
			zipfile.on("end", () => resolve(map));
			zipfile.on("entry", (entry) => {
				zipfile.openReadStream(entry, (sErr, rs) => {
					if (sErr || !rs) {
						reject(sErr || new Error("Cannot read zip entry"));
						return;
					}
					const chunks = [];
					rs.on("data", (c) => chunks.push(c));
					rs.on("error", reject);
					rs.on("end", () => {
						map.set(entry.fileName, Buffer.concat(chunks));
						zipfile.readEntry();
					});
				});
			});
			zipfile.readEntry();
		});
	});
}

async function createCraftedZip(zipPath, entries) {
	const zipfile = new yazl.ZipFile();
	const ws = fs.createWriteStream(zipPath);
	const done = new Promise((resolve, reject) => {
		ws.on("finish", resolve);
		ws.on("error", reject);
	});
	zipfile.outputStream.pipe(ws);
	for (const item of entries) {
		zipfile.addBuffer(Buffer.from(item.content, "utf8"), item.name, {
			...(item.mode ? { mode: item.mode } : {}),
		});
	}
	zipfile.end();
	await done;
}

test("dente-migrate --help works cleanly and build validator reports OK", async () => {
	const helpRes = await runCli(["--help"]);
	assert.equal(helpRes.exitCode, 0);
	assert.match(helpRes.stdout, /DENTE Migrate/);
	assert.match(helpRes.stdout, /DENTE_MIG_ENCRYPT_KEY/);
	assert.equal(helpRes.stderr, "");

	const { stdout: buildOut } = await execFileAsync(
		process.execPath,
		[BUILD_SCRIPT_PATH, "--json"],
		{ encoding: "utf8", timeout: 15_000 },
	);
	const report = JSON.parse(buildOut);
	assert.equal(report.ok, true);
	assert.deepEqual(report.forbiddenImports, []);
	assert.deepEqual(report.missingDrivers, []);
	assert.equal(report.archiveLibStatus.yazl.installed, true);
	assert.equal(report.archiveLibStatus.yauzl.installed, true);
});

test("dente-migrate --extract handles Cyrillic paths with spaces, verifies SHA-256/watermarks, and skips idempotent repeat", async () => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-mig-кириллица тест-"));
	try {
		const subDir = path.join(root, "Бэкап клиники 2026");
		await fs.promises.mkdir(subDir, { recursive: true });
		const dbPath = path.join(subDir, "IDENT тест.sqlite");
		const outPath = path.join(subDir, "выгрузка клиники.dente-mig");
		createIdentSqliteFixture(dbPath);

		// 1. Dry-run writes zero files
		const dryRes = await runCli([
			"--extract",
			"--connector",
			"sqlite_ro",
			"--file",
			dbPath,
			"--out",
			outPath,
			"--dry-run",
			"--json",
		]);
		assert.equal(dryRes.exitCode, 0, dryRes.stderr || dryRes.stdout);
		const dryJson = JSON.parse(dryRes.stdout);
		assert.equal(dryJson.ok, true);
		assert.equal(dryJson.dryRun, true);
		assert.equal(dryJson.writtenBytes, 0);
		assert.equal(dryJson.filesCreated, 0);
		assert.equal(fs.existsSync(outPath), false);

		// 2. Real extract with fake password env to ensure 0 secrets enter manifest
		const fakeSecret = "Sup3rSecretPass!987";
		const extRes = await runCli(
			[
				"--extract",
				"--connector",
				"sqlite_ro",
				"--file",
				dbPath,
				"--out",
				outPath,
				"--batch-size",
				"2",
				"--idempotency-key",
				"idem-test-001",
				"--json",
			],
			{ DENTE_MIG_PASSWORD: fakeSecret, ISC_PASSWORD: fakeSecret },
		);
		assert.equal(extRes.exitCode, 0, extRes.stderr || extRes.stdout);
		const extJson = JSON.parse(extRes.stdout);
		assert.equal(extJson.ok, true);
		assert.equal(extJson.idempotentSkipped, false);
		assert.equal(extJson.totalRows, 6);
		assert.equal(extJson.tablesCount, 3);
		assert.equal(fs.existsSync(outPath), true);
		assert.equal(extRes.stdout.includes(fakeSecret), false);

		// Verify ZIP contents directly (SHA-256, Cyrillic Ё, decimal 0.10/0.20, zero secrets)
		const entries = await readZipEntriesMap(outPath);
		const manifestRaw = entries.get("manifest.json")?.toString("utf8") || "";
		assert.equal(manifestRaw.includes(fakeSecret), false);
		assert.doesNotMatch(manifestRaw, /password|secret|token/i);
		const manifest = JSON.parse(manifestRaw);
		assert.equal(manifest.outboundNetworkCalls, 0);
		assert.equal(manifest.totalRows, 6);
		for (const tbl of manifest.tables) {
			const buf = entries.get(tbl.entryName);
			assert.ok(buf, `Missing ${tbl.entryName}`);
			const digest = crypto.createHash("sha256").update(buf).digest("hex");
			assert.equal(digest, tbl.sha256);
		}
		const patientsNdjson = entries.get("data/Patients.ndjson")?.toString("utf8") || "";
		assert.match(patientsNdjson, /Фёдорова Алёна Ёлкина/);
		const paymentsNdjson = entries.get("data/Payments.ndjson")?.toString("utf8") || "";
		assert.match(paymentsNdjson, /"0\.10"/);
		assert.match(paymentsNdjson, /"0\.20"/);

		// 3. --verify CLI confirms integrity and watermarks
		const verifyRes = await runCli(["--verify", outPath, "--json"]);
		assert.equal(verifyRes.exitCode, 0, verifyRes.stderr || verifyRes.stdout);
		const verifyJson = JSON.parse(verifyRes.stdout);
		assert.equal(verifyJson.ok, true);
		assert.equal(verifyJson.filesVerified, 3);
		assert.ok(verifyJson.watermarks.some((w) => w.sourceKey === "Patients" && w.value === "2026-12-21T14:00:00Z"));

		// 4. Idempotent repeat skips rewriting cleanly
		const repeatRes = await runCli([
			"--extract",
			"--connector",
			"sqlite_ro",
			"--file",
			dbPath,
			"--out",
			outPath,
			"--idempotency-key",
			"idem-test-001",
			"--json",
		]);
		assert.equal(repeatRes.exitCode, 0, repeatRes.stderr || repeatRes.stdout);
		const repeatJson = JSON.parse(repeatRes.stdout);
		assert.equal(repeatJson.ok, true);
		assert.equal(repeatJson.idempotentSkipped, true);
	} finally {
		await fs.promises.rm(root, { recursive: true, force: true });
	}
});

test("dente-migrate --encrypt round-trips AES-256-GCM via env key and rejects wrong key or tampering", async () => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-mig-enc-"));
	try {
		const dbPath = path.join(root, "clinic.sqlite");
		const encPath = path.join(root, "clinic.enc.dente-mig");
		const envKey = "synthetic-migration-aes256-key-32bytes-min-0001";
		createIdentSqliteFixture(dbPath);

		const extRes = await runCli(
			[
				"--extract",
				"--connector",
				"sqlite_ro",
				"--file",
				dbPath,
				"--out",
				encPath,
				"--encrypt",
				"--json",
			],
			{ DENTE_MIG_ENCRYPT_KEY: envKey },
		);
		assert.equal(extRes.exitCode, 0, extRes.stderr || extRes.stdout);

		const rawBytes = await fs.promises.readFile(encPath);
		assert.equal(rawBytes.subarray(0, 8).toString("ascii"), "DENTEMIG");
		assert.equal(rawBytes.indexOf(Buffer.from("Фёдорова", "utf8")), -1);
		assert.equal(rawBytes.indexOf(Buffer.from(envKey, "utf8")), -1);

		const okVerify = await runCli(
			["--verify", encPath, "--decrypt", "--json"],
			{ DENTE_MIG_ENCRYPT_KEY: envKey },
		);
		assert.equal(okVerify.exitCode, 0, okVerify.stderr || okVerify.stdout);
		assert.equal(JSON.parse(okVerify.stdout).encrypted, true);

		const badKeyVerify = await runCli(
			["--verify", encPath, "--decrypt", "--json"],
			{ DENTE_MIG_ENCRYPT_KEY: "wrong-synthetic-aes256-key-32bytes-min-9999999" },
		);
		assert.equal(badKeyVerify.exitCode, 2);
		assert.equal(JSON.parse(badKeyVerify.stdout).code, "ARCHIVE_DECRYPT_FAILED");

		// Flip 1 byte in ciphertext and confirm auth tag failure
		const tamperedPath = path.join(root, "tampered.dente-mig");
		const tampered = Buffer.from(rawBytes);
		tampered[25] ^= 0xff;
		await fs.promises.writeFile(tamperedPath, tampered);
		const tamperVerify = await runCli(
			["--verify", tamperedPath, "--decrypt", "--json"],
			{ DENTE_MIG_ENCRYPT_KEY: envKey },
		);
		assert.equal(tamperVerify.exitCode, 2);
		assert.equal(JSON.parse(tamperVerify.stdout).code, "ARCHIVE_DECRYPT_FAILED");
	} finally {
		await fs.promises.rm(root, { recursive: true, force: true });
	}
});

test("dente-migrate blocks secret flags, mutating SQL, corrupt archives, Zip-Slip, executables, and cleans temp/.part on error", async () => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-mig-sec-"));
	try {
		const dbPath = path.join(root, "clinic.sqlite");
		createIdentSqliteFixture(dbPath);

		// Missing file -> exit 1
		const missingRes = await runCli(["--verify", path.join(root, "missing.dente-mig"), "--json"]);
		assert.equal(missingRes.exitCode, 1);

		// --password CLI flag forbidden -> exit 2
		const pwdFlag = await runCli([
			"--probe",
			"--connector",
			"postgres_ro",
			"--password",
			"secret123",
			"--json",
		]);
		assert.equal(pwdFlag.exitCode, 2);
		assert.equal(JSON.parse(pwdFlag.stdout).code, "SECRET_FLAG_FORBIDDEN");
		assert.equal(pwdFlag.stdout.includes("secret123"), false);

		// INSERT / DROP / stacked SQL blocked -> exit 2
		for (const badSql of [
			"INSERT INTO Patients VALUES (99, 'X', '0', '2026-01-01')",
			"DROP TABLE Patients",
			"SELECT * FROM Patients; DELETE FROM Payments",
		]) {
			const sqlRes = await runCli([
				"--extract",
				"--connector",
				"sqlite_ro",
				"--file",
				dbPath,
				"--out",
				path.join(root, "blocked.dente-mig"),
				"--sql",
				badSql,
				"--json",
			]);
			assert.equal(sqlRes.exitCode, 2, `Should block SQL: ${badSql}`);
			assert.equal(JSON.parse(sqlRes.stdout).code, "READ_ONLY_SQL_VIOLATION");
		}

		// Corrupt / truncated archive -> exit 2, clean RU error, no stacktrace
		const corruptPath = path.join(root, "corrupt.dente-mig");
		await fs.promises.writeFile(corruptPath, Buffer.from("NOT_A_VALID_ZIP_FILE_1234567890"));
		const corruptRes = await runCli(["--verify", corruptPath, "--json"]);
		assert.equal(corruptRes.exitCode, 2);
		assert.equal(corruptRes.stdout.includes("at Object."), false);
		assert.match(JSON.parse(corruptRes.stdout).error, /Архив повреждён|неподдерживаемый формат/);

		// Zip-Slip archive (raw ZIP bypasses yazl writer validation) -> exit 2, 0 files created outside tmp
		const zipSlipPath = path.join(root, "evil-slip.dente-mig");
		const escapeTarget = path.join(root, "evil.txt");
		buildRawZipArchive(zipSlipPath, [
			{ name: "../../evil.txt", content: "pwn" },
			{ name: "manifest.json", content: JSON.stringify({ format: "dente-mig/v1", tables: [] }) },
		]);
		const slipRes = await runCli(["--verify", zipSlipPath, "--json"]);
		assert.equal(slipRes.exitCode, 2);
		assert.equal(JSON.parse(slipRes.stdout).code, "ZIP_SLIP_BLOCKED");
		assert.equal(fs.existsSync(escapeTarget), false);

		// Unix symlink entry -> exit 2
		const symlinkZipPath = path.join(root, "evil-symlink.dente-mig");
		buildRawZipArchive(symlinkZipPath, [
			{ name: "data/link.ndjson", content: "/etc/passwd", externalAttr: 0o120777 << 16 },
			{ name: "manifest.json", content: JSON.stringify({ format: "dente-mig/v1", tables: [] }) },
		]);
		const symlinkRes = await runCli(["--verify", symlinkZipPath, "--json"]);
		assert.equal(symlinkRes.exitCode, 2);
		assert.equal(JSON.parse(symlinkRes.stdout).code, "SYMLINK_ENTRY_BLOCKED");

		// Valid read-only SELECT --sql works end-to-end
		const sqlOutPath = path.join(root, "query.dente-mig");
		const okSqlRes = await runCli([
			"--extract",
			"--connector",
			"sqlite_ro",
			"--file",
			dbPath,
			"--sql",
			"SELECT ID, FullName FROM Patients ORDER BY ID",
			"--out",
			sqlOutPath,
			"--json",
		]);
		assert.equal(okSqlRes.exitCode, 0, okSqlRes.stderr || okSqlRes.stdout);
		assert.equal(JSON.parse(okSqlRes.stdout).totalRows, 2);

		// Executable entry -> exit 2
		const exeZipPath = path.join(root, "evil-exe.dente-mig");
		await createCraftedZip(exeZipPath, [
			{ name: "data/dropper.exe", content: "MZ" },
			{ name: "manifest.json", content: JSON.stringify({ format: "dente-mig/v1", tables: [] }) },
		]);
		const exeRes = await runCli(["--verify", exeZipPath, "--json"]);
		assert.equal(exeRes.exitCode, 2);
		assert.equal(JSON.parse(exeRes.stdout).code, "EXECUTABLE_ENTRY_BLOCKED");

		// Mid-stream failure (missing table OR oversized row > 1 MiB) leaves zero .part file and zero temp dirs
		const beforeDirs = new Set(
			(await fs.promises.readdir(os.tmpdir())).filter((n) => n.startsWith("dente-mig-work-")),
		);
		const failOutPath = path.join(root, "partial.dente-mig");
		const missingTblRes = await runCli([
			"--extract",
			"--connector",
			"sqlite_ro",
			"--file",
			dbPath,
			"--tables",
			"Patients,NON_EXISTENT_TABLE",
			"--out",
			failOutPath,
			"--json",
		]);
		assert.equal(missingTblRes.exitCode, 3);
		assert.equal(JSON.parse(missingTblRes.stdout).code, "TABLE_NOT_FOUND");
		assert.equal(fs.existsSync(failOutPath), false);
		assert.equal(fs.existsSync(`${failOutPath}.part`), false);

		// Oversized row (> 1 MiB NDJSON cap) forces failure strictly mid-stream AFTER Services writes
		const bigDbPath = path.join(root, "midstream-fail.sqlite");
		createIdentSqliteFixture(bigDbPath);
		const bigDb = new DatabaseSync(bigDbPath);
		try {
			bigDb
				.prepare("INSERT INTO Patients (ID, FullName, Phone, updated_at) VALUES (?, ?, ?, ?)")
				.run(99, "Я".repeat(600_000), "+79990001122", "2026-12-22T00:00:00Z");
		} finally {
			bigDb.close();
		}
		const midFail = await runCli([
			"--extract",
			"--connector",
			"sqlite_ro",
			"--file",
			bigDbPath,
			"--tables",
			"Services,Patients",
			"--out",
			failOutPath,
			"--json",
		]);
		assert.equal(midFail.exitCode, 3);
		assert.equal(JSON.parse(midFail.stdout).code, "EXTRACT_FAILED");
		assert.equal(fs.existsSync(failOutPath), false);
		assert.equal(fs.existsSync(`${failOutPath}.part`), false);
		const afterDirs = (await fs.promises.readdir(os.tmpdir())).filter(
			(n) => n.startsWith("dente-mig-work-") && !beforeDirs.has(n),
		);
		assert.deepEqual(afterDirs, []);
	} finally {
		await fs.promises.rm(root, { recursive: true, force: true });
	}
});

test("dente-migrate --discover and --probe work offline and sanitizeDiagnostic scrubs secrets and phones", async () => {
	const scrubbed = sanitizeDiagnostic(
		"Connect failed: postgres://admin:Pass123@127.0.0.1:5432/db password=MySecret!99 phone +7 (916) 123-45-67 alt 89995551122 date 2026-12-27 hash 0123456789abcdef0123456789abcdef",
		["MySecret!99"],
	);
	assert.equal(scrubbed.includes("Pass123"), false);
	assert.equal(scrubbed.includes("MySecret!99"), false);
	assert.equal(scrubbed.includes("123-45-67"), false);
	assert.equal(scrubbed.includes("89995551122"), false);
	assert.match(scrubbed, /127\.0\.0\.1:5432/);
	assert.match(scrubbed, /2026-12-27/);
	assert.match(scrubbed, /0123456789abcdef0123456789abcdef/);

	const parsedHelp = parseCliArgs(["--help"]);
	assert.equal(parsedHelp.command, "help");

	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-mig-disc-"));
	try {
		const dbPath = path.join(root, "ident.sqlite");
		createIdentSqliteFixture(dbPath);

		const discRes = await runCli([
			"--discover",
			"--roots",
			root,
			"--imaging-roots",
			root,
			"--timeout",
			"3000",
			"--json",
		]);
		assert.equal(discRes.exitCode, 0, discRes.stderr || discRes.stdout);
		const discJson = JSON.parse(discRes.stdout);
		assert.equal(discJson.ok, true);
		assert.ok(Array.isArray(discJson.items));
		assert.ok(discJson.dbFiles.some((f) => path.resolve(f.path) === path.resolve(dbPath)));

		const probeRes = await runCli([
			"--probe",
			"--connector",
			"sqlite_ro",
			"--file",
			dbPath,
			"--json",
		]);
		assert.equal(probeRes.exitCode, 0, probeRes.stderr || probeRes.stdout);
		const probeJson = JSON.parse(probeRes.stdout);
		assert.equal(probeJson.ok, true);
		assert.equal(probeJson.readOnlyVerified, true);
		assert.equal(probeJson.tables.length, 3);
		assert.equal(probeJson.foreignKeys.length, 1);
		assert.equal(probeRes.stdout.includes("Фёдорова"), false);
		assert.equal(probeRes.stdout.includes("+79161234567"), false);
	} finally {
		await fs.promises.rm(root, { recursive: true, force: true });
	}
});
