import { z } from "zod";

export interface RebookingSummary {
	readonly totalCompletedVisits: number;
	readonly totalRebookings: number;
	readonly rebookingRate: number;
	readonly doctorRebookingsCount: number;
	readonly adminRebookingsCount: number;
	readonly chairsideRetentionRate: number;
}

export interface RebookingStaffStats {
	readonly staffId: string | null;
	readonly staffName: string;
	readonly role: "doctor" | "administrator";
	readonly completedVisitsCount: number;
	readonly rebookingsCount?: number | undefined;
	readonly rebookingCount?: number | undefined;
	readonly chairsideCount?: number | undefined;
	readonly doctorRebookingsCount?: number | undefined;
	readonly adminCount?: number | undefined;
	readonly adminRebookingsCount?: number | undefined;
	readonly conversionRate: number;
	readonly meetsTarget?: boolean | undefined;
	readonly retentionKpiStatus?: "target_met" | "needs_improvement" | undefined;
	readonly specialty?: string | undefined;
}

export interface NormalizedRebookingStaffStats extends RebookingStaffStats {
	readonly stableKey: string;
	readonly chairsideResolved: number;
	readonly adminResolved: number;
}

export interface RebookingAuditEvent {
	readonly id: string;
	readonly visitId: string;
	readonly patientName: string;
	readonly rebookedBy: string;
	readonly timeDeltaMinutes: number | null;
	readonly creditedRole: "doctor" | "administrator";
	readonly appointmentDate: string;
	readonly attributionReason: string;
	readonly doctorName: string;
	readonly specialty?: string | undefined;
}

export const CLINICAL_TARGET_PERCENT = 70;

export const rebookingStaffSchema = z.object({
	staffId: z.string().nullable(),
	staffName: z.string(),
	role: z.enum(["doctor", "administrator"]),
	completedVisitsCount: z.number(),
	rebookingsCount: z.number().optional(),
	rebookingCount: z.number().optional(),
	chairsideCount: z.number().optional(),
	doctorRebookingsCount: z.number().optional(),
	adminCount: z.number().optional(),
	adminRebookingsCount: z.number().optional(),
	conversionRate: z.number(),
	meetsTarget: z.boolean().optional(),
	retentionKpiStatus: z.enum(["target_met", "needs_improvement"]).optional(),
	specialty: z.string().optional(),
});

export const rebookingApiPayloadSchema = z.object({
	summary: z
		.object({
			totalCompletedVisits: z.number(),
			totalRebookings: z.number(),
			rebookingRate: z.number(),
			doctorRebookingsCount: z.number(),
			adminRebookingsCount: z.number(),
			chairsideRetentionRate: z.number(),
		})
		.optional(),
	byStaff: z.array(rebookingStaffSchema).optional(),
	events: z
		.array(
			z.object({
				id: z.string(),
				visitId: z.string(),
				patientName: z.string(),
				rebookedBy: z.string(),
				timeDeltaMinutes: z.number().nullable(),
				creditedRole: z.enum(["doctor", "administrator"]),
				appointmentDate: z.string(),
				attributionReason: z.string(),
				doctorName: z.string(),
				specialty: z.string().optional(),
			}),
		)
		.optional(),
});

export function normalizeStaffItem(
	raw: RebookingStaffStats,
	index: number,
): NormalizedRebookingStaffStats {
	const chairsideResolved = Number(raw.chairsideCount ?? raw.doctorRebookingsCount ?? 0);
	const adminResolved = Number(raw.adminCount ?? raw.adminRebookingsCount ?? 0);
	return {
		...raw,
		stableKey: raw.staffId ?? `role-${raw.role}-${index}`,
		chairsideCount: chairsideResolved,
		adminCount: adminResolved,
		rebookingsCount: Number(raw.rebookingsCount ?? raw.rebookingCount ?? chairsideResolved + adminResolved),
		meetsTarget:
			typeof raw.meetsTarget === "boolean"
				? raw.meetsTarget
				: raw.retentionKpiStatus === "target_met" || raw.conversionRate >= CLINICAL_TARGET_PERCENT,
		chairsideResolved,
		adminResolved,
	};
}

