/**
 * warmLanStandbyService.ts — HYB-04 Warm LAN Standby Engine
 *
 * Manages warm standby workstation monitoring, replication watermark tracking against
 * `sync_change_log`, and split-brain-safe failover promotion (`fencingEpoch` guard).
 *
 * Runs strictly inside tenant PG18 transactions (`tx: TenantDb`) over existing tables
 * (`clinic_settings_v2`, `sync_change_log`, `workstation_profiles`) with ZERO new DDL.
 */

import { and, eq, sql } from "drizzle-orm";
import {
	CANONICAL_LAN_HTTPS_PORT,
	DEFAULT_WARM_STANDBY_HEARTBEAT_TIMEOUT_SECONDS,
	DEFAULT_WARM_STANDBY_MAX_SAFE_LAG_SEQ,
	evaluateWarmStandbyClusterHealth,
	normalizeLanServerOrigin,
	warmStandbyClusterPersistedStateSchema,
	type WarmStandbyClusterPersistedState,
	type WarmStandbyClusterStatus,
	type WarmStandbyFailoverEvent,
	type WarmStandbyHeartbeatRequest,
	type WarmStandbyNodeRecord,
	type WarmStandbyPromoteRequest,
	type WarmStandbyRegisterRequest,
} from "@dental/shared";
import type { TenantDb } from "../../db/client.js";
import {
	clinicSettingsV2,
	syncChangeLog,
	workstationProfiles,
} from "../../db/schema/index.js";

export const WARM_STANDBY_SETTING_KEY = "hybrid.warm_lan_standby.cluster_state";
const MAX_FAILOVER_HISTORY_ENTRIES = 20;

export type WarmStandbyErrorCode =
	| "NODE_NOT_FOUND"
	| "NODE_NOT_STANDBY"
	| "FENCING_EPOCH_STALE"
	| "FENCING_EPOCH_MISMATCH"
	| "PRIMARY_STILL_HEALTHY"
	| "STANDBY_STATE_CORRUPTED"
	| "STANDBY_LAG_EXCEEDS_SAFE_LIMIT";

export class WarmStandbyError extends Error {
	readonly code: WarmStandbyErrorCode;
	readonly statusCode: number;

	constructor(code: WarmStandbyErrorCode, message: string, statusCode: number) {
		super(message);
		this.name = "WarmStandbyError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

function createInitialPersistedState(nowIso: string): WarmStandbyClusterPersistedState {
	return {
		version: 1,
		fencingEpoch: 1,
		heartbeatTimeoutSeconds: DEFAULT_WARM_STANDBY_HEARTBEAT_TIMEOUT_SECONDS,
		maxSafeLagSeq: DEFAULT_WARM_STANDBY_MAX_SAFE_LAG_SEQ,
		nodes: [],
		failoverHistory: [],
		updatedAt: nowIso,
	};
}

async function readChangeLogHeadSeqInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<number> {
	const [row] = await tx
		.select({
			headSeq: sql<string>`COALESCE(MAX(${syncChangeLog.seqId}), 0)::text`,
		})
		.from(syncChangeLog)
		.where(eq(syncChangeLog.organizationId, organizationId));

	const parsed = Number.parseInt(row?.headSeq ?? "0", 10);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

async function loadClusterStateInTx(
	tx: TenantDb,
	organizationId: string,
	options: { readonly forUpdate: boolean; readonly nowIso: string },
): Promise<WarmStandbyClusterPersistedState> {
	const baseQuery = tx
		.select({ valueJson: clinicSettingsV2.valueJson })
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, organizationId),
				eq(clinicSettingsV2.settingKey, WARM_STANDBY_SETTING_KEY),
			),
		)
		.limit(1);

	const rows = options.forUpdate ? await baseQuery.for("update") : await baseQuery;
	const existing = rows[0]?.valueJson;
	if (!existing) {
		return createInitialPersistedState(options.nowIso);
	}

	const parsed = warmStandbyClusterPersistedStateSchema.safeParse(existing);
	if (!parsed.success) {
		throw new WarmStandbyError(
			"STANDBY_STATE_CORRUPTED",
			"Состояние кластера резервирования повреждено и не может быть сброшено в эпоху 1 автоматически.",
			500,
		);
	}
	return parsed.data;
}

