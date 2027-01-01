import {
	getAdjustedNowIso,
	getAdjustedNowMs,
} from "@dental/shared/sync/crdt";
import {
	computePayloadHash,
	createCompositeIdempotencyKey,
} from "@dental/shared/sync/hashing";
import {
	DENTE_OUTBOX_CLIENT_APP_VERSION,
	getCurrentOutboxSchemaVersion,
} from "@dental/shared/sync/outboxEnvelope";
import { generateMutationUuid } from "./idbQueueSchema";
import type { EnqueueMutationInput, OfflineMutation } from "./types";

export function createMutationEnvelope<T>(input: EnqueueMutationInput<T>): OfflineMutation<T> {
	const timestamp = input.timestamp || getAdjustedNowIso();
	const timestampMs = new Date(timestamp).getTime() || getAdjustedNowMs();
	const mutationId = input.mutationId || generateMutationUuid();
	const payloadHash = computePayloadHash(input.payload);
	const idempotencyKey =
		input.idempotencyKey ||
		(input.entityType === "DOCUMENT_DRAFT"
			? mutationId
			: createCompositeIdempotencyKey(mutationId, input.payload));
	const payloadSchemaVersion =
		input.payloadSchemaVersion ?? getCurrentOutboxSchemaVersion(input.entityType);
	const clientAppVersion = input.clientAppVersion ?? DENTE_OUTBOX_CLIENT_APP_VERSION;

	return {
		mutationId,
		idempotencyKey,
		payloadHash,
		payloadSchemaVersion,
		clientAppVersion,
		...(input.baseEntityVersion !== undefined
			? { baseEntityVersion: input.baseEntityVersion }
			: {}),
		...(input.baseSnapshot !== undefined
			? { baseSnapshot: input.baseSnapshot }
			: {}),
		...(input.clientTimestampLabel !== undefined
			? { clientTimestampLabel: input.clientTimestampLabel }
			: {}),
		...(input.dependsOnTempIds !== undefined
			? { dependsOnTempIds: input.dependsOnTempIds }
			: {}),
		entityType: input.entityType,
		entityId: input.entityId,
		action: input.action || "update",
		endpoint: input.endpoint,
		payload: input.payload,
		timestamp,
		timestampMs,
		organizationId: input.organizationId,
		mutationVector: input.mutationVector,
		authorUserId: input.authorUserId,
		status: "pending",
		retryCount: 0,
	};
}
