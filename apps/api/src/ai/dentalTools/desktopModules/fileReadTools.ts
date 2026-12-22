/**
 * @file fileReadTools.ts
 * @description Безопасное чтение клинических файлов с поддержкой срезов строк и детекцией DICOM.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { z } from "zod";
import { aiLogger } from "../../aiLogger.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	checkIsLocalWorkstation,
	DESKTOP_DENIED_RESPONSE,
	isPathSafeAsync,
} from "./desktopSecurity.js";
import { isCbctToken } from "./fileSearchHelper.js";

export const readClinicalFileSchema = z.object({
	filePath: z.string().min(1, "Путь к файлу обязателен").describe("Абсолютный путь к файлу на ПК"),
	startLine: z.number().int().min(1).optional().describe("Начальная строка для чтения (1-индексация)"),
	endLine: z.number().int().min(1).optional().describe("Конечная строка для чтения включительно"),
	contentOffset: z.number().int().min(0).optional().describe("Байтовое смещение от начала файла"),
	maxBytes: z.number().int().min(100).max(10000000).default(200000).describe("Максимум байт"),
	asBinaryBase64: z.boolean().optional().describe("Возвращать содержимое в виде base64"),
});

export type ReadClinicalFileInput = z.input<typeof readClinicalFileSchema>;

async function checkDicom(filePath: string, size: number) {
	if (size < 132) return { isDicom: false, dicomMeta: undefined };
	const checkBuf = Buffer.alloc(132);
	const fd = await fs.promises.open(filePath, "r");
	let bytesRead = 0;
	try {
		const res = await fd.read(checkBuf, 0, 132, 0);
		bytesRead = res.bytesRead;
	} finally {
		await fd.close();
	}
	if (bytesRead === 132 && checkBuf.toString("ascii", 128, 132) === "DICM") {
		return {
			isDicom: true,
			dicomMeta: {
				signature: "DICM",
				detectedModality: isCbctToken(filePath) ? "CBCT" : "RVG",
				preambleBytes: 128,
			},
		};
	}
	return { isDicom: false, dicomMeta: undefined };
}

async function readLineSliceStreaming(
	filePath: string,
	startLine: number,
	endLine: number | undefined,
	maxBytes: number,
): Promise<{ lines: string[]; totalLines: number; truncatedByBytes: boolean; bytesRead: number }> {
	const collected: string[] = [];
	let totalLines = 0;
	let collectedBytes = 0;
	let truncatedByBytes = false;
	const stream = fs.createReadStream(filePath, { encoding: "utf8" });
	const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
	try {
		for await (const line of rl) {
			totalLines += 1;
			if (totalLines < startLine) continue;
			if (endLine !== undefined && totalLines > endLine) continue;
			const lineBytes = Buffer.byteLength(line, "utf8") + (collected.length > 0 ? 1 : 0);
			if (collectedBytes + lineBytes > maxBytes) {
				truncatedByBytes = true;
				continue;
			}
			collected.push(line);
			collectedBytes += lineBytes;
		}
	} finally {
		rl.close();
		stream.destroy();
	}
	return { lines: collected, totalLines, truncatedByBytes, bytesRead: collectedBytes };
}

export async function handleReadClinicalFile(args: ReadClinicalFileInput, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;
	const normalized = path.normalize(args.filePath);
	if (!(await isPathSafeAsync(normalized))) {
		return { success: false, error: "Отказ безопасности: доступ к защищенным системным файлам заблокирован." };
	}
	if (!fs.existsSync(normalized)) {
		return { success: false, error: `Файл не найден по пути: '${normalized}'` };
	}
	try {
		const stat = await fs.promises.stat(normalized);
		const offset = args.contentOffset ?? 0;
		const maxBytes = args.maxBytes ?? 200000;
		const { isDicom, dicomMeta } = await checkDicom(normalized, stat.size);

		if (
			!args.asBinaryBase64 &&
			offset === 0 &&
			(args.startLine !== undefined || args.endLine !== undefined)
		) {
			const start = Math.max(1, args.startLine ?? 1);
			if (args.endLine !== undefined && start > args.endLine) {
				return { success: false, error: `Некорректный диапазон строк: startLine (${start}) > endLine (${args.endLine}).` };
			}
			const streamed = await readLineSliceStreaming(normalized, start, args.endLine, maxBytes);
			const effectiveEnd =
				streamed.totalLines === 0
					? 0
					: Math.min(streamed.totalLines, args.endLine ?? streamed.totalLines);
			if (streamed.totalLines > 0 && start > streamed.totalLines) {
				return { success: false, error: `Некорректный диапазон строк: startLine (${start}) > totalLines (${streamed.totalLines}).` };
			}
			return {
				success: true,
				filePath: normalized,
				fileSizeBytes: stat.size,
				bytesRead: streamed.bytesRead,
				totalLines: streamed.totalLines,
				startLine: start,
				endLine: effectiveEnd,
				isTruncated: streamed.truncatedByBytes || effectiveEnd < streamed.totalLines,
				isDicom,
				dicomMeta,
				content: streamed.lines.join("\n"),
			};
		}

		const readLimit = Math.min(stat.size - offset, maxBytes);
		if (readLimit <= 0) {
			return { success: true, filePath: normalized, fileSizeBytes: stat.size, bytesRead: 0, isTruncated: false, content: "" };
		}
		const fd = await fs.promises.open(normalized, "r");
		const buffer = Buffer.alloc(readLimit);
		let bytesRead = 0;
		try {
			const readRes = await fd.read(buffer, 0, readLimit, offset);
			bytesRead = readRes.bytesRead;
		} finally {
			await fd.close();
		}
		const sliceBuf = buffer.subarray(0, bytesRead);
		if (args.asBinaryBase64) {
			return {
				success: true, filePath: normalized, fileSizeBytes: stat.size, bytesRead,
				isTruncated: stat.size > offset + bytesRead, isDicom, dicomMeta, isBinaryBase64: true,
				content: sliceBuf.toString("base64"),
			};
		}
		const textContent = sliceBuf.toString("utf8");
		if (args.startLine !== undefined || args.endLine !== undefined) {
			const lines = textContent.split(/\r?\n/);
			const start = Math.max(1, args.startLine ?? 1);
			const end = Math.min(lines.length, args.endLine ?? lines.length);
			if (start > end) {
				return { success: false, error: `Некорректный диапазон строк: startLine (${start}) > endLine (${end}).` };
			}
			return {
				success: true, filePath: normalized, fileSizeBytes: stat.size, bytesRead,
				totalLines: lines.length, startLine: start, endLine: end,
				isTruncated: stat.size > offset + bytesRead || end < lines.length, isDicom, dicomMeta,
				content: lines.slice(start - 1, end).join("\n"),
			};
		}
		return {
			success: true, filePath: normalized, fileSizeBytes: stat.size, bytesRead,
			isTruncated: stat.size > offset + bytesRead, isDicom, dicomMeta, content: textContent,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		aiLogger.warn("FileReadTools", "Failed to read clinical file", err, { filePath: args.filePath });
		return { success: false, error: `Ошибка чтения файла: ${message}` };
	}
}

export const readClinicalFileTool: DentalToolEntry<typeof readClinicalFileSchema> = {
	name: "read_clinical_file",
	description: "Безопасное чтение клинических файлов с поддержкой срезов строк и детекцией DICOM (desktop_native).",
	schema: readClinicalFileSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition("read_clinical_file", "Чтение локального клинического файла.", readClinicalFileSchema),
	handler: handleReadClinicalFile,
};

export const readLocalClinicalFileSchema = readClinicalFileSchema;
export const handleReadLocalClinicalFile = handleReadClinicalFile;
export const readLocalClinicalFileTool: DentalToolEntry<typeof readLocalClinicalFileSchema> = {
	...readClinicalFileTool,
	name: "read_local_clinical_file",
	definition: createOpenAIToolDefinition("read_local_clinical_file", "Чтение файла на диске станции врача.", readLocalClinicalFileSchema),
};
