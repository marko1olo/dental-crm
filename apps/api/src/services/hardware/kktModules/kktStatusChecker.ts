/**
 * kktModules/kktStatusChecker.ts — LAN KKT Hardware Telemetry & Paper/Cover Check.
 */

import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import type { KktDeviceStatus, KktLanConfig } from "../types.js";
import {
	dispatchAtolSyncTask,
	formatShtrikhMCommandPacket,
	getDefaultKktConfig,
	getKktModelDisplayName,
	mapAtolErrorCode,
	pingKktSocket,
	sendShtrikhCommand,
} from "./kktProtocolFraming.js";

const logger = createApiLogger("kktStatusChecker");

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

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
			fnSerial: process.env.KKT_FN_SERIAL || "9960440302145896",
			kktSerialNumber: "0010670000012345",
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
			fnSerial: process.env.KKT_FN_SERIAL || "9960440302145896",
			kktSerialNumber: "0010670000012345",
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
			fnSerial: process.env.KKT_FN_SERIAL || "9960440302145896",
			kktSerialNumber: "0010670000012345",
			lastCheckAt: now,
			latencyMs: 8,
		};
	}

	const ping = await pingKktSocket(cfg.host, cfg.port, cfg.timeoutMs);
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

				return {
					online: true,
					paperOk,
					coverClosed,
					fnPresent,
					fnFiscalized,
					fnWarning: errorCode !== 0 ? mapAtolErrorCode(errorCode) : null,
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
		const cmdRes = await sendShtrikhCommand(cfg.host, cfg.port, statusPacket, cfg.timeoutMs);
		if (cmdRes.success) {
			return {
				online: true,
				paperOk: true,
				coverClosed: true,
				fnPresent: true,
				fnFiscalized: true,
				fnWarning: null,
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
