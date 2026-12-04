/**
 * DENTE Dental CRM — Reproducible Desktop Resources Staging Pipeline (Wave B6)
 *
 * Stages standalone Windows x64 runtime assets into `electron/resources/`:
 *   1. `resources/pg18/` — PostgreSQL 18 Windows x64 binaries (`pg_ctl.exe`, `initdb.exe`, `postgres.exe`, DLLs, `lib/`, `share/`)
 *   2. `resources/api/`  — API production `dist/`, `drizzle/*.sql`, `package.json`, and pruned production `node_modules/` (incl. `@dental/shared`)
 *   3. `resources/web/dist/` — Built frontend SPA bundle
 *
 * Flags:
 *   --dry-run           Validate all inputs, PG18 binaries, and production dependency graph without copying files
 *   --require-pg-dump   Fail if `pg_dump.exe` is missing from the resolved PG18 bin directory
 *   --pg18-dir=<path>   Explicit PostgreSQL 18 root or bin directory (overrides DENTE_PG18_BIN_DIR)
 *   --output=<path>     Target staging directory (defaults to `electron/resources`)
 *   --json              Print machine-readable staging report
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const {
	CORE_PG_BINARIES_WIN,
	EXTENDED_PG_BINARIES_WIN,
	resolvePg18BinPaths,
} = require("../src/pg18ProcessManager.cjs");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ELECTRON_DIR = path.resolve(__dirname, "..");
const DEFAULT_REPO_ROOT = path.resolve(DEFAULT_ELECTRON_DIR, "..");
const REQUIRED_DESKTOP_DB_DRIVERS = ["pg", "tedious", "node-firebird", "mysql2", "sax"];

export function discoverPg18BinaryRoot(options = {}) {
	const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
	const explicitOverride =
		options.pg18Dir ||
		options.pgBinDir ||
		process.env.DENTE_PG18_BIN_DIR ||
		process.env.DENTE_PG18_DIR ||
		null;

	const resolved = resolvePg18BinPaths({
		repoRoot,
		pg18Dir: options.pg18Dir,
		pgBinDir: options.pgBinDir,
		searchPaths: options.searchPaths,
		requireShare: true,
	});

	if (!resolved.found) {
		if (explicitOverride) {
			throw new Error(
				`[stage-desktop-resources] Explicit PG18 directory '${explicitOverride}' is invalid or missing core binaries (${CORE_PG_BINARIES_WIN.join(", ")}) and share/.`,
			);
		}
		throw new Error(
			`[stage-desktop-resources] PostgreSQL 18 Windows x64 binaries not found. ` +
				`Searched: ${resolved.checked.join("; ")}. ` +
				`Install Portable PostgreSQL 18 under electron/vendor/pg18-win-x64 or set DENTE_PG18_BIN_DIR to a directory containing pg_ctl.exe, initdb.exe, postgres.exe, pg_dump.exe, pg_restore.exe and ../share.`,
		);
	}

	return {
		rootDir: resolved.rootDir,
		binDir: resolved.binDir,
		validCore: true,
		missingCore: [],
		presentExtended: resolved.presentExtended,
		missingExtended: resolved.missingExtended,
		hasFullBackupTools: resolved.hasFullBackupTools,
		hasShare: resolved.hasShare,
		hasLib: resolved.hasLib,
		source: resolved.source,
		checked: resolved.checked,
	};
}

function readJsonFile(filePath) {
	return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function findInstalledPackageDir(pkgName, searchRoots) {
	for (const rootDir of searchRoots) {
		const candidate = path.join(rootDir, "node_modules", ...pkgName.split("/"));
		const pkgJsonPath = path.join(candidate, "package.json");
		if (fs.existsSync(pkgJsonPath)) {
			return candidate;
		}
	}
	return null;
}

export function collectProductionDependencies(options = {}) {
	const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
	const apiDir = path.join(repoRoot, "apps", "api");
	const electronDir = path.resolve(options.electronDir || path.join(repoRoot, "electron"));
	const sharedDir = path.join(repoRoot, "packages", "shared");
	const apiPkg = readJsonFile(path.join(apiDir, "package.json"));
	const sharedPkg = readJsonFile(path.join(sharedDir, "package.json"));
	const electronPkgPath = path.join(electronDir, "package.json");
	const electronPkg = fs.existsSync(electronPkgPath) ? readJsonFile(electronPkgPath) : {};

	const searchRoots = [apiDir, electronDir, sharedDir, repoRoot];
	const resolved = new Map();
	const missingRequired = [];
	const queue = [];

	for (const [depName, depSpec] of Object.entries(apiPkg.dependencies || {})) {
		if (depName === "@dental/shared") continue;
		queue.push({ name: depName, spec: depSpec, optional: false, parentDirs: [] });
	}
	for (const [depName, depSpec] of Object.entries(electronPkg.dependencies || {})) {
		if (depName === "@dental/shared") continue;
		queue.push({ name: depName, spec: depSpec, optional: false, parentDirs: [] });
	}
	for (const [depName, depSpec] of Object.entries(sharedPkg.dependencies || {})) {
		queue.push({ name: depName, spec: depSpec, optional: false, parentDirs: [] });
	}

	while (queue.length > 0) {
		const current = queue.shift();
		if (current.name === "@dental/shared") continue;

		const localRoots = [...current.parentDirs, ...searchRoots];
		const pkgDir = findInstalledPackageDir(current.name, localRoots);
		if (!pkgDir) {
			if (!current.optional) {
				missingRequired.push(`${current.name}@${current.spec}`);
			}
			continue;
		}

		const realPkgDir = fs.realpathSync(pkgDir);
		if (resolved.has(current.name)) {
			const existing = resolved.get(current.name);
			if (existing.realDir === realPkgDir) continue;
			// Preserve nested version under parent node_modules if distinct from hoisted root
			const key = `${current.name}::${realPkgDir}`;
			if (resolved.has(key)) continue;
			resolved.set(key, {
				name: current.name,
				realDir: realPkgDir,
				nestedUnder: current.parentDirs[0] || null,
			});
		} else {
			resolved.set(current.name, {
				name: current.name,
				realDir: realPkgDir,
				nestedUnder: null,
			});
		}

		const pkgMeta = readJsonFile(path.join(realPkgDir, "package.json"));
		const nextParents = [realPkgDir, ...current.parentDirs];

		for (const [subName, subSpec] of Object.entries(pkgMeta.dependencies || {})) {
			queue.push({ name: subName, spec: subSpec, optional: false, parentDirs: nextParents });
		}
		for (const [optName, optSpec] of Object.entries(pkgMeta.optionalDependencies || {})) {
			queue.push({ name: optName, spec: optSpec, optional: true, parentDirs: nextParents });
		}
		const peerMeta = pkgMeta.peerDependenciesMeta || {};
		for (const [peerName, peerSpec] of Object.entries(pkgMeta.peerDependencies || {})) {
			const isOptional = Boolean(peerMeta[peerName]?.optional);
			queue.push({ name: peerName, spec: peerSpec, optional: isOptional, parentDirs: nextParents });
		}
	}

	if (missingRequired.length > 0) {
		throw new Error(
			`[stage-desktop-resources] Missing production dependencies in workspace node_modules: ${missingRequired.join(", ")}`,
		);
	}

	return {
		packages: Array.from(resolved.values()),
		apiPkg,
		sharedPkg,
	};
}

export function validateStagingInputs(options = {}) {
	const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
	const apiDistDir = path.join(repoRoot, "apps", "api", "dist");
	const apiServerEntry = path.join(apiDistDir, "server.js");
	const apiDrizzleDir = path.join(repoRoot, "apps", "api", "drizzle");
	const sharedDistDir = path.join(repoRoot, "packages", "shared", "dist");
	const sharedIndex = path.join(sharedDistDir, "index.js");
	const webDistDir = path.join(repoRoot, "apps", "web", "dist");
	const webIndex = path.join(webDistDir, "index.html");

	const missing = [];
	if (!fs.existsSync(apiServerEntry)) missing.push("apps/api/dist/server.js (run npm run build -w @dental/api)");
	if (!fs.existsSync(sharedIndex)) missing.push("packages/shared/dist/index.js (run npm run build -w @dental/shared)");
	if (!fs.existsSync(webIndex)) missing.push("apps/web/dist/index.html (run npm run build -w @dental/web)");
	if (!fs.existsSync(apiDrizzleDir)) missing.push("apps/api/drizzle");

	const sqlFiles = fs.existsSync(apiDrizzleDir)
		? fs.readdirSync(apiDrizzleDir).filter((name) => name.endsWith(".sql"))
		: [];
	if (sqlFiles.length === 0) {
		missing.push("apps/api/drizzle/*.sql (at least 1 SQL migration required)");
	}

	if (missing.length > 0) {
		throw new Error(`[stage-desktop-resources] Missing build artifacts:\n  - ${missing.join("\n  - ")}`);
	}

	const pg18 = discoverPg18BinaryRoot(options);
	if ((options.requirePgDump || options.requirePortablePg18) && pg18.missingExtended.includes("pg_dump.exe")) {
		throw new Error(
			`[stage-desktop-resources] pg_dump.exe is required by --require-pg-dump / --require-portable-pg18, ` +
				`but was not found in ${pg18.binDir}. Set DENTE_PG18_BIN_DIR to a full Portable PostgreSQL 18 installation.`,
		);
	}
	if (options.requirePortablePg18) {
		if (pg18.missingExtended.includes("pg_restore.exe")) {
			throw new Error(
				`[stage-desktop-resources] pg_restore.exe is required by --require-portable-pg18, ` +
					`but was not found in ${pg18.binDir}.`,
			);
		}
		if (pg18.source === "dev_embedded_fallback") {
			throw new Error(
				`[stage-desktop-resources] --require-portable-pg18 forbids dev @embedded-postgres fallback (${pg18.binDir}). Stage a full Portable PostgreSQL 18 bundle.`,
			);
		}
	}

	const deps = collectProductionDependencies({ repoRoot, electronDir: options.electronDir });
	const resolvedPackageNames = new Set(deps.packages.map((p) => p.name));
	const missingDrivers = REQUIRED_DESKTOP_DB_DRIVERS.filter((name) => !resolvedPackageNames.has(name));
	const enforceDrivers =
		options.requireDesktopDbDrivers === true ||
		(options.requireDesktopDbDrivers !== false && repoRoot === DEFAULT_REPO_ROOT);
	if (enforceDrivers && missingDrivers.length > 0) {
		throw new Error(
			`[stage-desktop-resources] Required desktop migration/PG drivers missing from staged dependencies: ${missingDrivers.join(", ")}`,
		);
	}

	return {
		repoRoot,
		apiDistDir,
		apiDrizzleDir,
		sqlCount: sqlFiles.length,
		sharedDistDir,
		webDistDir,
		pg18,
		dependencyCount: deps.packages.length,
		dependencies: deps.packages,
		requiredDriversVerified: [...REQUIRED_DESKTOP_DB_DRIVERS],
		apiPkg: deps.apiPkg,
		sharedPkg: deps.sharedPkg,
	};
}

function copyDirClean(srcDir, dstDir) {
	fs.mkdirSync(path.dirname(dstDir), { recursive: true });
	fs.cpSync(srcDir, dstDir, {
		recursive: true,
		dereference: true,
		force: true,
	});
}

export function stageDesktopResources(options = {}) {
	const electronDir = path.resolve(options.electronDir || DEFAULT_ELECTRON_DIR);
	const outputDir = path.resolve(options.outputDir || path.join(electronDir, "resources"));
	const dryRun = Boolean(options.dryRun);

	const validated = validateStagingInputs(options);

	const report = {
		dryRun,
		outputDir,
		pg18: {
			sourceRoot: validated.pg18.rootDir,
			binDir: validated.pg18.binDir,
			source: validated.pg18.source,
			coreBinaries: CORE_PG_BINARIES_WIN,
			presentExtended: validated.pg18.presentExtended,
			missingExtended: validated.pg18.missingExtended,
			hasFullBackupTools: validated.pg18.hasFullBackupTools,
			hasLib: validated.pg18.hasLib,
			hasShare: validated.pg18.hasShare,
		},
		api: {
			distDir: validated.apiDistDir,
			drizzleDir: validated.apiDrizzleDir,
			sqlMigrationsCount: validated.sqlCount,
			productionPackagesCount: validated.dependencyCount + 1,
			requiredDriversVerified: validated.requiredDriversVerified,
		},
		web: {
			distDir: validated.webDistDir,
		},
	};

	if (dryRun) {
		return report;
	}

	const stagingTempDir = `${outputDir}.staging-${process.pid}-${Date.now()}`;
	fs.rmSync(stagingTempDir, { recursive: true, force: true });
	fs.mkdirSync(stagingTempDir, { recursive: true });

	try {
		// 1. PostgreSQL 18 portable runtime -> resources/pg18/
		const pgTargetRoot = path.join(stagingTempDir, "pg18");
		copyDirClean(validated.pg18.binDir, path.join(pgTargetRoot, "bin"));
		copyDirClean(path.join(validated.pg18.rootDir, "share"), path.join(pgTargetRoot, "share"));
		if (validated.pg18.hasLib) {
			copyDirClean(path.join(validated.pg18.rootDir, "lib"), path.join(pgTargetRoot, "lib"));
		}

		// 2. Backend API runtime -> resources/api/
		const apiTargetRoot = path.join(stagingTempDir, "api");
		copyDirClean(validated.apiDistDir, path.join(apiTargetRoot, "dist"));
		copyDirClean(validated.apiDrizzleDir, path.join(apiTargetRoot, "drizzle"));

		const stagedApiPkg = {
			name: validated.apiPkg.name,
			private: true,
			version: validated.apiPkg.version,
			type: "module",
			dependencies: validated.apiPkg.dependencies,
		};
		fs.writeFileSync(
			path.join(apiTargetRoot, "package.json"),
			`${JSON.stringify(stagedApiPkg, null, 2)}\n`,
			"utf8",
		);

		const apiNodeModulesDir = path.join(apiTargetRoot, "node_modules");
		fs.mkdirSync(apiNodeModulesDir, { recursive: true });

		// Stage workspace @dental/shared directly
		const stagedSharedDir = path.join(apiNodeModulesDir, "@dental", "shared");
		fs.mkdirSync(stagedSharedDir, { recursive: true });
		copyDirClean(validated.sharedDistDir, path.join(stagedSharedDir, "dist"));
		const stagedSharedPkg = {
			name: validated.sharedPkg.name,
			private: true,
			version: validated.sharedPkg.version,
			type: "module",
			main: validated.sharedPkg.main,
			exports: validated.sharedPkg.exports,
			dependencies: validated.sharedPkg.dependencies,
		};
		fs.writeFileSync(
			path.join(stagedSharedDir, "package.json"),
			`${JSON.stringify(stagedSharedPkg, null, 2)}\n`,
			"utf8",
		);

		// Stage pruned production npm dependencies
		for (const pkg of validated.dependencies) {
			const destPkgDir = path.join(apiNodeModulesDir, ...pkg.name.split("/"));
			if (!pkg.nestedUnder || !fs.existsSync(destPkgDir)) {
				copyDirClean(pkg.realDir, destPkgDir);
			}
		}

		// 3. Frontend web bundle -> resources/web/dist/
		const webTargetDir = path.join(stagingTempDir, "web", "dist");
		copyDirClean(validated.webDistDir, webTargetDir);

		// 4. Write reproducible staging manifest
		fs.writeFileSync(
			path.join(stagingTempDir, "staging-manifest.json"),
			`${JSON.stringify({ ...report, stagedAt: new Date().toISOString() }, null, 2)}\n`,
			"utf8",
		);

		fs.rmSync(outputDir, { recursive: true, force: true });
		fs.renameSync(stagingTempDir, outputDir);
		return report;
	} catch (err) {
		fs.rmSync(stagingTempDir, { recursive: true, force: true });
		throw err;
	}
}

function parseCliArgs(argv) {
	const opts = { dryRun: false, requirePgDump: false, requirePortablePg18: false, json: false };
	for (const arg of argv) {
		if (arg === "--dry-run") opts.dryRun = true;
		else if (arg === "--require-pg-dump") opts.requirePgDump = true;
		else if (arg === "--require-portable-pg18") opts.requirePortablePg18 = true;
		else if (arg === "--json") opts.json = true;
		else if (arg.startsWith("--pg18-dir=")) opts.pg18Dir = arg.slice("--pg18-dir=".length);
		else if (arg.startsWith("--output=")) opts.outputDir = arg.slice("--output=".length);
	}
	return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const cliOpts = parseCliArgs(process.argv.slice(2));
	const report = stageDesktopResources(cliOpts);
	if (cliOpts.json) {
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	} else {
		const modeLabel = report.dryRun ? "DRY-RUN VALIDATED" : "STAGED";
		process.stdout.write(
			`[stage-desktop-resources] ${modeLabel} -> ${report.outputDir}\n` +
				`  PG18 source: ${report.pg18.sourceRoot} (${report.pg18.source})\n` +
				`  PG18 core: ${report.pg18.coreBinaries.join(", ")}\n` +
				`  PG18 extended present: ${report.pg18.presentExtended.join(", ") || "none"}\n`,
		);
		if (report.pg18.missingExtended.length > 0) {
			process.stdout.write(
				`  PG18 extended missing: ${report.pg18.missingExtended.join(", ")} ` +
					`(set DENTE_PG18_BIN_DIR to full PG18 bin dir if pg_dump.exe fallback is required)\n`,
			);
		}
		process.stdout.write(
			`  API: dist + ${report.api.sqlMigrationsCount} SQL migrations + ${report.api.productionPackagesCount} prod packages\n` +
				`  Web: ${report.web.distDir}\n`,
		);
	}
}
