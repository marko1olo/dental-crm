import crypto from "node:crypto";
import fs from "node:fs";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
	GCM_AUTH_TAG_LENGTH,
	isEncryptionKidRevoked,
	resolveBackupCandidateKeys,
} from "../backupCryptoUtils.js";
import {
	buildMediaBlobAad,
	readEncryptedMediaBlobHeader,
} from "./mediaVaultCryptoStream.js";
import {
	type MediaVaultEntry,
	STREAM_HIGH_WATER_MARK,
} from "./mediaVaultTypes.js";

export function collectMediaDecryptionKeys(
	primaryKey: Buffer | undefined,
	preferredKid: string | null,
	extraCandidateKeys?: readonly Buffer[] | undefined,
): Buffer[] {
	const seen = new Set<string>();
	const keysToTry: Buffer[] = [];
	const pushKey = (buf: Buffer | undefined): void => {
		if (!buf) return;
		const hex = buf.toString("hex");
		if (seen.has(hex)) return;
		seen.add(hex);
		keysToTry.push(buf);
	};
	for (const k of resolveBackupCandidateKeys(primaryKey, preferredKid)) {
		pushKey(k);
	}
	for (const k of extraCandidateKeys ?? []) {
		pushKey(k);
	}
	return keysToTry;
}

/**
 * Потоково проверяет расшифровку (AES-256-GCM AuthTag) и SHA-256 контрольную
 * сумму зашифрованного блоба из Media Vault без записи на диск и без `readFileSync`.
 */
export async function verifyMediaVaultBlobSha256Streaming(params: {
	readonly blobPath: string;
	readonly organizationId: string;
	readonly entry: MediaVaultEntry;
	readonly encryptionKey32Bytes: Buffer;
	readonly candidateKeys?: readonly Buffer[] | undefined;
}): Promise<{
	readonly verified: boolean;
	readonly bytesDecrypted: number;
	readonly actualSha256: string;
}> {
	const blobMeta = await readEncryptedMediaBlobHeader(params.blobPath);
	const preferredKid = blobMeta.kid ?? (params.entry.kid || null);
	if (preferredKid && isEncryptionKidRevoked(preferredKid)) {
		throw new Error(`Media blob key "${preferredKid}" is revoked in KeyRing`);
	}

	const keysToTry = collectMediaDecryptionKeys(
		params.encryptionKey32Bytes,
		preferredKid,
		params.candidateKeys,
	);
	if (keysToTry.length === 0) {
		throw new Error(
			"No valid decryption key available for media vault verification",
		);
	}

	const aad = buildMediaBlobAad(
		params.organizationId,
		params.entry.sha256,
		params.entry.sizeBytes,
	);

	let lastErr: unknown;
	for (const decryptionKey of keysToTry) {
		const decipher = crypto.createDecipheriv(
			"aes-256-gcm",
			decryptionKey,
			blobMeta.iv,
		);
		decipher.setAAD(aad);
		decipher.setAuthTag(blobMeta.authTag);

		const sha256Hash = crypto.createHash("sha256");
		let bytesDecrypted = 0;
		const sink = new Writable({
			write(chunk, _encoding, callback) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				sha256Hash.update(buf);
				bytesDecrypted += buf.length;
				callback();
			},
		});

		const readStream = fs.createReadStream(params.blobPath, {
			start: blobMeta.headerLen,
			end: blobMeta.fileSize - GCM_AUTH_TAG_LENGTH - 1,
			highWaterMark: STREAM_HIGH_WATER_MARK,
		});

		try {
			await pipeline(readStream, decipher, sink);
			const actualSha256 = sha256Hash.digest("hex");
			const verified =
				actualSha256 === params.entry.sha256 &&
				bytesDecrypted === params.entry.sizeBytes;
			return { verified, bytesDecrypted, actualSha256 };
		} catch (err) {
			readStream.destroy();
			sink.destroy();
			lastErr = err;
		}
	}

	throw lastErr instanceof Error
		? lastErr
		: new Error("Failed to verify media vault blob integrity");
}
