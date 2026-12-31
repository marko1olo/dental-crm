import { z } from "zod";

export const warmStandbyNodeRoleSchema = z.enum([
	"primary",
	"warm_standby",
	"fenced_old_primary",
]);

export type WarmStandbyNodeRole = z.infer<typeof warmStandbyNodeRoleSchema>;

export const warmStandbyHealthStatusSchema = z.enum([
	"unconfigured",
	"healthy",
	"lagging",
	"primary_unreachable",
	"promoted",
]);

export type WarmStandbyHealthStatus = z.infer<typeof warmStandbyHealthStatusSchema>;

export const warmStandbyNodeRecordSchema = z
	.object({
		nodeId: z.string().trim().min(2).max(128),
		displayName: z.string().trim().min(1).max(120),
		lanOrigin: z.string().trim().min(1).max(255),
		role: warmStandbyNodeRoleSchema,
		fencingEpoch: z.number().int().nonnegative(),
		lastHeartbeatAt: z.string().min(1),
		lastSyncedSeqId: z.number().int().nonnegative(),
		lastMediaVaultMtimeMs: z.number().int().nonnegative().optional(),
		lastSnapshotAt: z.string().nullable().optional(),
		snapshotSizeBytes: z.number().int().nonnegative().nullable().optional(),
		registeredAt: z.string().min(1),
	})
	.strict();

export type WarmStandbyNodeRecord = z.infer<typeof warmStandbyNodeRecordSchema>;

export const warmStandbyFailoverEventSchema = z
	.object({
		at: z.string().min(1),
		fromPrimaryNodeId: z.string().nullable(),
		toPrimaryNodeId: z.string().min(1),
		previousEpoch: z.number().int().nonnegative(),
		newEpoch: z.number().int().positive(),
		reason: z.string().min(1).max(300),
		actorUserId: z.string().nullable(),
		forceEmergency: z.boolean(),
	})
	.strict();

export type WarmStandbyFailoverEvent = z.infer<typeof warmStandbyFailoverEventSchema>;

export const warmStandbyClusterPersistedStateSchema = z
	.object({
		version: z.literal(1),
		fencingEpoch: z.number().int().positive(),
		heartbeatTimeoutSeconds: z.number().int().min(10).max(300).default(30),
		maxSafeLagSeq: z.number().int().min(1).max(100000).default(250),
		nodes: z.array(warmStandbyNodeRecordSchema),
		failoverHistory: z.array(warmStandbyFailoverEventSchema).default([]),
		updatedAt: z.string().min(1),
	})
	.strict();

export type WarmStandbyClusterPersistedState = z.infer<
	typeof warmStandbyClusterPersistedStateSchema
>;

export interface WarmStandbyNodeView extends WarmStandbyNodeRecord {
	readonly secondsSinceHeartbeat: number;
	readonly isAlive: boolean;
	readonly replicationLagSeq: number;
}

export interface WarmStandbyClusterStatus {
	readonly organizationId: string;
	readonly fencingEpoch: number;
	readonly heartbeatTimeoutSeconds: number;
	readonly currentChangeLogHeadSeq: number;
	readonly primaryNode: WarmStandbyNodeView | null;
	readonly standbyNodes: readonly WarmStandbyNodeView[];
	readonly fencedNodes: readonly WarmStandbyNodeView[];
	readonly healthStatus: WarmStandbyHealthStatus;
	readonly canPromote: boolean;
	readonly promoteBlockReason: string | null;
	readonly lastFailover: WarmStandbyFailoverEvent | null;
	readonly evaluatedAt: string;
}

export const warmStandbyRegisterRequestSchema = z
	.object({
		nodeId: z.string().trim().min(2).max(128),
		displayName: z.string().trim().min(1).max(120),
		lanOrigin: z.string().trim().min(1).max(255),
		role: z.enum(["primary", "warm_standby"]),
		expectedFencingEpoch: z.number().int().positive().optional(),
		lastSyncedSeqId: z.number().int().nonnegative().optional(),
	})
	.strict();

export type WarmStandbyRegisterRequest = z.infer<typeof warmStandbyRegisterRequestSchema>;

export const warmStandbyHeartbeatRequestSchema = z
	.object({
		nodeId: z.string().trim().min(2).max(128),
		fencingEpoch: z.number().int().positive(),
		lastSyncedSeqId: z.number().int().nonnegative(),
		lastMediaVaultMtimeMs: z.number().int().nonnegative().optional(),
		lanOrigin: z.string().trim().min(1).max(255).optional(),
		lastSnapshotAt: z.string().datetime().nullable().optional(),
		snapshotSizeBytes: z.number().int().nonnegative().nullable().optional(),
	})
	.strict();

export type WarmStandbyHeartbeatRequest = z.infer<typeof warmStandbyHeartbeatRequestSchema>;

