/**
 * Topological temporary-ID resolver for dependent offline entity chains (W21).
 *
 * Supports multi-step offline workflows created while the clinic has no network, e.g.:
 *   Patient(tmp_pat_1)
 *     -> Visit(tmp_vis_1, patientId: tmp_pat_1)
 *     -> ToothChartUpdate(visitId: tmp_vis_1, patientId: tmp_pat_1)
 *     -> Invoice(tmp_inv_1, patientId: tmp_pat_1, visitId: tmp_vis_1)
 *
 * Guarantees:
 * - Strict topological execution order via Kahn's algorithm with deterministic FIFO tie-breaking.
 * - Explicit cycle detection (never loops infinitely).
 * - Atomic deep immutable rewriting of `tmp_*` -> `realServerId` across all remaining queue items.
 * - Transitive quarantine propagation (`blocked_by_parent_quarantine`) so broken temporary IDs
 *   are never sent to the server when a parent entity fails validation or enters quarantine.
 */

export const TEMP_OFFLINE_ID_PREFIX = "tmp_";

export type TempChainMutationAction = "create" | "update" | "delete" | "upsert";

export type TempChainMutationStatus =
	| "pending"
	| "syncing"
	| "synced"
	| "quarantined"
	| "blocked_by_parent_quarantine";

export interface TempIdLinkedMutation<
	TPayload extends Record<string, unknown> = Record<string, unknown>,
> {
	readonly mutationId: string;
	readonly entityKind: string;
	readonly entityId: string;
	readonly action: TempChainMutationAction;
	readonly payload: TPayload;
	readonly createdTempId?: string | undefined;
	readonly dependsOnTempIds?: readonly string[] | undefined;
	readonly status?: TempChainMutationStatus | undefined;
	readonly blockedByMutationId?: string | undefined;
	readonly blockedByTempId?: string | undefined;
	readonly quarantineReason?: string | undefined;
}

export interface TopologicalSortSuccess<TMutation extends TempIdLinkedMutation> {
	readonly ok: true;
	readonly ordered: readonly TMutation[];
	readonly producerByTempId: ReadonlyMap<string, string>;
	readonly dependenciesByMutationId: ReadonlyMap<string, readonly string[]>;
}

export interface TopologicalSortCycleError {
	readonly ok: false;
	readonly errorCode: "TEMP_ID_DEPENDENCY_CYCLE";
	readonly cycleMutationIds: readonly string[];
	readonly cycleTempIds: readonly string[];
}

export type TopologicalSortResult<TMutation extends TempIdLinkedMutation> =
	| TopologicalSortSuccess<TMutation>
	| TopologicalSortCycleError;

export interface ApplyResolvedTempIdResult<TMutation extends TempIdLinkedMutation> {
	readonly mutations: readonly TMutation[];
	readonly rewrittenMutationIds: readonly string[];
}

export interface PropagateQuarantineResult<TMutation extends TempIdLinkedMutation> {
	readonly mutations: readonly TMutation[];
	readonly blockedMutationIds: readonly string[];
}

export function isTempOfflineId(value: unknown): value is string {
	return typeof value === "string" && value.startsWith(TEMP_OFFLINE_ID_PREFIX) && value.length > TEMP_OFFLINE_ID_PREFIX.length;
}

function resolveProducedTempId(mutation: TempIdLinkedMutation): string | null {
	if (mutation.createdTempId && isTempOfflineId(mutation.createdTempId)) {
		return mutation.createdTempId;
	}
	if (
		(mutation.action === "create" || mutation.action === "upsert") &&
		isTempOfflineId(mutation.entityId)
	) {
		return mutation.entityId;
	}
	return null;
}

/**
 * Recursively collects all `tmp_*` references inside an arbitrary value (objects, arrays, primitives).
 */
export function extractTempIdReferences(
	value: unknown,
	excludeTempId?: string | null,
): string[] {
	const found = new Set<string>();
	const visited = new WeakSet<object>();

	const walk = (node: unknown): void => {
		if (node === null || node === undefined) {
			return;
		}
		if (typeof node === "string") {
			if (isTempOfflineId(node) && node !== excludeTempId) {
				found.add(node);
			}
			return;
		}
		if (typeof node !== "object") {
			return;
		}
		if (visited.has(node)) {
			return;
		}
		visited.add(node);

		if (Array.isArray(node)) {
			for (const item of node) {
				walk(item);
			}
			return;
		}

		for (const [key, val] of Object.entries(node)) {
			if (isTempOfflineId(key) && key !== excludeTempId) {
				found.add(key);
			}
			walk(val);
		}
	};

	walk(value);
	return Array.from(found);
}

