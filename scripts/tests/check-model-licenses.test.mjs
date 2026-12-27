import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { auditModelLicenses, computeFileSha256 } from "../check-model-licenses.mjs";

const tempDirs = [];

function makeTempRepo() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-model-licenses-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}
});

describe("MINE-11: check-model-licenses gate", () => {
	it("1. Passes on live repository and actually audits runtime model catalogs (never scanned=0 paper-green)", () => {
		const res = auditModelLicenses({ rootDir: process.cwd() });
		assert.equal(
			res.ok,
			true,
			`Expected live repository to pass check-model-licenses, got violations: ${JSON.stringify(res.violations)}`,
		);
		assert.equal(res.scannedFiles, 0);
		// After 2FP removal of duplicate apps/api/src/speech/onDeviceStt/catalog.ts (5 models),
		// canonical electron/src/stt/sttCatalog.cjs remains with 8 downloadable STT models.
		assert.ok(res.scannedCatalogs >= 1, `Expected >=1 runtime model catalog scanned, got ${res.scannedCatalogs}`);
		assert.ok(res.auditedCatalogModels >= 8, `Expected >=8 catalog models audited, got ${res.auditedCatalogModels}`);
	});

	it("2. Rejects any unregistered .onnx, .gguf, or .bin artifact", () => {
		const root = makeTempRepo();
		fs.writeFileSync(
			path.join(root, "MODEL_LICENSE_MANIFEST.json"),
			JSON.stringify({ schemaVersion: "1.0.0", models: [] }),
			"utf8",
		);
		fs.mkdirSync(path.join(root, "apps/api/data/models/opg"), { recursive: true });
		fs.writeFileSync(path.join(root, "apps/api/data/models/opg/unregistered.onnx"), Buffer.from("onnx-bytes"));
		fs.writeFileSync(path.join(root, "apps/api/data/models/opg/voice.gguf"), Buffer.from("gguf-bytes"));

		const res = auditModelLicenses({ rootDir: root });
		assert.equal(res.ok, false);
		assert.equal(res.scannedFiles, 2);
		assert.equal(
			res.violations.filter((v) => v.code === "UNREGISTERED_MODEL_ARTIFACT").length,
			2,
		);
	});

	it("3. Rejects AGPL-3.0 and Non-Commercial licenses even when registered with valid SHA-256", () => {
		const root = makeTempRepo();
		const modelPath = path.join(root, "weights.onnx");
		fs.writeFileSync(modelPath, Buffer.from("agpl-yolo-weights"));
		const sha256 = computeFileSha256(modelPath);

		fs.writeFileSync(
			path.join(root, "MODEL_LICENSE_MANIFEST.json"),
			JSON.stringify({
				schemaVersion: "1.0.0",
				models: [{ path: "weights.onnx", license: "AGPL-3.0", sha256 }],
			}),
			"utf8",
		);

		const res = auditModelLicenses({ rootDir: root });
		assert.equal(res.ok, false);
		assert.ok(res.violations.some((v) => v.code === "DISALLOWED_MODEL_LICENSE"));
	});

	it("4. Accepts Apache-2.0 / MIT / BSD-3-Clause artifacts with matching SHA-256 and rejects tampered bytes", () => {
		const root = makeTempRepo();
		const modelPath = path.join(root, "dfine_apache2.onnx");
		fs.writeFileSync(modelPath, Buffer.from("clean-apache2-weights"));
		const sha256 = computeFileSha256(modelPath);

		fs.writeFileSync(
			path.join(root, "MODEL_LICENSE_MANIFEST.json"),
			JSON.stringify({
				schemaVersion: "1.0.0",
				models: [{ path: "dfine_apache2.onnx", license: "Apache-2.0", sha256 }],
			}),
			"utf8",
		);

		const okRes = auditModelLicenses({ rootDir: root });
		assert.equal(okRes.ok, true);
		assert.equal(okRes.registeredModels, 1);

		// Tamper bytes -> SHA-256 mismatch must fail closed
		fs.writeFileSync(modelPath, Buffer.from("tampered-weights"));
		const badShaRes = auditModelLicenses({ rootDir: root });
		assert.equal(badShaRes.ok, false);
		assert.ok(badShaRes.violations.some((v) => v.code === "MANIFEST_SHA256_MISMATCH"));
	});

	it("5. Audits model catalogs for disallowed/toxic licenses, reintroduced detoxed artifacts, and .safetensors weights", () => {
		const root = makeTempRepo();
		fs.writeFileSync(
			path.join(root, "MODEL_LICENSE_MANIFEST.json"),
			JSON.stringify({
				schemaVersion: "1.0.0",
				models: [],
				detoxedArtifacts: [{ path: "apps/api/data/models/opg/abychkov_fdi.onnx", license: "AGPL-3.0" }],
			}),
			"utf8",
		);
		fs.mkdirSync(path.join(root, "electron/src/stt"), { recursive: true });
		fs.writeFileSync(
			path.join(root, "electron/src/stt/sttCatalog.cjs"),
			`
			const MODELS = [
				{ id: "bad-agpl", license: "AGPL-3.0", cdnUrl: "https://example.org/abychkov_fdi.onnx" },
				{ id: "bad-yolo", license: "MIT", huggingFaceRepo: "ultralytics/yolov8" },
			];
			`,
			"utf8",
		);
		fs.writeFileSync(path.join(root, "electron/src/stt/unregistered.safetensors"), Buffer.from("weights"));

		const badRes = auditModelLicenses({ rootDir: root });
		assert.equal(badRes.ok, false);
		const codes = new Set(badRes.violations.map((v) => v.code));
		assert.ok(codes.has("CATALOG_DISALLOWED_MODEL_LICENSE"));
		assert.ok(codes.has("CATALOG_TOXIC_LICENSE_REFERENCE"));
		assert.ok(codes.has("DETOXED_MODEL_REINTRODUCED"));
		assert.ok(codes.has("UNREGISTERED_MODEL_ARTIFACT"));

		// Clean catalog with permissive license & ternary guard must pass with 0 FP
		fs.rmSync(path.join(root, "electron/src/stt/unregistered.safetensors"));
		fs.writeFileSync(
			path.join(root, "electron/src/stt/sttCatalog.cjs"),
			`
			// AGPL forbidden by policy
			const MODELS = [{ id: "whisper-tiny", license: "MIT", cdnUrl: "https://example.org/whisper.onnx" }];
			const msg = (pkg) => \`license '\${pkg && pkg.license ? pkg.license : "missing"}'\`;
			module.exports = { MODELS, msg };
			`,
			"utf8",
		);
		const cleanRes = auditModelLicenses({ rootDir: root });
		assert.equal(cleanRes.ok, true, `Clean catalog must pass, got: ${JSON.stringify(cleanRes.violations)}`);
		assert.equal(cleanRes.scannedCatalogs, 1);
		assert.equal(cleanRes.auditedCatalogModels, 1);
	});
});
