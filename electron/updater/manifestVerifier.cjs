"use strict";

/**
 * DENTE CRM — Zero-Brick Release Manifest Verifier (W28).
 *
 * Security invariants:
 *   1. Strict Ed25519 signature verification (crypto.verify(null, ...)) — never relies on TLS alone.
 *   2. Monotonic anti-rollback guard via integer versionSeq (rejects downgrade even with valid old signature).
 *   3. Streaming SHA-256 verification of every release file (0 readFileSync on binaries, strict path traversal guard).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function sortKeysRecursively(value) {
	if (Array.isArray(value)) {
		return value.map(sortKeysRecursively);
	}
	if (value !== null && typeof value === "object") {
		const sorted = {};
		const keys = Object.keys(value).sort();
		for (const key of keys) {
			if (key === "signature" || key === "signatureBase64") {
				continue;
			}
			sorted[key] = sortKeysRecursively(value[key]);
		}
		return sorted;
	}
	return value;
}

/**
 * Produces deterministic UTF-8 bytes for Ed25519 signing/verification.
 */
function canonicalizeManifestPayload(manifest) {
	if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
		throw new Error("MANIFEST_INVALID_OBJECT");
	}
	const canonicalObj = sortKeysRecursively(manifest);
	return Buffer.from(JSON.stringify(canonicalObj), "utf8");
}

function parseEd25519Key(keyInput, kind) {
	const keyObj =
		typeof keyInput === "string" || Buffer.isBuffer(keyInput)
			? kind === "public"
				? crypto.createPublicKey(keyInput)
				: crypto.createPrivateKey(keyInput)
			: keyInput;

	if (!keyObj || typeof keyObj !== "object" || keyObj.asymmetricKeyType !== "ed25519") {
		throw new Error(`INVALID_KEY_TYPE: expected ed25519 ${kind} key`);
	}
	return keyObj;
}

/**
 * Signs a manifest payload using an Ed25519 private key and returns base64 signature.
 */
function signManifestPayload({ manifest, manifestBytes, privateKeyPem }) {
	const payloadBuf = Buffer.isBuffer(manifestBytes)
		? manifestBytes
		: canonicalizeManifestPayload(manifest);
	const privateKey = parseEd25519Key(privateKeyPem, "private");
	const sigBuf = crypto.sign(null, payloadBuf, privateKey);
	return sigBuf.toString("base64");
}

/**
 * Verifies an Ed25519 signature over manifest bytes (fail-closed).
 */
function verifyManifestSignature({ manifest, manifestBytes, signatureBase64, publicKeyPem }) {
	if (typeof signatureBase64 !== "string" || signatureBase64.trim().length === 0) {
		return {
			ok: false,
			code: "MISSING_SIGNATURE",
			reason: "Release manifest signature (manifest.sig) is missing or empty",
		};
	}

	let payloadBuf;
	let publicKey;
	let sigBuf;
	try {
		payloadBuf = Buffer.isBuffer(manifestBytes)
			? manifestBytes
			: canonicalizeManifestPayload(manifest);
		publicKey = parseEd25519Key(publicKeyPem, "public");
		sigBuf = Buffer.from(signatureBase64.trim(), "base64");
	} catch (err) {
		return {
			ok: false,
			code: "SIGNATURE_PARSE_ERROR",
			reason: err instanceof Error ? err.message : String(err),
		};
	}

	// Raw Ed25519 signatures are always exactly 64 bytes
	if (sigBuf.length !== 64) {
		return {
			ok: false,
			code: "INVALID_SIGNATURE_LENGTH",
			reason: `Ed25519 signature must be 64 bytes, got ${sigBuf.length}`,
		};
	}

	const valid = crypto.verify(null, payloadBuf, publicKey, sigBuf);
	if (!valid) {
		return {
			ok: false,
			code: "INVALID_SIGNATURE",
			reason: "Ed25519 signature verification failed — manifest may be forged or tampered",
		};
	}

	return { ok: true, code: "SIGNATURE_VALID", reason: "Ed25519 signature verified" };
}

