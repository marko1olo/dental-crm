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
	const mainFrame = { url: "http://127.0.0.1:4199/" };
	const trustedWin = { isDestroyed: () => false, webContents: { mainFrame } };
	const validEvent = { sender: trustedWin.webContents, senderFrame: mainFrame };
	const registered = new Map();
	const mockIpcMain = {
		handle(channel, handler) {
			registered.set(channel, handler);
		},
	};
	ipcHandlers.registerIpcHandlers({
		ipcMain: mockIpcMain,
		getMainWindow: () => trustedWin,
		getAllowedOrigins: () => ["http://127.0.0.1:4199"],
	});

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

	const probeEmpty = await registered.get("dente:migration-probe-connection")(validEvent, {});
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
				platform: "win32",
				hasLocalDb: true,
				hasGbak: false,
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
		assert.equal(res.hasLocalDb, true);
		assert.equal(res.hasGbak, false);
		assert.equal(res.dbFiles.length, 1);
		assert.equal(res.dbFiles[0].ext, ".bak");
		assert.equal(res.imagingFolders.length, 1);
		assert.equal(res.imagingFolders[0].fileCount, 1);
		assert.ok(typeof res.suggestedNextStepRu === "string" && res.suggestedNextStepRu.includes("MS SQL"));
		assert.ok(res.elapsedMs <= bridge.MAX_DISCOVERY_TIMEOUT_MS);
		const sqlItem = res.items.find((i) => i.serviceName === "MSSQL$SQLEXPRESS");
		assert.ok(sqlItem);
		assert.equal(sqlItem.vendor, "ident");
		assert.equal(sqlItem.serviceState, "RUNNING");
		assert.equal(sqlItem.port, 1433);
		assert.ok(typeof sqlItem.suggestedNextStepRu === "string" && sqlItem.suggestedNextStepRu.includes(".bak"));
		assert.ok(res.items.some((i) => i.serviceName === "FirebirdServerDefaultInstance"));
		assert.ok(res.items.some((i) => i.connectorKind === "odata_1c"));
		assert.ok(res.items.some((i) => i.detectionMethod === "filesystem" && i.dbFiles.length === 1));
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

