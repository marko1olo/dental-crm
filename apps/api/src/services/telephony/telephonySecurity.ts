import { createHash, createHmac } from "node:crypto";
import * as dns from "node:dns/promises";
import * as net from "node:net";
import { URL } from "node:url";
import type { FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import {
	getNationalPhoneDigits,
	normalizePhoneDigits,
	normalizePhoneToE164,
} from "@dental/shared";
import { namedDevelopmentModeActive } from "../../accessGuard.js";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import type { TelephonyWebhookPayload } from "../../routes/telephony/types.js";
import { resolveOperationalVaultSecret } from "../settings/clinicSecretVaultService.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";

const logger = createApiLogger("telephonySecurity");

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export type { TelephonyWebhookPayload };

export const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-8][0-9a-f]{3}-[89ab0-9][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface OrgTelephonySecrets {
	webhookSecret?: string | undefined;
	mangoApiSalt?: string | undefined;
	sipuniSecret?: string | undefined;
	sipuniUser?: string | undefined;
	uisSecret?: string | undefined;
	gravitelSecret?: string | undefined;
	mtsExolveSecret?: string | undefined;
	megafonCrmToken?: string | undefined;
	beelineApiToken?: string | undefined;
	rostelecomClientId?: string | undefined;
	rostelecomSignKey?: string | undefined;
}

export class TelephonySecretDecryptError extends Error {
	readonly code = "TELEPHONY_SECRET_DECRYPT_FAILED";
	readonly statusCode = 500;
	readonly retryable = false;

	constructor(message: string) {
		super(message);
		this.name = "TelephonySecretDecryptError";
	}
}

async function resolveVaultStr(
	tx: TenantDb,
	organizationId: string,
	secretKey: string,
): Promise<string | undefined> {
	try {
		const res = await resolveOperationalVaultSecret(organizationId, secretKey, { tx });
		const val = res?.plaintext?.trim();
		return val && val.length > 0 ? val : undefined;
	} catch (err: unknown) {
		logger.error(
			{ err: safeLogError(err), organizationId, secretKey },
			"Failed to decrypt telephony vault secret; refusing legacy/env fallback",
		);
		throw new TelephonySecretDecryptError(
			"Не удалось расшифровать ключ телефонии из хранилища клиники. Сохраните его заново в настройках.",
		);
	}
}

export async function resolveOrgTelephonySecrets(organizationId: string): Promise<OrgTelephonySecrets> {
	if (!organizationId || !UUID_REGEX.test(organizationId)) {
		return {};
	}
	try {
		return await withTenantReadCtx(organizationId, async (tx) => {
			const orgRows = await tx
				.select({ flags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			const rawFlags = orgRows[0]?.flags;
			const flags = isPlainRecord(rawFlags) ? rawFlags : {};
			const telephony = isPlainRecord(flags.telephony)
				? flags.telephony
				: isPlainRecord(flags.telephonySettings)
					? flags.telephonySettings
					: {};
			const readFlag = (k1: string, k2: string) =>
				typeof flags[k1] === "string"
					? flags[k1]
					: typeof telephony[k2] === "string"
						? telephony[k2]
						: undefined;

			const vaultWebhook = await resolveVaultStr(tx, organizationId, "telephony.webhook_secret");
			const vaultMegafon = await resolveVaultStr(tx, organizationId, "telephony.megafon.crm_token");
			const vaultBeeline = await resolveVaultStr(tx, organizationId, "telephony.beeline.api_token");
			const vaultExolveWebhook = await resolveVaultStr(tx, organizationId, "telephony.mts_exolve.webhook_secret");
			const vaultExolveApiKey = await resolveVaultStr(tx, organizationId, "telephony.mts_exolve.api_key");
			const vaultSipuniSecret = await resolveVaultStr(tx, organizationId, "telephony.sipuni.secret");
			const vaultSipuniUser = await resolveVaultStr(tx, organizationId, "telephony.sipuni.user");
			const vaultRtkClientId = await resolveVaultStr(tx, organizationId, "telephony.rostelecom.client_id");
			const vaultRtkSignKey = await resolveVaultStr(tx, organizationId, "telephony.rostelecom.client_sign_key");

			return {
				webhookSecret: vaultWebhook ?? readFlag("telephonyWebhookSecret", "webhookSecret"),
				mangoApiSalt: readFlag("mangoApiSalt", "mangoApiSalt"),
				sipuniSecret: vaultSipuniSecret ?? readFlag("sipuniSecret", "sipuniSecret"),
				sipuniUser: vaultSipuniUser ?? readFlag("sipuniUser", "sipuniUser"),
				uisSecret: readFlag("uisSecret", "uisSecret"),
				gravitelSecret: readFlag("gravitelSecret", "gravitelSecret"),
				mtsExolveSecret:
					vaultExolveWebhook ??
					vaultExolveApiKey ??
					readFlag("mtsExolveSecret", "mtsExolveSecret"),
				megafonCrmToken:
					vaultMegafon ?? readFlag("megafonCrmToken", "megafonCrmToken"),
				beelineApiToken:
					vaultBeeline ?? readFlag("beelineApiToken", "beelineApiToken"),
				rostelecomClientId:
					vaultRtkClientId ?? readFlag("rostelecomClientId", "rostelecomClientId"),
				rostelecomSignKey:
					vaultRtkSignKey ?? readFlag("rostelecomSignKey", "rostelecomSignKey"),
			};
		});
	} catch (err: unknown) {
		if (err instanceof TelephonySecretDecryptError) {
			throw err;
		}
		logger.warn(
			{ err: safeLogError(err), organizationId },
			"Failed to resolve org telephony secrets",
		);
		return {};
	}
}

export interface NormalizedPhone {
	raw: string;
	cleanDigits: string;
	e164: string;
	national10: string;
	isValid: boolean;
}

export function normalizePhoneNumber(rawPhone?: string | null): NormalizedPhone {
	if (!rawPhone || typeof rawPhone !== "string") {
		return { raw: "", cleanDigits: "", e164: "", national10: "", isValid: false };
	}

	const raw = rawPhone.trim();
	const cleanDigits = normalizePhoneDigits(raw);

	if (cleanDigits.length < 7) {
		return { raw, cleanDigits, e164: raw, national10: cleanDigits, isValid: false };
	}

	const national10 = getNationalPhoneDigits(cleanDigits);
	const e164 =
		normalizePhoneToE164(cleanDigits) || (cleanDigits ? `+${cleanDigits}` : "");

	return {
		raw,
		cleanDigits,
		e164,
		national10,
		isValid: national10.length === 10 || cleanDigits.length >= 7,
	};
}

export function extractHeader(request: FastifyRequest, name: string): string | null {
	const val = request.headers[name.toLowerCase()];
	const res = Array.isArray(val) ? val[0] : val;
	return typeof res === "string" && res.trim() ? res.trim() : null;
}

export async function authenticatePbxWebhook(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string,
	payload: TelephonyWebhookPayload,
): Promise<boolean> {
	if (namedDevelopmentModeActive()) {
		const devSecret =
			process.env.TELEPHONY_WEBHOOK_SECRET || process.env.DENTE_WEBHOOK_SECRET;
		if (!devSecret) {
			return true;
		}
	}

	let orgSecrets: OrgTelephonySecrets;
	try {
		orgSecrets = await resolveOrgTelephonySecrets(organizationId);
	} catch (err: unknown) {
		if (err instanceof TelephonySecretDecryptError) {
			reply.status(err.statusCode).send({
				error: err.code,
				message: err.message,
			});
			return false;
		}
		throw err;
	}
	const hasAnyOrgSecret = Boolean(
		orgSecrets.webhookSecret?.trim() ||
			orgSecrets.mangoApiSalt?.trim() ||
			orgSecrets.sipuniSecret?.trim() ||
			orgSecrets.uisSecret?.trim() ||
			orgSecrets.gravitelSecret?.trim() ||
			orgSecrets.mtsExolveSecret?.trim() ||
			orgSecrets.megafonCrmToken?.trim() ||
			orgSecrets.beelineApiToken?.trim() ||
			orgSecrets.rostelecomSignKey?.trim(),
	);

	// Когда у клиники настроен свой секрет в БД, глобальный env-секрет НЕ должен открывать инъекцию в её тенант.
	const primarySecret =
		orgSecrets.webhookSecret?.trim() ||
		(hasAnyOrgSecret
			? undefined
			: process.env.TELEPHONY_WEBHOOK_SECRET?.trim() ||
				process.env.DENTE_WEBHOOK_SECRET?.trim());

	const candidateTokens: string[] = [];

	const hDente = extractHeader(request, "x-dente-webhook-secret");
	const hWebhook =
		extractHeader(request, "x-webhook-token") ||
		extractHeader(request, "x-webhook-secret");
	const hApiKey =
		extractHeader(request, "x-api-key") || extractHeader(request, "api-key");
	const hPbx =
		extractHeader(request, "x-pbx-token") || extractHeader(request, "x-token");
	const hGravitel =
		extractHeader(request, "x-gravitel-signature") ||
		extractHeader(request, "x-gravitel-token");
	const hMts =
		extractHeader(request, "x-mts-exolve-signature") ||
		extractHeader(request, "x-exolve-signature");
	const hBeeline =
		extractHeader(request, "x-mpbx-api-auth-token") ||
		extractHeader(request, "x-beeline-token");
	const hMegafon =
		extractHeader(request, "x-crm-token") ||
		extractHeader(request, "x-megafon-token");
	const hAuth = extractHeader(request, "authorization");

	if (hDente) candidateTokens.push(hDente);
	if (hWebhook) candidateTokens.push(hWebhook);
	if (hApiKey) candidateTokens.push(hApiKey);
	if (hPbx) candidateTokens.push(hPbx);
	if (hGravitel) candidateTokens.push(hGravitel);
	if (hMts) candidateTokens.push(hMts);
	if (hBeeline) candidateTokens.push(hBeeline);
	if (hMegafon) candidateTokens.push(hMegafon);

	if (hAuth) {
		if (hAuth.startsWith("Bearer ")) {
			candidateTokens.push(hAuth.slice(7).trim());
		} else if (hAuth.startsWith("Basic ")) {
			candidateTokens.push(hAuth.slice(6).trim());
		} else {
			candidateTokens.push(hAuth.trim());
		}
	}

	// Mandate: Zero secret leak in Query String (?secret=, ?token=).
	// Webhook authorization is strictly restricted to HTTP headers and payload body fields.
	if (payload.api_key) candidateTokens.push(payload.api_key);
	if (payload.vpbx_api_key) candidateTokens.push(payload.vpbx_api_key);
	if (payload.crm_token) candidateTokens.push(payload.crm_token);

	// Rostelecom VPBX Check: X-Client-ID + X-Client-Sign
	const rtkClientIdHeader = extractHeader(request, "x-client-id");
	const rtkSignHeader = extractHeader(request, "x-client-sign");
	const expectedRtkClientId =
		orgSecrets.rostelecomClientId?.trim() ||
		(hasAnyOrgSecret ? undefined : process.env.ROSTELECOM_VPBX_CLIENT_ID?.trim());
	const expectedRtkSignKey =
		orgSecrets.rostelecomSignKey?.trim() ||
		(hasAnyOrgSecret ? primarySecret : process.env.ROSTELECOM_VPBX_SIGN_KEY?.trim() || primarySecret);
	if (rtkClientIdHeader && rtkSignHeader && expectedRtkClientId && expectedRtkSignKey) {
		if (timingSafeSecretEqual(rtkClientIdHeader, expectedRtkClientId)) {
			const rawBodyStr =
				typeof request.body === "string"
					? request.body
					: JSON.stringify(request.body ?? {});
			const expectedShaConcat = createHash("sha256")
				.update(`${expectedRtkClientId}${rawBodyStr}${expectedRtkSignKey}`)
				.digest("hex");
			const expectedBodySha = createHash("sha256")
				.update(`${rawBodyStr}${expectedRtkSignKey}`)
				.digest("hex");
			const expectedHmac = createHmac("sha256", expectedRtkSignKey)
				.update(rawBodyStr)
				.digest("hex");
			if (
				timingSafeSecretEqual(rtkSignHeader, expectedShaConcat) ||
				timingSafeSecretEqual(rtkSignHeader, expectedBodySha) ||
				timingSafeSecretEqual(rtkSignHeader, expectedHmac)
			) {
				return true;
			}
		}
	}

	// Mango Office Check: sign = sha256(vpbx_api_key + json + api_salt)
	const mangoSign =
		payload.sign ||
		extractHeader(request, "x-mango-signature") ||
		extractHeader(request, "x-signature");
	const mangoKey = payload.vpbx_api_key || payload.api_key;
	const mangoSalt =
		orgSecrets.mangoApiSalt?.trim() ||
		(hasAnyOrgSecret ? primarySecret : process.env.MANGO_API_SALT?.trim() || primarySecret);

	if (mangoSign && mangoKey && mangoSalt) {
		let rawJsonStr: string | null = null;
		const reqBody = request.body;

		if (typeof reqBody === "string") {
			try {
				const params = new URLSearchParams(reqBody);
				rawJsonStr = params.get("json");
			} catch (parseErr: unknown) {
				logger.warn(
					{ err: safeLogError(parseErr), organizationId },
					"[TelephonyAuth] Failed to parse urlencoded Mango body",
				);
			}
			if (!rawJsonStr) {
				rawJsonStr = reqBody;
			}
		} else if (isPlainRecord(reqBody)) {
			if (typeof reqBody.json === "string") {
				rawJsonStr = reqBody.json;
			} else if (isPlainRecord(reqBody.json)) {
				rawJsonStr = JSON.stringify(reqBody.json);
			} else {
				// If body has no explicit .json field, but has sign/vpbx_api_key mixed with fields,
				// exclude sign, signature, vpbx_api_key, api_key from the json object
				const clone: Record<string, unknown> = { ...reqBody };
				delete clone.sign;
				delete clone.signature;
				delete clone.vpbx_api_key;
				delete clone.api_key;
				rawJsonStr = JSON.stringify(clone);
			}
		}

		if (rawJsonStr) {
			const expectedMangoSign = createHash("sha256")
				.update(`${mangoKey}${rawJsonStr}${mangoSalt}`)
				.digest("hex");

			if (timingSafeSecretEqual(mangoSign, expectedMangoSign)) {
				return true;
			}
		}
	}

	// Sipuni MD5 Check: hash = md5(concatenated_params + secret)
	const sipuniHash =
		payload.hash ||
		extractHeader(request, "x-sipuni-hash") ||
		extractHeader(request, "x-sipuni-signature");
	const sipuniSecret =
		orgSecrets.sipuniSecret?.trim() ||
		(hasAnyOrgSecret ? primarySecret : process.env.SIPUNI_API_SECRET?.trim() || primarySecret);
	if (sipuniHash && sipuniSecret && isPlainRecord(request.body)) {
		const clone: Record<string, unknown> = { ...request.body };
		delete clone.hash;
		delete clone.sign;
		delete clone.signature;
		const sortedConcat = Object.keys(clone).sort().map((k) => String(clone[k] ?? "")).join("");
		const naturalConcat = Object.values(clone).map((v) => String(v ?? "")).join("");
		const expectedSorted = createHash("md5").update(`${sortedConcat}${sipuniSecret}`).digest("hex");
		const expectedNatural = createHash("md5").update(`${naturalConcat}${sipuniSecret}`).digest("hex");
		if (
			timingSafeSecretEqual(sipuniHash, expectedSorted) ||
			timingSafeSecretEqual(sipuniHash, expectedNatural)
		) {
			return true;
		}
	}

	// UIS / CoMagic Signature Check
	const uisSign =
		extractHeader(request, "x-uis-signature") ||
		extractHeader(request, "x-comagic-signature");
	const uisSecret =
		orgSecrets.uisSecret?.trim() ||
		(hasAnyOrgSecret ? primarySecret : process.env.UIS_API_SECRET?.trim() || primarySecret);
	if (uisSign && uisSecret && request.body) {
		const rawBodyStr =
			typeof request.body === "string" ? request.body : JSON.stringify(request.body);
		const expectedHmac = createHmac("sha256", uisSecret).update(rawBodyStr).digest("hex");
		const expectedMd5 = createHash("md5").update(`${rawBodyStr}${uisSecret}`).digest("hex");
		if (
			timingSafeSecretEqual(uisSign, expectedHmac) ||
			timingSafeSecretEqual(uisSign, expectedMd5)
		) {
			return true;
		}
	}

	// Zadarma MD5/SHA1 Check
	const zadarmaSign =
		payload.signature ||
		extractHeader(request, "signature") ||
		extractHeader(request, "x-signature");
	if (zadarmaSign && primarySecret) {
		const callerId = payload.caller_id || payload.from || "";
		const calledDid = payload.called_did || payload.to || "";
		const callStart = String(payload.call_start || payload.timestamp || "");
		const expectedZadarmaMd5 = createHash("md5")
			.update(`${callerId}${calledDid}${callStart}${primarySecret}`)
			.digest("hex");
		const expectedZadarmaSha1 = createHmac("sha1", primarySecret)
			.update(`${callerId}${calledDid}${callStart}`)
			.digest("hex");

		if (
			timingSafeSecretEqual(zadarmaSign, expectedZadarmaMd5) ||
			timingSafeSecretEqual(zadarmaSign, expectedZadarmaSha1)
		) {
			return true;
		}
	}

	// Gravitel MD5 / HMAC Check
	const payloadRecord = isPlainRecord(payload) ? payload : undefined;
	const rawGravitelSign =
		extractHeader(request, "x-gravitel-signature") ||
		extractHeader(request, "x-gravitel-token") ||
		(payloadRecord && typeof payloadRecord.sign === "string" ? payloadRecord.sign : undefined) ||
		(payloadRecord && typeof payloadRecord.signature === "string"
			? payloadRecord.signature
			: undefined);
	const gravitelSign = rawGravitelSign ? String(rawGravitelSign).trim() : null;
	const gravitelSecret =
		orgSecrets.gravitelSecret?.trim() ||
		(hasAnyOrgSecret
			? primarySecret
			: process.env.GRAVITEL_API_SECRET?.trim() ||
				process.env.GRAVITEL_WEBHOOK_SECRET?.trim() ||
				primarySecret);
	if (gravitelSign && gravitelSecret) {
		if (timingSafeSecretEqual(gravitelSign, gravitelSecret)) {
			return true;
		}
		if (request.body) {
			const rawBodyStr =
				typeof request.body === "string" ? request.body : JSON.stringify(request.body);
			const expectedHmac = createHmac("sha256", gravitelSecret).update(rawBodyStr).digest("hex");
			const expectedMd5 = createHash("md5").update(`${rawBodyStr}${gravitelSecret}`).digest("hex");
			if (
				timingSafeSecretEqual(gravitelSign, expectedHmac) ||
				timingSafeSecretEqual(gravitelSign, expectedMd5)
			) {
				return true;
			}
		}
	}

	// MTS Exolve HMAC-SHA256 Check
	const mtsSign =
		extractHeader(request, "x-mts-exolve-signature") ||
		extractHeader(request, "x-exolve-signature");
	const mtsSecret =
		orgSecrets.mtsExolveSecret?.trim() ||
		(hasAnyOrgSecret
			? primarySecret
			: process.env.MTS_EXOLVE_WEBHOOK_SECRET?.trim() ||
				process.env.EXOLVE_API_SECRET?.trim() ||
				primarySecret);
	if (mtsSign && mtsSecret && request.body) {
		let cleanMtsSign = mtsSign.trim();
		if (cleanMtsSign.toLowerCase().startsWith("sha256=")) {
			cleanMtsSign = cleanMtsSign.slice(7).trim();
		}
		if (timingSafeSecretEqual(cleanMtsSign, mtsSecret)) {
			return true;
		}
		const rawBodyStr =
			typeof request.body === "string" ? request.body : JSON.stringify(request.body);
		const expectedHmac = createHmac("sha256", mtsSecret).update(rawBodyStr).digest("hex");
		if (timingSafeSecretEqual(cleanMtsSign, expectedHmac)) {
			return true;
		}
	}

	const allowedSecrets = [
		primarySecret,
		orgSecrets.webhookSecret?.trim(),
		orgSecrets.sipuniSecret?.trim(),
		orgSecrets.uisSecret?.trim(),
		orgSecrets.gravitelSecret?.trim(),
		orgSecrets.mtsExolveSecret?.trim(),
		orgSecrets.megafonCrmToken?.trim(),
		orgSecrets.beelineApiToken?.trim(),
		...(hasAnyOrgSecret
			? []
			: [
					process.env.MEGAFON_VPBX_CRM_TOKEN?.trim(),
					process.env.MEGAFON_CRM_TOKEN?.trim(),
					process.env.BEELINE_OATS_API_TOKEN?.trim(),
					process.env.BEELINE_VPBX_TOKEN?.trim(),
					process.env.MTS_EXOLVE_API_KEY?.trim(),
					process.env.EXOLVE_API_KEY?.trim(),
				]),
	].filter((s): s is string => Boolean(s && s.length > 0));

	for (const candidate of candidateTokens) {
		for (const secret of allowedSecrets) {
			if (timingSafeSecretEqual(candidate, secret)) {
				return true;
			}
		}
	}

	if (allowedSecrets.length === 0) {
		request.log.error(
			{ organizationId, channel: "telephony" },
			"PBX webhook rejected: TELEPHONY_WEBHOOK_SECRET is not configured on the server or organization.",
		);
		reply.status(503).send({
			error: "WebhookSecretNotConfigured",
			message:
				"Приём данных телефонии временно недоступен: клиника не подключила защищённую интеграцию. Обратитесь к администратору клиники.",
		});
		return false;
	}

	request.log.warn(
		{ organizationId, ip: request.ip, url: request.url.split("?")[0] },
		"[TelephonyAuth] Rejected PBX webhook with invalid signature or secret.",
	);
	reply.status(401).send({
		error: "WebhookSecretMismatch",
		message: "Неверный секрет или подпись вебхука телефонии.",
	});
	return false;
}

export function isForbiddenPrivateIp(ipAddress: string): boolean {
	const cleaned = ipAddress.trim().replace(/^\[|\]$/g, "").split("%")[0]?.toLowerCase() ?? "";
	if (!cleaned) return true;

	// IPv4-mapped / IPv4-compatible IPv6 dotted form: ::ffff:127.0.0.1 or ::127.0.0.1
	const v4MappedDotted = cleaned.match(/^(?:::ffff:|0:0:0:0:0:ffff:|::)(\d+\.\d+\.\d+\.\d+)$/);
	if (v4MappedDotted?.[1]) {
		return isForbiddenPrivateIp(v4MappedDotted[1]);
	}

	// IPv4-mapped IPv6 hex form: ::ffff:7f00:0001
	const v4MappedHex = cleaned.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
	if (v4MappedHex?.[1] && v4MappedHex[2]) {
		const hi = Number.parseInt(v4MappedHex[1], 16);
		const lo = Number.parseInt(v4MappedHex[2], 16);
		const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
		return isForbiddenPrivateIp(v4);
	}

	if (cleaned.includes(".") && !cleaned.includes(":")) {
		const parts = cleaned.split(".").map((p) => Number.parseInt(p, 10));
		if (
			parts.length !== 4 ||
			parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)
		) {
			return true;
		}
		const b0 = parts[0];
		const b1 = parts[1];
		if (b0 === undefined || b1 === undefined) return true;

		if (b0 === 0) return true;
		if (b0 === 10) return true;
		if (b0 === 100 && b1 >= 64 && b1 <= 127) return true;
		if (b0 === 127) return true;
		if (b0 === 169 && b1 === 254) return true;
		if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
		if (b0 === 192 && b1 === 168) return true;
		if (b0 === 198 && (b1 === 18 || b1 === 19)) return true;
		if (b0 >= 224 && b0 <= 239) return true;
		if (b0 >= 240) return true;

		return false;
	}

	if (
		cleaned === "::1" ||
		cleaned === "::" ||
		cleaned === "0:0:0:0:0:0:0:1" ||
		cleaned === "0:0:0:0:0:0:0:0" ||
		/^(?:fc|fd)[0-9a-f]{2}:/.test(cleaned) || // RFC 4193 Unique Local (fc00::/7)
		/^fe[89ab][0-9a-f]:/.test(cleaned) || // Link-local (fe80::/10)
		/^ff[0-9a-f]{2}:/.test(cleaned) || // Multicast (ff00::/8)
		cleaned.startsWith("64:ff9b:") // NAT64 well-known prefix
	) {
		return true;
	}

	return false;
}

export interface ValidateSsrfRecordingUrlOptions {
	allowTestExampleHosts?: boolean | undefined;
	dnsLookup?:
		| ((hostname: string) => Promise<ReadonlyArray<{ address: string }>>)
		| undefined;
}

export async function validateSsrfSafeRecordingUrl(
	rawUrl: string,
	options?: ValidateSsrfRecordingUrlOptions,
): Promise<{ valid: boolean; error?: string; parsedUrl?: URL }> {
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(rawUrl);
	} catch (err) {
		logger.warn({ err: safeLogError(err) }, "validateSsrfSafeRecordingUrl rejected invalid URL syntax");
		return { valid: false, error: "Invalid URL syntax" };
	}

	if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
		return { valid: false, error: `Disallowed protocol: ${parsedUrl.protocol}` };
	}

	if (parsedUrl.username || parsedUrl.password) {
		return { valid: false, error: "URL credentials are forbidden" };
	}

	if (!namedDevelopmentModeActive() && parsedUrl.protocol !== "https:") {
		return { valid: false, error: "Production audio streaming requires HTTPS" };
	}

	const hostname = parsedUrl.hostname;
	const bareHostname = hostname.replace(/^\[|\]$/g, "");
	if (!bareHostname || bareHostname.trim() === "") {
		return { valid: false, error: "Missing hostname" };
	}

	if (net.isIP(bareHostname) && isForbiddenPrivateIp(bareHostname)) {
		return {
			valid: false,
			error: "Access to private or local IP addresses is forbidden",
		};
	}

	try {
		const lookupResults = options?.dnsLookup
			? await options.dnsLookup(bareHostname)
			: await dns.lookup(bareHostname, { all: true });
		if (!lookupResults || lookupResults.length === 0) {
			return { valid: false, error: "Hostname cannot be resolved via DNS" };
		}

		for (const record of lookupResults) {
			if (isForbiddenPrivateIp(record.address)) {
				return {
					valid: false,
					error: `Resolved IP ${record.address} belongs to a forbidden private network`,
				};
			}
		}
	} catch (dnsErr: unknown) {
		if (
			options?.allowTestExampleHosts &&
			(hostname.endsWith(".example.com") ||
				hostname === "example.com" ||
				hostname.endsWith(".test") ||
				hostname.endsWith(".example"))
		) {
			return { valid: true, parsedUrl };
		}
		logger.warn(
			{ err: safeLogError(dnsErr), hostname },
			"[telephonySecurity] DNS lookup failed for recording URL",
		);
		return { valid: false, error: `DNS lookup failed for host ${hostname}` };
	}

	return { valid: true, parsedUrl };
}

