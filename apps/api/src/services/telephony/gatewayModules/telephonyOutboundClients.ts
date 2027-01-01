import { createHash, createHmac, randomBytes } from "node:crypto";
import * as net from "node:net";
import { withTenantReadCtx } from "../../../db/rls.js";
import { combineAbortSignals } from "../../../lib/outboundCircuitBreaker.js";
import { readResponseTextBounded, toPlainRecord } from "../../../lib/safeHttpJson.js";
import { safeLogError } from "../../../observability/logger.js";
import { BeelineVpbxAdapter } from "../providers/beelineVpbxAdapter.js";
import { MegafonVpbxAdapter } from "../providers/megafonVpbxAdapter.js";
import { MtsExolveAdapter } from "../providers/mtsExolveAdapter.js";
import {
	createRfVpbxAdapter,
	loadRfVpbxClinicContextInTx,
} from "../providers/rfVpbxFactory.js";
import type {
	RfVpbxProviderCode,
	VpbxHttpTransportOptions,
} from "../providers/rfVpbxTypes.js";
import { RostelecomVpbxAdapter } from "../providers/rostelecomVpbxAdapter.js";
import { SipuniAdapter } from "../providers/sipuniAdapter.js";
import {
	defaultStructuredLogger,
	evaluateTelephonyGatewayStatus,
	type CloudProviderType,
} from "./telephonyGatewayConfig.js";

const MAX_TELEPHONY_RESPONSE_BYTES = 1024 * 1024;

export function assertSafeAmiHeaderValue(value: string, fieldName: string): string {
	if (/[\r\n\0]/.test(value)) {
		throw new Error(`Invalid control characters in Asterisk AMI header '${fieldName}'`);
	}
	return value;
}

async function readTextSafely(response: Response, context: string): Promise<string> {
	try {
		return await readResponseTextBounded(response, MAX_TELEPHONY_RESPONSE_BYTES);
	} catch (err) {
		defaultStructuredLogger.warn(
			{ err: safeLogError(err), context, status: response.status },
			`[Telephony] Failed to read response text (${context})`,
		);
		return "";
	}
}

async function readJsonRecordSafely(
	response: Response,
	context: string,
): Promise<Record<string, unknown>> {
	try {
		const rawText = await readResponseTextBounded(response, MAX_TELEPHONY_RESPONSE_BYTES);
		const parsed: unknown = rawText.trim() ? JSON.parse(rawText) : {};
		return toPlainRecord(parsed);
	} catch (err) {
		defaultStructuredLogger.warn(
			{ err: safeLogError(err), context, status: response.status },
			`[Telephony] Failed to parse JSON response (${context})`,
		);
		return {};
	}
}

export async function dispatchMangoCallback(params: {
	callId: string;
	apiKey: string;
	apiSalt: string;
	phone: string;
	extension: string;
}): Promise<{ success: boolean; data?: unknown }> {
	const jsonPayload = JSON.stringify({
		command_id: params.callId,
		from: { extension: params.extension },
		to_number: params.phone,
	});

	const sign = createHash("sha256")
		.update(`${params.apiKey}${jsonPayload}${params.apiSalt}`)
		.digest("hex");

	const body = new URLSearchParams({
		vpbx_api_key: params.apiKey,
		sign,
		json: jsonPayload,
	});

	const { signal, cleanup } = combineAbortSignals(5000);
	try {
		const response = await fetch(
			"https://app.mango-office.ru/vpbx/commands/callback",
			{
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: body.toString(),
				redirect: "error",
				signal,
			},
		);

		if (!response.ok) {
			const text = await readTextSafely(response, "Mango error body");
			throw new Error(
				`Mango HTTP ${response.status}: ${text || response.statusText}`,
			);
		}

		const data = await readJsonRecordSafely(response, "Mango success body");
		return { success: true, data };
	} finally {
		cleanup();
	}
}

function encodeRfc1738(value: string): string {
	return encodeURIComponent(value).replace(/%20/g, "+");
}

