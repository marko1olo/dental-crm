import crypto from "node:crypto";
import {
	OPEN_API_KEY_PREFIX,
	type CreateOrganizationApiKeyInput,
	type OpenApiScope,
	type OrganizationApiKeyDto,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	organizationApiKeys,
	type OrganizationApiKeyRow,
} from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";

interface TokenBucketState {
	tokens: number;
	lastRefillMs: number;
}

const apiKeyRateBuckets = new BoundedTtlMap<string, TokenBucketState>({
	maxEntries: 5000,
	ttlMs: 120_000,
});

export class OpenApiAuthError extends Error {
	readonly statusCode: number;
	readonly code: string;
	readonly retryAfterSeconds?: number | undefined;

	constructor(
		statusCode: number,
		code: string,
		message: string,
		retryAfterSeconds?: number,
	) {
		super(message);
		this.name = "OpenApiAuthError";
		this.statusCode = statusCode;
		this.code = code;
		this.retryAfterSeconds = retryAfterSeconds;
	}
}

export interface AuthenticatedOpenApiKey {
	readonly keyId: string;
	readonly organizationId: string;
	readonly name: string;
	readonly keyPrefix: string;
	readonly scopes: readonly OpenApiScope[];
	readonly rateLimitRpm: number;
	readonly allowClinicalDiagnoses: boolean;
	readonly remainingTokens: number;
}

export function computeOpenApiKeyHash(plainTextKey: string): string {
	return crypto.createHash("sha256").update(plainTextKey.trim(), "utf8").digest("hex");
}

function generatePlainTextApiKey(): {
	readonly plainTextKey: string;
	readonly keyPrefix: string;
	readonly keyHash: string;
} {
	const prefixSuffix = crypto.randomBytes(4).toString("hex");
	const keyPrefix = `${OPEN_API_KEY_PREFIX}${prefixSuffix}`;
	const secretPart = crypto.randomBytes(24).toString("base64url");
	const plainTextKey = `${keyPrefix}_${secretPart}`;
	const keyHash = computeOpenApiKeyHash(plainTextKey);
	return { plainTextKey, keyPrefix, keyHash };
}

export function toOrganizationApiKeyDto(
	row: OrganizationApiKeyRow,
): OrganizationApiKeyDto {
	return {
		id: row.id,
		organizationId: row.organizationId,
		name: row.name,
		keyPrefix: row.keyPrefix,
		scopes: row.scopes,
		rateLimitRpm: row.rateLimitRpm,
		allowClinicalDiagnoses: row.allowClinicalDiagnoses,
		expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
		revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
		lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
	};
}

export function consumeApiKeyRateLimit(
	keyId: string,
	rateLimitRpm: number,
	nowMs = Date.now(),
): {
	readonly allowed: boolean;
	readonly remaining: number;
	readonly retryAfterSeconds: number;
} {
	const capacity = Math.max(1, Math.floor(rateLimitRpm));
	const refillPerMs = capacity / 60_000;
	const existing = apiKeyRateBuckets.get(keyId);

	let tokens = capacity;
	if (existing) {
		const elapsedMs = Math.max(0, nowMs - existing.lastRefillMs);
		tokens = Math.min(capacity, existing.tokens + elapsedMs * refillPerMs);
	}

	if (tokens < 1) {
		apiKeyRateBuckets.set(keyId, { tokens, lastRefillMs: nowMs });
		const retryAfterSeconds = Math.max(
			1,
			Math.ceil((1 - tokens) / (capacity / 60)),
		);
		return {
			allowed: false,
			remaining: 0,
			retryAfterSeconds,
		};
	}

	const nextTokens = tokens - 1;
	apiKeyRateBuckets.set(keyId, { tokens: nextTokens, lastRefillMs: nowMs });
	return {
		allowed: true,
		remaining: Math.floor(nextTokens),
		retryAfterSeconds: 0,
	};
}

export function resetApiKeyRateLimitBuckets(): void {
	apiKeyRateBuckets.clear();
}

