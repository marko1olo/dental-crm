import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
	GCM_AUTH_TAG_LENGTH,
	IV_LENGTH,
	removePartialFile,
} from "../backupCryptoUtils.js";
import {
	MEDIA_BLOB_BASE_HEADER_LEN,
	MEDIA_BLOB_FLAG_HAS_KID,
	MEDIA_BLOB_MAGIC,
	MEDIA_BLOB_MAX_KID_LEN,
	MEDIA_VAULT_FORMAT,
	MediaVaultPathTraversalError,
	STREAM_HIGH_WATER_MARK,
} from "./mediaVaultTypes.js";

export async function computeFileSha256AndSizeStream(
	filePath: string,
): Promise<{ sha256: string; sizeBytes: number; mtimeMs: number }> {
	const stat = await fsp.lstat(filePath);
	if (stat.isSymbolicLink()) {
		throw new MediaVaultPathTraversalError(
			`Symbolic link media file is not allowed: ${filePath}`,
		);
	}
	if (!stat.isFile()) {
		throw new Error(`Media vault entry is not a regular file: ${filePath}`);
	}
	const hash = crypto.createHash("sha256");
	let bytesSeen = 0;
	const stream = fs.createReadStream(filePath, {
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});
	for await (const chunk of stream) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		hash.update(buf);
		bytesSeen += buf.length;
	}
	return {
		sha256: hash.digest("hex"),
		sizeBytes: bytesSeen,
		mtimeMs: Math.trunc(stat.mtimeMs),
	};
}

export function buildMediaBlobAad(
	organizationId: string,
	sha256: string,
	sizeBytes: number,
): Buffer {
	return Buffer.from(
		`${MEDIA_VAULT_FORMAT}:${organizationId}:${sha256}:${sizeBytes}`,
		"utf8",
	);
}

export function buildMediaBlobHeader(iv: Buffer, kid: string): Buffer {
	const kidBytes = Buffer.from(kid.slice(0, MEDIA_BLOB_MAX_KID_LEN), "utf8");
	const flags =
		kidBytes.length > 0
			? MEDIA_BLOB_FLAG_HAS_KID | ((kidBytes.length & 0xff) << 8)
			: 0;
	const base = Buffer.alloc(MEDIA_BLOB_BASE_HEADER_LEN);
	MEDIA_BLOB_MAGIC.copy(base, 0);
	iv.copy(base, 8);
	base.writeUInt32BE(flags >>> 0, 20);
	return kidBytes.length > 0 ? Buffer.concat([base, kidBytes]) : base;
}

export async function encryptMediaFileStreaming(params: {
	readonly sourcePath: string;
	readonly targetBlobPath: string;
	readonly organizationId: string;
	readonly sha256: string;
	readonly sizeBytes: number;
	readonly encryptionKey: Buffer;
	readonly kid: string;
}): Promise<void> {
	const {
		sourcePath,
		targetBlobPath,
		organizationId,
		sha256,
		sizeBytes,
		encryptionKey,
		kid,
	} = params;
	const partPath = `${targetBlobPath}.part`;
	const iv = crypto.randomBytes(IV_LENGTH);
	const headerBuf = buildMediaBlobHeader(iv, kid);
	const aad = buildMediaBlobAad(organizationId, sha256, sizeBytes);

	const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
	cipher.setAAD(aad);

	const outStream = fs.createWriteStream(partPath, {
		flags: "w",
		mode: 0o600,
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});
	outStream.write(headerBuf);

	try {
		const readStream = fs.createReadStream(sourcePath, {
			highWaterMark: STREAM_HIGH_WATER_MARK,
		});
		await pipeline(readStream, cipher, outStream);
		const authTag = cipher.getAuthTag();
		await fsp.appendFile(partPath, authTag);
		const fh = await fsp.open(partPath, "r+");
		try {
			await fh.sync();
		} finally {
			await fh.close();
		}
		await fsp.rename(partPath, targetBlobPath);
	} catch (err) {
		await removePartialFile(partPath);
		throw err;
	}
}

