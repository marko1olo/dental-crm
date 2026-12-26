import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	createTenantMediaVaultBackup,
	getMediaManifestPathForArchive,
	getMediaVaultDirForBackup,
	MEDIA_VAULT_FORMAT,
	MediaVaultPathTraversalError,
	parseMediaVaultManifest,
	resolveSafeVaultTarget,
	restoreTenantMediaVault,
	verifyMediaVaultBlobSha256Streaming,
} from "../mediaVaultSync.js";

const tempDirs: string[] = [];

async function makeTempWorkspace(): Promise<string> {
	const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-mv6g-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) {
			await fsp.rm(dir, { recursive: true, force: true });
		}
	}
});

describe("mediaVaultSync 6G suite", () => {
	it("resolveSafeVaultTarget enforces tenant jail and rejects traversal payloads", () => {
		const root = path.resolve(os.tmpdir(), "vault-jail-root");

		const valid = resolveSafeVaultTarget(root, "patients\\123\\scan.dcm");
		assert.equal(valid.normalizedRelativePath, "patients/123/scan.dcm");
		assert.equal(
			valid.resolvedPath,
			path.resolve(root, "patients", "123", "scan.dcm"),
		);

		const badPayloads = [
			"",
			"a\0b.png",
			"/etc/passwd",
			"\\Windows\\System32\\cmd.exe",
			"C:\\secret\\file.dcm",
			"../outside.txt",
			"sub/../../escape.txt",
			"./dot.txt",
			"   ",
		];
		for (const payload of badPayloads) {
			assert.throws(
				() => resolveSafeVaultTarget(root, payload),
				MediaVaultPathTraversalError,
				`Expected traversal rejection for payload: ${JSON.stringify(payload)}`,
			);
		}
	});

	it("parseMediaVaultManifest validates metadata and rejects corrupted entries", () => {
		const validSha = "a".repeat(64);
		const parsed = parseMediaVaultManifest({
			format: MEDIA_VAULT_FORMAT,
			version: 1,
			organizationId: "org-1",
			archiveFilename: "backup.dentalbackup",
			createdAt: "2026-12-15T00:00:00.000Z",
			entries: [
				{
					rootKind: "uploads",
					relativePath: "org-1/photo.jpg",
					sha256: validSha.toUpperCase(),
					sizeBytes: 128,
					blobFilename: `${validSha}_128.enc`,
				},
			],
		});

		assert.equal(parsed.totalFiles, 1);
		assert.equal(parsed.entries[0]?.sha256, validSha);
		assert.equal(parsed.entries[0]?.vaultKey, "uploads:org-1/photo.jpg");

		assert.throws(
			() => parseMediaVaultManifest({ format: "WRONG", version: 1, organizationId: "o", entries: [] }),
			/Invalid media-manifest\.json format/,
		);
		assert.throws(
			() =>
				parseMediaVaultManifest({
					format: MEDIA_VAULT_FORMAT,
					version: 1,
					organizationId: "o",
					entries: [
						{
							rootKind: "unknown",
							relativePath: "a.jpg",
							sha256: validSha,
							sizeBytes: 1,
							blobFilename: "blob.enc",
						},
					],
				}),
			/Unsupported rootKind/,
		);
		assert.throws(
			() =>
				parseMediaVaultManifest({
					format: MEDIA_VAULT_FORMAT,
					version: 1,
					organizationId: "o",
					entries: [
						{
							rootKind: "dicom",
							relativePath: "a.dcm",
							sha256: validSha,
							sizeBytes: 10,
							blobFilename: "../evil.enc",
						},
					],
				}),
			/Corrupted entry metadata/,
		);
	});

	it("creates deduplicated streaming backup, verifies SHA-256, rejects org mismatch & restores deleted file", async () => {
		const ws = await makeTempWorkspace();
		const orgId = "org-vault-6g";
		const prevKey = process.env.CLINIC_ENCRYPTION_KEY;
		const prevRingJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
		const prevClinicKeys = process.env.CLINIC_ENCRYPTION_KEYS;
		const testKeyStr = "0123456789abcdef0123456789abcdef";
		process.env.CLINIC_ENCRYPTION_KEY = testKeyStr;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		delete process.env.CLINIC_ENCRYPTION_KEYS;

		try {
			const uploadsDir = path.join(ws, "uploads");
			const dicomDir = path.join(ws, "dicom");
			const scansDir = path.join(ws, "scans");
			const archivePath = path.join(ws, "backups", "tenant.dentalbackup");
			await fsp.mkdir(path.join(uploadsDir, orgId), { recursive: true });
			await fsp.mkdir(path.join(dicomDir, orgId), { recursive: true });
			await fsp.mkdir(path.join(scansDir, orgId), { recursive: true });
			await fsp.mkdir(path.dirname(archivePath), { recursive: true });

			const payloadA = Buffer.from("DENTE-CLINICAL-XRAY-PAYLOAD-6G", "utf8");
			const fileA = path.join(uploadsDir, orgId, "xray.png");
			await fsp.writeFile(fileA, payloadA);

			// First backup: uploads 1 file
			const res1 = await createTenantMediaVaultBackup(orgId, {
				archivePath,
				uploadsDir,
				dicomDir,
				scansDir,
				skipDbDiscovery: true,
			});
			assert.equal(res1.totalFiles, 1);
			assert.equal(res1.uploadedFiles, 1);
			assert.equal(res1.deduplicatedFiles, 0);
			assert.equal(res1.totalBytes, payloadA.length);

			// Second backup without changes: deduplicates 1 file
			const res2 = await createTenantMediaVaultBackup(orgId, {
				archivePath,
				uploadsDir,
				dicomDir,
				scansDir,
				skipDbDiscovery: true,
			});
			assert.equal(res2.totalFiles, 1);
			assert.equal(res2.uploadedFiles, 0);
			assert.equal(res2.deduplicatedFiles, 1);

			const manifestPath = getMediaManifestPathForArchive(archivePath);
			const manifest = parseMediaVaultManifest(
				JSON.parse(await fsp.readFile(manifestPath, "utf8")),
			);
			const entry = manifest.entries[0];
			assert.ok(entry);

			const vaultDir = getMediaVaultDirForBackup(archivePath, orgId);
			const blobPath = path.join(vaultDir, entry.blobFilename);
			const keyBuf = Buffer.from(testKeyStr, "utf8");

			const verifyRes = await verifyMediaVaultBlobSha256Streaming({
				blobPath,
				organizationId: orgId,
				entry,
				encryptionKey32Bytes: keyBuf,
			});
			assert.equal(verifyRes.verified, true);
			assert.equal(verifyRes.bytesDecrypted, payloadA.length);

			// Cross-tenant restore rejection
			await assert.rejects(
				() =>
					restoreTenantMediaVault({
						archivePath,
						expectedOrganizationId: "other-org",
						encryptionKey32Bytes: keyBuf,
						uploadsDir,
						dicomDir,
						scansDir,
					}),
				/Media manifest organization mismatch/,
			);

			// Unchanged file is skipped on restore
			const skipRes = await restoreTenantMediaVault({
				archivePath,
				expectedOrganizationId: orgId,
				encryptionKey32Bytes: keyBuf,
				uploadsDir,
				dicomDir,
				scansDir,
			});
			assert.equal(skipRes.manifestFound, true);
			assert.equal(skipRes.skippedUnchangedFiles, 1);
			assert.equal(skipRes.restoredFiles, 0);

			// Remove file and verify restore recreates exact bytes
			await fsp.unlink(fileA);
			assert.equal(fs.existsSync(fileA), false);

			const restoreRes = await restoreTenantMediaVault({
				archivePath,
				expectedOrganizationId: orgId,
				encryptionKey32Bytes: keyBuf,
				uploadsDir,
				dicomDir,
				scansDir,
			});
			assert.equal(restoreRes.restoredFiles, 1);
			assert.equal(restoreRes.bytesRestored, payloadA.length);
			const restoredBytes = await fsp.readFile(fileA);
			assert.equal(
				crypto.createHash("sha256").update(restoredBytes).digest("hex"),
				entry.sha256,
			);

			// Symlink manifest MUST be rejected with MediaVaultPathTraversalError (skipped gracefully on Windows without symlink privilege)
			const symlinkManifest = path.join(ws, "backups", "evil-manifest.json");
			let symlinkCreated = false;
			try {
				await fsp.symlink(manifestPath, symlinkManifest, "file");
				symlinkCreated = true;
			} catch (symErr: unknown) {
				const code = typeof symErr === "object" && symErr !== null ? Reflect.get(symErr, "code") : undefined;
				if (code !== "EPERM" && code !== "EACCES") {
					throw symErr;
				}
			}
			if (symlinkCreated) {
				await assert.rejects(
					() =>
						restoreTenantMediaVault({
							archivePath,
							manifestPath: symlinkManifest,
							expectedOrganizationId: orgId,
							encryptionKey32Bytes: keyBuf,
							uploadsDir,
							dicomDir,
							scansDir,
						}),
					MediaVaultPathTraversalError,
				);
			}
		} finally {
			if (prevKey !== undefined) process.env.CLINIC_ENCRYPTION_KEY = prevKey;
			else delete process.env.CLINIC_ENCRYPTION_KEY;
			if (prevRingJson !== undefined) process.env.DENTE_ENCRYPTION_KEYS_JSON = prevRingJson;
			if (prevClinicKeys !== undefined) process.env.CLINIC_ENCRYPTION_KEYS = prevClinicKeys;
		}
	});
});
