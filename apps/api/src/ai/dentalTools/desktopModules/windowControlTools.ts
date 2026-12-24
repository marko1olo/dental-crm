/**
 * @file windowControlTools.ts
 * @description Инструмент управления окнами Windows (`desktop_windows`) через локальный агент DENTE Desktop.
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
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { requestHwAgent } from "./hwAgentClient.js";

export const desktopWindowsSchema = z.object({
	action: z
		.enum(["list", "focus", "move_resize", "minimize", "maximize", "restore", "close"])
		.default("list")
		.describe("Действие над окном Windows"),
	hwnd: z.number().int().positive().optional().describe("Дескриптор окна (HWND), обязателен для всех действий кроме list"),
	x: z.number().int().optional().describe("Позиция X (px) для move_resize"),
	y: z.number().int().optional().describe("Позиция Y (px) для move_resize"),
	width: z.number().int().min(50).max(16384).optional().describe("Ширина (px) для move_resize"),
	height: z.number().int().min(50).max(16384).optional().describe("Высота (px) для move_resize"),
});

export type DesktopWindowsInput = z.input<typeof desktopWindowsSchema>;

export async function handleDesktopWindows(args: DesktopWindowsInput, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;
	const action = args.action ?? "list";
	if (action !== "list" && (!Number.isInteger(args.hwnd) || (args.hwnd ?? 0) <= 0)) {
		return {
			success: false,
			error: `Для действия '${action}' укажите положительный идентификатор окна (hwnd).`,
		};
	}
	if (
		action === "move_resize" &&
		(args.width === undefined || args.height === undefined || args.width < 50 || args.height < 50)
	) {
		return {
			success: false,
			error: "Для изменения размера окна укажите width и height не меньше 50 px.",
		};
	}

	const res =
		action === "list"
			? await requestHwAgent("GET", "/api/os/windows")
			: await requestHwAgent("POST", "/api/os/windows", {
					action,
					hwnd: args.hwnd,
					...(args.x !== undefined ? { x: args.x } : {}),
					...(args.y !== undefined ? { y: args.y } : {}),
					...(args.width !== undefined ? { width: args.width } : {}),
					...(args.height !== undefined ? { height: args.height } : {}),
				});

	if (!res.ok) {
		return { success: false, code: res.code, error: res.error };
	}
	const nested = isPlainRecord(res.data.data) ? res.data.data : null;
	const okFlag =
		res.data.ok !== false &&
		res.data.focused !== false &&
		nested?.ok !== false &&
		nested?.focused !== false;
	return {
		success: okFlag,
		action,
		...res.data,
	};
}

export const desktopWindowsTool: DentalToolEntry<typeof desktopWindowsSchema> = {
	name: "desktop_windows",
	description: "Управление окнами Windows на рабочей станции врача (список, фокус, перемещение, размер, свернуть/развернуть, закрыть) (desktop_native).",
	schema: desktopWindowsSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"desktop_windows",
		"Просмотр и управление окнами приложений на ПК врача (Windows).",
		desktopWindowsSchema,
	),
	handler: handleDesktopWindows,
};
