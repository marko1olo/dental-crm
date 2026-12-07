import crypto from "node:crypto";
import type { DemoEphemeralSession } from "@dental/shared";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { WhiteLabelDomainError } from "./errors.js";

export const DEMO_SESSION_TTL_MS = 2 * 60 * 60 * 1000; // Strictly 2 hours
export const DEMO_SESSION_MAX_ACTIVE = 100;
export const DEMO_AI_CALLS_LIMIT = 25;

export type DemoRestrictedAction =
	| "export_phi"
	| "send_real_sms"
	| "fiscalize_kkt"
	| "modify_security_settings"
	| "bulk_delete";

const FORBIDDEN_DEMO_ACTIONS: ReadonlySet<string> = new Set<DemoRestrictedAction>([
	"export_phi",
	"send_real_sms",
	"fiscalize_kkt",
	"modify_security_settings",
	"bulk_delete",
]);

interface InternalDemoSession extends DemoEphemeralSession {
	expiresAtMs: number;
}

const DEMO_SESSIONS = new BoundedTtlMap<string, InternalDemoSession>({
	maxEntries: DEMO_SESSION_MAX_ACTIVE,
	ttlMs: DEMO_SESSION_TTL_MS,
});

export function createEphemeralDemoSession(params?: {
	readonly preset?: "solo_doctor" | "multi_chair_clinic" | undefined;
	readonly clinicName?: string | undefined;
	readonly nowMs?: number | undefined;
}): DemoEphemeralSession {
	const nowMs = params?.nowMs ?? Date.now();
	const ttlMs = DEMO_SESSION_TTL_MS;
	const expiresAtMs = nowMs + ttlMs;
	const sessionId = `demo_${crypto.randomBytes(16).toString("base64url")}`;
	const preset = params?.preset ?? "solo_doctor";
	const defaultName =
		preset === "solo_doctor"
			? "Демо-кабинет доктора (1 кресло)"
			: "Демо-клиника (4 кресла)";

	const session: InternalDemoSession = {
		sessionId,
		preset,
		clinicName: (params?.clinicName?.trim() || defaultName).slice(0, 120),
		createdAt: new Date(nowMs).toISOString(),
		expiresAt: new Date(expiresAtMs).toISOString(),
		ttlSeconds: Math.floor(ttlMs / 1000),
		aiCallsUsed: 0,
		aiCallsLimit: DEMO_AI_CALLS_LIMIT,
		phiExportBlocked: true,
		realSmsAndKktBlocked: true,
		expiresAtMs,
	};

	DEMO_SESSIONS.set(sessionId, session);
	return toPublicSession(session);
}

function toPublicSession(internal: InternalDemoSession): DemoEphemeralSession {
	return {
		sessionId: internal.sessionId,
		preset: internal.preset,
		clinicName: internal.clinicName,
		createdAt: internal.createdAt,
		expiresAt: internal.expiresAt,
		ttlSeconds: internal.ttlSeconds,
		aiCallsUsed: internal.aiCallsUsed,
		aiCallsLimit: internal.aiCallsLimit,
		phiExportBlocked: true,
		realSmsAndKktBlocked: true,
	};
}

export function getEphemeralDemoSession(
	sessionId: string,
	nowMs = Date.now(),
): DemoEphemeralSession | null {
	const found = DEMO_SESSIONS.get(sessionId);
	if (!found) {
		return null;
	}
	if (nowMs >= found.expiresAtMs) {
		DEMO_SESSIONS.delete(sessionId);
		return null;
	}
	return toPublicSession(found);
}

export function consumeDemoAiCall(
	sessionId: string,
	nowMs = Date.now(),
): DemoEphemeralSession {
	const found = DEMO_SESSIONS.get(sessionId);
	if (!found || nowMs >= found.expiresAtMs) {
		if (found) DEMO_SESSIONS.delete(sessionId);
		throw new WhiteLabelDomainError(
			404,
			"DEMO_SESSION_EXPIRED",
			"Демо-сессия истекла (максимум 2 часа). Запустите новую песочницу.",
		);
	}
	if (found.aiCallsUsed >= found.aiCallsLimit) {
		throw new WhiteLabelDomainError(
			429,
			"DEMO_AI_QUOTA_EXCEEDED",
			"Лимит запросов ассистента в демо-песочнице исчерпан.",
		);
	}
	found.aiCallsUsed += 1;
	DEMO_SESSIONS.set(sessionId, found);
	return toPublicSession(found);
}

export function assertDemoActionAllowed(action: string): void {
	if (FORBIDDEN_DEMO_ACTIONS.has(action)) {
		throw new WhiteLabelDomainError(
			403,
			"DEMO_SANDBOX_FORBIDDEN",
			"В демонстрационной песочнице запрещены экспорт медицинских данных, отправка СМС и фискализация.",
			{ action },
		);
	}
}

export function purgeExpiredDemoSessions(nowMs = Date.now()): {
	readonly activeCount: number;
	readonly purgedCount: number;
} {
	let purgedCount = 0;
	for (const [key, value] of DEMO_SESSIONS.entries()) {
		if (nowMs >= value.expiresAtMs) {
			DEMO_SESSIONS.delete(key);
			purgedCount += 1;
		}
	}
	return {
		activeCount: DEMO_SESSIONS.size,
		purgedCount,
	};
}
