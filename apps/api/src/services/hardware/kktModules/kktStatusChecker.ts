/**
 * kktModules/kktStatusChecker.ts — LAN KKT Hardware Telemetry & Paper/Cover Check.
 */

import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { evaluateFnOfdWatchdog } from "../../kkt/fnOfdWatchdogService.js";
import type { KktDeviceStatus, KktLanConfig } from "../types.js";
import {
	dispatchAtolSyncTask,
	formatShtrikhExtendedPacket,
	formatShtrikhMCommandPacket,
	getDefaultKktConfig,
	getKktModelDisplayName,
	isPlainRecord,
	mapAtolErrorCode,
	pingKktSocket,
	sendShtrikhCommand,
} from "./kktProtocolFraming.js";

const logger = createApiLogger("kktStatusChecker");

export async function checkKktDeviceStatus(
	config?: Partial<KktLanConfig>,
): Promise<KktDeviceStatus> {
	const cfg = { ...getDefaultKktConfig(), ...config };
	const now = new Date().toISOString();
	const modelName = getKktModelDisplayName(cfg.model);

	if (process.env.KKM_FORCE_OFFLINE === "1" || process.env.KKM_HARDWARE_TIMEOUT === "1") {
		return {
			online: false,
			paperOk: false,
			coverClosed: true,
			fnPresent: true,
			fnFiscalized: true,
			fnWarning: "KKM_FORCE_OFFLINE active",
			modelName,
			fnSerial: process.env.KKT_FN_SERIAL?.trim() || "",
			kktSerialNumber: "",
			lastCheckAt: now,
			latencyMs: 0,
			error: "KKT connection timed out or device unreachable in clinic subnet",
		};
	}

	if (process.env.KKM_OUT_OF_PAPER === "1") {
		return {
			online: true,
			paperOk: false,
			coverClosed: true,
			fnPresent: true,
			fnFiscalized: true,
			fnWarning: "Бумага закончилась",
			modelName,
			fnSerial: process.env.KKT_FN_SERIAL?.trim() || "",
			kktSerialNumber: "",
			lastCheckAt: now,
			latencyMs: 12,
			error: "Отсутствует чековая лента (Out of Paper)",
		};
	}

	if (cfg.model === "emulator") {
		return {
			online: true,
			paperOk: true,
			coverClosed: true,
			fnPresent: true,
			fnFiscalized: true,
			fnWarning: null,
			modelName,
			firmwareVersion: "5.8.20",
			fnSerial: process.env.KKT_FN_SERIAL?.trim() || "",
			kktSerialNumber: "",
			lastCheckAt: now,
			latencyMs: 8,
		};
	}

	const ping = await pingKktSocket(cfg.host, cfg.port, cfg.timeoutMs, cfg.signal);
	if (!ping.reachable) {
		return {
			online: false,
			paperOk: false,
			coverClosed: false,
			fnPresent: false,
			fnFiscalized: false,
			modelName,
			fnSerial: "",
			kktSerialNumber: "",
			lastCheckAt: now,
			latencyMs: ping.latencyMs,
			error: `KKT unreachable on ${cfg.host}:${cfg.port}: ${ping.error || "Connection refused"}`,
		};
	}

	if (cfg.model === "atol_web_server" || cfg.model === "atol_json_tcp") {
		try {
			const syncOutcome = await dispatchAtolSyncTask(
				cfg,
				{ type: "getDeviceStatus" },
				"при проверке статуса ККТ",
				cfg.timeoutMs || 3000,
				{ signal: cfg.signal },
			);
			const first = syncOutcome.ok
				? syncOutcome.firstResult
				: syncOutcome.firstResult;

			if (first && (Object.keys(first).length > 0 || syncOutcome.ok)) {
				const deviceInfo = isPlainRecord(first.deviceInfo) ? first.deviceInfo : {};
				const fnInfo = isPlainRecord(first.fnInfo) ? first.fnInfo : {};
				const errorCode =
					typeof first.errorCode === "number"
						? first.errorCode
						: syncOutcome.ok
							? 0
							: 1;

				const paperOk =
					deviceInfo.paperPresent !== undefined
						? Boolean(deviceInfo.paperPresent)
						: !first.outOfPaper && errorCode !== 2;
				const coverClosed =
					deviceInfo.coverClosed !== undefined
						? Boolean(deviceInfo.coverClosed)
						: !first.coverOpen && errorCode !== 3;
				const fnPresent =
					fnInfo.fnPresent !== undefined ? Boolean(fnInfo.fnPresent) : errorCode !== 5;
				const fnFiscalized =
					fnInfo.fiscalized !== undefined ? Boolean(fnInfo.fiscalized) : true;

				// Query OFD exchange queue (tag 1097/1098) & shift 24h status in parallel
				let ofdNotSentCount = 0;
				let ofdFirstUnsentAt: string | null = null;
				let shiftOpenedAt: string | null = null;
				try {
					const ofdOutcome = await dispatchAtolSyncTask(
						cfg,
						{ type: "ofdExchangeStatus" },
						"при опросе очереди ОФД",
						Math.min(cfg.timeoutMs || 2500, 2500),
						{ signal: cfg.signal },
					);
					if (ofdOutcome.ok) {
						const st = isPlainRecord(ofdOutcome.firstResult.status)
							? ofdOutcome.firstResult.status
							: ofdOutcome.firstResult;
						const rawUnsent = st.notSentCount ?? ofdOutcome.firstResult.notSentCount;
						if (typeof rawUnsent === "number") ofdNotSentCount = rawUnsent;
						const rawDate = st.notSentFirstDocDateTime ?? ofdOutcome.firstResult.notSentFirstDocDateTime;
						if (typeof rawDate === "string" && rawDate) ofdFirstUnsentAt = rawDate;
					}
				} catch (err: unknown) {
					// Non-fatal: OFD exchange check unavailable on older firmware
					logger.debug(
						{ err: safeLogError(err), host: cfg.host, port: cfg.port },
						"[kktStatusChecker] ATOL OFD exchange status check unavailable",
					);
				}

				try {
					const shiftOutcome = await dispatchAtolSyncTask(
						cfg,
						{ type: "getShiftStatus" },
						"при проверке 24ч смены",
						Math.min(cfg.timeoutMs || 2000, 2000),
						{ signal: cfg.signal },
					);
					if (shiftOutcome.ok && typeof shiftOutcome.firstResult.shiftOpenedAt === "string") {
						shiftOpenedAt = shiftOutcome.firstResult.shiftOpenedAt;
					}
				} catch (err: unknown) {
					// Non-fatal
					logger.debug(
						{ err: safeLogError(err), host: cfg.host, port: cfg.port },
						"[kktStatusChecker] ATOL shift status check unavailable",
					);
				}

				const watchdog = evaluateFnOfdWatchdog({
					ofdNotSentCount,
					ofdFirstUnsentAt,
					fnValidityEndsAt:
						typeof fnInfo.validityEndsAt === "string" ? fnInfo.validityEndsAt : null,
					fnMemoryUsedPercent:
						typeof fnInfo.memoryUsedPercent === "number" ? fnInfo.memoryUsedPercent : null,
					shiftOpenedAt,
				});

				const baseWarning = errorCode !== 0 ? mapAtolErrorCode(errorCode) : null;

				return {
					online: true,
					paperOk,
					coverClosed,
					fnPresent,
					fnFiscalized,
					fnWarning: watchdog.fnWarning || baseWarning,
					ofdNotSentCount: watchdog.ofdNotSentCount,
					ofdFirstUnsentAt: watchdog.ofdFirstUnsentAt,
					daysUntilFnOfdBlock: watchdog.daysUntilFnOfdBlock,
					ofdAlertTier: watchdog.ofdAlertTier,
					shiftOpenedAt,
					shiftExpiresAt: watchdog.shiftExpiresAt,
					shiftExpiresInMinutes: watchdog.shiftExpiresInMinutes,
					shiftExceeded24h: watchdog.shiftExceeded24h,
					modelName: String(deviceInfo.modelName || first.modelName || modelName),
					firmwareVersion: deviceInfo.firmwareVersion
						? String(deviceInfo.firmwareVersion)
						: undefined,
					fnSerial: String(
						fnInfo.fnNumber || first.fnNumber || process.env.KKT_FN_SERIAL || "",
					),
					kktSerialNumber: String(
						deviceInfo.serialNumber || first.kktSerialNumber || "",
					),
					lastCheckAt: now,
					latencyMs: ping.latencyMs,
					error:
						errorCode !== 0
							? mapAtolErrorCode(errorCode)
							: syncOutcome.ok
								? null
								: syncOutcome.errorMessage,
				};
			}
		} catch (err: unknown) {
			// Protocol inquiry failed; fall through to unverified response without fake telemetry
			logger.warn(
				{ err: safeLogError(err), host: cfg.host, port: cfg.port, model: cfg.model },
				"[kktStatusChecker] ATOL HTTP status inquiry failed",
			);
		}
	}

	if (cfg.model === "shtrikh_m_tcp") {
		const statusPacket = formatShtrikhMCommandPacket(0x11, Buffer.alloc(0), 30);
		const cmdRes = await sendShtrikhCommand(
			cfg.host,
			cfg.port,
			statusPacket,
			cfg.timeoutMs,
			cfg.signal,
		);
		if (cmdRes.success) {
			let ofdNotSentCount = 0;
			try {
				const ofdPacket = formatShtrikhExtendedPacket(0x39, Buffer.alloc(0), 30);
				const ofdRes = await sendShtrikhCommand(
					cfg.host,
					cfg.port,
					ofdPacket,
					cfg.timeoutMs,
					cfg.signal,
				);
				if (ofdRes.success && ofdRes.data && ofdRes.data.length >= 6) {
					ofdNotSentCount = ofdRes.data.readUInt16LE(4);
				}
			} catch (err: unknown) {
				// Non-fatal on legacy Shtrikh firmware
				logger.debug(
					{ err: safeLogError(err), host: cfg.host, port: cfg.port },
					"[kktStatusChecker] Shtrikh OFD exchange status check unavailable",
				);
			}
			const watchdog = evaluateFnOfdWatchdog({ ofdNotSentCount });
			return {
				online: true,
				paperOk: true,
				coverClosed: true,
				fnPresent: true,
				fnFiscalized: true,
				fnWarning: watchdog.fnWarning,
				ofdNotSentCount: watchdog.ofdNotSentCount,
				ofdFirstUnsentAt: watchdog.ofdFirstUnsentAt,
				daysUntilFnOfdBlock: watchdog.daysUntilFnOfdBlock,
				ofdAlertTier: watchdog.ofdAlertTier,
				modelName,
				fnSerial: process.env.KKT_FN_SERIAL || "",
				kktSerialNumber: "",
				lastCheckAt: now,
				latencyMs: ping.latencyMs,
				error: null,
			};
		}
		return {
			online: true,
			paperOk: cmdRes.errorCode !== 0x03 && cmdRes.errorCode !== 0x04,
			coverClosed: cmdRes.errorCode !== 0x05,
			fnPresent: cmdRes.errorCode !== 0x08,
			fnFiscalized: true,
			fnWarning: cmdRes.errorMessage || null,
			modelName,
			fnSerial: process.env.KKT_FN_SERIAL || "",
			kktSerialNumber: "",
			lastCheckAt: now,
			latencyMs: ping.latencyMs,
			error: cmdRes.errorMessage || "Ошибка протокольного опроса ШТРИХ-М",
		};
	}

	return {
		online: true,
		paperOk: false,
		coverClosed: false,
		fnPresent: false,
		fnFiscalized: false,
		fnWarning: "TCP-порт открыт, но телеметрия ККТ не подтверждена протокольным ответом",
		modelName,
		fnSerial: process.env.KKT_FN_SERIAL || "",
		kktSerialNumber: "",
		lastCheckAt: now,
		latencyMs: ping.latencyMs,
		error: "Требуется подтверждение статуса через обмен командами с ККТ",
	};
}

