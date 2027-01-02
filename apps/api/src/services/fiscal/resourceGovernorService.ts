import { randomUUID } from "node:crypto";
import {
	HARDWARE_TIER_BUDGETS,
	WORKLOAD_DEFAULT_PRIORITY,
	type HardwareTierBudgetProfile,
	type ResourceHardwareTier,
	type ResourceLeaseDecision,
	type ResourceLeaseGrant,
	type ResourceLeaseRequest,
	type ResourcePriorityLevel,
	type ResourceWorkloadKind,
} from "@dental/shared";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger } from "../../observability/logger.js";

const logger = createApiLogger("resourceGovernorService");

interface ActiveLeaseRecord {
	readonly leaseId: string;
	readonly organizationId?: string | undefined;
	readonly workload: ResourceWorkloadKind;
	readonly holderId: string;
	readonly priority: ResourcePriorityLevel;
	readonly grantedRamMb: number;
	readonly expiresAtMs: number;
	readonly onEvict?: (() => void) | undefined;
}

/**
 * Global Resource & Memory Governor for 4 GB RAM / 5400 RPM HDD workstations.
 * Priority hierarchy: kkt_fiscal (P0) > stt_on_device / ai_vision (P1) > cbct_slicer / backup_vault (P2).
 * Evicts lower-priority leases cleanly before admitting P0/P1 workloads.
 */
export class ResourceLeaseArbitrator {
	private readonly tier: ResourceHardwareTier;
	private readonly budget: HardwareTierBudgetProfile;
	private readonly activeLeases = new BoundedTtlMap<string, ActiveLeaseRecord>({
		maxEntries: 500,
		ttlMs: 300_000,
		touchOnGet: false,
	});

	constructor(tier: ResourceHardwareTier = "potato_4gb") {
		this.tier = tier;
		this.budget = HARDWARE_TIER_BUDGETS[tier];
	}

	private purgeExpired(nowMs: number): void {
		for (const [leaseId, lease] of this.activeLeases.entries()) {
			if (lease.expiresAtMs <= nowMs) {
				this.activeLeases.delete(leaseId);
			}
		}
	}

	public getUsedRamMb(nowMs = Date.now()): number {
		this.purgeExpired(nowMs);
		let sum = 0;
		for (const lease of this.activeLeases.values()) {
			sum += lease.grantedRamMb;
		}
		return sum;
	}

