/**
 * releaseContracts.ts — Единый SSOT релизных каналов и TUF-lite манифеста обновлений DENTE CRM.
 *
 * Инварианты:
 * - Ноль захардкоженных версий, доменов и моделей.
 * - Единый набор каналов: canary | early | stable | pinned.
 * - Legacy-адаптер для обратной совместимости OTA-клиентов: beta -> early, nightly -> canary.
 * - Строгий .strict() манифест TUF-lite с проверкой Ed25519-подписи (64 байта), monotonic versionSeq,
 *   HTTPS-ссылок без учётных данных и срока действия expiresAtIso > publishedAtIso.
 */

import { z } from "zod";

export const RELEASE_CHANNELS = [
	"canary",
	"early",
	"stable",
	"pinned",
] as const;

export const DEFAULT_CANARY_ROLLBACK_THRESHOLD_BPS = 200; // >= 2%

export const releaseChannelSchema = z.enum(RELEASE_CHANNELS);
export type ReleaseChannel = z.infer<typeof releaseChannelSchema>;

export const LEGACY_RELEASE_CHANNELS = ["beta", "nightly"] as const;
export const legacyReleaseChannelSchema = z.enum(LEGACY_RELEASE_CHANNELS);
export type LegacyReleaseChannel = z.infer<typeof legacyReleaseChannelSchema>;

export const releaseChannelInputSchema = z.union([
	releaseChannelSchema,
	legacyReleaseChannelSchema,
]);
export type ReleaseChannelInput = z.infer<typeof releaseChannelInputSchema>;

/**
 * Нормализует канонические и устаревшие имена каналов релиза:
 * - beta -> early
 * - nightly -> canary
 * - canary | early | stable | pinned -> без изменений
 */
export function normalizeReleaseChannel(
	input: ReleaseChannelInput,
): ReleaseChannel {
	switch (input) {
		case "beta":
			return "early";
		case "nightly":
			return "canary";
		case "canary":
		case "early":
		case "stable":
		case "pinned":
			return input;
	}
}

export const releaseChannelNormalizedSchema =
	releaseChannelInputSchema.transform(normalizeReleaseChannel);

export function parseReleaseChannel(raw: unknown): ReleaseChannel | null {
	const parsed = releaseChannelNormalizedSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

export const RELEASE_PLATFORMS = [
	"desktop_win",
	"desktop_mac",
	"desktop_linux",
	"web",
	"android_ota",
	"android_apk",
	"hw_agent",
	"pg_runtime",
] as const;

export const releasePlatformSchema = z.enum(RELEASE_PLATFORMS);
export type ReleasePlatform = z.infer<typeof releasePlatformSchema>;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const VERSION_TOKEN_RE = /^[0-9A-Za-z][0-9A-Za-z._+-]*$/;
const KEY_ID_RE = /^[A-Za-z0-9._:-]+$/;
const ED25519_SIG_CHARS_RE = /^[A-Za-z0-9+/=_-]+$/;

function isHttpsReleaseUrl(rawUrl: string): boolean {
	if (!URL.canParse(rawUrl)) return false;
	const parsed = new URL(rawUrl);
	if (parsed.protocol !== "https:") return false;
	if (parsed.username.length > 0 || parsed.password.length > 0) return false;
	return parsed.hostname.length > 0;
}

export function isValidEd25519SignatureEncoding(raw: string): boolean {
	const trimmed = raw.trim();
	if (!ED25519_SIG_CHARS_RE.test(trimmed)) {
		return false;
	}
	const isBase64Url = trimmed.includes("-") || trimmed.includes("_");
	const decoded = Buffer.from(
		trimmed,
		isBase64Url ? "base64url" : "base64",
	);
	return decoded.length === 64;
}

const httpsReleaseUrlSchema = z
	.string()
	.trim()
	.url()
	.max(2048)
	.refine(isHttpsReleaseUrl, {
		message: "URL артефакта обязан использовать HTTPS без учётных данных.",
	});

/**
 * TUF-lite подписанный манифест релиза.
 * Клиент обязан проверить Ed25519-подпись, versionSeq, expiresAtIso и SHA-256 до активации.
 */
export const signedReleaseManifestSchema = z
	.object({
		version: z.string().trim().min(1).max(64).regex(VERSION_TOKEN_RE),
		versionSeq: z.number().int().positive().safe(),
		channel: releaseChannelSchema,
		platform: releasePlatformSchema,
		minNativeVersionCode: z.number().int().nonnegative().safe(),
		minSchemaVersion: z.string().trim().min(1).max(160),
		artifactUrl: httpsReleaseUrlSchema,
		blockmapUrl: httpsReleaseUrlSchema.optional(),
		sha256: z.string().trim().regex(SHA256_HEX_RE),
		sizeBytes: z.number().int().positive().safe(),
		isDelta: z.boolean(),
		releaseNotesRu: z.string().trim().max(8000),
		mandatory: z.boolean(),
		keyId: z.string().trim().min(4).max(128).regex(KEY_ID_RE),
		expiresAtIso: z.string().datetime({ offset: true }),
		publishedAtIso: z.string().datetime({ offset: true }),
		signatureEd25519: z
			.string()
			.trim()
			.min(80)
			.max(256)
			.refine(isValidEd25519SignatureEncoding, {
				message: "Подпись Ed25519 должна декодироваться ровно в 64 байта.",
			}),
	})
	.strict()
	.superRefine((manifest, ctx) => {
		const publishedMs = Date.parse(manifest.publishedAtIso);
		const expiresMs = Date.parse(manifest.expiresAtIso);
		if (!Number.isFinite(publishedMs) || !Number.isFinite(expiresMs)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["expiresAtIso"],
				message: "Некорректные временные метки publishedAtIso / expiresAtIso.",
			});
			return;
		}
		if (expiresMs <= publishedMs) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["expiresAtIso"],
				message: "expiresAtIso должен быть строго позже publishedAtIso.",
			});
		}
	});

export type SignedReleaseManifest = z.infer<typeof signedReleaseManifestSchema>;

/**
 * Fail-closed проверка истечения срока действия TUF-lite манифеста.
 */
export function isReleaseManifestExpired(
	manifest: Pick<SignedReleaseManifest, "expiresAtIso">,
	nowMs: number = Date.now(),
): boolean {
	const expiresMs = Date.parse(manifest.expiresAtIso);
	if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) {
		return true;
	}
	return nowMs >= expiresMs;
}