// Official Zadarma Callback API: GET /v1/request/callback/?from=...&to=...
// Signature: base64(hmac-sha1(secret, path + sortedQuery + md5(sortedQuery)))
export async function dispatchZadarmaCallback(params: {
	callId: string;
	apiKey: string;
	apiSecret: string;
	phone: string;
	extension: string;
}): Promise<{ success: boolean; data?: unknown }> {
	const sortedEntries: ReadonlyArray<[string, string]> = [
		["from", params.extension],
		["to", params.phone],
	];
	const paramsStr = sortedEntries
		.map(([k, v]) => `${encodeRfc1738(k)}=${encodeRfc1738(v)}`)
		.join("&");
	const md5Str = createHash("md5").update(paramsStr).digest("hex");
	const dataToSign = `/v1/request/callback/${paramsStr}${md5Str}`;
	const signature = createHmac("sha1", params.apiSecret)
		.update(dataToSign)
		.digest("base64");

	const { signal, cleanup } = combineAbortSignals(5000);
	try {
		const response = await fetch(
			`https://api.zadarma.com/v1/request/callback/?${paramsStr}`,
			{
				method: "GET",
				headers: {
					Authorization: `${params.apiKey}:${signature}`,
				},
				redirect: "error",
				signal,
			},
		);

		if (!response.ok) {
			const text = await readTextSafely(response, "Zadarma error body");
			throw new Error(
				`Zadarma HTTP ${response.status}: ${text || response.statusText}`,
			);
		}

		const data = await readJsonRecordSafely(response, "Zadarma success body");
		if (data.status === "error") {
			const msg = typeof data.message === "string" ? data.message : "unknown error";
			throw new Error(`Zadarma API error: ${msg}`);
		}
		return { success: true, data };
	} finally {
		cleanup();
	}
}

// Official UIS Call API v4.0: https://callapi.uiscom.ru/v4.0 method `start.employee_call`
// (dataapi.uiscom.ru/v2.0 is Data API for read-only stats/reports, not call control).
export async function dispatchUisCallback(params: {
	callId: string;
	apiKey: string;
	phone: string;
	extension: string;
	employeeId?: number | string | undefined;
	virtualPhoneNumber?: string | undefined;
}): Promise<{ success: boolean; data?: unknown }> {
	const rawEmployeeId =
		params.employeeId ?? process.env.UIS_DEFAULT_EMPLOYEE_ID?.trim();
	const employeeIdNum =
		rawEmployeeId !== undefined && rawEmployeeId !== ""
			? Number(rawEmployeeId)
			: Number.NaN;
	if (!Number.isSafeInteger(employeeIdNum) || employeeIdNum <= 0) {
		throw new Error(
			"Не указан идентификатор сотрудника UIS для исходящего вызова (UIS_DEFAULT_EMPLOYEE_ID).",
		);
	}
	const virtualPhoneNumber =
		params.virtualPhoneNumber?.trim() ||
		process.env.UIS_VIRTUAL_PHONE_NUMBER?.trim() ||
		"";
	const payload = {
		jsonrpc: "2.0",
		id: params.callId,
		method: "start.employee_call",
		params: {
			access_token: params.apiKey,
			first_call: "employee",
			...(virtualPhoneNumber ? { virtual_phone_number: virtualPhoneNumber } : {}),
			contact: params.phone,
			employee: {
				id: employeeIdNum,
				...(params.extension.trim() ? { phone_number: params.extension.trim() } : {}),
			},
		},
	};

	const { signal, cleanup } = combineAbortSignals(5000);
	try {
		const response = await fetch("https://callapi.uiscom.ru/v4.0", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
			redirect: "error",
			signal,
		});

		if (!response.ok) {
			const text = await readTextSafely(response, "UIS error body");
			throw new Error(
				`UIS HTTP ${response.status}: ${text || response.statusText}`,
			);
		}

		const data = await readJsonRecordSafely(response, "UIS success body");
		if (typeof data.error === "object" && data.error !== null) {
			const errMsg =
				"message" in data.error && typeof data.error.message === "string"
					? data.error.message
					: JSON.stringify(data.error);
			throw new Error(`UIS API error: ${errMsg}`);
		}
		return { success: true, data };
	} finally {
		cleanup();
	}
}

