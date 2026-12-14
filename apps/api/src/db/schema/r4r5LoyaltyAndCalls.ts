import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { appointments } from "./schedule/appointmentsTable.js";
import { clinics, organizations, users } from "./auth.js";
import { payments } from "./billing.js";
import { serviceCatalogItems, treatmentPlans, visits } from "./clinical.js";
import { communicationEvents } from "./communications.js";
import { cashBoxes } from "./finance.js";
import { interBranchClearingEntries } from "./network.js";
import { familyGroups, patients } from "./patients.js";
import { autopilotSequences, waitlistSlotOffers } from "./r2r3RevenueAutopilot.js";

export type CallAiSttStatus =
	| "pending"
	| "skipped_short"
	| "skipped_staff"
	| "skipped_spam"
	| "skipped_silence"
	| "skipped_too_large"
	| "skipped_quota"
	| "transcribed_native"
	| "transcribed_gemini"
	| "failed";

export type CallAiRescueStatus =
	| "none"
	| "suggested"
	| "sent"
	| "booked"
	| "dismissed";

export const callAiAnalyses = pgTable(
	"call_ai_analyses",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		communicationEventId: uuid("communication_event_id")
			.notNull()
			.references(() => communicationEvents.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		phoneE164: text("phone_e164").notNull(),
		callDirection: text("call_direction").notNull().default("inbound"),
		durationSeconds: integer("duration_seconds").notNull().default(0),
		sttStatus: text("stt_status").$type<CallAiSttStatus>().notNull().default("pending"),
		skipReason: text("skip_reason"),
		aiPrivacyMaskedUsed: boolean("ai_privacy_masked_used").notNull().default(true),
		transcriptText: text("transcript_text"),
		callIntent: text("call_intent"),
		outcome: text("outcome"),
		requestedServiceCategory: text("requested_service_category"),
		requestedServiceLabel: text("requested_service_label"),
		estimatedLostKopecks: bigint("estimated_lost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		coachingScoreTotal: smallint("coaching_score_total"),
		coachingChecklistJson: jsonb("coaching_checklist_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		lossReasonSummary: text("loss_reason_summary"),
		rescueDraftText: text("rescue_draft_text"),
		rescueStatus: text("rescue_status").$type<CallAiRescueStatus>().notNull().default("none"),
		rescuedAppointmentId: uuid("rescued_appointment_id").references(() => appointments.id, {
			onDelete: "set null",
		}),
		analyzedAt: timestamp("analyzed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => ({
		orgEventUnique: uniqueIndex("call_ai_analyses_org_event_uidx").on(
			t.organizationId,
			t.communicationEventId,
		),
		orgOutcomeCreatedIdx: index("call_ai_analyses_org_outcome_created_idx").on(
			t.organizationId,
			t.outcome,
			t.createdAt.desc(),
		),
		orgRescueCreatedIdx: index("call_ai_analyses_org_rescue_created_idx").on(
			t.organizationId,
			t.rescueStatus,
			t.createdAt.desc(),
		),
	}),
);

export type RevenueAttributionKind =
	| "autopilot_sequence"
	| "gap_filler"
	| "missed_call_rescue"
	| "call_ai_rescue"
	| "marketing_utm"
	| "referral";

export const revenueAttributionEvents = pgTable(
	"revenue_attribution_events",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		paymentId: uuid("payment_id").references(() => payments.id, {
			onDelete: "restrict",
		}),
		appointmentId: uuid("appointment_id").references(() => appointments.id, {
			onDelete: "set null",
		}),
		treatmentPlanId: uuid("treatment_plan_id").references(() => treatmentPlans.id, {
			onDelete: "set null",
		}),
		sourceChannel: text("source_channel").notNull(),
		attributionKind: text("attribution_kind")
			.$type<RevenueAttributionKind>()
			.notNull()
			.default("autopilot_sequence"),
		sequenceId: uuid("sequence_id").references(() => autopilotSequences.id, {
			onDelete: "set null",
		}),
		waitlistOfferId: uuid("waitlist_offer_id").references(() => waitlistSlotOffers.id, {
			onDelete: "set null",
		}),
		callAiAnalysisId: uuid("call_ai_analysis_id").references(() => callAiAnalyses.id, {
			onDelete: "set null",
		}),
		utmSource: text("utm_source"),
		utmMedium: text("utm_medium"),
		utmCampaign: text("utm_campaign"),
		yclid: text("yclid"),
		vkClickId: text("vk_click_id"),
		grossAmountKopecks: bigint("gross_amount_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundedKopecks: bigint("refunded_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		attributedAt: timestamp("attributed_at", { withTimezone: true }).notNull().defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => ({
		orgPaymentUnique: uniqueIndex("revenue_attribution_events_org_payment_uidx")
			.on(t.organizationId, t.paymentId)
			.where(sql`${t.paymentId} IS NOT NULL`),
		orgAttributedIdx: index("revenue_attribution_events_org_attributed_idx").on(
			t.organizationId,
			t.attributedAt.desc(),
		),
		orgChannelAttributedIdx: index("revenue_attribution_events_org_channel_attributed_idx").on(
			t.organizationId,
			t.sourceChannel,
			t.attributedAt.desc(),
		),
	}),
);

export type PatientAbonementStatus = "active" | "exhausted" | "expired" | "refunded";

export const patientAbonements = pgTable(
	"patient_abonements",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		sellingClinicId: uuid("selling_clinic_id")
			.notNull()
			.references(() => clinics.id),
		sellingLegalInn: text("selling_legal_inn").notNull(),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		familyGroupId: uuid("family_group_id").references(() => familyGroups.id, {
			onDelete: "set null",
		}),
		serviceCatalogItemId: uuid("service_catalog_item_id").references(
			() => serviceCatalogItems.id,
			{ onDelete: "set null" },
		),
		title: text("title").notNull(),
		totalUnits: integer("total_units").notNull(),
		remainingUnits: integer("remaining_units").notNull(),
		purchasePriceKopecks: bigint("purchase_price_kopecks", { mode: "bigint" }).notNull(),
		unitAllocatedKopecks: bigint("unit_allocated_kopecks", { mode: "bigint" }).notNull(),
		lastUnitAllocatedKopecks: bigint("last_unit_allocated_kopecks", {
			mode: "bigint",
		}).notNull(),
		listPricePerUnitKopecks: bigint("list_price_per_unit_kopecks", {
			mode: "bigint",
		}).notNull(),
		paymentMethod: text("payment_method").notNull().default("card"),
		cashBoxId: uuid("cash_box_id").references(() => cashBoxes.id, {
			onDelete: "set null",
		}),
		purchasePaymentId: uuid("purchase_payment_id").references(() => payments.id, {
			onDelete: "set null",
		}),
		earnedBonusPoints: bigint("earned_bonus_points", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundedKopecks: bigint("refunded_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		refundPaymentId: uuid("refund_payment_id").references(() => payments.id, {
			onDelete: "set null",
		}),
		allowFamilyMembers: boolean("allow_family_members").notNull().default(false),
		status: text("status").$type<PatientAbonementStatus>().notNull().default("active"),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => ({
		orgPatientStatusIdx: index("patient_abonements_org_patient_status_idx").on(
			t.organizationId,
			t.patientId,
			t.status,
		),
		orgFamilyStatusIdx: index("patient_abonements_org_family_status_idx").on(
			t.organizationId,
			t.familyGroupId,
			t.status,
		),
	}),
);

export const patientAbonementUsages = pgTable(
	"patient_abonement_usages",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		abonementId: uuid("abonement_id")
			.notNull()
			.references(() => patientAbonements.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		redeemingClinicId: uuid("redeeming_clinic_id")
			.notNull()
			.references(() => clinics.id),
		sellingLegalInn: text("selling_legal_inn").notNull(),
		redeemingLegalInn: text("redeeming_legal_inn").notNull(),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		appointmentId: uuid("appointment_id").references(() => appointments.id, {
			onDelete: "set null",
		}),
		doctorUserId: uuid("doctor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		unitsDeducted: integer("units_deducted").notNull().default(1),
		allocatedRevenueKopecks: bigint("allocated_revenue_kopecks", {
			mode: "bigint",
		}).notNull(),
		listPriceSnapshotKopecks: bigint("list_price_snapshot_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		clearingEntryId: uuid("clearing_entry_id").references(
			() => interBranchClearingEntries.id,
			{ onDelete: "set null" },
		),
		isReversed: boolean("is_reversed").notNull().default(false),
		reversedAt: timestamp("reversed_at", { withTimezone: true }),
		reversedReason: text("reversed_reason"),
		redeemedAt: timestamp("redeemed_at", { withTimezone: true }).notNull().defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => ({
		orgAbonementRevIdx: index("patient_abonement_usages_org_abonement_rev_idx").on(
			t.organizationId,
			t.abonementId,
			t.isReversed,
		),
		orgDoctorRedeemedIdx: index("patient_abonement_usages_org_doctor_redeemed_idx").on(
			t.organizationId,
			t.doctorUserId,
			t.redeemedAt,
		),
	}),
);

export type ClinicalHandoffUrgency = "urgent" | "routine" | "planned";
export type ClinicalHandoffStatus = "pending" | "scheduled" | "completed" | "declined" | "lost";

export const internalClinicalHandoffs = pgTable(
	"internal_clinical_handoffs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		treatmentPlanId: uuid("treatment_plan_id").references(() => treatmentPlans.id, {
			onDelete: "set null",
		}),
		fromDoctorId: uuid("from_doctor_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		toDoctorId: uuid("to_doctor_id").references(() => users.id, {
			onDelete: "set null",
		}),
		targetSpecialty: text("target_specialty").notNull(),
		urgency: text("urgency").$type<ClinicalHandoffUrgency>().notNull().default("routine"),
		reason: text("reason").notNull(),
		status: text("status").$type<ClinicalHandoffStatus>().notNull().default("pending"),
		linkedAppointmentId: uuid("linked_appointment_id").references(() => appointments.id, {
			onDelete: "set null",
		}),
		slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => ({
		orgStatusCreatedIdx: index("internal_clinical_handoffs_org_status_created_idx").on(
			t.organizationId,
			t.status,
			t.createdAt.desc(),
		),
		orgToDoctorStatusIdx: index("internal_clinical_handoffs_org_to_doctor_status_idx").on(
			t.organizationId,
			t.toDoctorId,
			t.status,
		),
	}),
);

export type OfflineConversionPlatform =
	| "yandex_metrika"
	| "vk_ads"
	| "roistat"
	| "calltouch";

export type OfflineConversionExportStatus =
	| "queued"
	| "exported"
	| "failed"
	| "skipped_no_client_id";

export const offlineConversionExports = pgTable(
	"offline_conversion_exports",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		paymentId: uuid("payment_id")
			.notNull()
			.references(() => payments.id, { onDelete: "restrict" }),
		platform: text("platform").$type<OfflineConversionPlatform>().notNull(),
		externalClientId: text("external_client_id"),
		conversionTarget: text("conversion_target").notNull().default("paid_visit"),
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull(),
		currency: text("currency").notNull().default("RUB"),
		eventTimestamp: timestamp("event_timestamp", { withTimezone: true }).notNull(),
		exportStatus: text("export_status")
			.$type<OfflineConversionExportStatus>()
			.notNull()
			.default("queued"),
		attempts: integer("attempts").notNull().default(0),
		lastError: text("last_error"),
		exportedAt: timestamp("exported_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => ({
		orgPaymentPlatformUnique: uniqueIndex(
			"offline_conversion_exports_org_payment_platform_uidx",
		).on(t.organizationId, t.paymentId, t.platform),
		orgStatusCreatedIdx: index("offline_conversion_exports_org_status_created_idx").on(
			t.organizationId,
			t.exportStatus,
			t.createdAt,
		),
	}),
);

export type CallAiAnalysisRow = typeof callAiAnalyses.$inferSelect;
export type NewCallAiAnalysisRow = typeof callAiAnalyses.$inferInsert;
export type RevenueAttributionEventRow = typeof revenueAttributionEvents.$inferSelect;
export type NewRevenueAttributionEventRow = typeof revenueAttributionEvents.$inferInsert;
export type PatientAbonementRow = typeof patientAbonements.$inferSelect;
export type NewPatientAbonementRow = typeof patientAbonements.$inferInsert;
export type PatientAbonementUsageRow = typeof patientAbonementUsages.$inferSelect;
export type NewPatientAbonementUsageRow = typeof patientAbonementUsages.$inferInsert;
export type InternalClinicalHandoffRow = typeof internalClinicalHandoffs.$inferSelect;
export type NewInternalClinicalHandoffRow = typeof internalClinicalHandoffs.$inferInsert;
export type OfflineConversionExportRow = typeof offlineConversionExports.$inferSelect;
export type NewOfflineConversionExportRow = typeof offlineConversionExports.$inferInsert;
