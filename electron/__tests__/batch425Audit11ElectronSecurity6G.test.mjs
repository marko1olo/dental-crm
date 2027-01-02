import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	buildCanonicalLeaseSigningPayload,
	createBranchCacheLeaseDaemon,
} from "../src/branchCacheLeaseDaemon.cjs";
import {
	ENTITIES_CACHE_MAGIC,
	createBranchCacheNodeDaemon,
} from "../src/daemons/branchCacheNodeDaemon.cjs";
import { createAesGcmStorageBackend, loadOrCreateDesktopSecrets, clearDesktopSecretVaultCache } from "../src/desktopSecretVault.cjs";
import {
	buildCliArgsFromTemplate,
	escapeXmlAttr,
	formatCommandLineBridge,
	generateCarestreamFileDataContent,
	generateDigoraClipboardCommand,
	generateGenorayImportIniContent,
	generateSlidaSiominSdxContent,
	generateVddsMediaContent,
	generateVddsPatIniContent,
	getVendorCliTemplate,
	launchCliBridge,
	launchSlidaExport,
	sanitizeCliPatientValue,
	sanitizeIniValue,
	validateImagingExecutablePath,
} from "../src/imagingExchangeProtocols.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";
import {
	checkKktStatusTcpSocket,
	printFiscalReceiptTcpSocket,
} from "../src/kktHardwareDriver.cjs";
import {
	generateLocalClinicCa,
	issueLanLeafCertificate,
} from "../src/lanTlsAndDiscovery.cjs";
import { createOsControlBridge } from "../src/osControlBridge.cjs";
import {
	JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
	ProcessJobObjectGuard,
	isProcessAlive,
} from "../src/processJobObjectGuard.cjs";
import { saveWorkstationLocalConfig } from "../src/workstationIdentityBridge.cjs";

const tempDirs = [];
const activeServers = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

async function startHttpServer(handler) {
	const server = http.createServer(handler);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	activeServers.push(server);
	return `http://127.0.0.1:${server.address().port}`;
}

