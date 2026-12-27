#!/usr/bin/env node
/**
 * DENTE Dental CRM — Deterministic Build & Node SEA Config Generator for `dente-migrate`
 *
 * Validates that `electron/bin/dente-migrate.cjs` and its local CommonJS dependency graph:
 *   1. Exist and pass `node --check` syntax verification.
 *   2. Pull ZERO `devDependencies` (`electron`, `electron-builder`, `electron-updater`) at runtime.
 *   3. Resolve runtime drivers declared in `electron/package.json` plus streaming ZIP libs (`yazl`, `yauzl`).
 *   4. Optionally emit a deterministic `sea-config.json` without downloading binaries or invoking `node-gyp`.
 *
 * Flags:
 *   --emit-sea-config[=<path>]  Write deterministic Node SEA config JSON (default: electron/build/dente-migrate-sea-config.json)
 *   --json                      Print machine-readable validation report
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ELECTRON_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ELECTRON_DIR, "..");
const CLI_ENTRY = path.join(ELECTRON_DIR, "bin", "dente-migrate.cjs");

const FORBIDDEN_RUNTIME_PACKAGES = new Set([
	"electron",
	"electron-builder",
	"electron-updater",
]);

const REQUIRED_ELECTRON_DRIVERS = [
	"mysql2",
	"node-firebird",
	"pg",
	"sax",
	"tedious",
	"zod",
];

const STREAMING_ARCHIVE_PACKAGES = ["yazl", "yauzl"];

function parseArgs(argv) {
	let emitSeaConfigPath = null;
	let json = false;
	for (let i = 0; i < argv.length; i += 1) {
		const raw = String(argv[i]);
		if (raw === "--json") {
			json = true;
			continue;
		}
		if (raw === "--emit-sea-config") {
			const next = argv[i + 1];
			if (next && !next.startsWith("--")) {
				emitSeaConfigPath = path.resolve(next);
				i += 1;
			} else {
				emitSeaConfigPath = path.join(ELECTRON_DIR, "build", "dente-migrate-sea-config.json");
			}
			continue;
		}
		if (raw.startsWith("--emit-sea-config=")) {
			emitSeaConfigPath = path.resolve(raw.slice("--emit-sea-config=".length));
			continue;
		}
		throw new Error(`Неизвестный параметр: ${raw}`);
	}
	return { emitSeaConfigPath, json };
}

function collectLocalRequireGraph(entryFile) {
	const visited = new Set();
	const externalModules = new Set();
	const missingFiles = [];

	const walk = (filePath) => {
		const resolved = path.resolve(filePath);
		if (visited.has(resolved)) return;
		if (!fs.existsSync(resolved)) {
			missingFiles.push(resolved);
			return;
		}
		visited.add(resolved);
		const src = fs.readFileSync(resolved, "utf8");
		const reqRe = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
		let match = reqRe.exec(src);
		while (match !== null) {
			const spec = match[1];
			if (spec.startsWith("./") || spec.startsWith("../")) {
				const base = path.resolve(path.dirname(resolved), spec);
				const candidate = fs.existsSync(base) ? base : `${base}.cjs`;
				walk(candidate);
			} else if (!spec.startsWith("node:")) {
				externalModules.add(spec);
			}
			match = reqRe.exec(src);
		}
	};

	walk(entryFile);
	return {
		localFiles: [...visited].sort(),
		externalModules: [...externalModules].sort(),
		missingFiles: [...missingFiles].sort(),
	};
}

function run() {
	const opts = parseArgs(process.argv.slice(2));
	const electronPkg = JSON.parse(fs.readFileSync(path.join(ELECTRON_DIR, "package.json"), "utf8"));
	const declaredDeps = new Set(Object.keys(electronPkg.dependencies || {}));
	const graph = collectLocalRequireGraph(CLI_ENTRY);

	const errors = [];
	if (graph.missingFiles.length > 0) {
		errors.push(`Отсутствуют локальные модули: ${graph.missingFiles.join(", ")}`);
	}
	const forbiddenImports = graph.externalModules.filter((m) => FORBIDDEN_RUNTIME_PACKAGES.has(m));
	if (forbiddenImports.length > 0) {
		errors.push(`Найдены запрещённые dev-зависимости в рантайме: ${forbiddenImports.join(", ")}`);
	}
	const missingDrivers = REQUIRED_ELECTRON_DRIVERS.filter((d) => !declaredDeps.has(d));
	if (missingDrivers.length > 0) {
		errors.push(`В electron/package.json отсутствуют драйверы: ${missingDrivers.join(", ")}`);
	}

	const archiveLibStatus = {};
	for (const pkg of STREAMING_ARCHIVE_PACKAGES) {
		try {
			require.resolve(pkg, { paths: [ELECTRON_DIR, REPO_ROOT] });
			archiveLibStatus[pkg] = { installed: true, declaredInElectronPackage: declaredDeps.has(pkg) };
		} catch {
			archiveLibStatus[pkg] = { installed: false, declaredInElectronPackage: declaredDeps.has(pkg) };
			errors.push(`Не найдена библиотека потоковых архивов: ${pkg}`);
		}
	}

	for (const localFile of graph.localFiles) {
		execFileSync(process.execPath, ["--check", localFile], { stdio: "pipe" });
	}

	const seaConfig = {
		disableExperimentalSEAWarning: true,
		main: path.relative(REPO_ROOT, CLI_ENTRY).replace(/\\/g, "/"),
		output: "electron/build/dente-migrate.blob",
		useCodeCache: true,
		useSnapshot: false,
	};

	if (opts.emitSeaConfigPath) {
		fs.mkdirSync(path.dirname(opts.emitSeaConfigPath), { recursive: true });
		fs.writeFileSync(opts.emitSeaConfigPath, `${JSON.stringify(seaConfig, null, 2)}\n`, "utf8");
	}

	const report = {
		ok: errors.length === 0,
		nodeVersion: process.version,
		entry: path.relative(REPO_ROOT, CLI_ENTRY).replace(/\\/g, "/"),
		localFilesCount: graph.localFiles.length,
		externalModules: graph.externalModules,
		forbiddenImports,
		missingDrivers,
		archiveLibStatus,
		...(opts.emitSeaConfigPath
			? { emittedSeaConfig: path.relative(REPO_ROOT, opts.emitSeaConfigPath).replace(/\\/g, "/") }
			: {}),
		seaBuildSteps: [
			"node electron/scripts/build-dente-migrate.mjs --emit-sea-config",
			"node --experimental-sea-config electron/build/dente-migrate-sea-config.json",
			"Copy local Node 24 binary to dente-migrate.exe and inject electron/build/dente-migrate.blob via postject (no node-gyp or extra downloads).",
		],
		errors,
	};

	if (opts.json) {
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	} else {
		process.stdout.write(
			[
				`dente-migrate build check: ${report.ok ? "OK" : "FAIL"} (${report.localFilesCount} локальных файлов, ${report.externalModules.length} внешних модулей).`,
				`Запрещённые dev-импорты: ${report.forbiddenImports.length}, отсутствующие драйверы: ${report.missingDrivers.length}.`,
				`Потоковые архивы: yazl=${archiveLibStatus.yazl.installed ? "ok" : "missing"} (в electron/package.json: ${archiveLibStatus.yazl.declaredInElectronPackage}), yauzl=${archiveLibStatus.yauzl.installed ? "ok" : "missing"} (в electron/package.json: ${archiveLibStatus.yauzl.declaredInElectronPackage}).`,
				...(report.emittedSeaConfig ? [`Конфиг SEA записан: ${report.emittedSeaConfig}`] : []),
				...errors.map((e) => `Ошибка: ${e}`),
			].join("\n") + "\n",
		);
	}
	process.exitCode = report.ok ? 0 : 1;
}

run();