export async function dispatchAsteriskOriginate(params: {
	callId: string;
	host: string;
	port: number;
	username: string;
	secret: string;
	phone: string;
	channel: string;
	context: string;
	callerId?: string | undefined;
}): Promise<{ success: boolean }> {
	const safeUsername = assertSafeAmiHeaderValue(params.username, "Username");
	const safeSecret = assertSafeAmiHeaderValue(params.secret, "Secret");
	const safePhone = assertSafeAmiHeaderValue(params.phone, "Exten");
	const safeChannel = assertSafeAmiHeaderValue(params.channel, "Channel");
	const safeContext = assertSafeAmiHeaderValue(params.context, "Context");
	const safeCallId = assertSafeAmiHeaderValue(params.callId, "ActionID");
	const safeCallerId = params.callerId
		? assertSafeAmiHeaderValue(params.callerId, "CallerID")
		: undefined;

	return new Promise<{ success: boolean }>((resolve, reject) => {
		const socket = new net.Socket();
		let loggedIn = false;
		let settled = false;

		const cleanup = (err?: Error) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			if (err) reject(err);
			else resolve({ success: true });
		};

		socket.setTimeout(4000);
		socket.once("timeout", () =>
			cleanup(new Error("Asterisk AMI connection timeout")),
		);
		socket.once("error", (err) => cleanup(err));

		socket.connect(params.port, params.host, () => {
			socket.write(
				`Action: Login\r\nUsername: ${safeUsername}\r\nSecret: ${safeSecret}\r\n\r\n`,
			);
		});

		socket.on("data", (chunk) => {
			const data = chunk.toString("utf8");
			if (!loggedIn) {
				if (
					data.includes("Response: Success") ||
					data.includes("Message: Authentication accepted")
				) {
					loggedIn = true;
					const callerIdHeader = safeCallerId
						? `CallerID: ${safeCallerId}\r\n`
						: `CallerID: DENTE <${safePhone}>\r\n`;
					socket.write(
						`Action: Originate\r\n` +
							`Channel: ${safeChannel}\r\n` +
							`Exten: ${safePhone}\r\n` +
							`Context: ${safeContext}\r\n` +
							`Priority: 1\r\n` +
							callerIdHeader +
							`ActionID: ${safeCallId}\r\n\r\n`,
					);
					const logoffTimer = setTimeout(() => {
						if (!settled) {
							socket.write("Action: Logoff\r\n\r\n");
							const closeTimer = setTimeout(() => cleanup(), 200);
							closeTimer.unref?.();
						}
					}, 300);
					logoffTimer.unref?.();
				} else if (data.includes("Response: Error")) {
					cleanup(
						new Error(`Asterisk AMI authentication error: ${data.trim()}`),
					);
				}
			}
		});
	});
}

export async function dispatchMegafonMakeCall(params: {
	callId: string;
	crmToken: string;
	phone: string;
	extension: string;
	apiUrl?: string | undefined;
	transport?: VpbxHttpTransportOptions | undefined;
}): Promise<{ success: boolean; providerCallId: string; data?: unknown }> {
	const adapter = new MegafonVpbxAdapter({
		crmToken: params.crmToken,
		...(params.apiUrl ? { apiUrl: params.apiUrl } : {}),
		...(params.transport ? { transport: params.transport } : {}),
	});
	const res = await adapter.initiateClickToCall({
		callId: params.callId,
		phone: params.phone,
		extension: params.extension,
	});
	return {
		success: res.dispatched,
		providerCallId: res.providerCallId,
		data: res.rawData,
	};
}

export async function dispatchBeelineOutboundCall(params: {
	callId: string;
	apiToken: string;
	phone: string;
	abonentId: string;
	baseUrl?: string | undefined;
	transport?: VpbxHttpTransportOptions | undefined;
}): Promise<{ success: boolean; providerCallId: string; data?: unknown }> {
	const adapter = new BeelineVpbxAdapter({
		apiToken: params.apiToken,
		...(params.baseUrl ? { baseUrl: params.baseUrl } : {}),
		...(params.transport ? { transport: params.transport } : {}),
	});
	const res = await adapter.initiateClickToCall({
		callId: params.callId,
		phone: params.phone,
		extension: params.abonentId,
	});
	return {
		success: res.dispatched,
		providerCallId: res.providerCallId,
		data: res.rawData,
	};
}

