import type {
	LanMeshHandshakePayload,
	LanMeshRole,
	MeshMutationAction,
	SchemaCompatibilityResult,
	VectorClockEngine,
} from "@dental/shared";

export interface LanMeshLogger {
	info: (...args: unknown[]) => void;
	error: (...args: unknown[]) => void;
	warn?: (...args: unknown[]) => void;
	debug?: (...args: unknown[]) => void;
}

export interface LanMeshServiceConfig {
	readonly nodeId?: string | undefined;
	readonly clinicId?: string | undefined;
	readonly role?: LanMeshRole | undefined;
	readonly appVersion?: string | undefined;
	readonly schemaVersion?: number | string | undefined;
	readonly apiPort?: number | undefined;
	readonly udpPort?: number | undefined;
	readonly beaconIntervalMs?: number | undefined;
	readonly pruneIntervalMs?: number | undefined;
	readonly probeOnStart?: boolean | undefined;
	readonly leaseSecret?: string | undefined;
	readonly enableLeaseFailover?: boolean | undefined;
	readonly leaseHeartbeatIntervalMs?: number | undefined;
	readonly leaseFailoverCheckIntervalMs?: number | undefined;
	readonly ringBufferCapacity?: number | undefined;
	readonly vectorClockEngine?: VectorClockEngine | undefined;
	readonly logger?: LanMeshLogger | undefined;
}

export interface LanMeshSubmitMutationParams {
	entityKind: string;
	entityId: string;
	action: MeshMutationAction;
	payload: Record<string, unknown>;
	idempotencyKey?: string | undefined;
}

export interface LanMeshSubmitMutationResult {
	applied: boolean;
	queuedOffline: boolean;
	mode:
		| "direct_master"
		| "streamed_to_master"
		| "offline_queued"
		| "sync_deferred"
		| "temporary_master_active";
	mutationId: string;
	reason?: string | undefined;
}

export interface LanMeshLeaseHealthResult {
	masterAlive: boolean;
	failoverTriggered: boolean;
	electedMasterId: string | null;
	isLocalElected: boolean;
}

export interface LanMeshIncomingHandshakeResult {
	ok: boolean;
	compatibility: SchemaCompatibilityResult;
	handshake: LanMeshHandshakePayload;
}
