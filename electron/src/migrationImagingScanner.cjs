"use strict";

/**
 * DENTE Dental CRM — Electron Streaming Imaging & DICOM Header Scanner (Wave M4)
 *
 * Recursively scans radiology/photo folders without loading pixel payloads into RAM:
 * - Reads strictly the first 256 KB of DICOM Part 10 files (PatientName, PatientID,
 *   StudyInstanceUID, SeriesInstanceUID, Modality, ISO_IR 144/192 character sets).
 * - Reads strictly the first 64 KB of JPEG/image files for EXIF date extraction + filename heuristics.
 * - Computes streaming SHA-256 checksums with concurrency = 1 (5400 RPM HDD friendly).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { TextDecoder } = require("node:util");
const { parseHotFolderFilenameMetadata } = require("./dentalHardwareCatalog.cjs");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isBlockedExecutableName } = require("./pathGuard.cjs");

const logger = createDesktopLogger("MigrationImagingScanner");

const DICOM_HEADER_BYTES = 256 * 1024;
const IMAGE_EXIF_HEAD_BYTES = 64 * 1024;
const DEFAULT_MAX_FILES = 20_000;
const DEFAULT_MAX_DEPTH = 8;

const DICOM_CHARSETS = {
	"": "latin1",
	"ISO_IR 6": "latin1",
	"ISO_IR 100": "latin1",
	"ISO_IR 144": "iso-8859-5",
	"ISO_IR 192": "utf-8",
	"ISO 2022 IR 144": "iso-8859-5",
};

const LONG_VRS = new Set(["OB", "OW", "OF", "OD", "OL", "OV", "SQ", "UT", "UC", "UR", "UN"]);
const BINARY_VRS = new Set(["OB", "OW", "OF", "OD", "OL", "OV", "UN", "FL", "FD", "SL", "SS", "UL", "US", "AT"]);
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".tif", ".tiff", ".bmp", ".webp", ".stl", ".ply", ".obj"]);
const DICOM_EXTENSIONS = new Set([".dcm", ".dicom", ".ima"]);

function tagKey(group, element) {
	return `${group.toString(16).padStart(4, "0").toUpperCase()},${element.toString(16).padStart(4, "0").toUpperCase()}`;
}

function readDicomElements(buffer, start, end, explicitVr, littleEndian, decoder, limit) {
	const elements = new Map();
	let offset = start;
	let count = 0;
	const readU16 = (pos) => (littleEndian ? buffer.readUInt16LE(pos) : buffer.readUInt16BE(pos));
	const readU32 = (pos) => (littleEndian ? buffer.readUInt32LE(pos) : buffer.readUInt32BE(pos));

	while (offset + 8 <= end && count < limit) {
		const group = readU16(offset);
		const element = readU16(offset + 2);
		offset += 4;
		let vr = "UN";
		let len = 0;

		if (explicitVr) {
			vr = buffer.subarray(offset, offset + 2).toString("latin1");
			offset += 2;
			if (LONG_VRS.has(vr)) {
				offset += 2;
				if (offset + 4 > end) break;
				len = readU32(offset);
				offset += 4;
			} else {
				if (offset + 2 > end) break;
				len = readU16(offset);
				offset += 2;
			}
		} else {
			if (offset + 4 > end) break;
			len = readUInt32Safe(readU32, offset);
			offset += 4;
		}

		const key = tagKey(group, element);
		if (len === 0xffffffff || key === "7FE0,0010") break;
		if (offset + len > end) break;

		const slice = buffer.subarray(offset, offset + len);
		offset += len;
		count += 1;

		if (BINARY_VRS.has(vr) && vr !== "UN") continue;
		const value = decoder.decode(slice).replace(/\0+$/g, "").trim();
		elements.set(key, value);
	}
	return elements;
}

function readUInt32Safe(fn, offset) {
	return fn(offset);
}

function normalizeDicomDate(raw) {
	if (!raw) return null;
	const d = String(raw).replace(/\D/g, "");
	if (d.length !== 8 || d === "00000000") return null;
	return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
}

function normalizeDicomName(raw) {
	if (!raw || !String(raw).trim()) return null;
	const parts = String(raw).split("^").map((p) => p.trim()).filter(Boolean);
	return parts.length > 0 ? parts.join(" ") : null;
}

async function readHeadBytes(filePath, maxBytes) {
	const handle = await fs.promises.open(filePath, "r");
	try {
		const st = await handle.stat();
		const len = Math.min(maxBytes, st.size);
		const buf = Buffer.alloc(len);
		if (len > 0) await handle.read(buf, 0, len, 0);
		return { buffer: buf, byteSize: st.size, mtimeIso: st.mtime.toISOString() };
	} finally {
		await handle.close();
	}
}

async function parseDicomHeader256Kb(filePath) {
	const { buffer, byteSize, mtimeIso } = await readHeadBytes(filePath, DICOM_HEADER_BYTES);
	if (buffer.length <= 132 || buffer.subarray(128, 132).toString("latin1") !== "DICM") {
		return null;
	}

	const latin = new TextDecoder("latin1");
	let metaStart = 132;
	let metaEnd = buffer.length;
	if (
		buffer.length >= 144 &&
		buffer.readUInt16LE(132) === 0x0002 &&
		buffer.readUInt16LE(134) === 0x0000 &&
		buffer.subarray(136, 138).toString("latin1") === "UL"
	) {
		const groupLen = buffer.readUInt32LE(140);
		metaStart = 144;
		if (groupLen > 0 && metaStart + groupLen <= buffer.length) {
			metaEnd = metaStart + groupLen;
		}
	}

	const meta = readDicomElements(buffer, metaStart, metaEnd, true, true, latin, 64);
	const transferSyntax = meta.get("0002,0010") || null;
	const implicitVr = transferSyntax === "1.2.840.10008.1.2";
	const bigEndian = transferSyntax === "1.2.840.10008.1.2.2";

	const probe = readDicomElements(buffer, metaEnd, buffer.length, !implicitVr, !bigEndian, latin, 150);
	const declaredCharset = (probe.get("0008,0005") || "").split("\\")[0].trim();
	const enc = DICOM_CHARSETS[declaredCharset] || "latin1";
	let decoder = latin;
	try {
		decoder = new TextDecoder(enc);
	} catch (err) {
		logger.debug("Unsupported DICOM charset; fallback to latin1", { declaredCharset, error: err instanceof Error ? err.message : String(err) });
	}

	const data = readDicomElements(buffer, metaEnd, buffer.length, !implicitVr, !bigEndian, decoder, 300);
	return {
		isDicom: true,
		byteSize,
		headerBytesRead: buffer.length,
		mtimeIso,
		patientName: normalizeDicomName(data.get("0010,0010")),
		patientId: data.get("0010,0020") || null,
		patientBirthDate: normalizeDicomDate(data.get("0010,0030")),
		studyInstanceUid: data.get("0020,000D") || null,
		seriesInstanceUid: data.get("0020,000E") || null,
		sopInstanceUid: data.get("0008,0018") || null,
		studyDate: normalizeDicomDate(data.get("0008,0020")) || normalizeDicomDate(data.get("0008,0021")),
		modality: data.get("0008,0060") || null,
		manufacturer: data.get("0008,0070") || null,
		characterSet: declaredCharset || null,
	};
}

function extractExifDateFromHead(headBuf) {
	const latin = headBuf.toString("latin1");
	const m = latin.match(/(?:^|\D)(19\d{2}|20\d{2}):(0[1-9]|1[0-2]):(0[1-9]|[12]\d|3[01])\s+([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\D|$)/);
	if (!m) return null;
	return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
}

async function computeFileSha256Streaming(filePath) {
	return new Promise((resolve, reject) => {
		const hash = crypto.createHash("sha256");
		const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("error", reject);
		stream.on("end", () => resolve(hash.digest("hex")));
	});
}

function normalizePatientMatchKey(name) {
	return String(name || "")
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^a-zа-я0-9]+/gi, " ")
		.trim();
}

function matchPatientFromHints(metadata, patientsHint) {
	if (!Array.isArray(patientsHint) || patientsHint.length === 0) {
		return { matchedPatientExternalId: null, matchMethod: null };
	}
	if (metadata.patientId) {
		const byExt = patientsHint.find(
			(p) =>
				(p.externalId && String(p.externalId) === String(metadata.patientId)) ||
				(p.cardNumber && String(p.cardNumber) === String(metadata.patientId)),
		);
		if (byExt) {
			return { matchedPatientExternalId: String(byExt.externalId || byExt.id), matchMethod: "patient_id" };
		}
	}
	if (metadata.patientName) {
		const targetName = normalizePatientMatchKey(metadata.patientName);
		if (targetName) {
			const byName = patientsHint.find(
				(p) => normalizePatientMatchKey(p.fullName) === targetName,
			);
			if (byName) {
				return { matchedPatientExternalId: String(byName.externalId || byName.id), matchMethod: "full_name" };
			}
		}
	}
	return { matchedPatientExternalId: null, matchMethod: null };
}

async function scanImagingRoot(params = {}) {
	const rootDir = String(params.rootDir || "").trim();
	if (!rootDir || !fs.existsSync(rootDir)) {
		return {
			ok: false,
			rootDir,
			error: "Указанная папка снимков не существует.",
			studies: [],
			files: [],
			matchedCount: 0,
			unassignedCount: 0,
			totalBytes: 0,
			truncated: false,
		};
	}
	const rootStat = await fs.promises.lstat(rootDir);
	if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
		return {
			ok: false,
			rootDir,
			error: "Корневой путь снимков не может быть символической ссылкой или файлом.",
			studies: [],
			files: [],
			matchedCount: 0,
			unassignedCount: 0,
			totalBytes: 0,
			truncated: false,
		};
	}

	const maxFiles = Math.max(1, Math.min(Number(params.maxFiles || DEFAULT_MAX_FILES), 100_000));
	const maxDepth = Math.max(0, Math.min(Number(params.maxDepth ?? DEFAULT_MAX_DEPTH), 20));
	const timeoutMs = Math.max(500, Math.min(Number(params.timeoutMs || 30_000), 120_000));
	const computeSha256 = params.computeSha256 !== false;
	const patientsHint = Array.isArray(params.patientsHint) ? params.patientsHint : [];
	const deadline = Date.now() + timeoutMs;

	const files = [];
	const studyMap = new Map();
	const queue = [{ dir: rootDir, depth: 0 }];
	const visited = new Set();
	let scannedFiles = 0;
	let matchedCount = 0;
	let unassignedCount = 0;
	let totalBytes = 0;
	let truncated = false;

	while (queue.length > 0) {
		if (Date.now() >= deadline || scannedFiles >= maxFiles) {
			truncated = true;
			break;
		}
		const current = queue.shift();
		if (!current) break;
		const resolvedDir = path.resolve(current.dir).toLowerCase();
		if (visited.has(resolvedDir)) continue;
		visited.add(resolvedDir);

		let entries;
		try {
			entries = await fs.promises.readdir(current.dir, { withFileTypes: true });
		} catch (err) {
			logger.debug("Skipping unreadable imaging dir", { dir: current.dir, error: err instanceof Error ? err.message : String(err) });
			continue;
		}

		for (const entry of entries) {
			if (Date.now() >= deadline || scannedFiles >= maxFiles) {
				truncated = true;
				break;
			}
			const fullPath = path.join(current.dir, entry.name);
			if (entry.isDirectory()) {
				if (current.depth < maxDepth) {
					queue.push({ dir: fullPath, depth: current.depth + 1 });
				}
				continue;
			}
			if (!entry.isFile()) continue;
			if (isBlockedExecutableName(entry.name)) continue;

			const ext = path.extname(entry.name).toLowerCase();
			const mayBeDicom = DICOM_EXTENSIONS.has(ext) || !ext || /^\.[\d]+$/.test(ext);
			const isImage = IMAGE_EXTENSIONS.has(ext);
			if (!mayBeDicom && !isImage) continue;

			scannedFiles += 1;
			try {
				let dicomMeta = null;
				if (mayBeDicom) {
					dicomMeta = await parseDicomHeader256Kb(fullPath);
				}

				if (dicomMeta) {
					totalBytes += dicomMeta.byteSize;
					const sha256 = computeSha256 ? await computeFileSha256Streaming(fullPath) : null;
					const patientMatch = matchPatientFromHints(dicomMeta, patientsHint);
					if (patientMatch.matchedPatientExternalId) matchedCount += 1;
					else unassignedCount += 1;

					const record = {
						filePath: fullPath,
						fileName: entry.name,
						kind: "dicom",
						byteSize: dicomMeta.byteSize,
						headerBytesRead: dicomMeta.headerBytesRead,
						sha256,
						patientName: dicomMeta.patientName,
						patientId: dicomMeta.patientId,
						studyInstanceUid: dicomMeta.studyInstanceUid,
						seriesInstanceUid: dicomMeta.seriesInstanceUid,
						sopInstanceUid: dicomMeta.sopInstanceUid,
						studyDate: dicomMeta.studyDate,
						modality: dicomMeta.modality || "CT",
						manufacturer: dicomMeta.manufacturer,
						...patientMatch,
					};
					files.push(record);

					const studyKey = dicomMeta.studyInstanceUid || path.dirname(fullPath);
					const existingStudy = studyMap.get(studyKey);
					if (existingStudy) {
						existingStudy.fileCount += 1;
						existingStudy.totalBytes += dicomMeta.byteSize;
					} else {
						studyMap.set(studyKey, {
							studyKey,
							studyInstanceUid: dicomMeta.studyInstanceUid,
							patientName: dicomMeta.patientName,
							patientId: dicomMeta.patientId,
							modality: dicomMeta.modality || "CT",
							studyDate: dicomMeta.studyDate,
							fileCount: 1,
							totalBytes: dicomMeta.byteSize,
							matchedPatientExternalId: patientMatch.matchedPatientExternalId,
						});
					}
					continue;
				}

				if (isImage) {
					const { buffer, byteSize, mtimeIso } = await readHeadBytes(fullPath, IMAGE_EXIF_HEAD_BYTES);
					totalBytes += byteSize;
					const sha256 = computeSha256 ? await computeFileSha256Streaming(fullPath) : null;
					const filenameMeta = parseHotFolderFilenameMetadata(entry.name, fullPath);
					const exifCapturedAt = extractExifDateFromHead(buffer);
					const patientMatch = matchPatientFromHints(
						{ patientId: filenameMeta.patientId || null, patientName: null },
						patientsHint,
					);
					if (patientMatch.matchedPatientExternalId) matchedCount += 1;
					else unassignedCount += 1;

					files.push({
						filePath: fullPath,
						fileName: entry.name,
						kind: filenameMeta.fileCategory || "image",
						byteSize,
						headerBytesRead: buffer.length,
						sha256,
						patientName: null,
						patientId: filenameMeta.patientId || null,
						toothCode: filenameMeta.toothCode || null,
						vendor: filenameMeta.vendor,
						modality: filenameMeta.modality,
						capturedAt: exifCapturedAt || mtimeIso,
						...patientMatch,
					});
				}
			} catch (err) {
				logger.debug("Skipping unreadable imaging file", {
					fullPath,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	}

	return {
		ok: true,
		rootDir,
		files,
		studies: Array.from(studyMap.values()),
		matchedCount,
		unassignedCount,
		totalBytes,
		truncated,
	};
}

module.exports = {
	DICOM_HEADER_BYTES,
	IMAGE_EXIF_HEAD_BYTES,
	parseDicomHeader256Kb,
	extractExifDateFromHead,
	computeFileSha256Streaming,
	scanImagingRoot,
};
