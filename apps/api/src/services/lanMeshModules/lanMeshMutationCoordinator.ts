import * as crypto from "node:crypto";
import type {
	LanMeshPeerSummary,
	LanMeshRole,
	LanMeshTopologyManager,
	QueuedMeshMutation,
	VectorClockEngine,
} from "@dental/shared";
import { SyncGatewayService } from "../sync/syncGatewayService.js";
import type {
	LanMeshLogger,
	LanMeshSubmitMutationParams,
	LanMeshSubmitMutationResult,
} from "./lanMesh.types.js";
import {
	buildInternalAuthHeaders,
	buildSyncMutationEnvelope,
} from "./lanMeshEnvelope.pure.js";
import { postMasterMutationsBatch } from "./lanMeshTransport.js";

async function sendMutationToMaster(
	clinicId: string,
	nodeId: string,
	master: LanMeshPeerSummary,
	mutation: QueuedMeshMutation,
): Promise<boolean> {
	const bodyBytes = Buffer.from(JSON.stringify({ mutations: [mutation] }), "utf8");
	return postMasterMutationsBatch({
		masterIp: master.ip,
		masterPort: master.port,
		bodyBytes,
		headers: buildInternalAuthHeaders(clinicId, nodeId, {
			"Content-Type": "application/json",
			"Content-Length": bodyBytes.length,
		}),
		timeoutMs: 1000,
	});
}

export async function submitMeshMutation(ctx: {
	clinicId: string;
	nodeId: string;
	role: LanMeshRole;
	topologyManager: LanMeshTopologyManager;
	vectorClockEngine: VectorClockEngine;
	logger?: LanMeshLogger | undefined;
	params: LanMeshSubmitMutationParams;
}): Promise<LanMeshSubmitMutationResult> {
	const { clinicId, nodeId, role, topologyManager, vectorClockEngine, logger, params } = ctx;
	const mutationId = `mut-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
	const idempotencyKey = params.idempotencyKey || `idem-${mutationId}`;

	const mutation: QueuedMeshMutation = {
		id: mutationId,
		entityKind: params.entityKind,
		entityId: params.entityId,
		action: params.action,
		payload: params.payload,
		timestamp: Date.now(),
		attempts: 0,
		idempotencyKey,
		originNodeId: nodeId,
	};

	// 1. Strictly single-master PostgreSQL write invariant: ONLY the true Primary PG Master
	//    persists directly to PG. Satellites (even during LAN election) enter Survivable
	//    Offline Read/Draft Mode and buffer to the outbox queue instead of split-brain PG writes.
	if (role === "master") {
		vectorClockEngine.incrementVector(params.entityKind, params.entityId, nodeId);
		const envelope = buildSyncMutationEnvelope(nodeId, mutation);
		try {
			const syncOptions = logger
				? {
						logger: {
							info: (...args: unknown[]) => logger.info(...args),
							warn: (...args: unknown[]) =>
								logger.warn ? logger.warn(...args) : logger.info(...args),
							error: (...args: unknown[]) => logger.error(...args),
						},
					}
				: undefined;
			const pushResult = await SyncGatewayService.processPushBatch(
				clinicId,
				{
					syncBatchId: `mesh-local-${Date.now()}`,
					clientId: nodeId,
					mutations: [envelope],
					sentAt: new Date().toISOString(),
				},
				undefined,
				syncOptions,
			);
			if (pushResult.rejectedCount === 0) {
				return {
					applied: true,
					queuedOffline: false,
					mode: "direct_master",
					mutationId,
				};
			}
		} catch (err) {
			logger?.warn?.(
				`[LanMeshService] Master persistence failed, queuing mutation '${mutationId}' for retry: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		topologyManager.getMutationQueue().enqueue(mutation);
		return {
			applied: false,
			queuedOffline: true,
			mode: "offline_queued",
			mutationId,
			reason: "Master database persistence failed; queued for durable retry.",
		};
	}

	if (topologyManager.isTemporaryMasterActive()) {
		vectorClockEngine.incrementVector(params.entityKind, params.entityId, nodeId);
		topologyManager.getMutationQueue().enqueue(mutation);
		return {
			applied: false,
			queuedOffline: true,
			mode: "offline_queued",
			mutationId,
			reason:
				"Primary Master offline; operating in Survivable Offline Read/Draft Mode (no split-brain PG writes).",
		};
	}

	// 2. Track local version vector on satellite workstation
	vectorClockEngine.incrementVector(params.entityKind, params.entityId, nodeId);

	// 3. Check Master reachability & schema compatibility
	const masterNode = topologyManager.getMasterNode();
	const badge = topologyManager.getStatusBadge();

	if (badge.syncMode === "sync_deferred" || badge.syncMode === "read_only") {
		topologyManager.getMutationQueue().enqueue(mutation);
		return {
			applied: false,
			queuedOffline: true,
			mode: "sync_deferred",
			mutationId,
			reason: badge.warningBadge?.message || "Schema incompatible, mutation deferred.",
		};
	}

	if (!masterNode || masterNode.nodeId === nodeId) {
		topologyManager.getMutationQueue().enqueue(mutation);
		return {
			applied: false,
			queuedOffline: true,
			mode: "offline_queued",
			mutationId,
			reason: "Master node currently offline. Mutation queued for background sync.",
		};
	}

	// 4. Stream mutation to Master
	const streamSuccess = await sendMutationToMaster(clinicId, nodeId, masterNode, mutation);
	if (streamSuccess) {
		return {
			applied: true,
			queuedOffline: false,
			mode: "streamed_to_master",
			mutationId,
		};
	}

	topologyManager.getMutationQueue().enqueue(mutation);
	return {
		applied: false,
		queuedOffline: true,
		mode: "offline_queued",
		mutationId,
		reason: "Master connection failed during stream. Buffered in offline queue.",
	};
}

const inFlightFlushes = new WeakSet<LanMeshTopologyManager>();

export async function flushMeshOfflineQueue(ctx: {
	clinicId: string;
	nodeId: string;
	topologyManager: LanMeshTopologyManager;
	logger?: LanMeshLogger | undefined;
}): Promise<number> {
	const { clinicId, nodeId, topologyManager, logger } = ctx;
	if (inFlightFlushes.has(topologyManager)) return 0;
	const queue = topologyManager.getMutationQueue();
	if (queue.size() === 0) return 0;

	const master = topologyManager.getMasterNode();
	if (!master || master.nodeId === nodeId) return 0;

	const badge = topologyManager.getStatusBadge();
	if (badge.syncMode === "sync_deferred" || badge.syncMode === "read_only") {
		return 0;
	}

	const batch = queue.peekBatch(25);
	if (batch.length === 0) return 0;

	inFlightFlushes.add(topologyManager);
	try {
		const bodyBytes = Buffer.from(JSON.stringify({ mutations: batch }), "utf8");
		const success = await postMasterMutationsBatch({
			masterIp: master.ip,
			masterPort: master.port,
			bodyBytes,
			headers: buildInternalAuthHeaders(clinicId, nodeId, {
				"Content-Type": "application/json",
				"Content-Length": bodyBytes.length,
			}),
			timeoutMs: 2000,
		});

		if (success) {
			const syncedKeys = batch.map((m) => m.idempotencyKey);
			const removed = queue.acknowledge(syncedKeys);
			logger?.info?.(
				`[LanMeshService] Flushed ${removed} offline mutations to Master '${master.nodeId}'`,
			);
			return removed;
		}

		queue.recordFailure(batch.map((m) => m.idempotencyKey));
		return 0;
	} finally {
		inFlightFlushes.delete(topologyManager);
	}
}
