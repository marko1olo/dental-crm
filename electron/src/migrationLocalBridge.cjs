"use strict";

/**
 * DENTE Dental CRM — Electron Local Auto-Discovery & Migration Bridge (Wave M4, D-17)
 *
 * Exposes 5 IPC capabilities:
 * 1) dente:migration-discover-local-crms (read-only Windows services, ports 1433/3050/5432/3306/80/443/8080, 1C OData, CRM & imaging dirs, timeout <= 8s)
 * 2) dente:migration-probe-connection (strict read-only introspection via INFORMATION_SCHEMA / RDB$RELATIONS / sqlite_master)
 * 3) dente:migration-restore-bak-localdb (MS SQL .bak restore into temporary LocalDB with guaranteed finally DROP DATABASE + file cleanup)
 * 4) dente:migration-extract-to-local-ndjson (streaming DB / gbak .fbk -> local NDJSON buffer -> optional loopback /upload)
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
const { isHttpsOrLoopbackPrivateUrl, isPrivateIpv4, isStrictLoopbackUrl } = require("./lanBeaconDesktopBridge.cjs");
const { isProtectedDesktopDataPath } = require("./pathGuard.cjs");
const {
	clampBatchSize,
	pickWatermarkColumn,
	probeGenericSqlViaAdapter,
	scrubSecret,
} = require("./migrationDbProbeHelpers.cjs");
const {
	probeFirebirdReadOnly,
	probeMsSqlReadOnly,
	probeMysqlReadOnly,
	streamTableReadOnly,
} = require("./migrationSqlStreamAdapters.cjs");
const { scanImagingRoot } = require("./migrationImagingScanner.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("MigrationLocalBridge");

const MAX_DISCOVERY_TIMEOUT_MS = 8000;
const DEFAULT_DISCOVERY_TIMEOUT_MS = 7500;
const MAX_NDJSON_LINE_BYTES = 1 * 1024 * 1024; // 1 MiB per row cap (4 GiB RAM guard)
const TCP_PROBE_TIMEOUT_MS = 250;
const ODATA_PROBE_TIMEOUT_MS = 800;

/** sqlcmd -S allowlist: `(localdb)\Name`, `HOST\INSTANCE` or `host,port`. Mirrors ipcSchemas sqlServerInstance. */
const SQL_SERVER_INSTANCE_RE = /^(\(localdb\)\\[A-Za-z0-9_.-]+|[A-Za-z0-9_.-]+(?:\\[A-Za-z0-9_.-]+)?(?:,\d+)?)$/;

const DEFAULT_DISCOVERY_PORTS = [1433, 3050, 5432, 3306, 80, 443, 8080];

const DEFAULT_CRM_PROGRAM_ROOTS = [
	{ vendor: "ident", titleRu: "IDENT", connectorKind: "mssql_ro", dirs: ["C:\\IDENT", "C:\\Program Files\\IDENT", "C:\\Program Files (x86)\\IDENT"] },
	{ vendor: "infodent", titleRu: "Инфодент / Инфоклиника", connectorKind: "firebird_ro", dirs: ["C:\\Infodent", "C:\\Infoclinica", "C:\\Program Files\\Infodent", "C:\\Program Files (x86)\\Infodent"] },
	{
		vendor: "d4w",
		titleRu: "Dental4Windows (Sybase / SQL Anywhere — ODBC, CSV или XLSX)",
		connectorKind: "file_bundle",
		dirs: ["C:\\D4W", "C:\\Centaur", "C:\\Program Files (x86)\\Centaur"],
	},
	{
		vendor: "archimed",
		titleRu: "ArchiMed+ (СУБД определяется по службе или файлам)",
		connectorKind: "file_bundle",
		possibleConnectors: ["mssql_ro", "firebird_ro", "postgres_ro"],
		dirs: ["C:\\ArchiMed", "C:\\Program Files\\ArchiMed", "C:\\Program Files (x86)\\ArchiMed"],
	},
	{ vendor: "medialog", titleRu: "МЕДИАЛОГ", connectorKind: "mssql_ro", dirs: ["C:\\Medialog", "C:\\Program Files\\Medialog", "C:\\Program Files (x86)\\Medialog"] },
	{ vendor: "stomx", titleRu: "StomX (локальный кэш/КТ)", connectorKind: "cloud_api_stomx", dirs: ["C:\\StomX"] },
];

function buildDefaultProgramRoots(platform, homeDir) {
	if (platform === "win32") return DEFAULT_CRM_PROGRAM_ROOTS;
	const downloads = path.join(homeDir, "Downloads");
	const desktop = path.join(homeDir, "Desktop");
	if (platform === "darwin") {
		return [
			{ vendor: "unknown", titleRu: "Загрузки (выгрузки и архивы БД)", connectorKind: "file_bundle", dirs: [downloads, desktop] },
			{ vendor: "infodent", titleRu: "Firebird (macOS)", connectorKind: "firebird_ro", dirs: ["/opt/firebird", "/Library/Frameworks/Firebird.framework"] },
			{ vendor: "d4w", titleRu: "Dental4Windows (Sybase / SQL Anywhere — CSV/XLSX/ODBC)", connectorKind: "file_bundle", dirs: ["/Applications/D4W"] },
			{ vendor: "renovatio", titleRu: "PostgreSQL (Homebrew)", connectorKind: "postgres_ro", dirs: ["/opt/homebrew/var", "/usr/local/var"] },
		];
	}
	return [
		{ vendor: "unknown", titleRu: "Загрузки (выгрузки и архивы БД)", connectorKind: "file_bundle", dirs: [downloads, desktop] },
		{ vendor: "infodent", titleRu: "Firebird (Linux)", connectorKind: "firebird_ro", dirs: ["/opt/firebird", "/var/lib/firebird"] },
		{ vendor: "renovatio", titleRu: "PostgreSQL (Linux)", connectorKind: "postgres_ro", dirs: ["/var/lib/postgresql"] },
		{ vendor: "dentalpro", titleRu: "MySQL / MariaDB (Linux)", connectorKind: "mysql_ro", dirs: ["/var/lib/mysql"] },
	];
}

function buildDefaultImagingRoots(platform, homeDir) {
	if (platform === "win32") return DEFAULT_IMAGING_ROOTS;
	return [
		path.join(homeDir, "Downloads"),
		path.join(homeDir, "Desktop"),
		path.join(homeDir, "DICOM"),
		"/var/lib/dicom",
	];
}

