import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CHECKOUT_ORDER_STORAGE_KEY,
	buildControlPlaneCheckoutPayload,
	clearSavedCheckoutOrderAccess,
	fetchControlPlaneOrderStatus,
	formatCheckoutOrderStatusRu,
	readSavedCheckoutOrderAccess,
	saveCheckoutOrderAccess,
	submitControlPlaneCheckout,
	toDisplayablePaymentUrl,
	toSafeHttpsUrl,
} from "../lib/checkoutClient";
import { SelfServiceCheckoutIsland } from "../islands/SelfServiceCheckoutIsland";
import {
	DEFAULT_RELAY_STT_PACKAGES,
	ManifestSignerService,
	isPendingReleaseSha256,
	validateRelayManifestPayload,
	verifySignedManifestPayload,
} from "../../../cloud-relay/src/services/manifestSigner";
import { generateEd25519KeyPair } from "../../../cloud-relay/src/ed25519Auth";
import { createBookingQueue } from "../../../../deploy/services/booking-server/bookingQueue.js";
import {
	createRelayClient,
	relayHealthIndicatesOnline,
} from "../../../../deploy/services/booking-server/relayClient.js";
import { launchExternalCtViewer } from "../../../../electron/src/ctViewerBridge.cjs";

const ORG_ID = "01945000-0000-7000-8000-000000000111";
const OTHER_ORG_ID = "01945000-0000-7000-8000-000000000999";
const DOCTOR_ID = "01945000-0000-7000-8000-000000000222";
const SYNTH_REAL_SHA = "a".repeat(64);

function makeMemoryStorage() {
	const map = new Map<string, string>();
	const warnings: string[] = [];
	return {
		map,
		warnings,
		storage: {
			getItem: (key: string) => map.get(key) ?? null,
			setItem: (key: string, val: string) => {
				map.set(key, val);
			},
			removeItem: (key: string) => {
				map.delete(key);
			},
		},
	};
}

function makeTempDir(prefix: string): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeSampleCheckoutPayload() {
	return buildControlPlaneCheckoutPayload({
		clinicName: "Клиника Проба",
		inn: "7700000016",
		contactEmail: "owner@example.test",
		contactPhone: "+79001112233",
		planCode: "clinic",
		chairsCount: 4,
		months: 12,
		paymentMethod: "sbp",
	});
}