async function saveClusterStateInTx(
	tx: TenantDb,
	organizationId: string,
	state: WarmStandbyClusterPersistedState,
	actorUserId: string | null,
): Promise<void> {
	await tx
		.insert(clinicSettingsV2)
		.values({
			organizationId,
			scopeType: "org",
			scopeId: organizationId,
			settingKey: WARM_STANDBY_SETTING_KEY,
			valueJson: state,
			valueVersion: state.fencingEpoch,
			updatedByUserId: actorUserId,
			updatedAt: new Date(state.updatedAt),
		})
		.onConflictDoUpdate({
			target: [
				clinicSettingsV2.organizationId,
				clinicSettingsV2.scopeType,
				clinicSettingsV2.scopeId,
				clinicSettingsV2.settingKey,
			],
			set: {
				valueJson: state,
				valueVersion: state.fencingEpoch,
				updatedByUserId: actorUserId,
				updatedAt: new Date(state.updatedAt),
			},
		});
}

async function syncWorkstationProfileRoleInTx(
	tx: TenantDb,
	organizationId: string,
	nodeId: string,
	nodeRole: "server_host" | "warm_standby" | "client_workstation",
	nowDate: Date,
): Promise<void> {
	await tx
		.update(workstationProfiles)
		.set({
			nodeRole,
			lanHttpsPort: CANONICAL_LAN_HTTPS_PORT,
			lastSeenAt: nowDate,
			updatedAt: nowDate,
		})
		.where(
			and(
				eq(workstationProfiles.organizationId, organizationId),
				eq(workstationProfiles.deviceFingerprint, nodeId),
			),
		);
}

/**
 * Returns live Warm LAN Standby cluster telemetry (READ ONLY transaction safe).
 */
export async function getWarmStandbyClusterStatusInTx(
	tx: TenantDb,
	organizationId: string,
	nowMs = Date.now(),
): Promise<WarmStandbyClusterStatus> {
	const nowIso = new Date(nowMs).toISOString();
	const state = await loadClusterStateInTx(tx, organizationId, { forUpdate: false, nowIso });
	const headSeq = await readChangeLogHeadSeqInTx(tx, organizationId);

	return evaluateWarmStandbyClusterHealth({
		organizationId,
		state,
		currentChangeLogHeadSeq: headSeq,
		nowMs,
	});
}

/**
 * Registers or updates a primary or warm_standby workstation node in the clinic LAN cluster.
 */
export async function registerWarmStandbyNodeInTx(
	tx: TenantDb,
	organizationId: string,
	input: WarmStandbyRegisterRequest,
	actorUserId: string | null,
	nowMs = Date.now(),
): Promise<{
	readonly node: WarmStandbyNodeRecord;
	readonly status: WarmStandbyClusterStatus;
}> {
	const nowDate = new Date(nowMs);
	const nowIso = nowDate.toISOString();
	const state = await loadClusterStateInTx(tx, organizationId, { forUpdate: true, nowIso });
	const headSeq = await readChangeLogHeadSeqInTx(tx, organizationId);

	// Split-brain guard: reject accidental re-registration that would silently fence a live primary
	if (
		input.role === "primary" &&
		state.nodes.some((n) => n.role === "primary" && n.nodeId !== input.nodeId)
	) {
		const expectedEpoch =
			"expectedFencingEpoch" in input && typeof input.expectedFencingEpoch === "number"
				? input.expectedFencingEpoch
				: undefined;
		if (expectedEpoch === undefined || expectedEpoch !== state.fencingEpoch) {
			throw new WarmStandbyError(
				"FENCING_EPOCH_MISMATCH",
				`Для смены главного компьютера требуется актуальная эпоха кластера (${state.fencingEpoch}).`,
				409,
			);
		}
	}

	const normalizedOrigin = normalizeLanServerOrigin(input.lanOrigin);
	const nextNodes: WarmStandbyNodeRecord[] = state.nodes
		.filter((n) => n.nodeId !== input.nodeId)
		.map((n) => {
			if (input.role === "primary" && n.role === "primary") {
				return { ...n, role: "fenced_old_primary" as const };
			}
			return n;
		});

	const existing = state.nodes.find((n) => n.nodeId === input.nodeId);
	const nextEpoch =
		input.role === "primary" && state.nodes.some((n) => n.role === "primary" && n.nodeId !== input.nodeId)
			? state.fencingEpoch + 1
			: state.fencingEpoch;

	const registeredNode: WarmStandbyNodeRecord = {
		nodeId: input.nodeId,
		displayName: input.displayName,
		lanOrigin: normalizedOrigin,
		role: input.role,
		fencingEpoch: nextEpoch,
		lastHeartbeatAt: nowIso,
		lastSyncedSeqId:
			input.lastSyncedSeqId !== undefined
				? input.lastSyncedSeqId
				: input.role === "primary"
					? headSeq
					: existing?.lastSyncedSeqId ?? 0,
		lastSnapshotAt: existing?.lastSnapshotAt ?? null,
		snapshotSizeBytes: existing?.snapshotSizeBytes ?? null,
		registeredAt: existing?.registeredAt ?? nowIso,
	};

	const updatedNodes = [...nextNodes, registeredNode].map((n) =>
		n.role === "warm_standby" && nextEpoch > state.fencingEpoch
			? { ...n, fencingEpoch: nextEpoch }
			: n,
	);

	const nextState: WarmStandbyClusterPersistedState = {
		...state,
		fencingEpoch: nextEpoch,
		nodes: updatedNodes,
		updatedAt: nowIso,
	};

	await saveClusterStateInTx(tx, organizationId, nextState, actorUserId);
	await syncWorkstationProfileRoleInTx(
		tx,
		organizationId,
		input.nodeId,
		input.role === "primary" ? "server_host" : "warm_standby",
		nowDate,
	);

	return {
		node: registeredNode,
		status: evaluateWarmStandbyClusterHealth({
			organizationId,
			state: nextState,
			currentChangeLogHeadSeq: headSeq,
			nowMs,
		}),
	};
}