export interface MarketingAttributionResult {
	channel: string;
	channelLabel: string;
}

export function detectMarketingAttribution(params: {
	utm_source?: string | undefined;
	utm_campaign?: string | undefined;
	utm_medium?: string | undefined;
	advertising_channel?: string | undefined;
	targetRaw?: string | undefined;
	targetPhone?: NormalizedPhone | undefined;
}): MarketingAttributionResult {
	let detectedChannel = "telephony";
	let detectedLabel = "Прямой звонок / ВАТС";

	const targetStr = params.targetRaw || params.targetPhone?.e164 || params.targetPhone?.raw || "";

	const utmRaw = `${params.utm_source || ""} ${params.utm_campaign || ""} ${params.utm_medium || ""}`
		.trim()
		.toLowerCase();

	if (utmRaw) {
		if (/avito|авито/i.test(utmRaw)) {
			detectedChannel = "avito";
			detectedLabel = "Авито";
		} else if (/maps.*yandex|yandex.*maps|яндекс.*карт|карт.*яндекс/i.test(utmRaw)) {
			detectedChannel = "yandex_maps";
			detectedLabel = "Яндекс.Карты";
		} else if (/\bmax\b|vk.*max|мессенджер.*макс/i.test(utmRaw)) {
			detectedChannel = "max";
			detectedLabel = "Мессенджер MAX";
		} else if (/yandex|direct|директ|рся|rsya/i.test(utmRaw)) {
			detectedChannel = "yandex_direct";
			detectedLabel = "Яндекс.Директ";
		} else if (/2gis|gis|2гис|дубльгис/i.test(utmRaw)) {
			detectedChannel = "gis_2";
			detectedLabel = "2ГИС Карты";
		} else if (/prodoctorov|продокторов/i.test(utmRaw)) {
			detectedChannel = "prodoctorov";
			detectedLabel = "ПроДокторов";
		} else if (/napopravku|напоправку/i.test(utmRaw)) {
			detectedChannel = "napopravku";
			detectedLabel = "НаПоправку";
		} else if (/site|сайт|seo|сео|органика|organic|google/i.test(utmRaw)) {
			detectedChannel = "site_seo";
			detectedLabel = "Сайт / SEO";
		} else if (/vk|vkontakte|telegram|tg|вк|инста|instagram/i.test(utmRaw)) {
			detectedChannel = "social_media";
			detectedLabel = "Соцсети (VK / TG)";
		}
	}

	if (detectedChannel === "telephony" && params.advertising_channel) {
		const ch = params.advertising_channel.trim().toLowerCase();
		if (/avito|авито/i.test(ch)) {
			detectedChannel = "avito";
			detectedLabel = "Авито";
		} else if (/maps.*yandex|yandex.*maps|яндекс.*карт|карт.*яндекс/i.test(ch)) {
			detectedChannel = "yandex_maps";
			detectedLabel = "Яндекс.Карты";
		} else if (/\bmax\b|vk.*max|мессенджер.*макс/i.test(ch)) {
			detectedChannel = "max";
			detectedLabel = "Мессенджер MAX";
		} else if (/direct|яндекс|yandex/i.test(ch)) {
			detectedChannel = "yandex_direct";
			detectedLabel = "Яндекс.Директ";
		} else if (/2gis|2гис/i.test(ch)) {
			detectedChannel = "gis_2";
			detectedLabel = "2ГИС Карты";
		} else if (/prodoc|продоктор/i.test(ch)) {
			detectedChannel = "prodoctorov";
			detectedLabel = "ПроДокторов";
		} else if (/napopr|напоправк/i.test(ch)) {
			detectedChannel = "napopravku";
			detectedLabel = "НаПоправку";
		} else if (/site|seo|сайт/i.test(ch)) {
			detectedChannel = "site_seo";
			detectedLabel = "Сайт / SEO";
		} else {
			detectedChannel = ch;
			detectedLabel = ch;
		}
	}

	if (detectedChannel === "telephony" && targetStr) {
		const trLower = targetStr.toLowerCase();
		if (/avito|авито/i.test(trLower)) {
			detectedChannel = "avito";
			detectedLabel = "Авито";
		} else if (/maps.*yandex|yandex.*maps|яндекс.*карт|карт.*яндекс/i.test(trLower)) {
			detectedChannel = "yandex_maps";
			detectedLabel = "Яндекс.Карты";
		} else if (/\bmax\b|vk.*max|мессенджер.*макс/i.test(trLower)) {
			detectedChannel = "max";
			detectedLabel = "Мессенджер MAX";
		} else if (/direct|yandex|директ/i.test(trLower)) {
			detectedChannel = "yandex_direct";
			detectedLabel = "Яндекс.Директ";
		} else if (/2gis|2гис/i.test(trLower)) {
			detectedChannel = "gis_2";
			detectedLabel = "2ГИС Карты";
		} else if (/prodoc|продоктор/i.test(trLower)) {
			detectedChannel = "prodoctorov";
			detectedLabel = "ПроДокторов";
		} else if (/napopr|напоправк/i.test(trLower)) {
			detectedChannel = "napopravku";
			detectedLabel = "НаПоправку";
		}
	}

	return {
		channel: detectedChannel,
		channelLabel: detectedLabel,
	};
}
