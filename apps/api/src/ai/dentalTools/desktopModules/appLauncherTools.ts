/**
 * @file appLauncherTools.ts
 * @description Запуск внешнего медицинского ПО клиники (Planmeca, Vatech, 3Shape, Sidexis, Exocad).
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { aiLogger } from "../../aiLogger.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { STANDARD_APP_PATHS } from "./appLauncherPaths.js";
import {
	checkIsLocalWorkstation,
	DESKTOP_DENIED_RESPONSE,
	getTenantDropzonePath,
	isPathSafeAsync,
} from "./desktopSecurity.js";

async function spawnDetachedWithErrorGuard(
	command: string,
	args: readonly string[],
	options: { cwd?: string | undefined; appLabel: string },
): Promise<{ ok: true; pid?: number | undefined } | { ok: false; error: string }> {
	return await new Promise((resolve) => {
		let settled = false;
		const finish = (result: { ok: true; pid?: number | undefined } | { ok: false; error: string }) => {
			if (settled) return;
			settled = true;
			resolve(result);
		};
		try {
			const child = spawn(command, [...args], {
				detached: true,
				stdio: "ignore",
				...(options.cwd ? { cwd: options.cwd } : {}),
				windowsHide: false,
			});
			child.once("error", (err) => {
				aiLogger.warn("AppLauncherTools", `Spawn error for ${options.appLabel}`, err, { command });
				finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
			});
			child.once("spawn", () => {
				child.unref();
				finish({ ok: true, pid: child.pid });
			});
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			aiLogger.warn("AppLauncherTools", `Synchronous spawn failure for ${options.appLabel}`, err, { command });
			finish({ ok: false, error: message });
		}
	});
}

export const launchWorkstationAppSchema = z.object({
	appType: z
		.enum([
			"vatech_ezdent",
			"planmeca_romexis",
			"ezsensor",
			"ondemand3d",
			"sidexis",
			"threeshape_dental_system",
			"exocad",
			"itero",
			"explorer_custom",
			"custom_executable",
		])
		.describe("Тип запускаемого стоматологического ПО клиники"),
	customExecutablePath: z.string().optional().describe("Пользовательский путь к exe"),
	targetPatientFolder: z.string().optional().describe("Папка снимков пациента"),
	patientId: z.string().uuid().optional().describe("UUID пациента для дропзоны"),
	commandLineArgs: z.array(z.string()).optional().describe("Аргументы запуска"),
});

export type LaunchWorkstationAppInput = z.infer<typeof launchWorkstationAppSchema>;

export async function handleLaunchWorkstationApp(
	args: LaunchWorkstationAppInput,
	context: DentalToolContext,
) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;

	let exePath = args.customExecutablePath;
	if (!exePath && args.appType !== "explorer_custom") {
		const candidates = STANDARD_APP_PATHS[args.appType] || [];
		for (const candidate of candidates) {
			if (fs.existsSync(candidate)) {
				exePath = candidate;
				break;
			}
		}
	}

	let patientFolder = args.targetPatientFolder;
	if (patientFolder && !(await isPathSafeAsync(patientFolder))) {
		return {
			success: false,
			appType: args.appType,
			error: "Отказ безопасности: переданный путь к папке пациента указывает на защищённую системную область.",
		};
	}
	if (!patientFolder && args.patientId) {
		patientFolder = getTenantDropzonePath(
			context.organizationId,
			args.patientId,
			context.localDropzonePath,
		);
	}

	if (args.appType === "explorer_custom") {
		const isWin = process.platform === "win32";
		const isMac = process.platform === "darwin";
		const folderToOpen = patientFolder || (isWin ? process.env.USERPROFILE || "C:\\" : os.homedir());
		if (!(await isPathSafeAsync(folderToOpen))) {
			return {
				success: false,
				appType: args.appType,
				error: "Отказ безопасности: открытие системных директорий в файловом менеджере заблокировано.",
			};
		}
		const opener = isWin ? "explorer.exe" : isMac ? "open" : "xdg-open";
		const openerLabel = isWin ? "Проводник Windows" : isMac ? "Finder (macOS)" : "Файловый менеджер (Linux)";
		const launched = await spawnDetachedWithErrorGuard(opener, [folderToOpen], {
			appLabel: args.appType,
		});
		if (!launched.ok) {
			return { success: false, appType: args.appType, error: `Не удалось запустить ${opener}: ${launched.error}` };
		}
		return {
			success: true,
			appType: args.appType,
			launchedPath: opener,
			pid: launched.pid,
			argument: folderToOpen,
			message: `${openerLabel} открыл папку: '${folderToOpen}'`,
		};
	}

	if (!exePath || !fs.existsSync(exePath)) {
		return {
			success: false,
			appType: args.appType,
			checkedPath: exePath || "Стандартные каталоги установки не найдены",
			error: `Исполняемый файл для '${args.appType}' не найден на этой рабочей станции.`,
		};
	}

	const procArgs: string[] = [];
	if (patientFolder) procArgs.push(patientFolder);
	if (args.commandLineArgs) procArgs.push(...args.commandLineArgs);
	const isMacAppBundle = process.platform === "darwin" && exePath.toLowerCase().endsWith(".app");
	const spawnCmd = isMacAppBundle ? "open" : exePath;
	const spawnArgs = isMacAppBundle
		? ["-a", exePath, ...(procArgs.length > 0 ? ["--args", ...procArgs] : [])]
		: procArgs;
	const launched = await spawnDetachedWithErrorGuard(spawnCmd, spawnArgs, {
		cwd: path.dirname(exePath),
		appLabel: args.appType,
	});
	if (!launched.ok) {
		return { success: false, appType: args.appType, error: `Сбой запуска программы '${args.appType}': ${launched.error}` };
	}
	return {
		success: true,
		appType: args.appType,
		launchedPath: exePath,
		pid: launched.pid,
		argumentsPassed: procArgs,
		message: `Медицинская программа '${args.appType}' запущена на рабочей станции врача.`,
	};
}

export const launchWorkstationAppTool: DentalToolEntry<typeof launchWorkstationAppSchema> = {
	name: "launch_workstation_app",
	description:
		"Запуск медицинских стоматологических программ и файлового менеджера (Windows / macOS / Linux) с передачей папки снимков пациента (desktop_native).",
	schema: launchWorkstationAppSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"launch_workstation_app",
		"Запуск стоматологического ПО или папки снимков на локальной станции врача (Windows / macOS / Linux).",
		launchWorkstationAppSchema,
	),
	handler: handleLaunchWorkstationApp,
};
