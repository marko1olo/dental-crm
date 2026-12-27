/**
 * apps/web/src/services/hardware/posTerminalBridge.ts
 *
 * DENTE Dental CRM — Unified POS Terminal Hardware Bridge.
 *
 * Acts as the centralized bridge connecting:
 * 1. Physical POS terminals through the local hardware agent (`127.0.0.1:4190`, `POST /api/hw/pos/ping`
 *    with `X-Dente-Agent-Token`) or Electron native IPC (`window.denteDesktopNative.executePosTerminal`).
 * 2. ESC/POS Thermal Printers (HardwarePrinter.ts) for bank slip & cash receipt printing.
 * 3. Electronic health & billing records.
 */

import { type SberPosTransactionResponse } from "@dental/shared";
import { z } from "zod";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { resolveActiveOfflineOrgScope } from "../../lib/orgScope.js";
import {
	sberbankTerminal,
	type ExecutePaymentOptions,
	type SberPosClientConfig,
	type SberPosDriverName,
	buildHwAgentPosConfig,
	resolveHwAgentBaseUrl,
	resolvePosDriverFromConfig,
} from "./sberbankTerminal.js";
import { hardwarePrinter } from "./HardwarePrinter.js";
import { logger } from "../../utils/logger.js";
import { isDesktopApp } from "../../native/desktopBridge.js";
import { isMobileApp } from "../../native/mobileBridge.js";

export type PosTerminalPingStatus =
	| "ready"
	| "driver_unavailable"
	| "not_configured"
	| "unauthorized"
	| "token_missing"
	| "unreachable";

export interface PosTerminalPingResult {
	readonly online: boolean;
	readonly latencyMs: number;
	readonly status: PosTerminalPingStatus;
	readonly driver?: SberPosDriverName | undefined;
	readonly hostCode?: string | undefined;
	readonly error?: string | undefined;
}

const hwAgentPingResponseSchema = z.object({
	ok: z.boolean().optional(),
	online: z.boolean().optional(),
	status: z.string().optional(),
	hostCode: z.string().optional(),
	humanMessage: z.string().optional(),
	message: z.string().optional(),
	error: z.string().optional(),
});

export interface PosTerminalDeviceInfo {
	readonly deviceId: string;
	readonly vendor: "sberbank" | "inpas" | "ucs" | "generic";
	readonly modelName: string;
	readonly connectionType: "tcp_ip" | "usb_com" | "bluetooth_spp" | "cloud_rest";
	readonly hostAddress: string;
	readonly isOnline: boolean;
	readonly lastCheckedAt: string;
}

export class PosTerminalBridge {
	private activeTerminal = sberbankTerminal;

	/**
	 * Checks availability of the configured POS terminal driver via the local hardware agent
	 * (`POST http://127.0.0.1:4190/api/hw/pos/ping` with `X-Dente-Agent-Token`).
	 */
	public async pingTerminal(
		config?: Partial<SberPosClientConfig>,
		options?: { organizationId?: string | undefined; agentToken?: string | undefined },
	): Promise<PosTerminalPingResult> {
		const activeOrgId = resolveActiveOfflineOrgScope(options?.organizationId);
		const targetConfig: SberPosClientConfig = {
			...this.activeTerminal.getConfig(activeOrgId),
			...config,
		};
		const startTime = performance.now();

		try {
			resolveHwAgentBaseUrl(targetConfig.hostIp, targetConfig.hostPort);
		} catch (addrErr: unknown) {
			logger.warn("[PosTerminalBridge] Invalid terminal agent address config:", addrErr);
			return {
				online: false,
				latencyMs: 0,
				status: "not_configured",
				error:
					addrErr instanceof Error
						? addrErr.message
						: "Указан некорректный адрес локального агента оборудования.",
			};
		}

		const driver = resolvePosDriverFromConfig(targetConfig);
		if (!driver) {
			return {
				online: false,
				latencyMs: 0,
				status: "not_configured",
				error: "Выбранный режим оплаты не использует локальный агент терминала.",
			};
		}

		const agentToken =
			options?.agentToken?.trim() || this.activeTerminal.getAgentToken(activeOrgId);
		if (!agentToken) {
			return {
				online: false,
				latencyMs: 0,
				status: "token_missing",
				driver,
				error:
					"Не задан токен локального агента оборудования. Укажите его в настройках рабочего места или откройте DENTE Desktop.",
			};
		}

		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 2500);
		const pingUrl = `http://${targetConfig.hostIp.trim()}:${targetConfig.hostPort}/api/hw/pos/ping`;

