/**
 * @file hardwareMcpBridge.ts
 * @description Локальный MCP-мост (Model Context Protocol Bridge) для медицинского оборудования.
 */

import type { DentalToolContext } from "../types.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import type { LocalMcpToolInfo } from "./desktopTypes.js";
import { handleAtolCall, handleShtrihCall } from "./mcpFiscalHandlers.js";
import { ALL_LOCAL_MCP_TOOLS } from "./mcpRegistry.js";
import {
	getLastScannedBarcodeAsync,
	handleScannerCall,
	handleTwainCall,
} from "./mcpSensorHandlers.js";

export class LocalMcpBridgeManager {
	private static instance: LocalMcpBridgeManager;

	private constructor() {}

	public static getInstance(): LocalMcpBridgeManager {
		if (!LocalMcpBridgeManager.instance) {
			LocalMcpBridgeManager.instance = new LocalMcpBridgeManager();
		}
		return LocalMcpBridgeManager.instance;
	}

	public listTools(serverNameFilter?: string): LocalMcpToolInfo[] {
		if (serverNameFilter) {
			return ALL_LOCAL_MCP_TOOLS.filter(
				(t) => t.serverName.toLowerCase() === serverNameFilter.toLowerCase(),
			);
		}
		return [...ALL_LOCAL_MCP_TOOLS];
	}

	public async callTool(
		serverName: string,
		toolName: string,
		args: Record<string, unknown>,
		context?: DentalToolContext,
	): Promise<{ success: boolean; data?: unknown; error?: string }> {
		const name = serverName.toLowerCase();
		if (name === "kkt_atol") {
			const res = await handleAtolCall(toolName, args, context);
			if (res) return res;
		}
		if (name === "shtrih_m") {
			const res = await handleShtrihCall(toolName, args, context);
			if (res) return res;
		}
		if (name === "datamatrix_scanner") {
			const res = await handleScannerCall(toolName, args);
			if (res) return res;
		}
		if (name === "twain_sensor") {
			const res = await handleTwainCall(toolName, args);
			if (res) return res;
		}
		return {
			success: false,
			error: `Инструмент '${toolName}' на сервере MCP '${serverName}' не поддерживается или не зарегистрирован.`,
		};
	}

	public async readResource(
		serverName: string,
		uri: string,
	): Promise<{ success: boolean; uri: string; mimeType: string; content: string; error?: string }> {
		const name = serverName.toLowerCase();
		if (name === "kkt_atol" && uri.includes("status")) {
			const status = await LanKktDriverService.checkDeviceStatus();
			if (!status.online) {
				return {
					success: false,
					uri,
					mimeType: "application/json",
					content: JSON.stringify({
						online: false,
						status: "DEVICE_NOT_CONNECTED",
						model: status.modelName,
						error: status.error ?? "Касса АТОЛ недоступна в локальной сети.",
					}),
					error: status.error ?? "Касса АТОЛ недоступна в локальной сети (DEVICE_NOT_CONNECTED).",
				};
			}
			const shiftOpen =
				typeof status.shiftOpenedAt === "string" && status.shiftOpenedAt.length > 0
					? !status.shiftExceeded24h
					: status.shiftOpenedAt === null
						? false
						: null;
			return {
				success: true,
				uri,
				mimeType: "application/json",
				content: JSON.stringify({
					online: true,
					status: status.paperOk ? "READY" : "OUT_OF_PAPER",
					model: status.modelName,
					shiftOpen,
					shiftOpenedAt: status.shiftOpenedAt ?? null,
					paperOk: status.paperOk,
					coverClosed: status.coverClosed,
					fnPresent: status.fnPresent,
					fnFiscalized: status.fnFiscalized,
					fnSerial: status.fnSerial,
					kktSerialNumber: status.kktSerialNumber,
					latencyMs: status.latencyMs,
				}),
			};
		}
		if (name === "datamatrix_scanner" && uri.includes("buffer")) {
			const last = await getLastScannedBarcodeAsync();
			if (!last) {
				return {
					success: false,
					uri,
					mimeType: "text/plain",
					content: "",
					error: "Буфер сканера пуст (NO_BARCODE_SCANNED).",
				};
			}
			return { success: true, uri, mimeType: "text/plain", content: last.barcode };
		}
		return { success: false, uri, mimeType: "text/plain", content: "", error: `Ресурс '${uri}' на сервере '${serverName}' не найден.` };
	}
}

export const localMcpBridge = LocalMcpBridgeManager.getInstance();
