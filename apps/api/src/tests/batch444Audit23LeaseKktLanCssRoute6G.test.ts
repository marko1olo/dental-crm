/**
 * Batch444 — 6G Cross-App Parity & Regression Suite (Audit23 1:1 Verbatim)
 *
 * Tests BOTH sides of real production contracts (no source-grep fakes on executable code):
 * 1. F-01: Electron branchCacheLeaseDaemon.cjs outgoing JSON <-> Zod .strict() mixedVatContracts.ts
 *          + hybridBranchLeaseService.ts fail-closed outside namedDevelopmentModeActive + DI hook.
 * 2. F-02: kktResponseParsers.cjs SHTRIH-M binary frame LEN+3 (rejects LEN+2 & bad CRC)
 *          + clinicTimezone in build54FzQrString.
 * 3. F-03: lanMeshRoleSchema accepts "assistant" + submitAutoJoinPin fails closed on HTTPS without caCertPem.
 * 4. F-04 + B438: warmStandbyRegisterRequestSchema.expectedFencingEpoch + lastMediaVaultMtimeMs separation
 *          + legacy timestamp lag guard + warmStandbySyncDaemon.cjs SPLIT_BRAIN_FENCED (no silent epoch overwrite).
 * 5. F-07: autoBackupVaultRunner.cjs default HTTPS port 443 (never 4443) for triggerApiBackup / offsite-push.
 * 6. F-08: denteHwAgentServer.cjs SSRF rejection on /api/hw/print-escpos & /api/hw/print-label + atol_v3 400.
 * 7. F-13: routeResolver.ts #patients/<uuid>/finance preserves patientId + subTab, STUDIO_QUERY_FLAGS,
 *          buildClinicHashUrl studioParams, pricelist preserves subTab="prices".
 * 8. F-15: branchCacheNodeDaemon.cjs unlinks legacy plaintext entities-cache.json without AES key.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, it } from "node:test";
import leaseModRaw from "../../../../electron/src/branchCacheLeaseDaemon.cjs";
import kktParsersRaw from "../../../../electron/src/kktResponseParsers.cjs";
import hwAgentRaw from "../../../../electron/src/denteHwAgentServer.cjs";
import autoBackupRaw from "../../../../electron/src/autoBackupVaultRunner.cjs";
import warmStandbyModRaw from "../../../../electron/src/warmStandbySyncDaemon.cjs";
import branchNodeModRaw from "../../../../electron/src/daemons/branchCacheNodeDaemon.cjs";
import {
	branchOfflineLeaseRefreshRequestSchema,
	branchOfflineLeaseSettleRequestSchema,
} from "../../../../packages/shared/src/fiscal/mixedVatContracts.js";
import { lanMeshRoleSchema } from "../../../../packages/shared/src/sync/lanMeshSync/schemas.js";
import {
	evaluateWarmStandbyClusterHealth,
	warmStandbyHeartbeatRequestSchema,
	warmStandbyRegisterRequestSchema,
} from "../../../../packages/shared/src/hybrid/warmLanStandbyContracts.js";
import {
	configureLeaseSigningBundle,
	HybridBranchLeaseError,
	verifyBranchLeaseSignature,
} from "../services/fiscal/hybridBranchLeaseService.js";
import {
	buildClinicHashUrl,
	clearStudioFromBrowserUrl,
	primaryViewToAppView,
	resolveClinicRoute,
	STUDIO_QUERY_FLAGS,
} from "../../../../apps/web/src/router/routeResolver.js";
import { submitAutoJoinPin } from "../../../../apps/web/src/components/network/lanQrModal/lanConnectionHelpers.js";

const leaseMod = leaseModRaw;
const kktParsers = kktParsersRaw;
const hwAgent = hwAgentRaw;
const autoBackup = autoBackupRaw;
const warmStandbyMod = warmStandbyModRaw;
const branchNodeMod = branchNodeModRaw;

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function buildShtrihStatusFrame(flags: number, modeByte: number, errorCode = 0x00): Buffer {
	// DATA length = 8 bytes (cmd + errorCode + operatorIdx + flagsLE(2) + mode + submode + reserved)
	const data = Buffer.alloc(8, 0);
	data[0] = 0x11;
	data[1] = errorCode;
	data[2] = 0x01;
	data.writeUInt16LE(flags, 3);
	data[5] = modeByte;
	data[6] = 0x00;
	data[7] = 0x00;
	const headerAndData = Buffer.concat([Buffer.from([0x02, data.length]), data]);
	const crc = kktParsers.computeXorChecksum(headerAndData, 1, headerAndData.length);
	return Buffer.concat([headerAndData, Buffer.from([crc])]);
}

function withBrowserUrl(url: string, run: () => void): string {
	const parsed = new URL(url);
	const replaceCalls: string[] = [];
	const mockWindow = {
		location: { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash },
		history: {
			replaceState: (_state: unknown, _title: unknown, next: string | URL) => {
				replaceCalls.push(String(next));
			},
		},
	};
	const g = globalThis as { window?: unknown };
	const prev = g.window;
	g.window = mockWindow;
	try {
		run();
	} finally {
		if (prev === undefined) delete g.window;
		else g.window = prev;
	}
	return replaceCalls[replaceCalls.length - 1] ?? "";
}

afterEach(() => {
	configureLeaseSigningBundle(null);
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch444 Audit23 — Cross-App Lease, SHTRIH-M CRC, LAN Security, Standby, CSS & Router", () => {
	it("F-01: Electron branchCacheLeaseDaemon refresh/settle payloads pass Zod .strict() schemas unchanged & API fails closed without key", async () => {
		const userDataDir = makeTempDir("dente-b444-lease-");
		const clinicId = "11111111-1111-4111-8111-111111111111";
		const walletId = "22222222-2222-4222-8222-222222222222";
		const leaseId = "33333333-3333-4333-8333-333333333333";
		const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
		const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
		const expiresAtIso = new Date(Date.now() + 4 * 3600_000).toISOString();

		let capturedRefreshBody: unknown = null;
		let capturedSettleBody: unknown = null;

		const daemon = leaseMod.createBranchCacheLeaseDaemon({
			userDataDir,
			cloudApiBaseUrl: "https://app.dentecrm.ru",
			clinicId,
			deviceId: "branch-pc-01",
			legalInn: "7701234567",
			authToken: "synthetic-staff-token",
			leasePublicKeyPem: pubPem,
			escrowRequests: [
				{
					walletSourceType: "family_group",
					walletId,
					requestedReserveKopecks: 250_000,
				},
			],
			fetchFn: async (url: string, init?: { body?: string }) => {
				const bodyObj: unknown = init?.body ? JSON.parse(init.body) : null;
				if (url.endsWith("/api/sync/branch-lease/refresh")) {
					capturedRefreshBody = bodyObj;
					const leaseBase = {
						leaseId,
						organizationId: "44444444-4444-4444-8444-444444444444",
						clinicId,
						deviceId: "branch-pc-01",
						legalInn: "7701234567",
						leaseEpoch: 1,
						issuedAtIso: new Date().toISOString(),
						expiresAtIso,
						maxOfflineReceipts: 200,
						escrowReserves: [
							{
								walletSourceType: "family_group",
								walletId,
								sourceLegalInn: "7701234567",
								reservedKopecks: 250_000,
								spentOfflineKopecks: 0,
							},
						],
					};
					const canonicalPayload = leaseMod.buildCanonicalLeaseSigningPayload(leaseBase);
					const signatureEd25519 = crypto
						.sign(null, Buffer.from(canonicalPayload, "utf8"), privateKey)
						.toString("base64");
					return {
						ok: true,
						status: 200,
						async json() {
							return { canonicalPayload, lease: { ...leaseBase, expiresAt: expiresAtIso, signatureEd25519 } };
						},
					};
				}
				if (url.endsWith("/api/sync/branch-lease/settle")) {
					capturedSettleBody = bodyObj;
					return { ok: true, status: 200, async json() { return { ok: true }; } };
				}
				return { ok: false, status: 404, async json() { return { ok: false }; } };
			},
		});

		const refreshRes = await daemon.refreshLease();
		assert.equal(refreshRes.ok, true);
		const parsedRefresh = branchOfflineLeaseRefreshRequestSchema.safeParse(capturedRefreshBody);
		assert.equal(
			parsedRefresh.success,
			true,
			`Refresh DTO failed strict Zod schema: ${parsedRefresh.success ? "" : parsedRefresh.error.message}`,
		);

		// Legacy alias "family_deposit" must be rejected on new offline spends
		const badWallet = daemon.consumeOfflineEscrow({
			walletSourceType: "family_deposit",
			walletId,
			sourceLegalInn: "7701234567",
			amountKopecks: 50_000,
			clientMutationId: "mut-legacy-bad",
		});
		assert.equal(badWallet.ok, false);
		assert.equal(badWallet.code, "INVALID_WALLET_SOURCE_TYPE");

		const goodSpend = daemon.consumeOfflineEscrow({
			walletSourceType: "family_group",
			walletId,
			sourceLegalInn: "7701234567",
			amountKopecks: 120_000,
			clientMutationId: "mut-valid-001",
		});
		assert.equal(goodSpend.ok, true);

		const settleRes = await daemon.settlePendingOnReconnect();
		assert.equal(settleRes.ok, true);
		const parsedSettle = branchOfflineLeaseSettleRequestSchema.safeParse(capturedSettleBody);
		assert.equal(
			parsedSettle.success,
			true,
			`Settle DTO failed strict Zod schema: ${parsedSettle.success ? "" : parsedSettle.error.message}`,
		);

		// Fail-closed key check outside namedDevelopmentModeActive (explicit DI works!)
		const prevNodeEnv = process.env.NODE_ENV;
		const prevPrivKey = process.env.DENTE_LEASE_SIGNING_PRIVATE_KEY_PEM;
		process.env.NODE_ENV = "production";
		delete process.env.DENTE_LEASE_SIGNING_PRIVATE_KEY_PEM;
		try {
			configureLeaseSigningBundle(null);
			assert.throws(
				() => verifyBranchLeaseSignature({ canonicalPayload: "{}", signatureB64: Buffer.alloc(64).toString("base64") }),
				(err: unknown) => err instanceof HybridBranchLeaseError && err.code === "LEASE_SIGNING_PRIVATE_KEY_MISSING" && err.statusCode === 503,
			);

			configureLeaseSigningBundle({ keyId: "di-test-v1", privateKey, publicKeyPem: pubPem });
			const testPayload = "canonical-di-payload";
			const validSig = crypto.sign(null, Buffer.from(testPayload, "utf8"), privateKey).toString("base64");
			assert.equal(verifyBranchLeaseSignature({ canonicalPayload: testPayload, signatureB64: validSig }), true);
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevPrivKey === undefined) delete process.env.DENTE_LEASE_SIGNING_PRIVATE_KEY_PEM;
			else process.env.DENTE_LEASE_SIGNING_PRIVATE_KEY_PEM = prevPrivKey;
			configureLeaseSigningBundle(null);
		}
	});

	it("F-02: SHTRIH-M parser requires STX+LEN+DATA+CRC (LEN+3), rejects LEN+2 & bad CRC, and formats QR in clinicTimezone", () => {
		// flags: paper sensor OK (0x0002) + FN present (0x0020), cover closed (0x0400 clear); mode 2 = shift open
		const frame = buildShtrihStatusFrame(0x0022, 0x02, 0x00);
		assert.equal(frame.length, 11); // STX(1) + LEN(1) + DATA(8) + CRC(1)

		// LEN + 2 (10 bytes) MUST be incomplete and rejected
		const truncated = frame.subarray(0, 10);
		assert.equal(kktParsers.isKktTcpResponseComplete("shtrih", truncated), false);
		const truncatedParsed = kktParsers.parseKktStatusFrame("shtrih", truncated, 7);
		assert.equal(truncatedParsed.online, false);
		assert.equal(truncatedParsed.protocolError, true);

		// Full LEN + 3 frame MUST pass CRC and decode status
		assert.equal(kktParsers.isKktTcpResponseComplete("shtrih", frame), true);
		const okParsed = kktParsers.parseKktStatusFrame("shtrih", frame, 5);
		assert.equal(okParsed.online, true);
		assert.equal(okParsed.status, "ready");
		assert.equal(okParsed.paperOk, true);
		assert.equal(okParsed.coverClosed, true);
		assert.equal(okParsed.fnPresent, true);
		assert.equal(okParsed.shiftOpen, true);

		// Corrupted CRC byte MUST fail
		const badCrc = Buffer.from(frame);
		badCrc[badCrc.length - 1] = (badCrc[badCrc.length - 1] ?? 0) ^ 0xff;
		const badCrcParsed = kktParsers.parseKktStatusFrame("shtrih", badCrc, 5);
		assert.equal(badCrcParsed.online, false);
		assert.equal(badCrcParsed.protocolError, true);

		// QR timestamp respects clinicTimezone (UTC 15:30 -> MSK 18:30, Vladivostok next day 01:30)
		const utcDate = new Date("2026-05-10T15:30:05.000Z");
		const mskQr = kktParsers.build54FzQrString({
			fnSerial: "9999078900001234",
			fiscalDocNum: "42",
			fiscalSign: "1234567890",
			totalRub: 1500,
			operationType: "income",
			clinicTimezone: "Europe/Moscow",
			issuedAt: utcDate,
		});
		const vvoQr = kktParsers.build54FzQrString({
			fnSerial: "9999078900001234",
			fiscalDocNum: "42",
			fiscalSign: "1234567890",
			totalRub: 1500,
			operationType: "income",
			clinicTimezone: "Asia/Vladivostok",
			issuedAt: utcDate,
		});
		assert.ok(mskQr?.startsWith("t=20260510T183005&s=1500.00&"));
		assert.ok(vvoQr?.startsWith("t=20260511T013005&s=1500.00&"));
	});

	it("F-03: lanMeshRoleSchema accepts 'assistant' and submitAutoJoinPin fails closed on HTTPS without caCertPem in Electron", async () => {
		assert.equal(lanMeshRoleSchema.safeParse("assistant").success, true);
		assert.equal(lanMeshRoleSchema.safeParse("unauthorized_role").success, false);

		const g = globalThis as { window?: unknown; fetch?: typeof fetch };
		const prevWin = g.window;
		const prevFetch = g.fetch;
		const trustCalls: unknown[] = [];
		g.window = {
			denteDesktopNative: {
				trustLanCaCertificate: async (payload: unknown) => {
					trustCalls.push(payload);
					return { ok: true };
				},
			},
		};
		g.fetch = (async () =>
			new Response(
				JSON.stringify({
					ok: true,
					clinicToken: "tok-must-not-save",
					caCertPem: null,
					caFingerprintSha256: null,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		try {
			const res = await submitAutoJoinPin("https://192.168.1.50:4443", "123456", "assistant");
			assert.equal(res.ok, false);
			assert.equal(trustCalls.length, 0);
		} finally {
			if (prevWin === undefined) delete g.window;
			else g.window = prevWin;
			if (prevFetch !== undefined) g.fetch = prevFetch;
		}
	});

	it("F-04 + B438: expectedFencingEpoch, lastMediaVaultMtimeMs separation & SPLIT_BRAIN_FENCED without silent epoch overwrite", async () => {
		// B438 register schema accepts optional positive expectedFencingEpoch
		const regOk = warmStandbyRegisterRequestSchema.safeParse({
			nodeId: "pc-main-2",
			displayName: "Новый главный ПК",
			lanOrigin: "https://192.168.1.60:4443",
			role: "primary",
			expectedFencingEpoch: 2,
		});
		assert.equal(regOk.success, true);
		const regBad = warmStandbyRegisterRequestSchema.safeParse({
			nodeId: "pc-main-2",
			displayName: "Новый главный ПК",
			lanOrigin: "https://192.168.1.60:4443",
			role: "primary",
			expectedFencingEpoch: 0,
		});
		assert.equal(regBad.success, false);

		// Heartbeat schema supports separated lastMediaVaultMtimeMs
		const hbOk = warmStandbyHeartbeatRequestSchema.safeParse({
			nodeId: "pc-standby-1",
			fencingEpoch: 2,
			lastSyncedSeqId: 12,
			lastMediaVaultMtimeMs: 1_750_000_000_000,
		});
		assert.equal(hbOk.success, true);

		// Legacy timestamp seqId MUST NOT masquerade as 0 lag
		const health = evaluateWarmStandbyClusterHealth({
			organizationId: "org-1",
			currentChangeLogHeadSeq: 500,
			nowMs: Date.parse("2026-06-01T12:00:00.000Z"),
			state: {
				version: 1,
				fencingEpoch: 2,
				heartbeatTimeoutSeconds: 30,
				maxSafeLagSeq: 250,
				updatedAt: "2026-06-01T12:00:00.000Z",
				failoverHistory: [],
				nodes: [
					{
						nodeId: "pc-main",
						displayName: "Main",
						lanOrigin: "https://192.168.1.50:4443",
						role: "primary",
						fencingEpoch: 2,
						lastHeartbeatAt: "2026-06-01T11:59:55.000Z",
						lastSyncedSeqId: 500,
						registeredAt: "2026-06-01T10:00:00.000Z",
					},
					{
						nodeId: "pc-standby",
						displayName: "Standby",
						lanOrigin: "https://192.168.1.51:4443",
						role: "warm_standby",
						fencingEpoch: 2,
						lastHeartbeatAt: "2026-06-01T11:59:55.000Z",
						lastSyncedSeqId: 1_750_000_000_000,
						registeredAt: "2026-06-01T10:00:00.000Z",
					},
				],
			},
		});
		assert.equal(health.standbyNodes[0]?.replicationLagSeq, 500);
		assert.equal(health.healthStatus, "lagging");

		// warmStandbySyncDaemon refuses silent fencingEpoch overwrite on peerEpoch > localEpoch
		const standbyDir = makeTempDir("dente-b444-standby-");
		let streamCancelled = false;
		const daemon = warmStandbyMod.createWarmStandbySyncDaemon({
			userDataDir: standbyDir,
			primaryServerUrl: "https://192.168.1.50:4443",
			authToken: "tok-standby",
			fetchFn: async () => ({
				ok: true,
				status: 200,
				headers: new Headers({ "x-dente-fencing-epoch": "5" }),
				body: {
					cancel: async () => {
						streamCancelled = true;
					},
				},
			}),
		});
		const fenced = await daemon.syncOnce();
		assert.equal(fenced.ok, false);
		assert.equal(fenced.fenced, true);
		assert.equal(fenced.code, "SPLIT_BRAIN_FENCED");
		assert.equal(streamCancelled, true);
		assert.equal(fenced.status.fencingEpoch, 1);
		assert.equal(fenced.status.roleStatus, "standby_reconcile");
		assert.equal(fenced.status.lastError, "SPLIT_BRAIN_FENCED");
	});

	it("F-07: autoBackupVaultRunner defaults HTTPS without explicit port to 443 (not 4443)", async () => {
		const observedPorts: number[] = [];
		const origHttpsRequest = https.request;
		(https as { request: unknown }).request = (
			reqOpts: https.RequestOptions,
			cb?: (res: EventEmitter & { statusCode?: number; headers?: Record<string, string> }) => void,
		) => {
			observedPorts.push(Number(reqOpts.port));
			const req = new EventEmitter() as EventEmitter & {
				write: (chunk?: unknown) => void;
				end: () => void;
				destroy: (err?: Error) => void;
			};
			req.write = () => {};
			req.destroy = () => {};
			req.end = () => {
				const fakeRes = new EventEmitter() as EventEmitter & { statusCode?: number; headers?: Record<string, string> };
				fakeRes.statusCode = 200;
				fakeRes.headers = {};
				cb?.(fakeRes);
				fakeRes.emit("data", Buffer.from(JSON.stringify({ ok: true })));
				fakeRes.emit("end");
			};
			return req;
		};
		try {
			await autoBackup.triggerApiBackup("https://127.0.0.1", "tok-backup", 2000, {
				caCertPem: "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----",
			});
			assert.deepEqual(observedPorts, [443]);
		} finally {
			(https as { request: unknown }).request = origHttpsRequest;
		}
	});

	it("F-08: denteHwAgentServer blocks SSRF hosts on print endpoints and returns 400 for atol_v3", async () => {
		const srv = await hwAgent.startDenteHwAgentServer({
			port: 0,
			pairingToken: "synthetic-pairing-token-b444",
			printerBridge: {
				printEscPosReceipt: async () => ({ success: true }),
				printLabelRaw: async () => ({ success: true }),
			},
		});
		try {
			const headers = {
				"Content-Type": "application/json",
				"x-dente-agent-token": srv.pairingToken,
			};

			const escposRes = await fetch(`${srv.baseUrl}/api/hw/print-escpos`, {
				method: "POST",
				headers,
				body: JSON.stringify({ host: "8.8.8.8", port: 9100, text: "test" }),
			});
			assert.equal(escposRes.status, 403);
			const escposJson = (await escposRes.json()) as { errorCode?: string };
			assert.equal(escposJson.errorCode, "PRINT_HOST_FORBIDDEN");

			const labelRes = await fetch(`${srv.baseUrl}/api/hw/print-label`, {
				method: "POST",
				headers,
				body: JSON.stringify({ host: "1.1.1.1", port: 9100, rawBase64: "AA==" }),
			});
			assert.equal(labelRes.status, 403);
			const labelJson = (await labelRes.json()) as { errorCode?: string };
			assert.equal(labelJson.errorCode, "PRINT_HOST_FORBIDDEN");

			const badPortRes = await fetch(`${srv.baseUrl}/api/hw/print-escpos`, {
				method: "POST",
				headers,
				body: JSON.stringify({ host: "127.0.0.1", port: 99999, text: "test" }),
			});
			assert.equal(badPortRes.status, 400);

			const atolV3Res = await fetch(`${srv.baseUrl}/api/hw/kkt`, {
				method: "POST",
				headers,
				body: JSON.stringify({ protocol: "atol_v3", host: "127.0.0.1", port: 16732, action: "status" }),
			});
			assert.equal(atolV3Res.status, 400);
		} finally {
			await srv.close();
		}
	});

	it("F-13: routeResolver keeps patientId+subTab for #patients/<uuid>/finance, clears studio flags, preserves buildClinicHashUrl params & pricelist subTab", () => {
		const uuid = "550e8400-e29b-41d4-a716-446655440000";
		const patientFinance = resolveClinicRoute("", `#patients/${uuid}/finance`);
		assert.equal(patientFinance.view, "patients");
		assert.equal(patientFinance.entityId, uuid);
		assert.equal(patientFinance.subTab, "finance");

		const pricelist = resolveClinicRoute("", "#pricelist");
		assert.equal(pricelist.view, "pricelist");
		assert.equal(pricelist.subTab, "prices");
		assert.equal(primaryViewToAppView("pricelist"), "settings");

		const built = buildClinicHashUrl({
			view: "finance",
			studio: "cashbox",
			entityId: uuid,
			invoiceId: "inv-77",
			visitId: "vis-88",
			docId: "doc-99",
			shiftId: "shift-1",
			initialTab: "refunds",
			amountRub: 3200,
			studioParams: { customFlag: "alpha" },
		});
		assert.ok(built.includes("invoiceId=inv-77"));
		assert.ok(built.includes("visitId=vis-88"));
		assert.ok(built.includes("docId=doc-99"));
		assert.ok(built.includes("shiftId=shift-1"));
		assert.ok(built.includes("initialTab=refunds"));
		assert.ok(built.includes("amountRub=3200"));
		assert.ok(built.includes("customFlag=alpha"));

		for (const flag of ["cashbox", "copilot", "odontogram", "patientCard", "payroll", "sanpin", "telephony", "dms", "loyalty", "recalls", "warranty", "quickBooking"] as const) {
			assert.ok(STUDIO_QUERY_FLAGS.includes(flag), `Missing studio flag: ${flag}`);
			const next = withBrowserUrl(
				`https://crm.local/#patients/${uuid}/finance?${flag}=1`,
				() => clearStudioFromBrowserUrl(),
			);
			assert.equal(next.includes(`${flag}=1`), false, `Flag ${flag} leaked after close`);
			assert.ok(next.includes(`patientId=${uuid}`), `patientId lost when closing ${flag}`);
			assert.ok(next.includes("subTab=finance"), `subTab lost when closing ${flag}`);
		}
	});

	it("F-15: branchCacheNodeDaemon wipes legacy plaintext entities-cache.json when encryption key is unavailable", () => {
		const userDataDir = makeTempDir("dente-b444-cache-wipe-");
		const cacheDir = path.join(userDataDir, "branch-cache");
		fs.mkdirSync(cacheDir, { recursive: true });
		const cacheFile = path.join(cacheDir, "entities-cache.json");
		fs.writeFileSync(
			cacheFile,
			JSON.stringify({ entries: { patient: { "p-1": { fullName: "Тест Пациент" } } } }),
			"utf8",
		);
		assert.equal(fs.existsSync(cacheFile), true);

		const daemon = branchNodeMod.createBranchCacheNodeDaemon({
			userDataDir,
			cloudApiBaseUrl: "https://app.dentecrm.ru",
			clinicId: "clinic-1",
			deviceId: "dev-1",
			cacheEncryptionKey: null,
			getCacheEncryptionKey: () => null,
			fetchFn: async () => ({ ok: false, status: 503 }),
		});
		assert.equal(daemon.getStatus().cacheEncryptedAtRest, false);
		assert.equal(fs.existsSync(cacheFile), false, "Legacy plaintext entities-cache.json MUST be wiped");
	});
});
