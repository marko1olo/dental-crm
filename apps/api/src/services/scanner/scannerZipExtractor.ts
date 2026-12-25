/**
 * apps/api/src/services/scanner/scannerZipExtractor.ts
 *
 * Streaming ZIP Archive Extractor for 3D Intraoral Dental Scans using yauzl (MIT).
 * Enforces Zip Slip, entry-count, and uncompressed byte-budget guards without buffering whole ZIPs or inflate streams synchronously.
 */

import path from "node:path";
import yauzl from "yauzl";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("scannerZipExtractor");

export interface ScanFileInput {
	name: string;
	buffer: Buffer;
}

const MAX_SCAN_ZIP_ENTRIES = 500;
const MAX_SCAN_ZIP_TOTAL_BYTES = 256 * 1024 * 1024;
const DANGEROUS_SCAN_EXT_RE = /\.(exe|dll|bat|cmd|ps1|sh|msi|scr|vbs|com|jar)$/i;
const UNIX_SYMLINK_MODE = 0o120000;
const UNIX_FILE_TYPE_MASK = 0o170000;

function isUnixSymlinkEntry(entry: yauzl.Entry): boolean {
	const mode = (entry.externalFileAttributes >>> 16) & UNIX_FILE_TYPE_MASK;
	return mode === UNIX_SYMLINK_MODE;
}

function disambiguateFileName(rawBaseName: string, usedNames: Set<string>): string {
	const lower = rawBaseName.toLowerCase();
	if (!usedNames.has(lower)) {
		usedNames.add(lower);
		return rawBaseName;
	}
	const ext = path.extname(rawBaseName);
	const stem = ext ? rawBaseName.slice(0, -ext.length) : rawBaseName;
	for (let counter = 2; counter <= 10_000; counter += 1) {
		const candidate = `${stem}_${counter}${ext}`;
		const candidateLower = candidate.toLowerCase();
		if (!usedNames.has(candidateLower)) {
			usedNames.add(candidateLower);
			return candidate;
		}
	}
	throw new Error("Слишком много файлов с одинаковым именем в ZIP-архиве.");
}

function isUnsafeArchiveEntryName(rawName: string): boolean {
	if (
		rawName.endsWith("/") ||
		rawName.startsWith("__MACOSX/") ||
		rawName.endsWith("/.DS_Store") ||
		rawName === ".DS_Store" ||
		rawName.includes("/~$") ||
		rawName.includes("..") ||
		rawName.includes("\0") ||
		rawName.startsWith("/") ||
		/^[a-zA-Z]:/.test(rawName)
	) {
		return true;
	}
	return false;
}

async function extractFromYauzlZip(zipfile: yauzl.ZipFile): Promise<ScanFileInput[]> {
	const results: ScanFileInput[] = [];
	const usedNames = new Set<string>();
	let currentTotalBytes = 0;

	try {
		for await (const entry of zipfile.eachEntry()) {
			const rawName = entry.fileName.replace(/\\/g, "/");
			if (isUnsafeArchiveEntryName(rawName) || isUnixSymlinkEntry(entry)) {
				continue;
			}

			if (results.length >= MAX_SCAN_ZIP_ENTRIES) {
				throw new Error(
					"Превышен безопасный лимит объёма или количества файлов в ZIP-архиве (защита от Zip-бомбы).",
				);
			}

			const cleanBaseName = path.basename(rawName);
			if (
				!cleanBaseName ||
				cleanBaseName === "." ||
				cleanBaseName === ".." ||
				DANGEROUS_SCAN_EXT_RE.test(cleanBaseName)
			) {
				continue;
			}
			const uniqueBaseName = disambiguateFileName(cleanBaseName, usedNames);

			const remainingBytes = MAX_SCAN_ZIP_TOTAL_BYTES - currentTotalBytes;
			if (remainingBytes <= 0 || entry.uncompressedSize > remainingBytes) {
				throw new Error(
					"Суммарный объём распакованного ZIP-архива превышает допустимый лимит (256 МБ, защита от Zip-бомбы).",
				);
			}

			const readStream = await zipfile.openReadStreamPromise(entry);
			const chunks: Buffer[] = [];
			let entryBytes = 0;

			try {
				for await (const chunk of readStream) {
					const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
					entryBytes += buf.length;
					if (currentTotalBytes + entryBytes > MAX_SCAN_ZIP_TOTAL_BYTES) {
						readStream.destroy();
						throw new Error(
							"Превышен допустимый объём распаковки ZIP-архива (256 МБ, защита от Zip-бомбы).",
						);
					}
					chunks.push(buf);
				}
			} catch (streamErr) {
				readStream.destroy();
				throw streamErr;
			}

			currentTotalBytes += entryBytes;
			results.push({
				name: uniqueBaseName,
				buffer: Buffer.concat(chunks, entryBytes),
			});
		}
	} finally {
		try {
			zipfile.close();
		} catch (closeErr: unknown) {
			logger.debug({ err: safeLogError(closeErr) }, "yauzl zipfile already closed");
		}
	}

	return results;
}

export async function extractScanFilesFromZipPath(zipFilePath: string): Promise<ScanFileInput[]> {
	try {
		const zipfile = await yauzl.openPromise(zipFilePath, { lazyEntries: true });
		return await extractFromYauzlZip(zipfile);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (msg.includes("Zip-бомбы") || msg.includes("лимит")) {
			throw err;
		}
		logger.warn({ err: safeLogError(err), zipFilePath }, "Failed to read scan ZIP archive from disk");
		return [];
	}
}

export async function extractScanFilesFromZipAsync(buffer: Buffer): Promise<ScanFileInput[]> {
	if (!buffer || buffer.length < 22) {
		return [];
	}
	try {
		const zipfile = await yauzl.fromBufferPromise(buffer, { lazyEntries: true });
		return await extractFromYauzlZip(zipfile);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (msg.includes("Zip-бомбы") || msg.includes("лимит")) {
			throw err;
		}
		logger.warn({ err: safeLogError(err), sizeBytes: buffer.length }, "Failed to read scan ZIP archive buffer");
		return [];
	}
}

/**
 * Legacy-совместимая обёртка для внешних вызовов, ожидающих Promise<ScanFileInput[]>.
 */
export async function extractScanFilesFromZip(buffer: Buffer): Promise<ScanFileInput[]> {
	return extractScanFilesFromZipAsync(buffer);
}
