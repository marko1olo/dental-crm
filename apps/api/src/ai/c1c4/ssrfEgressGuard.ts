import net from "node:net";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { validateSsrfSafeAiBaseUrl } from "../router/modelAdapters.js";

const logger = createApiLogger("c1c4.ssrfEgressGuard");

const CLOUD_METADATA_HOSTS = new Set([
	"metadata.google.internal",
	"metadata.goog",
	"metadata",
	"0.0.0.0",
]);

function isMetadataOrLoopbackUnsafe(rawHost: string): boolean {
	const host = rawHost
		.trim()
		.toLowerCase()
		.replace(/^\[/, "")
		.replace(/\]$/, "");
	if (!host || CLOUD_METADATA_HOSTS.has(host) || host.endsWith(".internal")) {
		return true;
	}
	const ipv4 = host.startsWith("::ffff:") ? host.slice(7) : host;
	if (/^169\.254\./.test(ipv4) || /^0\./.test(ipv4)) {
		return true;
	}
	if (net.isIP(ipv4) === 6) {
		if (ipv4 === "::" || ipv4.startsWith("fe80:") || ipv4.startsWith("fd00:ec2:")) {
			return true;
		}
	}
	return false;
}

export async function validateExternalHttpUrl(
	rawUrl: string,
	options: {
		allowPrivateLan?: boolean | undefined;
		explicitAllowedHosts?: readonly string[] | undefined;
	} = {},
): Promise<{ valid: boolean; normalizedUrl?: string; hostname?: string; error?: string }> {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Rejected malformed external URL");
		return { valid: false, error: "Некорректный формат URL" };
	}

	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return { valid: false, error: "Разрешены только протоколы HTTP и HTTPS" };
	}
	if (parsed.username || parsed.password) {
		return { valid: false, error: "Учётные данные в URL запрещены" };
	}

	const hostname = parsed.hostname
		.trim()
		.toLowerCase()
		.replace(/^\[/, "")
		.replace(/\]$/, "");

	if (isMetadataOrLoopbackUnsafe(hostname)) {
		return {
			valid: false,
			error: "Служебные адреса облачных метаданных запрещены политикой SSRF",
		};
	}

	const hostInAllowlist = Boolean(
		options.explicitAllowedHosts?.some((h) => h.trim().toLowerCase() === hostname),
	);

	if (options.allowPrivateLan || hostInAllowlist) {
		return {
			valid: true,
			normalizedUrl: parsed.toString(),
			hostname,
		};
	}

	const strictCheck = await validateSsrfSafeAiBaseUrl(parsed.toString(), {
		deploymentMode: "cloud_saas",
	});
	if (!strictCheck.valid) {
		return {
			valid: false,
			error: strictCheck.error ?? "URL заблокирован политикой SSRF",
		};
	}

	return {
		valid: true,
		normalizedUrl: strictCheck.normalizedUrl ?? parsed.toString(),
		hostname,
	};
}
