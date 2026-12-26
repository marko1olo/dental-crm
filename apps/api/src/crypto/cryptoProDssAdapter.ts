import { outboundCircuitBreakerRegistry } from "../lib/outboundCircuitBreaker.js";
import { isPlainRecord, readResponseTextBounded } from "../lib/safeHttpJson.js";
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
	defaultCertificateId?: string | undefined;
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

	return {
		baseUrl,
		clientId: clientId || "dente-crm-client",
		apiToken,
	};
}

/**
 * Выполняет запрос облачной подписи CMS/PKCS#7 в КриптоПро DSS строго ВНЕ транзакции БД.
 */
export async function signDocumentWithCryptoProDssOffTx(params: {
	organizationId: string;
	config: CryptoProDssConfig;
	payloadXml: string;
	signerLogin?: string | undefined;
	pinCode?: string | undefined;
	resolveDns?: DnsLookupFn | undefined;
	fetchFn?: typeof fetch | undefined;
}): Promise<CryptoProDssSignResult> {
	const rawSignUrl = `${params.config.baseUrl.replace(/\/+$/, "")}/SignServer/rest/api/signatures`;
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
						"Content-Type": "application/json",
						Authorization: `Bearer ${params.config.apiToken}`,
						"X-DSS-Client-Id": params.config.clientId,
					},
					body: JSON.stringify({
						Content: contentBase64,
						SignatureType: "CAdES",
						CAdESType: "BES",
						IsDetached: true,
						UserLogin: params.signerLogin ?? null,
						PinCode: params.pinCode ?? null,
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
	const raw: unknown = rawText.trim() ? JSON.parse(rawText) : null;
	const rec = isPlainRecord(raw) ? raw : null;
	const signaturePkcs7Base64 =
		rec && typeof rec.Signature === "string"
			? rec.Signature
			: rec && typeof rec.signatureBase64 === "string"
				? rec.signatureBase64
				: "";

	if (!signaturePkcs7Base64) {
		throw new MedLegalDomainError(
			502,
			"CryptoProDssMalformedResponse",
			"КриптоПро DSS вернул ответ без поля Signature.",
		);
	}

	return {
		signaturePkcs7Base64,
		certSerial:
			rec && typeof rec.CertificateSerial === "string"
				? rec.CertificateSerial
				: null,
		certSubject:
			rec && typeof rec.CertificateSubject === "string"
				? rec.CertificateSubject
				: null,
		transactionId:
			rec && typeof rec.TransactionId === "string"
				? rec.TransactionId
				: `dss-${Date.now()}`,
	};
}
