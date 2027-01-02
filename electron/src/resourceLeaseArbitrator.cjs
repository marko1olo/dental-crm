/**
 * DENTE Dental CRM — Hardware-Aware Memory Governor & Resource Lease Arbitrator
 * (Wave W24 / MINE-15)
 *
 * Strict priority hierarchy on 4 GB clinic PCs:
 *   Priority 0: KKT & Cash Desk (`kkt_fiscal`) — never preempted, preempts all lower tiers
 *   Priority 1: API / PG18 (`api_pg18`)
 *   Priority 2: Voice / On-Device STT & AI Vision (`stt_on_device`, `ai_vision`)
 *   Priority 3: CBCT Slicer / Backups / Media Backfill (`cbct_slicer`, `backup_vault`, `media_backfill`)
 */

const os = require("node:os");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("ResourceLeaseArbitrator");

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;
const LOW_OS_FREE_MEMORY_EMERGENCY_BYTES = 400 * MIB;

const MEMORY_TIER_THRESHOLDS_BYTES = {
	potatoMaxBytes: Math.round(4.5 * GIB),
	standardMaxBytes: 10 * GIB,
};

const VALID_MEMORY_TIERS = new Set(["potato", "standard", "pro"]);

const MEMORY_GOVERNOR_PROFILES = {
	potato: {
		tier: "potato",
		apiMaxOldSpaceMb: 640,
		pg: {
			sharedBuffers: "128MB",
			maxConnections: 15,
			maintenanceWorkMem: "32MB",
			workMem: "2MB",
			effectiveCacheSize: "512MB",
			walBuffers: "4MB",
			poolMax: 5,
		},
		resourcePoolBudgetMb: 448,
		hddThrottleBps: 15 * 1024 * 1024,
		cbctMaxVolumeDim: 256,
		allowResidentMlWorkers: false,
		mlIdleUnloadMs: 30_000,
		lowSpecMode: true,
	},
	standard: {
		tier: "standard",
		apiMaxOldSpaceMb: 1024,
		pg: {
			sharedBuffers: "256MB",
			maxConnections: 25,
			maintenanceWorkMem: "64MB",
			workMem: "4MB",
			effectiveCacheSize: "1GB",
			walBuffers: "8MB",
			poolMax: 8,
		},
		resourcePoolBudgetMb: 768,
		hddThrottleBps: 25 * 1024 * 1024,
		cbctMaxVolumeDim: 384,
		allowResidentMlWorkers: false,
		mlIdleUnloadMs: 60_000,
		lowSpecMode: false,
	},
	pro: {
		tier: "pro",
		apiMaxOldSpaceMb: 1536,
		pg: {
			sharedBuffers: "256MB",
			maxConnections: 25,
			maintenanceWorkMem: "64MB",
			workMem: "4MB",
			effectiveCacheSize: "2GB",
			walBuffers: "16MB",
			poolMax: 10,
		},
		resourcePoolBudgetMb: 1536,
		hddThrottleBps: 50 * 1024 * 1024,
		cbctMaxVolumeDim: 512,
		allowResidentMlWorkers: true,
		mlIdleUnloadMs: 300_000,
		lowSpecMode: false,
	},
};

const WORKLOAD_PRIORITY_HIERARCHY = {
	kkt_fiscal: 0,
	api_pg18: 1,
	stt_on_device: 2,
	ai_vision: 2,
	cbct_slicer: 3,
	backup_vault: 3,
	media_backfill: 3,
};

const DEFAULT_WORKLOAD_LIMITS_4GB = {
	poolBudgetMb: 448,
	priorities: WORKLOAD_PRIORITY_HIERARCHY,
	maxMb: {
		kkt_fiscal: 64,
		api_pg18: 256,
		stt_on_device: 320,
		ai_vision: 128,
		cbct_slicer: 64,
		backup_vault: 64,
		media_backfill: 64,
	},
};

