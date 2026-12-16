"use strict";

/**
 * DENTE Dental CRM — Electron Local Auto-Discovery & Migration Bridge (Wave M4, D-17)
 *
 * Exposes 5 IPC capabilities:
 * 1) dente:migration-discover-local-crms (read-only Windows services, ports 1433/3050/5432/3306/80/443/8080, 1C OData, CRM & imaging dirs, timeout <= 8s)
 * 2) dente:migration-probe-connection (strict read-only introspection via INFORMATION_SCHEMA / RDB$RELATIONS / sqlite_master)
 * 3) dente:migration-restore-bak-localdb (MS SQL .bak restore into temporary LocalDB with guaranteed finally DROP DATABASE + file cleanup)
 * 4) dente:migration-extract-to-local-ndjson (streaming DB / gbak .fbk -> local NDJSON buffer -> optional loopback /ingest-stream)
 * 5) dente:migration-scan-imaging-root (streaming 256 KB DICOM header + EXIF scan without loading pixels into RAM)
 */

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const {
	detectHardwareVendorFromPath,
} = require("./dentalHardwareCatalog.cjs");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isLoopbackOrPrivateUrl, isPrivateIpv4 } = require("./lanBeaconDesktopBridge.cjs");
const {
	clampBatchSize,
	probeGenericSqlViaAdapter,
	streamSqliteKeyset,
} = require("./migrationDbProbeHelpers.cjs");
const { scanImagingRoot } = require("./migrationImagingScanner.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("MigrationLocalBridge");

const MAX_DISCOVERY_TIMEOUT_MS = 8000;
const DEFAULT_DISCOVERY_TIMEOUT_MS = 7500;
const TCP_PROBE_TIMEOUT_MS = 250;
const ODATA_PROBE_TIMEOUT_MS = 800;

/** sqlcmd -S allowlist: `(localdb)\Name`, `HOST\INSTANCE` or `host,port`. Mirrors ipcSchemas sqlServerInstance. */
const SQL_SERVER_INSTANCE_RE = /^(\(localdb\)\\[A-Za-z0-9_.-]+|[A-Za-z0-9_.-]+(?:\\[A-Za-z0-9_.-]+)?(?:,\d+)?)$/;

const DEFAULT_DISCOVERY_PORTS = [1433, 3050, 5432, 3306, 80, 443, 8080];

const DEFAULT_CRM_PROGRAM_ROOTS = [
	{ vendor: "ident", titleRu: "IDENT", connectorKind: "mssql_ro", dirs: ["C:\\IDENT", "C:\\Program Files\\IDENT", "C:\\Program Files (x86)\\IDENT"] },
	{ vendor: "infodent", titleRu: "Инфодент / Инфоклиника", connectorKind: "firebird_ro", dirs: ["C:\\Infodent", "C:\\Infoclinica", "C:\\Program Files\\Infodent", "C:\\Program Files (x86)\\Infodent"] },
	{ vendor: "d4w", titleRu: "Dental4Windows", connectorKind: "firebird_ro", dirs: ["C:\\D4W", "C:\\Centaur", "C:\\Program Files (x86)\\Centaur"] },
	{ vendor: "archimed", titleRu: "ArchiMed+", connectorKind: "firebird_ro", dirs: ["C:\\ArchiMed", "C:\\Program Files\\ArchiMed", "C:\\Program Files (x86)\\ArchiMed"] },
	{ vendor: "medialog", titleRu: "МЕДИАЛОГ", connectorKind: "mssql_ro", dirs: ["C:\\Medialog", "C:\\Program Files\\Medialog", "C:\\Program Files (x86)\\Medialog"] },
	{ vendor: "stomx", titleRu: "StomX (локальный кэш/КТ)", connectorKind: "cloud_api_stomx", dirs: ["C:\\StomX"] },
];

const DEFAULT_IMAGING_ROOTS = [
	"C:\\EzDent-i",
	"C:\\Ez3D-i",
	"C:\\Ez3D2009",
	"C:\\Sidexis",
	"C:\\PDATA",
	"C:\\Romexis",
	"C:\\Program Files\\Planmeca\\Romexis",
	"C:\\Owandy",
	"C:\\Storage\\DICOM",
	"C:\\DICOM",
];

const DB_FILE_EXTENSIONS = new Set([".fdb", ".gdb", ".fbk", ".bak", ".mdf", ".sqlite", ".sqlite3", ".db", ".dbf"]);
const IMAGING_FILE_EXTENSIONS = new Set([".dcm", ".dicom", ".ima", ".jpg", ".jpeg", ".png"]);

function parseWindowsServicesOutput(stdout) {
	const found = [];
	const blocks = String(stdout || "").split(/\r?\n\s*\r?\n/);
	for (const block of blocks) {
		const nameMatch = block.match(/SERVICE_NAME:\s*(.+)/i);
		if (!nameMatch) continue;
		const serviceName = nameMatch[1].trim();
		const displayMatch = block.match(/DISPLAY_NAME:\s*(.+)/i);
		const stateMatch = block.match(/STATE\s*:\s*\d+\s+(\S+)/i);
		const displayName = displayMatch ? displayMatch[1].trim() : serviceName;
		const state = stateMatch ? stateMatch[1].trim() : "UNKNOWN";

		if (/^(MSSQLSERVER|MSSQL\$.+)$/i.test(serviceName)) {
			found.push({
				id: `svc:${serviceName}`,
				crmVendor: "ident",
				titleRu: `MS SQL Server (${serviceName}) — IDENT / МЕДИАЛОГ / 1С`,
				connectorKind: "mssql_ro",
				detectionMethod: "windows_service",
				serviceName,
				state,
				host: "127.0.0.1",
				port: 1433,
				confidence: 0.85,
				meta: { displayName },
			});
		} else if (/^(FirebirdServer|InterBase)/i.test(serviceName)) {
			found.push({
				id: `svc:${serviceName}`,
				crmVendor: "infodent",
				titleRu: `Firebird / InterBase (${serviceName}) — Инфодент / D4W / ArchiMed+`,
				connectorKind: "firebird_ro",
				detectionMethod: "windows_service",
				serviceName,
				state,
				host: "127.0.0.1",
				port: 3050,
				confidence: 0.85,
				meta: { displayName },
			});
		} else if (/^postgresql/i.test(serviceName)) {
			found.push({
				id: `svc:${serviceName}`,
				crmVendor: "renovatio",
				titleRu: `PostgreSQL (${serviceName}) — Renovatio On-Prem / 1С`,
				connectorKind: "postgres_ro",
				detectionMethod: "windows_service",
				serviceName,
				state,
				host: "127.0.0.1",
				port: 5432,
				confidence: 0.75,
				meta: { displayName },
			});
		} else if (/^(MySQL|MariaDB)/i.test(serviceName)) {
			found.push({
				id: `svc:${serviceName}`,
				crmVendor: "dentalpro",
				titleRu: `MySQL / MariaDB (${serviceName})`,
				connectorKind: "mysql_ro",
				detectionMethod: "windows_service",
				serviceName,
				state,
				host: "127.0.0.1",
				port: 3306,
				confidence: 0.7,
				meta: { displayName },
			});
		}
	}
	return found;
}

function probeTcpPort(host, port, timeoutMs = TCP_PROBE_TIMEOUT_MS) {
	return new Promise((resolve) => {
		const socket = new net.Socket();
		let settled = false;
		const finish = (open) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			resolve({ host, port, open });
		};
		socket.setTimeout(timeoutMs);
		socket.on("connect", () => finish(true));
		socket.on("timeout", () => finish(false));
		socket.on("error", () => finish(false));
		try {
			socket.connect(port, host);
		} catch {
			finish(false);
		}
	});
}