export async function dispatchMtsExolveMakeCall(params: {
	callId: string;
	apiKey: string;
	phone: string;
	sourceNumber: string;
	baseUrl?: string | undefined;
	transport?: VpbxHttpTransportOptions | undefined;
}): Promise<{ success: boolean; providerCallId: string; data?: unknown }> {
	const adapter = new MtsExolveAdapter({
		apiKey: params.apiKey,
		...(params.baseUrl ? { baseUrl: params.baseUrl } : {}),
		...(params.transport ? { transport: params.transport } : {}),
	});
	const res = await adapter.initiateClickToCall({
		callId: params.callId,
		phone: params.phone,
		extension: params.sourceNumber,
	});
	return {
		success: res.dispatched,
		providerCallId: res.providerCallId,
		data: res.rawData,
	};
}

export async function dispatchSipuniCallback(params: {
	callId: string;
	userId: string;
	secretKey: string;
	phone: string;
	sipNumber: string;
	baseUrl?: string | undefined;
	transport?: VpbxHttpTransportOptions | undefined;
}): Promise<{ success: boolean; providerCallId: string; data?: unknown }> {
	const adapter = new SipuniAdapter({
		userId: params.userId,
		secretKey: params.secretKey,
		...(params.baseUrl ? { baseUrl: params.baseUrl } : {}),
		...(params.transport ? { transport: params.transport } : {}),
	});
	const res = await adapter.initiateClickToCall({
		callId: params.callId,
		phone: params.phone,
		extension: params.sipNumber,
	});
	return {
		success: res.dispatched,
		providerCallId: res.providerCallId,
		data: res.rawData,
	};
}

export async function dispatchRostelecomOutboundCall(params: {
	callId: string;
	clientId: string;
	clientSignKey: string;
	phone: string;
	pin: string;
	baseUrl?: string | undefined;
	transport?: VpbxHttpTransportOptions | undefined;
}): Promise<{ success: boolean; providerCallId: string; data?: unknown }> {
	const adapter = new RostelecomVpbxAdapter({
		clientId: params.clientId,
		clientSignKey: params.clientSignKey,
		...(params.baseUrl ? { baseUrl: params.baseUrl } : {}),
		...(params.transport ? { transport: params.transport } : {}),
	});
	const res = await adapter.initiateClickToCall({
		callId: params.callId,
		phone: params.phone,
		extension: params.pin,
	});
	return {
		success: res.dispatched,
		providerCallId: res.providerCallId,
		data: res.rawData,
	};
}

function isRfVpbxCloudProvider(
	provider: CloudProviderType,
): provider is RfVpbxProviderCode {
	return (
		provider === "megafon" ||
		provider === "beeline" ||
		provider === "mts_exolve" ||
		provider === "sipuni" ||
		provider === "rostelecom"
	);
}

