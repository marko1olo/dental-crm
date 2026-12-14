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
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { labOrders } from "./clinical/clinicalRulesModules/clinicalProtocolsTables.js";
import { imagingStudies } from "./imaging.js";
import { patientImplantPassports } from "./implantsAndOrtho.js";
import { dentalLabPartners } from "./labExchange.js";
import { patients } from "./patients.js";

export type CbctStlJaw = "maxilla" | "mandible";
export type CbctStlScanFormat = "stl" | "ply";
export type CbctStlRegistrationMode =
	| "three_point_kabsch_icp"
	| "dual_scan_fiducials"
	| "manual_kabsch";
export type CbctStlRegistrationStatus = "active" | "superseded" | "failed";

export type CbctMultiImplantProtocolType =
	| "single_implant"
	| "all_on_4"
	| "all_on_6"
	| "zygomatic"
	| "custom_bridge";
export type CbctMultiImplantPassiveFitStatus =
	| "optimal"
	| "mua_correction_required"
	| "excessive_cantilever"
	| "collision_risk";
export type CbctMultiImplantPlanStatus =
	| "draft"
	| "approved"
	| "sent_to_lab"
	| "archived";

export type CbctSinusGbrSide = "right" | "left" | "anterior";
export type CbctSinusGbrProcedureType =
	| "lateral_sinus_lift"
	| "crestal_sinus_lift"
	| "horizontal_gbr"
	| "vertical_gbr";
export type CbctSinusMembraneStatus =
	| "normal"
	| "mild_thickening"
	| "moderate_thickening"
	| "pathology_consult";

export type CbctSurgicalGuideExportStatus =
	| "exported"
	| "sent_to_lab"
	| "printed"
	| "cancelled";

export const cbctStlRegistrations = pgTable(
	"cbct_stl_registrations",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		imagingStudyId: uuid("imaging_study_id")
			.notNull()
			.references(() => imagingStudies.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		jaw: text("jaw").$type<CbctStlJaw>().notNull(),
		scanFormat: text("scan_format").$type<CbctStlScanFormat>().notNull(),
		scanSha256: text("scan_sha256").notNull(),
		storageKey: text("storage_key"),
		scrubbedHeader: boolean("scrubbed_header").notNull().default(true),
		rigidMatrix4x4: jsonb("rigid_matrix_4x4").$type<number[]>().notNull(),
		rmsErrorMm: numeric("rms_error_mm", { precision: 6, scale: 3 }).notNull(),
		p95ErrorMm: numeric("p95_error_mm", { precision: 6, scale: 3 }).notNull(),
		correspondenceRatio: numeric("correspondence_ratio", {
			precision: 5,
			scale: 4,
		}).notNull(),
		landmarkCount: integer("landmark_count").notNull(),
		registrationMode: text("registration_mode")
			.$type<CbctStlRegistrationMode>()
			.notNull(),
		status: text("status")
			.$type<CbctStlRegistrationStatus>()
			.notNull()
			.default("active"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgStudyIdx: index("idx_csr_org_study").on(
			t.organizationId,
			t.imagingStudyId,
			t.jaw,
			t.status,
		),
		orgPatientIdx: index("idx_csr_org_patient").on(
			t.organizationId,
			t.patientId,
			t.createdAt,
		),
	}),
);

export const cbctMultiImplantPlans = pgTable(
	"cbct_multi_implant_plans",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		imagingStudyId: uuid("imaging_study_id")
			.notNull()
			.references(() => imagingStudies.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		stlRegistrationId: uuid("stl_registration_id").references(
			() => cbctStlRegistrations.id,
			{ onDelete: "set null" },
		),
		protocolType: text("protocol_type")
			.$type<CbctMultiImplantProtocolType>()
			.notNull(),
		jaw: text("jaw").$type<CbctStlJaw>().notNull(),
		apSpreadMm: numeric("ap_spread_mm", { precision: 6, scale: 2 }).notNull(),
		cantileverLeftMm: numeric("cantilever_left_mm", {
			precision: 6,
			scale: 2,
		}).notNull(),
		cantileverRightMm: numeric("cantilever_right_mm", {
			precision: 6,
			scale: 2,
		}).notNull(),
		maxCantileverRatio: numeric("max_cantilever_ratio", {
			precision: 5,
			scale: 3,
		}).notNull(),
		insertionPathUnitVec: jsonb("insertion_path_unit_vec")
			.$type<[number, number, number]>()
			.notNull(),
		maxDivergenceDeg: numeric("max_divergence_deg", {
			precision: 5,
			scale: 2,
		}).notNull(),
		passiveFitStatus: text("passive_fit_status")
			.$type<CbctMultiImplantPassiveFitStatus>()
			.notNull(),
		implantsJson: jsonb("implants_json").$type<unknown[]>().notNull(),
		biomechanicsAuditJson: jsonb("biomechanics_audit_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		estimatedProstheticCostKopecks: bigint(
			"estimated_prosthetic_cost_kopecks",
			{ mode: "bigint" },
		)
			.notNull()
			.default(0n),
		status: text("status")
			.$type<CbctMultiImplantPlanStatus>()
			.notNull()
			.default("draft"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgStudyIdx: index("idx_cmip_org_study").on(
			t.organizationId,
			t.imagingStudyId,
			t.jaw,
			t.status,
		),
		orgPatientIdx: index("idx_cmip_org_patient").on(
			t.organizationId,
			t.patientId,
			t.createdAt,
		),
	}),
);

