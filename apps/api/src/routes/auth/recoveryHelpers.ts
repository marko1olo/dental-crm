/**
 * apps/api/src/routes/auth/recoveryHelpers.ts
 *
 * Общие валидаторы, rate-limit (BoundedTtlMap), криптохелперы и loopback-проверка
 * для маршрутов восстановления доступа 08W-B.
 */

import crypto from "node:crypto";
import { and, asc, eq, or } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { organizations, users } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { readRowsUnderBypass, readUnderBypass } from "./tokenHelpers.js";

export const RECOVERY_TOKEN_TTL_MS = 15 * 60 * 1000;
export const RECOVERY_RATE_WINDOW_MS = 60 * 60 * 1000;
export const RECOVERY_REQUEST_MAX_PER_HOUR = 3;
export const RECOVERY_BIP39_MAX_PER_HOUR = 5;
export const RECOVERY_BIP39_MAX_PER_IP_HOUR = 10;
export const RECOVERY_BIP39_MAX_GLOBAL_ID_HOUR = 30;
export const RECOVERY_CONFIRM_MAX_PER_HOUR = 10;
export const LOCAL_RESET_CHALLENGE_TTL_MS = 15 * 60 * 1000;

interface CounterWindow {
	count: number;
	resetAt: number;
}

export const recoveryRequestRateMap = new BoundedTtlMap<string, CounterWindow>({
	maxEntries: 5_000,
	ttlMs: RECOVERY_RATE_WINDOW_MS,
});
export const recoveryBip39RateMap = new BoundedTtlMap<string, CounterWindow>({
	maxEntries: 5_000,
	ttlMs: RECOVERY_RATE_WINDOW_MS,
});
export const recoveryConfirmRateMap = new BoundedTtlMap<string, CounterWindow>({
	maxEntries: 5_000,
	ttlMs: RECOVERY_RATE_WINDOW_MS,
});
export const usedLocalResetChallenges = new BoundedTtlMap<string, true>({
	maxEntries: 2_000,
	ttlMs: LOCAL_RESET_CHALLENGE_TTL_MS,
});

export function clearRecoveryRateLimitsForTesting(): void {
	recoveryRequestRateMap.clear();
	recoveryBip39RateMap.clear();
	recoveryConfirmRateMap.clear();
	usedLocalResetChallenges.clear();
}

export function consumeHourlyLimit(
	map: BoundedTtlMap<string, CounterWindow>,
	key: string,
	maxAllowed: number,
): { allowed: boolean; retryAfterSeconds: number } {
	const now = Date.now();
	const current = map.get(key);
	if (!current || current.resetAt <= now) {
		map.set(
			key,
			{ count: 1, resetAt: now + RECOVERY_RATE_WINDOW_MS },
			RECOVERY_RATE_WINDOW_MS,
		);
		return { allowed: true, retryAfterSeconds: 0 };
	}
	if (current.count >= maxAllowed) {
		return {
			allowed: false,
			retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
		};
	}
	current.count += 1;
	map.set(key, current, Math.max(1000, current.resetAt - now));
	return { allowed: true, retryAfterSeconds: 0 };
}

