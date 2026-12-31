import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	buildCanonicalLeaseSigningPayload,
	createBranchCacheLeaseDaemon,
} from "../src/branchCacheLeaseDaemon.cjs";
import {
	ensureEmbeddedBackendStarted,
	ensureManagedApiStarted,
	ensureManagedPostgresStarted,
	shouldRunEmbeddedBackend,
	stopManagedServices,
} from "../src/embeddedServerSupervisor.cjs";
import {
	ensureClinicLanTlsFiles,
	generateIosMobileConfigProfile,
	generateLocalClinicCa,
	isLeafCertificateExpiringSoon,
	issueLanLeafCertificate,
	loadTrustedLanCaCert,
	saveTrustedLanCaCert,
	verifyCertificateAgainstTrustedCa,
} from "../src/lanTlsAndDiscovery.cjs";
import desktopMain from "../main.cjs";
import {
	rediscoverRelocatedClinicServer,
	resolveConfiguredClinicServerUrl,
} from "../src/lanBeaconDesktopBridge.cjs";
import { ElectronResourceLeaseArbitrator } from "../src/resourceLeaseArbitrator.cjs";
import { resolveApiBaseUrl } from "../src/supervisorRuntimeHelpers.cjs";
import {
	checkFencingEpochConflict,
	createWarmStandbySyncDaemon,
} from "../src/warmStandbySyncDaemon.cjs";
import {
	getWorkstationIdentity,
	saveWorkstationLocalConfig,
} from "../src/workstationIdentityBridge.cjs";

