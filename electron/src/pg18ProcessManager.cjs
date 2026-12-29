/**
 * DENTE Dental CRM — Direct PostgreSQL 18 Process Manager & HDD Tuning (Wave B6)
 *
 * Replaces `embedded-postgres` npm wrapper with direct `initdb.exe` / `pg_ctl.exe`
 * execution from staged `resources/pg18/bin/` and applies a 4 GB RAM / 5400 RPM HDD
 * `postgresql.conf` profile (`dente-hdd.conf`).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isProcessAlive } = require("./processJobObjectGuard.cjs");
const { writeBufferDurableSync } = require("./zeroBrickFleetGuard.cjs");

const logger = createDesktopLogger("Pg18ProcessManager");

const HDD_CONF_FILE_NAME = "dente-hdd.conf";
const HDD_CONF_INCLUDE_LINE = "include_if_exists = 'dente-hdd.conf'";

const CORE_PG_BINARIES_WIN = ["pg_ctl.exe", "initdb.exe", "postgres.exe"];
const EXTENDED_PG_BINARIES_WIN = ["pg_dump.exe", "pg_restore.exe", "psql.exe"];

function isExecutablePresent(filePath) {
	return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile());
}

function normalizeCandidateBinDir(rawPath) {
	if (!rawPath || typeof rawPath !== "string") return null;
	const resolved = path.resolve(rawPath);
	if (!fs.existsSync(resolved)) return null;
	if (path.basename(resolved).toLowerCase() === "bin") {
		return resolved;
	}
	const nestedBin = path.join(resolved, "bin");
	return fs.existsSync(nestedBin) ? nestedBin : resolved;
}

function resolvePg18BinPaths(options = {}) {
	const exeSuffix = process.platform === "win32" ? ".exe" : "";
	const electronDir = path.resolve(__dirname, "..");
	const repoRoot = path.resolve(options.repoRoot || path.resolve(electronDir, ".."));
	const embeddedNativeBin = path.join(
		repoRoot,
		"node_modules",
		"@embedded-postgres",
		"windows-x64",
		"native",
		"bin",
	);

	const explicitOverride =
		options.pgBinDir ||
		options.pg18Dir ||
		process.env.DENTE_PG18_BIN_DIR ||
		process.env.DENTE_PG18_DIR ||
		null;

	const rawEntries = [];
	if (explicitOverride) {
		rawEntries.push({ rawPath: explicitOverride, source: "explicit_override", explicit: true });
	}
	for (const extraPath of Array.isArray(options.searchPaths) ? options.searchPaths : []) {
		if (extraPath) rawEntries.push({ rawPath: extraPath, source: "custom_search_path", explicit: false });
	}
	if (process.resourcesPath) {
		rawEntries.push({
			rawPath: path.join(process.resourcesPath, "pg18", "bin"),
			source: "packaged_resources",
			explicit: false,
		});
	}
	rawEntries.push(
		{
			rawPath: path.join(electronDir, "resources", "pg18", "bin"),
			source: "electron_staged_resources",
			explicit: false,
		},
		{
			rawPath: path.join(electronDir, "vendor", "pg18-win-x64", "bin"),
			source: "portable_vendor_bundle",
			explicit: false,
		},
		{
			rawPath: path.join(repoRoot, "installer", "windows", "bin", "postgres", "bin"),
			source: "installer_portable_bundle",
			explicit: false,
		},
		{
			rawPath: "C:\\Program Files\\PostgreSQL\\18\\bin",
			source: "system_program_files",
			explicit: false,
		},
		{
			rawPath: "C:\\PostgreSQL\\18\\bin",
			source: "system_root",
			explicit: false,
		},
		{
			rawPath: embeddedNativeBin,
			source: "dev_embedded_fallback",
			explicit: false,
		},
	);

	const checked = [];
	for (const entry of rawEntries) {
		const binDir = normalizeCandidateBinDir(entry.rawPath);
		if (!binDir) {
			checked.push(String(entry.rawPath));
			if (entry.explicit) break;
			continue;
		}
		checked.push(binDir);
		const rootDir = path.dirname(binDir);
		const pgCtlPath = path.join(binDir, `pg_ctl${exeSuffix}`);
		const initDbPath = path.join(binDir, `initdb${exeSuffix}`);
		const postgresPath = path.join(binDir, `postgres${exeSuffix}`);
		const coreOk = isExecutablePresent(pgCtlPath) && isExecutablePresent(initDbPath) && isExecutablePresent(postgresPath);
		const hasShare = fs.existsSync(path.join(rootDir, "share"));
		const hasLib = fs.existsSync(path.join(rootDir, "lib"));
		if (coreOk && (!options.requireShare || hasShare)) {
			const pgDumpCandidate = path.join(binDir, `pg_dump${exeSuffix}`);
			const pgRestoreCandidate = path.join(binDir, `pg_restore${exeSuffix}`);
			const psqlCandidate = path.join(binDir, `psql${exeSuffix}`);
			const pgDumpPath = isExecutablePresent(pgDumpCandidate) ? pgDumpCandidate : null;
			const pgRestorePath = isExecutablePresent(pgRestoreCandidate) ? pgRestoreCandidate : null;
			const psqlPath = isExecutablePresent(psqlCandidate) ? psqlCandidate : null;
			const presentExtended = [
				...(pgDumpPath ? [`pg_dump${exeSuffix}`] : []),
				...(pgRestorePath ? [`pg_restore${exeSuffix}`] : []),
				...(psqlPath ? [`psql${exeSuffix}`] : []),
			];
			const missingExtended = [
				...(!pgDumpPath ? [`pg_dump${exeSuffix}`] : []),
				...(!pgRestorePath ? [`pg_restore${exeSuffix}`] : []),
				...(!psqlPath ? [`psql${exeSuffix}`] : []),
			];
			return {
				found: true,
				source: entry.source,
				binDir,
				rootDir,
				pgCtlPath,
				initDbPath,
				postgresPath,
				pgDumpPath,
				pgRestorePath,
				psqlPath,
				hasFullBackupTools: Boolean(pgDumpPath && pgRestorePath),
				presentExtended,
				missingExtended,
				hasShare,
				hasLib,
				checked,
			};
		}
		if (entry.explicit) break;
	}

	return {
		found: false,
		source: null,
		binDir: null,
		rootDir: null,
		pgCtlPath: null,
		initDbPath: null,
		postgresPath: null,
		pgDumpPath: null,
		pgRestorePath: null,
		psqlPath: null,
		hasFullBackupTools: false,
		presentExtended: [],
		missingExtended: [...EXTENDED_PG_BINARIES_WIN],
		hasShare: false,
		hasLib: false,
		checked,
	};
}

function buildHddPostgresConfigText({
	port = 5432,
	host = "127.0.0.1",
	memoryTier = "standard",
	sharedBuffers = "256MB",
	maxConnections = 25,
	maintenanceWorkMem = "64MB",
	workMem = "4MB",
	effectiveCacheSize = "1GB",
	walBuffers = "8MB",
} = {}) {
	const safePort = Number.parseInt(String(port), 10) || 5432;
	const safeHost = String(host || "127.0.0.1").replace(/'/g, "");
	const safeMaxConn = Math.max(5, Number.parseInt(String(maxConnections), 10) || 25);
	const safeSharedBuffers = String(sharedBuffers || "256MB").replace(/[^0-9A-Za-z]/g, "");
	const safeMaintenanceWorkMem = String(maintenanceWorkMem || "64MB").replace(/[^0-9A-Za-z]/g, "");
	const safeWorkMem = String(workMem || "4MB").replace(/[^0-9A-Za-z]/g, "");
	const safeEffectiveCacheSize = String(effectiveCacheSize || "1GB").replace(/[^0-9A-Za-z]/g, "");
	const safeWalBuffers = String(walBuffers || "8MB").replace(/[^0-9A-Za-z]/g, "");
	const safeTier = String(memoryTier || "standard").replace(/[^a-z0-9_-]/gi, "");
	return [
		`# DENTE CRM — PostgreSQL 18 Hardware-Aware Profile (tier=${safeTier}, Wave B6 / MINE-15)`,
		`listen_addresses = '${safeHost}'`,
		`port = ${safePort}`,
		`max_connections = ${safeMaxConn}`,
		`shared_buffers = ${safeSharedBuffers}`,
		`work_mem = ${safeWorkMem}`,
		`maintenance_work_mem = ${safeMaintenanceWorkMem}`,
		`effective_cache_size = ${safeEffectiveCacheSize}`,
		"synchronous_commit = on",
		"checkpoint_completion_target = 0.9",
		`wal_buffers = ${safeWalBuffers}`,
		"random_page_cost = 4.0",
		"logging_collector = off",
		"",
	].join("\n");
}

function assertRegularFileOrMissingSync(filePath, label) {
	try {
		const stat = fs.lstatSync(filePath);
		if (stat.isSymbolicLink() || !stat.isFile()) {
			throw new Error(`Refusing symlink or non-regular ${label}: ${filePath}`);
		}
		return stat;
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code === "ENOENT") return null;
		throw err;
	}
}

function applyHddPostgresConfig(pgDataDir, options = {}) {
	if (!pgDataDir) throw new Error("pgDataDir is required to apply PostgreSQL config");
	fs.mkdirSync(pgDataDir, { recursive: true });
	const hddConfPath = path.join(pgDataDir, HDD_CONF_FILE_NAME);
	assertRegularFileOrMissingSync(hddConfPath, HDD_CONF_FILE_NAME);
	writeBufferDurableSync(hddConfPath, buildHddPostgresConfigText(options), {
		mode: 0o600,
		encoding: "utf8",
	});

	const mainConfPath = path.join(pgDataDir, "postgresql.conf");
	const mainConfStat = assertRegularFileOrMissingSync(mainConfPath, "postgresql.conf");
	if (mainConfStat) {
		const existing = fs.readFileSync(mainConfPath, "utf8");
		if (!existing.includes(HDD_CONF_FILE_NAME)) {
			const separator = existing.endsWith("\n") ? "" : "\n";
			writeBufferDurableSync(mainConfPath, `${existing}${separator}${HDD_CONF_INCLUDE_LINE}\n`, {
				mode: 0o600,
				encoding: "utf8",
			});
		}
	}
	return hddConfPath;
}

function defaultExecFile(filePath, args, opts = {}) {
	return new Promise((resolve, reject) => {
		execFile(
			filePath,
			args,
			{
				windowsHide: true,
				timeout: opts.timeoutMs || 45_000,
				maxBuffer: 4 * 1024 * 1024,
				env: opts.env || process.env,
				cwd: opts.cwd || path.dirname(filePath),
			},
			(err, stdout, stderr) => {
				if (err) {
					const detail = (stderr || stdout || err.message || "").trim();
					reject(new Error(`${path.basename(filePath)} failed: ${detail}`));
					return;
				}
				resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
			},
		);
	});
}

async function initializePg18Cluster({
	pgDataDir,
	pgUser,
	pgPassword,
	initDbPath,
	execFn = defaultExecFile,
}) {
	if (!pgPassword || typeof pgPassword !== "string") {
		throw new Error("pgPassword is required for initdb");
	}
	fs.mkdirSync(pgDataDir, { recursive: true });
	const pwFile = path.join(
		path.dirname(pgDataDir),
		`.pginit-${process.pid}-${crypto.randomBytes(6).toString("hex")}.tmp`,
	);
	writeBufferDurableSync(pwFile, `${pgPassword}\n`, { encoding: "utf8", mode: 0o600 });

	try {
		await execFn(
			initDbPath,
			[
				`--pgdata=${pgDataDir}`,
				`--username=${pgUser}`,
				`--pwfile=${pwFile}`,
				"--encoding=UTF8",
				"--locale=C",
				"--auth=scram-sha-256",
			],
			{ timeoutMs: 45_000, env: { ...process.env, LC_MESSAGES: "C" } },
		);
	} finally {
		try {
			fs.unlinkSync(pwFile);
		} catch (unlinkErr) {
			const code = unlinkErr && typeof unlinkErr === "object" && "code" in unlinkErr ? String(unlinkErr.code) : "";
			if (code !== "ENOENT") {
				logger.warn("Failed to remove temporary initdb password file", {
					pwFile,
					error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
				});
			}
		}
	}
}

function readPostmasterPid(pgDataDir) {
	if (!pgDataDir || typeof pgDataDir !== "string") return null;
	const pidFile = path.join(pgDataDir, "postmaster.pid");
	if (!fs.existsSync(pidFile)) return null;
	try {
		const firstLine = fs.readFileSync(pidFile, "utf8").split(/\r?\n/)[0]?.trim() || "";
		const pid = Number.parseInt(firstLine, 10);
		return Number.isInteger(pid) && pid > 0 ? pid : null;
	} catch (err) {
		logger.debug("Failed to read postmaster.pid", {
			pgDataDir,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

/**
 * Crash recovery guard (08N §1.4): removes orphaned `postmaster.pid` left after sudden
 * power loss ONLY when the recorded PID is dead; never touches an active PostgreSQL process.
 */