export function sha256Hex(raw: string): string {
	return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

export function normalizeBip39Phrase(raw: string): string {
	return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function isLoopbackAddress(ip: string | undefined | null): boolean {
	if (!ip) return false;
	const trimmed = ip.trim().toLowerCase();
	return (
		trimmed === "127.0.0.1" ||
		trimmed === "::1" ||
		trimmed === "::ffff:127.0.0.1"
	);
}

const PROXY_HEADERS = [
	"x-forwarded-for",
	"x-real-ip",
	"forwarded",
	"cf-connecting-ip",
	"x-client-ip",
] as const;

export function isStrictlyLoopbackRequest(request: FastifyRequest): boolean {
	if (!isLoopbackAddress(request.ip)) {
		return false;
	}
	for (const headerName of PROXY_HEADERS) {
		if (request.headers[headerName] !== undefined) {
			return false;
		}
	}
	const rawRemoteAddr = request.raw?.socket?.remoteAddress;
	if (!rawRemoteAddr || !isLoopbackAddress(rawRemoteAddr)) {
		return false;
	}
	const remoteAddr = request.socket?.remoteAddress;
	if (remoteAddr && !isLoopbackAddress(remoteAddr)) {
		return false;
	}
	return true;
}

export function signLocalPhysicalResetChallenge(
	hwAgentToken: string,
	identifier: string,
	challenge: string,
): string {
	return crypto
		.createHmac("sha256", hwAgentToken)
		.update(
			`local-physical-reset:${identifier.trim().toLowerCase()}:${challenge.trim()}`,
		)
		.digest("hex");
}

export const recoveryRequestBodySchema = z
	.object({
		identifier: z.string().trim().min(1).max(240),
		channel: z.enum(["auto", "email", "telegram", "admin_request"]).optional(),
	})
	.strict();

export const recoveryLinkParamsSchema = z.object({
	staffId: z.string().trim().uuid(),
});

export const recoveryConfirmBodySchema = z
	.object({
		token: z.string().trim().min(16).max(256),
		newPassword: z.string().min(8).max(500),
	})
	.strict();

export const ownerBip39ResetBodySchema = z
	.object({
		identifier: z.string().trim().min(1).max(240),
		recoveryPhrase: z.string().trim().min(10).max(500),
		newPassword: z.string().min(8).max(500),
	})
	.strict();

export const ownerLocalPhysicalResetBodySchema = z
	.object({
		identifier: z.string().trim().min(1).max(240),
		newPassword: z.string().min(8).max(500),
		hwAgentChallenge: z.string().trim().min(16).max(512),
		hwAgentSignature: z.string().trim().min(32).max(512),
	})
	.strict();

export const NEUTRAL_RECOVERY_RESPONSE = {
	ok: true,
	message:
		"Если учётная запись найдена и настроена почта или Telegram, мы отправили инструкцию по восстановлению. Если сообщение не пришло, выберите «Запрос администратору».",
} as const;

export class PreTenantPolicyError extends Error {
	readonly context: string;

	constructor(context: string) {
		super(`Pre-tenant RLS bypass unavailable during ${context}`);
		this.name = "PreTenantPolicyError";
		this.context = context;
	}
}

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function lookupActiveOwnerByIdentifier(rawIdentifier: string): Promise<{
	org: typeof organizations.$inferSelect;
	owner: typeof users.$inferSelect;
} | null> {
	const trimmed = rawIdentifier.trim();
	const lower = trimmed.toLowerCase();

	const userLookup = await readRowsUnderBypass((tx) =>
		tx
			.select()
			.from(users)
			.where(
				and(
					eq(users.email, lower),
					eq(users.role, "owner"),
					eq(users.isActive, true),
				),
			)
			.limit(2),
	);
	if (!userLookup.bypassActive) {
		throw new PreTenantPolicyError("owner-recovery:lookup-user-by-email");
	}
	if (userLookup.rows.length === 1 && userLookup.rows[0]) {
		const owner = userLookup.rows[0];
		const orgLookup = await readUnderBypass((tx) =>
			tx
				.select()
				.from(organizations)
				.where(eq(organizations.id, owner.organizationId))
				.limit(1),
		);
		if (!orgLookup.bypassActive) {
			throw new PreTenantPolicyError("owner-recovery:lookup-org-by-owner");
		}
		if (orgLookup.row) {
			return { org: orgLookup.row, owner };
		}
	}

	const orgLookup = await readUnderBypass((tx) =>
		tx
			.select()
			.from(organizations)
			.where(
				UUID_PATTERN.test(trimmed)
					? eq(organizations.id, trimmed)
					: or(
							eq(organizations.loginId, lower),
							eq(organizations.email, lower),
						),
			)
			.limit(1),
	);
	if (!orgLookup.bypassActive) {
		throw new PreTenantPolicyError("owner-recovery:lookup-org-by-identifier");
	}
	if (!orgLookup.row) return null;
	const org = orgLookup.row;

	const ownerLookup = await readUnderBypass((tx) =>
		tx
			.select()
			.from(users)
			.where(
				and(
					eq(users.organizationId, org.id),
					eq(users.role, "owner"),
					eq(users.isActive, true),
				),
			)
			.orderBy(asc(users.createdAt), asc(users.id))
			.limit(1),
	);
	if (!ownerLookup.bypassActive) {
		throw new PreTenantPolicyError("owner-recovery:lookup-owner-by-org");
	}
	if (!ownerLookup.row) return null;
	return { org, owner: ownerLookup.row };
}
