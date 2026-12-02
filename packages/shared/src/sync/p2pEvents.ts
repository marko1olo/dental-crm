/**
 * p2pEvents.ts — Consolidated LAN Discovery, Mesh Sync Exchange & P2P Clinical Events (SYNC-4/SYNC-5).
 *
 * Replaces duplicate vector-clock and mesh silos with one SSOT delegating to `crdt.ts` + `hashing.ts`.
 */

import { kopecksToRubles, rublesToKopecks } from "../money.js";
import { incrementVectorClock, mergeVectorClocks } from "./crdt.js";
import { computePayloadHash, generateUuidV7 } from "./hashing.js";
import {
	type LanAssistantCitoEvent,
	type LanChairStatus,
	type LanChairStatusEvent,
	type LanCitoCallReason,
	type LanCitoUrgency,
	type LanDiscoveryBeacon,
	type LanInvoiceTransferEvent,
	type LanInvoiceTransferItem,
	type LanMeshNode,
	type LanNodeRole,
	type LanP2PEventType,
	type LanP2PMessage,
	type MeshSyncExchangeRequest,
	type MeshSyncExchangeResponse,
	type SyncMutationEnvelope,
	type SyncMutationResult,
	type SyncTierMode,
	type VectorClock,
	lanAssistantCitoEventSchema,
	lanChairStatusEventSchema,
	lanInvoiceTransferEventSchema,
	lanP2PMessageSchema,
} from "./types.js";

export function determineSyncTierMode(options: {
	hasCloudInternet: boolean;
	hasLanMicroserver: boolean;
	hasLocalMeshPeers: boolean;
}): SyncTierMode {
	if (options.hasCloudInternet) return "cloud_postgresql";
	if (options.hasLanMicroserver || options.hasLocalMeshPeers) return "lan_local_mesh";
	return "autonomous_offline";
}

export function createLanDiscoveryBeacon(
	node: LanMeshNode,
	tier: SyncTierMode = "lan_local_mesh",
): LanDiscoveryBeacon {
	const timestamp = new Date().toISOString();
	const signature = computePayloadHash(
		`${node.nodeId}:${node.role}:${node.baseUrl}:${timestamp}`,
	);
	return {
		protocolVersion: "1.0.0",
		serverName: node.name,
		serverId: node.nodeId,
		role: node.role,
		baseUrl: node.baseUrl,
		apiPort: node.port,
		lanAddresses: node.ipAddresses,
		timestamp,
		organizationId: node.organizationId,
		activeSyncTier: tier,
		signature,
	};
}

export function processMeshSyncExchange(
	localMutations: SyncMutationEnvelope[],
	request: MeshSyncExchangeRequest,
	localVectorClock: VectorClock,
	localNodeId: string,
): MeshSyncExchangeResponse {
	const responderTime = new Date().toISOString();
	const localMutationMap = new Map(localMutations.map((m) => [m.mutationId, m]));
	const localIdempotencyMap = new Map(localMutations.map((m) => [m.idempotencyKey, m]));

	let applied = 0;
	let merged = 0;
	let duplicates = 0;
	const results: SyncMutationResult[] = [];
	const returnMutations: SyncMutationEnvelope[] = [];
	let currentClock = mergeVectorClocks(localVectorClock, request.senderVectorClock);

	for (const incomingMut of request.mutations) {
		const existing =
			localMutationMap.get(incomingMut.mutationId) ||
			localIdempotencyMap.get(incomingMut.idempotencyKey);

		if (!existing) {
			applied += 1;
			currentClock = incrementVectorClock(currentClock, localNodeId);
			results.push({
				mutationId: incomingMut.mutationId,
				idempotencyKey: incomingMut.idempotencyKey,
				status: "applied",
				entityKind: incomingMut.entityKind,
				entityId: incomingMut.entityId,
				appliedAt: responderTime,
			});
		} else if (existing.payloadHash === incomingMut.payloadHash) {
			duplicates += 1;
			results.push({
				mutationId: incomingMut.mutationId,
				idempotencyKey: incomingMut.idempotencyKey,
				status: "duplicate",
				entityKind: incomingMut.entityKind,
				entityId: incomingMut.entityId,
				appliedAt: responderTime,
			});
		} else {
			merged += 1;
			currentClock = incrementVectorClock(currentClock, localNodeId);
			results.push({
				mutationId: incomingMut.mutationId,
				idempotencyKey: incomingMut.idempotencyKey,
				status: "merged",
				entityKind: incomingMut.entityKind,
				entityId: incomingMut.entityId,
				appliedAt: responderTime,
			});
		}
	}

	for (const localMut of localMutations) {
		if (!request.mutations.some((m) => m.mutationId === localMut.mutationId)) {
			returnMutations.push(localMut);
		}
	}

	return {
		exchangeId: request.exchangeId,
		responderNodeId: localNodeId,
		responderVectorClock: currentClock,
		processedMutationsCount: request.mutations.length,
		appliedMutationsCount: applied,
		mergedMutationsCount: merged,
		duplicateMutationsCount: duplicates,
		returnMutations,
		results,
		responderTime,
	};
}

export function createChairStatusEvent(params: {
	cabinetNumber: string | number;
	chairId: string;
	status: LanChairStatus;
	patientId?: string;
	patientName?: string;
	doctorId?: string;
	doctorName?: string;
	note?: string;
	updatedAt?: string;
}): LanChairStatusEvent {
	return lanChairStatusEventSchema.parse({
		cabinetNumber: params.cabinetNumber,
		chairId: params.chairId,
		status: params.status,
		patientId: params.patientId,
		patientName: params.patientName,
		doctorId: params.doctorId,
		doctorName: params.doctorName,
		note: params.note,
		updatedAt: params.updatedAt || new Date().toISOString(),
	});
}