function cleanupStalePostmasterPid(pgDataDir) {
	if (!pgDataDir) return { removed: false, reason: "no_pgdata" };
	const pidFile = path.join(pgDataDir, "postmaster.pid");
	if (!fs.existsSync(pidFile)) return { removed: false, reason: "absent" };
	try {
		const firstLine = fs.readFileSync(pidFile, "utf8").split(/\r?\n/)[0]?.trim() || "";
		const pid = Number.parseInt(firstLine, 10);
		if (Number.isInteger(pid) && pid > 0 && isProcessAlive(pid)) {
			return { removed: false, reason: "process_alive", pid };
		}
		fs.unlinkSync(pidFile);
		logger.warn("Removed stale postmaster.pid after unclean shutdown", { pgDataDir, stalePid: pid || null });
		return { removed: true, reason: "stale_removed", pid: pid || null };
	} catch (err) {
		logger.warn("Failed to inspect or clean postmaster.pid", {
			pgDataDir,
			error: err instanceof Error ? err.message : String(err),
		});
		return { removed: false, reason: "error" };
	}
}

async function startPg18Cluster({
	pgDataDir,
	pgPort = 5432,
	pgHost = "127.0.0.1",
	pgCtlPath,
	logFilePath,
	memoryProfile = null,
	execFn = defaultExecFile,
}) {
	cleanupStalePostmasterPid(pgDataDir);
	const logPath = logFilePath || path.join(path.dirname(pgDataDir), "logs", "pg18.log");
	fs.mkdirSync(path.dirname(logPath), { recursive: true });
	const pgTuning = memoryProfile?.pg || {};
	applyHddPostgresConfig(pgDataDir, {
		port: pgPort,
		host: pgHost,
		memoryTier: memoryProfile?.tier || "standard",
		...(pgTuning.sharedBuffers ? { sharedBuffers: pgTuning.sharedBuffers } : {}),
		...(pgTuning.maxConnections ? { maxConnections: pgTuning.maxConnections } : {}),
		...(pgTuning.maintenanceWorkMem ? { maintenanceWorkMem: pgTuning.maintenanceWorkMem } : {}),
		...(pgTuning.workMem ? { workMem: pgTuning.workMem } : {}),
		...(pgTuning.effectiveCacheSize ? { effectiveCacheSize: pgTuning.effectiveCacheSize } : {}),
		...(pgTuning.walBuffers ? { walBuffers: pgTuning.walBuffers } : {}),
	});

	await execFn(
		pgCtlPath,
		[
			"start",
			"-D",
			pgDataDir,
			"-l",
			logPath,
			"-w",
			"-t",
			"30",
			"-o",
			`-p ${pgPort} -h ${pgHost}`,
		],
		{ timeoutMs: 40_000, env: { ...process.env, LC_MESSAGES: "C" } },
	);
	return { logPath };
}