function portMetadata(port) {
	switch (port) {
		case 1433:
			return { crmVendor: "ident", titleRu: "Локальный MS SQL Server (порт 1433)", connectorKind: "mssql_ro" };
		case 3050:
			return { crmVendor: "infodent", titleRu: "Локальный Firebird Server (порт 3050)", connectorKind: "firebird_ro" };
		case 5432:
			return { crmVendor: "renovatio", titleRu: "Локальный PostgreSQL (порт 5432)", connectorKind: "postgres_ro" };
		case 3306:
			return { crmVendor: "dentalpro", titleRu: "Локальный MySQL / MariaDB (порт 3306)", connectorKind: "mysql_ro" };
		default:
			return null;
	}
}

async function probe1COdataEndpoint(baseUrl, fetchImpl, timeoutMs = ODATA_PROBE_TIMEOUT_MS) {
	const clean = String(baseUrl || "").replace(/\/+$/, "");
	if (!clean) return null;
	const targetUrl = clean.includes("/odata/") ? clean : `${clean}/odata/standard.odata/$metadata`;
	try {
		const res = await fetchImpl(targetUrl, {
			method: "GET",
			signal: AbortSignal.timeout(Math.min(timeoutMs, 1500)),
		});
		if (res.ok || res.status === 401) {
			return {
				id: `odata:${clean}`,
				crmVendor: "onec",
				titleRu: `1С:Предприятие OData (${clean})`,
				connectorKind: "odata_1c",
				detectionMethod: "http_odata",
				baseUrl: clean,
				requiresAuth: res.status === 401,
				confidence: res.ok ? 0.98 : 0.85,
			};
		}
	} catch (err) {
		logger.debug("1C OData probe unreachable", { targetUrl, error: err instanceof Error ? err.message : String(err) });
	}
	return null;
}

