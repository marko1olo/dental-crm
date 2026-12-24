/**
 * @file uiAutomationTools.ts
 * @description Инструмент Windows UI Automation (`desktop_ui_tree`) через локальный агент DENTE Desktop.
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

export const desktopUiTreeSchema = z.object({
	action: z
		.enum(["tree", "find", "click_element", "set_value", "read_value"])
		.default("tree")
		.describe("Действие Windows UI Automation"),
	hwnd: z.number().int().positive().optional().describe("Опциональный HWND целевого окна"),
	name: z.string().max(512).optional().describe("Имя элемента управления"),
	automationId: z.string().max(512).optional().describe("AutomationId элемента"),
	controlType: z.string().max(128).optional().describe("Тип контрола (Button, Edit, Text...)"),
	value: z.string().max(10_000).optional().describe("Значение для set_value"),
	maxDepth: z.number().int().min(1).max(6).optional().describe("Максимальная глубина дерева"),
	maxNodes: z.number().int().min(10).max(250).optional().describe("Максимум узлов в ответе"),
	maxResults: z.number().int().min(1).max(100).optional().describe("Максимум совпадений при поиске"),
});

export type DesktopUiTreeInput = z.input<typeof desktopUiTreeSchema>;

export async function handleDesktopUiTree(args: DesktopUiTreeInput, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;
	const action = args.action ?? "tree";
	if (action === "set_value" && args.value === undefined) {
		return { success: false, error: "Для set_value укажите поле value." };
	}
	if (
		(action === "click_element" || action === "set_value" || action === "read_value") &&
		!args.name &&
		!args.automationId &&
		!args.controlType
	) {
		return {
			success: false,
			error: `Для действия '${action}' укажите хотя бы один критерий: name, automationId или controlType.`,
		};
	}

	const res =
		action === "tree" && !args.hwnd && !args.maxDepth && !args.maxNodes
			? await requestHwAgent("GET", "/api/os/ui-tree")
			: await requestHwAgent("POST", "/api/os/ui-tree", { ...args, action });

	if (!res.ok) {
		return { success: false, code: res.code, error: res.error };
	}
	const nested = isPlainRecord(res.data.data) ? res.data.data : null;
	const okFlag =
		res.data.ok !== false &&
		res.data.found !== false &&
		nested?.ok !== false &&
		nested?.found !== false;
	return {
		success: okFlag,
		action,
		...res.data,
	};
}

export const desktopUiTreeTool: DentalToolEntry<typeof desktopUiTreeSchema> = {
	name: "desktop_ui_tree",
	description: "Чтение дерева элементов окон Windows, поиск, нажатие кнопок, чтение и ввод значений полей через UI Automation (desktop_native).",
	schema: desktopUiTreeSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"desktop_ui_tree",
		"Инспекция и управление элементами интерфейса программ Windows.",
		desktopUiTreeSchema,
	),
	handler: handleDesktopUiTree,
};
