import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	numeric,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { labOrders } from "./clinical/clinicalRulesModules/clinicalProtocolsTables.js";
import { treatmentPlans } from "./clinical/treatmentPlans/treatmentPlansTable.js";
import { patientPhotoProtocols, visits } from "./clinical/visitsSchema.js";
import { documentSignatures } from "./documents.js";
import { imagingStudies, radiologyAiFindings } from "./imaging.js";
import { orthoTreatmentCourses } from "./implantsAndOrtho.js";
import { patients } from "./patients.js";

export type DsdProportionTemplate =
	| "natural"
	| "hollywood"
	| "soft_oval"
	| "dominant_rect";

export type DsdTargetVitaShade =
	| "BL1"
	| "BL2"
	| "BL3"
	| "BL4"
	| "A1"
	| "A2"
	| "B1"
	| "B2";

export type DsdEnamelTranslucency = "HT" | "LT" | "MO" | "HO";
export type DsdComparisonMode = "split" | "side_by_side" | "overlay";

export type CephAnalysisMethod = "steiner" | "ricketts" | "bjork" | "mcnamara";
export type CephAnalysisStage =
	| "diagnostic"
	| "mid_treatment"
	| "retention"
	| "post_treatment";

export type OrthoActivationArch = "upper" | "lower" | "both";
export type AlignerDeviceType = "aligners" | "brackets";
export type AlignerTrackingStatus =
	| "pending_review"
	| "approved_next_stage"
	| "hold_wear_extra_days"
	| "urgent_visit_required"
	| "retake_photo";

export type AlignerDoctorVerdict =
	| "approved_next_stage"
	| "hold_wear_extra_days"
	| "urgent_visit_required"
	| "retake_photo";

export type OrthoTimelapseAudienceScope =
	| "patient_private"
	| "clinic_portfolio_public";
export type OrthoTimelapseCropPreset =
	| "intraoral_occlusal"
	| "smile_macro"
	| "full_face_blurred";
export type OrthoTimelapseFormat = "mp4" | "gif" | "collage_png";

export type GnathoOpeningTrajectory =
	| "straight"
	| "deviation_left"
	| "deviation_right"
	| "deflection_left"
	| "deflection_right"
	| "s_curve";

export type GnathoSplintType =
	| "michigan"
	| "repositioning"
	| "deprogrammer"
	| "night_guard";

export const dsdAestheticDesigns = pgTable(
	"dsd_aesthetic_designs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		sourcePhotoProtocolId: uuid("source_photo_protocol_id").references(
			() => patientPhotoProtocols.id,
			{ onDelete: "set null" },
		),
		sourcePhotoSlot: text("source_photo_slot").notNull().default("smile_front"),
		title: text("title").notNull().default("Дизайн улыбки"),
		calibrationScaleMmPerPx: numeric("calibration_scale_mm_per_px", {
			precision: 10,
			scale: 6,
		}).notNull(),
		interpupillaryAxisDeg: numeric("interpupillary_axis_deg", {
			precision: 6,
			scale: 3,
		})
			.notNull()
			.default("0"),
		incisalEdgeCurveJson: jsonb("incisal_edge_curve_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		toothProportionTemplate: text("tooth_proportion_template")
			.$type<DsdProportionTemplate>()
			.notNull()
			.default("natural"),
		targetVitaShade: text("target_vita_shade")
			.$type<DsdTargetVitaShade>()
			.notNull()
			.default("BL2"),
		enamelTranslucency: text("enamel_translucency")
			.$type<DsdEnamelTranslucency>()
			.notNull()
			.default("HT"),
		innerLipShadowOpacity: numeric("inner_lip_shadow_opacity", {
			precision: 4,
			scale: 3,
		})
			.notNull()
			.default("0.250"),
		previewRenderStorageKey: text("preview_render_storage_key"),
		comparisonMode: text("comparison_mode")
			.$type<DsdComparisonMode>()
			.notNull()
			.default("split"),
		exportedLabOrderId: uuid("exported_lab_order_id").references(
			() => labOrders.id,
			{ onDelete: "set null" },
		),
		exportedTreatmentPlanId: uuid("exported_treatment_plan_id").references(
			() => treatmentPlans.id,
			{ onDelete: "set null" },
		),
		estimatedTotalKopecks: bigint("estimated_total_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		showcasePublished: boolean("showcase_published").notNull().default(false),
		createdBy: uuid("created_by").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		orgPatientIdx: index("idx_dsd_aesthetic_designs_org_patient").on(
			table.organizationId,
			table.patientId,
			table.createdAt,
		),
	}),
);