/**
 * Computes the complete deduplicated list of temporary IDs that a mutation depends on.
 */
export function resolveMutationTempDependencies(mutation: TempIdLinkedMutation): string[] {
	const produced = resolveProducedTempId(mutation);
	const deps = new Set<string>();

	for (const explicitDep of mutation.dependsOnTempIds ?? []) {
		if (isTempOfflineId(explicitDep) && explicitDep !== produced) {
			deps.add(explicitDep);
		}
	}

	if (isTempOfflineId(mutation.entityId) && mutation.entityId !== produced) {
		deps.add(mutation.entityId);
	}

	for (const nestedRef of extractTempIdReferences(mutation.payload, produced)) {
		deps.add(nestedRef);
	}

	return Array.from(deps);
}

/**
 * Deeply and immutably rewrites all `tmp_*` references inside an unknown value using `tempToRealMap`.
 * Does not mutate any nested objects or arrays in the input.
 */
export function rewriteTempIdsInValue(
	value: unknown,
	tempToRealMap: ReadonlyMap<string, string>,
): unknown {
	if (tempToRealMap.size === 0 || value === null || value === undefined) {
		return value;
	}
	if (typeof value === "string") {
		const replacement = tempToRealMap.get(value);
		return replacement !== undefined ? replacement : value;
	}
	if (typeof value !== "object") {
		return value;
	}
	if (value instanceof Date) {
		return new Date(value.getTime());
	}
	if (Array.isArray(value)) {
		return value.map((item) => rewriteTempIdsInValue(item, tempToRealMap));
	}

	const cloned: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(value)) {
		const nextKey = tempToRealMap.get(key) ?? key;
		cloned[nextKey] = rewriteTempIdsInValue(val, tempToRealMap);
	}
	return cloned;
}

/**
 * Deeply and immutably rewrites all `tmp_*` references inside a plain payload record.
 */
export function rewriteTempIdsDeep(
	payload: Readonly<Record<string, unknown>>,
	tempToRealMap: ReadonlyMap<string, string>,
): Record<string, unknown> {
	if (tempToRealMap.size === 0) {
		return { ...payload };
	}
	const cloned: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(payload)) {
		const nextKey = tempToRealMap.get(key) ?? key;
		cloned[nextKey] = rewriteTempIdsInValue(val, tempToRealMap);
	}
	return cloned;
}

/**
 * Topologically orders dependent offline mutations so parent creators always execute
 * before children referencing their temporary IDs. Preserves original FIFO order
 * among ready nodes and detects dependency cycles deterministically.
 */