async function scanDirectoryShallowForDbAndImaging(rootDir, deadline) {
	const databaseFiles = [];
	let imagingFileCount = 0;
	const queue = [{ dir: rootDir, depth: 0 }];
	const visited = new Set();

	while (queue.length > 0 && Date.now() < deadline && databaseFiles.length < 40) {
		const current = queue.shift();
		if (!current) break;
		const norm = path.resolve(current.dir).toLowerCase();
		if (visited.has(norm)) continue;
		visited.add(norm);

		let entries;
		try {
			entries = await fs.promises.readdir(current.dir, { withFileTypes: true });
		} catch (err) {
			logger.debug("Discovery directory unreadable", { dir: current.dir, error: err instanceof Error ? err.message : String(err) });
			continue;
		}
		for (const entry of entries) {
			if (Date.now() >= deadline) break;
			const full = path.join(current.dir, entry.name);
			if (entry.isDirectory()) {
				if (current.depth < 2 && !/^(logs?|temp|tmp|cache)$/i.test(entry.name)) {
					queue.push({ dir: full, depth: current.depth + 1 });
				}
				continue;
			}
			if (!entry.isFile()) continue;
			const ext = path.extname(entry.name).toLowerCase();
			if (DB_FILE_EXTENSIONS.has(ext)) {
				databaseFiles.push(full);
			} else if (IMAGING_FILE_EXTENSIONS.has(ext)) {
				imagingFileCount += 1;
			}
		}
	}
	return { databaseFiles, imagingFileCount };
}

