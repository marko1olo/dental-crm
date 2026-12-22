/**
 * @file processListTools.ts
 * @description Инструмент просмотра и завершения процессов Windows (`desktop_processes`) с защитой PID DENTE/PG18.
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

function collectLocalProtectedPids(): Set<number> {
	const set = new Set<number>([process.pid]);
	if (Number.isInteger(process.ppid) && process.ppid > 0) set.add(process.ppid);
	for (const envName of ["DENTE_API_PID", "DENTE_PG_PID", "DENTE_ELECTRON_PID"]) {
		const val = Number.parseInt(process.env[envName] || "", 10);
		if (Number.isInteger(val) && val > 0) set.add(val);
	}
	return set;
}

export const desktopProcessesSchema = z.object({
	action: z.enum(["list", "inspect", "kill"]).default("list").describe("Действие над процессами"),
	filterName: z.string().max(256).optional().describe("Фильтр по имени процесса или заголовку окна"),
	pid: z.number().int().optional().describe("PID процесса (обязателен для inspect и kill)"),
});

export type DesktopProcessesInput = z.input<typeof desktopProcessesSchema>;

export async function handleDesktopProcesses(args: DesktopProcessesInput, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;
	const action = args.action ?? "list";

	if (action === "inspect" || action === "kill") {
		if (!Number.isInteger(args.pid) || (args.pid ?? 0) <= 0) {
			return {
				success: false,
				code: "INVALID_PID",
				error: "Укажите положительный целочисленный PID процесса.",
			};
		}
		if (action === "kill" && collectLocalProtectedPids().has(args.pid ?? -1)) {
			return {
				success: false,
				code: "PROTECTED_PID",
				error: `Отказ безопасности: PID ${args.pid} принадлежит защищённому процессу DENTE или PostgreSQL.`,
			};
		}
	}

	const res =
		action === "list" && !args.filterName
			? await requestHwAgent("GET", "/api/os/processes")
			: await requestHwAgent("POST", "/api/os/processes", {
					action,
					...(args.filterName ? { filterName: args.filterName } : {}),
					...(args.pid !== undefined ? { pid: args.pid } : {}),
				});

	if (!res.ok) {
		return { success: false, code: res.code, error: res.error };
	}
	return {
		success: res.data.ok !== false,
		action,
		...res.data,
	};
}

export const desktopProcessesTool: DentalToolEntry<typeof desktopProcessesSchema> = {
	name: "desktop_processes",
	description: "Список, инспекция и безопасное завершение процессов Windows с защитой DENTE и PostgreSQL (desktop_native).",
	schema: desktopProcessesSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"desktop_processes",
		"Просмотр и безопасное управление процессами рабочей станции врача.",
		desktopProcessesSchema,
	),
	handler: handleDesktopProcesses,
};