export function topologicalSortOfflineMutations<TMutation extends TempIdLinkedMutation>(
	mutations: readonly TMutation[],
): TopologicalSortResult<TMutation> {
	const indexById = new Map<string, number>();
	const mutationById = new Map<string, TMutation>();
	const producerByTempId = new Map<string, string>();
	const dependenciesByMutationId = new Map<string, readonly string[]>();

	for (let i = 0; i < mutations.length; i++) {
		const mut = mutations[i];
		if (!mut) continue;
		indexById.set(mut.mutationId, i);
		mutationById.set(mut.mutationId, mut);
		const produced = resolveProducedTempId(mut);
		if (produced && !producerByTempId.has(produced)) {
			producerByTempId.set(produced, mut.mutationId);
		}
	}

	const inDegree = new Map<string, number>();
	const dependents = new Map<string, string[]>();

	for (const mut of mutations) {
		inDegree.set(mut.mutationId, 0);
		dependents.set(mut.mutationId, []);
	}

	for (const mut of mutations) {
		const tempDeps = resolveMutationTempDependencies(mut);
		dependenciesByMutationId.set(mut.mutationId, tempDeps);

		const parentMutationIds = new Set<string>();
		for (const tempDep of tempDeps) {
			const producerId = producerByTempId.get(tempDep);
			if (producerId && producerId !== mut.mutationId) {
				parentMutationIds.add(producerId);
			}
		}

		for (const parentId of parentMutationIds) {
			inDegree.set(mut.mutationId, (inDegree.get(mut.mutationId) ?? 0) + 1);
			const children = dependents.get(parentId);
			if (children) {
				children.push(mut.mutationId);
			}
		}
	}

	// Deterministic Kahn's queue: always pick the ready node with the smallest original index.
	const readyIds: string[] = [];
	for (const mut of mutations) {
		if ((inDegree.get(mut.mutationId) ?? 0) === 0) {
			readyIds.push(mut.mutationId);
		}
	}

	const ordered: TMutation[] = [];

	while (readyIds.length > 0) {
		readyIds.sort((a, b) => (indexById.get(a) ?? 0) - (indexById.get(b) ?? 0));
		const nextId = readyIds.shift();
		if (!nextId) break;
		const nextMut = mutationById.get(nextId);
		if (nextMut) {
			ordered.push(nextMut);
		}

		for (const childId of dependents.get(nextId) ?? []) {
			const remaining = (inDegree.get(childId) ?? 0) - 1;
			inDegree.set(childId, remaining);
			if (remaining === 0) {
				readyIds.push(childId);
			}
		}
	}

	if (ordered.length !== mutations.length) {
		const orderedSet = new Set(ordered.map((m) => m.mutationId));
		const cycleMutationIds: string[] = [];
		const cycleTempIdsSet = new Set<string>();

		for (const mut of mutations) {
			if (!orderedSet.has(mut.mutationId)) {
				cycleMutationIds.push(mut.mutationId);
				const produced = resolveProducedTempId(mut);
				if (produced) {
					cycleTempIdsSet.add(produced);
				}
				for (const dep of dependenciesByMutationId.get(mut.mutationId) ?? []) {
					if (producerByTempId.has(dep)) {
						cycleTempIdsSet.add(dep);
					}
				}
			}
		}

		return {
			ok: false,
			errorCode: "TEMP_ID_DEPENDENCY_CYCLE",
			cycleMutationIds,
			cycleTempIds: Array.from(cycleTempIdsSet),
		};
	}

	return {
		ok: true,
		ordered,
		producerByTempId,
		dependenciesByMutationId,
	};
}

/**
 * Atomically rewrites `tempId -> realServerId` in all remaining mutations' `entityId`,
 * nested `payload`, and `dependsOnTempIds`.
 */
export function applyResolvedParentTempId<TMutation extends TempIdLinkedMutation>(
	mutations: readonly TMutation[],
	tempId: string,
	realServerId: string,
): ApplyResolvedTempIdResult<TMutation> {
	const trimmedRealId = realServerId.trim();
	if (!isTempOfflineId(tempId) || trimmedRealId.length === 0 || isTempOfflineId(trimmedRealId)) {
		return { mutations: [...mutations], rewrittenMutationIds: [] };
	}

	const replacementMap = new Map<string, string>([[tempId, trimmedRealId]]);
	const rewrittenMutationIds: string[] = [];

	const updated = mutations.map((mut) => {
		const depsBefore = resolveMutationTempDependencies(mut);
		const entityMatches = mut.entityId === tempId;
		const hasDep = depsBefore.includes(tempId);

		if (!entityMatches && !hasDep) {
			return mut;
		}

		rewrittenMutationIds.push(mut.mutationId);
		const nextEntityId = entityMatches ? trimmedRealId : mut.entityId;
		const nextPayload = rewriteTempIdsDeep(mut.payload, replacementMap);
		const nextDependsOn = (mut.dependsOnTempIds ?? depsBefore).filter((dep) => dep !== tempId);

		return {
			...mut,
			entityId: nextEntityId,
			payload: nextPayload,
			dependsOnTempIds: nextDependsOn,
		};
	});

	return {
		mutations: updated,
		rewrittenMutationIds,
	};
}

/**
 * Marks all direct and transitive descendants of a quarantined parent mutation as
 * `blocked_by_parent_quarantine` so temporary IDs are never dispatched to the server.
 */