export async function createApiKeyInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly actorUserId?: string | null | undefined;
		readonly input: CreateOrganizationApiKeyInput;
	},
): Promise<{
	readonly apiKey: OrganizationApiKeyDto;
	readonly plainTextKey: string;
}> {
	const generated = generatePlainTextApiKey();
	const expiresAt = params.input.expiresAt
		? new Date(params.input.expiresAt)
		: null;
	const uniqueScopes = Array.from(new Set(params.input.scopes));

	const [inserted] = await tx
		.insert(organizationApiKeys)
		.values({
			organizationId: params.organizationId,
			name: params.input.name.trim(),
			keyPrefix: generated.keyPrefix,
			keyHash: generated.keyHash,
			scopes: uniqueScopes,
			rateLimitRpm: params.input.rateLimitRpm,
			allowClinicalDiagnoses: params.input.allowClinicalDiagnoses,
			expiresAt,
			createdByUserId: params.actorUserId ?? null,
		})
		.returning();

	if (!inserted) {
		throw new Error("Не удалось создать ключ доступа.");
	}

	return {
		apiKey: toOrganizationApiKeyDto(inserted),
		plainTextKey: generated.plainTextKey,
	};
}

export async function listApiKeysInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<OrganizationApiKeyDto[]> {
	const rows = await tx
		.select()
		.from(organizationApiKeys)
		.where(eq(organizationApiKeys.organizationId, organizationId))
		.orderBy(desc(organizationApiKeys.createdAt));

	return rows.map(toOrganizationApiKeyDto);
}

export async function revokeApiKeyInTx(
	tx: TenantDb,
	organizationId: string,
	keyId: string,
): Promise<OrganizationApiKeyDto | null> {
	const [updated] = await tx
		.update(organizationApiKeys)
		.set({ revokedAt: new Date() })
		.where(
			and(
				eq(organizationApiKeys.organizationId, organizationId),
				eq(organizationApiKeys.id, keyId),
			),
		)
		.returning();

	return updated ? toOrganizationApiKeyDto(updated) : null;
}

export async function authenticateOpenApiKey(
	rawToken: string,
	requiredScopes: readonly OpenApiScope[],
	options?: {
		readonly nowMs?: number | undefined;
	},
): Promise<AuthenticatedOpenApiKey> {
	const trimmed = rawToken.trim();
	if (!trimmed.startsWith(OPEN_API_KEY_PREFIX) || trimmed.length < 24) {
		throw new OpenApiAuthError(
			401,
			"INVALID_API_KEY",
			"Недействительный формат ключа доступа.",
		);
	}

	const nowMs = options?.nowMs ?? Date.now();
	const keyHash = computeOpenApiKeyHash(trimmed);
	const routeEntry = await resolvePublicRouteIndex("open_api_key_hash", keyHash, {
		activeAt: new Date(nowMs),
	});
	if (routeEntry.status !== "found") {
		throw new OpenApiAuthError(
			401,
			"INVALID_API_KEY",
			"Ключ доступа не найден или отозван.",
		);
	}

	const keyRow = await withTenantReadCtx(routeEntry.organizationId, async (tx) => {
		const [row] = await tx
			.select()
			.from(organizationApiKeys)
			.where(
				and(
					eq(organizationApiKeys.organizationId, routeEntry.organizationId),
					eq(organizationApiKeys.keyHash, keyHash),
				),
			)
			.limit(1);
		return row ?? null;
	});

	if (!keyRow || keyRow.revokedAt !== null) {
		throw new OpenApiAuthError(
			401,
			"REVOKED_API_KEY",
			"Ключ доступа отозван.",
		);
	}

	if (keyRow.expiresAt && keyRow.expiresAt.getTime() <= nowMs) {
		throw new OpenApiAuthError(
			401,
			"EXPIRED_API_KEY",
			"Срок действия ключа доступа истёк.",
		);
	}

	for (const scope of requiredScopes) {
		if (!keyRow.scopes.includes(scope)) {
			throw new OpenApiAuthError(
				403,
				"INSUFFICIENT_SCOPE",
				`Ключ не содержит требуемого права ${scope}.`,
			);
		}
	}

	const rateResult = consumeApiKeyRateLimit(
		keyRow.id,
		keyRow.rateLimitRpm,
		nowMs,
	);
	if (!rateResult.allowed) {
		throw new OpenApiAuthError(
			429,
			"RATE_LIMIT_EXCEEDED",
			"Превышен лимит обращений для ключа доступа.",
			rateResult.retryAfterSeconds,
		);
	}

	return {
		keyId: keyRow.id,
		organizationId: keyRow.organizationId,
		name: keyRow.name,
		keyPrefix: keyRow.keyPrefix,
		scopes: keyRow.scopes,
		rateLimitRpm: keyRow.rateLimitRpm,
		allowClinicalDiagnoses: keyRow.allowClinicalDiagnoses,
		remainingTokens: rateResult.remaining,
	};
}