function buildBakPlatformHint(platform) {
	if (platform === "darwin") {
		return "На macOS файлы MS SQL (.bak) не восстанавливаются через LocalDB. Запустите переносимый экстрактор на Windows-сервере старой МИС, подключитесь к MS SQL по сети (только чтение) или выгрузите таблицы в CSV/XLSX.";
	}
	if (platform === "linux") {
		return "На Linux файлы MS SQL (.bak) не восстанавливаются через LocalDB. Восстановите копию в удалённый MS SQL или Docker (sqlcmd) с read-only доступом либо выгрузите таблицы в CSV/XLSX.";
	}
	return null;
}

function parseBrewServicesOutput(stdout) {
	const found = [];
	for (const rawLine of String(stdout || "").split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || /^Name\s+Status/i.test(line)) continue;
		const parts = line.split(/\s+/);
		const serviceName = parts[0] || "";
		const state = (parts[1] || "unknown").toUpperCase();
		if (/^postgresql/i.test(serviceName)) {
			found.push({
				id: `brew:${serviceName}`,
				crmVendor: "renovatio",
				titleRu: `PostgreSQL (${serviceName}) — Homebrew`,
				connectorKind: "postgres_ro",
				detectionMethod: "macos_service",
				serviceName,
				state,
				host: "127.0.0.1",
				port: 5432,
				databaseFiles: [],
				confidence: 0.78,
			});
		} else if (/^(mysql|mariadb)/i.test(serviceName)) {
			found.push({
				id: `brew:${serviceName}`,
				crmVendor: "dentalpro",
				titleRu: `MySQL / MariaDB (${serviceName}) — Homebrew`,
				connectorKind: "mysql_ro",
				detectionMethod: "macos_service",
				serviceName,
				state,
				host: "127.0.0.1",
				port: 3306,
				databaseFiles: [],
				confidence: 0.72,
			});
		} else if (/^firebird/i.test(serviceName)) {
			found.push({
				id: `brew:${serviceName}`,
				crmVendor: "infodent",
				titleRu: `Firebird (${serviceName}) — Homebrew`,
				connectorKind: "firebird_ro",
				detectionMethod: "macos_service",
				serviceName,
				state,
				host: "127.0.0.1",
				port: 3050,
				databaseFiles: [],
				confidence: 0.8,
			});
		}
	}
	return found;
}

function parseSystemctlServicesOutput(stdout) {
	const found = [];
	for (const rawLine of String(stdout || "").split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) continue;
		const parts = line.split(/\s+/);
		const serviceName = (parts[0] || "").replace(/\.service$/i, "");
		const activeState = (parts[2] || parts[1] || "unknown").toUpperCase();
		if (/^mssql-server/i.test(serviceName)) {
			found.push({
				id: `systemd:${serviceName}`,
				crmVendor: "ident",
				titleRu: `MS SQL Server (${serviceName}) — systemd`,
				connectorKind: "mssql_ro",
				detectionMethod: "linux_service",
				serviceName,
				state: activeState,
				host: "127.0.0.1",
				port: 1433,
				databaseFiles: [],
				confidence: 0.82,
			});
		} else if (/^firebird/i.test(serviceName)) {
			found.push({
				id: `systemd:${serviceName}`,
				crmVendor: "infodent",
				titleRu: `Firebird (${serviceName}) — systemd`,
				connectorKind: "firebird_ro",
				detectionMethod: "linux_service",
				serviceName,
				state: activeState,
				host: "127.0.0.1",
				port: 3050,
				databaseFiles: [],
				confidence: 0.82,
			});
		} else if (/^postgresql/i.test(serviceName)) {
			found.push({
				id: `systemd:${serviceName}`,
				crmVendor: "renovatio",
				titleRu: `PostgreSQL (${serviceName}) — systemd`,
				connectorKind: "postgres_ro",
				detectionMethod: "linux_service",
				serviceName,
				state: activeState,
				host: "127.0.0.1",
				port: 5432,
				databaseFiles: [],
				confidence: 0.78,
			});
		} else if (/^(mysql|mariadb)/i.test(serviceName)) {
			found.push({
				id: `systemd:${serviceName}`,
				crmVendor: "dentalpro",
				titleRu: `MySQL / MariaDB (${serviceName}) — systemd`,
				connectorKind: "mysql_ro",
				detectionMethod: "linux_service",
				serviceName,
				state: activeState,
				host: "127.0.0.1",
				port: 3306,
				databaseFiles: [],
				confidence: 0.72,
			});
		}
	}
	return found;
}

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
				titleRu: `Firebird / InterBase (${serviceName}) — Инфодент / модуль снимков`,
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

function buildItemSuggestedNextStepRu(item, caps = {}) {
	switch (item.connectorKind) {
		case "mssql_ro":
			return caps.hasLocalDb
				? "Запросите у поддержки МИС логин только для чтения или выберите резервную копию .bak — проверим её во временной LocalDB."
				: "Запросите у поддержки старой МИС логин MS SQL только для чтения (LocalDB на этом ПК не найден).";
		case "firebird_ro":
			return caps.hasGbak
				? "Подключите базу .fdb в режиме чтения или выберите архив .fbk (утилита gbak готова)."
				: "Подключите работающий сервер Firebird (порт 3050) в режиме чтения либо выгрузите таблицы в CSV/XLSX.";
		case "postgres_ro":
			return "Укажите логин PostgreSQL с правом только SELECT — прочитаем схему и строки батчами.";
		case "mysql_ro":
			return "Укажите логин MySQL / MariaDB с правом только SELECT — прочитаем таблицы без нагрузки на сервер.";
		case "odata_1c":
			return "Введите учётные данные публикации 1С OData или выгрузите справочники и документы в XML/XLSX.";
		default:
			if (item.detectionMethod === "imaging_folder") {
				return `Подключите папку (${item.imagingFileCount || 0} файлов) для фоновой привязки снимков к картам пациентов.`;
			}
			if (item.crmVendor === "d4w") {
				return "Выгрузите таблицы из Dental4Windows через CSV/XLSX или ODBC (Sybase / SQL Anywhere).";
			}
			if (item.crmVendor === "archimed") {
				return "Уточните тип СУБД по работающей службе (MS SQL, Firebird или PostgreSQL) либо выберите выгрузку CSV/XLSX.";
			}
			return "Выберите найденный файл или загрузите выгрузку CSV/XLSX в мастере переноса данных.";
	}
}