/**
 * Enforces strictly increasing versionSeq (anti-rollback) and quarantine exclusion.
 */
function verifyAntiRollback({
	currentVersionSeq,
	incomingVersionSeq,
	incomingVersion,
	quarantinedVersions = [],
}) {
	if (!Number.isSafeInteger(currentVersionSeq) || currentVersionSeq < 0) {
		return {
			ok: false,
			code: "INVALID_CURRENT_VERSION_SEQ",
			reason: `Current versionSeq is invalid: ${String(currentVersionSeq)}`,
		};
	}
	if (!Number.isSafeInteger(incomingVersionSeq) || incomingVersionSeq <= 0) {
		return {
			ok: false,
			code: "INVALID_INCOMING_VERSION_SEQ",
			reason: `Incoming versionSeq must be a positive integer: ${String(incomingVersionSeq)}`,
		};
	}
	if (Array.isArray(quarantinedVersions) && incomingVersion && quarantinedVersions.includes(incomingVersion)) {
		return {
			ok: false,
			code: "VERSION_QUARANTINED",
			reason: `Release version ${incomingVersion} is quarantined after previous failed boots`,
		};
	}
	if (incomingVersionSeq <= currentVersionSeq) {
		return {
			ok: false,
			code: "ANTI_ROLLBACK_REJECTED",
			reason: `Downgrade/replay blocked: incoming versionSeq ${incomingVersionSeq} <= current ${currentVersionSeq}`,
		};
	}
	return {
		ok: true,
		code: "VERSION_MONOTONIC_OK",
		reason: `Monotonic versionSeq verified (${currentVersionSeq} -> ${incomingVersionSeq})`,
	};
}

/**
 * Streams a file from disk to compute its SHA-256 hex digest and exact byte length.
 */
function computeFileSha256Stream(filePath) {
	return new Promise((resolve, reject) => {
		const hash = crypto.createHash("sha256");
		let sizeBytes = 0;
		const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
		stream.on("data", (chunk) => {
			sizeBytes += chunk.length;
			hash.update(chunk);
		});
		stream.on("error", (err) => reject(err));
		stream.on("end", () => {
			resolve({ sha256: hash.digest("hex"), sizeBytes });
		});
	});
}