export async function decryptMediaBlobWithKey(params: {
	readonly blobPath: string;
	readonly targetPath: string;
	readonly organizationId: string;
	readonly expectedSha256: string;
	readonly expectedSizeBytes: number;
	readonly decryptionKey: Buffer;
	readonly headerLen: number;
	readonly iv: Buffer;
	readonly authTag: Buffer;
	readonly fileSize: number;
}): Promise<void> {
	const {
		blobPath,
		targetPath,
		organizationId,
		expectedSha256,
		expectedSizeBytes,
		decryptionKey,
		headerLen,
		iv,
		authTag,
		fileSize,
	} = params;

	const partPath = `${targetPath}.part`;
	const aad = buildMediaBlobAad(
		organizationId,
		expectedSha256,
		expectedSizeBytes,
	);
	const decipher = crypto.createDecipheriv("aes-256-gcm", decryptionKey, iv);
	decipher.setAAD(aad);
	decipher.setAuthTag(authTag);

	const sha256Hash = crypto.createHash("sha256");
	let bytesDecrypted = 0;
	const digestTransform = new Transform({
		transform(chunk, _encoding, callback) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			sha256Hash.update(buf);
			bytesDecrypted += buf.length;
			callback(null, buf);
		},
	});

	const readStream = fs.createReadStream(blobPath, {
		start: headerLen,
		end: fileSize - GCM_AUTH_TAG_LENGTH - 1,
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});
	const writeStream = fs.createWriteStream(partPath, {
		flags: "w",
		mode: 0o600,
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});

	try {
		await pipeline(readStream, decipher, digestTransform, writeStream);
		const actualSha256 = sha256Hash.digest("hex");
		if (
			actualSha256 !== expectedSha256 ||
			bytesDecrypted !== expectedSizeBytes
		) {
			throw new Error(
				`Media vault blob integrity mismatch (expected sha256=${expectedSha256.slice(0, 12)} bytes=${expectedSizeBytes}, got sha256=${actualSha256.slice(0, 12)} bytes=${bytesDecrypted})`,
			);
		}
		const fh = await fsp.open(partPath, "r+");
		try {
			await fh.sync();
		} finally {
			await fh.close();
		}
		await fsp.rename(partPath, targetPath);
	} catch (err) {
		readStream.destroy();
		writeStream.destroy();
		await removePartialFile(partPath);
		throw err;
	}
}

export async function readEncryptedMediaBlobHeader(blobPath: string): Promise<{
	readonly headerLen: number;
	readonly iv: Buffer;
	readonly authTag: Buffer;
	readonly kid: string | null;
	readonly fileSize: number;
}> {
	const stat = await fsp.stat(blobPath);
	if (stat.size < MEDIA_BLOB_BASE_HEADER_LEN + GCM_AUTH_TAG_LENGTH) {
		throw new Error(`Corrupted encrypted media blob: ${blobPath}`);
	}
	const base = Buffer.alloc(MEDIA_BLOB_BASE_HEADER_LEN);
	const fh = await fsp.open(blobPath, "r");
	try {
		await fh.read(base, 0, MEDIA_BLOB_BASE_HEADER_LEN, 0);
		const magic = base.subarray(0, 8).toString("ascii");
		if (magic !== "DENTEMV1") {
			throw new Error(`Invalid encrypted media blob magic: ${magic}`);
		}
		const flags = base.readUInt32BE(20);
		let headerLen = MEDIA_BLOB_BASE_HEADER_LEN;
		let kid: string | null = null;
		if ((flags & MEDIA_BLOB_FLAG_HAS_KID) !== 0) {
			const kidLen = (flags >>> 8) & 0xff;
			if (kidLen < 1 || kidLen > MEDIA_BLOB_MAX_KID_LEN) {
				throw new Error("Corrupted media blob header: invalid kid length");
			}
			headerLen = MEDIA_BLOB_BASE_HEADER_LEN + kidLen;
			if (stat.size < headerLen + GCM_AUTH_TAG_LENGTH) {
				throw new Error("Corrupted encrypted media blob header bounds");
			}
			const kidBuf = Buffer.alloc(kidLen);
			await fh.read(kidBuf, 0, kidLen, MEDIA_BLOB_BASE_HEADER_LEN);
			kid = kidBuf.toString("utf8");
		}
		const authTag = Buffer.alloc(GCM_AUTH_TAG_LENGTH);
		await fh.read(
			authTag,
			0,
			GCM_AUTH_TAG_LENGTH,
			stat.size - GCM_AUTH_TAG_LENGTH,
		);
		return {
			headerLen,
			iv: base.subarray(8, 20),
			authTag,
			kid,
			fileSize: stat.size,
		};
	} finally {
		await fh.close();
	}
}