function buildTopLevelSuggestedNextStepRu({ items, dbFiles, imagingFolders, hasLocalDb, hasGbak, platform }) {
	const parts = [];
	const mssqlItem = items.find((i) => i.connectorKind === "mssql_ro");
	const fbItem = items.find((i) => i.connectorKind === "firebird_ro");
	const odataItem = items.find((i) => i.connectorKind === "odata_1c");
	if (mssqlItem) {
		parts.push(
			hasLocalDb
				? "Найден MS SQL Server — запросите логин только для чтения или укажите резервную копию .bak."
				: "Найден MS SQL Server — запросите логин только для чтения (LocalDB на этом ПК не найден).",
		);
	} else if (fbItem) {
		parts.push(
			hasGbak
				? "Найден Firebird — подключите .fdb в режиме чтения или выберите .fbk."
				: "Найден Firebird — подключите службу на порту 3050 в режиме чтения.",
		);
	} else if (odataItem) {
		parts.push("Найдена публикация 1С OData — введите логин и пароль только для чтения.");
	} else if (dbFiles.length > 0) {
		const bakHint = buildBakPlatformHint(platform);
		const hasBak = dbFiles.some((f) => f.ext === ".bak");
		if (hasBak && bakHint) {
			parts.push(bakHint);
		} else {
			parts.push(`Найдено файлов баз: ${dbFiles.length} — выберите источник в мастере переноса данных.`);
		}
	}
	if (imagingFolders.length > 0) {
		const totalImgs = imagingFolders.reduce((sum, f) => sum + (f.fileCount || 0), 0);
		parts.push(`Найдены папки снимков (${imagingFolders.length}, файлов: ${totalImgs}) — их можно привязать после переноса картотеки.`);
	}
	if (parts.length === 0) {
		return "Локальные службы старой МИС не найдены. Укажите папку с выгрузкой CSV/XLSX или адрес сервера в сети.";
	}
	return parts.join(" ");
}

async function detectLocalCliTool(deps, overrideKey, binary, args, timeoutMs) {
	if (typeof deps[overrideKey] === "boolean") return deps[overrideKey];
	const execFn = deps.execFileFn || execFileAsync;
	try {
		await execFn(binary, args, { timeout: Math.max(200, Math.min(timeoutMs, 1200)), windowsHide: true });
		return true;
	} catch (err) {
		// Some CLI tools (e.g. gbak -Z / sqlcmd -?) exit non-zero even when installed; ENOENT means missing
		if (err && (err.code === "ENOENT" || err.errno === -4058)) return false;
		const msg = err instanceof Error ? err.message : String(err || "");
		if (/not recognized|command not found|no such file/i.test(msg)) return false;
		return true;
	}
}

