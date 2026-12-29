import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { VkApiClient } from "../services/bots/VkApiClient.js";
import { runMdlpOutboxDaemon } from "../services/daemons/mdlpOutboxDaemon.js";
import { mdlpOutboxService } from "../services/mdlp/mdlpOutboxService.js";
import {
	createEmergencyAppointment,
	createFirstTimeAppointment,
} from "../routes/portal/kiosk/kioskPatientLookupHandlers.js";
import { handleLocalStorageUpload } from "../routes/lab/scansLocalStorageHandlers.js";
import { createDirectStorageSignature } from "../services/labScanDirectUpload.js";

describe("ROT-047: crypto-random IDs in prod API modules", () => {
	it("kiosk virtual guest IDs use hex entropy and stay unique across bursts", async () => {
		const emergencyIds = new Set<string>();
		const firstTimeIds = new Set<string>();
		for (let i = 0; i < 40; i++) {
			const emg = await createEmergencyAppointment("org-test", "guest-1", "Боль");
			const first = await createFirstTimeAppointment("org-test", "guest-2", "Тест");
			assert.ok(emg?.id);
			assert.ok(first?.id);
			assert.match(emg.id, /^emg-[0-9a-z]+-[0-9a-f]{6}$/);
			assert.match(first.id, /^first-[0-9a-z]+-[0-9a-f]{6}$/);
			emergencyIds.add(emg.id);
			firstTimeIds.add(first.id);
		}
		assert.equal(emergencyIds.size, 40);
		assert.equal(firstTimeIds.size, 40);
	});

	it("mdlpOutboxDaemon generates crypto-hex workerId when omitted", async () => {
		const capturedWorkerIds: string[] = [];
		const origFetch = mdlpOutboxService.fetchPendingBatch;
		mdlpOutboxService.fetchPendingBatch = async (_batchSize, workerId) => {
			assert.ok(workerId, "workerId must be passed to fetchPendingBatch");
			capturedWorkerIds.push(workerId);
			return [];
		};
		try {
			await runMdlpOutboxDaemon({ batchSize: 1 });
			await runMdlpOutboxDaemon({ batchSize: 1 });
		} finally {
			mdlpOutboxService.fetchPendingBatch = origFetch;
		}
		assert.equal(capturedWorkerIds.length, 2);
		for (const id of capturedWorkerIds) {
			assert.match(id, /^outbox_worker_\d+_[0-9a-f]{8}$/);
		}
		assert.notEqual(capturedWorkerIds[0], capturedWorkerIds[1]);
	});

	it("VkApiClient.sendMessage sends positive 31-bit random_id in VK API POST body (not URL query)", async () => {
		const capturedRandomIds: number[] = [];
		const origFetch = globalThis.fetch;
		globalThis.fetch = async (input, init) => {
			const url = new URL(String(input));
			assert.equal(url.origin + url.pathname, "https://api.vk.com/method/messages.send");
			assert.equal(url.searchParams.has("access_token"), false, "access_token must not leak into URL query");
			assert.equal(url.searchParams.has("random_id"), false, "random_id must be sent in POST body");
			assert.equal(init?.method, "POST");
			const contentType = new Headers(init?.headers).get("content-type") ?? "";
			assert.match(contentType, /application\/x-www-form-urlencoded/i);
			const bodyParams = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
			assert.equal(bodyParams.get("v"), "5.199");
			assert.equal(bodyParams.get("user_id"), "12345");
			assert.equal(bodyParams.get("message"), "Напоминание о визите");
			assert.equal(bodyParams.get("access_token"), "real_vk_test_token_123");
			const rid = Number(bodyParams.get("random_id"));
			assert.ok(Number.isInteger(rid));
			assert.ok(rid >= 1 && rid < 2_147_483_647, `random_id out of range: ${rid}`);
			capturedRandomIds.push(rid);
			return new Response(JSON.stringify({ response: 777 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		try {
			for (let i = 0; i < 10; i++) {
				const res = await VkApiClient.sendMessage("real_vk_test_token_123", "12345", "Напоминание о визите");
				assert.equal(res.ok, true);
				assert.equal(res.messageId, 777);
			}
		} finally {
			globalThis.fetch = origFetch;
		}
		assert.equal(new Set(capturedRandomIds).size, 10);
	});

	it("scansLocalStorageHandlers writes and renames uploaded payload without leftover .tmp files", async () => {
		const prevCwd = process.cwd();
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-lab-upload-"));
		const prevSecret = process.env.DENTE_LAB_STORAGE_SECRET;
		process.env.DENTE_LAB_STORAGE_SECRET = "synthetic-rot047-secret-key-for-unit-test";
		process.chdir(tmpRoot);
		const app = Fastify();
		try {
			app.addContentTypeParser("application/octet-stream", (_req, payload, done) => {
				done(null, payload);
			});
			app.put("/upload", handleLocalStorageUpload);
			const storageKey = "org_testorg/lab_orders/order_1/scan.stl";
			const exp = Math.floor(Date.now() / 1000) + 120;
			const sig = createDirectStorageSignature({ storageKey, action: "upload", expiresAtSeconds: exp });
			const res = await app.inject({
				method: "PUT",
				url: `/upload?key=${encodeURIComponent(storageKey)}&exp=${exp}&sig=${sig}`,
				headers: { "content-type": "application/octet-stream" },
				payload: Readable.from(Buffer.from("solid test\nendsolid test\n")),
			});
			assert.equal(res.statusCode, 200);
			const json = res.json();
			assert.equal(json.success, true);
			assert.ok(json.bytesWritten > 0);
			const targetDir = path.dirname(String(json.storedPath));
			const entries = fs.readdirSync(targetDir);
			assert.deepEqual(entries, ["scan.stl"]);
			fs.rmSync(String(json.storedPath), { force: true });
		} finally {
			await app.close();
			process.chdir(prevCwd);
			fs.rmSync(tmpRoot, { recursive: true, force: true });
			if (prevSecret !== undefined) process.env.DENTE_LAB_STORAGE_SECRET = prevSecret;
			else delete process.env.DENTE_LAB_STORAGE_SECRET;
		}
	});
});