		try {
			const res = await fetch(pingUrl, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Dente-Agent-Token": agentToken,
				},
				body: JSON.stringify({ config: buildHwAgentPosConfig(targetConfig, driver) }),
				signal: controller.signal,
			});

			const latencyMs = Math.max(1, Math.round(performance.now() - startTime));
			let parsedPayload: z.infer<typeof hwAgentPingResponseSchema> | null = null;
			try {
				const rawJson: unknown = await res.json();
				const parsed = hwAgentPingResponseSchema.safeParse(unwrapApiEnvelope(rawJson));
				if (parsed.success) {
					parsedPayload = parsed.data;
				}
			} catch (parseErr) {
				logger.warn("[PosTerminalBridge] Ping JSON parse failed:", {
					status: res.status,
					error: String(parseErr),
				});
			}

			if (!res.ok) {
				const mappedStatus: PosTerminalPingStatus =
					res.status === 401 || res.status === 403
						? "unauthorized"
						: res.status === 501
							? "not_configured"
							: res.status === 503
								? "driver_unavailable"
								: "unreachable";
				const fallbackError =
					res.status === 401
						? "Локальный агент отклонил токен доступа. Обновите токен в настройках рабочего места."
						: res.status === 403
							? "Локальный агент заблокировал запрос с этого адреса."
							: `Не удалось проверить готовность терминала (код ${res.status}).`;
				const errorMsg = parsedPayload?.humanMessage || parsedPayload?.message || fallbackError;
				logger.warn("[PosTerminalBridge] Ping returned non-OK status:", {
					status: res.status,
					url: pingUrl,
					driver,
				});
				return {
					online: false,
					latencyMs,
					status: mappedStatus,
					driver,
					...(parsedPayload?.hostCode ? { hostCode: parsedPayload.hostCode } : {}),
					error: errorMsg,
				};
			}

			if (!parsedPayload || parsedPayload.ok !== true || parsedPayload.online !== true) {
				return {
					online: false,
					latencyMs,
					status: "driver_unavailable",
					driver,
					...(parsedPayload?.hostCode ? { hostCode: parsedPayload.hostCode } : {}),
					error:
						parsedPayload?.humanMessage ||
						"Локальный агент вернул некорректный ответ проверки терминала.",
				};
			}

			return {
				online: true,
				latencyMs,
				status: "ready",
				driver,
				...(parsedPayload.hostCode ? { hostCode: parsedPayload.hostCode } : {}),
			};
		} catch (err: unknown) {
			const latencyMs = Math.max(0, Math.round(performance.now() - startTime));
			const errMsg =
				err instanceof Error && err.name === "AbortError"
					? "Локальный агент оборудования не ответил за 2,5 секунды."
					: err instanceof Error
						? err.message
						: "Таймаут или сбой подключения к локальному агенту оборудования.";
			logger.warn("[PosTerminalBridge] Ping warning:", errMsg);
			return {
				online: false,
				latencyMs,
				status: "unreachable",
				driver,
				error: errMsg,
			};
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Executes card or SberPay transaction via the bridge.
	 */
	public async processPayment(options: ExecutePaymentOptions): Promise<SberPosTransactionResponse> {
		return this.activeTerminal.executeSale(options);
	}

	/**
	 * Executes SberPay QR transaction via the bridge.
	 */
	public async processSberPayQr(options: ExecutePaymentOptions): Promise<SberPosTransactionResponse> {
		return this.activeTerminal.executeSberPayQr(options);
	}

	/**
	 * Executes FacePay Biometry transaction via the bridge.
	 */
	public async processBiometry(options: ExecutePaymentOptions): Promise<SberPosTransactionResponse> {
		return this.activeTerminal.executeBiometry(options);
	}

	/**
	 * Executes settlement / Z-report across all connected banking terminals.
	 */
	public async closeBankingShift(): Promise<SberPosTransactionResponse> {
		return this.activeTerminal.executeSettlement();
	}

	/**
	 * Prints bank slip directly on thermal hardware.
	 */
	public async printSlip(slipText: string): Promise<boolean> {
		const res = await hardwarePrinter.printBankSlip(slipText);
		return res.success;
	}

	/**
	 * Returns current hardware environment profile.
	 */
	public getEnvironmentProfile(): {
		platform: "desktop_electron" | "mobile_capacitor" | "web_browser";
		supportsDirectTcp: boolean;
		supportsBluetoothSpp: boolean;
	} {
		if (isDesktopApp()) {
			return {
				platform: "desktop_electron",
				supportsDirectTcp: true,
				supportsBluetoothSpp: false,
			};
		}
		if (isMobileApp()) {
			return {
				platform: "mobile_capacitor",
				supportsDirectTcp: false,
				supportsBluetoothSpp: true,
			};
		}
		return {
			platform: "web_browser",
			supportsDirectTcp: false,
			supportsBluetoothSpp: typeof navigator !== "undefined" && "bluetooth" in navigator,
		};
	}

	/**
	 * Returns underlying terminal service instance.
	 */
	public getTerminalService() {
		return this.activeTerminal;
	}
}

// Global Singleton Instance
export const posTerminalBridge = new PosTerminalBridge();
