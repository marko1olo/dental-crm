/**
 * @file clipboardTools.ts
 * @description Инструмент работы с буфером обмена Windows (`desktop_clipboard`) через локальный агент DENTE Desktop.
 */

import { z } from "zod";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	checkIsLocalWorkstation,
	DESKTOP_DENIED_RESPONSE,
} from "./desktopSecurity.js";
import { requestHwAgent } from "./hwAgentClient.js";

export const desktopClipboardSchema = z.object({
	action: z
		.enum(["read_text", "write_text", "read_image", "write_image"])
		.describe("Операция с буфером обмена Windows"),
	text: z.string().max(1_000_000).optional().describe("Текст для записи (для write_text)"),
	imageBase64: z.string().max(8_000_000).optional().describe("Base64 или data-URI изображения (для write_image)"),
});

export type DesktopClipboardInput = z.infer<typeof desktopClipboardSchema>;

export async function handleDesktopClipboard(args: DesktopClipboardInput, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;
	if (args.action === "write_text" && args.text === undefined) {
		return { success: false, error: "Для записи в буфер обмена передайте поле text." };
	}
	if (args.action === "write_image" && !args.imageBase64) {
		return { success: false, error: "Для записи изображения в буфер обмена передайте поле imageBase64." };
	}

	const res =
		args.action === "read_text"
			? await requestHwAgent("GET", "/api/os/clipboard")
			: await requestHwAgent("POST", "/api/os/clipboard", {
					action: args.action,
					...(args.text !== undefined ? { text: args.text } : {}),
					...(args.imageBase64 !== undefined ? { imageBase64: args.imageBase64 } : {}),
				});

	if (!res.ok) {
		return { success: false, code: res.code, error: res.error };
	}
	return {
		success: res.data.ok !== false,
		action: args.action,
		...res.data,
	};
}

export const desktopClipboardTool: DentalToolEntry<typeof desktopClipboardSchema> = {
	name: "desktop_clipboard",
	description: "Чтение и запись текста или изображения в буфер обмена Windows (desktop_native).",
	schema: desktopClipboardSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"desktop_clipboard",
		"Работа с текстом и изображениями в буфере обмена ПК врача.",
		desktopClipboardSchema,
	),
	handler: handleDesktopClipboard,
};
