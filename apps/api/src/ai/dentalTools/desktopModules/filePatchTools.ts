/**
 * @file filePatchTools.ts
 * @description Точечный патчинг и редактирование файлов на ПК врача с проверкой уникальности.
 */

import fs from "node:fs";
import path from "node:path";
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
	isEditableExtensionAllowed,
	isPathSafeAsync,
} from "./desktopSecurity.js";
import { writeFileAtomic } from "./fileWriteTools.js";

export const replaceFileContentSchema = z.object({
	targetFile: z.string().min(1, "Путь к файлу обязателен").describe("Путь к файлу на ПК для редактирования"),
	targetContent: z.string().min(1, "Искомый фрагмент обязателен").describe("Точный блок текста для замены"),
	replacementContent: z.string().describe("Новый текст для замены"),
	startLine: z.number().int().min(1).optional().describe("Начальная строка для поиска"),
	endLine: z.number().int().min(1).optional().describe("Конечная строка диапазона поиска"),
	allowMultiple: z.boolean().default(false).describe("Разрешить замену нескольких вхождений"),
});
export type ReplaceFileContentInput = z.input<typeof replaceFileContentSchema>;

function detectDominantEol(text: string): "\r\n" | "\n" {
	const crlfCount = (text.match(/\r\n/g) ?? []).length;
	const lfCount = (text.replace(/\r\n/g, "").match(/\n/g) ?? []).length;
	return crlfCount > 0 && crlfCount >= lfCount ? "\r\n" : "\n";
}

function normalizeEol(text: string, eol: "\r\n" | "\n"): string {
	const lf = text.replace(/\r\n/g, "\n");
	return eol === "\r\n" ? lf.replace(/\n/g, "\r\n") : lf;
}

function applyLineScopedReplace(
	lines: readonly string[],
	eol: "\r\n" | "\n",
	target: string,
	replacement: string,
	start: number,
	end: number,
	allowMult: boolean,
) {
	if (start > end) return { error: `Некорректный диапазон строк: startLine (${start}) > endLine (${end}).` };
	const before = lines.slice(0, start - 1);
	const scope = lines.slice(start - 1, end).join(eol);
	const after = lines.slice(end);
	const normalizedTarget = normalizeEol(target, eol);
	const normalizedReplacement = normalizeEol(replacement, eol);
	const count = scope.split(normalizedTarget).length - 1;
	if (count === 0) return { error: `Фрагмент не найден в строках ${start}-${end}.` };
	if (count > 1 && !allowMult) return { error: `Обнаружено ${count} вхождений в строках ${start}-${end}.` };
	const updated = allowMult ? scope.replaceAll(normalizedTarget, normalizedReplacement) : scope.replace(normalizedTarget, normalizedReplacement);
	return { content: [...before, updated, ...after].join(eol), count };
}

export async function handleReplaceFileContent(args: ReplaceFileContentInput, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;
	const normalized = path.normalize(args.targetFile);
	if (!(await isPathSafeAsync(normalized))) return { success: false, error: "Отказ безопасности: доступ к системным файлам заблокирован." };
	if (!fs.existsSync(normalized)) return { success: false, error: `Файл не найден: '${normalized}'` };
	if (!isEditableExtensionAllowed(normalized, true)) return { success: false, error: "Отказ безопасности: модификация исполняемых бинарников запрещена." };
	try {
		const raw = await fs.promises.readFile(normalized, "utf8");
		const eol = detectDominantEol(raw);
		if (args.startLine !== undefined || args.endLine !== undefined) {
			const lines = raw.split(/\r?\n/);
			const start = Math.max(1, args.startLine ?? 1);
			const end = Math.min(lines.length, args.endLine ?? lines.length);
			const res = applyLineScopedReplace(lines, eol, args.targetContent, args.replacementContent, start, end, args.allowMultiple ?? false);
			if (res.error || res.content === undefined) {
				return { success: false, error: res.error ?? "Не удалось применить замену в указанном диапазоне строк." };
			}
			await writeFileAtomic(normalized, Buffer.from(res.content, "utf8"));
			return { success: true, targetFile: normalized, replacementsCount: res.count, eol: eol === "\r\n" ? "CRLF" : "LF", message: `Заменено ${res.count} вхождений.` };
		}
		const targetText = raw.includes(args.targetContent) ? args.targetContent : normalizeEol(args.targetContent, eol);
		const replacementText = normalizeEol(args.replacementContent, eol);
		const count = raw.split(targetText).length - 1;
		if (count === 0) return { success: false, error: `Фрагмент не найден в файле '${normalized}'.` };
		if (count > 1 && !args.allowMultiple) return { success: false, error: `В файле обнаружено ${count} вхождений. Укажите строки или allowMultiple=true.` };
		const updated = args.allowMultiple ? raw.replaceAll(targetText, replacementText) : raw.replace(targetText, replacementText);
		await writeFileAtomic(normalized, Buffer.from(updated, "utf8"));
		return { success: true, targetFile: normalized, replacementsCount: count, eol: eol === "\r\n" ? "CRLF" : "LF", message: `Обновили файл '${normalized}' (замен: ${count}).` };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		aiLogger.warn("FilePatchTools", "Failed to patch clinical file", err, { targetFile: args.targetFile });
		return { success: false, error: `Сбой редактирования: ${message}` };
	}
}

export const replaceFileContentTool: DentalToolEntry<typeof replaceFileContentSchema> = {
	name: "replace_file_content",
	description: "Точечный патчинг и редактирование файлов на ПК врача: замена точного блока текста с проверкой уникальности (desktop_native).",
	schema: replaceFileContentSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition("replace_file_content", "Точечное редактирование содержимого файла на ПК врача.", replaceFileContentSchema),
	handler: handleReplaceFileContent,
};
