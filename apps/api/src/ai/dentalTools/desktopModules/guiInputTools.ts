/**
 * @file guiInputTools.ts
 * @description Инструмент управления мышью и клавиатурой Windows (`desktop_input`) через локальный агент DENTE Desktop.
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

export const desktopInputSchema = z.object({
	action: z
		.enum(["mouse_move", "mouse_click", "mouse_drag", "scroll", "type_text", "press_key", "hotkey"])
		.describe("Действие ввода мыши или клавиатуры"),
	x: z.number().int().optional().describe("Координата X (px)"),
	y: z.number().int().optional().describe("Координата Y (px)"),
	fromX: z.number().int().optional().describe("Начальный X для mouse_drag"),
	fromY: z.number().int().optional().describe("Начальный Y для mouse_drag"),
	toX: z.number().int().optional().describe("Конечный X для mouse_drag"),
	toY: z.number().int().optional().describe("Конечный Y для mouse_drag"),
	button: z.enum(["left", "right", "middle"]).optional().describe("Кнопка мыши"),
	clicks: z.number().int().min(1).max(3).optional().describe("Количество кликов (1-3)"),
	deltaY: z.number().int().optional().describe("Смещение прокрутки (отрицательное — вниз)"),
	text: z.string().max(10_000).optional().describe("Текст для ввода (поддерживает кириллицу)"),
	key: z.string().max(32).optional().describe("Клавиша для press_key (enter, tab, esc, f5...)"),
	keys: z.array(z.string().max(32)).max(6).optional().describe("Сочетание клавиш для hotkey (например, ['ctrl','s'])"),
}).strict();

export type DesktopInputArgs = z.infer<typeof desktopInputSchema>;

export async function handleDesktopInput(args: DesktopInputArgs, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;

	if (args.action === "mouse_move" && (args.x === undefined || args.y === undefined)) {
		return { success: false, error: "Для mouse_move укажите координаты x и y." };
	}
	if (
		args.action === "mouse_drag" &&
		(args.fromX === undefined || args.fromY === undefined || args.toX === undefined || args.toY === undefined)
	) {
		return { success: false, error: "Для mouse_drag укажите fromX, fromY, toX и toY." };
	}
	if (args.action === "type_text" && args.text === undefined) {
		return { success: false, error: "Для type_text укажите text." };
	}
	if (args.action === "press_key" && !args.key?.trim()) {
		return { success: false, error: "Для press_key укажите key." };
	}
	if (args.action === "hotkey" && (!args.keys || args.keys.length === 0)) {
		return { success: false, error: "Для hotkey укажите непустой массив keys." };
	}

	const res = await requestHwAgent("POST", "/api/os/input", { ...args });
	if (!res.ok) {
		return { success: false, code: res.code, error: res.error };
	}
	return {
		success: res.data.ok !== false,
		action: args.action,
		...res.data,
	};
}

export const desktopInputTool: DentalToolEntry<typeof desktopInputSchema> = {
	name: "desktop_input",
	description: "Управление мышью и клавиатурой Windows с безопасным вводом кириллицы (desktop_native).",
	schema: desktopInputSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"desktop_input",
		"Клики, перемещение мыши, прокрутка, сочетания клавиш и ввод текста на ПК врача.",
		desktopInputSchema,
	),
	handler: handleDesktopInput,
};