function resolveMemoryGovernorProfile({
	totalMemoryBytes = os.totalmem(),
	env = process.env,
	explicitTier = null,
} = {}) {
	const safeBytes = Number.isFinite(Number(totalMemoryBytes)) && Number(totalMemoryBytes) > 0
		? Number(totalMemoryBytes)
		: os.totalmem();
	const rawOverride = String(explicitTier || env?.DENTE_MEMORY_TIER || "").trim().toLowerCase();
	let tier;
	let overridden = false;
	if (VALID_MEMORY_TIERS.has(rawOverride)) {
		tier = rawOverride;
		overridden = true;
	} else if (safeBytes <= MEMORY_TIER_THRESHOLDS_BYTES.potatoMaxBytes) {
		tier = "potato";
	} else if (safeBytes <= MEMORY_TIER_THRESHOLDS_BYTES.standardMaxBytes) {
		tier = "standard";
	} else {
		tier = "pro";
	}
	const spec = MEMORY_GOVERNOR_PROFILES[tier];
	return {
		tier: spec.tier,
		overridden,
		totalMemoryBytes: safeBytes,
		totalMemoryGb: Number((safeBytes / GIB).toFixed(2)),
		apiMaxOldSpaceMb: spec.apiMaxOldSpaceMb,
		pg: { ...spec.pg },
		resourcePoolBudgetMb: spec.resourcePoolBudgetMb,
		hddThrottleBps: spec.hddThrottleBps,
		cbctMaxVolumeDim: spec.cbctMaxVolumeDim,
		allowResidentMlWorkers: spec.allowResidentMlWorkers,
		mlIdleUnloadMs: spec.mlIdleUnloadMs,
		lowSpecMode: spec.lowSpecMode,
		env: {
			DENTE_MEMORY_TIER: spec.tier,
			DENTE_LOW_SPEC: spec.lowSpecMode ? "1" : "0",
			DENTE_LOW_SPEC_MODE: spec.lowSpecMode ? "1" : "0",
			DENTE_PG_POOL_MAX: String(spec.pg.poolMax),
			DENTE_ML_IDLE_UNLOAD_MS: String(spec.mlIdleUnloadMs),
			DENTE_CBCT_MAX_DIM: String(spec.cbctMaxVolumeDim),
			DENTE_RESOURCE_POOL_BUDGET_MB: String(spec.resourcePoolBudgetMb),
		},
	};
}

class ElectronResourceLeaseArbitrator {
	constructor(poolBudgetMb = DEFAULT_WORKLOAD_LIMITS_4GB.poolBudgetMb, options = {}) {
		this.poolBudgetMb = poolBudgetMb;
		this.idleUnloadMs = Number.isFinite(options.idleUnloadMs) ? options.idleUnloadMs : 30_000;
		this.leases = new Map();
		this.seq = 0;
		this.lowSpecEmergencyActive = false;
	}

	evictExpired(nowMs = Date.now()) {
		const evicted = [];
		for (const [id, item] of this.leases.entries()) {
			if (item.expiresAtMs <= nowMs) {
				this.leases.delete(id);
				evicted.push(id);
			}
		}
		return evicted;
	}

	/**
	 * Evaluates OS free RAM; when < 400 MiB triggers emergency low-spec mode and
	 * immediately evicts all background leases (priority >= 3: CBCT, backup, media backfill).
	 */
	evaluateOsMemoryPressure(freeMemBytes = os.freemem()) {
		const safeFree = Math.max(0, Number(freeMemBytes) || 0);
		const isEmergency = safeFree < LOW_OS_FREE_MEMORY_EMERGENCY_BYTES;
		this.lowSpecEmergencyActive = isEmergency;
		const preemptedLeaseIds = [];
		if (isEmergency) {
			for (const victim of Array.from(this.leases.values())) {
				if (victim.priority >= WORKLOAD_PRIORITY_HIERARCHY.cbct_slicer) {
					this.leases.delete(victim.leaseId);
					preemptedLeaseIds.push(victim.leaseId);
					this.invokeEvictCallback(victim);
				}
			}
		}
		return {
			freeMemBytes: safeFree,
			freeMemMb: Math.round(safeFree / MIB),
			lowSpecEmergency: isEmergency,
			preemptedLeaseIds,
		};
	}

