import { z } from "zod";

export const resourceHardwareTierSchema = z.enum([
	"potato_4gb",
	"standard_8gb",
	"pro_16gb",
]);
export type ResourceHardwareTier = z.infer<typeof resourceHardwareTierSchema>;

export const resourceWorkloadKindSchema = z.enum([
	"kkt_fiscal",
	"stt_on_device",
	"cbct_slicer",
	"backup_vault",
	"ai_vision",
]);
export type ResourceWorkloadKind = z.infer<typeof resourceWorkloadKindSchema>;

export const resourcePriorityLevelSchema = z.union([
	z.literal(0),
	z.literal(1),
	z.literal(2),
]);
export type ResourcePriorityLevel = z.infer<typeof resourcePriorityLevelSchema>;

export interface HardwareTierBudgetProfile {
	readonly tier: ResourceHardwareTier;
	readonly totalSystemRamMb: number;
	readonly osAndPg18ReserveMb: number;
	readonly electronAndViteBudgetMb: number;
	readonly hardHeadroomMb: number;
	readonly leasePoolBudgetMb: number;
	readonly maxWorkloadMb: Readonly<Record<ResourceWorkloadKind, number>>;
	readonly hddThroughputCapBytesPerSec: number;
}

export const HARDWARE_TIER_BUDGETS: Readonly<
	Record<ResourceHardwareTier, HardwareTierBudgetProfile>
> = {
	potato_4gb: {
		tier: "potato_4gb",
		totalSystemRamMb: 4096,
		osAndPg18ReserveMb: 1100,
		electronAndViteBudgetMb: 550,
		hardHeadroomMb: 256,
		leasePoolBudgetMb: 448,
		maxWorkloadMb: {
			kkt_fiscal: 64,
			stt_on_device: 320,
			cbct_slicer: 64,
			backup_vault: 64,
			ai_vision: 128,
		},
		hddThroughputCapBytesPerSec: 15 * 1024 * 1024,
	},
	standard_8gb: {
		tier: "standard_8gb",
		totalSystemRamMb: 8192,
		osAndPg18ReserveMb: 1600,
		electronAndViteBudgetMb: 800,
		hardHeadroomMb: 512,
		leasePoolBudgetMb: 2048,
		maxWorkloadMb: {
			kkt_fiscal: 128,
			stt_on_device: 768,
			cbct_slicer: 512,
			backup_vault: 256,
			ai_vision: 512,
		},
		hddThroughputCapBytesPerSec: 30 * 1024 * 1024,
	},
	pro_16gb: {
		tier: "pro_16gb",
		totalSystemRamMb: 16384,
		osAndPg18ReserveMb: 2400,
		electronAndViteBudgetMb: 1200,
		hardHeadroomMb: 1024,
		leasePoolBudgetMb: 6144,
		maxWorkloadMb: {
			kkt_fiscal: 256,
			stt_on_device: 1536,
			cbct_slicer: 2048,
			backup_vault: 512,
			ai_vision: 1536,
		},
		hddThroughputCapBytesPerSec: 80 * 1024 * 1024,
	},
};

export const WORKLOAD_DEFAULT_PRIORITY: Readonly<
	Record<ResourceWorkloadKind, ResourcePriorityLevel>
> = {
	kkt_fiscal: 0,
	stt_on_device: 1,
	ai_vision: 1,
	cbct_slicer: 2,
	backup_vault: 2,
};

export const resourceLeaseRequestSchema = z.object({
	workload: resourceWorkloadKindSchema,
	holderId: z.string().min(1).max(128),
	requestedRamMb: z.number().int().positive().max(16384),
	priority: resourcePriorityLevelSchema.optional(),
	ttlMs: z.number().int().min(1000).max(300_000).default(30_000),
}).strict();
export type ResourceLeaseRequest = z.infer<typeof resourceLeaseRequestSchema>;

export const resourceLeaseReleaseSchema = z.object({
	leaseId: z.string().min(1).max(128),
}).strict();
export type ResourceLeaseRelease = z.infer<typeof resourceLeaseReleaseSchema>;

export interface ResourceLeaseGrant {
	readonly leaseId: string;
	readonly workload: ResourceWorkloadKind;
	readonly holderId: string;
	readonly priority: ResourcePriorityLevel;
	readonly grantedRamMb: number;
	readonly expiresAtMs: number;
	readonly preemptedLeaseIds: readonly string[];
}

export interface ResourceLeaseDecision {
	readonly granted: boolean;
	readonly reason:
		| "granted"
		| "denied_hard_cap"
		| "denied_higher_priority_active"
		| "denied_insufficient_budget";
	readonly lease: ResourceLeaseGrant | null;
	readonly availableRamMb: number;
	readonly usedRamMb: number;
}

export interface BootSlotState {
	readonly activeSlot: "slot_a" | "slot_b";
	readonly standbySlot: "slot_a" | "slot_b";
	readonly activeVersion: string;
	readonly pendingVersion: string | null;
	readonly bootConfirmationsRemaining: number;
	readonly quarantinedVersions: readonly string[];
	readonly lastRollbackReason: string | null;
	readonly updatedAtIso: string;
}

export const updateSafetyGateInputSchema = z.object({
	freeDiskBytes: z.number().int().nonnegative(),
	pgdataSizeBytes: z.number().int().nonnegative(),
	activeFiscalSagasCount: z.number().int().nonnegative().default(0),
	activeKktPrintsCount: z.number().int().nonnegative().default(0),
	activeOfflineLeasesCount: z.number().int().nonnegative().default(0),
	targetVersion: z.string().min(1),
	quarantinedVersions: z.array(z.string()).default([]),
}).strict();
export type UpdateSafetyGateInput = z.infer<typeof updateSafetyGateInputSchema>;