export const warmStandbyPromoteRequestSchema = z
	.object({
		standbyNodeId: z.string().trim().min(2).max(128),
		expectedFencingEpoch: z.number().int().positive(),
		reason: z.string().trim().min(3).max(300),
		forceEmergency: z.boolean().default(false),
	})
	.strict();

export type WarmStandbyPromoteRequest = z.infer<typeof warmStandbyPromoteRequestSchema>;

export const DEFAULT_WARM_STANDBY_HEARTBEAT_TIMEOUT_SECONDS = 30;
export const DEFAULT_WARM_STANDBY_MAX_SAFE_LAG_SEQ = 250;

export function evaluateWarmStandbyClusterHealth(params: {
	readonly organizationId: string;
	readonly state: WarmStandbyClusterPersistedState;
	readonly currentChangeLogHeadSeq: number;
	readonly nowMs?: number | undefined;
}): WarmStandbyClusterStatus {
	const nowMs = params.nowMs ?? Date.now();
	const timeoutSec = params.state.heartbeatTimeoutSeconds;
	const maxSafeLagSeq = params.state.maxSafeLagSeq;
	const headSeq = Math.max(0, Math.trunc(params.currentChangeLogHeadSeq));

	const toView = (node: WarmStandbyNodeRecord): WarmStandbyNodeView => {
		const hbMs = Date.parse(node.lastHeartbeatAt);
		const deltaSec = Number.isFinite(hbMs)
			? Math.max(0, Math.floor((nowMs - hbMs) / 1000))
			: timeoutSec + 1;
		const isLegacyTimestampSeq =
			node.lastSyncedSeqId >= 1_000_000_000_000 && headSeq < 1_000_000_000_000;
		return {
			...node,
			secondsSinceHeartbeat: deltaSec,
			isAlive: deltaSec <= timeoutSec && node.fencingEpoch === params.state.fencingEpoch,
			replicationLagSeq: isLegacyTimestampSeq
				? headSeq
				: Math.max(0, headSeq - node.lastSyncedSeqId),
		};
	};

	const views = params.state.nodes.map(toView);
	const primaryNode = views.find((n) => n.role === "primary") ?? null;
	const standbyNodes = views.filter((n) => n.role === "warm_standby");
	const fencedNodes = views.filter((n) => n.role === "fenced_old_primary");
	const lastFailover =
		params.state.failoverHistory.length > 0
			? params.state.failoverHistory[params.state.failoverHistory.length - 1] ?? null
			: null;

	if (!primaryNode && standbyNodes.length === 0) {
		return {
			organizationId: params.organizationId,
			fencingEpoch: params.state.fencingEpoch,
			heartbeatTimeoutSeconds: timeoutSec,
			currentChangeLogHeadSeq: headSeq,
			primaryNode: null,
			standbyNodes: [],
			fencedNodes,
			healthStatus: "unconfigured",
			canPromote: false,
			promoteBlockReason: "Резервный компьютер в локальной сети ещё не подключён.",
			lastFailover,
			evaluatedAt: new Date(nowMs).toISOString(),
		};
	}

	const hasAliveStandby = standbyNodes.some((n) => n.isAlive);
	const primaryAlive = primaryNode ? primaryNode.isAlive : false;
	const maxStandbyLag = standbyNodes.reduce(
		(acc, item) => Math.max(acc, item.replicationLagSeq),
		0,
	);

	let healthStatus: WarmStandbyHealthStatus = "healthy";
	if (!primaryAlive) {
		healthStatus = "primary_unreachable";
	} else if (standbyNodes.length === 0) {
		healthStatus = "unconfigured";
	} else if (!hasAliveStandby || maxStandbyLag > maxSafeLagSeq) {
		healthStatus = "lagging";
	} else if (lastFailover && nowMs - Date.parse(lastFailover.at) < 5 * 60 * 1000) {
		healthStatus = "promoted";
	}

	let canPromote = false;
	let promoteBlockReason: string | null = null;
	if (standbyNodes.length === 0) {
		promoteBlockReason = "Нет зарегистрированного резервного компьютера для переключения.";
	} else if (primaryAlive) {
		promoteBlockReason =
			"Главный компьютер клиники в сети. Штатное переключение доступно при потере связи или в аварийном режиме.";
	} else {
		canPromote = true;
	}

	return {
		organizationId: params.organizationId,
		fencingEpoch: params.state.fencingEpoch,
		heartbeatTimeoutSeconds: timeoutSec,
		currentChangeLogHeadSeq: headSeq,
		primaryNode,
		standbyNodes,
		fencedNodes,
		healthStatus,
		canPromote,
		promoteBlockReason,
		lastFailover,
		evaluatedAt: new Date(nowMs).toISOString(),
	};
}
