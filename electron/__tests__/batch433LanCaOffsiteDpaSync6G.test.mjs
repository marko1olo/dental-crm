import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import autoBackupVaultRunner from "../src/autoBackupVaultRunner.cjs";
import { submitAutoJoinPin } from "../../apps/web/src/components/network/lanQrModal/lanConnectionHelpers.ts";
import {
	clearInMemoryStorageCache,
	safeLocalStorageGetItem,
} from "../../apps/web/src/lib/safeLocalStorage.ts";
import { getLegalDocument } from "../../apps/website/src/data/legalDocuments.ts";
import { buildControlPlaneCheckoutPayload } from "../../apps/website/src/lib/checkoutClient.ts";
import {
	computeDefaultDpaTextSha256,
	resolveAndVerifyDpaTextSha256,
} from "../../apps/control-plane/src/db/controlPlaneRowMappers.ts";
import {
	ControlPlaneBillingError,
	SaasCheckoutInputSchema,
} from "../../apps/control-plane/src/types/controlPlaneTypes.ts";
import { createRelayClient } from "../../deploy/services/booking-server/relayClient.js";

function createMemoryStorage() {
	const map = new Map();
	return {
		map,
		storage: {
			get length() {
				return map.size;
			},
			key: (i) => Array.from(map.keys())[i] ?? null,
			getItem: (k) => map.get(k) ?? null,
			setItem: (k, v) => {
				map.set(k, String(v));
			},
			removeItem: (k) => {
				map.delete(k);
			},
			clear: () => map.clear(),
		},
	};
}

function makeAutoJoinResponse(overrides = {}) {
	return new Response(
		JSON.stringify({
			ok: true,
			clinicToken: "tok-clinic-batch433",
			caCertPem: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n",
			join: { clinicToken: "tok-clinic-batch433", meshToken: "tok-mesh-batch433" },
			...overrides,
		}),
		{ status: 200, headers: { "Content-Type": "application/json" } },
	);
}