export const cephAnalyses = pgTable(
	"ceph_analyses",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		studyId: uuid("study_id").references(() => imagingStudies.id, {
			onDelete: "set null",
		}),
		method: text("method")
			.$type<CephAnalysisMethod>()
			.notNull()
			.default("steiner"),
		stage: text("stage")
			.$type<CephAnalysisStage>()
			.notNull()
			.default("diagnostic"),
		rulerMmPerPx: numeric("ruler_mm_per_px", { precision: 10, scale: 6 }),
		landmarksJson: jsonb("landmarks_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		measurementsJson: jsonb("measurements_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		superpositionBaselineId: uuid("superposition_baseline_id"),
		aiCriticFindingId: uuid("ai_critic_finding_id").references(
			() => radiologyAiFindings.id,
			{ onDelete: "set null" },
		),
		advisoryNotesJson: jsonb("advisory_notes_json")
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		doctorVerifiedAt: timestamp("doctor_verified_at", { withTimezone: true }),
		doctorVerifiedBy: uuid("doctor_verified_by").references(() => users.id, {
			onDelete: "set null",
		}),
		notes: text("notes"),
		createdBy: uuid("created_by").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		orgPatientIdx: index("idx_ceph_analyses_org_patient").on(
			table.organizationId,
			table.patientId,
			table.createdAt,
		),
	}),
);

export const orthoActivationLogs = pgTable(
	"ortho_activation_logs",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		courseId: uuid("course_id").references(() => orthoTreatmentCourses.id, {
			onDelete: "restrict",
		}),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		performedByUserId: uuid("performed_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		arch: text("arch")
			.$type<OrthoActivationArch>()
			.notNull()
			.default("both"),
		activationDate: timestamp("activation_date", { withTimezone: true })
			.notNull()
			.defaultNow(),
		upperWireSpec: text("upper_wire_spec"),
		lowerWireSpec: text("lower_wire_spec"),
		alignerStepNumber: integer("aligner_step_number"),
		elasticsConfig: text("elastics_config"),
		iprPerformedJson: jsonb("ipr_performed_json")
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		iprTotalMm: numeric("ipr_total_mm", { precision: 6, scale: 2 })
			.notNull()
			.default("0"),
		iprSoftWarning: boolean("ipr_soft_warning").notNull().default(false),
		attachmentsJson: jsonb("attachments_json")
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		tadPositionsFdi: text("tad_positions_fdi")
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		retentionPlan: text("retention_plan"),
		milestoneFeeKopecks: bigint("milestone_fee_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		consumablesWrittenOff: boolean("consumables_written_off")
			.notNull()
			.default(false),
		nextActivationDueAt: timestamp("next_activation_due_at", {
			withTimezone: true,
		}),
		notes: text("notes"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		orgPatientIdx: index("idx_ortho_activation_logs_org_patient").on(
			table.organizationId,
			table.patientId,
			table.activationDate,
		),
	}),
);

export const patientAlignerHomeCheckins = pgTable(
	"patient_aligner_home_checkins",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		orthoCourseId: uuid("ortho_course_id").references(
			() => orthoTreatmentCourses.id,
			{ onDelete: "set null" },
		),
		alignerStep: integer("aligner_step").notNull().default(1),
		deviceType: text("device_type")
			.$type<AlignerDeviceType>()
			.notNull()
			.default("aligners"),
		photoFrontKey: text("photo_front_key"),
		photoLeftKey: text("photo_left_key"),
		photoRightKey: text("photo_right_key"),
		angleFrontStorageKey: text("angle_front_storage_key"),
		angleLeftStorageKey: text("angle_left_storage_key"),
		angleRightStorageKey: text("angle_right_storage_key"),
		dhashFront: text("dhash_front"),
		dhashLeft: text("dhash_left"),
		dhashRight: text("dhash_right"),
		blurVarianceFront: numeric("blur_variance_front", {
			precision: 10,
			scale: 2,
		}),
		blurVarianceLeft: numeric("blur_variance_left", {
			precision: 10,
			scale: 2,
		}),
		blurVarianceRight: numeric("blur_variance_right", {
			precision: 10,
			scale: 2,
		}),
		patientPainScore: integer("patient_pain_score"),
		fitStatus: text("fit_status").notNull().default("pending_review"),
		trackingStatus: text("tracking_status")
			.$type<AlignerTrackingStatus>()
			.notNull()
			.default("pending_review"),
		doctorVerdict: text("doctor_verdict").$type<AlignerDoctorVerdict | null>(),
		doctorFeedback: text("doctor_feedback"),
		doctorComment: text("doctor_comment"),
		annotationsJson: jsonb("annotations_json")
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		reviewedBy: uuid("reviewed_by").references(() => users.id, {
			onDelete: "set null",
		}),
		reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
		verdictDecidedAt: timestamp("verdict_decided_at", { withTimezone: true }),
		verdictDecidedBy: uuid("verdict_decided_by").references(() => users.id, {
			onDelete: "set null",
		}),
		nextStageUnlocked: boolean("next_stage_unlocked").notNull().default(false),
		pushOutboxId: uuid("push_outbox_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		inboxIdx: index("idx_aligner_home_checkins_inbox").on(
			table.organizationId,
			table.trackingStatus,
			table.createdAt,
		),
		patientIdx: index("idx_aligner_home_checkins_patient").on(
			table.organizationId,
			table.patientId,
			table.createdAt,
		),
	}),
);

