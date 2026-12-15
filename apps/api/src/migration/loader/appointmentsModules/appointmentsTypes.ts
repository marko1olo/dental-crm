import type { MigrationSyncMode } from "@dental/shared";
import type { appointments } from "../../../db/schema.js";
import type { TenantDb } from "../../../db/rls.js";
import type { MigrationLinkResolver } from "../linkResolver.js";
import type { LoadOutcome, MigrationTimeZone, StagedRow } from "../types.js";

export type AppointmentStatus = NonNullable<
	typeof appointments.$inferInsert.status
>;

export interface LoadAppointmentsInput {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
}

export interface LoadVisitsInput {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
	timeZone?: MigrationTimeZone | undefined;
	existingTx?: TenantDb | undefined;
}

export interface PreparedAppointment {
	row: StagedRow;
	sourceEntityId: string;
	patientId: string;
	doctorUserId: string | null;
	chairId: string | null;
	status: AppointmentStatus;
	startsAt: Date;
	endsAt: Date;
	reason: string | null;
	comment: string | null;
	toothNumber: number | null;
	diagnosisMkb10: string | null;
	isHistorical: boolean;
}

export interface PreparedVisit {
	row: StagedRow;
	sourceEntityId: string;
	patientId: string;
	patientName: string;
	appointmentId: string | null;
	doctorId: string | null;
	complaint: string | null;
	anamnesis: string | null;
	objectiveStatus: string | null;
	diagnosis: string | null;
	icd10Code: string | null;
	toothCode: string | null;
	treatmentPlanText: string | null;
	doctorSummary: string;
	signedAt: Date | null;
}

export interface PreparedRowsBatch<T> {
	prepared: T[];
	unlinkedQuarantineIds: string[];
}

export type AppointmentLookupResolver = Pick<
	MigrationLinkResolver,
	"resolvePatient" | "resolveDoctor" | "resolveClinicId" | "resolveChairId"
>;

export type VisitLookupResolver = Pick<
	MigrationLinkResolver,
	"resolvePatient" | "resolveDoctor" | "resolveAppointmentId"
>;
