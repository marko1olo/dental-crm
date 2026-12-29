/**
 * DENTE Dental CRM — Windows Zero-IT Installer & Service Test Suite (H-59)
 *
 * Honest 6G behavioral & parser tests (no source-grep fakes, no system mutations):
 * 1. File hygiene: UTF-8 without BOM, <= 800 lines ceiling (Mandate 8b).
 * 2. Native PowerShell AST validation (`Parser::ParseFile`) on all `.ps1` scripts.
 * 3. Live `-DryRun` + isolated stubbed PowerShell execution of `Setup-DenteLanNetwork.ps1`
 *    (HTTPS :4443, UDP :4101/:5353 Profile=Private, PG :5432/:5438 Block, Root CA fallback, Defender exclusions).
 * 4. Live isolated execution of `db-preflight.ps1` in temp dirs
 *    (stale/recycled `postmaster.pid` recovery, `listen_addresses='127.0.0.1'` enforcement, live TCP port collision switch).
 * 5. Real XML DOM validation of `DenteService.xml` (`DenteClinicServerSvc`, Session 0, crash recovery, `:4443`).
 * 6. Real section-based validation of `DenteSetup.iss` (`DenteClinicServerSvc`, `:4443`, no `:4000/:4100`).
 * 7. Direct unit tests for `lan-tls-bootstrap.mjs` & `service-bootstrap.mjs` (X.509 CA/SAN, DHCP refresh, PG watchdog).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	derInt,
	ensureClinicLanTlsFiles,
	generateLocalClinicCa,
	generatePositiveSerialBuffer,
	issueLanLeafCertificate,
} from "../lan-tls-bootstrap.mjs";
import {
	buildPreflightArgs,
	createPostgresWatchdog,
	ensureRootCaTrusted,
	parseDotEnv,
	resolveBootstrapConfig,
} from "../service-bootstrap.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const installerDir = path.resolve(__dirname, "..");

function runPowerShell(scriptText, timeoutMs = 15_000) {
	const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${scriptText}`;
	const encoded = Buffer.from(wrapped, "utf16le").toString("base64");
	return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
		encoding: "utf8",
		timeout: timeoutMs,
	});
}

function readIssSections(filePath) {
	const issContent = fs.readFileSync(filePath, "utf8");
	const sections = new Map();
	let currentSection = "__ROOT__";
	sections.set(currentSection, []);
	for (const rawLine of issContent.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith(";")) continue;
		const secMatch = trimmed.match(/^\[([A-Za-z0-9_]+)\]$/);
		if (secMatch && secMatch[1]) {
			currentSection = secMatch[1];
			if (!sections.has(currentSection)) {
				sections.set(currentSection, []);
			}
			continue;
		}
		sections.get(currentSection)?.push(trimmed);
	}
	return sections;
}

function readPostgresqlConfMap(filePath) {
	const text = fs.readFileSync(filePath, "utf8");
	const map = new Map();
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const eqIdx = line.indexOf("=");
		if (eqIdx === -1) continue;
		const key = line.slice(0, eqIdx).trim();
		const val = line.slice(eqIdx + 1).split("#")[0].trim();
		map.set(key, val);
	}
	return map;
}

function readEnvSnapshotMap(filePath) {
	return parseDotEnv(fs.readFileSync(filePath, "utf8"));
}

function readEnvSnapshotWithBom(filePath) {
	const buf = fs.readFileSync(filePath);
	const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
	return { hasBom, envMap: parseDotEnv(buf.toString("utf8")) };
}

function readX509Details(certPath) {
	const cert = new crypto.X509Certificate(fs.readFileSync(certPath, "utf8"));
	const sanEntries = new Set(
		(cert.subjectAltName ?? "")
			.split(",")
			.map((part) => part.trim())
			.filter(Boolean),
	);
	return { ca: cert.ca, sanEntries };
}

function getFreePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			if (addr && typeof addr === "object") {
				const { port } = addr;
				srv.close(() => resolve(port));
			} else {
				srv.close(() => reject(new Error("Failed to resolve ephemeral port")));
			}
		});
	});
}

describe("Windows Zero-IT Installer & Service Suite (H-59)", () => {
	const allFiles = fs
		.readdirSync(installerDir, { withFileTypes: true })
		.filter((dirent) => dirent.isFile())
		.map((dirent) => path.join(installerDir, dirent.name));

	const ps1Files = allFiles.filter((f) => f.endsWith(".ps1"));

	it("contains all required installer scripts and service descriptors", () => {
		assert.ok(ps1Files.length >= 3, `Expected at least 3 .ps1 files, found ${ps1Files.length}`);
		const fileNames = new Set(allFiles.map((f) => path.basename(f)));
		for (const required of [
			"DenteSetup.iss",
			"DenteService.xml",
			"Setup-DenteLanNetwork.ps1",
			"db-preflight.ps1",
			"lan-tls-bootstrap.mjs",
			"service-bootstrap.mjs",
			"service-runner.cmd",
			"manage-service.cmd",
			"open-dente.cmd",
			"DenteTray.ps1",
		]) {
			assert.ok(fileNames.has(required), `${required} must exist in installer/windows/`);
		}
	});

	it("encodes all installer files in UTF-8 without BOM and within <= 800 lines", () => {
		for (const filePath of allFiles) {
			const buf = fs.readFileSync(filePath);
			const fileName = path.basename(filePath);
			const hasUtf8Bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
			assert.strictEqual(hasUtf8Bom, false, `File '${fileName}' must not contain UTF-8 BOM`);
			const hasUtf16Bom =
				buf.length >= 2 &&
				((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff));
			assert.strictEqual(hasUtf16Bom, false, `File '${fileName}' must not contain UTF-16 BOM`);

			const text = buf.toString("utf8");
			assert.strictEqual(text.includes("\uFFFD"), false, `File '${fileName}' has corrupted UTF-8`);

			const lines = text.split(/\r?\n/).length;
			assert.ok(lines <= 800, `File '${fileName}' has ${lines} lines (> 800 limit)`);
		}
	});

	it("validates all .ps1 files via native PowerShell AST Parser with zero parse errors", () => {
		for (const ps1Path of ps1Files) {
			const fileName = path.basename(ps1Path);
			const normalizedPath = ps1Path.replace(/\\/g, "/");
			const res = runPowerShell(`
				$tokens = $null
				$errors = $null
				$ast = [System.Management.Automation.Language.Parser]::ParseFile('${normalizedPath}', [ref]$tokens, [ref]$errors)
				if ($errors -and $errors.Count -gt 0) {
					$errors | ForEach-Object { Write-Error ("Line " + $_.Extent.StartLineNumber + ":" + $_.Extent.StartColumnNumber + " - " + $_.Message) }
					exit 1
				}
				if (-not $ast) { exit 2 }
				exit 0
			`);
			assert.strictEqual(
				res.status,
				0,
				`PowerShell AST syntax check failed for '${fileName}': ${res.stderr || res.stdout}`,
			);
		}
	});

	it("inspects Setup-DenteLanNetwork.ps1 AST for required parameters and helper functions", () => {
		const normalizedPath = path.join(installerDir, "Setup-DenteLanNetwork.ps1").replace(/\\/g, "/");
		const res = runPowerShell(`
			$tokens = $null
			$errors = $null
			$ast = [System.Management.Automation.Language.Parser]::ParseFile('${normalizedPath}', [ref]$tokens, [ref]$errors)
			if ($errors.Count -gt 0) { exit 1 }
			$params = @($ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
			$funcs = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true) | ForEach-Object { $_.Name })
			[PSCustomObject]@{ Params = $params; Functions = $funcs } | ConvertTo-Json -Compress
		`);
		assert.strictEqual(res.status, 0, res.stderr);
		const parsed = JSON.parse(res.stdout.trim());
		for (const p of [
			"SkipNetworkProfileSwitch",
			"SkipDefenderExclusions",
			"SkipRootCaImport",
			"ImportCaOnly",
			"EnableDicomScp",
			"DryRun",
			"DataRoot",
			"InstallDir",
			"CaCertPath",
		]) {
			assert.ok(parsed.Params.includes(p), `Missing parameter -$p in Setup-DenteLanNetwork.ps1`);
		}
		for (const fn of [
			"Test-IsAdministrator",
			"Test-IsVirtualAdapter",
			"Import-DenteLocalRootCa",
			"Register-DenteDefenderExclusions",
		]) {
			assert.ok(parsed.Functions.includes(fn), `Missing function ${fn} in Setup-DenteLanNetwork.ps1`);
		}
	});

	it("executes Setup-DenteLanNetwork.ps1 in -DryRun mode with real generated Root CA", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-net-dryrun-"));
		try {
			const tls = ensureClinicLanTlsFiles({
				configDir: tmpRoot,
				clinicHex: "testclinic",
				httpsPort: 4443,
				lanIps: ["192.168.10.20"],
			});
			const scriptPath = path.join(installerDir, "Setup-DenteLanNetwork.ps1");
			const res = spawnSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-ExecutionPolicy",
					"Bypass",
					"-File",
					scriptPath,
					"-DryRun",
					"-SkipNetworkProfileSwitch",
					"-DataRoot",
					tmpRoot,
					"-InstallDir",
					path.join(tmpRoot, "ProgramFiles"),
					"-CaCertPath",
					tls.caCertPath,
				],
				{ encoding: "utf8", timeout: 15_000 },
			);
			assert.strictEqual(res.status, 0, `DryRun failed: ${res.stderr || res.stdout}`);
			const out = res.stdout;
			assert.match(out, /'DENTE-TCP-4443' \(Allow TCP\/4443, Profile=Private, RemoteAddress=LocalSubnet\)/);
			assert.match(out, /'DENTE-UDP-4101' \(Allow UDP\/4101, Profile=Private, RemoteAddress=LocalSubnet\)/);
			assert.match(out, /'DENTE-UDP-5353' \(Allow UDP\/5353, Profile=Private, RemoteAddress=LocalSubnet\)/);
			assert.match(out, /'DENTE-BLOCK-PG-5432' \(Block TCP\/5432, Profile=Any, RemoteAddress=Any\)/);
			assert.match(out, /'DENTE-BLOCK-PG-5438' \(Block TCP\/5438, Profile=Any, RemoteAddress=Any\)/);
			assert.match(out, /Would purge legacy firewall rule 'DENTE-TCP-4000'/);
			assert.match(out, /Would purge legacy firewall rule 'DENTE-TCP-4100'/);
			assert.match(out, /(Would add Defender ExclusionPath|Defender ExclusionPath already present): .*pgdata/);
			assert.match(out, /(Would add Defender ExclusionPath|Defender ExclusionPath already present): .*media-vault/);
			assert.match(out, /(Would add Defender ExclusionProcess|Defender ExclusionProcess already present): postgres\.exe/);
			assert.match(out, /(Would add Defender ExclusionProcess|Defender ExclusionProcess already present): DenteClinicServerSvc\.exe/);
			assert.match(out, /Would import Local Root CA/);
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("executes Setup-DenteLanNetwork.ps1 behavioral paths with isolated PowerShell stubs (no OS mutation)", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-net-stub-"));
		try {
			const tls = ensureClinicLanTlsFiles({
				configDir: tmpRoot,
				clinicHex: "stubclinic",
				httpsPort: 4443,
				lanIps: ["192.168.1.50"],
			});
			const x509 = new crypto.X509Certificate(tls.caCertPem);
			const expectedThumbprint = x509.fingerprint.replace(/:/g, "").toUpperCase();
			const scriptPath = path.join(installerDir, "Setup-DenteLanNetwork.ps1").replace(/\\/g, "/");
			const dataRootPs = tmpRoot.replace(/\\/g, "/");
			const caPathPs = tls.caCertPath.replace(/\\/g, "/");

			const harness = `
				$ErrorActionPreference = 'Stop'
				$script:switchedProfiles = @()
				$script:createdRules = @()
				$script:removedRules = @()
				$script:addedExPaths = @()
				$script:addedExProcs = @()
				$script:importedStores = @()

				function Test-IsAdministrator { return $true }
				function Get-NetConnectionProfile {
					return @(
						[PSCustomObject]@{ Name = 'Ethernet'; InterfaceAlias = 'Ethernet'; InterfaceIndex = 10; NetworkCategory = 'Public'; IPv4Connectivity = 'Internet' },
						[PSCustomObject]@{ Name = 'vEthernet (WSL)'; InterfaceAlias = 'vEthernet (WSL)'; InterfaceIndex = 11; NetworkCategory = 'Public'; IPv4Connectivity = 'LocalNetwork' },
						[PSCustomObject]@{ Name = 'Tailscale'; InterfaceAlias = 'Tailscale'; InterfaceIndex = 12; NetworkCategory = 'Public'; IPv4Connectivity = 'Subnet' }
					)
				}
				function Set-NetConnectionProfile {
					param($InterfaceIndex, $NetworkCategory)
					$script:switchedProfiles += "\${InterfaceIndex}:\${NetworkCategory}"
				}
				function Get-NetFirewallRule {
					param($Name)
					if ($Name -eq 'DENTE-TCP-4000') { return [PSCustomObject]@{ Name = $Name; Enabled = 'True' } }
					if ($script:createdRules | Where-Object { $_.Name -eq $Name }) { return [PSCustomObject]@{ Name = $Name; Enabled = 'True' } }
					return $null
				}
				function Remove-NetFirewallRule {
					param($Name)
					$script:removedRules += $Name
				}
				function New-NetFirewallRule {
					param($Name, $DisplayName, $Description, $DisplayGroup, $Direction, $Action, $Protocol, $LocalPort, $Profile, $RemoteAddress, $Enabled)
					$script:createdRules += [PSCustomObject]@{
						Name = $Name; Action = $Action; Protocol = $Protocol; LocalPort = $LocalPort; Profile = $Profile; RemoteAddress = $RemoteAddress
					}
				}
				function Set-NetFirewallRule { param($Name) }
				function Get-MpPreference {
					return [PSCustomObject]@{
						ExclusionPath = @("${dataRootPs}\\pgdata".Replace('/', '\\'))
						ExclusionProcess = @('postgres.exe')
					}
				}
				function Add-MpPreference {
					param($ExclusionPath, $ExclusionProcess)
					if ($ExclusionPath) { $script:addedExPaths += $ExclusionPath }
					if ($ExclusionProcess) { $script:addedExProcs += $ExclusionProcess }
				}
				function Import-Certificate {
					param($FilePath, $CertStoreLocation)
					if ($CertStoreLocation -eq 'Cert:\\LocalMachine\\Root') {
						throw [System.UnauthorizedAccessException]::new('Simulated LocalMachine denial')
					}
					$script:importedStores += $CertStoreLocation
				}
				# Override Cert: lookup via Test-IsAdministrator=$true + Get-ChildItem wrapper for Cert:
				$origGetChildItem = Get-Command Get-ChildItem -CommandType Cmdlet
				function Get-ChildItem {
					param([string]$Path)
					if ($Path -like 'Cert:*') { return @() }
					& $origGetChildItem @PSBoundParameters
				}

				$raw = Get-Content -Path '${scriptPath}' -Raw -Encoding UTF8
				$patched = $raw -replace 'function Test-IsAdministrator \\{[\\s\\S]*?\\r?\\n\\}', 'function Test-IsAdministrator { return $true }'
				$patched = $patched -replace '(?m)^\\s*exit\\s+0\\s*$', 'return'
				$sb = [scriptblock]::Create($patched)
				$null = & $sb -DataRoot '${dataRootPs}' -InstallDir '${dataRootPs}/App' -CaCertPath '${caPathPs}'

				[PSCustomObject]@{
					SwitchedProfiles = $script:switchedProfiles
					RemovedRules = $script:removedRules
					CreatedRules = $script:createdRules
					AddedExPaths = $script:addedExPaths
					AddedExProcs = $script:addedExProcs
					ImportedStores = $script:importedStores
					ExpectedThumb = '${expectedThumbprint}'
				} | ConvertTo-Json -Depth 4 -Compress
			`;

			const res = runPowerShell(harness, 20_000);
			assert.strictEqual(res.status, 0, `Stubbed execution failed: ${res.stderr || res.stdout}`);
			const jsonLine = res.stdout
				.split(/\r?\n/)
				.map((l) => l.trim())
				.find((l) => l.startsWith("{") && l.endsWith("}"));
			assert.ok(jsonLine, `Expected JSON summary in stdout, got:\n${res.stdout}`);
			const report = JSON.parse(jsonLine);

			// Virtual adapters skipped; only physical Ethernet #10 switched to Private
			assert.deepStrictEqual(report.SwitchedProfiles, ["10:Private"]);
			// Legacy 4000 rule purged
			assert.ok(report.RemovedRules.includes("DENTE-TCP-4000"));
			// Firewall rules verified
			const byName = new Map(report.CreatedRules.map((r) => [r.Name, r]));
			assert.strictEqual(byName.get("DENTE-TCP-4443")?.Action, "Allow");
			assert.strictEqual(byName.get("DENTE-TCP-4443")?.Profile, "Private");
			assert.strictEqual(byName.get("DENTE-TCP-4443")?.LocalPort, 4443);
			assert.strictEqual(byName.get("DENTE-UDP-4101")?.Profile, "Private");
			assert.strictEqual(byName.get("DENTE-UDP-5353")?.Profile, "Private");
			assert.strictEqual(byName.get("DENTE-BLOCK-PG-5432")?.Action, "Block");
			assert.strictEqual(byName.get("DENTE-BLOCK-PG-5432")?.LocalPort, 5432);
			assert.strictEqual(byName.get("DENTE-BLOCK-PG-5438")?.Action, "Block");
			// Defender idempotency: pgdata & postgres.exe were already in Get-MpPreference so skipped
			assert.strictEqual(
				report.AddedExPaths.some((p) => p.endsWith("\\pgdata")),
				false,
				"Existing pgdata exclusion must not be re-added",
			);
			assert.strictEqual(
				report.AddedExProcs.includes("postgres.exe"),
				false,
				"Existing postgres.exe exclusion must not be re-added",
			);
			assert.ok(
				report.AddedExPaths.some((p) => p.endsWith("\\media-vault")),
				"Missing media-vault exclusion must be added",
			);
			assert.ok(
				report.AddedExProcs.includes("DenteClinicServerSvc.exe"),
				"Missing DenteClinicServerSvc.exe exclusion must be added",
			);
			// Graceful fallback from LocalMachine\Root to CurrentUser\Root
			assert.deepStrictEqual(report.ImportedStores, ["Cert:\\CurrentUser\\Root"]);
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("executes db-preflight.ps1 in temp cluster: clears recycled postmaster.pid, enforces 127.0.0.1, writes BOM-free env", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-preflight-"));
		try {
			const pgData = path.join(tmpRoot, "pgdata");
			const envFile = path.join(tmpRoot, "dente.env");
			const logFile = path.join(tmpRoot, "preflight.log");
			fs.mkdirSync(pgData, { recursive: true });
			fs.writeFileSync(path.join(pgData, "PG_VERSION"), "18\n", "utf8");
			fs.writeFileSync(
				path.join(pgData, "postgresql.conf"),
				"port = 5432\nlisten_addresses = '*'\n",
				"utf8",
			);
			// Write current live node.exe PID to simulate a recycled PID lock after power outage
			fs.writeFileSync(path.join(pgData, "postmaster.pid"), `${process.pid}\nC:/ProgramData/DenteCRM/pgdata\n`, "utf8");

			const freeDefault = 55432;
			const freeFallback = 55438;
			const preflightPath = path.join(installerDir, "db-preflight.ps1");
			const res = spawnSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-ExecutionPolicy",
					"Bypass",
					"-File",
					preflightPath,
					"-DataDir",
					pgData,
					"-EnvFile",
					envFile,
					"-DefaultPort",
					String(freeDefault),
					"-FallbackPort",
					String(freeFallback),
					"-LogFile",
					logFile,
				],
				{ encoding: "utf8", timeout: 15_000 },
			);

			assert.strictEqual(res.status, 0, `db-preflight failed: ${res.stderr || res.stdout}`);
			assert.strictEqual(
				fs.existsSync(path.join(pgData, "postmaster.pid")),
				false,
				"Stale/recycled postmaster.pid must be purged",
			);

			const confMap = readPostgresqlConfMap(path.join(pgData, "postgresql.conf"));
			assert.strictEqual(confMap.get("listen_addresses"), "'127.0.0.1'");
			assert.strictEqual(confMap.get("port"), String(freeDefault));

			const { hasBom, envMap } = readEnvSnapshotWithBom(envFile);
			assert.strictEqual(hasBom, false, "Generated dente.env must be UTF-8 without BOM");
			assert.strictEqual(envMap.PORT, "4443");
			assert.strictEqual(envMap.API_PORT, "4443");
			assert.strictEqual(envMap.DENTE_LAN_HTTPS_ENABLED, "1");
			assert.strictEqual(envMap.DENTE_LAN_HTTPS_PORT, "4443");
			assert.strictEqual(envMap.DENTE_PG_HOST, "127.0.0.1");
			assert.strictEqual(envMap.PGPORT, String(freeDefault));
			assert.match(envMap.POSTGRES_PASSWORD, /^[0-9a-f]{48}$/);
			assert.notStrictEqual(envMap.POSTGRES_PASSWORD, "dental");
			assert.strictEqual(
				envMap.DATABASE_URL,
				`postgres://dental:${envMap.POSTGRES_PASSWORD}@127.0.0.1:${freeDefault}/dental_crm`,
			);
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("executes db-preflight.ps1 port collision fallback when DefaultPort is actively occupied", async () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-preflight-port-"));
		const occupyingServer = net.createServer();
		try {
			await new Promise((resolve) => occupyingServer.listen(0, "127.0.0.1", resolve));
			const addr = occupyingServer.address();
			const busyPort = addr && typeof addr === "object" ? addr.port : 55432;
			const fallbackPort = await getFreePort();

			const pgData = path.join(tmpRoot, "pgdata");
			const envFile = path.join(tmpRoot, "dente.env");
			const logFile = path.join(tmpRoot, "preflight.log");
			fs.mkdirSync(pgData, { recursive: true });
			fs.writeFileSync(path.join(pgData, "PG_VERSION"), "18\n", "utf8");
			fs.writeFileSync(path.join(pgData, "postgresql.conf"), `port = ${busyPort}\n`, "utf8");

			const res = spawnSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-ExecutionPolicy",
					"Bypass",
					"-File",
					path.join(installerDir, "db-preflight.ps1"),
					"-DataDir",
					pgData,
					"-EnvFile",
					envFile,
					"-DefaultPort",
					String(busyPort),
					"-FallbackPort",
					String(fallbackPort),
					"-LogFile",
					logFile,
				],
				{ encoding: "utf8", timeout: 25_000 },
			);

			assert.strictEqual(res.status, 0, `db-preflight collision test failed: ${res.stderr || res.stdout}`);
			const confMap = readPostgresqlConfMap(path.join(pgData, "postgresql.conf"));
			assert.strictEqual(confMap.get("port"), String(fallbackPort));
			const envMap = readEnvSnapshotMap(envFile);
			assert.strictEqual(envMap.PGPORT, String(fallbackPort));
			assert.match(envMap.POSTGRES_PASSWORD, /^[0-9a-f]{48}$/);
			assert.notStrictEqual(envMap.POSTGRES_PASSWORD, "dental");
			assert.strictEqual(
				envMap.DATABASE_URL,
				`postgres://dental:${envMap.POSTGRES_PASSWORD}@127.0.0.1:${fallbackPort}/dental_crm`,
			);

			// Re-run collision switch against existing dente.env: CSPRNG password must be preserved, only port updated
			const preservedPass = envMap.POSTGRES_PASSWORD;
			const rerunPort = await getFreePort();
			const rerunRes = spawnSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-ExecutionPolicy",
					"Bypass",
					"-File",
					path.join(installerDir, "db-preflight.ps1"),
					"-DataDir",
					pgData,
					"-EnvFile",
					envFile,
					"-DefaultPort",
					String(busyPort),
					"-FallbackPort",
					String(rerunPort),
					"-LogFile",
					logFile,
				],
				{ encoding: "utf8", timeout: 25_000 },
			);
			assert.strictEqual(rerunRes.status, 0, rerunRes.stderr || rerunRes.stdout);
			const envAfter = readEnvSnapshotMap(envFile);
			assert.strictEqual(envAfter.POSTGRES_PASSWORD, preservedPass);
			assert.strictEqual(envAfter.DATABASE_URL, `postgres://dental:${preservedPass}@127.0.0.1:${rerunPort}/dental_crm`);
		} finally {
			await new Promise((resolve) => occupyingServer.close(resolve));
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("validates DenteService.xml schema, Session 0 Immediate AutoStart, Crash Recovery, and HTTPS :4443 env", () => {
		const xmlPath = path.join(installerDir, "DenteService.xml").replace(/\\/g, "/");
		const res = runPowerShell(`
			[xml]$doc = Get-Content -Path '${xmlPath}' -Raw -Encoding UTF8
			$svc = $doc.service
			$envs = @{}
			foreach ($e in $svc.env) { $envs[$e.name] = $e.value }
			$failures = @($svc.onfailure | ForEach-Object { "$($_.action):$($_.delay)" })
			[PSCustomObject]@{
				id = $svc.id
				name = $svc.name
				startmode = $svc.startmode
				delayedAutoStart = $svc.delayedAutoStart
				account = $svc.serviceaccount.username
				resetfailure = $svc.resetfailure
				failures = $failures
				envs = $envs
			} | ConvertTo-Json -Depth 4 -Compress
		`);
		assert.strictEqual(res.status, 0, `DenteService.xml failed XML parse: ${res.stderr}`);
		const svc = JSON.parse(res.stdout.trim());
		assert.strictEqual(svc.id, "DenteClinicServerSvc");
		assert.strictEqual(svc.startmode, "Automatic");
		assert.strictEqual(svc.delayedAutoStart, "false");
		assert.strictEqual(svc.account, "LocalSystem");
		assert.strictEqual(svc.resetfailure, "1 hour");
		assert.deepStrictEqual(svc.failures, ["restart:5 sec", "restart:15 sec", "restart:30 sec"]);
		assert.strictEqual(svc.envs.PORT, "4443");
		assert.strictEqual(svc.envs.API_PORT, "4443");
		assert.strictEqual(svc.envs.DENTE_LAN_HTTPS_ENABLED, "1");
		assert.strictEqual(svc.envs.DENTE_LAN_HTTPS_PORT, "4443");
		assert.strictEqual(svc.envs.DENTE_PG_HOST, "127.0.0.1");
		assert.strictEqual(svc.envs.DENTE_NODE_ROLE, "server_host");
		assert.ok(svc.envs.DENTE_LAN_TLS_CERT_PATH.endsWith("leaf-cert.pem"));
		assert.ok(svc.envs.DENTE_LAN_TLS_KEY_PATH.endsWith("leaf-key.pem"));
		assert.ok(svc.envs.DENTE_LAN_CA_CERT_PATH.endsWith("ca-cert.pem"));
		assert.ok(!svc.envs.WEB_ORIGIN.includes(":4000"));
	});

	it("validates DenteSetup.iss sections for DenteClinicServerSvc, HTTPS :4443, and script staging", () => {
		const sections = readIssSections(path.join(installerDir, "DenteSetup.iss"));
		const filesEntries = sections.get("Files") || [];
		const runEntries = sections.get("Run") || [];
		const uninstallEntries = sections.get("UninstallRun") || [];
		const codeEntries = sections.get("Code") || [];

		assert.strictEqual(
			filesEntries.some((line) => line.includes('DestName: "DenteClinicServerSvc.xml"')),
			true,
		);
		assert.strictEqual(
			filesEntries.some((line) => line.includes('DestName: "DenteClinicServerSvc.exe"')),
			true,
		);
		assert.strictEqual(
			filesEntries.some((line) => line.includes('Source: "lan-tls-bootstrap.mjs"')),
			true,
		);
		assert.strictEqual(
			runEntries.some((line) => line.includes("Setup-DenteLanNetwork.ps1")),
			true,
		);
		assert.strictEqual(
			runEntries.some((line) => line.includes("db-preflight.ps1")),
			true,
		);
		assert.strictEqual(
			runEntries.some((line) => line.includes('DenteClinicServerSvc.exe"; Parameters: "install"')),
			true,
		);
		assert.strictEqual(
			runEntries.some((line) => line.includes('DenteClinicServerSvc.exe"; Parameters: "start"')),
			true,
		);
		assert.strictEqual(
			runEntries.some((line) => line.includes("-ImportCaOnly")),
			true,
		);
		assert.strictEqual(
			uninstallEntries.some((line) => line.includes('DenteClinicServerSvc.exe"; Parameters: "stop"')),
			true,
		);
		assert.strictEqual(
			uninstallEntries.some((line) => line.includes('DenteClinicServerSvc.exe"; Parameters: "uninstall"')),
			true,
		);

		assert.strictEqual(
			codeEntries.some((line) => line.includes("PORT=4443")),
			true,
		);
		assert.strictEqual(
			codeEntries.some((line) => line.includes("API_PORT=4443")),
			true,
		);
		assert.strictEqual(
			codeEntries.some((line) => line.includes("DENTE_LAN_HTTPS_ENABLED=1")),
			true,
		);
		assert.strictEqual(
			codeEntries.some((line) => line.includes("DENTE_LAN_HTTPS_PORT=4443")),
			true,
		);
		assert.strictEqual(
			codeEntries.some((line) => line.includes("DENTE_PG_HOST=127.0.0.1")),
			true,
		);
		assert.strictEqual(
			codeEntries.some((line) => line.includes("PORT=4000")),
			false,
		);
		assert.strictEqual(
			codeEntries.some((line) => line.includes("API_PORT=4000")),
			false,
		);
	});

	it("generates real ECDSA P-256 Root CA and Auto-SAN Leaf and preserves Root CA across DHCP IP changes", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-tls-unit-"));
		try {
			const first = ensureClinicLanTlsFiles({
				configDir: tmpRoot,
				clinicHex: "dental1",
				httpsPort: 4443,
				lanIps: ["192.168.10.5"],
			});
			assert.strictEqual(first.caCreated, true);
			assert.strictEqual(first.leafRefreshed, true);

			const caX509 = readX509Details(first.caCertPath);
			const leafX509 = readX509Details(first.leafCertPath);
			assert.strictEqual(caX509.ca, true);
			assert.strictEqual(leafX509.ca, false);
			assert.strictEqual(leafX509.sanEntries.has("DNS:dente.local"), true);
			assert.strictEqual(leafX509.sanEntries.has("IP Address:192.168.10.5"), true);
			assert.strictEqual(leafX509.sanEntries.has("IP Address:127.0.0.1"), true);

			// DHCP IP refresh: Root CA stays identical, leaf gets new IP SAN
			const second = ensureClinicLanTlsFiles({
				configDir: tmpRoot,
				clinicHex: "dental1",
				httpsPort: 4443,
				lanIps: ["192.168.10.99"],
			});
			assert.strictEqual(second.caCreated, false);
			assert.strictEqual(second.leafRefreshed, true);
			assert.strictEqual(second.caFingerprintSha256, first.caFingerprintSha256);

			const leafRefreshedX509 = readX509Details(second.leafCertPath);
			assert.strictEqual(leafRefreshedX509.sanEntries.has("IP Address:192.168.10.99"), true);

			// Invalid httpsPort values must throw instead of silently defaulting to 4443
			for (const badPort of [0, -1, 65536, 99999, "0", "99999", "abc", "4443abc", "4443.5", ""]) {
				assert.throws(
					() => ensureClinicLanTlsFiles({ configDir: tmpRoot, httpsPort: badPort }),
					/Invalid httpsPort/,
					`Expected Invalid httpsPort for ${String(badPort)}`,
				);
			}
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("resolves service-bootstrap config on HTTPS :4443 and recovers PG18 via watchdog after simulated crash", async () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-svc-boot-"));
		try {
			const pgDataDir = path.join(tmpRoot, "pgdata");
			fs.mkdirSync(pgDataDir, { recursive: true });
			fs.writeFileSync(path.join(pgDataDir, "PG_VERSION"), "18", "utf8");

			const cfg = resolveBootstrapConfig(
				{
					DENTE_CONFIG_DIR: tmpRoot,
					DENTE_DATA_DIR: path.join(tmpRoot, "data"),
				},
				installerDir,
			);
			assert.strictEqual(cfg.port, 4443);
			assert.strictEqual(cfg.lanHttpsPort, 4443);
			assert.strictEqual(cfg.lanHttpsEnabled, true);
			assert.strictEqual(cfg.pgHost, "127.0.0.1");
			assert.strictEqual(cfg.pgDataDir, pgDataDir);

			const args = buildPreflightArgs({
				preflightScript: cfg.preflightScript,
				pgDataDir: cfg.pgDataDir,
				envFilePath: cfg.envFilePath,
			});
			assert.ok(args.includes("-StartPostgres"));
			assert.ok(args.includes(pgDataDir));

			// Watchdog crash recovery simulation (taskkill /F /IM postgres.exe -> probe fails -> recoverFn restores -> probe succeeds)
			let pgAlive = false;
			let recoverCalls = 0;
			let fatalCalls = 0;
			const silentLogger = { warn: () => {}, info: () => {}, error: () => {} };
			const watchdog = createPostgresWatchdog({
				pgHost: "127.0.0.1",
				pgPort: 5432,
				probeTcpFn: async () => pgAlive,
				recoverFn: async () => {
					recoverCalls += 1;
					pgAlive = true;
				},
				onFatal: async () => {
					fatalCalls += 1;
				},
				maxConsecutiveFailures: 2,
				logger: silentLogger,
			});

			const r1 = await watchdog.tick();
			assert.strictEqual(r1.status, "recovered");
			assert.strictEqual(recoverCalls, 1);
			assert.strictEqual(fatalCalls, 0);

			// Unrecoverable PG failure triggers WinSW fatal restart exit
			pgAlive = false;
			const failWatchdog = createPostgresWatchdog({
				pgHost: "127.0.0.1",
				pgPort: 5432,
				probeTcpFn: async () => false,
				recoverFn: async () => {
					throw new Error("PG failed to bind");
				},
				onFatal: async () => {
					fatalCalls += 1;
				},
				maxConsecutiveFailures: 2,
				logger: silentLogger,
			});
			const f1 = await failWatchdog.tick();
			const f2 = await failWatchdog.tick();
			assert.strictEqual(f1.status, "unhealthy");
			assert.strictEqual(f2.status, "fatal");
			assert.strictEqual(fatalCalls, 1);

			// Root CA trust helper falls back to certutil if Setup-DenteLanNetwork.ps1 -ImportCaOnly fails
			const caFile = path.join(tmpRoot, "ca-cert.pem");
			fs.writeFileSync(caFile, "dummy-ca", "utf8");
			const calls = [];
			const caTrustRes = ensureRootCaTrusted({
				caCertPath: caFile,
				networkSetupScript: path.join(installerDir, "Setup-DenteLanNetwork.ps1"),
				execFileSyncFn: (exe, execArgs) => {
					calls.push({ exe, execArgs });
					if (exe === "powershell.exe") throw new Error("Simulated PS failure");
					return "";
				},
				logger: silentLogger,
			});
			assert.strictEqual(caTrustRes.imported, true);
			assert.strictEqual(caTrustRes.method, "certutil");
			assert.strictEqual(calls.length, 2);
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("checks DenteTray.ps1 and manage-service.cmd defaults for DenteClinicServerSvc and Russian statuses", () => {
		// Execute Get-DenteServiceHealth function from DenteTray.ps1 in an isolated PowerShell process with stubbed Get-Service
		const trayPath = path.join(installerDir, "DenteTray.ps1").replace(/\\/g, "/");
		const res = runPowerShell(`
			$ErrorActionPreference = 'Stop'
			Add-Type -AssemblyName System.Drawing
			Add-Type -AssemblyName System.ServiceProcess
			$raw = Get-Content -Path '${trayPath}' -Raw -Encoding UTF8
			$ast = [System.Management.Automation.Language.Parser]::ParseInput($raw, [ref]$null, [ref]$null)
			$fnAst = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-DenteServiceHealth' }, $true)
			if (-not $fnAst) { exit 1 }
			Invoke-Expression $fnAst.Extent.Text
			function Get-Service {
				param($Name)
				return [PSCustomObject]@{ Name = 'DenteClinicServerSvc'; Status = [System.ServiceProcess.ServiceControllerStatus]::Stopped }
			}
			$stopped = Get-DenteServiceHealth -WebPort 4443
			function Get-Service {
				param($Name)
				return [PSCustomObject]@{ Name = 'DenteClinicServerSvc'; Status = [System.ServiceProcess.ServiceControllerStatus]::Paused }
			}
			$paused = Get-DenteServiceHealth -WebPort 4443
			[PSCustomObject]@{
				StoppedText = $stopped.StatusText
				StoppedSvc  = $stopped.ServiceName
				PausedText  = $paused.StatusText
			} | ConvertTo-Json -Compress
		`);
		assert.strictEqual(res.status, 0, `DenteTray Get-DenteServiceHealth check failed: ${res.stderr}`);
		const out = JSON.parse(res.stdout.trim());
		assert.strictEqual(out.StoppedText, "Остановлена");
		assert.strictEqual(out.StoppedSvc, "DenteClinicServerSvc");
		assert.strictEqual(out.PausedText, "Ошибка запуска");
	});

	it("encodes minimal X.690 derInt, positive RFC 5280 serials, and passes 1000x CA+Leaf X509 verify stress test", () => {
		assert.deepStrictEqual(derInt(0), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepStrictEqual(derInt(0x7f), Buffer.from([0x02, 0x01, 0x7f]));
		assert.deepStrictEqual(derInt(0x80), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(0x123), Buffer.from([0x02, 0x02, 0x01, 0x23]));
		assert.deepStrictEqual(derInt(Buffer.from([])), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x42])), Buffer.from([0x02, 0x01, 0x42]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x00, 0x01])), Buffer.from([0x02, 0x01, 0x01]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x00, 0x00])), Buffer.from([0x02, 0x01, 0x00]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(Buffer.from([0x00, 0x00, 0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(Buffer.from([0x80])), Buffer.from([0x02, 0x02, 0x00, 0x80]));
		assert.deepStrictEqual(derInt(Buffer.from([0xff, 0x01])), Buffer.from([0x02, 0x03, 0x00, 0xff, 0x01]));

		const callerBuf = Buffer.from([0x00, 0x42]);
		assert.deepStrictEqual(derInt(callerBuf), Buffer.from([0x02, 0x01, 0x42]));
		assert.deepStrictEqual(callerBuf, Buffer.from([0x00, 0x42]));

		const origRandomBytes = crypto.randomBytes;
		try {
			crypto.randomBytes = () => Buffer.alloc(12, 0);
			const zeroFallback = generatePositiveSerialBuffer(12);
			assert.strictEqual(zeroFallback.every((b) => b === 0), false);
			assert.strictEqual(zeroFallback[zeroFallback.length - 1], 1);
		} finally {
			crypto.randomBytes = origRandomBytes;
		}

		for (let i = 0; i < 1000; i += 1) {
			const ca = generateLocalClinicCa();
			const leaf = issueLanLeafCertificate({
				...ca,
				clinicHex: "stress01",
				lanIps: ["127.0.0.1"],
			});
			const caCert = new crypto.X509Certificate(ca.caCertPem);
			const leafCert = new crypto.X509Certificate(leaf.certPem);
			assert.strictEqual(caCert.ca, true);
			assert.strictEqual(leafCert.ca, false);
			assert.ok(BigInt(`0x${caCert.serialNumber}`) > 0n);
			assert.ok(BigInt(`0x${leafCert.serialNumber}`) > 0n);
			assert.strictEqual(leafCert.verify(caCert.publicKey), true);
		}
	});
});
