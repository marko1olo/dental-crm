/**
 * copilotSessionTypes.ts — Normalized types and UUID guards for Copilot Sessions (08S-SYNC).
 *
 * Sweet Spot: ~110 lines.
 */

import {
	generateUuidV7,
	normalizeLegacyRuntimeMode,
	type AgentTurnSummary,
	type RuntimeMode,
} from "@dental/shared";

export type CopilotRole = "user" | "assistant" | "system" | "tool";

export interface CopilotSessionRecord {
	readonly id: string;
	readonly organizationId: string;
	readonly userId: string | null;
	readonly patientId: string | null;
	readonly activeView: string | null;
	readonly summary: string | null;
	readonly title: string | null;
	readonly pinned: boolean;
	readonly archivedAt: Date | null;
	readonly deletedAt: Date | null;
	readonly lastSeq: number;
	readonly hlcTs: string | null;
	readonly runStatus: string;
	readonly activeRunId: string | null;
	readonly pendingDraftJson: unknown | null;
	readonly taintedLabels: readonly string[];
	readonly lastDeviceId: string | null;
	readonly lastRuntimeMode: RuntimeMode | null;
	readonly createdAt: Date;
	readonly updatedAt: Date;
}

export interface CopilotMessageRecord {
	readonly id: string;
	readonly organizationId: string;
	readonly sessionId: string;
	readonly seq: number | null;
	readonly deviceId: string | null;
	readonly runtimeMode: RuntimeMode | null;
	readonly role: CopilotRole;
	readonly content: string;
	readonly toolCalls: Record<string, unknown>[] | null;
	readonly createdAt: Date;
}

export interface CreateSessionParams {
	readonly id?: string | undefined;
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly activeView?: string | null | undefined;
	readonly summary?: string | null | undefined;
	readonly title?: string | null | undefined;
	readonly pinned?: boolean | undefined;
	readonly hlcTs?: string | null | undefined;
	readonly deviceId?: string | null | undefined;
	readonly runtimeMode?: string | null | undefined;
	readonly clientMutationId?: string | undefined;
	readonly emitEvent?: boolean | undefined;
}

export interface UpdateSessionParams {
	readonly activeView?: string | null | undefined;
	readonly summary?: string | null | undefined;
	readonly title?: string | null | undefined;
	readonly pinned?: boolean | undefined;
	readonly archivedAt?: Date | string | null | undefined;
	readonly pendingDraftJson?: unknown | undefined;
	readonly hlcTs?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly deviceId?: string | null | undefined;
	readonly runtimeMode?: string | null | undefined;
	readonly clientMutationId?: string | undefined;
	readonly emitEvent?: boolean | undefined;
}

export interface AddMessageParams {
	readonly sessionId: string;
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
	readonly role: CopilotRole;
	readonly content: string;
	readonly toolCalls?: Record<string, unknown>[] | null | undefined;
	readonly turnSummary?: AgentTurnSummary | undefined;
	readonly autoCompact?: boolean | undefined;
	readonly deviceId?: string | null | undefined;
	readonly runtimeMode?: string | null | undefined;
	readonly clientMutationId?: string | undefined;
	readonly runId?: string | undefined;
	readonly hlcTs?: string | undefined;
	readonly emitEvent?: boolean | undefined;
}

// Accepts canonical PG UUID format (including seeded 01a00000-0000-0000-... rows whose version/variant nibbles are 0).
export const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Normalizes input sessionId into a valid RFC 4122/9562 UUID.
 * If input is already a valid UUID, returns it. Otherwise returns a new monotonic UUIDv7.
 */
export function ensureValidUuid(id?: string): string {
	if (id && UUID_REGEX.test(id)) {
		return id.toLowerCase();
	}
	return generateUuidV7();
}

export function normalizeOptionalRuntimeMode(raw: unknown): RuntimeMode | null {
	if (typeof raw !== "string" || !raw.trim()) return null;
	return normalizeLegacyRuntimeMode(raw);
}

export function isForeignUserSession(
	sessionOwnerUserId: string | null | undefined,
	principalUserId: string | null | undefined,
): boolean {
	if (!sessionOwnerUserId) {
		return false;
	}
	return sessionOwnerUserId !== (principalUserId ?? null);
}

export function normalizeStoredTaintedLabels(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const unique = new Set<string>();
	for (const entry of raw) {
		if (typeof entry === "string") {
			const clean = entry.trim();
			if (clean) unique.add(clean);
		}
	}
	return [...unique].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
