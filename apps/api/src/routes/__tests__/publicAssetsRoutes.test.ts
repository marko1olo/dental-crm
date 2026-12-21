import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { registerPublicAssetsRoutes, resolveApiDataRoot } from "../publicAssetsRoutes.js";

describe("publicAssetsRoutes (/api/models/* and /api/radiology/*)", () => {
	const appsToClose: FastifyInstance[] = [];
	const tempDirsToRemove: string[] = [];

	afterEach(async () => {
		while (appsToClose.length > 0) {
			const app = appsToClose.pop();
			if (app) await app.close();
		}
		while (tempDirsToRemove.length > 0) {
			const dir = tempDirsToRemove.pop();
			if (dir) await rm(dir, { recursive: true, force: true });
		}
	});

	it("1. Returns honest 404 when detoxed OPG manifest is absent (MINE-11), streams .dcm/.jpg (200/206), and blocks .onnx weights (403 MINE-11)", async () => {
		const app = Fastify();
		appsToClose.push(app);
		await registerPublicAssetsRoutes(app);

		// MINE-11 license detox removed AGPL/proprietary OPG ONNX weights and models/ dir;
		// route must fail honestly with 404 and clean JSON (no 500, no ENOENT/path leak).
		const manifestRes = await app.inject({
			method: "GET",
			url: "/api/models/opg/models_manifest.json",
		});
		assert.equal(manifestRes.statusCode, 404);
		assert.match(String(manifestRes.headers["content-type"]), /^application\/json/);
		const manifestErr = JSON.parse(manifestRes.body) as { error?: string; message?: string };
		assert.ok(
			manifestErr.error === "AssetDirectoryNotFound" || manifestErr.error === "AssetNotFound",
			`Unexpected manifest 404 error code: ${String(manifestErr.error)}`,
		);
		assert.ok(
			typeof manifestErr.message === "string" &&
				!manifestErr.message.includes("ENOENT") &&
				!manifestErr.message.includes("apps/api"),
			"404 error message must not leak ENOENT or server filesystem paths",
		);

		// Stream DICOM slice full (200) and partial (206 Range)
		const dataRoot = resolveApiDataRoot();
		const dcmPath = path.join(dataRoot, "radiology", "kavo_op300_cbct_slice.dcm");
		const dcmStat = await stat(dcmPath);

		const dcmFullRes = await app.inject({
			method: "GET",
			url: "/api/radiology/kavo_op300_cbct_slice.dcm",
		});
		assert.equal(dcmFullRes.statusCode, 200);
		assert.equal(dcmFullRes.headers["content-type"], "application/dicom");
		assert.equal(Number(dcmFullRes.headers["content-length"]), dcmStat.size);

		const dcmRangeRes = await app.inject({
			method: "GET",
			url: "/api/radiology/kavo_op300_cbct_slice.dcm",
			headers: { range: "bytes=0-131" },
		});
		assert.equal(dcmRangeRes.statusCode, 206);
		assert.equal(dcmRangeRes.headers["content-range"], `bytes 0-131/${dcmStat.size}`);
		assert.equal(Number(dcmRangeRes.headers["content-length"]), 132);
		assert.equal(dcmRangeRes.rawPayload.subarray(128, 132).toString("ascii"), "DICM");

		// Block public ONNX model distribution pending Apache-2.0 replacement (MINE-11)
		const onnxBlockedRes = await app.inject({
			method: "GET",
			url: "/api/models/opg/liodon_best.onnx",
			headers: { range: "bytes=0-63" },
		});
		assert.equal(onnxBlockedRes.statusCode, 403);
		const onnxBlockedJson = JSON.parse(onnxBlockedRes.body) as { error?: string };
		assert.equal(onnxBlockedJson.error, "ModelWeightsLicenseBlocked");

		// Stream demo_cbct nested frame and JPG radiograph
		const cbctFrameRes = await app.inject({
			method: "GET",
			url: "/api/radiology/demo_cbct/I0000001.dcm",
		});
		assert.equal(cbctFrameRes.statusCode, 200);

		const jpgRes = await app.inject({
			method: "GET",
			url: "/api/radiology/sample_rvg_tooth16.jpg",
		});
		assert.equal(jpgRes.statusCode, 200);
		assert.equal(jpgRes.headers["content-type"], "image/jpeg");
	});

	it("2. Rejects path traversal, URL-encoded traversal, hidden files, disallowed extensions, and invalid ranges", async () => {
		const app = Fastify();
		appsToClose.push(app);
		await registerPublicAssetsRoutes(app);

		const rawTraversalPaths = [
			"/api/models/../../package.json",
			"/api/models/%2e%2e/%2e%2e/package.json",
			"/api/radiology/../../etc/passwd",
		];

		for (const url of rawTraversalPaths) {
			const res = await app.inject({ method: "GET", url });
			assert.ok(
				res.statusCode === 400 || res.statusCode === 403 || res.statusCode === 404,
				`Expected 400/403/404 for ${url}, got ${res.statusCode}`,
			);
		}

		const inHandlerBlockedPaths = [
			"/api/radiology/..%5c..%5cpackage.json",
			"/api/models/opg/%252e%252e/models_manifest.json",
			"/api/models/.hidden.json",
			"/api/models/opg/not_allowed.exe",
		];

		for (const url of inHandlerBlockedPaths) {
			const res = await app.inject({ method: "GET", url });
			assert.ok(
				res.statusCode === 400 || res.statusCode === 403,
				`Expected 400/403 for ${url}, got ${res.statusCode}`,
			);
		}

		const missingRes = await app.inject({
			method: "GET",
			url: "/api/models/opg/does_not_exist.json",
		});
		assert.equal(missingRes.statusCode, 404);

		const badRangeRes = await app.inject({
			method: "GET",
			url: "/api/radiology/kavo_op300_cbct_slice.dcm",
			headers: { range: "bytes=999999999-" },
		});
		assert.equal(badRangeRes.statusCode, 416);
	});

	it("3. Blocks symlink escape outside dataRoot and coexists cleanly with /api/radiology/studies", async () => {
		const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "dente-public-assets-"));
		tempDirsToRemove.push(tmpRoot);

		const modelsDir = path.join(tmpRoot, "models");
		const outsideDir = path.join(tmpRoot, "outside");
		await mkdir(modelsDir, { recursive: true });
		await mkdir(outsideDir, { recursive: true });

		const secretFile = path.join(outsideDir, "secret.json");
		await writeFile(secretFile, JSON.stringify({ secret: "must-not-leak" }), "utf8");
		const safeFile = path.join(modelsDir, "ok.json");
		await writeFile(safeFile, JSON.stringify({ ok: true }), "utf8");

		let symlinkCreated = false;
		try {
			await symlink(secretFile, path.join(modelsDir, "escape.json"));
			symlinkCreated = true;
		} catch {
			// Windows without Developer Mode / symlink privilege may reject file symlink
			symlinkCreated = false;
		}

		const app = Fastify();
		appsToClose.push(app);
		app.get("/api/radiology/studies", async () => ({ studies: [] }));
		await registerPublicAssetsRoutes(app, { dataRoot: tmpRoot });

		const okRes = await app.inject({ method: "GET", url: "/api/models/ok.json" });
		assert.equal(okRes.statusCode, 200);

		const studiesRes = await app.inject({ method: "GET", url: "/api/radiology/studies" });
		assert.equal(studiesRes.statusCode, 200);
		assert.deepEqual(JSON.parse(studiesRes.body), { studies: [] });

		if (symlinkCreated) {
			const escRes = await app.inject({ method: "GET", url: "/api/models/escape.json" });
			assert.equal(escRes.statusCode, 403);
		}
	});
});
