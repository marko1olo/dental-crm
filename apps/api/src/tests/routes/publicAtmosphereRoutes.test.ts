import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { registerPublicAtmosphereRoutes } from "../../routes/publicAtmosphereRoutes.js";

describe("Public Atmosphere Routes (V3-F9 VisualAtmosphereEngine v2)", () => {
	let tempRoot = "";
	let outsideFile = "";

	before(() => {
		tempRoot = mkdtempSync(path.join(tmpdir(), "dente-atmosphere-test-"));
		const packsDir = path.join(tempRoot, "packs");
		const outsideDir = path.join(tempRoot, "outside");
		mkdirSync(path.join(packsDir, "nature", "morning"), { recursive: true });
		mkdirSync(outsideDir, { recursive: true });

		const sampleAvif = Buffer.from([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
		writeFileSync(path.join(packsDir, "nature", "morning", "sunrise-1.avif"), sampleAvif);
		writeFileSync(
			path.join(packsDir, "manifest.json"),
			JSON.stringify([
				{
					pack: "nature",
					slot: "morning",
					avif: "nature/morning/sunrise-1.avif",
					lqip: "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
					dominantColor: "#d9e2ec",
					meanLuminance: 0.72,
					focalPoint: { x: 48, y: 42 },
					width: 1280,
					height: 720,
				},
			]),
		);

		outsideFile = path.join(outsideDir, "secret.avif");
		writeFileSync(outsideFile, Buffer.from("secret-outside"));
		try {
			symlinkSync(outsideFile, path.join(packsDir, "nature", "morning", "escape-link.avif"));
		} catch {
			// Windows without Developer Mode may disallow symlinks; traversal checks still cover all other paths
		}
	});

	after(() => {
		if (tempRoot) {
			rmSync(tempRoot, { recursive: true, force: true });
		}
	});

	it("serves manifest.json with ETag + 304 and falls back to [] when missing", async () => {
		const packsDir = path.join(tempRoot, "packs");
		const app = Fastify({ logger: false });
		await registerPublicAtmosphereRoutes(app, { dataRoot: packsDir });
		try {
			const res = await app.inject({ method: "GET", url: "/api/public/atmosphere/manifest.json" });
			assert.equal(res.statusCode, 200);
			assert.match(String(res.headers["content-type"]), /application\/json/);
			const etag = res.headers.etag;
			assert.ok(typeof etag === "string" && etag.length > 0);
			const parsed = res.json();
			assert.equal(Array.isArray(parsed), true);
			assert.equal(parsed.length, 1);
			assert.equal(parsed[0].avif, "nature/morning/sunrise-1.avif");

			const cachedRes = await app.inject({
				method: "GET",
				url: "/api/public/atmosphere/manifest.json",
				headers: { "if-none-match": etag },
			});
			assert.equal(cachedRes.statusCode, 304);
		} finally {
			await app.close();
		}

		const emptyApp = Fastify({ logger: false });
		await registerPublicAtmosphereRoutes(emptyApp, { dataRoot: path.join(tempRoot, "missing") });
		try {
			const res = await emptyApp.inject({ method: "GET", url: "/api/public/atmosphere/manifest.json" });
			assert.equal(res.statusCode, 200);
			assert.deepEqual(res.json(), []);
		} finally {
			await emptyApp.close();
		}
	});

	it("streams AVIF assets with immutable cache headers and blocks path traversal / invalid params", async () => {
		const packsDir = path.join(tempRoot, "packs");
		const app = Fastify({ logger: false });
		await registerPublicAtmosphereRoutes(app, { dataRoot: packsDir });
		try {
			const okRes = await app.inject({
				method: "GET",
				url: "/api/public/atmosphere/nature/morning/sunrise-1.avif",
			});
			assert.equal(okRes.statusCode, 200);
			assert.equal(okRes.headers["content-type"], "image/avif");
			assert.equal(okRes.headers["cache-control"], "public, max-age=31536000, immutable");
			assert.equal(okRes.headers["x-content-type-options"], "nosniff");
			assert.ok(okRes.rawPayload.length > 0);

			const etag = String(okRes.headers.etag);
			const notModified = await app.inject({
				method: "GET",
				url: "/api/public/atmosphere/nature/morning/sunrise-1.avif",
				headers: { "if-none-match": etag },
			});
			assert.equal(notModified.statusCode, 304);

			// Invalid pack / slot / traversal / hidden file / disallowed extension
			const traversalCases = [
				"/api/public/atmosphere/nature/morning/..%2Fsecret.avif",
				"/api/public/atmosphere/nature/morning/.hidden.avif",
				"/api/public/atmosphere/nature/morning/evil.png",
				"/api/public/atmosphere/unknown/morning/sunrise-1.avif",
				"/api/public/atmosphere/nature/midnight/sunrise-1.avif",
			];
			for (const url of traversalCases) {
				const badRes = await app.inject({ method: "GET", url });
				assert.ok(
					badRes.statusCode === 400 || badRes.statusCode === 403,
					`Expected 400/403 for ${url}, got ${badRes.statusCode}`,
				);
			}

			const missingRes = await app.inject({
				method: "GET",
				url: "/api/public/atmosphere/nature/morning/missing-file.avif",
			});
			assert.equal(missingRes.statusCode, 404);

			const symlinkRes = await app.inject({
				method: "GET",
				url: "/api/public/atmosphere/nature/morning/escape-link.avif",
			});
			assert.ok(symlinkRes.statusCode === 403 || symlinkRes.statusCode === 404);
		} finally {
			await app.close();
		}
	});
});
