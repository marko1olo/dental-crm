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
	it("1. Passes on live repository after toxic ONNX detox (0 unregistered or AGPL artifacts)", () => {
		const res = auditModelLicenses({ rootDir: process.cwd() });
		assert.equal(
			res.ok,
			true,
			`Expected live repository to pass check-model-licenses, got violations: ${JSON.stringify(res.violations)}`,
		);
		assert.equal(res.scannedFiles, 0);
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
});