describe("Batch433 6G — LAN CA Fingerprint Guard, Offsite Backup URL Validation & DPA SHA-256 Contract", () => {
	const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const origLsDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const origFetch = globalThis.fetch;

	let mockLs;
	let trustedCalls;

	beforeEach(() => {
		clearInMemoryStorageCache();
		mockLs = createMemoryStorage();
		trustedCalls = [];
		Object.defineProperty(globalThis, "localStorage", {
			value: mockLs.storage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLs.storage,
				addEventListener: () => {},
				removeEventListener: () => {},
				denteDesktopNative: {
					trustLanCaCertificate: async (params) => {
						trustedCalls.push(params);
						return { ok: true, caFingerprintSha256: params.expectedFingerprintSha256 };
					},
				},
			},
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		clearInMemoryStorageCache();
		if (origWindowDesc) {
			Object.defineProperty(globalThis, "window", origWindowDesc);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
		if (origLsDesc) {
			Object.defineProperty(globalThis, "localStorage", origLsDesc);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	it("1. submitAutoJoinPin blocks missing or invalid caFingerprintSha256 before IPC and never persists tokens", async () => {
		const invalidFingerprints = [
			undefined,
			null,
			"",
			"   ",
			"abc123",
			"a".repeat(63),
			"a".repeat(65),
			"z".repeat(64),
			"aa:".repeat(31) + "aa",
		];

		for (const badFp of invalidFingerprints) {
			globalThis.fetch = async () => makeAutoJoinResponse({ caFingerprintSha256: badFp });
			const res = await submitAutoJoinPin("https://192.168.1.50:4443", "482910", "doctor");
			assert.equal(res.ok, false, `Expected rejection for caFingerprintSha256=${JSON.stringify(badFp)}`);
			assert.equal(
				res.message,
				"Главный компьютер не передал контрольный отпечаток сертификата — обновите код подключения и повторите.",
			);
			assert.equal(trustedCalls.length, 0, "trustLanCaCertificate MUST NOT be called without valid 64-hex fingerprint");
			assert.equal(safeLocalStorageGetItem("dente_clinic_token"), null);
			assert.equal(safeLocalStorageGetItem("dente_mesh_token"), null);
			assert.equal(safeLocalStorageGetItem("dente_lan_server_url"), null);
		}
	});

	it("2. submitAutoJoinPin trims and lowercases valid 64-hex fingerprint and ignores whitespace-only caCertPem", async () => {
		const upperHex = "A0B1C2D3".repeat(8);
		globalThis.fetch = async () => makeAutoJoinResponse({ caFingerprintSha256: `  ${upperHex}  ` });

		const okRes = await submitAutoJoinPin("https://192.168.1.50:4443", "482910", "doctor");
		assert.equal(okRes.ok, true);
		assert.equal(okRes.caTrusted, true);
		assert.equal(trustedCalls.length, 1);
		assert.equal(trustedCalls[0].expectedFingerprintSha256, upperHex.toLowerCase());
		assert.equal(trustedCalls[0].serverOrigin, "https://192.168.1.50:4443");
		assert.equal(safeLocalStorageGetItem("dente_clinic_token"), "tok-clinic-batch433");

		// Whitespace-only caCertPem on HTTPS in Electron MUST fail closed (Audit23 F-03) and never persist tokens
		trustedCalls = [];
		clearInMemoryStorageCache();
		mockLs.map.clear();
		globalThis.fetch = async () =>
			makeAutoJoinResponse({ caCertPem: "   \n  ", caFingerprintSha256: undefined });
		const blankPemRes = await submitAutoJoinPin("https://192.168.1.50:4443", "482910", "doctor");
		assert.equal(blankPemRes.ok, false);
		assert.equal(trustedCalls.length, 0);
		assert.equal(safeLocalStorageGetItem("dente_clinic_token"), null);
		assert.equal(safeLocalStorageGetItem("dente_lan_server_url"), null);
	});

	it("3. isSafeOffsiteBackupBaseUrl enforces https for remote hosts and blocks metadata, userinfo, wildcard, link-local, query/hash", () => {
		const allowedUrls = [
			"https://backup.dentecrm.ru",
			"https://192.168.1.50:4443",
			"https://dente.local:4443",
			"http://127.0.0.1:4100",
			"http://localhost:4100",
			"http://[::1]:4100",
			"http://10.0.0.5:4100",
			"http://172.16.5.2:4100",
			"http://192.168.1.50:4100",
		];
		for (const url of allowedUrls) {
			assert.equal(
				autoBackupVaultRunner.isSafeOffsiteBackupBaseUrl(url),
				true,
				`Expected allowed offsite backup URL: ${url}`,
			);
		}

		const blockedUrls = [
			"",
			"not-a-url",
			"http://backup.dentecrm.ru",
			"http://8.8.8.8:4100",
			"http://100.64.0.1:4100",
			"http://169.254.169.254",
			"https://169.254.169.254",
			"http://metadata.google.internal",
			"https://metadata.google.internal",
			"https://metadata.google.internal.",
			"https://metadata.goog",
			"https://sub.metadata.google.internal",
			"https://[::ffff:169.254.169.254]",
			"http://[::ffff:169.254.169.254]",
			"http://[::ffff:a9fe:a9fe]",
			"https://[::ffff:a9fe:0001]",
			"http://0.0.0.0:4100",
			"http://[::]:4100",
			"http://[fe80::1]:4100",
			"https://user:pass@backup.dentecrm.ru",
			"http://user:pass@127.0.0.1:4100",
			"file:///etc/passwd",
			"ftp://127.0.0.1:21",
			"javascript:alert(1)",
			"https://backup.dentecrm.ru?x=1",
			"https://backup.dentecrm.ru#frag",
		];
		for (const url of blockedUrls) {
			assert.equal(
				autoBackupVaultRunner.isSafeOffsiteBackupBaseUrl(url),
				false,
				`Expected blocked offsite backup URL: ${url}`,
			);
		}
	});

	it("4. triggerOffsiteBackupAndDeltaPush blocks untrusted URLs before network/lease and sends redirect:'error' on allowed URLs", async () => {
		let fetchCalls = 0;
		const healthyFreeMem = 2 * 1024 * 1024 * 1024;
		const untrustedTargets = [
			"http://evil.example.com",
			"http://169.254.169.254",
			"https://metadata.google.internal",
			"https://[::ffff:169.254.169.254]",
			"https://user:pass@backup.dentecrm.ru",
			"https://backup.dentecrm.ru?redirect=evil",
			"http://0.0.0.0:4100",
		];

		for (const badUrl of untrustedTargets) {
			const res = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
				nodeRole: "solo_local",
				apiBaseUrl: badUrl,
				authToken: "owner-tok-synth",
				freeMemoryBytes: healthyFreeMem,
				fetchFn: async () => {
					fetchCalls += 1;
					return new Response("{}", { status: 200 });
				},
			});
			assert.equal(res.ok, false, `Expected blocked result for ${badUrl}`);
			assert.equal(res.skipped, true);
			assert.equal(res.reason, "untrusted_api_base_url");
		}
		assert.equal(fetchCalls, 0, "Blocked URLs MUST never reach fetchFn");

		// Valid remote HTTPS target reaches fetchFn with redirect: "error"
		let capturedInit = null;
		let capturedUrl = "";
		const httpsOk = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "server_host",
			nodeId: "node-b433",
			mode: "delta",
			apiBaseUrl: "https://backup.dentecrm.ru/",
			authToken: "owner-tok-synth",
			freeMemoryBytes: healthyFreeMem,
			fetchFn: async (url, init) => {
				capturedUrl = String(url);
				capturedInit = init;
				return new Response(JSON.stringify({ ok: true, mode: "delta" }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		});
		assert.equal(httpsOk.ok, true);
		assert.equal(capturedUrl, "https://backup.dentecrm.ru/api/settings/backup/offsite-push");
		assert.equal(capturedInit?.redirect, "error");

		// Real loopback HTTP server end-to-end works cleanly
		const srv = http.createServer((req, res) => {
			req.resume();
			req.on("end", () => {
				res.writeHead(200, { "content-type": "application/json" });
				res.end(JSON.stringify({ ok: true, receivedPath: req.url }));
			});
		});
		await new Promise((r) => srv.listen(0, "127.0.0.1", r));
		const { port } = srv.address();
		try {
			const localRes = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
				nodeRole: "solo_local",
				nodeId: "local-b433",
				apiBaseUrl: `http://127.0.0.1:${port}`,
				authToken: "owner-tok-local",
				freeMemoryBytes: healthyFreeMem,
			});
			assert.equal(localRes.ok, true);
			assert.equal(localRes.data.receivedPath, "/api/settings/backup/offsite-push");
		} finally {
			await new Promise((r) => srv.close(r));
		}
	});

	it("5. Website checkout DPA version matches control-plane canonical text SHA-256 and omits dpaTextSha256 cleanly", () => {
		const payload = buildControlPlaneCheckoutPayload({
			clinicName: "Клиника Тест",
			inn: "7700000016",
			contactEmail: "owner@example.test",
			contactPhone: "+79001112233",
			planCode: "clinic",
			chairsCount: 4,
			months: 12,
			paymentMethod: "sbp",
		});
		assert.equal(Reflect.has(payload, "dpaTextSha256"), false);
		const schemaParsed = SaasCheckoutInputSchema.safeParse(payload);
		assert.equal(schemaParsed.success, true, "SaasCheckoutInputSchema must accept website payload without dpaTextSha256");

		const dpaDoc = getLegalDocument("dpa");
		assert.equal(payload.dpaVersion, dpaDoc.version);
		const lines = [dpaDoc.title, dpaDoc.version];
		for (const section of dpaDoc.sections) {
			lines.push(section.heading, ...section.paragraphs);
			if (section.bullets) {
				lines.push(...section.bullets.map((b) => `- ${b}`));
			}
		}
		const siteSha256 = crypto.createHash("sha256").update(lines.join("\n"), "utf8").digest("hex");
		const serverSha256 = computeDefaultDpaTextSha256(payload.dpaVersion);
		assert.equal(siteSha256, serverSha256);

		const resolved = resolveAndVerifyDpaTextSha256(payload.dpaVersion, undefined);
		assert.equal(resolved, siteSha256);

		assert.throws(
			() => resolveAndVerifyDpaTextSha256(payload.dpaVersion, "0".repeat(64)),
			(err) => err instanceof ControlPlaneBillingError && err.statusCode === 400 && err.code === "DPA_TEXT_SHA256_MISMATCH",
		);
	});

	it("6. booking-server relayClient sends ?clinicId= to cloud-relay /health and honors clinicConnected", async () => {
		const requestedUrls = [];
		const warnings = [];
		const makeClient = (clinicId, responder) =>
			createRelayClient({
				config: {
					cloudRelayUrl: "https://relay.example.test",
					relayClinicId: clinicId,
					relaySecret: "synthetic-relay-secret-batch433",
					bookingIntakePath: "/api/public/booking/create",
					clinicOrgId: clinicId,
					clinicInfo: { timezone: "Europe/Moscow" },
				},
				fetchImpl: async (url) => {
					requestedUrls.push(String(url));
					return responder();
				},
				logWarn: (msg) => warnings.push(msg),
			});

		const clinicId = "clinic-alpha_01";
		const connectedClient = makeClient(clinicId, () =>
			new Response(JSON.stringify({ ok: true, activeClinics: 1, clinicId, clinicConnected: true }), { status: 200 }),
		);
		assert.deepEqual(await connectedClient.isClinicOnline(), { online: true });
		assert.equal(requestedUrls.at(-1), "https://relay.example.test/health?clinicId=clinic-alpha_01");

		const disconnectedClient = makeClient(clinicId, () =>
			new Response(JSON.stringify({ ok: true, activeClinics: 2, clinicId, clinicConnected: false }), { status: 200 }),
		);
		assert.deepEqual(await disconnectedClient.isClinicOnline(), { online: false, reason: "clinic_offline" });

		const wrongClinicClient = makeClient(clinicId, () =>
			new Response(JSON.stringify({ ok: true, activeClinics: 2, clinicId: "clinic-other", clinicConnected: true }), { status: 200 }),
		);
		assert.deepEqual(await wrongClinicClient.isClinicOnline(), { online: false, reason: "clinic_offline" });

		const callsBeforeMissing = requestedUrls.length;
		const missingClient = makeClient("", () =>
			new Response(JSON.stringify({ ok: true, clinicConnected: true }), { status: 200 }),
		);
		assert.deepEqual(await missingClient.isClinicOnline(), { online: false, reason: "clinic_id_missing" });
		assert.equal(requestedUrls.length, callsBeforeMissing);
		assert.equal(warnings.length, 0);
	});
});