export function createAssistantCitoEvent(params: {
	cabinetNumber: string | number;
	doctorId: string;
	doctorName: string;
	urgency?: LanCitoUrgency;
	reason?: LanCitoCallReason;
	customMessage?: string;
	callId?: string;
	calledAt?: string;
}): LanAssistantCitoEvent {
	return lanAssistantCitoEventSchema.parse({
		callId: params.callId || `cito-${generateUuidV7().slice(0, 18)}`,
		cabinetNumber: params.cabinetNumber,
		doctorId: params.doctorId,
		doctorName: params.doctorName,
		urgency: params.urgency || "cito_emergency",
		reason: params.reason || "anesthesia_aid",
		customMessage: params.customMessage,
		calledAt: params.calledAt || new Date().toISOString(),
		status: "pending",
	});
}

export function createInvoiceTransferEvent(params: {
	cabinetNumber: string | number;
	doctorId: string;
	doctorName: string;
	patientId: string;
	patientName: string;
	items: LanInvoiceTransferItem[];
	totalAmountRub?: number;
	totalAmountKopecks?: number;
	comments?: string;
	transferId?: string;
	transferredAt?: string;
}): LanInvoiceTransferEvent {
	let calculatedKopecks = params.totalAmountKopecks;
	let calculatedRub = params.totalAmountRub;

	if (calculatedKopecks === undefined || calculatedRub === undefined) {
		let sumKop = 0;
		for (const item of params.items) {
			const itemKop =
				item.priceKopecks !== undefined ? item.priceKopecks : rublesToKopecks(item.priceRub);
			const qty = item.quantity || 1;
			const discountKop = item.discountRub ? rublesToKopecks(item.discountRub) : 0;
			sumKop += Math.max(0, itemKop * qty - discountKop);
		}
		calculatedKopecks = sumKop;
		calculatedRub = kopecksToRubles(sumKop);
	}

	return lanInvoiceTransferEventSchema.parse({
		transferId: params.transferId || `inv-tx-${generateUuidV7().slice(0, 18)}`,
		cabinetNumber: params.cabinetNumber,
		doctorId: params.doctorId,
		doctorName: params.doctorName,
		patientId: params.patientId,
		patientName: params.patientName,
		items: params.items,
		totalAmountRub: calculatedRub,
		totalAmountKopecks: calculatedKopecks,
		comments: params.comments,
		transferredAt: params.transferredAt || new Date().toISOString(),
		status: "waiting_payment",
	});
}

export function createLanP2PMessage<TPayload extends Record<string, unknown>>(params: {
	eventType: LanP2PEventType;
	senderNodeId: string;
	senderRole: LanNodeRole;
	senderName: string;
	organizationId: string;
	branchId?: string | undefined;
	payload: TPayload;
	vectorClock?: VectorClock | undefined;
	messageId?: string | undefined;
	sentAt?: string | undefined;
}): LanP2PMessage<TPayload> {
	const messageId = params.messageId || `p2p-${generateUuidV7()}`;
	const sentAt = params.sentAt || new Date().toISOString();
	const signature = computePayloadHash({
		messageId,
		eventType: params.eventType,
		senderNodeId: params.senderNodeId,
		organizationId: params.organizationId,
		branchId: params.branchId,
		payload: params.payload,
		sentAt,
	});

	const parsed = lanP2PMessageSchema.parse({
		messageId,
		eventType: params.eventType,
		senderNodeId: params.senderNodeId,
		senderRole: params.senderRole,
		senderName: params.senderName,
		organizationId: params.organizationId,
		branchId: params.branchId,
		sentAt,
		payload: params.payload,
		vectorClock: params.vectorClock,
		signature,
	});
	return {
		...parsed,
		payload: params.payload,
	};
}

export function validateLanP2PMessage(
	raw: unknown,
	options?: { requireSignature?: boolean },
): {
	valid: boolean;
	error?: string;
	message?: LanP2PMessage;
} {
	const parsed = lanP2PMessageSchema.safeParse(raw);
	if (!parsed.success) {
		return { valid: false, error: parsed.error.message };
	}

	const msg = parsed.data;
	if (!msg.payload || typeof msg.payload !== "object" || Array.isArray(msg.payload)) {
		return { valid: false, error: "Invalid payload: must be a JSON object" };
	}

	const requireSig = options?.requireSignature ?? false;
	if (
		requireSig &&
		(!msg.signature || typeof msg.signature !== "string" || !/^[0-9a-f]{64}$/i.test(msg.signature))
	) {
		return { valid: false, error: "Missing or invalid SHA-256 signature on LAN P2P message" };
	}

	if (msg.signature) {
		if (!/^[0-9a-f]{64}$/i.test(msg.signature)) {
			return { valid: false, error: "Malformed SHA-256 signature format" };
		}
		const expectedSignature = computePayloadHash({
			messageId: msg.messageId,
			eventType: msg.eventType,
			senderNodeId: msg.senderNodeId,
			organizationId: msg.organizationId,
			branchId: msg.branchId,
			payload: msg.payload,
			sentAt: msg.sentAt,
		});
		if (msg.signature !== expectedSignature) {
			return { valid: false, error: "Invalid P2P message SHA-256 signature mismatch" };
		}
	}

	return { valid: true, message: msg };
}
