import { logger } from "../../../../utils/logger";
import { MUTATIONS_STORE_NAME } from "../constants";
import { inMemoryMutationsMap, setBoundedInMemoryMap } from "../idbMemory";
import { getLocalStorageMutations, saveLocalStorageMutations } from "../idbLocalStorageFallback";
import { withIdbTransactionRetry } from "../idbDatabase";
import { createMutationEnvelope } from "./idbQueueDedup";
import { getPendingOfflineMutations } from "./idbMutationCrud";
import type { EnqueueMutationInput, OfflineMutation } from "./types";

/**
 * E2-канонический порядок дедупа (S23-04, волна E2b): конверт регистрируется
 * в in-memory map ТОЛЬКО после проверки дедупа и записи в стор. Ранняя
 * регистрация делала отброшенный дедупом «ghost-конверт» читаемым фолбэк-
 * чтением getPendingOfflineMutations (LocalStorage + in-memory merge) — флеш
 * отправлял одну логическую мутацию дважды с разными Idempotency-Keys.
 */

/** Ключ дедупа той же природы, что и в E2: entityId+action+payloadHash (+ тип/орг). */
function buildDedupKey(m: OfflineMutation): string {
	return [m.entityType, m.organizationId ?? "", m.entityId, m.action, m.payloadHash].join("\u0000");
}

/** Дедуп-предикат: точное равенство entityId+action+payloadHash у pending-конвертов. */
function findDuplicate(existingPending: readonly OfflineMutation[], mutation: OfflineMutation): OfflineMutation | undefined {
	return existingPending.find((m) =>
		m.mutationId !== mutation.mutationId && m.entityId === mutation.entityId &&
		m.action === mutation.action && m.payloadHash === mutation.payloadHash && m.status === "pending"
	);
}

/** Незавершённые энкью по ключу дедупа: параллельный двойной клик дожидается первого. */
const inFlightEnqueues = new Map<string, Promise<OfflineMutation<unknown>>>();

async function persistOrFallback(mutation: OfflineMutation<unknown>): Promise<void> {
	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((resolve, reject) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const req = tx.objectStore(MUTATIONS_STORE_NAME).put(mutation);
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error ?? new Error("Failed to put mutation to IDB"));
		}));
	} catch (err) {
		logger.warn("[OfflineStorage] IDB enqueue failed, using LocalStorage fallback", err);
		const list = getLocalStorageMutations().filter((m) => m.mutationId !== mutation.mutationId);
		list.push(mutation);
		saveLocalStorageMutations(list);
	}
}

async function runEnqueueOfflineMutation<T>(input: EnqueueMutationInput<T>, mutation: OfflineMutation<T>): Promise<OfflineMutation<T>> {
	try {
		const existingPending = await getPendingOfflineMutations({ entityType: input.entityType, organizationId: input.organizationId });
		const duplicate = findDuplicate(existingPending, mutation as OfflineMutation);
		if (duplicate) {
			logger.info(`[OfflineStorage] Deduplicated rapid double-click mutation for ${input.entityType}/${input.entityId}`);
			return duplicate as OfflineMutation<T>;
		}
	} catch (err) { logger.warn("[OfflineStorage] Failed to check for duplicate pending mutations:", err); }

	await persistOrFallback(mutation as OfflineMutation<unknown>);
	// Регистрация в памяти строго ПОСЛЕ дедупа и записи в стор: ghost-конверт
	// не должен становиться читаемым фолбэк-чтением.
	setBoundedInMemoryMap(inMemoryMutationsMap, mutation.mutationId, mutation as OfflineMutation<unknown>);
	return mutation;
}

export async function enqueueOfflineMutation<T = unknown>(input: EnqueueMutationInput<T>): Promise<OfflineMutation<T>> {
	const mutation = createMutationEnvelope(input);
	const dedupKey = buildDedupKey(mutation as OfflineMutation);

	const inFlight = inFlightEnqueues.get(dedupKey);
	if (inFlight) {
		logger.info(`[OfflineStorage] Deduplicated in-flight mutation for ${input.entityType}/${input.entityId}`);
		return inFlight as Promise<OfflineMutation<T>>;
	}

	const work = runEnqueueOfflineMutation(input, mutation);
	inFlightEnqueues.set(dedupKey, work as Promise<OfflineMutation<unknown>>);
	try {
		return await work;
	} finally {
		inFlightEnqueues.delete(dedupKey);
	}
}

export async function enqueueOfflineMutationsBatch<T = unknown>(inputs: EnqueueMutationInput<T>[]): Promise<OfflineMutation<T>[]> {
	if (!inputs || inputs.length === 0) return [];
	const firstInput = inputs[0];
	if (inputs.length === 1 && firstInput) return [await enqueueOfflineMutation(firstInput)];

	// E2-канонический порядок: дедуп по персистентному стору ДО любой регистрации
	// в in-memory map. Дубликаты и в сторе, и внутри самой пачки схлопываются
	// на первого выжившего; позиция результата соответствует позиции входа.
	const created: OfflineMutation<T>[] = inputs.map((input) => createMutationEnvelope(input));
	const results: OfflineMutation<T>[] = new Array(inputs.length);
	const survivors: OfflineMutation<T>[] = [];

	try {
		const distinctOrgIds = Array.from(
			new Set(
				created
					.map((m) => (typeof m.organizationId === "string" ? m.organizationId.trim() : ""))
					.filter((id) => id.length > 0),
			),
		);
		const existingGroups = await Promise.all(
			distinctOrgIds.map((orgId) => getPendingOfflineMutations({ organizationId: orgId })),
		);
		const existingPending = existingGroups.flat();
		const seenInBatch = new Map<string, OfflineMutation<T>>();
		created.forEach((m, i) => {
			const key = buildDedupKey(m as OfflineMutation);
			const duplicate = (findDuplicate(existingPending, m as OfflineMutation) ?? seenInBatch.get(key)) as OfflineMutation<T> | undefined;
			if (duplicate) {
				results[i] = duplicate;
				return;
			}
			seenInBatch.set(key, m);
			survivors.push(m);
			results[i] = m;
		});
	} catch (err) {
		logger.warn("[OfflineStorage] Failed to check for duplicate pending mutations in batch:", err);
		created.forEach((m, i) => {
			survivors.push(m);
			results[i] = m;
		});
	}

	if (survivors.length === 0) return results;

	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((resolve, reject) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			for (const mut of survivors) store.put(mut as OfflineMutation<unknown>);
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error ?? new Error("Batch put to IDB failed"));
		}));
	} catch (err) {
		logger.warn("[OfflineStorage] IDB batch enqueue failed, using LocalStorage fallback", err);
		const list = getLocalStorageMutations();
		const ids = new Set(survivors.map((m) => m.mutationId));
		const rest = list.filter((m) => !ids.has(m.mutationId));
		for (const mut of survivors) rest.push(mut as OfflineMutation<unknown>);
		saveLocalStorageMutations(rest);
	}

	// Регистрация в памяти строго после записи в стор (см. E2b выше).
	for (const mut of survivors) setBoundedInMemoryMap(inMemoryMutationsMap, mut.mutationId, mut as OfflineMutation<unknown>);
	return results;
}