	invokeEvictCallback(victim) {
		if (typeof victim.onEvict !== "function") return;
		try {
			victim.onEvict();
		} catch (err) {
			logger.warn("Electron lease eviction callback threw", {
				leaseId: victim.leaseId,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	acquire({ workload, holderId, requestedRamMb, ttlMs = this.idleUnloadMs, nowMs = Date.now(), onEvict = null }) {
		this.evictExpired(nowMs);
		const hardCap = DEFAULT_WORKLOAD_LIMITS_4GB.maxMb[workload] ?? 64;
		if (requestedRamMb > hardCap) {
			return { granted: false, reason: "denied_hard_cap", lease: null };
		}
		const priority = DEFAULT_WORKLOAD_LIMITS_4GB.priorities[workload] ?? 3;
		let used = 0;
		for (const item of this.leases.values()) used += item.grantedRamMb;

		const preemptedLeaseIds = [];
		if (used + requestedRamMb > this.poolBudgetMb) {
			const evictable = Array.from(this.leases.values())
				.filter((item) => item.priority > priority)
				.sort((a, b) => b.priority - a.priority || a.expiresAtMs - b.expiresAtMs);
			for (const victim of evictable) {
				if (used + requestedRamMb <= this.poolBudgetMb) break;
				this.leases.delete(victim.leaseId);
				preemptedLeaseIds.push(victim.leaseId);
				used -= victim.grantedRamMb;
				this.invokeEvictCallback(victim);
			}
		}

		if (used + requestedRamMb > this.poolBudgetMb) {
			return { granted: false, reason: "denied_higher_priority_active", lease: null };
		}

		this.seq += 1;
		const leaseId = `elease_${this.seq}`;
		const record = {
			leaseId,
			workload,
			holderId,
			priority,
			grantedRamMb: requestedRamMb,
			expiresAtMs: nowMs + ttlMs,
			preemptedLeaseIds,
			onEvict,
		};
		this.leases.set(leaseId, record);
		return {
			granted: true,
			reason: "granted",
			lease: {
				leaseId: record.leaseId,
				workload: record.workload,
				holderId: record.holderId,
				priority: record.priority,
				grantedRamMb: record.grantedRamMb,
				expiresAtMs: record.expiresAtMs,
				preemptedLeaseIds: record.preemptedLeaseIds,
			},
		};
	}

	release(leaseId) {
		return this.leases.delete(leaseId);
	}

	getSnapshot() {
		let usedRamMb = 0;
		const activeLeases = [];
		for (const lease of this.leases.values()) {
			usedRamMb += lease.grantedRamMb;
			activeLeases.push({
				leaseId: lease.leaseId,
				workload: lease.workload,
				holderId: lease.holderId,
				priority: lease.priority,
				grantedRamMb: lease.grantedRamMb,
				expiresAtMs: lease.expiresAtMs,
			});
		}
		return {
			poolBudgetMb: this.poolBudgetMb,
			usedRamMb,
			availableRamMb: Math.max(0, this.poolBudgetMb - usedRamMb),
			lowSpecEmergencyActive: this.lowSpecEmergencyActive,
			activeLeases,
		};
	}
}

module.exports = {
	GIB,
	MIB,
	LOW_OS_FREE_MEMORY_EMERGENCY_BYTES,
	MEMORY_TIER_THRESHOLDS_BYTES,
	MEMORY_GOVERNOR_PROFILES,
	WORKLOAD_PRIORITY_HIERARCHY,
	DEFAULT_WORKLOAD_LIMITS_4GB,
	resolveMemoryGovernorProfile,
	ElectronResourceLeaseArbitrator,
};
