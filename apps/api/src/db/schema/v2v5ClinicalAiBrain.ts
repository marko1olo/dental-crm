import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	numeric,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { visits } from "./clinical/visitsSchema.js";
import { copilotSessions } from "./copilot.js";
import { imagingStudies, radiologyAiFindings } from "./imaging.js";

export type DoctorDiaryTone =
	| "concise_clinical"
	| "detailed_academic"
	| "patient_friendly";

export type DoctorDiaryBrevity = "terse" | "standard" | "extended";

export interface DoctorComboTriple {
	diagnosisCode: string;
	serviceCode: string;
	serviceTitle: string;
	usageCount: number;
}

export interface DoctorPreferredTemplate {
	title: string;
	category: string;
	snippet: string;
}

export const doctorClinicalStyleProfiles = pgTable(
	"doctor_clinical_style_profiles",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral doctor AI style preferences
			.references(() => organizations.id, { onDelete: "cascade" }),
		doctorId: uuid("doctor_id")
			.notNull()
			// SAFE CASCADE: ephemeral doctor AI style preferences
			.references(() => users.id, { onDelete: "cascade" }),
		preferredAnesthesiaCode: text("preferred_anesthesia_code"),
		preferredCompositeBrand: text("preferred_composite_brand"),
		preferredImplantSystem: text("preferred_implant_system"),
		diaryTone: text("diary_tone")
			.$type<DoctorDiaryTone>()
			.notNull()
			.default("concise_clinical"),
		diaryBrevity: text("diary_brevity")
			.$type<DoctorDiaryBrevity>()
			.notNull()
			.default("standard"),
		defaultMaterialsJson: jsonb("default_materials_json")
			.$type<Record<string, string>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		topComboTriplesJson: jsonb("top_combo_triples_json")
			.$type<DoctorComboTriple[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		preferredTemplatesJson: jsonb("preferred_templates_json")
			.$type<DoctorPreferredTemplate[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		learnedSummaryText: text("learned_summary_text").notNull().default(""),
		stylePromptHint: text("style_prompt_hint").notNull().default(""),
		sampleVisitsCount: integer("sample_visits_count").notNull().default(0),
		isFrozenByDoctor: boolean("is_frozen_by_doctor").notNull().default(false),
		lastRecomputedAt: timestamp("last_recomputed_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgDoctorUnique: unique(
			"doctor_clinical_style_profiles_org_doctor_uq",
		).on(t.organizationId, t.doctorId),
		orgDoctorIdx: index("idx_doctor_clinical_style_profiles_org_doctor").on(
			t.organizationId,
			t.doctorId,
		),
	}),
);

export type RadiologyClinicianVerdict =
	| "confirmed"
	| "rejected_false_positive"
	| "reclassified"
	| "missed_by_ai";

export interface RadiologyCorrectedBbox {
	x: number;
	y: number;
	width: number;
	height: number;
}

export const radiologyAiFeedback = pgTable(
	"radiology_ai_feedback",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		imagingStudyId: uuid("imaging_study_id")
			.notNull()
			.references(() => imagingStudies.id, { onDelete: "restrict" }),
		findingId: uuid("finding_id").references(() => radiologyAiFindings.id, {
			onDelete: "set null",
		}),
		doctorId: uuid("doctor_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		deviceModel: text("device_model").notNull().default("unknown_device"),
		modality: text("modality").notNull().default("radiograph_2d"),
		fdiTooth: text("fdi_tooth"),
		originalClass: text("original_class").notNull(),
		originalConfidence: numeric("original_confidence", {
			precision: 4,
			scale: 3,
		}).notNull(),
		clinicianVerdict: text("clinician_verdict")
			.$type<RadiologyClinicianVerdict>()
			.notNull(),
		correctedClass: text("corrected_class"),
		correctedBboxJson: jsonb("corrected_bbox_json").$type<RadiologyCorrectedBbox | null>(),
		clinicalNote: text("clinical_note"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgStudyIdx: index("idx_radiology_ai_feedback_org_study").on(
			t.organizationId,
			t.imagingStudyId,
			t.createdAt,
		),
		orgDeviceIdx: index("idx_radiology_ai_feedback_org_device").on(
			t.organizationId,
			t.deviceModel,
			t.originalClass,
		),
	}),
);

export type AiUndoEntityType =
	| "tooth_states"
	| "visits"
	| "treatment_items"
	| "patient_invoices"
	| "appointments"
	| "patient_ct_plannings"
	| "cbct_implant_plans";

export type AiUndoOperationKind = "insert" | "update" | "delete";

export type AiUndoStatus =
	| "applied"
	| "reverted"
	| "skipped_manual_override"
	| "locked_by_sign"
	| "locked_by_payment";

export const aiActionUndoLedger = pgTable(
	"ai_action_undo_ledger",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		undoBatchId: uuid("undo_batch_id").notNull(),
		copilotSessionId: uuid("copilot_session_id").references(
			() => copilotSessions.id,
			{ onDelete: "set null" },
		),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		patientId: uuid("patient_id"),
		doctorId: uuid("doctor_id")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		toolName: text("tool_name").notNull(),
		actionSummaryRu: text("action_summary_ru").notNull(),
		entityType: text("entity_type").$type<AiUndoEntityType>().notNull(),
		entityId: text("entity_id").notNull(),
		operationKind: text("operation_kind")
			.$type<AiUndoOperationKind>()
			.notNull()
			.default("update"),
		beforeSnapshotJson: jsonb("before_snapshot_json").$type<Record<
			string,
			unknown
		> | null>(),
		afterSnapshotJson: jsonb("after_snapshot_json")
			.$type<Record<string, unknown>>()
			.notNull(),
		expectedAfterHash: text("expected_after_hash").notNull(),
		status: text("status")
			.$type<AiUndoStatus>()
			.notNull()
			.default("applied"),
		revertedAt: timestamp("reverted_at", { withTimezone: true }),
		revertedBy: uuid("reverted_by").references(() => users.id, {
			onDelete: "set null",
		}),
		expiresAt: timestamp("expires_at", { withTimezone: true })
			.notNull()
			.default(sql`(now() + interval '24 hours')`),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgBatchIdx: index("idx_ai_action_undo_ledger_org_batch").on(
			t.organizationId,
			t.undoBatchId,
			t.createdAt,
		),
		orgVisitActiveIdx: index("idx_ai_action_undo_ledger_org_visit_active").on(
			t.organizationId,
			t.visitId,
			t.createdAt,
		),
	}),
);

export type AmbientSpeakerRole = "doctor" | "patient" | "assistant";

export const visitAmbientEvidence = pgTable(
	"visit_ambient_evidence",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id")
			.notNull()
			.references(() => visits.id, { onDelete: "restrict" }),
		diaryField: text("diary_field").notNull(),
		targetEntityType: text("target_entity_type"),
		targetEntityId: text("target_entity_id"),
		transcriptChunkId: text("transcript_chunk_id").notNull(),
		speakerRole: text("speaker_role")
			.$type<AmbientSpeakerRole>()
			.notNull()
			.default("doctor"),
		quoteText: text("quote_text").notNull(),
		startMs: integer("start_ms").notNull(),
		endMs: integer("end_ms").notNull(),
		confidence: numeric("confidence", { precision: 4, scale: 3 })
			.notNull()
			.default("0.900"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgVisitIdx: index("idx_visit_ambient_evidence_org_visit").on(
			t.organizationId,
			t.visitId,
			t.startMs,
		),
	}),
);