export const orthoTimelapseExports = pgTable(
	"ortho_timelapse_exports",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		courseId: uuid("course_id").references(() => orthoTreatmentCourses.id, {
			onDelete: "set null",
		}),
		audienceScope: text("audience_scope")
			.$type<OrthoTimelapseAudienceScope>()
			.notNull()
			.default("patient_private"),
		consentSignatureId: uuid("consent_signature_id").references(
			() => documentSignatures.id,
			{ onDelete: "restrict" },
		),
		consentRevokedAt: timestamp("consent_revoked_at", { withTimezone: true }),
		eyeBlurApplied: boolean("eye_blur_applied").notNull().default(true),
		cropPreset: text("crop_preset")
			.$type<OrthoTimelapseCropPreset>()
			.notNull()
			.default("intraoral_occlusal"),
		frameIdsJson: jsonb("frame_ids_json")
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		exportFormat: text("export_format")
			.$type<OrthoTimelapseFormat>()
			.notNull()
			.default("mp4"),
		storageKey: text("storage_key"),
		createdBy: uuid("created_by").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		orgPatientIdx: index("idx_ortho_timelapse_exports_org_patient").on(
			table.organizationId,
			table.patientId,
			table.createdAt,
		),
	}),
);

export const gnathoTmjAssessments = pgTable(
	"gnatho_tmj_assessments",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		vasPainScore: integer("vas_pain_score").notNull().default(0),
		maxOpeningMm: numeric("max_opening_mm", { precision: 5, scale: 2 }),
		openingTrajectory: text("opening_trajectory")
			.$type<GnathoOpeningTrajectory>()
			.notNull()
			.default("straight"),
		tmjNoisesJson: jsonb("tmj_noises_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		musclePalpationJson: jsonb("muscle_palpation_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		occlusiogramContactsJson: jsonb("occlusiogram_contacts_json")
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		centricRelationNote: text("centric_relation_note"),
		splintType: text("splint_type").$type<GnathoSplintType | null>(),
		splintLabOrderId: uuid("splint_lab_order_id").references(
			() => labOrders.id,
			{ onDelete: "set null" },
		),
		prostheticPlanId: uuid("prosthetic_plan_id").references(
			() => treatmentPlans.id,
			{ onDelete: "set null" },
		),
		splintFeeKopecks: bigint("splint_fee_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		notes: text("notes"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => ({
		orgPatientIdx: index("idx_gnatho_tmj_assessments_org_patient").on(
			table.organizationId,
			table.patientId,
			table.createdAt,
		),
	}),
);

export type DsdAestheticDesignRow = typeof dsdAestheticDesigns.$inferSelect;
export type NewDsdAestheticDesignRow = typeof dsdAestheticDesigns.$inferInsert;
export type CephAnalysisRow = typeof cephAnalyses.$inferSelect;
export type NewCephAnalysisRow = typeof cephAnalyses.$inferInsert;
export type OrthoActivationLogRow = typeof orthoActivationLogs.$inferSelect;
export type NewOrthoActivationLogRow = typeof orthoActivationLogs.$inferInsert;
export type PatientAlignerHomeCheckinRow =
	typeof patientAlignerHomeCheckins.$inferSelect;
export type NewPatientAlignerHomeCheckinRow =
	typeof patientAlignerHomeCheckins.$inferInsert;
export type OrthoTimelapseExportRow = typeof orthoTimelapseExports.$inferSelect;
export type NewOrthoTimelapseExportRow = typeof orthoTimelapseExports.$inferInsert;
export type GnathoTmjAssessmentRow = typeof gnathoTmjAssessments.$inferSelect;
export type NewGnathoTmjAssessmentRow = typeof gnathoTmjAssessments.$inferInsert;