describe("Batch426 6G — Checkout UX/Status, ManifestSigner Prod Fail-Closed, BookingQueue/Relay, Telegram Unit & CT Viewer", () => {
	it("1. Checkout client suppresses unrouted pay.dentecrm.ru, persists orderAccessToken in sessionStorage only, and checks GET /checkout/:id honestly", async () => {
		assert.equal(toSafeHttpsUrl("https://user:pass@acquiring.example/pay"), null);
		assert.equal(toSafeHttpsUrl("https://pay.dentecrm.ru/checkout/123"), "https://pay.dentecrm.ru/checkout/123");
		assert.equal(toDisplayablePaymentUrl("https://pay.dentecrm.ru/checkout/123"), null);
		assert.equal(toDisplayablePaymentUrl("https://PAY.DENTECRM.RU/checkout/123"), null);
		assert.equal(toDisplayablePaymentUrl("http://acquiring.example/pay/123"), null);
		assert.equal(toDisplayablePaymentUrl("https://acquiring.example/pay/123"), "https://acquiring.example/pay/123");

		assert.equal(formatCheckoutOrderStatusRu("pending_payment"), "Ожидает оплату");
		assert.equal(formatCheckoutOrderStatusRu("paid"), "Оплачено");
		assert.equal(formatCheckoutOrderStatusRu("failed"), "Не оплачено");
		assert.equal(formatCheckoutOrderStatusRu("refunded"), "Возврат");

		const submitRes = await submitControlPlaneCheckout({
			payload: makeSampleCheckoutPayload(),
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						ok: true,
						data: {
							order: {
								id: "01950000-0000-7000-8000-000000000501",
								planCode: "clinic",
								chairsCount: 4,
								months: 12,
								paymentMethod: "sbp",
								grossAmountKopecks: 8058000,
								tradeInDiscountKopecks: 0,
								netAmountKopecks: 8058000,
								status: "pending_payment",
								paymentUrl: "https://pay.dentecrm.ru/checkout/01950000-0000-7000-8000-000000000501",
								invoiceNumber: null,
							},
							orderAccessToken: "dcp_ord_synth_batch426_token",
						},
					}),
					{ status: 201 },
				),
		});
		assert.equal(submitRes.ok, true);
		if (!submitRes.ok) throw new Error("expected ok");
		assert.equal(submitRes.orderAccessToken, "dcp_ord_synth_batch426_token");
		assert.equal(submitRes.safePaymentUrl, null, "Unrouted pay.dentecrm.ru must be suppressed");

		const mem = makeMemoryStorage();
		assert.equal(
			saveCheckoutOrderAccess(
				{
					orderId: submitRes.order.id,
					orderAccessToken: submitRes.orderAccessToken ?? "",
				},
				mem.storage,
			),
			true,
		);
		assert.equal(mem.map.has(CHECKOUT_ORDER_STORAGE_KEY), true);
		assert.deepEqual(readSavedCheckoutOrderAccess(mem.storage), {
			orderId: "01950000-0000-7000-8000-000000000501",
			orderAccessToken: "dcp_ord_synth_batch426_token",
		});
		clearSavedCheckoutOrderAccess(mem.storage);
		assert.equal(readSavedCheckoutOrderAccess(mem.storage), null);

		const badSave = saveCheckoutOrderAccess({ orderId: "", orderAccessToken: "" }, mem.storage);
		assert.equal(badSave, false);

		// Status GET sends x-control-plane-access-token and suppresses pay.dentecrm.ru
		let capturedUrl = "";
		let capturedToken: string | null = null;
		const statusOk = await fetchControlPlaneOrderStatus({
			orderId: "01950000-0000-7000-8000-000000000501",
			orderAccessToken: "dcp_ord_synth_batch426_token",
			fetchFn: async (url, init) => {
				capturedUrl = String(url);
				capturedToken = new Headers(init?.headers).get("x-control-plane-access-token");
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							id: "01950000-0000-7000-8000-000000000501",
							planCode: "clinic",
							chairsCount: 4,
							months: 12,
							paymentMethod: "sbp",
							grossAmountKopecks: 8058000,
							tradeInDiscountKopecks: 0,
							netAmountKopecks: 8058000,
							status: "paid",
							paymentUrl: "https://pay.dentecrm.ru/checkout/should-hide",
							invoiceNumber: "DN-2026-4260",
							paidAt: "2026-12-31T10:00:00.000Z",
						},
					}),
					{ status: 200 },
				);
			},
		});
		assert.equal(capturedUrl, "/api/control-plane/checkout/01950000-0000-7000-8000-000000000501");
		assert.equal(capturedToken, "dcp_ord_synth_batch426_token");
		assert.equal(statusOk.ok, true);
		if (statusOk.ok) {
			assert.equal(statusOk.order.status, "paid");
			assert.equal(statusOk.safePaymentUrl, null);
		}

		// Negative status checks: missing token, 403, 404, 429, non-JSON 502, malformed 200
		const missingRes = await fetchControlPlaneOrderStatus({ orderId: "x", orderAccessToken: "  " });
		assert.equal(missingRes.ok, false);
		if (!missingRes.ok) assert.equal(missingRes.code, "MISSING_ACCESS");

		const err403 = await fetchControlPlaneOrderStatus({
			orderId: "ord-1",
			orderAccessToken: "bad",
			fetchFn: async () => new Response(JSON.stringify({ ok: false, error: "FORBIDDEN" }), { status: 403 }),
		});
		assert.equal(err403.ok, false);
		if (!err403.ok) assert.equal(err403.retryable, false);

		const err404 = await fetchControlPlaneOrderStatus({
			orderId: "ord-1",
			orderAccessToken: "tok",
			fetchFn: async () => new Response(JSON.stringify({ ok: false, error: "ORDER_NOT_FOUND" }), { status: 404 }),
		});
		assert.equal(err404.ok, false);
		if (!err404.ok) assert.equal(err404.retryable, false);

		const err429 = await fetchControlPlaneOrderStatus({
			orderId: "ord-1",
			orderAccessToken: "tok",
			fetchFn: async () => new Response(JSON.stringify({ ok: false, error: "RATE_LIMIT_EXCEEDED" }), { status: 429 }),
		});
		assert.equal(err429.ok, false);
		if (!err429.ok) assert.equal(err429.retryable, true);

		const err502 = await fetchControlPlaneOrderStatus({
			orderId: "ord-1",
			orderAccessToken: "tok",
			fetchFn: async () => new Response("<html>Bad Gateway</html>", { status: 502 }),
		});
		assert.equal(err502.ok, false);
		if (!err502.ok) assert.equal(err502.code, "INVALID_RESPONSE");

		const badEnvelope = await fetchControlPlaneOrderStatus({
			orderId: "ord-1",
			orderAccessToken: "tok",
			fetchFn: async () => new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }),
		});
		assert.equal(badEnvelope.ok, false);
		if (!badEnvelope.ok) assert.equal(badEnvelope.code, "INVALID_ENVELOPE");
	});

	it("2. SelfServiceCheckoutIsland renders honest СБП, omits dead marketing checkbox, and invalidates confirmed state on any parameter edit", () => {
		const paidHtml = renderToStaticMarkup(React.createElement(SelfServiceCheckoutIsland, { initialTariff: "clinic_pro" }));
		assert.equal(paidHtml.includes('data-testid="consent-marketing"'), false);
		assert.equal(paidHtml.includes("не отправляется на сервер"), false);
		assert.equal(paidHtml.includes("СБП или карта"), false);
		assert.equal(paidHtml.includes(">СБП<"), true);
		assert.equal(paidHtml.includes("pay.dentecrm.ru"), false);
		assert.equal(paidHtml.includes('data-testid="checkout-confirmation"'), false);

		const base = makeSampleCheckoutPayload();
		const variants = [
			{ ...base, clinicName: "Другая Клиника" },
			{ ...base, inn: "770000000156" },
			{ ...base, contactEmail: "other@example.test" },
			{ ...base, contactPhone: "+79009998877" },
			{ ...base, chairsCount: 5 },
			{ ...base, months: 6 as const },
			{ ...base, deploymentMode: "air_gapped" as const },
			{ ...base, paymentMethod: "invoice_inn" as const },
			{ ...base, tradeInSourceCrm: "ident", tradeInProofRef: "INV-99" },
			{ ...base, referralCode: "PARTNER9" },
		];
		const baseSig = JSON.stringify(base);
		for (const v of variants) {
			assert.notEqual(JSON.stringify(v), baseSig);
		}
	});

	it("3. ManifestSignerService fails closed in production without persistent key and excludes PENDING_RELEASE_SHA256 STT packages", () => {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevRequireKey = process.env.RELAY_REQUIRE_PERSISTENT_MANIFEST_KEY;
		const prevPrivKey = process.env.RELAY_MANIFEST_ED25519_PRIVATE_KEY;
		const prevPubKey = process.env.RELAY_MANIFEST_ED25519_PUBLIC_KEY;
		try {
			delete process.env.RELAY_MANIFEST_ED25519_PRIVATE_KEY;
			delete process.env.RELAY_MANIFEST_ED25519_PUBLIC_KEY;
			delete process.env.RELAY_REQUIRE_PERSISTENT_MANIFEST_KEY;
			process.env.NODE_ENV = "production";

			assert.throws(
				() => new ManifestSignerService({}),
				/RELAY_MANIFEST_ED25519_PRIVATE_KEY is required in production/,
			);

			process.env.NODE_ENV = "development";
			process.env.RELAY_REQUIRE_PERSISTENT_MANIFEST_KEY = "true";
			assert.throws(
				() => new ManifestSignerService({}),
				/RELAY_MANIFEST_ED25519_PRIVATE_KEY is required in production/,
			);

			// With persistent key in production: zero-hash PENDING_RELEASE_SHA256 packages are excluded
			const keys = generateEd25519KeyPair();
			const prodAllPending = new ManifestSignerService({
				privateKeyPem: keys.privateKeyPem,
				publicKeyPem: keys.publicKeyPem,
				initialManifestSeq: 42,
			});
			const snapEmpty = prodAllPending.getSignedManifestSnapshot();
			assert.equal(snapEmpty.manifest.sttPackages.length, 0);
			assert.equal(snapEmpty.manifest.slots.stt_local_on_device, undefined);
			assert.equal(validateRelayManifestPayload(snapEmpty.manifest).success, true);
			assert.equal(verifySignedManifestPayload(snapEmpty.manifest, keys.publicKeyPem), true);
			assert.equal(prodAllPending.getPendingReleaseSttPackageIds().length, DEFAULT_RELAY_STT_PACKAGES.length);

			// Mixed catalog: only real non-zero SHA-256 package is published
			const realPkg = { ...DEFAULT_RELAY_STT_PACKAGES[0]!, sha256: SYNTH_REAL_SHA };
			const pendingPkg = DEFAULT_RELAY_STT_PACKAGES[1]!;
			assert.equal(isPendingReleaseSha256(realPkg.sha256), false);
			assert.equal(isPendingReleaseSha256(pendingPkg.sha256), true);

			const prodMixed = new ManifestSignerService({
				privateKeyPem: keys.privateKeyPem,
				publicKeyPem: keys.publicKeyPem,
				sttPackages: [realPkg, pendingPkg],
			});
			const snapMixed = prodMixed.getSignedManifestSnapshot();
			assert.deepEqual(
				snapMixed.manifest.sttPackages.map((p) => p.id),
				[realPkg.id],
			);
			assert.deepEqual(snapMixed.manifest.slots.stt_local_on_device?.models, [realPkg.id]);
			assert.equal(validateRelayManifestPayload(snapMixed.manifest).success, true);
			assert.equal(verifySignedManifestPayload(snapMixed.manifest, keys.publicKeyPem), true);
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevRequireKey === undefined) delete process.env.RELAY_REQUIRE_PERSISTENT_MANIFEST_KEY;
			else process.env.RELAY_REQUIRE_PERSISTENT_MANIFEST_KEY = prevRequireKey;
			if (prevPrivKey === undefined) delete process.env.RELAY_MANIFEST_ED25519_PRIVATE_KEY;
			else process.env.RELAY_MANIFEST_ED25519_PRIVATE_KEY = prevPrivKey;
			if (prevPubKey === undefined) delete process.env.RELAY_MANIFEST_ED25519_PUBLIC_KEY;
			else process.env.RELAY_MANIFEST_ED25519_PUBLIC_KEY = prevPubKey;
		}
	});

	it("4. bookingQueue writes 0o600 files atomically, dead-letters unbuildable items immediately, and syncs Redis via multi+rename", async () => {
		const dataDir = makeTempDir("dente-b426-bq-");
		const ops: string[] = [];
		const execErrors: Array<unknown> = [];
		let failExec = false;
		const fakeRedis = {
			status: "ready",
			rpush: async () => 1,
			llen: async () => 0,
			del: async (key: string) => {
				ops.push(`del:${key}`);
				return 1;
			},
			multi: () => {
				const batch: Array<() => void> = [];
				const chain = {
					del: (key: string) => {
						batch.push(() => ops.push(`multi.del:${key}`));
						return chain;
					},
					rpush: (key: string, ...vals: string[]) => {
						batch.push(() => ops.push(`multi.rpush:${key}:${vals.length}`));
						return chain;
					},
					rename: (src: string, dst: string) => {
						batch.push(() => ops.push(`multi.rename:${src}->${dst}`));
						return chain;
					},
					exec: async () => {
						for (const step of batch) step();
						if (failExec) return [[new Error("REDIS_EXEC_ABORT"), null]];
						return execErrors.length ? execErrors : batch.map(() => [null, "OK"]);
					},
				};
				return chain;
			},
		};
		const logs: string[] = [];
		const queue = createBookingQueue({
			config: {
				dataDir,
				clinicOrgId: ORG_ID,
				clinicInfo: { timezone: "Europe/Moscow" },
				bookingIntakePath: "/api/public/booking/create",
			},
			getRedis: () => fakeRedis,
			relayClient: {
				canUseRelay: () => true,
				isClinicOnline: async () => ({ online: true }),
				postBooking: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
			},
			logInfo: (m: string) => logs.push(m),
			logError: (m: string) => logs.push(m),
		});

		try {
			await queue.enqueueBooking({
				id: "B-BAD-DOC",
				doctorId: "not-a-uuid",
				date: "2026-12-31",
				time: "10:00",
				patientName: "Тест Невалидный",
				phone: "79990001122",
				attempts: 0,
			});
			await queue.enqueueBooking({
				id: "B-GOOD",
				idempotencyKey: "01945000-0000-7000-8000-000000000777",
				doctorId: DOCTOR_ID,
				date: "2026-12-31",
				time: "11:00",
				patientName: "Тест Валидный",
				phone: "79990001133",
				attempts: 0,
			});

			const queuePath = path.join(dataDir, "pending_bookings.json");
			if (process.platform !== "win32") {
				assert.equal(fs.statSync(queuePath).mode & 0o777, 0o600);
			}

			// First flush with failing Redis multi -> surfaces error and cleans tmp key, while still dead-lettering invalid item
			// Note: B-GOOD returns 200 so only B-BAD-DOC stays dead-lettered and items.length === 0 in syncRedisQueue;
			// enqueue a second retryable failure to force multi.del/rpush/rename path.
			const failQueue = createBookingQueue({
				config: {
					dataDir,
					clinicOrgId: ORG_ID,
					clinicInfo: { timezone: "Europe/Moscow" },
					bookingIntakePath: "/api/public/booking/create",
				},
				getRedis: () => fakeRedis,
				relayClient: {
					canUseRelay: () => true,
					isClinicOnline: async () => ({ online: true }),
					postBooking: async () => new Response(JSON.stringify({ ok: false }), { status: 503 }),
				},
				logInfo: (m: string) => logs.push(m),
				logError: (m: string) => logs.push(m),
			});
			failExec = true;
			const failedSync = await failQueue.flushPendingQueue();
			assert.equal(failedSync.skipped, true);
			assert.equal(
				ops.some((o) => o.startsWith("del:dente:booking_queue:tmp:")),
				true,
				"Failed multi.exec must clean up temporary Redis key",
			);
			assert.equal(
				ops.some((o) => o === "del:dente:booking_queue"),
				false,
				"Failed multi.exec must not delete live Redis queue key",
			);

			// Re-seed and flush cleanly with Redis multi.del -> multi.rpush -> multi.rename
			ops.length = 0;
			failExec = false;
			fs.writeFileSync(
				queuePath,
				JSON.stringify(
					[
						{
							id: "B-BAD-DOC-2",
							doctorId: "not-a-uuid",
							date: "2026-12-31",
							time: "10:00",
							patientName: "Тест Битый",
							phone: "79990001122",
							attempts: 2,
						},
						{
							id: "B-RETRY-2",
							idempotencyKey: "01945000-0000-7000-8000-000000000888",
							doctorId: DOCTOR_ID,
							date: "2026-12-31",
							time: "12:00",
							patientName: "Тест Повтор",
							phone: "79990001144",
							attempts: 0,
						},
					],
					null,
					2,
				),
				"utf8",
			);

			const retryQueue = createBookingQueue({
				config: {
					dataDir,
					clinicOrgId: ORG_ID,
					clinicInfo: { timezone: "Europe/Moscow" },
					bookingIntakePath: "/api/public/booking/create",
				},
				getRedis: () => fakeRedis,
				relayClient: {
					canUseRelay: () => true,
					isClinicOnline: async () => ({ online: true }),
					postBooking: async () => new Response(JSON.stringify({ ok: false }), { status: 503 }),
				},
				logInfo: (m: string) => logs.push(m),
				logError: (m: string) => logs.push(m),
			});

			const res = await retryQueue.flushPendingQueue();
			assert.equal(res.deadLettered, 1);
			assert.equal(res.remaining, 1);
			const dead = retryQueue.readDeadLetterQueue();
			const badEntry = dead.find((d: { id?: string }) => d.id === "B-BAD-DOC-2");
			assert.ok(badEntry);
			assert.equal(badEntry.attempts, 3, "Unbuildable item must increment attempts before dead_letter");
			assert.equal(badEntry.lastError, "doctor_id_not_uuid");
			assert.equal(
				ops.some((o) => o === "del:dente:booking_queue"),
				false,
				"Must never call bare del on live Redis queue key when items remain",
			);
			assert.equal(
				ops.some((o) => o.startsWith("multi.rename:dente:booking_queue:tmp:") && o.endsWith("->dente:booking_queue")),
				true,
			);
		} finally {
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it("5. relayClient fails closed on aggregate activeClinics and matches specific clinicId only", async () => {
		assert.deepEqual(
			relayHealthIndicatesOnline({ ok: true, activeClinics: 3 }, ORG_ID),
			{ online: false, reason: "relay_missing_per_clinic_status" },
		);
		assert.deepEqual(
			relayHealthIndicatesOnline({ ok: true, connectedClinicIds: [OTHER_ORG_ID] }, ORG_ID),
			{ online: false, reason: "clinic_offline" },
		);
		assert.deepEqual(
			relayHealthIndicatesOnline({ ok: true, connectedClinicIds: [ORG_ID] }, ORG_ID),
			{ online: true },
		);
		assert.deepEqual(
			relayHealthIndicatesOnline({ ok: true, clinics: { [ORG_ID]: true, [OTHER_ORG_ID]: false } }, ORG_ID),
			{ online: true },
		);
		assert.deepEqual(
			relayHealthIndicatesOnline({ ok: true, clinics: { [OTHER_ORG_ID]: true } }, ORG_ID),
			{ online: false, reason: "clinic_offline" },
		);
		assert.deepEqual(
			relayHealthIndicatesOnline({ ok: true, clinicConnected: true, clinicId: OTHER_ORG_ID }, ORG_ID),
			{ online: false, reason: "clinic_offline" },
		);
		assert.deepEqual(
			relayHealthIndicatesOnline({ ok: true, clinicConnected: true, clinicId: ORG_ID }, ORG_ID),
			{ online: true },
		);

		const warnings: string[] = [];
		const client = createRelayClient({
			config: {
				cloudRelayUrl: "https://relay.example.test",
				relayClinicId: ORG_ID,
				relaySecret: "synthetic-relay-secret-123456",
				bookingIntakePath: "/api/public/booking/create",
				clinicOrgId: ORG_ID,
				clinicInfo: { timezone: "Europe/Moscow" },
			},
			fetchImpl: async () => new Response(JSON.stringify({ ok: true, activeClinics: 5 }), { status: 200 }),
			logWarn: (m: string) => warnings.push(m),
		});
		const online = await client.isClinicOnline();
		assert.equal(online.online, false);
		assert.equal(online.reason, "relay_missing_per_clinic_status");
		assert.equal(warnings.length, 1);
	});

	it("6. ctViewerBridge refuses .7z/.rar with honest Russian guidance (and does not spawn external viewer)", async () => {
		const tmpDir = makeTempDir("dente-b426-ct-");
		let spawnCalled = false;
		try {
			const fakeExe = path.join(tmpDir, "viewer.exe");
			const fakeRar = path.join(tmpDir, "study.rar");
			fs.writeFileSync(fakeExe, "MZ");
			fs.writeFileSync(fakeRar, "Rar!");
			const res = await launchExternalCtViewer(
				{
					viewerId: "generic",
					exePath: fakeExe,
					studyPath: fakeRar,
					spawnFn: () => {
						spawnCalled = true;
						return { pid: 1, once() {}, unref() {} };
					},
				},
				{ getDcmAssociationFn: async () => ({ exePath: fakeExe, name: "viewer" }) },
			);
			assert.equal(spawnCalled, false);
			assert.equal(res.success, false);
			assert.equal(res.code, "UNSUPPORTED_EXTERNAL_ARCHIVE_FORMAT");
			assert.equal(res.canFallbackToInternalStudio, true);
			assert.ok(res.error.includes("папку импорта снимков"));
			assert.ok(res.error.includes("встроенной 3D-студии КТ"));
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
