import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { registerAmbientMusicRoutes } from "../../routes/ambientMusicRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER } from "../../security/identity.js";
import {
	clearAmbientManifestCacheForTests,
	parseByteRange,
} from "../../services/audio/ambientMusicLibraryService.js";
import { signToken } from "../../utils/cryptoHelper.js";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function buildClinicAuthHeaders(organizationId: string): Record<string, string> {
	const token = signToken({ organizationId, type: "clinic" }, authTokenSecret(), 3600);
	return {
		[CLINIC_TOKEN_HEADER]: token,
		Authorization: `Bearer ${token}`,
	};
}

describe("Ambient Music Routes (MA-1 Byte-Range Streaming & Isolation)", () => {
	let tempRoot = "";
	let packsDir = "";
	let outsideDir = "";
	let sampleAudioBytes: Buffer;
	let sampleM4aBytes: Buffer;
	let customOrgBBytes: Buffer;

	before(() => {
		clearAmbientManifestCacheForTests();
		resetAuthSecretCacheForTests();

		tempRoot = mkdtempSync(path.join(tmpdir(), "dente-ambient-routes-test-"));
		packsDir = path.join(tempRoot, "packs");
		outsideDir = path.join(tempRoot, "outside");
		mkdirSync(path.join(packsDir, "tracks"), { recursive: true });
		mkdirSync(path.join(packsDir, "custom", ORG_B, "tracks"), { recursive: true });
		mkdirSync(outsideDir, { recursive: true });

		// 32 deterministic bytes representing OggS stream payload
		sampleAudioBytes = Buffer.from("OggS-0123456789-ABCDEFGHIJKLMNOP", "utf8");
		sampleM4aBytes = Buffer.from("\x00\x00\x00\x18ftypM4A -stream-body", "latin1");
		customOrgBBytes = Buffer.from("OggS-ORG-B-PRIVATE-CLINIC-TRACK!", "utf8");

		writeFileSync(path.join(packsDir, "tracks", "calm_morning.ogg"), sampleAudioBytes);
		writeFileSync(path.join(packsDir, "tracks", "calm_morning.m4a"), sampleM4aBytes);
		writeFileSync(
			path.join(packsDir, "custom", ORG_B, "tracks", "org_b_only.ogg"),
			customOrgBBytes,
		);

		const outsideSecret = path.join(outsideDir, "secret.ogg");
		writeFileSync(outsideSecret, Buffer.from("OggS-OUTSIDE-SECRET"));
		try {
			symlinkSync(outsideSecret, path.join(packsDir, "tracks", "escape_link.ogg"));
		} catch {
			// Windows without Developer Mode may disallow symlinks; manifest still covers escape protection
		}

		const sha = createHash("sha256").update(sampleAudioBytes).digest("hex");
		const shaB = createHash("sha256").update(customOrgBBytes).digest("hex");

		writeFileSync(
			path.join(packsDir, "manifest.json"),
			JSON.stringify({
				schemaVersion: 1,
				generatedAt: "2026-12-07T10:00:00.000Z",
				targetLufs: -18,
				tracks: [
					{
						id: "calm_morning",
						title: "Calm Morning",
						artistLabel: "DENTE Ambient",
						mood: "morning_light",
						bpm: 76,
						durationSec: 120,
						lufs: -18,
						licenseKind: "google_lyria_commercial_free",
						sha256: sha,
						opusFile: "tracks/calm_morning.ogg",
						m4aFile: "tracks/calm_morning.m4a",
					},
					{
						id: "escape_track",
						title: "Escape Probe",
						artistLabel: "Probe",
						mood: "custom",
						bpm: null,
						durationSec: 60,
						lufs: -18,
						licenseKind: "cc0",
						sha256: sha,
						opusFile: "../outside/secret.ogg",
						m4aFile: null,
					},
					{
						id: "symlink_escape_track",
						title: "Symlink Probe",
						artistLabel: "Probe",
						mood: "custom",
						bpm: null,
						durationSec: 60,
						lufs: -18,
						licenseKind: "cc0",
						sha256: sha,
						opusFile: "tracks/escape_link.ogg",
						m4aFile: null,
					},
				],
			}),
		);

		writeFileSync(
			path.join(packsDir, "custom", ORG_B, "manifest.json"),
			JSON.stringify({
				schemaVersion: 1,
				generatedAt: "2026-12-07T10:00:00.000Z",
				targetLufs: -18,
				tracks: [
					{
						id: "org_b_only",
						title: "Org B Private",
						artistLabel: "Clinic B",
						mood: "custom",
						bpm: null,
						durationSec: 90,
						lufs: -18,
						licenseKind: "clinic_custom",
						sha256: shaB,
						opusFile: "tracks/org_b_only.ogg",
						m4aFile: null,
					},
				],
			}),
		);
	});

	after(() => {
		clearAmbientManifestCacheForTests();
		if (tempRoot) {
			rmSync(tempRoot, { recursive: true, force: true });
		}
	});

	it("parses HTTP Range headers accurately and rejects invalid ranges", () => {
		assert.deepEqual(parseByteRange(undefined, 100), { isPartial: false });
		assert.deepEqual(parseByteRange("bytes=0-9", 100), {
			isPartial: true,
			start: 0,
			end: 9,
			chunkSize: 10,
		});
		assert.deepEqual(parseByteRange("bytes=90-", 100), {
			isPartial: true,
			start: 90,
			end: 99,
			chunkSize: 10,
		});
		assert.deepEqual(parseByteRange("bytes=-15", 100), {
			isPartial: true,
			start: 85,
			end: 99,
			chunkSize: 15,
		});
		assert.deepEqual(parseByteRange("bytes=50-500", 100), {
			isPartial: true,
			start: 50,
			end: 99,
			chunkSize: 50,
		});
		assert.deepEqual(parseByteRange("bytes=100-110", 100), { invalid: true });
		assert.deepEqual(parseByteRange("bytes=20-10", 100), { invalid: true });
		assert.deepEqual(parseByteRange("bytes=0-1,2-3", 100), { invalid: true });
		assert.deepEqual(parseByteRange("items=0-5", 100), { invalid: true });
	});

	it("serves public manifest.json with ETag + 304 and handles missing manifest gracefully", async () => {
		const app = Fastify({ logger: false });
		await registerAmbientMusicRoutes(app, { dataRoot: packsDir });
		try {
			const res = await app.inject({
				method: "GET",
				url: "/api/public/ambient-music/manifest.json",
			});
			assert.equal(res.statusCode, 200);
			const etag = res.headers.etag;
			assert.ok(typeof etag === "string" && etag.length > 0);
			const body = res.json();
			assert.equal(body.schemaVersion, 1);
			assert.equal(body.targetLufs, -18);
			assert.equal(body.tracks.length, 3);

			const notMod = await app.inject({
				method: "GET",
				url: "/api/public/ambient-music/manifest.json",
				headers: { "if-none-match": etag },
			});
			assert.equal(notMod.statusCode, 304);
		} finally {
			await app.close();
		}

		const emptyApp = Fastify({ logger: false });
		await registerAmbientMusicRoutes(emptyApp, { dataRoot: path.join(tempRoot, "missing") });
		try {
			const res = await emptyApp.inject({
				method: "GET",
				url: "/api/public/ambient-music/manifest.json",
			});
			assert.equal(res.statusCode, 200);
			const parsed = res.json();
			assert.equal(parsed.schemaVersion, 1);
			assert.deepEqual(parsed.tracks, []);
		} finally {
			await emptyApp.close();
		}
	});

	it("streams 200, 206 Byte-Range, 304 ETag, 416 Invalid Range, and enforces auth + traversal + tenant isolation", async () => {
		const app = Fastify({ logger: false });
		await registerAmbientMusicRoutes(app, { dataRoot: packsDir });

		const authHeadersOrgA = buildClinicAuthHeaders(ORG_A);
		const authHeadersOrgB = buildClinicAuthHeaders(ORG_B);

		try {
			// 1. Fail-closed without auth
			const unauth = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/calm_morning",
			});
			assert.equal(unauth.statusCode, 401);

			// 2. Full 200 stream + ETag + 304
			const fullRes = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/calm_morning",
				headers: authHeadersOrgA,
			});
			assert.equal(fullRes.statusCode, 200);
			assert.equal(fullRes.headers["accept-ranges"], "bytes");
			assert.equal(fullRes.headers["content-type"], "audio/ogg");
			assert.equal(fullRes.headers["x-content-type-options"], "nosniff");
			assert.deepEqual(fullRes.rawPayload, sampleAudioBytes);

			const etag = String(fullRes.headers.etag);
			const notMod = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/calm_morning",
				headers: { ...authHeadersOrgA, "if-none-match": etag },
			});
			assert.equal(notMod.statusCode, 304);

			// 3. Explicit M4A format
			const m4aRes = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/calm_morning?format=m4a",
				headers: authHeadersOrgA,
			});
			assert.equal(m4aRes.statusCode, 200);
			assert.equal(m4aRes.headers["content-type"], "audio/mp4");
			assert.deepEqual(m4aRes.rawPayload, sampleM4aBytes);

			// 4. HTTP 206 Byte-Range: bytes=0-9
			const partialRes = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/calm_morning",
				headers: { ...authHeadersOrgA, range: "bytes=0-9" },
			});
			assert.equal(partialRes.statusCode, 206);
			assert.equal(partialRes.headers["accept-ranges"], "bytes");
			assert.equal(
				partialRes.headers["content-range"],
				`bytes 0-9/${sampleAudioBytes.length}`,
			);
			assert.equal(partialRes.headers["content-length"], "10");
			assert.deepEqual(partialRes.rawPayload, sampleAudioBytes.subarray(0, 10));

			// 5. HTTP 206 Suffix Range: bytes=-5
			const suffixRes = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/calm_morning",
				headers: { ...authHeadersOrgA, range: "bytes=-5" },
			});
			assert.equal(suffixRes.statusCode, 206);
			assert.deepEqual(suffixRes.rawPayload, sampleAudioBytes.subarray(sampleAudioBytes.length - 5));

			// 6. HTTP 416 Invalid Range
			const badRange = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/calm_morning",
				headers: { ...authHeadersOrgA, range: "bytes=9999-10050" },
			});
			assert.equal(badRange.statusCode, 416);
			assert.equal(badRange.headers["content-range"], `bytes */${sampleAudioBytes.length}`);

			// 7. Path traversal & manifest escape protection
			const traversalUrls = [
				"/api/ambient-music/stream/..%2Fsecret",
				"/api/ambient-music/stream/.hidden",
				"/api/ambient-music/stream/escape_track",
			];
			for (const url of traversalUrls) {
				const badRes = await app.inject({
					method: "GET",
					url,
					headers: authHeadersOrgA,
				});
				assert.ok(
					badRes.statusCode === 400 || badRes.statusCode === 403,
					`Expected 400/403 for ${url}, got ${badRes.statusCode}`,
				);
			}

			// Symlink escape returns 403 or 404 (if Windows blocked symlink creation)
			const symlinkRes = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/symlink_escape_track",
				headers: authHeadersOrgA,
			});
			assert.ok(symlinkRes.statusCode === 403 || symlinkRes.statusCode === 404);

			// 8. Non-existent track
			const missing = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/non_existent_track",
				headers: authHeadersOrgA,
			});
			assert.equal(missing.statusCode, 404);

			// 9. Tenant isolation: ORG_A cannot access ORG_B private track, ORG_B can
			const crossTenant = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/org_b_only",
				headers: authHeadersOrgA,
			});
			assert.equal(crossTenant.statusCode, 404);

			const ownTenant = await app.inject({
				method: "GET",
				url: "/api/ambient-music/stream/org_b_only",
				headers: authHeadersOrgB,
			});
			assert.equal(ownTenant.statusCode, 200);
			assert.deepEqual(ownTenant.rawPayload, customOrgBBytes);
		} finally {
			await app.close();
		}
	});
});