function timingSafeHexEqual(expectedHex, actualHex) {
	const a = Buffer.from(String(expectedHex).toLowerCase(), "utf8");
	const b = Buffer.from(String(actualHex).toLowerCase(), "utf8");
	if (a.length !== b.length) {
		return false;
	}
	return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies every file listed in manifest.files inside slotDir using streaming SHA-256.
 */
async function verifyReleaseFiles({ slotDir, files }) {
	if (!slotDir || typeof slotDir !== "string") {
		return { ok: false, code: "INVALID_SLOT_DIR", reason: "slotDir must be a non-empty path", verifiedCount: 0 };
	}
	if (!Array.isArray(files) || files.length === 0) {
		return { ok: false, code: "EMPTY_MANIFEST_FILES", reason: "Manifest must list at least one file", verifiedCount: 0 };
	}

	const resolvedSlotRoot = path.resolve(slotDir);
	const verifiedFiles = [];

	for (const entry of files) {
		if (!entry || typeof entry.path !== "string" || entry.path.trim().length === 0) {
			return {
				ok: false,
				code: "INVALID_FILE_ENTRY",
				reason: "Manifest file entry is missing a valid relative path",
				verifiedCount: verifiedFiles.length,
			};
		}
		if (typeof entry.sha256 !== "string" || !SHA256_HEX_RE.test(entry.sha256)) {
			return {
				ok: false,
				code: "INVALID_EXPECTED_SHA256",
				reason: `Invalid expected SHA-256 digest for ${entry.path}`,
				file: entry.path,
				verifiedCount: verifiedFiles.length,
			};
		}
		if (path.isAbsolute(entry.path)) {
			return {
				ok: false,
				code: "PATH_TRAVERSAL_REJECTED",
				reason: `Absolute path forbidden in release manifest: ${entry.path}`,
				file: entry.path,
				verifiedCount: verifiedFiles.length,
			};
		}

		const resolvedFile = path.resolve(resolvedSlotRoot, entry.path);
		const rel = path.relative(resolvedSlotRoot, resolvedFile);
		if (rel.startsWith("..") || path.isAbsolute(rel)) {
			return {
				ok: false,
				code: "PATH_TRAVERSAL_REJECTED",
				reason: `Path escapes target slot directory: ${entry.path}`,
				file: entry.path,
				verifiedCount: verifiedFiles.length,
			};
		}

		let stat;
		try {
			stat = await fsp.stat(resolvedFile);
		} catch {
			return {
				ok: false,
				code: "FILE_MISSING",
				reason: `Expected release file missing in slot: ${entry.path}`,
				file: entry.path,
				verifiedCount: verifiedFiles.length,
			};
		}

		if (!stat.isFile()) {
			return {
				ok: false,
				code: "FILE_NOT_REGULAR",
				reason: `Expected regular file in slot: ${entry.path}`,
				file: entry.path,
				verifiedCount: verifiedFiles.length,
			};
		}

		if (typeof entry.sizeBytes === "number" && stat.size !== entry.sizeBytes) {
			return {
				ok: false,
				code: "FILE_SIZE_MISMATCH",
				reason: `Size mismatch for ${entry.path}: expected ${entry.sizeBytes}, got ${stat.size}`,
				file: entry.path,
				verifiedCount: verifiedFiles.length,
			};
		}

		const actual = await computeFileSha256Stream(resolvedFile);
		if (!timingSafeHexEqual(entry.sha256, actual.sha256)) {
			return {
				ok: false,
				code: "SHA256_MISMATCH",
				reason: `SHA-256 mismatch for ${entry.path}`,
				file: entry.path,
				expectedSha256: entry.sha256.toLowerCase(),
				actualSha256: actual.sha256,
				verifiedCount: verifiedFiles.length,
			};
		}

		verifiedFiles.push({ path: entry.path, sizeBytes: actual.sizeBytes, sha256: actual.sha256 });
	}

	return {
		ok: true,
		code: "FILES_VERIFIED",
		reason: `Verified ${verifiedFiles.length} release file(s) via SHA-256`,
		verifiedCount: verifiedFiles.length,
		verifiedFiles,
	};
}

/**
 * Full fail-closed release verification: Ed25519 signature -> Anti-rollback -> Per-file SHA-256.
 */
async function verifySignedReleaseManifest({
	manifest,
	manifestBytes,
	signatureBase64,
	publicKeyPem,
	slotDir,
	currentVersionSeq,
	quarantinedVersions = [],
}) {
	if (!manifest || typeof manifest !== "object") {
		return { ok: false, code: "INVALID_MANIFEST", reason: "Manifest object is required" };
	}

	const sigResult = verifyManifestSignature({
		manifest,
		manifestBytes,
		signatureBase64,
		publicKeyPem,
	});
	if (!sigResult.ok) {
		return sigResult;
	}

	const rollbackResult = verifyAntiRollback({
		currentVersionSeq,
		incomingVersionSeq: manifest.versionSeq,
		incomingVersion: manifest.version,
		quarantinedVersions,
	});
	if (!rollbackResult.ok) {
		return rollbackResult;
	}

	const filesResult = await verifyReleaseFiles({
		slotDir,
		files: manifest.files,
	});
	if (!filesResult.ok) {
		return filesResult;
	}

	return {
		ok: true,
		code: "MANIFEST_FULLY_VERIFIED",
		version: manifest.version,
		versionSeq: manifest.versionSeq,
		verifiedCount: filesResult.verifiedCount,
	};
}

module.exports = {
	canonicalizeManifestPayload,
	computeFileSha256Stream,
	signManifestPayload,
	verifyAntiRollback,
	verifyManifestSignature,
	verifyReleaseFiles,
	verifySignedReleaseManifest,
};