/**
 * Records a periodic heartbeat & replication watermark from primary or standby node.
 * Rejects stale fencing epochs with 409 FENCING_EPOCH_STALE to prevent split-brain writes.
 */
export async function recordWarmStandbyHeartbeatInTx(
	tx: TenantDb,
	organizationId: string,
	input: WarmStandbyHeartbeatRequest,
	actorUserId: string | null,
	nowMs = Date.now(),
): Promise<{
	readonly fencingEpoch: number;
	readonly status: WarmStandbyClusterStatus;
}> {
	const nowDate = new Date(nowMs);
	const nowIso = nowDate.toISOString();
	const state = await loadClusterStateInTx(tx, organizationId, { forUpdate: true, nowIso });
	const headSeq = await readChangeLogHeadSeqInTx(tx, organizationId);

	const targetIndex = state.nodes.findIndex((n) => n.nodeId === input.nodeId);
	if (targetIndex < 0) {
		throw new WarmStandbyError(
			"NODE_NOT_FOUND",
			"Узел не зарегистрирован в кластере резервирования клиники.",
			404,
		);
	}

	const targetNode = state.nodes[targetIndex];
	if (!targetNode) {
		throw new WarmStandbyError(
			"NODE_NOT_FOUND",
			"Узел не зарегистрирован в кластере резервирования клиники.",
			404,
		);
	}

	// Split-brain fencing guard: reject BOTH stale (<) AND future/unrecognized (>) epochs so epoch can never silently downgrade
	if (input.fencingEpoch !== state.fencingEpoch || targetNode.role === "fenced_old_primary") {
		throw new WarmStandbyError(
			"FENCING_EPOCH_STALE",
			`Несовпадение эпохи синхронизации (${input.fencingEpoch} !== ${state.fencingEpoch}). Узел заблокирован для предотвращения конфликта данных.`,
			409,
		);
	}

	const updatedNode: WarmStandbyNodeRecord = {
		...targetNode,
		lanOrigin: input.lanOrigin ? normalizeLanServerOrigin(input.lanOrigin) : targetNode.lanOrigin,
		fencingEpoch: state.fencingEpoch,
		lastHeartbeatAt: nowIso,
		lastSyncedSeqId: Math.max(targetNode.lastSyncedSeqId, input.lastSyncedSeqId),
		lastSnapshotAt:
			input.lastSnapshotAt !== undefined ? input.lastSnapshotAt : targetNode.lastSnapshotAt ?? null,
		snapshotSizeBytes:
			input.snapshotSizeBytes !== undefined
				? input.snapshotSizeBytes
				: targetNode.snapshotSizeBytes ?? null,
	};

	const nextNodes = state.nodes.map((node, idx) => (idx === targetIndex ? updatedNode : node));
	const nextState: WarmStandbyClusterPersistedState = {
		...state,
		nodes: nextNodes,
		updatedAt: nowIso,
	};

	await saveClusterStateInTx(tx, organizationId, nextState, actorUserId);

	return {
		fencingEpoch: nextState.fencingEpoch,
		status: evaluateWarmStandbyClusterHealth({
			organizationId,
			state: nextState,
			currentChangeLogHeadSeq: headSeq,
			nowMs,
		}),
	};
}

/**
 * Safely promotes a warm standby node to primary, incrementing `fencingEpoch` atomically
 * and fencing the old primary so it can never cause split-brain upon recovery.
 */
