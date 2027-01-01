import { z } from "zod";

export interface RebookingSummary {
	readonly totalCompletedVisits: number;
	readonly totalRebookings: number;
	readonly rebookingRate: number | null;
	readonly doctorRebookingsCount: number;
	readonly adminRebookingsCount: number;
	readonly chairsideRetentionRate: number | null;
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
	readonly conversionRate: number | null;
	readonly meetsTarget?: boolean | undefined;
	readonly retentionKpiStatus?: "target_met" | "needs_improvement" | null | undefined;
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
	conversionRate: z.number().nullable(),
	meetsTarget: z.boolean().optional(),
	retentionKpiStatus: z.enum(["target_met", "needs_improvement"]).nullable().optional(),
	specialty: z.string().optional(),
});

export const rebookingApiPayloadSchema = z.object({
	summary: z
		.object({
			totalCompletedVisits: z.number(),
			totalRebookings: z.number(),
			rebookingRate: z.number().nullable(),
			doctorRebookingsCount: z.number(),
			adminRebookingsCount: z.number(),
			chairsideRetentionRate: z.number().nullable(),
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
				: raw.retentionKpiStatus === "target_met" ||
					(raw.conversionRate !== null && raw.conversionRate >= CLINICAL_TARGET_PERCENT),
		chairsideResolved,
		adminResolved,
	};
}

export const DEMO_REBOOKING_FALLBACK: {
	readonly summary: RebookingSummary;
	readonly staff: readonly NormalizedRebookingStaffStats[];
	readonly events: readonly RebookingAuditEvent[];
} = {
	summary: {
		totalCompletedVisits: 148,
		totalRebookings: 112,
		rebookingRate: 75.7,
		doctorRebookingsCount: 88,
		adminRebookingsCount: 24,
		chairsideRetentionRate: 78.6,
	},
	staff: [
		{
			staffId: "demo-rebooking-therapist",
			staffName: "Д-р Смирнова Елена Павловна",
			role: "doctor" as const,
			specialty: "Стоматолог-терапевт",
			completedVisitsCount: 64,
			rebookingsCount: 52,
			chairsideCount: 46,
			adminCount: 6,
			conversionRate: 81.3,
			meetsTarget: true,
		},
		{
			staffId: "demo-rebooking-orthopedist",
			staffName: "Д-р Ковалев Игорь Васильевич",
			role: "doctor" as const,
			specialty: "Стоматолог-ортопед",
			completedVisitsCount: 52,
			rebookingsCount: 41,
			chairsideCount: 33,
			adminCount: 8,
			conversionRate: 78.8,
			meetsTarget: true,
		},
		{
			staffId: "demo-rebooking-surgeon",
			staffName: "Д-р Белова Анна Сергеевна",
			role: "doctor" as const,
			specialty: "Стоматолог-хирург",
			completedVisitsCount: 32,
			rebookingsCount: 19,
			chairsideCount: 9,
			adminCount: 10,
			conversionRate: 59.4,
			meetsTarget: false,
		},
	].map((item, idx) => normalizeStaffItem(item, idx)),
	events: [
		{
			id: "ev-1",
			visitId: "v-101",
			patientName: "Алексеев М. В.",
			rebookedBy: "Д-р Смирнова Е. П.",
			timeDeltaMinutes: 4,
			creditedRole: "doctor",
			appointmentDate: "2026-11-28",
			attributionReason: "chairside_rebooking_under_15m",
			doctorName: "Д-р Смирнова Елена Павловна",
			specialty: "Терапия",
		},
		{
			id: "ev-2",
			visitId: "v-102",
			patientName: "Воронова К. С.",
			rebookedBy: "Администратор (Ресепшен)",
			timeDeltaMinutes: 28,
			creditedRole: "administrator",
			appointmentDate: "2026-11-25",
			attributionReason: "frontdesk_rebooking_over_15m",
			doctorName: "Д-р Ковалев Игорь Васильевич",
			specialty: "Ортопедия",
		},
		{
			id: "ev-3",
			visitId: "v-103",
			patientName: "Кузнецов Д. А.",
			rebookedBy: "Д-р Ковалев И. В.",
			timeDeltaMinutes: 0,
			creditedRole: "doctor",
			appointmentDate: "2026-12-02",
			attributionReason: "chairside_rebooking_under_15m",
			doctorName: "Д-р Ковалев Игорь Васильевич",
			specialty: "Ортопедия",
		},
	],
};