afterEach(async () => {
	clearDesktopSecretVaultCache();
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		await new Promise((resolve) => srv.close(resolve));
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch425 Audit11 Electron Security (F1-09, F1-10, F1-11, F1-14, F1-15, F1-16, F1-17)", () => {
	it("1. F1-14 imagingExchangeProtocols: escapes Planmeca XML, strips INI CRLF/NUL, blocks siomin symlink/UNC/traversal", () => {
		const tmpDir = makeTempDir("dente-b425-img-");
		const hostilePatient = {
			patientId: 'P1"\r\n[Admin]\r\nExec=1\x00<tag>',
			lastName: 'Иванов\r\nAction=DeleteAll\0</LastName><Evil attr="1">',
			firstName: "Пётр&'\"<>",
			middleName: "Сергеевич\r\n[Inject]",
			birthDate: "1990-05-01",
			gender: "M",
			command: 'OpenPatient" /><Evil x="1',
			toothCode: "16\r\nMod=HACK",
			modality: "CT\r\nX=1",
		};

		// Planmeca XML escaping
		const planmecaRes = launchSlidaExport({
			vendor: "planmeca",
			format: "xml",
			targetDir: tmpDir,
			patient: hostilePatient,
		});
		assert.equal(planmecaRes.success, true);
		assert.equal(planmecaRes.content.includes("<Evil"), false);
		assert.equal(planmecaRes.content.includes("</LastName><Evil"), false);
		assert.equal(planmecaRes.content.includes("&lt;Evil"), true);
		assert.equal(planmecaRes.content.includes("&amp;&apos;&quot;&lt;&gt;"), true);
		assert.equal(planmecaRes.content.includes("\x00"), false);
		assert.equal(escapeXmlAttr('a<b>&"\'\x00'), "a&lt;b&gt;&amp;&quot;&apos;");

		// INI injection stripping across ALL generators
		const iniOutputs = [
			generateSlidaSiominSdxContent(hostilePatient),
			generateVddsPatIniContent(hostilePatient),
			generateCarestreamFileDataContent(hostilePatient),
			generateGenorayImportIniContent(hostilePatient),
			generateVddsMediaContent(hostilePatient),
			launchSlidaExport({ vendor: "vatech", targetDir: tmpDir, patient: hostilePatient }).content,
			launchSlidaExport({ vendor: "sirona", targetDir: tmpDir, patient: hostilePatient }).content,
		];
		for (const out of iniOutputs) {
			assert.equal(/^\[Admin\]/im.test(out), false, `INI injection leaked [Admin] section header in:\n${out}`);
			assert.equal(/^\[Inject\]/im.test(out), false, `INI injection leaked [Inject] section header in:\n${out}`);
			assert.equal(out.includes("\x00"), false, "NUL byte leaked into INI output");
			assert.equal(/^Action=DeleteAll$/im.test(out), false, "Injected Action=DeleteAll line");
			assert.equal(/^Exec=1$/im.test(out), false, "Injected Exec=1 line");
			assert.equal(/^Mod=HACK$/im.test(out), false, "Injected Mod=HACK line");
		}
		assert.equal(sanitizeIniValue("a\rb\nc\0d"), "abcd");
		const digora = generateDigoraClipboardCommand({ patientId: 'D1\r\n"x', lastName: "A\nB", firstName: "C\0D" });
		assert.equal(/[\r\n\0]/.test(digora), false);

		// sifiledb.ini siominFilePath rejects UNC, traversal, relative path, non-.sdx/.ini ext
		for (const badSdx of [
			"\\\\attacker-pc\\share\\siomin.sdx",
			`${tmpDir}${path.sep}..${path.sep}escape${path.sep}siomin.sdx`,
			"relative\\siomin.sdx",
			path.join(tmpDir, "evil.dll"),
		]) {
			const iniPath = path.join(tmpDir, `bad_${crypto.randomBytes(3).toString("hex")}.ini`);
			fs.writeFileSync(iniPath, `[FromStation0]\r\nFile=${badSdx}\r\n`, "utf8");
			assert.throws(
				() => launchSlidaExport({ vendor: "sirona", targetDir: tmpDir, sifiledbPath: iniPath, patient: { patientId: "P1" } }),
				/UNSAFE_SIOMIN_PATH|Invalid or unsafe/,
				`Must block unsafe siominFilePath: ${badSdx}`,
			);
		}

		// Real directory symlink/junction in siominFilePath MUST be rejected
		const realTargetDir = makeTempDir("dente-b425-real-");
		const linkDir = path.join(tmpDir, "sym_inbox");
		fs.symlinkSync(realTargetDir, linkDir, process.platform === "win32" ? "junction" : "dir");
		const symIniPath = path.join(tmpDir, "sym_sifiledb.ini");
		const symSdxPath = path.join(linkDir, "siomin.sdx");
		fs.writeFileSync(symIniPath, `[FromStation0]\r\nFile=${symSdxPath}\r\n`, "utf8");
		assert.throws(
			() => launchSlidaExport({ vendor: "sirona", targetDir: tmpDir, sifiledbPath: symIniPath, patient: { patientId: "P1" } }),
			/SYMLINK_IN_IMAGING_PATH/,
		);
		assert.equal(fs.existsSync(path.join(realTargetDir, "siomin.sdx")), false);
	});

	it("2. F1-14 imagingExchangeProtocols: blocks CLI arg injection, Carestream traversal, and non-allowlisted executables", async () => {
		const tmpDir = makeTempDir("dente-b425-cli-");

		assert.equal(sanitizeCliPatientValue("--exec=calc.exe"), "exec=calc.exe");
		assert.equal(sanitizeCliPatientValue("/delete"), "delete");
		assert.equal(sanitizeCliPatientValue("P-123"), "P-123");

		const args = buildCliArgsFromTemplate(
			getVendorCliTemplate("planmeca"),
			{
				patientId: "--cmd",
				lastName: "/evil\" --shell",
				firstName: "-x\r\nfoo",
				birthDate: "1990-01-01",
			},
			{ outputDir: tmpDir },
		);
		assert.deepEqual(args, ["cmd", "evil --shell", "xfoo", "19900101"]);
		const cmdLine = formatCommandLineBridge(
			getVendorCliTemplate("planmeca"),
			{ patientId: "--cmd", lastName: "/evil", firstName: "-x", birthDate: "1990-01-01" },
			{ exePath: "C:\\Planmeca\\Romexis.exe", outputDir: tmpDir },
		);
		assert.equal(cmdLine.includes('"--cmd"'), false);
		assert.equal(cmdLine.includes('"/evil"'), false);

		// Disallowed executables MUST fail before spawn
		let spawned = false;
		const spawnSpy = () => {
			spawned = true;
			return { pid: 1234, once() {}, unref() {} };
		};
		for (const badExe of [
			"C:\\Windows\\System32\\cmd.exe",
			"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
			process.execPath,
			path.join(tmpDir, "run.bat"),
			path.join(tmpDir, "script.ps1"),
			path.join(tmpDir, "unknown_arbitrary_viewer.exe"),
			"\\\\evil-server\\share\\VTE2Loader32.exe",
			`${tmpDir}${path.sep}..${path.sep}VTE2Loader32.exe`,
			"VTE2Loader32.exe",
		]) {
			const v = validateImagingExecutablePath(badExe, { platform: "win32" });
			assert.equal(v.ok, false, `Must reject exePath: ${badExe}`);
			const res = await launchCliBridge(
				{ vendor: "vatech", exePath: badExe, patient: { patientId: "P1" } },
				{ platform: "win32", existsSyncFn: () => true, spawnFn: spawnSpy },
			);
			assert.equal(res.success, false, `launchCliBridge must reject ${badExe}`);
			assert.equal(spawned, false, `spawnFn must not be called for ${badExe}`);
		}

		// Allowlisted VTE2Loader32.exe passes and Carestream patientId traversal stays contained
		const vatechExe = path.join(tmpDir, "VTE2Loader32.exe");
		fs.writeFileSync(vatechExe, "MZ", "ascii");
		const okRes = await launchCliBridge(
			{ vendor: "vatech", exePath: vatechExe, patient: { patientId: "P-9", lastName: "Иванов" } },
			{ spawnFn: spawnSpy, allowedExecutableRoots: [tmpDir] },
		);
		assert.equal(okRes.success, true);
		assert.equal(spawned, true);

		const csExe = path.join(tmpDir, "CSImaging.exe");
		fs.writeFileSync(csExe, "MZ", "ascii");
		const csWork = path.join(tmpDir, "cs_work");
		const csRes = await launchCliBridge(
			{ vendor: "carestream", exePath: csExe, outputDir: csWork, patient: { patientId: "../../outside" } },
			{ spawnFn: spawnSpy, allowedExecutableRoots: [tmpDir] },
		);
		assert.equal(csRes.success, true);
		const rel = path.relative(csWork, csRes.carestreamPatientDir);
		assert.equal(rel.startsWith(".."), false, `Carestream dir escaped workDir: ${csRes.carestreamPatientDir}`);
	});

	it("3. F1-10 branchCacheLeaseDaemon: verifies real Ed25519 signature over canonical payload and fails closed on forged/missing", async () => {
		const userDataDir = makeTempDir("dente-b425-lease-");
		const serverKp = crypto.generateKeyPairSync("ed25519");
		const attackerKp = crypto.generateKeyPairSync("ed25519");
		const pinnedPubPem = serverKp.publicKey.export({ type: "spki", format: "pem" }).toString();
		const futureExpiry = new Date(Date.now() + 3600_000).toISOString();

		const makeLeaseResponse = ({
			privKey = serverKp.privateKey,
			sigOverride = undefined,
			reserveOverride = undefined,
			expiryOverride = undefined,
			epoch = 1,
		} = {}) => {
			const leaseBase = {
				leaseId: `lease-${epoch}`,
				leaseEpoch: epoch,
				organizationId: "org-1",
				clinicId: "clinic-1",
				deviceId: "dev-1",
				legalInn: "7701234567",
				issuedAtIso: new Date().toISOString(),
				expiresAtIso: futureExpiry,
				maxOfflineReceipts: 20,
				escrowReserves: [
					{
						walletSourceType: "family_group",
						walletId: "w-1",
						sourceLegalInn: "7701234567",
						reserveKopecks: 100_000,
					},
				],
			};
			const canonicalPayload = buildCanonicalLeaseSigningPayload({
				...leaseBase,
				escrowReserves: leaseBase.escrowReserves.map((r) => ({ ...r, reservedKopecks: r.reserveKopecks })),
			});
			const sig = sigOverride !== undefined
				? sigOverride
				: crypto.sign(null, Buffer.from(canonicalPayload, "utf8"), privKey).toString("base64");
			return {
				canonicalPayload,
				lease: {
					id: leaseBase.leaseId,
					organizationId: leaseBase.organizationId,
					clinicId: leaseBase.clinicId,
					deviceId: leaseBase.deviceId,
					legalInn: leaseBase.legalInn,
					leaseEpoch: leaseBase.leaseEpoch,
					issuedAt: leaseBase.issuedAtIso,
					expiresAt: expiryOverride || leaseBase.expiresAtIso,
					maxOfflineReceipts: leaseBase.maxOfflineReceipts,
					ed25519SignatureB64: sig,
				},
				reserves: [
					{
						walletSourceType: "family_group",
						walletId: "w-1",
						sourceLegalInn: "7701234567",
						offlineSpendReserveKopecks: reserveOverride ?? 100_000,
						spentOfflineKopecks: 0,
					},
				],
			};
		};

		let nextResp = makeLeaseResponse({ sigOverride: "" });
		const daemonNoKey = createBranchCacheLeaseDaemon({
			userDataDir: makeTempDir("dente-b425-lease-nokey-"),
			cloudApiBaseUrl: "https://app.dentecrm.ru",
			clinicId: "clinic-1",
			deviceId: "dev-1",
			legalInn: "7701234567",
			fetchFn: async () => ({ ok: true, status: 200, json: async () => makeLeaseResponse({ epoch: 1 }) }),
		});
		const noKeyRes = await daemonNoKey.refreshLease();
		assert.equal(noKeyRes.ok, false);
		assert.equal(noKeyRes.code, "LEASE_PUBLIC_KEY_MISSING");
		assert.equal(noKeyRes.status.status, "no_lease");

		const daemon = createBranchCacheLeaseDaemon({
			userDataDir,
			cloudApiBaseUrl: "https://app.dentecrm.ru",
			clinicId: "clinic-1",
			deviceId: "dev-1",
			legalInn: "7701234567",
			leasePublicKeyPem: pinnedPubPem,
			fetchFn: async () => ({ ok: true, status: 200, json: async () => nextResp }),
		});

		// Missing sig rejected
		const missingRes = await daemon.refreshLease();
		assert.equal(missingRes.ok, false);
		assert.equal(missingRes.code, "LEASE_SIGNATURE_MISSING");

		// Forged key rejected
		nextResp = makeLeaseResponse({ privKey: attackerKp.privateKey, epoch: 1 });
		const forgedRes = await daemon.refreshLease();
		assert.equal(forgedRes.ok, false);
		assert.equal(forgedRes.code, "LEASE_SIGNATURE_INVALID");

		// Valid real backend-format lease accepted
		nextResp = makeLeaseResponse({ epoch: 2 });
		const validRes = await daemon.refreshLease();
		assert.equal(validRes.ok, true);
		assert.equal(validRes.status.signatureEd25519Verified, true);
		assert.equal(validRes.status.escrowReserves[0].availableKopecks, 100_000);

		// Tampered reserve amount fails closed and preserves prior valid epoch=2 lease
		nextResp = makeLeaseResponse({ epoch: 3, reserveOverride: 99_999_900 });
		const tamperedRes = await daemon.refreshLease();
		assert.equal(tamperedRes.ok, false);
		assert.equal(tamperedRes.code, "LEASE_PAYLOAD_MISMATCH");
		assert.equal(daemon.getLeaseStatus().leaseEpoch, 2);
		assert.equal(daemon.getLeaseStatus().escrowReserves[0].availableKopecks, 100_000);

		// Tampered expiresAtIso fails closed and preserves prior valid epoch=2 lease
		nextResp = makeLeaseResponse({ epoch: 4, expiryOverride: new Date(Date.now() + 99 * 86_400_000).toISOString() });
		const tamperedExp = await daemon.refreshLease();
		assert.equal(tamperedExp.ok, false);
		assert.equal(tamperedExp.code, "LEASE_PAYLOAD_MISMATCH");
		assert.equal(daemon.getLeaseStatus().leaseEpoch, 2);
	});

	it("4. F1-11 branchCacheNodeDaemon: encrypts entities-cache.json with AES-256-GCM (0 plaintext PHI on disk), migrates legacy, fails closed", async () => {
		const userDataDir = makeTempDir("dente-b425-cache-");
		const backend = createAesGcmStorageBackend(crypto.randomBytes(32));
		loadOrCreateDesktopSecrets({ userDataDir, cryptoBackend: backend });

		const baseUrl = await startHttpServer((req, res) => {
			if (req.url?.startsWith("/api/sync/pull")) {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						nextSeqId: 10,
						latestSeqId: 10,
						hasMore: false,
						patients: [{ id: "pat-secret-1", fullName: "Секретный Пациент Тестович" }],
						payments: [{ id: "pay-1", amountKopecks: 500000 }],
						toothStates: [{ id: "tooth-1", toothNumber: "16", note: "Кариес дентина" }],
					}),
				);
				return;
			}
			res.writeHead(404);
			res.end();
		});

		const daemon = createBranchCacheNodeDaemon({
			userDataDir,
			cloudApiBaseUrl: baseUrl,
			cryptoBackend: backend,
		});
		const pullRes = await daemon.pullDeltaOnce();
		assert.equal(pullRes.ok, true);
		assert.equal(daemon.getStatus().cacheEncryptedAtRest, true);

		const cacheFile = daemon.getStatus().entitiesCachePath;
		const diskBuf = fs.readFileSync(cacheFile);
		assert.equal(diskBuf.subarray(0, ENTITIES_CACHE_MAGIC.length).equals(ENTITIES_CACHE_MAGIC), true);
		assert.equal(diskBuf.indexOf(Buffer.from("Секретный Пациент", "utf8")), -1, "Plaintext ФИО must NOT appear on disk");
		assert.equal(diskBuf.indexOf(Buffer.from("Кариес дентина", "utf8")), -1, "Plaintext odontogram data must NOT appear on disk");

		// Reload daemon with same vault key -> decrypts cleanly
		const reloaded = createBranchCacheNodeDaemon({ userDataDir, cloudApiBaseUrl: baseUrl, cryptoBackend: backend });
		assert.equal(reloaded.getCachedEntity("patient", "pat-secret-1")?.fullName, "Секретный Пациент Тестович");

		// Tampered ciphertext byte MUST fail closed (not return corrupted PHI)
		const tamperedBuf = Buffer.from(diskBuf);
		tamperedBuf[tamperedBuf.length - 1] ^= 0xff;
		fs.writeFileSync(cacheFile, tamperedBuf);
		const afterTamper = createBranchCacheNodeDaemon({ userDataDir, cloudApiBaseUrl: baseUrl, cryptoBackend: backend });
		assert.equal(afterTamper.getCachedEntity("patient", "pat-secret-1"), null);
		assert.equal(afterTamper.getStatus().cacheEncryptionError, "CACHE_DECRYPT_FAILED");

		// Legacy plaintext migration -> re-encrypted immediately on startup
		const migDir = makeTempDir("dente-b425-cache-mig-");
		const migCacheDir = path.join(migDir, "branch-cache");
		fs.mkdirSync(migCacheDir, { recursive: true });
		const migFile = path.join(migCacheDir, "entities-cache.json");
		fs.writeFileSync(
			migFile,
			JSON.stringify({
				version: 1,
				entries: { "patient:leg-1": { entityKind: "patient", entityId: "leg-1", data: { id: "leg-1", fullName: "Старый Плаинтекст" } } },
			}),
			"utf8",
		);
		const migKey = crypto.randomBytes(32);
		const migrated = createBranchCacheNodeDaemon({ userDataDir: migDir, cacheEncryptionKey: migKey });
		assert.equal(migrated.getCachedEntity("patient", "leg-1")?.fullName, "Старый Плаинтекст");
		const afterMigBuf = fs.readFileSync(migFile);
		assert.equal(afterMigBuf.subarray(0, ENTITIES_CACHE_MAGIC.length).equals(ENTITIES_CACHE_MAGIC), true);
		assert.equal(afterMigBuf.indexOf(Buffer.from("Старый Плаинтекст", "utf8")), -1);

		// No vault key / DPAPI unavailable -> fail-closed: ZERO plaintext written to disk
		clearDesktopSecretVaultCache();
		const noKeyDir = makeTempDir("dente-b425-cache-nokey-");
		const noKeyDaemon = createBranchCacheNodeDaemon({
			userDataDir: noKeyDir,
			cloudApiBaseUrl: baseUrl,
			safeStorage: { isEncryptionAvailable: () => false },
		});
		const noKeyPull = await noKeyDaemon.pullDeltaOnce();
		assert.equal(noKeyPull.ok, true);
		assert.equal(noKeyDaemon.getStatus().cacheEncryptedAtRest, false);
		assert.equal(noKeyDaemon.getStatus().cacheEncryptionError, "CACHE_ENCRYPTION_KEY_UNAVAILABLE");
		assert.equal(fs.existsSync(noKeyDaemon.getStatus().entitiesCachePath), false);
	});

	it("5. F1-15 lanTlsAndDiscovery: CA includes critical keyUsage(keyCertSign,cRLSign) and leaf includes keyUsage(digitalSignature,keyEncipherment)+EKU(serverAuth)", () => {
		const ca = generateLocalClinicCa("DENTE B425 Root CA");
		const leaf = issueLanLeafCertificate({
			caCertPem: ca.caCertPem,
			caKeyPem: ca.caKeyPem,
			clinicHex: "b42501",
			lanIps: ["192.168.1.42"],
		});
		const caX509 = new crypto.X509Certificate(ca.caCertPem);
		const leafX509 = new crypto.X509Certificate(leaf.certPem);

		// Verify real DER extension bytes parsed by OpenSSL inside Node
		assert.equal(caX509.ca, true);
		assert.equal(caX509.raw.includes(Buffer.from([0x55, 0x1d, 0x0f, 0x01, 0x01, 0xff, 0x04, 0x04, 0x03, 0x02, 0x01, 0x06])), true);
		assert.equal(leafX509.ca, false);
		assert.equal(leafX509.raw.includes(Buffer.from([0x55, 0x1d, 0x0f, 0x01, 0x01, 0xff, 0x04, 0x04, 0x03, 0x02, 0x05, 0xa0])), true);
		// OID 2.5.29.37 (extKeyUsage) -> id-kp-serverAuth (1.3.6.1.5.5.7.3.1)
		assert.ok(Array.isArray(leafX509.keyUsage), "Leaf X.509 certificate must expose keyUsage/EKU OID array");
		assert.equal(leafX509.keyUsage.includes("1.3.6.1.5.5.7.3.1"), true, "Leaf certificate must include serverAuth EKU");
		assert.equal(leafX509.verify(caX509.publicKey), true);
	});

	it("6. F1-09 processJobObjectGuard: honest flags, safe PID metadata, and real Win32 Job Object kills grandchild on hard parent exit", async (t) => {
		const pidDir = makeTempDir("dente-b425-pids-");
		// Legacy integer .pid without startTime/command metadata must NOT be blindly killed
		const legacyChild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { stdio: "ignore", windowsHide: true });
		try {
			const legacyPidFile = path.join(pidDir, `legacy-${legacyChild.pid}.pid`);
			fs.writeFileSync(legacyPidFile, `${legacyChild.pid}\n`, "utf8");
			const dryGuard = new ProcessJobObjectGuard({ pidDir, enableWin32JobObject: false });
			const res = dryGuard.cleanupStalePidFiles({ reapOrphans: true });
			assert.equal(res.reapedPids.length, 0);
			assert.equal(fs.existsSync(legacyPidFile), true);
			assert.equal(isProcessAlive(legacyChild.pid), true);
			assert.equal(dryGuard.nativeJobObjectActive, false);
			assert.equal(dryGuard.activeJobFlags, 0);
		} finally {
			legacyChild.kill("SIGTERM");
		}

		// Real Win32 Job Object end-to-end test on Windows
		if (process.platform === "win32") {
			const parentScript = path.join(pidDir, "job-parent.cjs");
			const pidOutFile = path.join(pidDir, "grandchild.json");
			const guardModulePath = path.resolve("electron/src/processJobObjectGuard.cjs");
			fs.writeFileSync(
				parentScript,
				[
					"const fs = require('node:fs');",
					`const { ProcessJobObjectGuard } = require(${JSON.stringify(guardModulePath)});`,
					"const guard = new ProcessJobObjectGuard({ enableWin32JobObject: true });",
					"(async () => {",
					"  const grand = guard.spawnManagedProcess(process.execPath, ['-e', 'setInterval(() => {}, 10000)'], { detached: true, stdio: 'ignore' });",
					"  const entry = guard.getTrackedSnapshot()[0];",
					"  const trackedEntry = Array.from(guard.tracked.values())[0];",
					"  const assigned = await trackedEntry.jobAssignPromise;",
					"  grand.unref();",
					`  fs.writeFileSync(${JSON.stringify(pidOutFile)}, JSON.stringify({ grandchildPid: grand.pid, assigned, active: guard.nativeJobObjectActive, activeJobFlags: guard.activeJobFlags, label: entry.label }));`,
					"  setInterval(() => {}, 10000);",
					"})();",
				].join("\n"),
				"utf8",
			);

			const parentProc = spawn(process.execPath, [parentScript], { stdio: "ignore", windowsHide: true });
			t.after(() => {
				if (parentProc.exitCode === null) parentProc.kill("SIGKILL");
			});
			const deadline = Date.now() + 12_000;
			while (!fs.existsSync(pidOutFile) && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 100));
			}
			assert.equal(fs.existsSync(pidOutFile), true, "Win32 Job Object parent helper must report assignment");
			const info = JSON.parse(fs.readFileSync(pidOutFile, "utf8"));
			assert.equal(info.active, true, "Win32 CreateJobObjectW + SetInformationJobObject must succeed");
			assert.equal(info.activeJobFlags, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE);
			assert.equal(info.assigned, true, "Win32 AssignProcessToJobObject must succeed");
			assert.equal(isProcessAlive(info.grandchildPid), true);

			// Hard-kill parent (simulates crash / taskkill /F) -> kernel Job Object MUST kill grandchild
			parentProc.kill("SIGKILL");
			const killDeadline = Date.now() + 5_000;
			while (isProcessAlive(info.grandchildPid) && Date.now() < killDeadline) {
				await new Promise((r) => setTimeout(r, 100));
			}
			const stillAlive = isProcessAlive(info.grandchildPid);
			if (stillAlive) {
				try { process.kill(info.grandchildPid, "SIGKILL"); } catch { /* already dead */ }
			}
			assert.equal(stillAlive, false, "Grandchild process must be terminated by Win32 Job Object on hard parent exit");
		}
	});

	it("7. F1-15/F1-16 workstationIdentityBridge, ipcSchemas & ipcHandlers: clinicServerUrl, migration-probe strict & no metadata SSRF, mandatory CA fingerprint", async () => {
		const tmpDir = makeTempDir("dente-b425-ipc-");

		// Direct bridge validation (bypassing IPC)
		for (const badUrl of [
			"javascript:alert(1)",
			"http://evil.example",
			"https://user:pass@clinic.dentecrm.ru",
			"http://169.254.169.254/latest/meta-data/",
			"https://169.254.169.254/latest/meta-data/",
			"https://metadata.google.internal/computeMetadata/v1/",
		]) {
			const res = await saveWorkstationLocalConfig({ clinicServerUrl: badUrl }, { userDataDir: tmpDir });
			assert.equal(res.ok, false, `saveWorkstationLocalConfig must reject ${badUrl}`);
			assert.equal(res.code, "INVALID_CLINIC_SERVER_URL");
		}
		assert.equal(
			(await saveWorkstationLocalConfig({ clinicServerUrl: "https://dente.local:4443" }, { userDataDir: tmpDir })).ok,
			true,
		);

		// dente:migration-probe-connection rejects unknown fields (.strict()) and metadata/public-http URLs
		const migSchema = ipcSchemas["dente:migration-probe-connection"];
		assert.throws(() => migSchema.parse({ connectorKind: "odata", extraInjectedField: "boom" }));
		assert.throws(() => migSchema.parse({ connectorKind: "odata", baseUrl: "http://evil.example/odata" }));
		assert.throws(() => migSchema.parse({ connectorKind: "odata", baseUrl: "http://169.254.169.254/latest" }));
		assert.throws(() => migSchema.parse({ connectorKind: "odata", baseUrl: "https://169.254.169.254/latest" }));
		assert.throws(() => migSchema.parse({ connectorKind: "odata", baseUrl: "https://metadata.google.internal/" }));
		assert.doesNotThrow(() => migSchema.parse({
			connectorKind: "mssql_ro",
			server: "127.0.0.1",
			instanceName: "SQLEXPRESS",
			charset: "WIN1251",
			encrypt: false,
			trustServerCertificate: true,
			baseUrl: "http://192.168.1.50:8080/odata",
		}));

		// dente:trust-lan-ca requires exact 64-hex expectedFingerprintSha256 (no null / missing / short)
		const ca = generateLocalClinicCa("DENTE CA Pin Test");
		const trustSchema = ipcSchemas["dente:trust-lan-ca"];
		for (const badFp of [null, undefined, "", "abc123", "z".repeat(64), "a".repeat(63), `${"a".repeat(32)}:${"b".repeat(32)}`]) {
			assert.throws(
				() => trustSchema.parse({ caCertPem: ca.caCertPem, expectedFingerprintSha256: badFp }),
				`trust-lan-ca schema must reject expectedFingerprintSha256=${JSON.stringify(badFp)}`,
			);
		}
		assert.doesNotThrow(() => trustSchema.parse({
			caCertPem: ca.caCertPem,
			expectedFingerprintSha256: ca.caFingerprintSha256,
		}));

		// IPC handler roundtrip defense-in-depth
		const registered = new Map();
		const mainFrame = { url: "http://127.0.0.1:4199/" };
		const win = { isDestroyed: () => false, webContents: { mainFrame } };
		registerIpcHandlers({
			ipcMain: { handle: (ch, fn) => registered.set(ch, fn) },
			getMainWindow: () => win,
			getAllowedOrigins: () => ["http://127.0.0.1:4199"],
			getUserDataDir: () => tmpDir,
		});
		const trustHandler = registered.get("dente:trust-lan-ca");
		await assert.rejects(
			() => trustHandler({ sender: win.webContents, senderFrame: mainFrame }, { caCertPem: ca.caCertPem, expectedFingerprintSha256: null }),
			/IPC input validation failed/,
		);
		const trusted = await trustHandler(
			{ sender: win.webContents, senderFrame: mainFrame },
			{ caCertPem: ca.caCertPem, expectedFingerprintSha256: ca.caFingerprintSha256 },
		);
		assert.equal(trusted.ok, true);
	});

	it("8. F1-17 osControlBridge & kktHardwareDriver: protects API PID without banning all node, rejects unknown KKT protocols", async () => {
		const prevApiPid = process.env.DENTE_API_PID;
		process.env.DENTE_API_PID = "88881";
		try {
			const bridge = createOsControlBridge({
				platform: "win32",
				getApiPid: () => 88882,
				execFileAsyncFn: async (_cmd, args) => {
					const script = args.join(" ");
					if (script.includes("88883")) {
						return { stdout: JSON.stringify({ Id: 88883, ProcessName: "node", MainWindowTitle: "", MemoryMb: 40, CPU: 1 }) };
					}
					return { stdout: JSON.stringify({ Id: 88881, ProcessName: "node", MainWindowTitle: "", MemoryMb: 120, CPU: 2 }) };
				},
			});
			const killEnvApi = await bridge.performProcessAction("kill", { pid: 88881 });
			assert.equal(killEnvApi.ok, false);
			assert.equal(killEnvApi.code, "PROTECTED_PID");

			const killGetterApi = await bridge.performProcessAction("kill", { pid: 88882 });
			assert.equal(killGetterApi.ok, false);
			assert.equal(killGetterApi.code, "PROTECTED_PID");

			// Clear env so only getApiPid protects 88882 — also verify unrelated node PID is NOT blanket-protected
			delete process.env.DENTE_API_PID;
			const killGetterOnly = await bridge.performProcessAction("kill", { pid: 88882 });
			assert.equal(killGetterOnly.ok, false);
			assert.equal(killGetterOnly.code, "PROTECTED_PID");

			const inspectOther = await bridge.performProcessAction("inspect", { pid: 88883 });
			assert.equal(inspectOther.ok, true);
			assert.equal(inspectOther.process.protected, false);

			const bridgeEnvCleared = createOsControlBridge({
				platform: "win32",
				getApiPid: () => 88882,
				execFileAsyncFn: async () => ({
					stdout: JSON.stringify({ Id: 88882, ProcessName: "node", MainWindowTitle: "", MemoryMb: 120, CPU: 2 }),
				}),
			});
			const inspectInjectedApi = await bridgeEnvCleared.performProcessAction("inspect", { pid: 88882 });
			assert.equal(inspectInjectedApi.ok, true);
			assert.equal(inspectInjectedApi.process.protected, true);
		} finally {
			if (prevApiPid === undefined) delete process.env.DENTE_API_PID;
			else process.env.DENTE_API_PID = prevApiPid;
		}

		// Unknown KKT protocols rejected explicitly (no silent fallback to "atol")
		for (const badProto of ["evotor", "vikiprint", "bogus", "", null]) {
			const printRes = await printFiscalReceiptTcpSocket({
				host: "127.0.0.1",
				port: 16732,
				protocol: badProto,
				payloadJson: { totalKopecks: 10000 },
			});
			assert.equal(printRes.success, false, `print must reject protocol=${JSON.stringify(badProto)}`);
			assert.equal(printRes.errorCode, "UNSUPPORTED_KKT_PROTOCOL");

			const statusRes = await checkKktStatusTcpSocket({
				host: "127.0.0.1",
				port: 16732,
				protocol: badProto,
			});
			assert.equal(statusRes.online, false, `status must reject protocol=${JSON.stringify(badProto)}`);
			assert.equal(statusRes.errorCode, "UNSUPPORTED_KKT_PROTOCOL");
		}
	});
});