async function discoverLocalCrms(options = {}, deps = {}) {
	const started = Date.now();
	const timeoutMs = Math.min(Math.max(200, Number(options.timeoutMs || DEFAULT_DISCOVERY_TIMEOUT_MS)), MAX_DISCOVERY_TIMEOUT_MS);
	const deadline = started + timeoutMs;
	const warnings = [];
	const platformHints = [];
	const items = [];
	let timedOut = false;

	const platform = deps.platform || options.platform || process.platform;
	const homeDir = deps.homeDir || os.homedir();
	const execFn = deps.execFileFn || execFileAsync;
	const tcpProbeFn = deps.tcpProbeFn || probeTcpPort;
	const fetchImpl = deps.fetchImpl || fetch;

	let hasLocalDb = typeof deps.hasLocalDb === "boolean" ? deps.hasLocalDb : false;
	let hasGbak = typeof deps.hasGbak === "boolean" ? deps.hasGbak : false;
	if (options.skipToolChecks !== true && Date.now() < deadline) {
		const probeTimeout = Math.max(200, Math.min(1000, deadline - Date.now()));
		if (typeof deps.hasLocalDb !== "boolean" && platform === "win32" && options.skipServices !== true) {
			hasLocalDb = await detectLocalCliTool(deps, "hasLocalDb", "sqlcmd", ["-?"], probeTimeout);
		}
		if (typeof deps.hasGbak !== "boolean" && options.skipServices !== true) {
			hasGbak = await detectLocalCliTool(deps, "hasGbak", "gbak", ["-Z"], probeTimeout);
		}
	}

	// 1) Read-only OS service query (win32: sc query, darwin: brew services, linux: systemctl)
	const shouldScanServices = options.skipServices !== true && Date.now() < deadline;
	if (shouldScanServices) {
		const remainingMs = Math.max(200, Math.min(2500, deadline - Date.now()));
		if (platform === "win32") {
			try {
				const { stdout } = await execFn("sc", ["query", "state=", "all"], {
					timeout: remainingMs,
					windowsHide: true,
				});
				items.push(...parseWindowsServicesOutput(stdout));
			} catch (err) {
				warnings.push(`Проверка служб Windows недоступна: ${err instanceof Error ? err.message : String(err)}`);
			}
		} else if (platform === "darwin") {
			try {
				const { stdout } = await execFn("brew", ["services", "list"], { timeout: remainingMs });
				items.push(...parseBrewServicesOutput(stdout));
			} catch (err) {
				warnings.push(`Проверка служб Homebrew недоступна: ${err instanceof Error ? err.message : String(err)}`);
			}
		} else {
			try {
				const { stdout } = await execFn(
					"systemctl",
					["list-units", "--type=service", "--all", "--no-pager", "--no-legend"],
					{ timeout: remainingMs },
				);
				items.push(...parseSystemctlServicesOutput(stdout));
			} catch (err) {
				warnings.push(`Проверка служб systemd недоступна: ${err instanceof Error ? err.message : String(err)}`);
			}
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

	// 4) Read-only stat/readdir on known CRM & imaging directories (cross-platform)
	const crmEntries = Array.isArray(options.programRoots)
		? options.programRoots
		: buildDefaultProgramRoots(platform, homeDir);

	let foundBakFile = false;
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
			if (scan.databaseFiles.some((f) => path.extname(f).toLowerCase() === ".bak")) {
				foundBakFile = true;
			}
			// On macOS/Linux skip empty generic Downloads/Desktop entries so UI stays calm
			if (platform !== "win32" && entry.vendor === "unknown" && scan.databaseFiles.length === 0) {
				continue;
			}
			items.push({
				id: `dir:${entry.vendor}:${dir}`,
				crmVendor: entry.vendor,
				titleRu: `${entry.titleRu} (${dir})`,
				connectorKind: entry.connectorKind || "file_bundle",
				...(Array.isArray(entry.possibleConnectors) ? { possibleConnectors: entry.possibleConnectors } : {}),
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
		: buildDefaultImagingRoots(platform, homeDir);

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

	const bakHint = buildBakPlatformHint(platform);
	if (bakHint) {
		platformHints.push(bakHint);
		if (foundBakFile) {
			warnings.push(bakHint);
		}
	}

	if (Date.now() >= deadline) timedOut = true;

	const caps = { hasLocalDb, hasGbak };
	const dbFilesMap = new Map();
	const imagingFolders = [];
	const enrichedItems = items.map((item) => {
		const files = Array.isArray(item.databaseFiles) ? item.databaseFiles : [];
		for (const f of files) {
			if (!dbFilesMap.has(f)) {
				dbFilesMap.set(f, {
					path: f,
					ext: path.extname(f).toLowerCase(),
					vendor: item.crmVendor || "unknown",
				});
			}
		}
		if (item.imagingFolderPath) {
			imagingFolders.push({
				path: item.imagingFolderPath,
				vendor: item.crmVendor || "unknown",
				fileCount: item.imagingFileCount || 0,
			});
		}
		return {
			...item,
			vendor: item.crmVendor || "unknown",
			host: item.host || null,
			port: item.port || null,
			serviceState: item.state || null,
			dbFiles: files,
			suggestedNextStepRu: buildItemSuggestedNextStepRu(item, caps),
		};
	});

	const dbFiles = [...dbFilesMap.values()];
	const suggestedNextStepRu = buildTopLevelSuggestedNextStepRu({
		items: enrichedItems,
		dbFiles,
		imagingFolders,
		hasLocalDb,
		hasGbak,
		platform,
	});

	return {
		ok: true,
		platform,
		elapsedMs: Date.now() - started,
		timedOut,
		hasLocalDb,
		hasGbak,
		dbFiles,
		imagingFolders,
		suggestedNextStepRu,
		items: enrichedItems,
		platformHints,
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
	if (deps.connectorFactory) {
		return await probeGenericSqlViaAdapter(kind, params, deps);
	}
	if (kind === "mssql_ro") return await probeMsSqlReadOnly(params, deps);
	if (kind === "firebird_ro") return await probeFirebirdReadOnly(params, deps);
	if (kind === "mysql_ro") return await probeMysqlReadOnly(params, deps);
	return await probeGenericSqlViaAdapter(kind, params, deps);
}

function isLocalDbUnavailableError(err) {
	if (err && (err.code === "ENOENT" || err.errno === -4058)) return true;
	const msg = err instanceof Error ? err.message : String(err || "");
	return /(sqlcmd.*(not recognized|not found|enoent)|sqllocaldb|localdb.*(unavailable|not installed|stopped|error)|named pipes provider|error:\s*(26|40|50)\b|cannot locate a sql server)/i.test(msg);
}

function parseSqlCmdTsvRows(stdout, headerPrefixRe) {
	const rows = [];
	for (const rawLine of String(stdout || "").split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("-") || headerPrefixRe.test(line) || /^\(\d+\s+rows?\s+affected\)/i.test(line)) {
			continue;
		}
		rows.push(line.split("\t").map((s) => s.trim()));
	}
	return rows;
}

function openRegularFileNoFollow(filePath, flags) {
	const oNoFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
	const fd = fs.openSync(filePath, flags | oNoFollow);
	try {
		const lst = fs.lstatSync(filePath);
		const fst = fs.fstatSync(fd);
		if (lst.isSymbolicLink() || !fst.isFile() || lst.dev !== fst.dev || lst.ino !== fst.ino) {
			const err = new Error(`Символическая ссылка или подмена файла обнаружена: ${filePath}`);
			err.code = "SYMLINK_SOURCE_PATH";
			throw err;
		}
		return fd;
	} catch (err) {
		fs.closeSync(fd);
		throw err;
	}
}

async function copyRegularFileNoFollowToPrivateDir(sourcePath, destDir, destName) {
	let srcHandle = null;
	let dstHandle = null;
	const destPath = path.join(destDir, destName);
	try {
		const oNoFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
		const beforeLstat = await fs.promises.lstat(sourcePath);
		const beforeReal = await fs.promises.realpath(sourcePath);
		if (beforeLstat.isSymbolicLink() || !beforeLstat.isFile()) {
			const err = new Error("Указанный файл не является обычным локальным файлом.");
			err.code = "SYMLINK_SOURCE_PATH";
			throw err;
		}
		srcHandle = await fs.promises.open(sourcePath, fs.constants.O_RDONLY | oNoFollow);
		const openedStat = await srcHandle.stat();
		const afterReal = await fs.promises.realpath(sourcePath);
		if (
			!openedStat.isFile() ||
			beforeLstat.dev !== openedStat.dev ||
			beforeLstat.ino !== openedStat.ino ||
			(process.platform === "win32"
				? beforeReal.toLowerCase() !== afterReal.toLowerCase()
				: beforeReal !== afterReal)
		) {
			const err = new Error("Обнаружена подмена пути файла между проверкой и открытием (TOCTOU).");
			err.code = "SYMLINK_SOURCE_PATH";
			throw err;
		}
		dstHandle = await fs.promises.open(
			destPath,
			fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | oNoFollow,
			0o600,
		);
		const chunk = Buffer.allocUnsafe(64 * 1024);
		let offset = 0;
		for (;;) {
			const { bytesRead } = await srcHandle.read(chunk, 0, chunk.length, offset);
			if (bytesRead <= 0) break;
			await dstHandle.write(chunk, 0, bytesRead, offset);
			offset += bytesRead;
		}
		await dstHandle.sync();
		return destPath;
	} finally {
		if (dstHandle) {
			await dstHandle.close().catch((closeErr) => {
				logger.warn("Failed to close staged destination handle", {
					destPath,
					error: closeErr instanceof Error ? closeErr.message : String(closeErr),
				});
			});
		}
		if (srcHandle) {
			await srcHandle.close().catch((closeErr) => {
				logger.warn("Failed to close migration source handle", {
					sourcePath,
					error: closeErr instanceof Error ? closeErr.message : String(closeErr),
				});
			});
		}
	}
}

async function restoreBakLocalDb(params = {}, deps = {}) {
	const bakCheck = validateMigrationSourceFilePath(params.bakPath, ".bak", {
		protectedDirs: deps.protectedDirs,
		userDataDir: deps.userDataDir,
		forbidSqlQuotes: true,
	});
	if (!bakCheck.ok) {
		return { ok: false, code: bakCheck.code, error: bakCheck.error, cleanedUp: true };
	}
	const bakPath = bakCheck.resolved;
	let st;
	try {
		st = await fs.promises.lstat(bakPath);
	} catch (err) {
		return { ok: false, error: `Файл .bak недоступен: ${err instanceof Error ? err.message : String(err)}`, cleanedUp: true };
	}
	if (st.isSymbolicLink() || !st.isFile()) {
		return { ok: false, code: "UNSAFE_SOURCE_PATH", error: "Указанный путь .bak не является обычным локальным файлом.", cleanedUp: true };
	}

	const serverInstance = String(params.serverInstance || "(localdb)\\MSSQLLocalDB").trim();
	// why: -S reaches sqlcmd verbatim; without a shape allowlist the renderer could
	// point the restore at an arbitrary remote host:port.
	if (!SQL_SERVER_INSTANCE_RE.test(serverInstance)) {
		return { ok: false, error: "Недопустимый формат serverInstance.", cleanedUp: true };
	}
	const tempDbName = `dente_mig_tmp_${crypto.randomBytes(6).toString("hex")}`;
	const tempWorkDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-bak-localdb-"));
	await fs.promises.chmod(tempWorkDir, 0o700).catch((chmodErr) => {
		logger.debug("chmod 0o700 skipped for tempWorkDir", { error: chmodErr instanceof Error ? chmodErr.message : String(chmodErr) });
	});
	const execFn = deps.execFileFn || execFileAsync;

	let stagedBakPath = bakPath;
	try {
		stagedBakPath = await copyRegularFileNoFollowToPrivateDir(bakPath, tempWorkDir, "staged_source.bak");
	} catch (copyErr) {
		await fs.promises.rm(tempWorkDir, { recursive: true, force: true }).catch((rmErr) => {
			logger.warn("Failed to cleanup temp .bak dir after copy error", { tempWorkDir, error: rmErr instanceof Error ? rmErr.message : String(rmErr) });
		});
		return {
			ok: false,
			code: copyErr && typeof copyErr === "object" && "code" in copyErr ? String(copyErr.code) : "SYMLINK_SOURCE_PATH",
			error: copyErr instanceof Error ? copyErr.message : String(copyErr),
			cleanedUp: true,
		};
	}

	const runSqlCmd = deps.runSqlCmdFn || (async (queryText) => {
		const { stdout } = await execFn(
			"sqlcmd",
			["-S", serverInstance, "-E", "-b", "-W", "-s", "\t", "-Q", queryText],
			{ timeout: Math.min(Number(params.timeoutMs || 30_000), 120_000), windowsHide: true },
		);
		return stdout;
	});

	let restoreAttempted = false;
	let restored = false;
	let dropExecuted = false;
	let sqlCmdMissing = false;
	const warnings = [];
	try {
		const fileListOut = await runSqlCmd(`RESTORE FILELISTONLY FROM DISK = N'${stagedBakPath}'`);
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
			`RESTORE DATABASE [${tempDbName}] FROM DISK = N'${stagedBakPath}' WITH ${moveClauses.join(", ")}, RECOVERY, RESTRICTED_USER, REPLACE;`,
			`ALTER DATABASE [${tempDbName}] SET READ_ONLY WITH NO_WAIT;`,
		].join(" ");
		restoreAttempted = true;
		await runSqlCmd(restoreSql);
		restored = true;

		const schemaOut = await runSqlCmd(
			`SELECT TABLE_SCHEMA, TABLE_NAME FROM [${tempDbName}].INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_SCHEMA, TABLE_NAME`,
		);

		const colsByTable = new Map();
		try {
			const colsOut = await runSqlCmd(
				`SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM [${tempDbName}].INFORMATION_SCHEMA.COLUMNS ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
			);
			for (const cols of parseSqlCmdTsvRows(colsOut, /^TABLE_SCHEMA\b/i)) {
				const [s, t, c, dataType, isNullable] = cols;
				if (!t || !c) continue;
				const key = `${s || "dbo"}.${t}`;
				const arr = colsByTable.get(key) || [];
				arr.push({
					name: c,
					...(dataType ? { declaredType: dataType } : {}),
					nullable: String(isNullable || "").toUpperCase() === "YES",
					isPrimaryKey: false,
				});
				colsByTable.set(key, arr);
			}
		} catch (colsErr) {
			warnings.push(`Колонки временной БД не прочитаны: ${scrubSecret(colsErr, params.password)}`);
		}

		const pkSet = new Set();
		try {
			const pkOut = await runSqlCmd(
				`SELECT tc.TABLE_SCHEMA, tc.TABLE_NAME, kcu.COLUMN_NAME FROM [${tempDbName}].INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc JOIN [${tempDbName}].INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'`,
			);
			for (const pkCols of parseSqlCmdTsvRows(pkOut, /^TABLE_SCHEMA\b/i)) {
				const [s, t, c] = pkCols;
				if (t && c) pkSet.add(`${s || "dbo"}.${t}.${c}`);
			}
		} catch (pkErr) {
			warnings.push(`Первичные ключи временной БД не прочитаны: ${scrubSecret(pkErr, params.password)}`);
		}

		const estByTable = new Map();
		try {
			const estOut = await runSqlCmd(
				`SELECT s.name AS TABLE_SCHEMA, t.name AS TABLE_NAME, SUM(p.rows) AS ROW_COUNT FROM [${tempDbName}].sys.tables t JOIN [${tempDbName}].sys.schemas s ON s.schema_id = t.schema_id JOIN [${tempDbName}].sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1) GROUP BY s.name, t.name`,
			);
			for (const estCols of parseSqlCmdTsvRows(estOut, /^TABLE_SCHEMA\b/i)) {
				const [s, t, rowCountRaw] = estCols;
				const parsedRows = Number(rowCountRaw ?? 0);
				if (t && Number.isFinite(parsedRows) && parsedRows > 0) {
					estByTable.set(`${s || "dbo"}.${t}`, Math.floor(parsedRows));
				}
			}
		} catch (estErr) {
			warnings.push(`Число строк временной БД не оценено: ${scrubSecret(estErr, params.password)}`);
		}

		const tables = [];
		for (const [tableSchema, tableName] of parseSqlCmdTsvRows(schemaOut, /^TABLE_SCHEMA\b/i)) {
			if (!tableName) continue;
			const sourceKey = `${tableSchema || "dbo"}.${tableName}`;
			const columns = (colsByTable.get(sourceKey) || []).map((col) => ({
				...col,
				isPrimaryKey: pkSet.has(`${sourceKey}.${col.name}`),
			}));
			const watermarkColumn = pickWatermarkColumn(columns);
			tables.push({
				sourceKey,
				tableName,
				columns,
				estimatedRows: estByTable.get(sourceKey) || 0,
				supportsDeltaWatermark: Boolean(watermarkColumn),
				...(watermarkColumn ? { watermarkColumn } : {}),
			});
		}

		let callbackResult = null;
		if (typeof params.onRestored === "function") {
			callbackResult = await params.onRestored({
				databaseName: tempDbName,
				serverInstance,
				tables,
				warnings,
				runSqlCmd,
			});
		}

		return {
			ok: true,
			databaseName: tempDbName,
			serverInstance,
			readOnlyVerified: true,
			tables,
			warnings,
			callbackResult,
			cleanedUp: true,
		};
	} catch (err) {
		sqlCmdMissing = isLocalDbUnavailableError(err);
		const safeMessage = scrubSecret(err, params.password);
		if (sqlCmdMissing) {
			return {
				ok: false,
				errorCode: "LOCALDB_UNAVAILABLE",
				databaseName: tempDbName,
				serverInstance,
				error: `На этом ПК не найден sqlcmd или служба MS SQL LocalDB (${safeMessage}). Выгрузите таблицы из старой МИС в CSV/XLSX или подключитесь к серверу MS SQL по сети с логином только для чтения.`,
				cleanedUp: true,
			};
		}
		return {
			ok: false,
			databaseName: tempDbName,
			serverInstance,
			error: safeMessage,
			cleanedUp: true,
		};
	} finally {
		if (!sqlCmdMissing && (restored || restoreAttempted || typeof deps.runSqlCmdFn === "function")) {
			try {
				await runSqlCmd(
					`IF DB_ID(N'${tempDbName}') IS NOT NULL BEGIN ALTER DATABASE [${tempDbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${tempDbName}]; END`,
				);
				dropExecuted = true;
			} catch (dropErr) {
				logger.warn("Failed to DROP temporary LocalDB database", {
					tempDbName,
					error: scrubSecret(dropErr, params.password),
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

function serializeNdjsonRowsBounded(rows, sourceKey) {
	const lines = [];
	for (const row of rows) {
		const serialized = JSON.stringify(row);
		if (Buffer.byteLength(serialized, "utf8") > MAX_NDJSON_LINE_BYTES) {
			throw new Error(`Строка таблицы '${sourceKey}' превышает безопасный лимит 1 МБ для выгрузки NDJSON.`);
		}
		lines.push(serialized);
	}
	return lines;
}

const SENSITIVE_USERDATA_ENTRIES = new Set([
	"workstation.json",
	"runtime.json",
	"vault.secrets.bin",
	"update-prefs.json",
	"boot-slot-state.json",
	"active_slot.json",
	"pgdata",
	"backups",
	"vault",
	"lan-tls",
	"win32-worker",
	"warm-standby",
	"branch-lease",
]);

function isMetadataHostUrl(rawUrl) {
	try {
		const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
		if (host === "metadata.google.internal" || host === "metadata.goog") return true;
		const normalized = host.startsWith("::ffff:") ? host.slice(7) : host;
		return /^169\.254\./.test(normalized);
	} catch {
		return true;
	}
}

function isSafeIngestUrl(rawUrl, pinnedClinicServerUrl = null) {
	if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
	const trimmed = rawUrl.trim();
	if (isMetadataHostUrl(trimmed)) return false;
	if (isStrictLoopbackUrl(trimmed)) return true;
	if (typeof pinnedClinicServerUrl === "string" && pinnedClinicServerUrl.trim()) {
		const pinned = pinnedClinicServerUrl.trim();
		if (isHttpsOrLoopbackPrivateUrl(pinned) && !isMetadataHostUrl(pinned) && isHttpsOrLoopbackPrivateUrl(trimmed)) {
			try {
				return new URL(trimmed).origin === new URL(pinned).origin;
			} catch {
				return false;
			}
		}
	}
	return false;
}

function hasUnsafeMigrationPathChars(trimmed, { forbidSqlQuotes = false } = {}) {
	if (!trimmed || /[\0\r\n]/.test(trimmed)) return true;
	if (forbidSqlQuotes && /['"]/.test(trimmed)) return true;
	if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return true;
	if (trimmed.split(/[\\/]+/).includes("..")) return true;
	return false;
}

function hasSymlinkInExistingMigrationPath(targetPath) {
	const resolved = path.resolve(targetPath);
	const parsed = path.parse(resolved);
	let current = parsed.root;
	const relParts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
	for (const part of relParts) {
		current = path.join(current, part);
		let st;
		try {
			st = fs.lstatSync(current);
		} catch (err) {
			const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
			if (code === "ENOENT") return false;
			return true;
		}
		if (st.isSymbolicLink()) return true;
	}
	return false;
}

function isSensitiveHostOrUserDataPath(resolved, { protectedDirs = [], userDataDir = null, blockUserDataRoot = true } = {}) {
	if (isProtectedDesktopDataPath(resolved, protectedDirs)) return true;
	const lowerSlashes = resolved.toLowerCase().replace(/\\/g, "/");
	const segments = lowerSlashes.split("/").filter(Boolean);
	if (segments.includes(".ssh")) return true;
	if (
		lowerSlashes.includes("/start menu/programs/startup") ||
		lowerSlashes.includes("/.config/autostart") ||
		lowerSlashes.endsWith("/.config/autostart")
	) {
		return true;
	}
	if (userDataDir && typeof userDataDir === "string" && userDataDir.trim()) {
		const resolvedUserData = path.resolve(userDataDir.trim());
		const normUserData = process.platform === "win32" ? resolvedUserData.toLowerCase() : resolvedUserData;
		const normTarget = process.platform === "win32" ? resolved.toLowerCase() : resolved;
		if (blockUserDataRoot && normTarget === normUserData) {
			return true;
		}
		const rel = path.relative(normUserData, normTarget);
		if (rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) {
			const firstSeg = rel.split(/[\\/]+/)[0]?.toLowerCase() || "";
			if (SENSITIVE_USERDATA_ENTRIES.has(firstSeg)) {
				return true;
			}
		}
	}
	return false;
}

function validateMigrationSourceFilePath(rawPath, label = "source file", options = {}) {
	const trimmed = String(rawPath || "").trim();
	if (!trimmed) {
		return { ok: false, code: "SOURCE_PATH_REQUIRED", error: `Не указан путь к файлу ${label}.` };
	}
	if (hasUnsafeMigrationPathChars(trimmed, { forbidSqlQuotes: options.forbidSqlQuotes === true })) {
		return { ok: false, code: "UNSAFE_SOURCE_PATH", error: `Недопустимый путь ${label}: запрещены сетевые шары (UNC), '..' и спецсимволы.` };
	}
	if (!path.isAbsolute(trimmed)) {
		return { ok: false, code: "UNSAFE_SOURCE_PATH", error: `Путь к файлу ${label} должен быть абсолютным.` };
	}
	const resolved = path.resolve(trimmed);
	if (isSensitiveHostOrUserDataPath(resolved, {
		protectedDirs: options.protectedDirs,
		userDataDir: options.userDataDir,
		blockUserDataRoot: true,
	})) {
		return { ok: false, code: "PROTECTED_SOURCE_PATH", error: `Доступ к защищённому файлу или каталогу (${label}) запрещён.` };
	}
	if (hasSymlinkInExistingMigrationPath(resolved)) {
		return { ok: false, code: "SYMLINK_SOURCE_PATH", error: `Символические ссылки в пути ${label} запрещены.` };
	}
	return { ok: true, resolved };
}

function validateMigrationOutputDir(outputDir, protectedDirs = [], options = {}) {
	const trimmed = String(outputDir || "").trim();
	if (!trimmed || /[\0\r\n]/.test(trimmed)) {
		return { ok: false, code: "OUTPUT_DIR_REQUIRED", error: "Не указан каталог outputDir для выгрузки NDJSON." };
	}
	if (hasUnsafeMigrationPathChars(trimmed)) {
		return { ok: false, code: "UNSAFE_OUTPUT_DIR", error: "Каталог выгрузки NDJSON не допускает сетевые шары (UNC) и '..'." };
	}
	const resolved = path.resolve(trimmed);
	if (isSensitiveHostOrUserDataPath(resolved, {
		protectedDirs,
		userDataDir: options.userDataDir,
		blockUserDataRoot: true,
	})) {
		return { ok: false, code: "PROTECTED_OUTPUT_DIR", error: "Выгрузка NDJSON в защищённые каталоги приложения, .ssh или автозагрузку запрещена." };
	}
	if (hasSymlinkInExistingMigrationPath(resolved)) {
		return { ok: false, code: "UNSAFE_OUTPUT_DIR", error: "Выгрузка NDJSON через символические ссылки запрещена." };
	}
	const lower = resolved.toLowerCase().replace(/\\/g, "/");
	const forbiddenPrefixes = ["c:/windows", "c:/program files", "c:/program files (x86)", "/etc", "/usr/bin", "/usr/sbin", "/bin", "/sbin"];
	if (forbiddenPrefixes.some((p) => lower === p || lower.startsWith(`${p}/`))) {
		return { ok: false, code: "PROTECTED_OUTPUT_DIR", error: "Выгрузка NDJSON в системный каталог ОС запрещена." };
	}
	return { ok: true, resolved };
}

function resolveTrustedGbakBinary(rawGbakPath) {
	if (!rawGbakPath || String(rawGbakPath).trim() === "") {
		return { ok: true, binary: "gbak" };
	}
	const trimmed = String(rawGbakPath).trim();
	if (trimmed === "gbak" || trimmed === "gbak.exe") {
		return { ok: true, binary: trimmed };
	}
	if (/[\0\r\n]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("//") || trimmed.split(/[\\/]+/).includes("..")) {
		return { ok: false, code: "UNTRUSTED_GBAK_PATH", error: "Путь к gbak содержит недопустимые символы или сетевой путь." };
	}
	if (!path.isAbsolute(trimmed)) {
		return { ok: false, code: "UNTRUSTED_GBAK_PATH", error: "Разрешено только имя 'gbak' из PATH или проверенный абсолютный путь установки Firebird." };
	}
	const resolved = path.resolve(trimmed);
	const base = path.basename(resolved).toLowerCase();
	if (base !== "gbak" && base !== "gbak.exe") {
		return { ok: false, code: "UNTRUSTED_GBAK_PATH", error: "Исполняемый файл восстановления Firebird обязан называться gbak / gbak.exe." };
	}
	const normalized = resolved.toLowerCase().replace(/\\/g, "/");
	const allowedRoots = [
		"c:/program files/firebird",
		"c:/program files (x86)/firebird",
		"/opt/firebird",
		"/usr/bin",
		"/usr/local/bin",
	];
	if (!allowedRoots.some((root) => normalized === root || normalized.startsWith(`${root}/`))) {
		return { ok: false, code: "UNTRUSTED_GBAK_PATH", error: "gbak разрешён только из стандартного каталога установки Firebird." };
	}
	try {
		const st = fs.lstatSync(resolved);
		if (st.isSymbolicLink() || !st.isFile()) {
			return { ok: false, code: "UNTRUSTED_GBAK_PATH", error: "gbak не является обычным локальным файлом." };
		}
	} catch (err) {
		return { ok: false, code: "UNTRUSTED_GBAK_PATH", error: `Не удалось проверить gbak: ${err instanceof Error ? err.message : String(err)}` };
	}
	return { ok: true, binary: resolved };
}

async function extractToLocalNdjson(params = {}, deps = {}) {
	const dirCheck = validateMigrationOutputDir(params.outputDir, deps.protectedDirs, {
		userDataDir: deps.userDataDir,
	});
	if (!dirCheck.ok) {
		return { ok: false, code: dirCheck.code, error: dirCheck.error, files: [] };
	}
	const outputDir = dirCheck.resolved;
	// why: the renderer supplies ingestUrl; allow only strict loopback or the pinned clinicServerUrl origin
	// so a compromised renderer cannot stream the full patient-data NDJSON dump to an arbitrary LAN/WAN host.
	if (params.ingestUrl && !isSafeIngestUrl(String(params.ingestUrl), deps.pinnedClinicServerUrl)) {
		return {
			ok: false,
			code: "UNTRUSTED_INGEST_URL",
			error: "ingestUrl допускает только локальный компьютер (127.0.0.1) или сохранённый адрес сервера клиники.",
			files: [],
		};
	}
	if (params.fbkPath) {
		const fbkCheck = validateMigrationSourceFilePath(params.fbkPath, ".fbk", {
			protectedDirs: deps.protectedDirs,
			userDataDir: deps.userDataDir,
		});
		if (!fbkCheck.ok) {
			return { ok: false, code: fbkCheck.code, error: fbkCheck.error, files: [] };
		}
	}
	if (params.filePath) {
		const fileCheck = validateMigrationSourceFilePath(params.filePath, "filePath", {
			protectedDirs: deps.protectedDirs,
			userDataDir: deps.userDataDir,
		});
		if (!fileCheck.ok) {
			return { ok: false, code: fileCheck.code, error: fileCheck.error, files: [] };
		}
	}
	await fs.promises.mkdir(outputDir, { recursive: true });

	const batchSize = clampBatchSize(params.batchSize);
	const execFn = deps.execFileFn || execFileAsync;
	let tempFdbDir = null;
	let effectiveParams = { ...params };

	try {
		// Support Firebird .fbk transport backup via gbak -c into temp .fdb
		if (params.fbkPath && params.connectorKind === "firebird_ro") {
			const gbakCheck = resolveTrustedGbakBinary(params.gbakPath);
			if (!gbakCheck.ok) {
				return { ok: false, code: gbakCheck.code, error: gbakCheck.error, files: [] };
			}
			tempFdbDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-fbk-"));
			await fs.promises.chmod(tempFdbDir, 0o700).catch((chmodErr) => {
				logger.debug("chmod 0o700 skipped for tempFdbDir", { error: chmodErr instanceof Error ? chmodErr.message : String(chmodErr) });
			});
			const stagedFbkPath = await copyRegularFileNoFollowToPrivateDir(params.fbkPath, tempFdbDir, "staged_source.fbk");
			const tempFdbPath = path.join(tempFdbDir, "restored_ro.fdb");
			const gbakBin = gbakCheck.binary;
			// why: Firebird reads ISC_PASSWORD from the environment, keeping the
			// credential out of argv where any local user could see it via ps/Process Explorer.
			const gbakEnv = params.password ? { ...process.env, ISC_PASSWORD: params.password } : { ...process.env };
			const gbakArgs = ["-c", "-user", params.user || "SYSDBA", stagedFbkPath, tempFdbPath];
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
			if (params.signal?.aborted) {
				return { ok: false, aborted: true, outputDir, error: "Выгрузка отменена.", files: [] };
			}
			const outFile = path.join(outputDir, `${safeFileSegment(tableKey)}.ndjson`);
			const realOutputDir = await fs.promises.realpath(outputDir);
			const expectedOutputDir = path.resolve(outputDir);
			if (
				hasSymlinkInExistingMigrationPath(outFile) ||
				(process.platform === "win32"
					? realOutputDir.toLowerCase() !== expectedOutputDir.toLowerCase()
					: realOutputDir !== expectedOutputDir)
			) {
				return {
					ok: false,
					code: "UNSAFE_OUTPUT_DIR",
					outputDir,
					error: "Обнаружена подмена каталога выгрузки или файла символической ссылкой (TOCTOU).",
					files: [],
				};
			}
			const outFd = openRegularFileNoFollow(
				outFile,
				fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC,
			);
			const ws = fs.createWriteStream(outFile, { fd: outFd, encoding: "utf8", autoClose: true });
			let rowCount = 0;

			try {
				const streamParams = {
					...effectiveParams,
					sourceKey: tableKey,
					tableName: tableKey,
					batchSize,
					signal: params.signal,
				};
				const rowStream = typeof deps.streamTableFn === "function"
					? deps.streamTableFn(streamParams)
					: streamTableReadOnly(effectiveParams.connectorKind, streamParams, deps);

				if (!rowStream) {
					throw new Error(`Потоковое чтение таблиц для '${effectiveParams.connectorKind}' не поддерживается без адаптера streamTableFn.`);
				}

				for await (const chunk of rowStream) {
					if (params.signal?.aborted) {
						const abortErr = new Error("Выгрузка отменена.");
						abortErr.name = "AbortError";
						throw abortErr;
					}
					const lines = serializeNdjsonRowsBounded(chunk.rows, tableKey);
					await writeChunkToStreamWithBackpressure(ws, lines);
					rowCount += chunk.rows.length;
				}
			} finally {
				if (!ws.destroyed) {
					await new Promise((resolve, reject) => {
						ws.end(() => resolve());
						ws.once("error", reject);
					});
				}
			}

			let streamedToApi = false;
			if (params.ingestUrl) {
				const headers = {
					"content-type": "application/x-ndjson",
					"x-migration-source-key": tableKey,
					"x-migration-file-name": path.basename(outFile),
					...(params.authToken ? { authorization: `Bearer ${params.authToken}` } : {}),
				};
				const readFd = openRegularFileNoFollow(outFile, fs.constants.O_RDONLY);
				const bodyStream = fs.createReadStream(outFile, { fd: readFd, autoClose: true });
				const uploadRes = await fetchImpl(params.ingestUrl, {
					method: "POST",
					headers,
					body: bodyStream,
					duplex: "half",
					redirect: "error",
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
		const isAborted = err?.name === "AbortError" || params.signal?.aborted === true;
		return {
			ok: false,
			...(isAborted ? { aborted: true } : {}),
			outputDir,
			error: isAborted ? "Выгрузка отменена." : scrubSecret(err, params.password),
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
	DEFAULT_CRM_PROGRAM_ROOTS,
	parseWindowsServicesOutput,
	parseBrewServicesOutput,
	parseSystemctlServicesOutput,
	discoverLocalCrms,
	probeDatabaseConnection,
	isSafeIngestUrl,
	validateMigrationSourceFilePath,
	validateMigrationOutputDir,
	restoreBakLocalDb,
	extractToLocalNdjson,
	scanImagingRoot,
};
