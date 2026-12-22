/**
 * @file screenCaptureTools.ts
 * @description Инструмент capture_workstation_screen для оптического захвата экрана и визиографа.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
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
	getTenantDropzonePath,
} from "./desktopSecurity.js";
import { isHwAgentConfigured, requestHwAgent } from "./hwAgentClient.js";
import {
	buildCaptureScript,
	encodePowerShellCommand,
} from "./screenCaptureHelper.js";

const execFileAsync = promisify(execFile);

export const captureWorkstationScreenSchema = z.object({
	diagnosticReason: z.string().min(3).describe("Клиническая причина снимка экрана"),
	targetScreenIndex: z.number().min(0).max(4).default(0).describe("Индекс монитора"),
	roi: z
		.object({
			x: z.number().int().min(0),
			y: z.number().int().min(0),
			width: z.number().int().min(10),
			height: z.number().int().min(10),
		})
		.optional()
		.describe("Координаты области захвата ROI"),
	saveToPatientDropzone: z.boolean().default(false).describe("Сохранить в дропзону снимков пациента"),
	patientId: z.string().uuid().optional().describe("ID пациента для дропзоны"),
});

export type CaptureWorkstationScreenInput = z.input<typeof captureWorkstationScreenSchema>;

export async function handleCaptureWorkstationScreen(
	args: CaptureWorkstationScreenInput,
	context: DentalToolContext,
) {
	if (!checkIsLocalWorkstation(context)) return DESKTOP_DENIED_RESPONSE;

	let targetFolder =
		process.env.DENTE_CAPTURES_DIR || path.join(os.tmpdir(), "dente-captures");
	if (args.saveToPatientDropzone && (args.patientId || context.patientId)) {
		targetFolder = getTenantDropzonePath(
			context.organizationId,
			args.patientId || context.patientId,
			context.localDropzonePath,
		);
	}

	try {
		if (!fs.existsSync(targetFolder)) {
			await fs.promises.mkdir(targetFolder, { recursive: true });
		}

		const savePath = path.join(targetFolder, `screen_${Date.now()}_diag.png`);
		let isHardwareCaptured = false;

		if (isHwAgentConfigured()) {
			const agentRes = await requestHwAgent<{
				ok?: boolean;
				savedPath?: string;
				sizeBytes?: number;
				dataUriThumbnail?: string | null;
			}>("POST", "/api/os/screen/capture", {
				targetScreenIndex: args.targetScreenIndex ?? 0,
				...(args.roi ? { roi: args.roi } : {}),
				outputDir: targetFolder,
				saveToDisk: true,
			});
			if (agentRes.ok && agentRes.data.ok !== false && agentRes.data.savedPath) {
				return {
					success: true,
					isHardwareCaptured: true,
					source: "hw_agent",
					reason: args.diagnosticReason,
					savedPath: agentRes.data.savedPath,
					fileSizeBytes: agentRes.data.sizeBytes ?? 0,
					dataUriThumbnail: agentRes.data.dataUriThumbnail ?? undefined,
					timestamp: new Date().toISOString(),
					message: `Снимок экрана сохранён в '${agentRes.data.savedPath}' и доступен для анализа.`,
				};
			}
			aiLogger.warn("screenCaptureTools", "hw-agent screen capture failed, trying PowerShell fallback", {
				error: agentRes.ok ? "empty_saved_path" : agentRes.error,
			});
		}

		const script = buildCaptureScript(savePath.replace(/\\/g, "/"), args.roi, args.targetScreenIndex ?? 0);
		if (process.platform === "win32") {
			try {
				await execFileAsync(
					"powershell.exe",
					["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShellCommand(script)],
					{ timeout: 8000, windowsHide: true },
				);
				if (fs.existsSync(savePath)) isHardwareCaptured = true;
			} catch (captureErr) {
				aiLogger.warn("screenCaptureTools", "PowerShell hardware screen capture failed", captureErr);
			}
		}

		if (!fs.existsSync(savePath)) {
			return {
				success: false,
				error: "SCREEN_CAPTURE_FAILED",
				message: "Не удалось снять экран: файл снимка не появился.",
			};
		}

		let dataUriThumbnail = "";
		let fileSizeBytes = 0;

		const stat = await fs.promises.stat(savePath);
		fileSizeBytes = stat.size;
		if (fileSizeBytes < 2 * 1024 * 1024) {
			const buf = await fs.promises.readFile(savePath);
			dataUriThumbnail = `data:image/png;base64,${buf.toString("base64")}`;
		}

		return {
			success: true,
			isHardwareCaptured,
			reason: args.diagnosticReason,
			savedPath: savePath,
			fileSizeBytes,
			dataUriThumbnail: dataUriThumbnail || undefined,
			timestamp: new Date().toISOString(),
			message: `Снимок экрана сохранён в '${savePath}' и доступен для анализа.`,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		aiLogger.warn("ScreenCaptureTools", "Failed to capture workstation screen", err);
		return { success: false, error: `Сбой создания скриншота: ${message}` };
	}
}

export const captureWorkstationScreenTool: DentalToolEntry<typeof captureWorkstationScreenSchema> = {
	name: "capture_workstation_screen",
	description:
		"Захват снимка экрана или области датчика визиографа на ПК врача для Vision-анализа (desktop_native).",
	schema: captureWorkstationScreenSchema,
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"capture_workstation_screen",
		"Снятие скриншота рабочего стола на ПК врача для мультимодального анализа.",
		captureWorkstationScreenSchema,
	),
	handler: handleCaptureWorkstationScreen,
};