/**
 * Probes FN archive last fiscal document via Shtrikh-M extended command 0xFF 0x0A
 * without initiating any new receipt.
 */
export async function probeShtrikhFnLastDocument(cfg: KktLanConfig): Promise<{
	readonly ok: boolean;
	readonly lastFdNumber: number | null;
	readonly fiscalSign: string | null;
	readonly totalKopecks: number | null;
	readonly error?: string | undefined;
}> {
	const packet = formatShtrikhExtendedPacket(0x0a, Buffer.alloc(0), 30);
	const res = await sendShtrikhCommand(cfg.host, cfg.port, packet, cfg.timeoutMs, cfg.signal);
	if (!res.success || !res.data || res.data.length < 10) {
		return {
			ok: false,
			lastFdNumber: null,
			fiscalSign: null,
			totalKopecks: null,
			error: res.errorMessage ?? "FN 0xFF0A probe returned no frame",
		};
	}
	const lastFdNumber = res.data.readUInt32LE(4);
	const totalKopecks =
		res.data.length >= 15 ? res.data.readUIntLE(8, 5) : null;
	const fiscalSign =
		res.data.length >= 19 ? String(res.data.readUInt32LE(13)) : null;
	return {
		ok: true,
		lastFdNumber,
		fiscalSign,
		totalKopecks,
	};
}