export async function initiateOutboundCall(params: {
	organizationId: string;
	callerPhone: { e164: string; national10: string };
	patientId?: string | null | undefined;
	patientName?: string | undefined;
	staffUserId?: string | null | undefined;
	extension?: string | undefined;
	providerOverride?: CloudProviderType | undefined;
	transport?: VpbxHttpTransportOptions | undefined;
	dryRun?: boolean | undefined;
	logger?: {
		warn: (obj: unknown, msg?: string) => void;
		error: (obj: unknown, msg?: string) => void;
	} | undefined;
}): Promise<{
	dispatched: boolean;
	callId: string;
	provider: string;
	error?: string;
}> {
	const callId = `outbound-${Date.now()}-${randomBytes(4).toString("hex")}`;
	const status = await evaluateTelephonyGatewayStatus(params.organizationId);
	const log = params.logger || defaultStructuredLogger;
	const isDryRun = params.dryRun === true;

	let provider: CloudProviderType | null =
		params.providerOverride ??
		(status.localPbxOnline ? "asterisk" : status.fallbackProvider);

	if (!provider) {
		return {
			dispatched: false,
			callId,
			provider: "none",
			error:
				"АТС телефонии не подключена в клинике. Настройте локальный Asterisk или облачную АТС в панели управления.",
		};
	}

	if (
		!params.providerOverride &&
		provider === "mango" &&
		!process.env.MANGO_API_KEY &&
		!process.env.MANGO_VPBX_API_KEY
	) {
		if (process.env.ZADARMA_API_KEY) {
			provider = "zadarma";
		} else if (process.env.UIS_API_KEY || process.env.COMAGIC_API_KEY) {
			provider = "uis";
		} else if (process.env.MEGAFON_VPBX_CRM_TOKEN || process.env.MEGAFON_CRM_TOKEN) {
			provider = "megafon";
		} else if (process.env.BEELINE_OATS_API_TOKEN || process.env.BEELINE_VPBX_TOKEN) {
			provider = "beeline";
		} else if (process.env.MTS_EXOLVE_API_KEY || process.env.EXOLVE_API_KEY) {
			provider = "mts_exolve";
		} else if (process.env.SIPUNI_API_SECRET) {
			provider = "sipuni";
		} else if (process.env.ROSTELECOM_VPBX_SIGN_KEY) {
			provider = "rostelecom";
		}
	}

	// Support RF VPBX providers configured via Clinic Vault / Settings (Read TX -> External HTTP outside TX)
	if (isRfVpbxCloudProvider(provider)) {
		try {
			const ctx = await withTenantReadCtx(params.organizationId, (tx) =>
				loadRfVpbxClinicContextInTx(tx, params.organizationId, provider, {
					transport: params.transport,
				}),
			);
			if (!isDryRun) {
				const adapter = createRfVpbxAdapter(ctx.providerConfig, params.transport);
				const res = await adapter.initiateClickToCall({
					callId,
					phone: params.callerPhone.e164,
					extension: params.extension?.trim() || "101",
					patientName: params.patientName,
				});
				return {
					dispatched: res.dispatched,
					callId: res.providerCallId,
					provider,
				};
			}
			return { dispatched: true, callId, provider };
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : String(err);
			log.warn(
				{ err: safeLogError(err), provider, organizationId: params.organizationId },
				`[Telephony:${provider}] Outbound call error: ${errMsg}`,
			);
			return {
				dispatched: false,
				callId,
				provider,
				error: errMsg,
			};
		}
	}

	const isConfigured =
		status.localPbxOnline ||
		Boolean(
			process.env.MANGO_API_KEY ||
				process.env.MANGO_VPBX_API_KEY ||
				process.env.ZADARMA_API_KEY ||
				process.env.UIS_API_KEY ||
				process.env.COMAGIC_API_KEY ||
				process.env.ASTERISK_HOST,
		);

	if (!isConfigured) {
		return {
			dispatched: false,
			callId,
			provider: "none",
			error:
				"АТС телефонии не подключена в клинике. Настройте локальный Asterisk или облачную АТС в панели управления.",
		};
	}

	if (provider === "mango") {
		const mangoKey =
			process.env.MANGO_API_KEY?.trim() ||
			process.env.MANGO_VPBX_API_KEY?.trim();
		const mangoSalt =
			process.env.MANGO_API_SALT?.trim() ||
			process.env.TELEPHONY_WEBHOOK_SECRET?.trim();

		if (!mangoKey || !mangoSalt) {
			return {
				dispatched: false,
				callId,
				provider: "mango",
				error: "АТС телефонии не подключена в клинике",
			};
		}

		if (!isDryRun) {
			try {
				await dispatchMangoCallback({
					callId,
					apiKey: mangoKey,
					apiSalt: mangoSalt,
					phone: params.callerPhone.e164,
					extension: process.env.MANGO_DEFAULT_EXTENSION || "101",
				});
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : String(err);
				log.error(
					{ err, provider: "mango" },
					`[Telephony:Mango] Outbound call error: ${errMsg}`,
				);
				return {
					dispatched: false,
					callId,
					provider: "mango",
					error: `Ошибка вызова Mango Office: ${errMsg}`,
				};
			}
		}
	} else if (provider === "zadarma") {
		const zadarmaKey = process.env.ZADARMA_API_KEY?.trim();
		const zadarmaSecret =
			process.env.ZADARMA_API_SECRET?.trim() ||
			process.env.TELEPHONY_WEBHOOK_SECRET?.trim();

		if (!zadarmaKey || !zadarmaSecret) {
			return {
				dispatched: false,
				callId,
				provider: "zadarma",
				error: "АТС телефонии не подключена в клинике",
			};
		}

		if (!isDryRun) {
			try {
				await dispatchZadarmaCallback({
					callId,
					apiKey: zadarmaKey,
					apiSecret: zadarmaSecret,
					phone: params.callerPhone.e164,
					extension: process.env.ZADARMA_DEFAULT_EXTENSION || "101",
				});
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : String(err);
				log.error(
					{ err, provider: "zadarma" },
					`[Telephony:Zadarma] Outbound call error: ${errMsg}`,
				);
				return {
					dispatched: false,
					callId,
					provider: "zadarma",
					error: `Ошибка вызова Zadarma: ${errMsg}`,
				};
			}
		}
	} else if (provider === "uis") {
		const uisKey =
			process.env.UIS_API_KEY?.trim() || process.env.COMAGIC_API_KEY?.trim();

		if (!uisKey) {
			return {
				dispatched: false,
				callId,
				provider: "uis",
				error: "АТС телефонии не подключена в клинике",
			};
		}

		if (!isDryRun) {
			try {
				await dispatchUisCallback({
					callId,
					apiKey: uisKey,
					phone: params.callerPhone.e164,
					extension:
						params.extension?.trim() ||
						process.env.UIS_DEFAULT_EXTENSION ||
						process.env.COMAGIC_DEFAULT_EXTENSION ||
						"",
					employeeId: process.env.UIS_DEFAULT_EMPLOYEE_ID?.trim(),
					virtualPhoneNumber: process.env.UIS_VIRTUAL_PHONE_NUMBER?.trim(),
				});
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : String(err);
				log.error(
					{ err, provider: "uis" },
					`[Telephony:UIS] Outbound call error: ${errMsg}`,
				);
				return {
					dispatched: false,
					callId,
					provider: "uis",
					error: `Ошибка вызова UIS/CoMagic: ${errMsg}`,
				};
			}
		}
	} else if (provider === "asterisk") {
		const amiSecret = process.env.ASTERISK_AMI_SECRET?.trim();
		const amiHost =
			process.env.ASTERISK_AMI_HOST?.trim() || process.env.ASTERISK_HOST?.trim();

		if (!amiSecret || !amiHost) {
			return {
				dispatched: false,
				callId,
				provider: "asterisk",
				error: "АТС телефонии не подключена в клинике",
			};
		}

		if (!isDryRun) {
			try {
				await dispatchAsteriskOriginate({
					callId,
					host: amiHost,
					port:
						Number.parseInt(process.env.ASTERISK_AMI_PORT || "5038", 10) || 5038,
					username: process.env.ASTERISK_AMI_USER?.trim() || "admin",
					secret: amiSecret,
					phone: params.callerPhone.e164,
					channel: process.env.ASTERISK_DEFAULT_CHANNEL || "PJSIP/101",
					context: process.env.ASTERISK_OUTBOUND_CONTEXT || "from-internal",
				});
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : String(err);
				log.error(
					{ err, provider: "asterisk" },
					`[Telephony:Asterisk] Outbound call error: ${errMsg}`,
				);
				return {
					dispatched: false,
					callId,
					provider: "asterisk",
					error: `Ошибка вызова Asterisk AMI: ${errMsg}`,
				};
			}
		}
	} else {
		return {
			dispatched: false,
			callId,
			provider,
			error: "АТС телефонии не подключена в клинике",
		};
	}

	return {
		dispatched: true,
		callId,
		provider,
	};
}