	public acquireLease(
		request: ResourceLeaseRequest,
		options?: {
			readonly nowMs?: number | undefined;
			readonly organizationId?: string | undefined;
			readonly onEvict?: (() => void) | undefined;
		},
	): ResourceLeaseDecision {
		const nowMs = options?.nowMs ?? Date.now();
		this.purgeExpired(nowMs);
		const ownerOrgId = options?.organizationId?.trim() || undefined;

		const maxForWorkload = this.budget.maxWorkloadMb[request.workload];
		const getTenantUsedMb = (): number => {
			if (!ownerOrgId) return this.getUsedRamMb(nowMs);
			let tenantSum = 0;
			for (const lease of this.activeLeases.values()) {
				if (lease.organizationId === ownerOrgId) {
					tenantSum += lease.grantedRamMb;
				}
			}
			return tenantSum;
		};
		if (request.requestedRamMb > maxForWorkload) {
			const visibleUsedMb = getTenantUsedMb();
			return {
				granted: false,
				reason: "denied_hard_cap",
				lease: null,
				availableRamMb: Math.max(0, this.budget.leasePoolBudgetMb - visibleUsedMb),
				usedRamMb: visibleUsedMb,
			};
		}

		const priority =
			request.priority ?? WORKLOAD_DEFAULT_PRIORITY[request.workload];

		let usedMb = this.getUsedRamMb(nowMs);
		const preemptedLeaseIds: string[] = [];

		if (usedMb + request.requestedRamMb > this.budget.leasePoolBudgetMb) {
			// Tenant-isolated eviction: when organizationId is present, only evict strictly
			// lower-priority leases owned by the same tenant so one clinic cannot preempt another.
			const evictable = Array.from(this.activeLeases.values())
				.filter((lease) => {
					if (lease.priority <= priority) return false;
					if (ownerOrgId !== undefined && lease.organizationId !== ownerOrgId) {
						return false;
					}
					return true;
				})
				.sort((a, b) => {
					if (a.priority !== b.priority) return b.priority - a.priority;
					return a.expiresAtMs - b.expiresAtMs;
				});

			for (const candidate of evictable) {
				if (usedMb + request.requestedRamMb <= this.budget.leasePoolBudgetMb) {
					break;
				}
				this.activeLeases.delete(candidate.leaseId);
				preemptedLeaseIds.push(candidate.leaseId);
				usedMb -= candidate.grantedRamMb;
				if (candidate.onEvict) {
					try {
						candidate.onEvict();
					} catch (err: unknown) {
						logger.warn(
							{ err, leaseId: candidate.leaseId, workload: candidate.workload },
							"Lease eviction callback threw",
						);
					}
				}
			}
		}

		if (usedMb + request.requestedRamMb > this.budget.leasePoolBudgetMb) {
			const visibleUsedMb = getTenantUsedMb();
			return {
				granted: false,
				reason: "denied_higher_priority_active",
				lease: null,
				availableRamMb: Math.max(0, this.budget.leasePoolBudgetMb - visibleUsedMb),
				usedRamMb: visibleUsedMb,
			};
		}

		const leaseId = `rlease_${randomUUID()}`;
		const expiresAtMs = nowMs + request.ttlMs;
		const grant: ResourceLeaseGrant = {
			leaseId,
			workload: request.workload,
			holderId: request.holderId,
			priority,
			grantedRamMb: request.requestedRamMb,
			expiresAtMs,
			preemptedLeaseIds,
		};

		this.activeLeases.set(
			leaseId,
			{
				leaseId,
				...(ownerOrgId ? { organizationId: ownerOrgId } : {}),
				workload: request.workload,
				holderId: request.holderId,
				priority,
				grantedRamMb: request.requestedRamMb,
				expiresAtMs,
				onEvict: options?.onEvict,
			},
			request.ttlMs,
		);

		const visibleNextUsed = getTenantUsedMb();
		return {
			granted: true,
			reason: "granted",
			lease: grant,
			availableRamMb: Math.max(0, this.budget.leasePoolBudgetMb - visibleNextUsed),
			usedRamMb: visibleNextUsed,
		};
	}

	public releaseLease(leaseId: string, organizationId?: string): boolean {
		if (organizationId !== undefined) {
			const existing = this.activeLeases.get(leaseId);
			if (!existing || existing.organizationId !== organizationId.trim()) {
				return false;
			}
		}
		return this.activeLeases.delete(leaseId);
	}

	public getSnapshot(nowMs = Date.now(), organizationId?: string) {
		this.purgeExpired(nowMs);
		const orgFilter = organizationId?.trim() || undefined;
		const allLeases = Array.from(this.activeLeases.values());
		const visibleLeases = orgFilter
			? allLeases.filter((lease) => lease.organizationId === orgFilter)
			: allLeases;
		const leases = visibleLeases.map((lease) => ({
			leaseId: lease.leaseId,
			workload: lease.workload,
			holderId: lease.holderId,
			priority: lease.priority,
			grantedRamMb: lease.grantedRamMb,
			expiresAtMs: lease.expiresAtMs,
		}));
		const totalUsedRamMb = allLeases.reduce((acc, item) => acc + item.grantedRamMb, 0);
		const usedRamMb = orgFilter
			? leases.reduce((acc, item) => acc + item.grantedRamMb, 0)
			: totalUsedRamMb;
		// Mask other tenants' RAM usage in tenant-scoped snapshots to prevent cross-tenant side channels.
		const effectiveAvailableBasis = orgFilter ? usedRamMb : totalUsedRamMb;
		return {
			tier: this.tier,
			budget: this.budget,
			usedRamMb,
			availableRamMb: Math.max(0, this.budget.leasePoolBudgetMb - effectiveAvailableBasis),
			activeLeases: leases,
		};
	}
}

export const globalResourceArbitrator = new ResourceLeaseArbitrator("potato_4gb");