export const cbctSinusGbrAssessments = pgTable(
	"cbct_sinus_gbr_assessments",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		imagingStudyId: uuid("imaging_study_id")
			.notNull()
			.references(() => imagingStudies.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		side: text("side").$type<CbctSinusGbrSide>().notNull(),
		targetToothFdi: integer("target_tooth_fdi"),
		procedureType: text("procedure_type")
			.$type<CbctSinusGbrProcedureType>()
			.notNull(),
		residualBoneHeightMm: numeric("residual_bone_height_mm", {
			precision: 6,
			scale: 2,
		}).notNull(),
		plannedLiftHeightMm: numeric("planned_lift_height_mm", {
			precision: 6,
			scale: 2,
		}).notNull(),
		schneiderianMembraneMm: numeric("schneiderian_membrane_mm", {
			precision: 5,
			scale: 2,
		}),
		membraneStatus: text("membrane_status")
			.$type<CbctSinusMembraneStatus>()
			.notNull(),
		septaDetected: boolean("septa_detected").notNull().default(false),
		septaCount: integer("septa_count").notNull().default(0),
		psaArteryDetected: boolean("psa_artery_detected").notNull().default(false),
		psaDiameterMm: numeric("psa_diameter_mm", { precision: 4, scale: 2 }),
		psaHeightFromCrestMm: numeric("psa_height_from_crest_mm", {
			precision: 5,
			scale: 2,
		}),
		estimatedGraftVolumeCm3: numeric("estimated_graft_volume_cm3", {
			precision: 6,
			scale: 3,
		}).notNull(),
		recommendedMaterialVolumeCm3: numeric("recommended_material_volume_cm3", {
			precision: 6,
			scale: 3,
		}).notNull(),
		assessmentJson: jsonb("assessment_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		advisoryDisclaimer: text("advisory_disclaimer").notNull(),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgStudyIdx: index("idx_csga_org_study").on(
			t.organizationId,
			t.imagingStudyId,
			t.side,
			t.createdAt,
		),
		orgPatientIdx: index("idx_csga_org_patient").on(
			t.organizationId,
			t.patientId,
			t.createdAt,
		),
	}),
);

export const cbctSurgicalGuideExports = pgTable(
	"cbct_surgical_guide_exports",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		imagingStudyId: uuid("imaging_study_id")
			.notNull()
			.references(() => imagingStudies.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id").references(() => patients.id, {
			onDelete: "set null",
		}),
		multiImplantPlanId: uuid("multi_implant_plan_id").references(
			() => cbctMultiImplantPlans.id,
			{ onDelete: "set null" },
		),
		stlRegistrationId: uuid("stl_registration_id").references(
			() => cbctStlRegistrations.id,
			{ onDelete: "set null" },
		),
		labPartnerId: uuid("lab_partner_id").references(
			() => dentalLabPartners.id,
			{ onDelete: "set null" },
		),
		labOrderId: uuid("lab_order_id").references(() => labOrders.id, {
			onDelete: "set null",
		}),
		implantPassportId: uuid("implant_passport_id").references(
			() => patientImplantPassports.id,
			{ onDelete: "set null" },
		),
		toothFdiList: integer("tooth_fdi_list")
			.array()
			.notNull()
			.default(sql`'{}'::integer[]`),
		bundleFormat: text("bundle_format").notNull().default("DENTE-GUIDE-v1"),
		sleeveSystem: text("sleeve_system").notNull(),
		minSleeveClearanceMm: numeric("min_sleeve_clearance_mm", {
			precision: 5,
			scale: 2,
		}).notNull(),
		manifestJson: jsonb("manifest_json")
			.$type<Record<string, unknown>>()
			.notNull(),
		bundleSha256: text("bundle_sha256").notNull(),
		scrubbedPiiVerified: boolean("scrubbed_pii_verified")
			.notNull()
			.default(true),
		guideFeeKopecks: bigint("guide_fee_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		idempotencyKey: text("idempotency_key").notNull(),
		status: text("status")
			.$type<CbctSurgicalGuideExportStatus>()
			.notNull()
			.default("exported"),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdempUnique: uniqueIndex("uq_csge_org_idemp").on(
			t.organizationId,
			t.idempotencyKey,
		),
		orgStudyIdx: index("idx_csge_org_study").on(
			t.organizationId,
			t.imagingStudyId,
			t.createdAt,
		),
		orgLabOrderIdx: index("idx_csge_org_lab_order").on(
			t.organizationId,
			t.labOrderId,
		),
	}),
);

export type CbctStlRegistrationRow = typeof cbctStlRegistrations.$inferSelect;
export type NewCbctStlRegistrationRow = typeof cbctStlRegistrations.$inferInsert;
export type CbctMultiImplantPlanRow = typeof cbctMultiImplantPlans.$inferSelect;
export type NewCbctMultiImplantPlanRow =
	typeof cbctMultiImplantPlans.$inferInsert;
export type CbctSinusGbrAssessmentRow =
	typeof cbctSinusGbrAssessments.$inferSelect;
export type NewCbctSinusGbrAssessmentRow =
	typeof cbctSinusGbrAssessments.$inferInsert;
export type CbctSurgicalGuideExportRow =
	typeof cbctSurgicalGuideExports.$inferSelect;
export type NewCbctSurgicalGuideExportRow =
	typeof cbctSurgicalGuideExports.$inferInsert;