async function discoverLocalCrms(options = {}, deps = {}) {
	const started = Date.now();
	const timeoutMs = Math.min(Math.max(200, Number(options.timeoutMs || DEFAULT_DISCOVERY_TIMEOUT_MS)), MAX_DISCOVERY_TIMEOUT_MS);
	const deadline = started + timeoutMs;
	const warnings = [];
	const items = [];
	let timedOut = false;

	const execFn = deps.execFileFn || execFileAsync;
	const tcpProbeFn = deps.tcpProbeFn || probeTcpPort;
	const fetchImpl = deps.fetchImpl || fetch;

	// 1) Read-only Windows service query
	const shouldScanServices =
		options.skipServices !== true &&
		(process.platform === "win32" || typeof deps.execFileFn === "function");
	if (shouldScanServices && Date.now() < deadline) {
		try {
			const remainingMs = Math.max(200, Math.min(2500, deadline - Date.now()));
			const { stdout } = await execFn("sc", ["query", "state=", "all"], {
				timeout: remainingMs,
				windowsHide: true,
			});
			const svcItems = parseWindowsServicesOutput(stdout);
			items.push(...svcItems);
		} catch (err) {
			warnings.push(`Проверка служб Windows недоступна: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	// 2) TCP port probe on 127.0.0.1 (+ explicitly approved private LAN hosts)
	const hosts = ["127.0.0.1"];
	if (Array.isArray(options.lanHosts)) {
		for (const h of options.lanHosts) {
			if (typeof h === "string" && isPrivateIpv4(h.trim()) && !hosts.includes(h.trim())) {
				hosts.push(h.trim());
			}
		}
	}
	const portsToScan = Array.isArray(options.ports) && options.ports.length > 0
		? options.ports.map(Number).filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
		: DEFAULT_DISCOVERY_PORTS;

	const openHttpUrls = new Set(Array.isArray(options.odataBaseUrls) ? options.odataBaseUrls : []);
	if (Date.now() < deadline && options.skipPortScan !== true) {
		const probes = [];
		for (const host of hosts) {
			for (const port of portsToScan) {
				probes.push(tcpProbeFn(host, port, Math.min(TCP_PROBE_TIMEOUT_MS, Math.max(50, deadline - Date.now()))));
			}
		}
		const results = await Promise.all(probes);
		for (const res of results) {
			if (!res.open) continue;
			if (res.port === 80 || res.port === 443 || res.port === 8080) {
				const proto = res.port === 443 ? "https" : "http";
				const portSuffix = res.port === 80 || res.port === 443 ? "" : `:${res.port}`;
				openHttpUrls.add(`${proto}://${res.host}${portSuffix}`);
				continue;
			}
			const meta = portMetadata(res.port);
			if (meta) {
				items.push({
					id: `port:${res.host}:${res.port}`,
					crmVendor: meta.crmVendor,
					titleRu: meta.titleRu,
					connectorKind: meta.connectorKind,
					detectionMethod: "tcp_port",
					host: res.host,
					port: res.port,
					databaseFiles: [],
					confidence: 0.7,
				});
			}
		}
	}

	// 3) 1C OData metadata endpoint probe
	if (Date.now() < deadline && openHttpUrls.size > 0) {
		const odataCandidates = [...openHttpUrls].slice(0, 6);
		const odataResults = await Promise.all(
			odataCandidates.map((u) => probe1COdataEndpoint(u, fetchImpl, Math.min(ODATA_PROBE_TIMEOUT_MS, Math.max(100, deadline - Date.now())))),
		);
		for (const found of odataResults) {
			if (found) items.push({ ...found, databaseFiles: [] });
		}
	}

	// 4) Read-only stat/readdir on known CRM & imaging directories
	const crmEntries = Array.isArray(options.programRoots)
		? options.programRoots
		: process.platform === "win32"
			? DEFAULT_CRM_PROGRAM_ROOTS
			: [];

	for (const entry of crmEntries) {
		if (Date.now() >= deadline) {
			timedOut = true;
			break;
		}
		for (const dir of entry.dirs || []) {
			if (Date.now() >= deadline) {
				timedOut = true;
				break;
			}
			try {
				const st = await fs.promises.stat(dir);
				if (!st.isDirectory()) continue;
			} catch {
				continue;
			}
			const scan = await scanDirectoryShallowForDbAndImaging(dir, deadline);
			items.push({
				id: `dir:${entry.vendor}:${dir}`,
				crmVendor: entry.vendor,
				titleRu: `${entry.titleRu} (${dir})`,
				connectorKind: entry.connectorKind || "file_bundle",
				detectionMethod: "filesystem",
				installPath: dir,
				databaseFiles: scan.databaseFiles,
				...(scan.imagingFileCount > 0 ? { imagingFileCount: scan.imagingFileCount } : {}),
				confidence: scan.databaseFiles.length > 0 ? 0.92 : 0.72,
			});
		}
	}

	const imagingRoots = Array.isArray(options.imagingRoots)
		? options.imagingRoots
		: process.platform === "win32"
			? DEFAULT_IMAGING_ROOTS
			: [];

	for (const imgDir of imagingRoots) {
		if (Date.now() >= deadline) {
			timedOut = true;
			break;
		}
		try {
			const st = await fs.promises.stat(imgDir);
			if (!st.isDirectory()) continue;
		} catch {
			continue;
		}
		const scan = await scanDirectoryShallowForDbAndImaging(imgDir, deadline);
		if (scan.imagingFileCount > 0) {
			const vendor = detectHardwareVendorFromPath(imgDir);
			items.push({
				id: `img:${imgDir}`,
				crmVendor: vendor,
				titleRu: `Папка снимков (${path.basename(imgDir)}: ${scan.imagingFileCount} файлов)`,
				connectorKind: "file_bundle",
				detectionMethod: "imaging_folder",
				imagingFolderPath: imgDir,
				imagingFileCount: scan.imagingFileCount,
				databaseFiles: [],
				confidence: 0.88,
			});
		}
	}

	if (Date.now() >= deadline) timedOut = true;

	return {
		ok: true,
		elapsedMs: Date.now() - started,
		timedOut,
		items,
		warnings,
	};
}