export function propagateParentQuarantine<TMutation extends TempIdLinkedMutation>(
	mutations: readonly TMutation[],
	quarantinedMutationId: string,
	quarantinedTempId?: string | null,
	reason?: string,
): PropagateQuarantineResult<TMutation> {
	const poisonedTempIds = new Set<string>();
	const poisonedMutationIds = new Set<string>([quarantinedMutationId]);

	if (quarantinedTempId && isTempOfflineId(quarantinedTempId)) {
		poisonedTempIds.add(quarantinedTempId);
	}

	const sourceMut = mutations.find((m) => m.mutationId === quarantinedMutationId);
	if (sourceMut) {
		const produced = resolveProducedTempId(sourceMut);
		if (produced) {
			poisonedTempIds.add(produced);
		}
	}

	const blockedByTempMap = new Map<string, string>();
	let expanded = true;

	while (expanded) {
		expanded = false;
		for (const mut of mutations) {
			if (poisonedMutationIds.has(mut.mutationId)) {
				continue;
			}
			const deps = resolveMutationTempDependencies(mut);
			const matchedTemp = deps.find((dep) => poisonedTempIds.has(dep));
			if (matchedTemp) {
				poisonedMutationIds.add(mut.mutationId);
				blockedByTempMap.set(mut.mutationId, matchedTemp);
				const childProduced = resolveProducedTempId(mut);
				if (childProduced) {
					poisonedTempIds.add(childProduced);
				}
				expanded = true;
			}
		}
	}

	const blockedMutationIds: string[] = [];
	const updated = mutations.map((mut) => {
		if (mut.mutationId === quarantinedMutationId) {
			return {
				...mut,
				status: "quarantined" as const,
				...(reason !== undefined ? { quarantineReason: reason } : {}),
			};
		}
		const matchedTemp = blockedByTempMap.get(mut.mutationId);
		if (matchedTemp !== undefined) {
			blockedMutationIds.push(mut.mutationId);
			return {
				...mut,
				status: "blocked_by_parent_quarantine" as const,
				blockedByMutationId: quarantinedMutationId,
				blockedByTempId: matchedTemp,
				...(reason !== undefined ? { quarantineReason: reason } : {}),
			};
		}
		return mut;
	});

	return {
		mutations: updated,
		blockedMutationIds,
	};
}

/**
 * Stateful sequential coordinator for draining a dependent chain of offline mutations
 * with topological ordering, temp-ID rewriting, and transitive quarantine isolation.
 */
export class TempIdChainCoordinator<TMutation extends TempIdLinkedMutation = TempIdLinkedMutation> {
	private queue: TMutation[];
	private readonly resolvedMap = new Map<string, string>();

	private constructor(orderedQueue: readonly TMutation[]) {
		this.queue = orderedQueue.map((mut) => ({
			...mut,
			status: mut.status ?? "pending",
		}));
	}

	public static create<TMutation extends TempIdLinkedMutation>(
		mutations: readonly TMutation[],
	): { readonly ok: true; readonly coordinator: TempIdChainCoordinator<TMutation> } | TopologicalSortCycleError {
		const sorted = topologicalSortOfflineMutations(mutations);
		if (!sorted.ok) {
			return sorted;
		}
		return {
			ok: true,
			coordinator: new TempIdChainCoordinator(sorted.ordered),
		};
	}

	public nextReadyMutation(): TMutation | null {
		for (const mut of this.queue) {
			if ((mut.status ?? "pending") !== "pending") {
				continue;
			}
			const unresolvedDeps = resolveMutationTempDependencies(mut);
			if (unresolvedDeps.length === 0) {
				return mut;
			}
		}
		return null;
	}

	public markResolved(mutationId: string, realServerEntityId?: string): readonly string[] {
		const target = this.queue.find((m) => m.mutationId === mutationId);
		if (!target) {
			return [];
		}
		const producedTemp = resolveProducedTempId(target);
		this.queue = this.queue.map((m) =>
			m.mutationId === mutationId
				? {
						...m,
						status: "synced" as const,
						...(realServerEntityId ? { entityId: realServerEntityId } : {}),
					}
				: m,
		);

		if (producedTemp && realServerEntityId && !isTempOfflineId(realServerEntityId)) {
			this.resolvedMap.set(producedTemp, realServerEntityId);
			const rewritten = applyResolvedParentTempId(this.queue, producedTemp, realServerEntityId);
			this.queue = [...rewritten.mutations];
			return rewritten.rewrittenMutationIds;
		}
		return [];
	}

	public markQuarantined(mutationId: string, reason?: string): readonly string[] {
		const target = this.queue.find((m) => m.mutationId === mutationId);
		const producedTemp = target ? resolveProducedTempId(target) : null;
		const propagated = propagateParentQuarantine(this.queue, mutationId, producedTemp, reason);
		this.queue = [...propagated.mutations];
		return propagated.blockedMutationIds;
	}

	public getSnapshot(): readonly TMutation[] {
		return [...this.queue];
	}

	public getResolvedIdMap(): ReadonlyMap<string, string> {
		return new Map(this.resolvedMap);
	}
}