test("Wave M4 extractToLocalNdjson streams SQLite >250 rows in chunks to disk and loopback HTTP upload", async () => {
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
			ingestUrl: `http://127.0.0.1:${port}/api/migration/bundles/123/upload`,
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

test("Wave M8-1 extractToLocalNdjson streams mssql_ro, firebird_ro, mysql_ro and postgres_ro (incl. composite PK, UUID & Cyrillic)", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m8-stream-"));
	try {
		// 1) MS SQL (tedious mock): >500 rows, integer keyset, composite PK & UUID fallback, Cyrillic names, close in finally, secret scrubbing
		const mssqlRows = Array.from({ length: 520 }, (_, i) => ({ ID: i + 1, FullName: `Пациент MS ${i + 1}` }));
		const compositeRows = [
			{ patient_id: 1, tooth_num: 11, status: "healthy" },
			{ patient_id: 1, tooth_num: 12, status: "caries" },
			{ patient_id: 1, tooth_num: 13, status: "filling" },
			{ patient_id: 2, tooth_num: 21, status: "crown" },
		];
		const guidRows = [
			{ uid: "a0000000-0000-0000-0000-000000000001", title: "А" },
			{ uid: "00000000-0000-0000-0000-000000000002", title: "Б" },
			{ uid: "b0000000-0000-0000-0000-000000000003", title: "В" },
		];
		const cyrillicRows = [
			{ КодПациента: 10, ФИО: "Иванов Иван" },
			{ КодПациента: 20, ФИО: "Петрова Анна" },
		];
		let mssqlClosed = 0;
		const mssqlDriver = {
			TYPES: { Int: "Int", BigInt: "BigInt", NVarChar: "NVarChar" }, // intentionally omits UniqueIdentifier to verify safe OFFSET/FETCH fallback
			Connection: class MockMssqlConn {
				constructor(cfg) {
					this.cfg = cfg;
					this.handlers = new Map();
					assert.equal(cfg.options.readOnlyIntent, true);
				}
				on(ev, cb) {
					const list = this.handlers.get(ev) || [];
					list.push(cb);
					this.handlers.set(ev, list);
				}
				connect() {
					queueMicrotask(() => (this.handlers.get("connect") || []).forEach((fn) => fn(null)));
				}
				execSql(req) {
					if (req.sql.startsWith("SET TRANSACTION ISOLATION LEVEL")) {
						queueMicrotask(() => req.cb(null));
						return;
					}
					assertReadOnlySql(req.sql);
					let outRows = [];
					if (req.sql.includes("@@VERSION")) outRows = [{ server_version: "MS SQL 2022" }];
					else if (req.sql.includes("INFORMATION_SCHEMA.TABLES")) {
						outRows = [
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "ToothMap" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "GuidDocs" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Пациенты" },
						];
					} else if (req.sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
						outRows = [
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons", COLUMN_NAME: "ID", DATA_TYPE: "int", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons", COLUMN_NAME: "FullName", DATA_TYPE: "nvarchar", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "ToothMap", COLUMN_NAME: "patient_id", DATA_TYPE: "int", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "ToothMap", COLUMN_NAME: "tooth_num", DATA_TYPE: "int", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "ToothMap", COLUMN_NAME: "status", DATA_TYPE: "nvarchar", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "GuidDocs", COLUMN_NAME: "uid", DATA_TYPE: "uniqueidentifier", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "GuidDocs", COLUMN_NAME: "title", DATA_TYPE: "nvarchar", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Пациенты", COLUMN_NAME: "КодПациента", DATA_TYPE: "int", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Пациенты", COLUMN_NAME: "ФИО", DATA_TYPE: "nvarchar", IS_NULLABLE: "NO" },
						];
					} else if (req.sql.includes("TABLE_CONSTRAINTS")) {
						outRows = [
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons", COLUMN_NAME: "ID" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "ToothMap", COLUMN_NAME: "patient_id" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "ToothMap", COLUMN_NAME: "tooth_num" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "GuidDocs", COLUMN_NAME: "uid" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Пациенты", COLUMN_NAME: "КодПациента" },
						];
					} else if (req.sql.includes("sys.partitions")) {
						outRows = [{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons", ROW_COUNT: 520 }];
					} else if (req.sql.includes("sys.foreign_keys")) {
						outRows = [];
					} else if (req.sql.includes("[dbo].[Persons]") && req.sql.includes("TOP (@batchSize)")) {
						assert.ok(req.params.batchSize <= 250);
						const cursorVal = req.params.cursorVal ?? 0;
						if (req.params.cursorVal !== undefined) assert.equal(typeof cursorVal, "number");
						outRows = mssqlRows.filter((r) => r.ID > cursorVal).slice(0, req.params.batchSize);
					} else if (req.sql.includes("[dbo].[ToothMap]")) {
						// Must use composite ORDER BY + OFFSET/FETCH, NOT single-column keyset
						assert.match(req.sql, /ORDER BY \[patient_id\] ASC, \[tooth_num\] ASC OFFSET @offsetRows ROWS FETCH NEXT @batchSize ROWS ONLY/);
						outRows = compositeRows.slice(req.params.offsetRows, req.params.offsetRows + req.params.batchSize);
					} else if (req.sql.includes("[dbo].[GuidDocs]")) {
						// Must NOT use NVarChar keyset on UNIQUEIDENTIFIER when TYPES.UniqueIdentifier is absent
						assert.match(req.sql, /OFFSET @offsetRows ROWS FETCH NEXT @batchSize ROWS ONLY/);
						outRows = guidRows.slice(req.params.offsetRows, req.params.offsetRows + req.params.batchSize);
					} else if (req.sql.includes("[dbo].[Пациенты]")) {
						assert.match(req.sql, /ORDER BY \[КодПациента\] ASC/);
						const cursorVal = req.params.cursorVal ?? 0;
						outRows = cyrillicRows.filter((r) => r.КодПациента > cursorVal).slice(0, req.params.batchSize);
					}
					queueMicrotask(() => {
						for (const row of outRows) {
							const cols = Object.entries(row).map(([colName, value]) => ({ metadata: { colName }, value }));
							req.emit("row", cols);
						}
						req.cb(null);
					});
				}
				cancel() {}
				close() {
					mssqlClosed += 1;
				}
			},
			Request: class MockMssqlReq {
				constructor(sql, cb) {
					this.sql = sql;
					this.cb = cb;
					this.params = {};
					this.listeners = new Map();
				}
				addParameter(name, _type, value) {
					this.params[name] = value;
				}
				on(ev, cb) {
					this.listeners.set(ev, cb);
				}
				emit(ev, data) {
					this.listeners.get(ev)?.(data);
				}
			},
		};

		const msRes = await bridge.extractToLocalNdjson(
			{
				connectorKind: "mssql_ro",
				host: "127.0.0.1",
				database: "IDENT",
				user: "ro_user",
				password: "SuperSecretMsPassword!",
				outputDir: path.join(tmpDir, "mssql"),
				batchSize: 999,
			},
			{ driverOverrides: { tedious: mssqlDriver } },
		);
		assert.equal(msRes.ok, true, msRes.error);
		assert.equal(msRes.files.find((f) => f.sourceKey === "dbo.Persons").rowCount, 520);
		assert.equal(msRes.files.find((f) => f.sourceKey === "dbo.ToothMap").rowCount, 4, "Composite PK must not drop rows");
		assert.equal(msRes.files.find((f) => f.sourceKey === "dbo.GuidDocs").rowCount, 3, "UUID PK must not drop rows");
		assert.equal(msRes.files.find((f) => f.sourceKey === "dbo.Пациенты").rowCount, 2);
		assert.ok(mssqlClosed >= 5, "MS SQL connection must close in finally for probe + every stream");

		// Password must be scrubbed if driver echoes it in an error
		const leakingMssqlDriver = {
			...mssqlDriver,
			Connection: class LeakConn {
				on(ev, cb) {
					if (ev === "connect") this._cb = cb;
				}
				connect() {
					queueMicrotask(() => this._cb(new Error("Login failed with pwd=SuperSecretMsPassword!")));
				}
				close() {}
			},
		};
		const msFail = await bridge.probeDatabaseConnection(
			{ connectorKind: "mssql_ro", host: "127.0.0.1", database: "IDENT", password: "SuperSecretMsPassword!" },
			{ driverOverrides: { tedious: leakingMssqlDriver } },
		);
		assert.equal(msFail.ok, false);
		assert.equal(msFail.error.includes("SuperSecretMsPassword!"), false, "Password must never leak in error");

		// 2) Firebird (node-firebird mock): WIN1251, READ_COMMITTED_READ_ONLY, PK-less FIRST/SKIP, detach in finally & gbak env secret
		let fbDetached = 0;
		const fbRows = Array.from({ length: 305 }, (_, i) => ({ NOTE: `Запись ${i + 1}` }));
		let fbSeenCharset = "";
		let fbSeenIso = null;
		const fbDriver = {
			ISOLATION_READ_COMMITTED_READ_ONLY: "RC_RO",
			ISOLATION_READ_COMMITTED: "RC_RW",
			attach(opts, cb) {
				fbSeenCharset = opts.charset;
				cb(null, {
					transaction(iso, txCb) {
						fbSeenIso = iso;
						txCb(null, {
							query(sqlText, qParams, qCb) {
								assertReadOnlySql(sqlText);
								if (sqlText.includes("FROM RDB$RELATIONS")) qCb(null, [{ RELATION_NAME: "NOTES" }]);
								else if (sqlText.includes("FROM RDB$RELATION_FIELDS")) {
									qCb(null, [{ RELATION_NAME: "NOTES", FIELD_NAME: "NOTE", NULL_FLAG: 0, FIELD_TYPE: 37 }]);
								} else if (sqlText.includes("PRIMARY KEY") || sqlText.includes("RDB$REF_CONSTRAINTS")) {
									qCb(null, []);
								} else if (sqlText.includes("FIRST ? SKIP ?")) {
									const [first, skip] = qParams;
									assert.ok(first <= 250);
									qCb(null, fbRows.slice(skip, skip + first));
								} else {
									qCb(null, []);
								}
							},
							commit(cCb) { cCb(null); },
							rollback(rCb) { rCb(); },
						});
					},
					detach(dCb) {
						fbDetached += 1;
						dCb?.();
					},
				});
			},
		};
		const fakeFbkPath = path.join(tmpDir, "clinic.fbk");
		fs.writeFileSync(fakeFbkPath, "MOCK_FBK_BACKUP", "utf8");
		let gbakSeenArgs = [];
		let gbakSeenEnv = {};
		const fbRes = await bridge.extractToLocalNdjson(
			{
				connectorKind: "firebird_ro",
				fbkPath: fakeFbkPath,
				user: "SYSDBA",
				password: "FbSecretPassword#9",
				outputDir: path.join(tmpDir, "fb"),
				batchSize: 500,
			},
			{
				driverOverrides: { "node-firebird": fbDriver },
				execFileFn: async (_bin, args, opts) => {
					gbakSeenArgs = args;
					gbakSeenEnv = opts.env;
					return { stdout: "", stderr: "" };
				},
			},
		);
		assert.equal(fbRes.ok, true, fbRes.error);
		assert.equal(fbSeenCharset, "WIN1251");
		assert.equal(fbSeenIso, "RC_RO");
		assert.equal(fbRes.files[0].rowCount, 305);
		assert.ok(fbDetached >= 2, "Firebird db.detach() must run in finally");
		assert.equal(gbakSeenArgs.join(" ").includes("FbSecretPassword#9"), false, "gbak password must NEVER appear in argv");
		assert.equal(gbakSeenEnv.ISC_PASSWORD, "FbSecretPassword#9", "gbak password must be passed via ISC_PASSWORD env");

		// 3) MySQL (mysql2/promise mock): READ ONLY session + LIMIT/OFFSET + end in finally
		const mysqlRows = Array.from({ length: 280 }, (_, i) => ({ label: `Услуга ${i + 1}` }));
		let mysqlEnded = 0;
		const mysqlEvents = [];
		const mysqlDriver = {
			async createConnection() {
				return {
					async query(sqlText, qParams = []) {
						mysqlEvents.push(sqlText);
						if (sqlText.startsWith("SET SESSION TRANSACTION READ ONLY") || sqlText === "START TRANSACTION READ ONLY" || sqlText === "COMMIT" || sqlText === "ROLLBACK") {
							return [[]];
						}
						assertReadOnlySql(sqlText);
						if (sqlText.includes("VERSION()")) return [[{ server_version: "8.0.40" }]];
						if (sqlText.includes("information_schema.TABLES")) return [[{ TABLE_SCHEMA: "dp", TABLE_NAME: "items", TABLE_ROWS: 280 }]];
						if (sqlText.includes("information_schema.COLUMNS")) return [[{ TABLE_NAME: "items", COLUMN_NAME: "label", DATA_TYPE: "varchar", IS_NULLABLE: "YES", COLUMN_KEY: "" }]];
						if (sqlText.includes("KEY_COLUMN_USAGE")) return [[]];
						if (sqlText.includes("LIMIT ? OFFSET ?")) {
							const [limit, offset] = qParams;
							assert.ok(limit <= 250);
							return [mysqlRows.slice(offset, offset + limit)];
						}
						return [[]];
					},
					async end() {
						mysqlEnded += 1;
					},
				};
			},
		};
		const myRes = await bridge.extractToLocalNdjson(
			{ connectorKind: "mysql_ro", host: "127.0.0.1", database: "dp", user: "ro", outputDir: path.join(tmpDir, "mysql"), batchSize: 400 },
			{ driverOverrides: { "mysql2/promise": mysqlDriver } },
		);
		assert.equal(myRes.ok, true, myRes.error);
		assert.equal(myRes.files[0].rowCount, 280);
		assert.ok(mysqlEnded >= 2, "MySQL conn.end() must run in finally");
		assert.ok(mysqlEvents.includes("SET SESSION TRANSACTION READ ONLY"));

		// 4) PostgreSQL (pg mock): PK-less NO SCROLL CURSOR + FETCH + CLOSE + reltuples estimatedRows
		const pgRows = Array.from({ length: 300 }, (_, i) => ({ val: `PG-${i + 1}` }));
		let pgEnded = 0;
		let pgCursorOffset = 0;
		let pgClosedCursor = false;
		const pgDriver = {
			Client: class MockPgClient {
				async connect() {}
				async query(sqlText) {
					if (sqlText === "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY" || sqlText === "BEGIN READ ONLY" || sqlText === "COMMIT" || sqlText === "ROLLBACK") {
						return { rows: [] };
					}
					assertReadOnlySql(sqlText);
					if (sqlText.includes("version()")) return { rows: [{ v: "PostgreSQL 18.4" }] };
					if (sqlText.includes("information_schema.tables")) return { rows: [{ table_schema: "public", table_name: "notes_no_pk" }] };
					if (sqlText.includes("information_schema.columns")) return { rows: [{ table_schema: "public", table_name: "notes_no_pk", column_name: "val", data_type: "text", is_nullable: "YES" }] };
					if (sqlText.includes("PRIMARY KEY") || sqlText.includes("FOREIGN KEY")) return { rows: [] };
					if (sqlText.includes("pg_class")) return { rows: [{ table_schema: "public", table_name: "notes_no_pk", est: 300 }] };
					if (sqlText.startsWith("DECLARE dente_ro_cursor")) {
						pgCursorOffset = 0;
						return { rows: [] };
					}
					if (sqlText.startsWith("FETCH ")) {
						const match = sqlText.match(/FETCH\s+(\d+)/i);
						const n = Number(match[1]);
						assert.ok(n <= 250);
						const slice = pgRows.slice(pgCursorOffset, pgCursorOffset + n);
						pgCursorOffset += slice.length;
						return { rows: slice };
					}
					if (sqlText === "CLOSE dente_ro_cursor") {
						pgClosedCursor = true;
						return { rows: [] };
					}
					return { rows: [] };
				}
				async end() {
					pgEnded += 1;
				}
			},
		};
		const pgProbe = await bridge.probeDatabaseConnection(
			{ connectorKind: "postgres_ro", host: "127.0.0.1", database: "legacy" },
			{ driverOverrides: { pg: pgDriver } },
		);
		assert.equal(pgProbe.ok, true);
		assert.equal(pgProbe.tables[0].estimatedRows, 300);

		const pgRes = await bridge.extractToLocalNdjson(
			{ connectorKind: "postgres_ro", host: "127.0.0.1", database: "legacy", outputDir: path.join(tmpDir, "pg"), batchSize: 1000 },
			{ driverOverrides: { pg: pgDriver } },
		);
		assert.equal(pgRes.ok, true, pgRes.error);
		assert.equal(pgRes.files[0].rowCount, 300);
		assert.equal(pgClosedCursor, true, "PG cursor must be closed");
		assert.ok(pgEnded >= 2, "PG client.end() must run in finally");

		// AbortSignal test: aborted returns ok:false, aborted:true
		const controller = new AbortController();
		controller.abort();
		const abortedRes = await bridge.extractToLocalNdjson(
			{ connectorKind: "mssql_ro", host: "127.0.0.1", database: "IDENT", tables: ["dbo.Persons"], outputDir: path.join(tmpDir, "aborted"), signal: controller.signal },
			{ driverOverrides: { tedious: mssqlDriver } },
		);
		assert.equal(abortedRes.ok, false);
		assert.equal(abortedRes.aborted, true);

		// assertReadOnlySql blocks mutating DECLARE cursor smuggling
		assert.throws(
			() => assertReadOnlySql("DECLARE c NO SCROLL CURSOR FOR DELETE FROM patients"),
			/READ ONLY/i,
		);

		// Oversized NDJSON row (>1 MiB) fails fast instead of exhausting RAM on 4 GiB PCs
		const hugeRowRes = await bridge.extractToLocalNdjson(
			{
				connectorKind: "sqlite_ro",
				tables: ["big_blob"],
				outputDir: path.join(tmpDir, "huge"),
			},
			{
				// Return 1 row exceeding 1 MiB to prove row cap rejects oversized payloads
				streamTableFn: async function* () {
					yield { sourceKey: "big_blob", startRowNumber: 1, rows: [{ payload: "x".repeat(1024 * 1024 + 128) }] };
				},
			},
		);
		assert.equal(hugeRowRes.ok, false);
		assert.match(hugeRowRes.error, /1 МБ/);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave M8-3 restoreBakLocalDb loads columns, PKs, estimatedRows, handles missing LocalDB & drops DB on failure", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m8-bak-"));
	const bakPath = path.join(tmpDir, "ident_v2.bak");
	fs.writeFileSync(bakPath, "TAPE_MOCK_BACKUP", "utf8");
	try {
		const res = await bridge.restoreBakLocalDb(
			{ bakPath },
			{
				runSqlCmdFn: async (sqlText) => {
					if (sqlText.startsWith("RESTORE FILELISTONLY")) {
						return "LogicalName\tPhysicalName\tType\nIDENT_Data\tC:\\IDENT.mdf\tD\nIDENT_Log\tC:\\IDENT.ldf\tL\n";
					}
					if (sqlText.includes("INFORMATION_SCHEMA.TABLES")) {
						return "TABLE_SCHEMA\tTABLE_NAME\ndbo\tPersons\n";
					}
					if (sqlText.includes("INFORMATION_SCHEMA.COLUMNS")) {
						return [
							"TABLE_SCHEMA\tTABLE_NAME\tCOLUMN_NAME\tDATA_TYPE\tIS_NULLABLE",
							"dbo\tPersons\tID\tint\tNO",
							"dbo\tPersons\tupdated_at\tdatetime2\tYES",
						].join("\n");
					}
					if (sqlText.includes("CONSTRAINT_TYPE = 'PRIMARY KEY'")) {
						return "TABLE_SCHEMA\tTABLE_NAME\tCOLUMN_NAME\ndbo\tPersons\tID\n";
					}
					if (sqlText.includes("sys.partitions")) {
						return "TABLE_SCHEMA\tTABLE_NAME\tROW_COUNT\ndbo\tPersons\t4215\n";
					}
					return "";
				},
			},
		);
		assert.equal(res.ok, true, res.error);
		assert.equal(res.tables.length, 1);
		assert.equal(res.tables[0].estimatedRows, 4215);
		assert.equal(res.tables[0].columns.length, 2);
		assert.equal(res.tables[0].columns[0].isPrimaryKey, true);
		assert.equal(res.tables[0].supportsDeltaWatermark, true);
		assert.equal(res.tables[0].watermarkColumn, "updated_at");

		// Missing sqlcmd / LocalDB returns actionable errorCode LOCALDB_UNAVAILABLE
		const missingRes = await bridge.restoreBakLocalDb(
			{ bakPath },
			{
				execFileFn: async () => {
					const err = new Error("spawn sqlcmd ENOENT");
					err.code = "ENOENT";
					throw err;
				},
			},
		);
		assert.equal(missingRes.ok, false);
		assert.equal(missingRes.errorCode, "LOCALDB_UNAVAILABLE");
		assert.match(missingRes.error, /CSV\/XLSX/);
		assert.equal(missingRes.cleanedUp, true);

		// Partial failure during restore still triggers DROP DATABASE
		const dropCalls = [];
		const midFailRes = await bridge.restoreBakLocalDb(
			{ bakPath },
			{
				runSqlCmdFn: async (sqlText) => {
					if (sqlText.includes("DROP DATABASE")) dropCalls.push(sqlText);
					if (sqlText.startsWith("RESTORE DATABASE")) throw new Error("Disk full during restore");
					return "";
				},
			},
		);
		assert.equal(midFailRes.ok, false);
		assert.equal(dropCalls.length, 1, "DROP DATABASE must execute even when RESTORE throws midway");
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave M8-4/M8-7 discoverLocalCrms works cross-platform (win32/darwin/linux) and fixes d4w/archimed DBMS assumptions", async () => {
	const d4wEntry = bridge.DEFAULT_CRM_PROGRAM_ROOTS.find((e) => e.vendor === "d4w");
	const archimedEntry = bridge.DEFAULT_CRM_PROGRAM_ROOTS.find((e) => e.vendor === "archimed");
	assert.ok(d4wEntry);
	assert.notEqual(d4wEntry.connectorKind, "firebird_ro");
	assert.match(d4wEntry.titleRu, /Sybase|SQL Anywhere/i);
	assert.ok(archimedEntry);
	assert.notEqual(archimedEntry.connectorKind, "firebird_ro");
	assert.ok(archimedEntry.possibleConnectors.includes("mssql_ro"));

	const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "dente-m8-home-"));
	const downloadsDir = path.join(fakeHome, "Downloads");
	fs.mkdirSync(downloadsDir, { recursive: true });
	fs.writeFileSync(path.join(downloadsDir, "ident_dump.bak"), "TAPE", "utf8");

	try {
		// macOS (darwin): brew services + ~/Downloads/.bak hint + structured facts
		const macRes = await bridge.discoverLocalCrms(
			{ skipPortScan: true },
			{
				platform: "darwin",
				homeDir: fakeHome,
				hasLocalDb: false,
				hasGbak: false,
				execFileFn: async (cmd, args) => {
					assert.equal(cmd, "brew");
					assert.deepEqual(args, ["services", "list"]);
					return {
						stdout: "Name          Status  User\npostgresql@16 started dev\nmysql         stopped dev\n",
						stderr: "",
					};
				},
			},
		);
		assert.equal(macRes.ok, true);
		assert.equal(macRes.platform, "darwin");
		assert.equal(macRes.hasLocalDb, false);
		assert.equal(macRes.dbFiles.length, 1);
		assert.ok(macRes.items.some((i) => i.detectionMethod === "macos_service" && i.connectorKind === "postgres_ro" && i.serviceState === "STARTED"));
		assert.ok(macRes.items.some((i) => i.detectionMethod === "filesystem" && i.dbFiles.some((f) => f.endsWith("ident_dump.bak"))));
		assert.ok(macRes.warnings.some((w) => w.includes("macOS") && w.includes(".bak")));
		assert.ok(macRes.suggestedNextStepRu.length > 0);

		// Linux: systemctl + ~/Downloads/.bak hint + structured facts
		const linuxRes = await bridge.discoverLocalCrms(
			{ skipPortScan: true },
			{
				platform: "linux",
				homeDir: fakeHome,
				hasLocalDb: false,
				hasGbak: true,
				execFileFn: async (cmd) => {
					assert.equal(cmd, "systemctl");
					return {
						stdout: "firebird3.0.service loaded active running Firebird 3.0\nmssql-server.service loaded active running MS SQL\n",
						stderr: "",
					};
				},
			},
		);
		assert.equal(linuxRes.ok, true);
		assert.equal(linuxRes.platform, "linux");
		assert.equal(linuxRes.hasGbak, true);
		assert.ok(linuxRes.items.some((i) => i.detectionMethod === "linux_service" && i.connectorKind === "firebird_ro" && i.suggestedNextStepRu.includes("gbak")));
		assert.ok(linuxRes.items.some((i) => i.detectionMethod === "linux_service" && i.connectorKind === "mssql_ro"));
		assert.ok(linuxRes.warnings.some((w) => w.includes("Linux") && w.includes(".bak")));
	} finally {
		fs.rmSync(fakeHome, { recursive: true, force: true });
	}
});
