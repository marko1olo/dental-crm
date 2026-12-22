/**
 * @file systemStatusTools.ts
 * @description Инструмент диагностики состояния ПК врача (`desktop_system_status`): CPU, RAM, диски, принтеры, COM-порты.
 */

import os from "node:os";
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
import { isHwAgentConfigured, requestHwAgent } from "./hwAgentClient.js";

export const desktopSystemStatusSchema = z.object({
	includePeripherals: z.boolean().default(true).describe("Запросить список принтеров и COM-портов через локальный агент"),
});

export type DesktopSystemStatusInput = z.input<typeof desktopSystemStatusSchema>;

export async function handleDesktopSystemStatus(args: DesktopSystemStatusInput, context: DentalToolContext) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;

	if (isHwAgentConfigured() && args.includePeripherals !== false) {
		const res = await requestHwAgent("GET", "/api/os/system");
		if (res.ok) {
			return {
				success: true,
				source: "hw_agent",
				...res.data,
			};
		}
		return {
			success: false,
			code: res.code,
			error: res.error,
		};
	}

	const cpus = os.cpus();
	const totalBytes = os.totalmem();
	const freeBytes = os.freemem();
	return {
		success: true,
		source: "node_local",
		platform: process.platform,
		hostname: os.hostname(),
		uptimeSeconds: Math.round(os.uptime()),
		cpu: {
			model: cpus[0]?.model || "unknown",
			cores: cpus.length,
			loadAvg: os.loadavg(),
		},
		memory: {
			totalBytes,
			freeBytes,
			usedBytes: Math.max(0, totalBytes - freeBytes),
		},
		printers: [],
		serialPorts: [],
		note: isHwAgentConfigured()
			? "Периферия не запрашивалась."
			: "Локальный агент периферии не подключён — показаны только показатели процессора и памяти.",
	};
}

export const desktopSystemStatusTool: DentalToolEntry<typeof desktopSystemStatusSchema> = {
	name: "desktop_system_status",
	description: "Диагностика ресурсов ПК врача (CPU, память, диски, принтеры, COM-порты) (desktop_native).",
	schema: desktopSystemStatusSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"desktop_system_status",
		"Проверка состояния компьютера, свободной памяти, дисков, принтеров и портов.",
		desktopSystemStatusSchema,
	),
	handler: handleDesktopSystemStatus,
};
