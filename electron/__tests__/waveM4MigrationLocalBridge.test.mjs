import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ipcHandlers from "../src/ipcHandlers.cjs";
import bridge from "../src/migrationLocalBridge.cjs";
import { assertReadOnlySql, tryLoadOptionalModule } from "../src/migrationDbProbeHelpers.cjs";

function buildSyntheticDicomBuffer({ patientName, patientId, modality, studyUid }) {
	const chunks = [Buffer.alloc(128, 0), Buffer.from("DICM", "ascii")];
	const pushTag = (group, element, vr, value) => {
		const raw = Buffer.from(value.length % 2 === 1 ? `${value} ` : value, "utf8");
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(element, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(raw.length, 6);
		chunks.push(hdr, raw);
	};

	const ts = Buffer.from("1.2.840.10008.1.2.1\0", "ascii");
	const tsHdr = Buffer.alloc(8);
	tsHdr.writeUInt16LE(0x0002, 0);
	tsHdr.writeUInt16LE(0x0010, 2);
	tsHdr.write("UI", 4, 2, "ascii");
	tsHdr.writeUInt16LE(ts.length, 6);
	const tsEntry = Buffer.concat([tsHdr, ts]);

	const grpLenHdr = Buffer.alloc(8);
	grpLenHdr.writeUInt16LE(0x0002, 0);
	grpLenHdr.writeUInt16LE(0x0000, 2);
	grpLenHdr.write("UL", 4, 2, "ascii");
	grpLenHdr.writeUInt16LE(4, 6);
	const grpLenVal = Buffer.alloc(4);
	grpLenVal.writeUInt32LE(tsEntry.length, 0);
	chunks.push(grpLenHdr, grpLenVal, tsEntry);

	pushTag(0x0008, 0x0005, "CS", "ISO_IR 192");
	pushTag(0x0008, 0x0020, "DA", "20251120");
	pushTag(0x0008, 0x0060, "CS", modality);
	pushTag(0x0010, 0x0010, "PN", patientName);
	pushTag(0x0010, 0x0020, "LO", patientId);
	pushTag(0x0020, 0x000d, "UI", studyUid);

	// Append 400 KB fake pixel data after (7FE0,0010) to verify 256 KB header cap
	const pixelHdr = Buffer.alloc(8);
	pixelHdr.writeUInt16LE(0x7fe0, 0);
	pixelHdr.writeUInt16LE(0x0010, 2);
	pixelHdr.write("OB", 4, 2, "ascii");
	pixelHdr.writeUInt16LE(0, 6);
	chunks.push(pixelHdr, Buffer.alloc(400 * 1024, 0xaa));
	return Buffer.concat(chunks);
}

test("Wave M4 Electron IPC handlers register all 5 migration channels and bridge calls work", async () => {
	const registered = new Map();
	const mockIpcMain = {
		handle(channel, handler) {
			registered.set(channel, handler);
		},
	};
	ipcHandlers.registerIpcHandlers({ ipcMain: mockIpcMain });

	const expectedChannels = [
		"dente:migration-discover-local-crms",
		"dente:migration-probe-connection",
		"dente:migration-restore-bak-localdb",
		"dente:migration-extract-to-local-ndjson",
		"dente:migration-scan-imaging-root",
	];
	for (const ch of expectedChannels) {
		assert.equal(typeof registered.get(ch), "function", `Missing IPC handler: ${ch}`);
	}

	const probeEmpty = await registered.get("dente:migration-probe-connection")(null, {});
	assert.equal(probeEmpty.ok, false);
	assert.equal(probeEmpty.readOnlyVerified, true);
});

test("Wave M4 discoverLocalCrms finds Windows services, ephemeral TCP/1C OData, CRM DBs & imaging folders <= 8s", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m4-disc-"));
	const identDir = path.join(tmpDir, "IDENT");
	const dicomDir = path.join(tmpDir, "EzDent-i");
	fs.mkdirSync(identDir, { recursive: true });
	fs.mkdirSync(dicomDir, { recursive: true });
	fs.writeFileSync(path.join(identDir, "ident_backup.bak"), "TAPE", "utf8");
	fs.writeFileSync(path.join(dicomDir, "slice_001.dcm"), "DICM", "utf8");

	const tcpServer = net.createServer((sock) => sock.end());
	await new Promise((resolve) => tcpServer.listen(0, "127.0.0.1", resolve));
	const tcpPort = tcpServer.address().port;

	const odataServer = http.createServer((req, res) => {
		if (req.url === "/odata/standard.odata/$metadata") {
			res.writeHead(200, { "content-type": "application/xml" });
			res.end('<edmx:Edmx><EntityType Name="Catalog_Пациенты"><Property Name="Ref_Key" Type="Edm.Guid"/></EntityType></edmx:Edmx>');
			return;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((resolve) => odataServer.listen(0, "127.0.0.1", resolve));
	const odataPort = odataServer.address().port;

	try {
		const res = await bridge.discoverLocalCrms(
			{
				timeoutMs: 12_000, // clamped to <= 8000ms
				ports: [tcpPort],
				odataBaseUrls: [`http://127.0.0.1:${odataPort}`],
				programRoots: [
					{ vendor: "ident", titleRu: "IDENT", connectorKind: "mssql_ro", dirs: [identDir] },
				],
				imagingRoots: [dicomDir],
			},
			{
				execFileFn: async () => ({
					stdout: [
						"SERVICE_NAME: MSSQL$SQLEXPRESS",
						"DISPLAY_NAME: SQL Server (SQLEXPRESS)",
						"        STATE              : 4  RUNNING",
						"",
						"SERVICE_NAME: FirebirdServerDefaultInstance",
						"DISPLAY_NAME: Firebird Server",
						"        STATE              : 4  RUNNING",
					].join("\r\n"),
					stderr: "",
				}),
			},
		);

		assert.equal(res.ok, true);
		assert.equal(res.timedOut, false);
		assert.ok(res.elapsedMs <= bridge.MAX_DISCOVERY_TIMEOUT_MS);
		assert.ok(res.items.some((i) => i.serviceName === "MSSQL$SQLEXPRESS"));
		assert.ok(res.items.some((i) => i.serviceName === "FirebirdServerDefaultInstance"));
		assert.ok(res.items.some((i) => i.connectorKind === "odata_1c"));
		assert.ok(res.items.some((i) => i.detectionMethod === "filesystem" && i.databaseFiles.length === 1));
		assert.ok(res.items.some((i) => i.detectionMethod === "imaging_folder" && i.imagingFileCount === 1));
	} finally {
		await new Promise((resolve) => tcpServer.close(resolve));
		await new Promise((resolve) => odataServer.close(resolve));
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave M4 probeDatabaseConnection enforces strict read-only SQLite introspection and reports missing drivers honestly", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m4-probe-"));
	const sqlitePath = path.join(tmpDir, "legacy.sqlite");
	const db = new DatabaseSync(sqlitePath);
	db.exec(`
		CREATE TABLE custom_patients (id INTEGER PRIMARY KEY, fio TEXT NOT NULL, updated_at TEXT);
		CREATE TABLE custom_visits (id INTEGER PRIMARY KEY, patient_id INTEGER REFERENCES custom_patients(id), notes TEXT);
		INSERT INTO custom_patients (id, fio, updated_at) VALUES (1, 'Иванов Иван', '2026-01-01');
		INSERT INTO custom_visits (id, patient_id, notes) VALUES (10, 1, 'Осмотр');
	`);
	db.close();

	try {
		assert.throws(() => assertReadOnlySql("DELETE FROM custom_patients"), /READ ONLY/i);
		assert.throws(() => assertReadOnlySql("SELECT 1; DROP TABLE custom_patients"), /составные|READ ONLY/i);

		const probeRes = await bridge.probeDatabaseConnection({
			connectorKind: "sqlite_ro",
			filePath: sqlitePath,
		});
		assert.equal(probeRes.ok, true);
		assert.equal(probeRes.readOnlyVerified, true);
		assert.equal(probeRes.tables.length, 2);
		assert.equal(probeRes.foreignKeys.length, 1);
		assert.equal(probeRes.foreignKeys[0].fromTable, "custom_visits");
		assert.equal(probeRes.foreignKeys[0].toTable, "custom_patients");
		const patTable = probeRes.tables.find((t) => t.tableName === "custom_patients");
		assert.equal(patTable?.supportsDeltaWatermark, true);
		assert.equal(patTable?.watermarkColumn, "updated_at");

		const mssqlUnreachable = await bridge.probeDatabaseConnection({
			connectorKind: "mssql_ro",
			server: "127.0.0.1",
			database: "IDENT",
			requestTimeoutMs: 500,
		});
		assert.equal(mssqlUnreachable.ok, false);
		assert.equal(mssqlUnreachable.missingDriver, undefined);

		const mssqlMissing = await bridge.probeDatabaseConnection(
			{
				connectorKind: "mssql_ro",
				server: "127.0.0.1",
				database: "IDENT",
			},
			{ driverOverrides: { tedious: null } },
		);
		assert.equal(mssqlMissing.ok, false);
		assert.equal(mssqlMissing.missingDriver, "tedious");
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave M4 restoreBakLocalDb drops temporary LocalDB database in finally even on failure", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m4-bak-"));
	const bakPath = path.join(tmpDir, "ident.bak");
	fs.writeFileSync(bakPath, "TAPE_MOCK_BACKUP", "utf8");
	const executedQueries = [];

	try {
		const res = await bridge.restoreBakLocalDb(
			{
				bakPath,
				onRestored: async () => {
					throw new Error("Simulated extraction failure");
				},
			},
			{
				runSqlCmdFn: async (sqlText) => {
					executedQueries.push(sqlText);
					if (sqlText.startsWith("RESTORE FILELISTONLY")) {
						return "LogicalName\tPhysicalName\tType\nIDENT_Data\tC:\\IDENT.mdf\tD\nIDENT_Log\tC:\\IDENT.ldf\tL\n";
					}
					if (sqlText.includes("INFORMATION_SCHEMA.TABLES")) {
						return "TABLE_SCHEMA\tTABLE_NAME\ndbo\tPersons\ndbo\tPatients\n";
					}
					return "";
				},
			},
		);

		assert.equal(res.ok, false);
		assert.match(res.error, /Simulated extraction failure/);
		assert.ok(executedQueries.some((q) => q.includes("SET READ_ONLY WITH NO_WAIT")));
		assert.ok(
			executedQueries.some((q) => q.includes("DROP DATABASE")),
			"DROP DATABASE must always execute inside finally block",
		);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave M4 extractToLocalNdjson streams SQLite >250 rows in chunks to disk and loopback HTTP ingest-stream", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m4-ndjson-"));
	const sqlitePath = path.join(tmpDir, "clinic.sqlite");
	const outDir = path.join(tmpDir, "out");
	const db = new DatabaseSync(sqlitePath);
	db.exec("CREATE TABLE patients (id INTEGER PRIMARY KEY, full_name TEXT NOT NULL);");
	const insert = db.prepare("INSERT INTO patients (id, full_name) VALUES (?, ?)");
	for (let i = 1; i <= 310; i += 1) {
		insert.run(i, `Пациент №${i}`);
	}
	db.close();

	const receivedBodies = [];
	const srv = http.createServer((req, res) => {
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", () => {
			receivedBodies.push({
				sourceKey: req.headers["x-migration-source-key"],
				text: Buffer.concat(chunks).toString("utf8"),
			});
			res.writeHead(201, { "content-type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
		});
	});
	await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
	const port = srv.address().port;

	try {
		const res = await bridge.extractToLocalNdjson({
			connectorKind: "sqlite_ro",
			filePath: sqlitePath,
			outputDir: outDir,
			batchSize: 250,
			ingestUrl: `http://127.0.0.1:${port}/api/migration/bundles/123/ingest-stream`,
			authToken: "secret-staff-jwt",
		});

		assert.equal(res.ok, true, res.error);
		assert.equal(res.files.length, 1);
		assert.equal(res.files[0].rowCount, 310);
		assert.equal(res.files[0].streamedToApi, true);
		assert.equal(fs.existsSync(res.manifestPath), true);
		assert.equal(receivedBodies.length, 1);
		const lines = receivedBodies[0].text.trim().split("\n");
		assert.equal(lines.length, 310);
		assert.equal(JSON.parse(lines[309]).full_name, "Пациент №310");
	} finally {
		await new Promise((resolve) => srv.close(resolve));
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave M4 scanImagingRoot reads strictly <=256KB DICOM headers without pixels in RAM and matches patients", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m4-img-"));
	const dcmPath = path.join(tmpDir, "cbct_01.dcm");
	const jpgPath = path.join(tmpDir, "patient_EXT42_tooth16.jpg");

	const dcmBuf = buildSyntheticDicomBuffer({
		patientName: "Смирнова^Елена^Викторовна",
		patientId: "EXT-42",
		modality: "CT",
		studyUid: "1.2.826.0.1.3680043.8.498.999",
	});
	fs.writeFileSync(dcmPath, dcmBuf);
	fs.writeFileSync(jpgPath, Buffer.from("EXIF_HEAD_2025:11:20 14:15:00_END", "latin1"));

	try {
		const res = await bridge.scanImagingRoot({
			rootDir: tmpDir,
			patientsHint: [{ id: "p-42", externalId: "EXT-42", fullName: "Смирнова Елена Викторовна" }],
		});

		assert.equal(res.ok, true);
		assert.equal(res.files.length, 2);
		assert.equal(res.studies.length, 1);
		const dicomEntry = res.files.find((f) => f.kind === "dicom");
		assert.ok(dicomEntry);
		assert.equal(dicomEntry.headerBytesRead, 256 * 1024);
		assert.ok(dicomEntry.byteSize > 400 * 1024);
		assert.equal(dicomEntry.patientName, "Смирнова Елена Викторовна");
		assert.equal(dicomEntry.matchedPatientExternalId, "EXT-42");
		assert.equal(typeof dicomEntry.sha256, "string");
		assert.equal(dicomEntry.sha256.length, 64);

		const jpgEntry = res.files.find((f) => f.fileName === "patient_EXT42_tooth16.jpg");
		assert.ok(jpgEntry);
		assert.equal(jpgEntry.toothCode, "16");
		assert.equal(jpgEntry.capturedAt, "2025-11-20T14:15:00");
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave V2.9-D Electron production DB drivers are declared and resolvable in staged Electron node_modules", () => {
	const testDir = path.dirname(fileURLToPath(import.meta.url));
	const electronPkg = JSON.parse(
		fs.readFileSync(path.resolve(testDir, "..", "package.json"), "utf8"),
	);
	for (const pkg of ["mysql2", "node-firebird", "pg", "sax", "tedious"]) {
		assert.ok(electronPkg.dependencies?.[pkg], `electron/package.json must declare ${pkg}`);
	}

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-v29d-drivers-"));
	try {
		const stagedNodeModules = path.join(tmpDir, "resources", "api", "node_modules");
		fs.mkdirSync(stagedNodeModules, { recursive: true });
		for (const pkg of ["tedious", "node-firebird", "mysql2", "sax", "pg"]) {
			const realPkg = tryLoadOptionalModule(pkg);
			assert.equal(realPkg.ok, true, `Real driver ${pkg} must load without mocks: ${realPkg.error || ""}`);
			assert.ok(realPkg.mod);

			const stagedPkgDir = path.join(stagedNodeModules, pkg);
			fs.mkdirSync(stagedPkgDir, { recursive: true });
			fs.writeFileSync(
				path.join(stagedPkgDir, "package.json"),
				JSON.stringify({ name: pkg, version: "1.0.0", main: "index.js" }),
				"utf8",
			);
			fs.writeFileSync(
				path.join(stagedPkgDir, "index.js"),
				`module.exports = { stagedDriver: ${JSON.stringify(pkg)} };\n`,
				"utf8",
			);
			const fromStaged = tryLoadOptionalModule(pkg, {}, [stagedNodeModules]);
			assert.equal(fromStaged.ok, true);
			assert.equal(fromStaged.mod.stagedDriver, pkg);
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
