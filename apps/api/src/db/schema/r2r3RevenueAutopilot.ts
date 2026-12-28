import { sql } from "drizzle-orm";
import {
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { clinics, organizations, users } from "./auth.js";
import { communicationOutbox, communicationTasks } from "./communications/campaignsSchema.js";
import { patients } from "./patientsSchema/patientCore.js";
import { appointments, appointmentWaitlists } from "./schedule/appointmentsTable.js";
import { chairs } from "./schedule/chairsTable.js";

export const autopilotSequences = pgTable(
	"autopilot_sequences",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		sequenceKind: text("sequence_kind").notNull(),
		entityType: text("entity_type").notNull(),
		entityId: uuid("entity_id").notNull(),
		status: text("status").notNull().default("active"),
		currentStep: integer("current_step").notNull().default(0),
		nextStepAt: timestamp("next_step_at", { withTimezone: true }),
		snoozeUntil: timestamp("snooze_until", { withTimezone: true }),
		stopReason: text("stop_reason"),
		experimentId: text("experiment_id"),
		experimentVariant: text("experiment_variant"),
		metadataJson: jsonb("metadata_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		index("autopilot_sequences_due_idx")
			.on(t.organizationId, t.status, t.nextStepAt)
			.where(sql`${t.status} = 'active'`),
		index("autopilot_sequences_org_patient_idx").on(
			t.organizationId,
			t.patientId,
		),
		index("autopilot_sequences_patient_id_idx").on(t.patientId),
		index("autopilot_sequences_clinic_id_idx").on(t.clinicId),
	],
);

export const waitlistSlotOffers = pgTable(
	"waitlist_slot_offers",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		sourceAppointmentId: uuid("source_appointment_id")
			.notNull()
			// SAFE CASCADE: ephemeral waitlist slot offer tied to appointment
			.references(() => appointments.id, { onDelete: "cascade" }),
		cancelledPatientId: uuid("cancelled_patient_id").references(
			() => patients.id,
			{ onDelete: "set null" },
		),
		doctorUserId: uuid("doctor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		chairId: uuid("chair_id").references(() => chairs.id, {
			onDelete: "set null",
		}),
		slotStartsAt: timestamp("slot_starts_at", { withTimezone: true }).notNull(),
		slotEndsAt: timestamp("slot_ends_at", { withTimezone: true }).notNull(),
		sourceTrigger: text("source_trigger").notNull(),
		status: text("status").notNull().default("pending_match"),
		currentWave: integer("current_wave").notNull().default(0),
		maxWaves: integer("max_waves").notNull().default(3),
		nextWaveAt: timestamp("next_wave_at", { withTimezone: true }),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		winnerClaimId: uuid("winner_claim_id"),
		bookedAppointmentId: uuid("booked_appointment_id").references(
			() => appointments.id,
			{ onDelete: "set null" },
		),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		unique("waitlist_slot_offers_org_source_uniq").on(
			t.organizationId,
			t.sourceAppointmentId,
		),
		index("waitlist_slot_offers_open_idx").on(
			t.organizationId,
			t.status,
			t.nextWaveAt,
		),
	],
);

export const waitlistSlotOfferClaims = pgTable(
	"waitlist_slot_offer_claims",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		offerId: uuid("offer_id")
			.notNull()
			// SAFE CASCADE: ephemeral waitlist slot offer claim
			.references(() => waitlistSlotOffers.id, { onDelete: "cascade" }),
		patientId: uuid("patient_id")
			.notNull()
			// SAFE CASCADE: ephemeral waitlist slot offer claim
			.references(() => patients.id, { onDelete: "cascade" }),
		waitlistEntryId: uuid("waitlist_entry_id").references(
			() => appointmentWaitlists.id,
			{ onDelete: "set null" },
		),
		moveFromAppointmentId: uuid("move_from_appointment_id").references(
			() => appointments.id,
			{ onDelete: "set null" },
		),
		candidatePool: text("candidate_pool").notNull(),
		priorityScore: integer("priority_score").notNull().default(0),
		waveNumber: integer("wave_number").notNull().default(1),
		shortCode: text("short_code").notNull(),
		channel: text("channel").notNull(),
		outboxId: uuid("outbox_id").references(() => communicationOutbox.id, {
			onDelete: "set null",
		}),
		providerMessageId: text("provider_message_id"),
		status: text("status").notNull().default("sent"),
		respondedAt: timestamp("responded_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		unique("waitlist_slot_offer_claims_short_code_uniq").on(t.shortCode),
		unique("waitlist_slot_offer_claims_offer_patient_uniq").on(
			t.organizationId,
			t.offerId,
			t.patientId,
		),
	],
);

export const npsFeedbackResponses = pgTable(
	"nps_feedback_responses",
	{
		id: uuid("id").default(sql`uuidv7()`).primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		appointmentId: uuid("appointment_id").references(() => appointments.id, {
			onDelete: "set null",
		}),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		doctorUserId: uuid("doctor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		channel: text("channel").notNull(),
		rating: integer("rating").notNull(),
		comment: text("comment"),
		shieldOutcome: text("shield_outcome").notNull(),
		routedPlatform: text("routed_platform"),
		escalationTaskId: uuid("escalation_task_id").references(
			() => communicationTasks.id,
			{ onDelete: "set null" },
		),
		escalationSlaDueAt: timestamp("escalation_sla_due_at", {
			withTimezone: true,
		}),
		acknowledgedByUserId: uuid("acknowledged_by_user_id").references(
			() => users.id,
			{ onDelete: "set null" },
		),
		acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		resolutionNote: text("resolution_note"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		index("nps_feedback_org_created_idx").on(
			t.organizationId,
			t.createdAt.desc(),
		),
		index("nps_feedback_org_platform_day_idx")
			.on(t.organizationId, t.routedPlatform, t.createdAt.desc())
			.where(sql`${t.routedPlatform} IS NOT NULL`),
	],
);

export type AutopilotSequenceRow = typeof autopilotSequences.$inferSelect;
export type NewAutopilotSequenceRow = typeof autopilotSequences.$inferInsert;
export type WaitlistSlotOfferRow = typeof waitlistSlotOffers.$inferSelect;
export type NewWaitlistSlotOfferRow = typeof waitlistSlotOffers.$inferInsert;
export type WaitlistSlotOfferClaimRow =
	typeof waitlistSlotOfferClaims.$inferSelect;
export type NewWaitlistSlotOfferClaimRow =
	typeof waitlistSlotOfferClaims.$inferInsert;
export type NpsFeedbackResponseRow = typeof npsFeedbackResponses.$inferSelect;
export type NewNpsFeedbackResponseRow = typeof npsFeedbackResponses.$inferInsert;