export async function promoteWarmStandbyInTx(
	tx: TenantDb,
	organizationId: string,
	input: WarmStandbyPromoteRequest,
	actorUserId: string | null,
	nowMs = Date.now(),
): Promise<{
	readonly newFencingEpoch: number;
	readonly promotedNode: WarmStandbyNodeRecord;
	readonly fencedPreviousPrimaryId: string | null;
	readonly standbyLagSeq: number;
	readonly failoverEvent: WarmStandbyFailoverEvent;
	readonly status: WarmStandbyClusterStatus;
}> {
	const nowDate = new Date(nowMs);
	const nowIso = nowDate.toISOString();
	const state = await loadClusterStateInTx(tx, organizationId, { forUpdate: true, nowIso });
	const headSeq = await readChangeLogHeadSeqInTx(tx, organizationId);

	if (input.expectedFencingEpoch !== state.fencingEpoch) {
		throw new WarmStandbyError(
			"FENCING_EPOCH_MISMATCH",
			`Эпоха кластера изменилась (ожидалась ${input.expectedFencingEpoch}, актуальная ${state.fencingEpoch}). Обновите состояние перед переключением.`,
			409,
		);
	}

	const standbyTarget = state.nodes.find((n) => n.nodeId === input.standbyNodeId);
	if (!standbyTarget) {
		throw new WarmStandbyError(
			"NODE_NOT_FOUND",
			"Выбранный резервный компьютер не найден в локальном кластере.",
			404,
		);
	}
	if (standbyTarget.role !== "warm_standby") {
		throw new WarmStandbyError(
			"NODE_NOT_STANDBY",
			"Переключить роль можно только с резервного компьютера в статусе ожидания.",
			409,
		);
	}

	const currentHealth = evaluateWarmStandbyClusterHealth({
		organizationId,
		state,
		currentChangeLogHeadSeq: headSeq,
		nowMs,
	});

	if (currentHealth.primaryNode?.isAlive && !input.forceEmergency) {
		throw new WarmStandbyError(
			"PRIMARY_STILL_HEALTHY",
			"Главный компьютер клиники всё ещё отвечает в сети. Используйте аварийное переключение только при подтверждённом отказе главного ПК.",
			409,
		);
	}

	const standbyLagSeq = Math.max(0, headSeq - standbyTarget.lastSyncedSeqId);
	if (standbyLagSeq > state.maxSafeLagSeq && !input.forceEmergency) {
		throw new WarmStandbyError(
			"STANDBY_LAG_EXCEEDS_SAFE_LIMIT",
			`Резервный компьютер отстаёт на ${standbyLagSeq} изменений (безопасный лимит: ${state.maxSafeLagSeq}). Подтвердите аварийное переключение явно.`,
			409,
		);
	}

	const previousPrimary = state.nodes.find((n) => n.role === "primary") ?? null;
	const newEpoch = state.fencingEpoch + 1;

	const promotedNode: WarmStandbyNodeRecord = {
		...standbyTarget,
		role: "primary",
		fencingEpoch: newEpoch,
		lastHeartbeatAt: nowIso,
	};

	const nextNodes: WarmStandbyNodeRecord[] = state.nodes.map((node) => {
		if (node.nodeId === standbyTarget.nodeId) {
			return promotedNode;
		}
		if (node.role === "primary") {
			return {
				...node,
				role: "fenced_old_primary",
			};
		}
		if (node.role === "warm_standby") {
			return {
				...node,
				fencingEpoch: newEpoch,
			};
		}
		return node;
	});

	const failoverEvent: WarmStandbyFailoverEvent = {
		at: nowIso,
		fromPrimaryNodeId: previousPrimary?.nodeId ?? null,
		toPrimaryNodeId: promotedNode.nodeId,
		previousEpoch: state.fencingEpoch,
		newEpoch,
		reason: input.reason,
		actorUserId,
		forceEmergency: input.forceEmergency,
	};

	const nextHistory = [...state.failoverHistory, failoverEvent].slice(
		-MAX_FAILOVER_HISTORY_ENTRIES,
	);

	const nextState: WarmStandbyClusterPersistedState = {
		...state,
		fencingEpoch: newEpoch,
		nodes: nextNodes,
		failoverHistory: nextHistory,
		updatedAt: nowIso,
	};

	await saveClusterStateInTx(tx, organizationId, nextState, actorUserId);
	await syncWorkstationProfileRoleInTx(tx, organizationId, promotedNode.nodeId, "server_host", nowDate);
	if (previousPrimary) {
		await syncWorkstationProfileRoleInTx(
			tx,
			organizationId,
			previousPrimary.nodeId,
			"client_workstation",
			nowDate,
		);
	}

	return {
		newFencingEpoch: newEpoch,
		promotedNode,
		fencedPreviousPrimaryId: previousPrimary?.nodeId ?? null,
		standbyLagSeq,
		failoverEvent,
		status: evaluateWarmStandbyClusterHealth({
			organizationId,
			state: nextState,
			currentChangeLogHeadSeq: headSeq,
			nowMs,
		}),
	};
}