const tempDirs = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	await stopManagedServices();
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("HYB-GAP-3 & HYB-GAP-4 — 4-Role Isolation, LAN HTTPS :4443, Warm Standby & Branch Lease Daemons", () => {
	it("1. Clean first boot signals needsTopologySetup:true and never silently starts PG18/API", async () => {
		const userDataDir = makeTempDir("dente-hyb-clean-");
		const identity = await getWorkstationIdentity({
			userDataDir,
			machineIdOverride: "CLEAN-BOOT-GUID-01",
			hostname: "NEW-CLINIC-PC",
			platform: "win32",
		});

		assert.equal(identity.nodeRole, null);
		assert.equal(identity.topologyConfigured, false);
		assert.equal(identity.needsTopologySetup, true);

		const decision = shouldRunEmbeddedBackend({
			argv: [],
			env: {},
			runtimeConfig: {},
			workstationConfig: identity,
		});
		assert.equal(decision.enabled, false);
		assert.equal(decision.reason, "needs_topology_setup");
		assert.equal(decision.needsTopologySetup, true);

		const status = await ensureEmbeddedBackendStarted({
			userDataDir,
			workstationConfig: identity,
			argv: [],
			env: {},
		});
		assert.equal(status.mode, "topology_setup_required");
		assert.equal(status.needsTopologySetup, true);
		assert.equal(status.pg.started, false);
		assert.equal(status.api.started, false);
	});

	it("2. Thin clients (client_workstation, cloud_saas, warm_standby) hard-block PG18/API and run only dente-hw-agent", async () => {
		for (const thinRole of ["client_workstation", "cloud_saas", "warm_standby"]) {
			const decision = shouldRunEmbeddedBackend({
				argv: [],
				env: {},
				runtimeConfig: {},
				nodeRole: thinRole,
			});
			assert.equal(decision.enabled, false, `Role ${thinRole} must never run embedded backend`);
			assert.equal(decision.reason, "thin_client_role_no_local_db");
			assert.equal(decision.runHwAgentOnly, true);

			const pgRes = await ensureManagedPostgresStarted({ nodeRole: thinRole, pgPort: 54999 });
			assert.equal(pgRes.started, false);
			assert.equal(pgRes.reason, "forbidden_for_thin_client_role");

			const apiRes = await ensureManagedApiStarted({ nodeRole: thinRole, apiBaseUrl: "http://127.0.0.1:49999" });
			assert.equal(apiRes.started, false);
			assert.equal(apiRes.reason, "forbidden_for_thin_client_role");
		}

		// Verify thin client launches ONLY lightweight dente-hw-agent and accepts https://dente.local:4443 & *.lan.dentecrm.ru:4443
		const userDataDir = makeTempDir("dente-hyb-thin-");
		await saveWorkstationLocalConfig({ nodeRole: "client_workstation" }, { userDataDir });
		const thinStatus = await ensureEmbeddedBackendStarted({
			userDataDir,
			startHwAgentOnThinClient: true,
			hwAgentPort: 0,
			argv: [],
			env: {},
		});
		assert.equal(thinStatus.mode, "thin_client_hw_agent_only");
		assert.equal(thinStatus.pg.started, false);
		assert.equal(thinStatus.api.started, false);
		assert.equal(thinStatus.hwAgent.started, true);

		const resMdns = await fetch(`${thinStatus.hwAgent.baseUrl}/health`, {
			headers: { Origin: "https://dente.local:4443" },
		});
		assert.equal(resMdns.status, 200);
		assert.equal(resMdns.headers.get("access-control-allow-origin"), "https://dente.local:4443");

		const resLanDomain = await fetch(`${thinStatus.hwAgent.baseUrl}/health`, {
			headers: { Origin: "https://server.abc123.lan.dentecrm.ru:4443" },
		});
		assert.equal(resLanDomain.status, 200);
		assert.equal(
			resLanDomain.headers.get("access-control-allow-origin"),
			"https://server.abc123.lan.dentecrm.ru:4443",
		);
	});

	it("3. server_host enforces PG18 loopback 127.0.0.1, unifies LAN HTTPS :4443 with Auto-SAN Root CA & iOS .mobileconfig", async () => {
		const userDataDir = makeTempDir("dente-hyb-host-");
		assert.equal(resolveApiBaseUrl({ nodeRole: "server_host" }, {}), "https://127.0.0.1:4443");

		const firstTls = ensureClinicLanTlsFiles({
			userDataDir,
			clinicHex: "cafe01",
			httpsPort: 4443,
			lanIps: ["192.168.1.50"],
		});
		assert.equal(firstTls.caCreated, true);
		assert.equal(firstTls.leafRefreshed, true);
		assert.equal(firstTls.httpsPort, 4443);
		assert.equal(firstTls.mdnsOrigin, "https://dente.local:4443");
		assert.equal(firstTls.lanOrigin, "https://server.cafe01.lan.dentecrm.ru:4443");
		assert.ok(firstTls.dnsNames.includes("dente.local"));
		assert.ok(firstTls.dnsNames.includes("*.cafe01.lan.dentecrm.ru"));
		assert.ok(firstTls.ipAddresses.includes("192.168.1.50"));

		// Second call with same IP must NOT rotate CA or leaf
		const secondTls = ensureClinicLanTlsFiles({
			userDataDir,
			clinicHex: "cafe01",
			httpsPort: 4443,
			lanIps: ["192.168.1.50"],
		});
		assert.equal(secondTls.caCreated, false);
		assert.equal(secondTls.leafRefreshed, false);
		assert.equal(secondTls.caFingerprintSha256, firstTls.caFingerprintSha256);

		// DHCP IP change -> leaf re-issued automatically while preserving Local Root CA
		const dhcpTls = ensureClinicLanTlsFiles({
			userDataDir,
			clinicHex: "cafe01",
			httpsPort: 4443,
			lanIps: ["192.168.1.99"],
		});
		assert.equal(dhcpTls.caCreated, false);
		assert.equal(dhcpTls.leafRefreshed, true);
		assert.equal(dhcpTls.caFingerprintSha256, firstTls.caFingerprintSha256);
		assert.ok(dhcpTls.ipAddresses.includes("192.168.1.99"));

		const mobileConfig = generateIosMobileConfigProfile({
			caCertPem: dhcpTls.caCertPem,
			clinicName: "Стоматология Улыбка",
			clinicHex: "cafe01",
		});
		assert.ok(mobileConfig.includes("com.apple.security.root"));
		assert.ok(mobileConfig.includes("dente-cafe01-root-ca.cer"));
		assert.ok(mobileConfig.includes("Стоматология Улыбка"));
	});

	it("4. WarmStandbySyncDaemon streams DENTETB2+DENTEMV1 with throttle/arbitrator, rejects corrupt SHA, and promotes with fencingEpoch+=1", async () => {
		const userDataDir = makeTempDir("dente-hyb-standby-");
		const snapshotPayload = Buffer.concat([
			Buffer.from("DENTETB2\x00\x01"),
			crypto.randomBytes(8 * 1024),
		]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const mediaChunkBytes = Buffer.from("DENTEMV1-encrypted-cbct-scout-preview-chunk");
		const mediaChunkSha = crypto.createHash("sha256").update(mediaChunkBytes).digest("hex");

		let corruptSnapshotMode = false;
		const mockFetch = async (url) => {
			if (url.endsWith("/api/backup/snapshot")) {
				return {
					ok: true,
					status: 200,
					headers: new Headers({
						"x-dente-snapshot-sha256": corruptSnapshotMode ? "0".repeat(64) : snapshotSha,
						"x-dente-fencing-epoch": "1",
						"x-dente-db-change-log-seq-id": "12",
					}),
					body: snapshotPayload,
				};
			}
			if (url.includes("/api/backup/media-vault/delta")) {
				return {
					ok: true,
					status: 200,
					headers: new Headers(),
					async json() {
						return {
							nextSeqId: 42,
							nextMediaVaultMtimeMs: 42,
							currentDbChangeLogSeqId: 12,
							items: [{ sha256: mediaChunkSha }],
						};
					},
				};
			}
			if (url.includes(`/api/backup/media-vault/chunks/${mediaChunkSha}`)) {
				return {
					ok: true,
					status: 200,
					headers: new Headers(),
					body: mediaChunkBytes,
				};
			}
			return { ok: false, status: 404, headers: new Headers() };
		};

		const arbitrator = new ElectronResourceLeaseArbitrator(400);
		const daemon = createWarmStandbySyncDaemon({
			userDataDir,
			primaryServerUrl: "https://dente.local:4443",
			authToken: "staff-token-standby",
			throttleBytesPerSec: 15 * 1024 * 1024,
			resourceArbitrator: arbitrator,
			fetchFn: mockFetch,
		});

		// Pause when high-priority KKT + STT occupy the 4GB RAM pool
		const kktLease = arbitrator.acquire({ workload: "kkt_fiscal", holderId: "kkt-1", requestedRamMb: 64 });
		const sttLease = arbitrator.acquire({ workload: "stt_on_device", holderId: "stt-1", requestedRamMb: 320 });
		assert.equal(kktLease.granted, true);
		assert.equal(sttLease.granted, true);

		const pausedRes = await daemon.syncOnce();
		assert.equal(pausedRes.ok, false);
		assert.equal(pausedRes.paused, true);
		assert.equal(pausedRes.status.roleStatus, "paused_for_priority_workload");

		// Release STT -> sync succeeds
		arbitrator.release(sttLease.lease.leaseId);
		const syncRes = await daemon.syncOnce();
		assert.equal(syncRes.ok, true);
		assert.equal(syncRes.snapshotSha256, snapshotSha);
		assert.equal(syncRes.mediaChunksSynced, 1);
		assert.equal(syncRes.lastSeqId, 12);
		assert.equal(syncRes.lastDbChangeLogSeqId, 12);
		assert.equal(syncRes.lastMediaVaultMtimeMs, 42);
		assert.equal(syncRes.status.canPromote, true);

		// Corrupt SHA-256 must fail honestly without crashing
		corruptSnapshotMode = true;
		const badShaRes = await daemon.syncOnce();
		assert.equal(badShaRes.ok, false);
		assert.match(badShaRes.error, /SHA-256 mismatch/);

		// Re-sync clean snapshot and promote to Main Host -> fencingEpoch 1 -> 2
		corruptSnapshotMode = false;
		const resyncOk = await daemon.syncOnce();
		assert.equal(resyncOk.ok, true);

		let restoredInPromote = false;
		let startedServerRole = null;
		const promoteRes = await daemon.promoteToMainHost({
			reason: "primary_ssd_failed",
			restoreSnapshotFn: async ({ snapshotSha256, fencingEpoch }) => {
				assert.equal(snapshotSha256, snapshotSha);
				assert.equal(fencingEpoch, 2);
				restoredInPromote = true;
				return { restored: true };
			},
			startServerHostFn: async ({ nodeRole }) => {
				startedServerRole = nodeRole;
				return { started: true };
			},
		});

		assert.equal(promoteRes.ok, true);
		assert.equal(promoteRes.fencingEpoch, 2);
		assert.equal(restoredInPromote, true);
		assert.equal(startedServerRole, "server_host");
		assert.equal(promoteRes.workstationConfig.nodeRole, "server_host");
		assert.equal(promoteRes.workstationConfig.fencingEpoch, 2);

		// Old primary with epoch 1 must be fenced when seeing epoch 2
		const fenceCheck = checkFencingEpochConflict(1, 2);
		assert.equal(fenceCheck.fenced, true);
		assert.equal(fenceCheck.code, "SPLIT_BRAIN_FENCED");
		assert.equal(fenceCheck.action, "standby_reconcile");
	});

	it("5. BranchCacheLeaseDaemon refreshes 0334 lease, enforces Cross-INN & quota offline, and settles idempotently on WAN reconnect", async () => {
		const userDataDir = makeTempDir("dente-hyb-branch-");
		const { privateKey: leasePrivKey, publicKey: leasePubKey } = crypto.generateKeyPairSync("ed25519");
		const leasePublicKeyPem = leasePubKey.export({ type: "spki", format: "pem" }).toString();
		let wanOnline = true;
		const receivedSettlePayloads = [];
		const futureExpiry = new Date(Date.now() + 6 * 3600_000).toISOString();

		const mockFetch = async (url, init) => {
			if (!wanOnline) {
				throw new Error("ENETUNREACH");
			}
			const parsedBody = init?.body ? JSON.parse(init.body) : {};
			if (url.endsWith("/api/sync/branch-lease/refresh")) {
				assert.equal("legalInn" in parsedBody, false);
				assert.equal("requestedTtlSeconds" in parsedBody, false);
				assert.equal(typeof parsedBody.ttlMinutes, "number");
				assert.equal(typeof parsedBody.maxOfflineReceipts, "number");
				assert.equal(Array.isArray(parsedBody.escrowRequests), true);
				const leaseBase = {
					leaseId: "lease-0334-branch-1",
					leaseEpoch: 3,
					organizationId: "org-hyb-1",
					clinicId: parsedBody.clinicId,
					deviceId: parsedBody.deviceId,
					legalInn: "7701234567",
					issuedAtIso: new Date().toISOString(),
					expiresAtIso: futureExpiry,
					maxOfflineReceipts: 100,
					escrowReserves: [
						{
							walletSourceType: "family_group",
							walletId: "fam-wallet-1",
							sourceLegalInn: "7701234567",
							reservedKopecks: 500_000,
							spentOfflineKopecks: 0,
						},
					],
				};
				const canonicalPayload = buildCanonicalLeaseSigningPayload(leaseBase);
				const signatureEd25519 = crypto
					.sign(null, Buffer.from(canonicalPayload, "utf8"), leasePrivKey)
					.toString("base64");
				return {
					ok: true,
					status: 200,
					async json() {
						return {
							canonicalPayload,
							lease: {
								...leaseBase,
								expiresAt: futureExpiry,
								signatureEd25519,
							},
						};
					},
				};
			}
			if (url.endsWith("/api/sync/branch-lease/settle")) {
				assert.equal("settledMutationIds" in parsedBody, false);
				assert.equal("settlements" in parsedBody, false);
				assert.equal(Array.isArray(parsedBody.mutations), true);
				receivedSettlePayloads.push(parsedBody);
				return {
					ok: true,
					status: 200,
					async json() {
						return { ok: true, settled: parsedBody.mutations.length };
					},
				};
			}
			return { ok: false, status: 404 };
		};

		const daemon = createBranchCacheLeaseDaemon({
			userDataDir,
			cloudApiBaseUrl: "https://app.dentecrm.ru",
			clinicId: "clinic-branch-spb",
			deviceId: "dev-branch-01",
			legalInn: "7701234567",
			authToken: "staff-jwt-branch",
			leasePublicKeyPem,
			fetchFn: mockFetch,
		});

		const refreshRes = await daemon.refreshLease();
		assert.equal(refreshRes.ok, true);
		assert.equal(refreshRes.status.status, "active");
		assert.equal(refreshRes.status.escrowReserves[0].availableKopecks, 500_000);

		// Simulate WAN drop -> refresh fails cleanly, existing signed lease stays valid
		wanOnline = false;
		const offlineRefresh = await daemon.refreshLease();
		assert.equal(offlineRefresh.ok, false);
		assert.equal(offlineRefresh.status.wanOnline, false);
		assert.equal(offlineRefresh.status.status, "active");

		// Cross-INN 54-ФЗ Shield MUST reject deposit from another legal INN
		const crossInn = daemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId: "fam-wallet-1",
			sourceLegalInn: "7809999999",
			amountKopecks: 100_000,
			clientMutationId: "mut-cross-inn",
		});
		assert.equal(crossInn.ok, false);
		assert.equal(crossInn.code, "CROSS_INN_ESCROW_FORBIDDEN");

		// Valid offline spend within quota
		const spend1 = daemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId: "fam-wallet-1",
			sourceLegalInn: "7701234567",
			amountKopecks: 300_000,
			clientMutationId: "mut-spend-001",
		});
		assert.equal(spend1.ok, true);
		assert.equal(spend1.remainingWalletKopecks, 200_000);

		// Idempotent replay with same clientMutationId does not double-spend
		const spend1Dup = daemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId: "fam-wallet-1",
			sourceLegalInn: "7701234567",
			amountKopecks: 300_000,
			clientMutationId: "mut-spend-001",
		});
		assert.equal(spend1Dup.ok, true);
		assert.equal(spend1Dup.alreadyApplied, true);
		assert.equal(daemon.getLeaseStatus().escrowReserves[0].availableKopecks, 200_000);

		// Over-quota spend is cleanly rejected with remaining availableKopecks
		const overQuota = daemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId: "fam-wallet-1",
			sourceLegalInn: "7701234567",
			amountKopecks: 250_000,
			clientMutationId: "mut-spend-over",
		});
		assert.equal(overQuota.ok, false);
		assert.equal(overQuota.code, "ESCROW_QUOTA_EXCEEDED");
		assert.equal(overQuota.availableKopecks, 200_000);

		// Expired lease rejects offline escrow
		const expiredSpend = daemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId: "fam-wallet-1",
			sourceLegalInn: "7701234567",
			amountKopecks: 50_000,
			clientMutationId: "mut-expired",
			nowMs: Date.parse(futureExpiry) + 5_000,
		});
		assert.equal(expiredSpend.ok, false);
		assert.equal(expiredSpend.code, "LEASE_EXPIRED");

		// WAN returns -> onWanRecovered settles pending mutations & refreshes lease
		wanOnline = true;
		const recovRes = await daemon.onWanRecovered();
		assert.equal(recovRes.ok, true);
		assert.equal(recovRes.settleResult.settledCount, 1);
		assert.equal(receivedSettlePayloads.length, 1);
		assert.deepEqual(
			receivedSettlePayloads[0].mutations.map((m) => m.mutationId),
			["mut-spend-001"],
		);
		assert.equal(receivedSettlePayloads[0].mutations[0].walletSourceType, "family_group");
		assert.equal(receivedSettlePayloads[0].mutations[0].spentKopecks, 300_000);
		assert.equal(receivedSettlePayloads[0].releaseUnusedEscrow, true);
		assert.equal(daemon.getLeaseStatus().pendingSettlementsCount, 0);
	});

	it("6. Local Root CA pinning verifies clinic leaf cert (dente.local & LAN IPv4), rejects foreign self-signed cert & mismatched fingerprint, and wires workstation.json clinicServerUrl", async () => {
		const clientDir = makeTempDir("dente-hyb-client-ca-");
		const clinicCa = generateLocalClinicCa("DENTE Clinic Local Root CA");
		const clinicLeaf = issueLanLeafCertificate({
			caCertPem: clinicCa.caCertPem,
			caKeyPem: clinicCa.caKeyPem,
			clinicHex: "cafe01",
			lanIps: ["192.168.1.50"],
		});
		const attackerCa = generateLocalClinicCa("Rogue Evil Root CA");
		const attackerLeaf = issueLanLeafCertificate({
			caCertPem: attackerCa.caCertPem,
			caKeyPem: attackerCa.caKeyPem,
			clinicHex: "cafe01",
			lanIps: ["192.168.1.50"],
		});

		// Reject tampered fingerprint before persisting
		const badFp = saveTrustedLanCaCert({
			userDataDir: clientDir,
			caCertPem: clinicCa.caCertPem,
			expectedFingerprintSha256: "f".repeat(64),
		});
		assert.equal(badFp.ok, false);
		assert.equal(badFp.code, "CA_FINGERPRINT_MISMATCH");

		// Reject non-CA leaf cert passed as root CA
		const leafAsCa = saveTrustedLanCaCert({
			userDataDir: clientDir,
			caCertPem: clinicLeaf.certPem,
		});
		assert.equal(leafAsCa.ok, false);
		assert.equal(leafAsCa.code, "NOT_A_CA_CERTIFICATE");

		// Valid CA persists cleanly and reloads from disk
		const savedCa = saveTrustedLanCaCert({
			userDataDir: clientDir,
			caCertPem: clinicCa.caCertPem,
			expectedFingerprintSha256: clinicCa.caFingerprintSha256,
		});
		assert.equal(savedCa.ok, true);
		const reloaded = loadTrustedLanCaCert(clientDir);
		assert.equal(reloaded?.caFingerprintSha256, clinicCa.caFingerprintSha256);

		// Verify proc: accepts clinic leaf on both dente.local and direct IPv4 192.168.1.50
		const verifyProc = desktopMain.createLanCertificateVerifyProc({
			getTrustedCaPemFn: () => reloaded.caCertPem,
		});
		const runVerify = (req) =>
			new Promise((resolve) => {
				verifyProc(req, (code) => resolve(code));
			});

		assert.equal(
			await runVerify({
				hostname: "192.168.1.50",
				verificationResult: "net::ERR_CERT_AUTHORITY_INVALID",
				errorCode: -202,
				certificate: { data: clinicLeaf.certPem },
			}),
			0,
		);
		assert.equal(
			await runVerify({
				hostname: "dente.local",
				verificationResult: "net::ERR_CERT_AUTHORITY_INVALID",
				errorCode: -202,
				certificate: { data: clinicLeaf.certPem },
			}),
			0,
		);

		// Foreign self-signed certificate MUST be rejected (-2)
		assert.equal(
			await runVerify({
				hostname: "192.168.1.50",
				verificationResult: "net::ERR_CERT_AUTHORITY_INVALID",
				errorCode: -202,
				certificate: { data: attackerLeaf.certPem },
			}),
			-2,
		);

		// IP mismatch outside SAN MUST be rejected (-2)
		assert.equal(
			await runVerify({
				hostname: "192.168.1.99",
				verificationResult: "net::ERR_CERT_AUTHORITY_INVALID",
				errorCode: -202,
				certificate: { data: clinicLeaf.certPem },
			}),
			-2,
		);

		// Direct helper check for SAN mismatch
		const sanFail = verifyCertificateAgainstTrustedCa({
			leafCertPem: clinicLeaf.certPem,
			trustedCaCertPem: reloaded.caCertPem,
			hostname: "10.0.0.99",
		});
		assert.equal(sanFail.trusted, false);
		assert.equal(sanFail.reason, "hostname_or_ip_san_mismatch");

		// resolveConfiguredClinicServerUrl respects workstationConfig.clinicServerUrl for client_workstation & cloud_saas
		assert.equal(
			resolveConfiguredClinicServerUrl({}, { clinicServerUrl: "https://192.168.1.50:4443" }),
			"https://192.168.1.50:4443",
		);
		assert.equal(
			resolveConfiguredClinicServerUrl({}, { clinicServerUrl: "https://clinic.dentecrm.ru/app" }),
			"https://clinic.dentecrm.ru",
		);
	});

	it("9. 08V §5.1: ensureClinicLanTlsFiles auto-renews corrupt/expiring leaf TLS cert while preserving Local Root CA", async () => {
		const userDataDir = makeTempDir("dente-hyb-leaf-renew-");
		const first = ensureClinicLanTlsFiles({
			userDataDir,
			clinicHex: "cafe99",
			httpsPort: 4443,
			lanIps: ["192.168.10.20"],
		});
		assert.equal(first.caCreated, true);
		assert.equal(first.leafRefreshed, true);
		assert.equal(isLeafCertificateExpiringSoon(first.leafCertPath, 30), false);
		assert.equal(isLeafCertificateExpiringSoon(first.leafCertPath, 450), true);

		// Simulate corrupted leaf certificate on disk -> must auto-reissue while keeping identical Root CA
		fs.writeFileSync(first.leafCertPath, "CORRUPTED-PEM", "utf8");
		assert.equal(isLeafCertificateExpiringSoon(first.leafCertPath, 30), true);

		const renewed = ensureClinicLanTlsFiles({
			userDataDir,
			clinicHex: "cafe99",
			httpsPort: 4443,
			lanIps: ["192.168.10.20"],
		});
		assert.equal(renewed.caCreated, false);
		assert.equal(renewed.leafRefreshed, true);
		assert.equal(renewed.caFingerprintSha256, first.caFingerprintSha256);
		assert.equal(isLeafCertificateExpiringSoon(renewed.leafCertPath, 30), false);
	});

	it("10. 08V Clinic Edge Case: CMOS clock drift (-30m / -12h) still passes TLS verification via -24h notBefore buffer", async () => {
		const clinicCa = generateLocalClinicCa("DENTE Clinic Local Root CA");
		const clinicLeaf = issueLanLeafCertificate({
			caCertPem: clinicCa.caCertPem,
			caKeyPem: clinicCa.caKeyPem,
			clinicHex: "cmos01",
			lanIps: ["192.168.1.102"],
		});

		const thirtyMinBehind = Date.now() - 30 * 60_000;
		const twelveHoursBehind = Date.now() - 12 * 3600_000;
		const fortyEightHoursBehind = Date.now() - 48 * 3600_000;

		assert.equal(
			verifyCertificateAgainstTrustedCa({
				leafCertPem: clinicLeaf.certPem,
				trustedCaCertPem: clinicCa.caCertPem,
				hostname: "192.168.1.102",
				nowMs: thirtyMinBehind,
			}).trusted,
			true,
		);
		assert.equal(
			verifyCertificateAgainstTrustedCa({
				leafCertPem: clinicLeaf.certPem,
				trustedCaCertPem: clinicCa.caCertPem,
				hostname: "192.168.1.102",
				nowMs: twelveHoursBehind,
			}).trusted,
			true,
		);
		const tooOld = verifyCertificateAgainstTrustedCa({
			leafCertPem: clinicLeaf.certPem,
			trustedCaCertPem: clinicCa.caCertPem,
			hostname: "192.168.1.102",
			nowMs: fortyEightHoursBehind,
		});
		assert.equal(tooOld.trusted, false);
		assert.equal(tooOld.reason, "leaf_certificate_expired_or_not_yet_valid");
	});

	it("11. 08V Clinic Edge Case: DHCP IP change (.102 -> .105) auto-reconnects via UDP+clinicHexId+pinned CA and rejects rogue servers", async () => {
		const probedUrls = [];
		const result = await rediscoverRelocatedClinicServer({
			currentBaseUrl: "https://192.168.1.102:4443",
			expectedClinicHexId: "clinic42",
			caCertPem: "-----BEGIN CERTIFICATE-----\nPINNED-CA\n-----END CERTIFICATE-----",
			timeoutMs: 800,
			probeUdpFn: async () => [
				{
					address: "192.168.1.106",
					ipUrl: "https://192.168.1.106:4443",
					url: "https://192.168.1.106:4443",
					clinicHexId: "foreign99",
					serverId: "srv-foreign",
				},
				{
					address: "192.168.1.107",
					ipUrl: "https://192.168.1.107:4443",
					url: "https://192.168.1.107:4443",
					clinicHexId: "clinic42",
					serverId: "srv-mitm-bad-ca",
				},
				{
					address: "192.168.1.105",
					ipUrl: "https://192.168.1.105:4443",
					url: "https://192-168-1-105.clinic42.lan.dentecrm.ru:4443",
					clinicHexId: "clinic42",
					serverId: "srv-real-main",
				},
			],
			probeEndpointFn: async (baseUrl, _timeoutMs, opts) => {
				probedUrls.push({ baseUrl, hasCa: Boolean(opts?.caCertPem) });
				if (baseUrl === "https://192.168.1.102:4443") {
					return { reachable: false, error: "EHOSTUNREACH" };
				}
				if (baseUrl === "https://192.168.1.107:4443") {
					return { reachable: false, error: "DEPTH_ZERO_SELF_SIGNED_CERT" };
				}
				if (baseUrl === "https://192.168.1.105:4443") {
					return {
						reachable: true,
						baseUrl,
						discovery: { clinicHexId: "clinic42", serverId: "srv-real-main" },
					};
				}
				return { reachable: false, error: "UNEXPECTED" };
			},
		});

		assert.equal(result.ok, true);
		assert.equal(result.relocated, true);
		assert.equal(result.previousBaseUrl, "https://192.168.1.102:4443");
		assert.equal(result.activeBaseUrl, "https://192.168.1.105:4443");
		assert.equal(result.clinicHexId, "clinic42");
		assert.equal(result.serverId, "srv-real-main");
		// Foreign clinicHexId (.106) was skipped without even probing; all probes enforced pinned CA
		assert.equal(
			probedUrls.some((p) => p.baseUrl.includes("192.168.1.106")),
			false,
		);
		assert.ok(probedUrls.every((p) => p.hasCa === true));
	});

	it("12. LAN TLS PEM writes enforce 0o600 on private keys, 0o644 on certs, and clean up .tmp-* on fsyncSync failure", () => {
		const userDataDir = makeTempDir("dente-hyb-tls-durable-");
		const openModes = new Map();
		const origOpenSync = fs.openSync;
		const origFsyncSync = fs.fsyncSync;
		fs.openSync = (filePath, flags, mode) => {
			openModes.set(path.basename(filePath).split(".tmp-")[0], mode);
			return origOpenSync(filePath, flags, mode);
		};
		try {
			ensureClinicLanTlsFiles({
				userDataDir,
				clinicHex: "durab1",
				httpsPort: 4443,
				lanIps: ["192.168.1.55"],
			});
		} finally {
			fs.openSync = origOpenSync;
		}
		assert.equal(openModes.get("ca-cert.pem"), 0o644);
		assert.equal(openModes.get("leaf-cert.pem"), 0o644);
		assert.equal(openModes.get("ca-key.pem"), 0o600);
		assert.equal(openModes.get("leaf-key.pem"), 0o600);

		const tlsDir = path.join(userDataDir, "lan-tls");
		const beforeFiles = fs.readdirSync(tlsDir).sort();
		const otherCa = generateLocalClinicCa("Fail Rollback CA");
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_TLS_FSYNC_FAIL");
		};
		try {
			assert.throws(
				() =>
					saveTrustedLanCaCert({
						userDataDir,
						caCertPem: otherCa.caCertPem,
						expectedFingerprintSha256: otherCa.caFingerprintSha256,
					}),
				/SIMULATED_TLS_FSYNC_FAIL/,
			);
		} finally {
			fs.fsyncSync = origFsyncSync;
		}
		assert.deepEqual(fs.readdirSync(tlsDir).sort(), beforeFiles);
	});
});