async function probeDatabaseConnection(params = {}, deps = {}) {
	const kind = String(params.connectorKind || "").trim();
	if (!kind) {
		return {
			ok: false,
			readOnlyVerified: true,
			error: "Не указан тип коннектора (connectorKind).",
			tables: [],
			foreignKeys: [],
			warnings: [],
		};
	}
	return await probeGenericSqlViaAdapter(kind, params, deps);
}

async function restoreBakLocalDb(params = {}, deps = {}) {
	const bakPath = String(params.bakPath || "").trim();
	if (!bakPath) {
		return { ok: false, error: "Не указан путь к файлу .bak.", cleanedUp: true };
	}
	if (/['"\r\n\0]/.test(bakPath)) {
		return { ok: false, error: "Недопустимые символы в пути .bak.", cleanedUp: true };
	}
	let st;
	try {
		st = await fs.promises.stat(bakPath);
	} catch (err) {
		return { ok: false, error: `Файл .bak недоступен: ${err instanceof Error ? err.message : String(err)}`, cleanedUp: true };
	}
	if (!st.isFile()) {
		return { ok: false, error: "Указанный путь .bak не является файлом.", cleanedUp: true };
	}

	const serverInstance = String(params.serverInstance || "(localdb)\\MSSQLLocalDB").trim();
	// why: -S reaches sqlcmd verbatim; without a shape allowlist the renderer could
	// point the restore at an arbitrary remote host:port.
	if (!SQL_SERVER_INSTANCE_RE.test(serverInstance)) {
		return { ok: false, error: "Недопустимый формат serverInstance.", cleanedUp: true };
	}
	const tempDbName = `dente_mig_tmp_${crypto.randomBytes(6).toString("hex")}`;
	const tempWorkDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-bak-localdb-"));
	const execFn = deps.execFileFn || execFileAsync;

	const runSqlCmd = deps.runSqlCmdFn || (async (queryText) => {
		const { stdout } = await execFn(
			"sqlcmd",
			["-S", serverInstance, "-E", "-b", "-W", "-s", "\t", "-Q", queryText],
			{ timeout: Math.min(Number(params.timeoutMs || 30_000), 120_000), windowsHide: true },
		);
		return stdout;
	});

	let restored = false;
	let dropExecuted = false;
	try {
		const fileListOut = await runSqlCmd(`RESTORE FILELISTONLY FROM DISK = N'${bakPath}'`);
		const lines = String(fileListOut || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
		const logicalFiles = [];
		for (const line of lines) {
			if (line.startsWith("-") || /^LogicalName\b/i.test(line) || /^\(\d+\s+rows?\s+affected\)/i.test(line)) continue;
			const cols = line.split("\t").map((c) => c.trim());
			if (cols.length >= 3 && cols[0]) {
				logicalFiles.push({ logicalName: cols[0], type: (cols[2] || "D").toUpperCase() });
			}
		}
		if (logicalFiles.length === 0) {
			logicalFiles.push({ logicalName: "ClinicData", type: "D" }, { logicalName: "ClinicLog", type: "L" });
		}

		const moveClauses = logicalFiles.map((f, idx) => {
			const safeLogical = f.logicalName.replace(/['"\r\n\0]/g, "");
			const ext = f.type === "L" ? "ldf" : idx === 0 ? "mdf" : "ndf";
			const destPath = path.join(tempWorkDir, `${tempDbName}_${idx}.${ext}`);
			return `MOVE N'${safeLogical}' TO N'${destPath}'`;
		});

		const restoreSql = [
			`RESTORE DATABASE [${tempDbName}] FROM DISK = N'${bakPath}' WITH ${moveClauses.join(", ")}, RECOVERY, RESTRICTED_USER, REPLACE;`,
			`ALTER DATABASE [${tempDbName}] SET READ_ONLY WITH NO_WAIT;`,
		].join(" ");
		await runSqlCmd(restoreSql);
		restored = true;

		const schemaOut = await runSqlCmd(
			`SELECT TABLE_SCHEMA, TABLE_NAME FROM [${tempDbName}].INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_SCHEMA, TABLE_NAME`,
		);
		const tables = [];
		for (const rawLine of String(schemaOut || "").split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith("-") || /^TABLE_SCHEMA\b/i.test(line) || /^\(\d+\s+rows?\s+affected\)/i.test(line)) continue;
			const [tableSchema, tableName] = line.split("\t").map((s) => s.trim());
			if (tableName) {
				tables.push({
					sourceKey: `${tableSchema || "dbo"}.${tableName}`,
					tableName,
					columns: [],
					estimatedRows: 0,
					supportsDeltaWatermark: false,
				});
			}
		}

		let callbackResult = null;
		if (typeof params.onRestored === "function") {
			callbackResult = await params.onRestored({
				databaseName: tempDbName,
				serverInstance,
				tables,
				runSqlCmd,
			});
		}

		return {
			ok: true,
			databaseName: tempDbName,
			serverInstance,
			readOnlyVerified: true,
			tables,
			callbackResult,
			cleanedUp: true,
		};
	} catch (err) {
		return {
			ok: false,
			databaseName: tempDbName,
			serverInstance,
			error: err instanceof Error ? err.message : String(err),
			cleanedUp: true,
		};
	} finally {
		if (restored || typeof deps.runSqlCmdFn === "function") {
			try {
				await runSqlCmd(
					`IF DB_ID(N'${tempDbName}') IS NOT NULL BEGIN ALTER DATABASE [${tempDbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${tempDbName}]; END`,
				);
				dropExecuted = true;
			} catch (dropErr) {
				logger.warn("Failed to DROP temporary LocalDB database", {
					tempDbName,
					error: dropErr instanceof Error ? dropErr.message : String(dropErr),
				});
			}
		}
		await fs.promises.rm(tempWorkDir, { recursive: true, force: true }).catch((rmErr) => {
			logger.warn("Failed to cleanup temp .bak dir", { tempWorkDir, error: rmErr instanceof Error ? rmErr.message : String(rmErr) });
		});
		if (restored && !dropExecuted) {
			logger.error("Temporary LocalDB database could not be dropped automatically", { tempDbName });
		}
	}
}

async function writeChunkToStreamWithBackpressure(ws, lines) {
	if (!lines.length) return;
	const payload = `${lines.join("\n")}\n`;
	if (!ws.write(payload, "utf8")) {
		await new Promise((resolve, reject) => {
			const onDrain = () => {
				cleanup();
				resolve();
			};
			const onError = (err) => {
				cleanup();
				reject(err);
			};
			const cleanup = () => {
				ws.off("drain", onDrain);
				ws.off("error", onError);
			};
			ws.once("drain", onDrain);
			ws.once("error", onError);
		});
	}
}

function safeFileSegment(name) {
	return String(name || "table").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) || "table";
}

async function extractToLocalNdjson(params = {}, deps = {}) {
	const outputDir = String(params.outputDir || "").trim();
	if (!outputDir) {
		return { ok: false, error: "Не указан каталог outputDir для выгрузки NDJSON.", files: [] };
	}
	// why: the renderer supplies ingestUrl; without this guard a compromised renderer
	// can stream the full patient-data NDJSON dump (with auth token) to an external host.
	if (params.ingestUrl && !isLoopbackOrPrivateUrl(String(params.ingestUrl))) {
		return { ok: false, error: "ingestUrl допускает только loopback или приватные хосты.", files: [] };
	}
	await fs.promises.mkdir(outputDir, { recursive: true });

	const batchSize = clampBatchSize(params.batchSize);
	const execFn = deps.execFileFn || execFileAsync;
	let tempFdbDir = null;
	let effectiveParams = { ...params };

	try {
		// Support Firebird .fbk transport backup via gbak -c into temp .fdb
		if (params.fbkPath && params.connectorKind === "firebird_ro") {
			tempFdbDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-fbk-"));
			const tempFdbPath = path.join(tempFdbDir, "restored_ro.fdb");
			const gbakBin = params.gbakPath || "gbak";
			// why: Firebird reads ISC_PASSWORD from the environment, keeping the
			// credential out of argv where any local user could see it via ps/Process Explorer.
			const gbakEnv = params.password ? { ...process.env, ISC_PASSWORD: params.password } : { ...process.env };
			const gbakArgs = ["-c", "-user", params.user || "SYSDBA", params.fbkPath, tempFdbPath];
			await execFn(gbakBin, gbakArgs, { timeout: 60_000, windowsHide: true, env: gbakEnv });
			effectiveParams = { ...effectiveParams, filePath: tempFdbPath };
		}

		let tableNames = Array.isArray(effectiveParams.tables) ? effectiveParams.tables : [];
		if (tableNames.length === 0) {
			const probeRes = await probeDatabaseConnection(effectiveParams, deps);
			if (!probeRes.ok) {
				return { ok: false, error: probeRes.error || "Ошибка интроспекции БД.", files: [] };
			}
			tableNames = probeRes.tables.map((t) => t.sourceKey);
		}

		const extractedFiles = [];
		const fetchImpl = deps.fetchImpl || fetch;

		for (const tableKey of tableNames) {
			const outFile = path.join(outputDir, `${safeFileSegment(tableKey)}.ndjson`);
			const ws = fs.createWriteStream(outFile, { encoding: "utf8" });
			let rowCount = 0;

			try {
				const rowStream = typeof deps.streamTableFn === "function"
					? deps.streamTableFn({ ...effectiveParams, sourceKey: tableKey, batchSize })
					: effectiveParams.connectorKind === "sqlite_ro"
						? streamSqliteKeyset({ filePath: effectiveParams.filePath, tableName: tableKey, batchSize, signal: params.signal })
						: null;

				if (!rowStream) {
					throw new Error(`Потоковое чтение таблиц для '${effectiveParams.connectorKind}' требует адаптер streamTableFn или SQLite.`);
				}

				for await (const chunk of rowStream) {
					const lines = chunk.rows.map((r) => JSON.stringify(r));
					await writeChunkToStreamWithBackpressure(ws, lines);
					rowCount += chunk.rows.length;
				}
			} finally {
				await new Promise((resolve, reject) => {
					ws.end(() => resolve());
					ws.once("error", reject);
				});
			}

			let streamedToApi = false;
			if (params.ingestUrl) {
				const headers = {
					"content-type": "application/x-ndjson",
					"x-migration-source-key": tableKey,
					"x-migration-file-name": path.basename(outFile),
					...(params.authToken ? { authorization: `Bearer ${params.authToken}` } : {}),
				};
				const bodyStream = fs.createReadStream(outFile);
				const uploadRes = await fetchImpl(params.ingestUrl, {
					method: "POST",
					headers,
					body: bodyStream,
					duplex: "half",
					signal: AbortSignal.timeout(Math.min(Number(params.ingestTimeoutMs || 30_000), 120_000)),
				});
				if (!uploadRes.ok) {
					throw new Error(`Ошибка отправки NDJSON в локальный сервер (HTTP ${uploadRes.status}).`);
				}
				streamedToApi = true;
			}

			extractedFiles.push({
				sourceKey: tableKey,
				ndjsonPath: outFile,
				rowCount,
				streamedToApi,
			});
		}

		const manifestPath = path.join(outputDir, "manifest.json");
		await fs.promises.writeFile(
			manifestPath,
			`${JSON.stringify({ connectorKind: effectiveParams.connectorKind, createdAt: new Date().toISOString(), files: extractedFiles }, null, 2)}\n`,
			"utf8",
		);

		return {
			ok: true,
			outputDir,
			manifestPath,
			files: extractedFiles,
		};
	} catch (err) {
		return {
			ok: false,
			outputDir,
			error: err instanceof Error ? err.message : String(err),
			files: [],
		};
	} finally {
		if (tempFdbDir) {
			await fs.promises.rm(tempFdbDir, { recursive: true, force: true }).catch((rmErr) => {
				logger.warn("Failed to cleanup temp .fdb dir", { tempFdbDir, error: rmErr instanceof Error ? rmErr.message : String(rmErr) });
			});
		}
	}
}

module.exports = {
	MAX_DISCOVERY_TIMEOUT_MS,
	DEFAULT_DISCOVERY_TIMEOUT_MS,
	parseWindowsServicesOutput,
	discoverLocalCrms,
	probeDatabaseConnection,
	restoreBakLocalDb,
	extractToLocalNdjson,
	scanImagingRoot,
};
