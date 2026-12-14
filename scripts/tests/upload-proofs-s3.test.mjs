#!/usr/bin/env node

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	buildSigV4Headers,
	collectProofAssets,
	pruneExpiredProofAssets,
	runProofsSync,
} from "../upload-proofs-s3.mjs";

test("buildSigV4Headers signs canonical URI with POSIX path and Cyrillic encoding", () => {
	const signed = buildSigV4Headers({
		method: "PUT",
		endpointUrl: "https://s3.storage.selcloud.ru",
		region: "ru-central1",
		bucket: "dente-proofs",
		objectKey: "proofs\\w12a\\снимок 01.png",
		accessKey: "TEST_ACCESS_KEY_SYNTH",
		secretKey: "TEST_SECRET_KEY_SYNTH",
		payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
		contentType: "image/png",
		cacheControl: "public, max-age=31536000, immutable",
		now: new Date("2026-12-14T12:00:00.000Z"),
	});

	assert.match(signed.targetUrl, /\/dente-proofs\/proofs%5Cw12a%5C%D1%81%D0%BD%D0%B8%D0%BC%D0%BE%D0%BA%2001\.png$/);
	assert.ok(signed.headers.Authorization.startsWith("AWS4-HMAC-SHA256 Credential=TEST_ACCESS_KEY_SYNTH/20261214/ru-central1/s3/aws4_request,"));
	assert.equal(signed.headers["x-amz-date"], "20261214T120000Z");
});

test("runProofsSync builds PROOFS_MANIFEST.json, retries transient 503 via DI fetch, and prunes old PNGs only", async () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-proofs-test-"));
	try {
		const domDir = path.join(tmpRoot, "docs", "proofs", "w12a-clinical-core");
		fs.mkdirSync(domDir, { recursive: true });
		const oldPng = path.join(domDir, "old.png");
		const freshPng = path.join(domDir, "fresh.png");
		const jsonFile = path.join(domDir, "xray-summary.json");
		fs.writeFileSync(oldPng, Buffer.from("old-png-bytes"));
		fs.writeFileSync(freshPng, Buffer.from("fresh-png-bytes"));
		fs.writeFileSync(jsonFile, JSON.stringify({ ok: true }));

		const nowMs = Date.UTC(2026, 11, 14, 12, 0, 0);
		const oldTime = new Date(nowMs - 10 * 86_400_000);
		const freshTime = new Date(nowMs - 1 * 86_400_000);
		fs.utimesSync(oldPng, oldTime, oldTime);
		fs.utimesSync(freshPng, freshTime, freshTime);

		let attempts = 0;
		const res = await runProofsSync({
			rootDir: tmpRoot,
			upload: true,
			pruneOlderDays: 7,
			nowMs,
			env: {
				DENTE_PROOFS_S3_ENDPOINT: "https://s3.test.local",
				DENTE_PROOFS_S3_REGION: "ru-central1",
				DENTE_PROOFS_S3_BUCKET: "dente-proofs",
				DENTE_PROOFS_S3_ACCESS_KEY: "SYNTH_KEY",
				DENTE_PROOFS_S3_SECRET_KEY: "SYNTH_SECRET",
				DENTE_PROOFS_S3_PUBLIC_BASE_URL: "https://cdn.test.local/dente-proofs",
			},
			fetchImpl: async () => {
				attempts += 1;
				if (attempts === 1) return new Response("unavailable", { status: 503 });
				return new Response("", { status: 200 });
			},
		});

		assert.equal(res.totalFiles, 2);
		assert.equal(res.uploadedCount, 2);
		assert.equal(res.prunedCount, 1);
		assert.deepEqual(res.pruned, ["w12a-clinical-core/old.png"]);
		assert.equal(fs.existsSync(oldPng), false);
		assert.equal(fs.existsSync(freshPng), true);
		assert.equal(fs.existsSync(jsonFile), true);
		assert.ok(fs.existsSync(path.join(tmpRoot, "docs", "proofs", "PROOFS_MANIFEST.json")));
		assert.ok(fs.existsSync(path.join(domDir, "PROOF_LINKS.md")));

		const emptyAssets = collectProofAssets(path.join(tmpRoot, "docs", "proofs", "missing"));
		assert.deepEqual(emptyAssets, []);
		const zeroPruned = pruneExpiredProofAssets(emptyAssets, 7, { nowMs });
		assert.deepEqual(zeroPruned, []);
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("runProofsSync fails with EXIT 2 when --upload lacks S3 ENV credentials", async () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-proofs-env-"));
	try {
		const domDir = path.join(tmpRoot, "docs", "proofs", "sample");
		fs.mkdirSync(domDir, { recursive: true });
		fs.writeFileSync(path.join(domDir, "shot.png"), Buffer.from("png"));

		await assert.rejects(
			() =>
				runProofsSync({
					rootDir: tmpRoot,
					upload: true,
					env: {},
				}),
			(err) => err && err.exitCode === 2,
		);
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});
