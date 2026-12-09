import { z } from "zod";
import {
	generateUuidV7,
	warmStandbyHealthStatusSchema,
	warmStandbyNodeRoleSchema,
	type BranchOfflineLeaseRefreshRequest,
	type BranchOfflineLeaseRevokeRequest,
	type WarmStandbyPromoteRequest,
	type WarmStandbyRegisterRequest,
} from "@dental/shared";
import { parseJsonEnvelope } from "../../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../../lib/denteRequestHeaders";

export const branchLeaseItemSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	clinicId: z.string(),
	deviceId: z.string(),
	legalInn: z.string(),
	leaseEpoch: z.number(),
	status: z.string(),
	maxOfflineReceipts: z.number(),
	issuedAt: z.string(),
	expiresAt: z.string(),
	revokedAt: z.string().nullable().optional(),
	settledAt: z.string().nullable().optional(),
	revocationReason: z.string().nullable().optional(),
});

export type BranchLeaseItemDto = z.infer<typeof branchLeaseItemSchema>;

export const branchEscrowReserveItemSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	leaseId: z.string(),
	clinicId: z.string(),
	walletSourceType: z.string(),
	walletId: z.string(),
	sourceLegalInn: z.string(),
	offlineSpendReserveKopecks: z.number(),
	spentOfflineKopecks: z.number(),
	status: z.string(),
});

export type BranchEscrowReserveItemDto = z.infer<typeof branchEscrowReserveItemSchema>;

export const activeBranchLeasesPayloadSchema = z.object({
	ok: z.literal(true),
	leases: z.array(branchLeaseItemSchema),
	reserves: z.array(branchEscrowReserveItemSchema),
});

export type ActiveBranchLeasesPayload = z.infer<typeof activeBranchLeasesPayloadSchema>;

const refreshBranchLeasePayloadSchema = z.object({
	ok: z.literal(true),
	lease: branchLeaseItemSchema,
	reserves: z.array(branchEscrowReserveItemSchema),
});

const revokeBranchLeasePayloadSchema = z.object({
	ok: z.literal(true),
	lease: branchLeaseItemSchema,
	releasedReserves: z.array(branchEscrowReserveItemSchema),
});

const warmStandbyNodeViewDtoSchema = z.object({
	nodeId: z.string(),
	displayName: z.string(),
	lanOrigin: z.string(),
	role: warmStandbyNodeRoleSchema,
	fencingEpoch: z.number(),
	lastHeartbeatAt: z.string(),
	lastSyncedSeqId: z.number(),
	lastSnapshotAt: z.string().nullable().optional(),
	snapshotSizeBytes: z.number().nullable().optional(),
	registeredAt: z.string(),
	secondsSinceHeartbeat: z.number(),
	isAlive: z.boolean(),
	replicationLagSeq: z.number(),
});

const warmStandbyFailoverDtoSchema = z.object({
	at: z.string(),
	fromPrimaryNodeId: z.string().nullable(),
	toPrimaryNodeId: z.string(),
	previousEpoch: z.number(),
	newEpoch: z.number(),
	reason: z.string(),
	actorUserId: z.string().nullable(),
	forceEmergency: z.boolean(),
});

export const warmStandbyClusterStatusDtoSchema = z.object({
	organizationId: z.string(),
	fencingEpoch: z.number(),
	heartbeatTimeoutSeconds: z.number(),
	currentChangeLogHeadSeq: z.number(),
	primaryNode: warmStandbyNodeViewDtoSchema.nullable(),
	standbyNodes: z.array(warmStandbyNodeViewDtoSchema),
	fencedNodes: z.array(warmStandbyNodeViewDtoSchema),
	healthStatus: warmStandbyHealthStatusSchema,
	canPromote: z.boolean(),
	promoteBlockReason: z.string().nullable(),
	lastFailover: warmStandbyFailoverDtoSchema.nullable(),
	evaluatedAt: z.string(),
});

export type WarmStandbyClusterStatusDto = z.infer<typeof warmStandbyClusterStatusDtoSchema>;

const warmStandbyStatusResponseSchema = z.object({
	ok: z.literal(true),
	status: warmStandbyClusterStatusDtoSchema,
});

const warmStandbyPromoteResponseSchema = z.object({
	ok: z.literal(true),
	newFencingEpoch: z.number(),
	status: warmStandbyClusterStatusDtoSchema,
});

export async function fetchActiveBranchOfflineLeases(params?: {
	readonly clinicId?: string | undefined;
}): Promise<ActiveBranchLeasesPayload> {
	const search = new URLSearchParams();
	if (params?.clinicId) {
		search.set("clinicId", params.clinicId);
	}
	const qs = search.toString();
	const url = qs ? `/api/sync/branch-lease/active?${qs}` : "/api/sync/branch-lease/active";
	const res = await fetch(url, {
		method: "GET",
		headers: denteClinicalReadHeaders(),
	});
	return parseJsonEnvelope(
		res,
		activeBranchLeasesPayloadSchema,
		"Не удалось загрузить состояние автономного резерва филиала",
	);
}

export async function refreshBranchOfflineLease(
	input: BranchOfflineLeaseRefreshRequest,
): Promise<{
	readonly lease: BranchLeaseItemDto;
	readonly reserves: readonly BranchEscrowReserveItemDto[];
}> {
	const res = await fetch("/api/sync/branch-lease/refresh", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		refreshBranchLeasePayloadSchema,
		"Не удалось продлить автономный допуск филиала",
	);
	return { lease: parsed.lease, reserves: parsed.reserves };
}

export async function revokeBranchOfflineLease(
	input: BranchOfflineLeaseRevokeRequest,
): Promise<BranchLeaseItemDto> {
	const res = await fetch("/api/sync/branch-lease/revoke", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		revokeBranchLeasePayloadSchema,
		"Не удалось отозвать автономный допуск филиала",
	);
	return parsed.lease;
}

export async function fetchWarmStandbyClusterStatus(): Promise<WarmStandbyClusterStatusDto> {
	const res = await fetch("/api/network/lan-standby/status", {
		method: "GET",
		headers: denteClinicalReadHeaders(),
	});
	const parsed = await parseJsonEnvelope(
		res,
		warmStandbyStatusResponseSchema,
		"Не удалось загрузить состояние резервного компьютера клиники",
	);
	return parsed.status;
}

export async function registerWarmStandbyWorkstation(
	input: WarmStandbyRegisterRequest,
): Promise<WarmStandbyClusterStatusDto> {
	const res = await fetch("/api/network/lan-standby/register", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		warmStandbyStatusResponseSchema,
		"Не удалось зарегистрировать резервный компьютер клиники",
	);
	return parsed.status;
}

export async function promoteWarmStandbyWorkstation(
	input: WarmStandbyPromoteRequest,
): Promise<WarmStandbyClusterStatusDto> {
	const res = await fetch("/api/network/lan-standby/promote", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		warmStandbyPromoteResponseSchema,
		"Не удалось переключить работу на резервный компьютер",
	);
	return parsed.status;
}
