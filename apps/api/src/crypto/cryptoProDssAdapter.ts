import { createHash } from "node:crypto";
import { outboundCircuitBreakerRegistry } from "../lib/outboundCircuitBreaker.js";
import { readResponseTextBounded } from "../lib/safeHttpJson.js";
import { MedLegalDomainError } from "../services/medlegal/signingEngine/types.js";
import {
	assertSafeOutboundWebhookUrl,
	type DnsLookupFn,
	WebhookSsrfError,
} from "../services/openPlatform/ssrfGuard.js";
import { resolveOperationalVaultSecret } from "../services/settings/clinicSecretVaultService.js";

const MAX_DSS_RESPONSE_BYTES = 1024 * 1024;

export interface CryptoProDssConfig {
	baseUrl: string;
	clientId: string;
	apiToken: string;
	defaultCertificateId?: number | string | undefined;
}

export interface CryptoProDssSignResult {
	signaturePkcs7Base64: string;
	certSerial: string | null;
	certSubject: string | null;
	transactionId: string;
}

/**
 * Загружает настройки КриптоПро DSS исключительно из зашифрованного сейфа ключей
 * клиники (или env override для локальной интеграции). Никаких моков или фейков.
 */
export async function resolveCryptoProDssConfig(
	organizationId: string,
): Promise<CryptoProDssConfig> {
	const [tokenSecret, clientIdSecret] = await Promise.all([
		resolveOperationalVaultSecret(organizationId, "cryptopro_dss_api_token"),
		resolveOperationalVaultSecret(organizationId, "cryptopro_dss_client_id"),
	]);

	const allowedHost = tokenSecret?.allowedEgressHosts[0];
	const envUrl = process.env.CRYPTOPRO_DSS_BASE_URL?.trim();
	const baseUrl = allowedHost
		? `https://${allowedHost}`
		: envUrl && envUrl.startsWith("https://")
			? envUrl.replace(/\/+$/, "")
			: "";

	const apiToken = tokenSecret?.plaintext || process.env.CRYPTOPRO_DSS_API_TOKEN?.trim() || "";
	const clientId = clientIdSecret?.plaintext || process.env.CRYPTOPRO_DSS_CLIENT_ID?.trim() || "";

	if (!baseUrl || !apiToken) {
		throw new MedLegalDomainError(
			409,
			"DssNotConfigured",
			"Облачная ЭЦП КриптоПро DSS не настроена: добавьте секрет cryptopro_dss_api_token и разрешённый хост DSS в сейфе настроек клиники.",
		);
	}

	const certIdRaw = process.env.CRYPTOPRO_DSS_CERTIFICATE_ID?.trim();
	const parsedCertId =
		certIdRaw && /^\d+$/.test(certIdRaw) ? Number.parseInt(certIdRaw, 10) : certIdRaw;

	return {
		baseUrl,
		clientId: clientId || "dente-crm-client",
		apiToken,
		...(parsedCertId !== undefined && parsedCertId !== ""
			? { defaultCertificateId: parsedCertId }
			: {}),
	};
}

/**
 * Выполняет запрос облачной подписи CMS/PKCS#7 в КриптоПро DSS строго ВНЕ транзакции БД.
 * Официальный контракт SignServer REST API:
 * https://docs.cryptopro.ru/ (POST /SignServer/rest/api/documents -> JSON Base64 строка)
 */
export async function signDocumentWithCryptoProDssOffTx(params: {
	organizationId: string;
	config: CryptoProDssConfig;
	payloadXml: string;
	signerLogin?: string | undefined;
	certificateId?: number | string | undefined;
	pinCode?: string | undefined;
	resolveDns?: DnsLookupFn | undefined;
	fetchFn?: typeof fetch | undefined;
}): Promise<CryptoProDssSignResult> {
	const rawSignUrl = `${params.config.baseUrl.replace(/\/+$/, "")}/SignServer/rest/api/documents`;
	let safeSignUrl: string;
	try {
		const checked = await assertSafeOutboundWebhookUrl(rawSignUrl, {
			requireHttps: true,
			resolveDns: params.resolveDns,
		});
		safeSignUrl = checked.url.href;
	} catch (err) {
		if (err instanceof WebhookSsrfError) {
			throw new MedLegalDomainError(403, "CryptoProDssSsrfBlocked", err.message);
		}
		throw err;
	}
	const contentBase64 = Buffer.from(params.payloadXml, "utf-8").toString("base64");
	const rawCertId = params.certificateId ?? params.config.defaultCertificateId;
	const certificateId =
		typeof rawCertId === "string" && /^\d+$/.test(rawCertId.trim())
			? Number.parseInt(rawCertId.trim(), 10)
			: rawCertId;

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		"cryptopro_dss",
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), 15_000);
			timer.unref?.();
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				const fetchImpl = params.fetchFn ?? globalThis.fetch;
				return await fetchImpl(safeSignUrl, {
					method: "POST",
					headers: {
						"Content-Type": "application/json; charset=utf-8",
						Authorization: `Bearer ${params.config.apiToken}`,
						"X-DSS-Client-Id": params.config.clientId,
					},
					body: JSON.stringify({
						Content: contentBase64,
						Signature: {
							Type: 2,
							Parameters: {
								CADESType: "BES",
								IsDetached: "true",
							},
							...(certificateId !== undefined ? { CertificateId: certificateId } : {}),
							PinCode: params.pinCode ?? "",
						},
					}),
					redirect: "error",
					signal: combinedSignal,
				});
			} finally {
				clearTimeout(timer);
			}
		},
		{ requestTimeoutMs: 15_000 },
	);

	if (!response.ok) {
		const errBody = await readResponseTextBounded(response, MAX_DSS_RESPONSE_BYTES);
		throw new MedLegalDomainError(
			502,
			"CryptoProDssRejected",
			`КриптоПро DSS отклонил подписание (HTTP ${response.status}): ${errBody.slice(0, 300)}`,
		);
	}

	const rawText = await readResponseTextBounded(response, MAX_DSS_RESPONSE_BYTES);
	const trimmed = rawText.trim();
	let signaturePkcs7Base64 = "";
	if (trimmed) {
		try {
			const parsed: unknown = JSON.parse(trimmed);
			if (typeof parsed === "string") {
				signaturePkcs7Base64 = parsed.trim();
			}
		} catch (err: unknown) {
			throw new MedLegalDomainError(
				502,
				"CryptoProDssMalformedResponse",
				`КриптоПро DSS вернул некорректный JSON: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
	}

	if (!signaturePkcs7Base64) {
		throw new MedLegalDomainError(
			502,
			"CryptoProDssMalformedResponse",
			"КриптоПро DSS вернул пустую строку вместо Base64-подписи.",
		);
	}

	const headerTxId = response.headers.get("x-request-id")?.trim();
	const txFallback = createHash("sha256").update(signaturePkcs7Base64).digest("hex").slice(0, 16);

	return {
		signaturePkcs7Base64,
		certSerial: certificateId !== undefined ? String(certificateId) : null,
		certSubject: null,
		transactionId: headerTxId || `dss-${txFallback}`,
	};
}