async function stopPg18Cluster({
	pgDataDir,
	pgCtlPath,
	execFn = defaultExecFile,
}) {
	if (!pgDataDir || !fs.existsSync(path.join(pgDataDir, "PG_VERSION"))) {
		return { stopped: false, reason: "pgdata_not_found" };
	}
	await execFn(
		pgCtlPath,
		["stop", "-D", pgDataDir, "-m", "fast", "-w", "-t", "15"],
		{ timeoutMs: 20_000, env: { ...process.env, LC_MESSAGES: "C" } },
	);
	return { stopped: true };
}

function tryLoadPgModule() {
	const electronDir = path.resolve(__dirname, "..");
	const repoRoot = path.resolve(electronDir, "..");
	const searchCandidates = [
		process.resourcesPath ? path.join(process.resourcesPath, "api", "node_modules", "pg") : null,
		path.join(electronDir, "resources", "api", "node_modules", "pg"),
		path.join(repoRoot, "apps", "api", "node_modules", "pg"),
		path.join(repoRoot, "node_modules", "pg"),
		"pg",
	].filter(Boolean);

	for (const candidate of searchCandidates) {
		try {
			return require(candidate);
		} catch (err) {
			logger.debug("pg module probe skipped candidate", {
				candidate,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return null;
}

async function ensureTargetDatabaseExists({
	pgHost = "127.0.0.1",
	pgPort = 5432,
	pgUser = "postgres",
	pgPassword,
	pgDatabase = "dental_crm",
	psqlPath = null,
	execFn = defaultExecFile,
}) {
	if (!pgDatabase || pgDatabase === "postgres") {
		return { ensured: true, database: "postgres", method: "default" };
	}
	const safeDbName = pgDatabase.replace(/[^a-zA-Z0-9_]/g, "");
	if (!safeDbName || safeDbName !== pgDatabase) {
		throw new Error(`Invalid PostgreSQL database identifier: '${pgDatabase}'`);
	}

	const pgMod = tryLoadPgModule();
	if (pgMod && pgMod.Client) {
		const client = new pgMod.Client({
			host: pgHost,
			port: pgPort,
			user: pgUser,
			password: pgPassword,
			database: "postgres",
			connectionTimeoutMillis: 5000,
		});
		await client.connect();
		try {
			const check = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [safeDbName]);
			if (check.rowCount === 0) {
				await client.query(`CREATE DATABASE "${safeDbName}"`);
				return { ensured: true, created: true, database: safeDbName, method: "node_pg" };
			}
			return { ensured: true, created: false, database: safeDbName, method: "node_pg" };
		} finally {
			await client.end();
		}
	}

	if (psqlPath && isExecutablePresent(psqlPath)) {
		const env = { ...process.env, PGPASSWORD: pgPassword || "" };
		const check = await execFn(
			psqlPath,
			["-h", pgHost, "-p", String(pgPort), "-U", pgUser, "-d", "postgres", "-tAc", `SELECT 1 FROM pg_database WHERE datname='${safeDbName}'`],
			{ env, timeoutMs: 10_000 },
		);
		if (check.stdout.trim() !== "1") {
			await execFn(
				psqlPath,
				["-h", pgHost, "-p", String(pgPort), "-U", pgUser, "-d", "postgres", "-c", `CREATE DATABASE "${safeDbName}"`],
				{ env, timeoutMs: 10_000 },
			);
			return { ensured: true, created: true, database: safeDbName, method: "psql" };
		}
		return { ensured: true, created: false, database: safeDbName, method: "psql" };
	}

	throw new Error("Neither node 'pg' driver nor psql.exe is available to ensure target database exists");
}

module.exports = {
	CORE_PG_BINARIES_WIN,
	EXTENDED_PG_BINARIES_WIN,
	HDD_CONF_FILE_NAME,
	HDD_CONF_INCLUDE_LINE,
	resolvePg18BinPaths,
	buildHddPostgresConfigText,
	applyHddPostgresConfig,
	readPostmasterPid,
	cleanupStalePostmasterPid,
	initializePg18Cluster,
	startPg18Cluster,
	stopPg18Cluster,
	ensureTargetDatabaseExists,
};
