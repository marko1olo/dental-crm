import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	date,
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
import { fiscalReceiptQueue } from "./billingModules/billingPaymentsAndFiscalSchema.js";
import { labOrders } from "./clinical/clinicalRulesModules/clinicalProtocolsTables.js";
import { treatmentPlans } from "./clinical/treatmentPlans/treatmentPlansTable.js";
import { visits } from "./clinical/visitsSchema.js";
import { inventoryItems, stockBatches } from "./inventory/index.js";
import { patients } from "./patients.js";
import { warrantyCertificates } from "./warranties.js";

export type ImplantBoneDensityType = "D1" | "D2" | "D3" | "D4";
export type ImplantPassportStatus =
	| "osseointegrating"
	| "ready_for_loading"
	| "loaded"
	| "explanted";
export type OsseointegrationMilestoneType =
	| "suture_removal"
	| "control_xray_1m"
	| "isq_healing_abutment"
	| "prosthetic_handoff";
export type OsseointegrationCheckpointStatus =
	| "pending"
	| "completed"
	| "skipped"
	| "failed";

export interface ImplantManufacturerClaimPayload {
	generatedAt: string;
	passportId: string;
	gtin: string;
	lotNumber: string;
	serialNumber: string | null;
	catalogArticle: string | null;
	expiryDate: string | null;
	manufacturerName: string | null;
	systemName: string | null;
	diameterMm: number | null;
	lengthMm: number | null;
	toothNumber: number;
	installedAt: string;
	explantedAt: string;
	explantationReason: string;
	boneDensityType: ImplantBoneDensityType | null;
	sinusLiftPerformed: boolean;
	primaryTorqueNcm: number | null;
	primaryIsq: number | null;
	secondaryIsq: number | null;
	xmlDocument: string;
}

export interface OrthoZozppTerminationActSnapshot {
	actVersion: number;
	terminatedAt: string;
	courseId: string;
	patientId: string;
	courseType: OrthoCourseType;
	paymentModel: OrthoPaymentModel;
	totalCoursePriceKopecks: number;
	totalPaidKopecks: number;
	diagnosticsCostKopecks: number;
	manufacturedHardwareCostKopecks: number;
	completedActivationsCount: number;
	activationUnitPriceKopecks: number;
	completedActivationsCostKopecks: number;
	retentionDeliveredKopecks: number;
	actualIncurredKopecks: number;
	refundDueToPatientKopecks: number;
	patientAdditionalDueKopecks: number;
	unearnedPayrollClawbackKopecks: number;
	excludedFutureUnmanufacturedKopecks: number;
	reason: string;
	legalBasisNote: string;
}

export type OrthoCourseType =
	| "aligners"
	| "self_ligating_braces"
	| "metal_braces"
	| "ceramic_braces"
	| "retention_only";
export type OrthoPaymentModel =
	| "lump_sum_advance"
	| "installment_monthly"
	| "milestone_based";
export type OrthoCourseStatus =
	| "active"
	| "retention"
	| "completed"
	| "terminated_zozpp";
export type OrthoMilestoneKind =
	| "diagnostics"
	| "hardware_fabrication"
	| "installation"
	| "activation"
	| "retention_delivery";
export type OrthoMilestoneStatus =
	| "planned"
	| "in_progress"
	| "completed"
	| "cancelled_unmanufactured";

export const patientImplantPassports = pgTable(
	"patient_implant_passports",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		installedByDoctorId: uuid("installed_by_doctor_id").references(
			() => users.id,
			{ onDelete: "set null" },
		),
		toothNumber: integer("tooth_number").notNull(),
		stockItemId: uuid("stock_item_id").references(() => inventoryItems.id, {
			onDelete: "set null",
		}),
		stockBatchId: uuid("stock_batch_id").references(() => stockBatches.id, {
			onDelete: "set null",
		}),
		rawGs1Datamatrix: text("raw_gs1_datamatrix"),
		gtin: text("gtin").notNull(),
		lotNumber: text("lot_number").notNull(),
		serialNumber: text("serial_number"),
		catalogArticle: text("catalog_article"),
		expiryDate: date("expiry_date", { mode: "string" }),
		manufacturerName: text("manufacturer_name"),
		systemName: text("system_name"),
		diameterMm: numeric("diameter_mm", { precision: 5, scale: 2 }),
		lengthMm: numeric("length_mm", { precision: 5, scale: 2 }),
		boneDensityType: text("bone_density_type").$type<ImplantBoneDensityType>(),
		sinusLiftPerformed: boolean("sinus_lift_performed")
			.notNull()
			.default(false),
		primaryTorqueNcm: numeric("primary_torque_ncm", {
			precision: 5,
			scale: 1,
		}),
		primaryIsq: numeric("primary_isq", { precision: 5, scale: 1 }),
		secondaryIsq: numeric("secondary_isq", { precision: 5, scale: 1 }),
		installedAt: timestamp("installed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		expectedLoadingDate: date("expected_loading_date", { mode: "string" }),
		loadedAt: timestamp("loaded_at", { withTimezone: true }),
		explantedAt: timestamp("explanted_at", { withTimezone: true }),
		explantationReason: text("explantation_reason"),
		status: text("status")
			.notNull()
			.default("osseointegrating")
			.$type<ImplantPassportStatus>(),
		passportPublicTokenHash: text("passport_public_token_hash").notNull(),
		warrantyCertificateId: uuid("warranty_certificate_id").references(
			() => warrantyCertificates.id,
			{ onDelete: "set null" },
		),
		manufacturerClaimJson: jsonb("manufacturer_claim_json")
			.$type<ImplantManufacturerClaimPayload | null>(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		uqActiveSerialIdx: uniqueIndex(
			"uq_patient_implant_passports_org_gtin_lot_serial",
		)
			.on(t.organizationId, t.gtin, t.lotNumber, t.serialNumber)
			.where(sql`${t.serialNumber} IS NOT NULL AND ${t.status} <> 'explanted'`),
		uqTokenHashIdx: uniqueIndex("uq_patient_implant_passports_token_hash").on(
			t.passportPublicTokenHash,
		),
		orgPatientIdx: index("idx_patient_implant_passports_org_patient").on(
			t.organizationId,
			t.patientId,
		),
		orgVisitIdx: index("idx_patient_implant_passports_org_visit").on(
			t.organizationId,
			t.visitId,
		),
		boneDensityCheck: check(
			"patient_implant_passports_bone_density_type_check",
			sql`${t.boneDensityType} IN ('D1', 'D2', 'D3', 'D4')`,
		),
		statusCheck: check(
			"patient_implant_passports_status_check",
			sql`${t.status} IN ('osseointegrating', 'ready_for_loading', 'loaded', 'explanted')`,
		),
	}),
);

export const implantOsseointegrationCheckpoints = pgTable(
	"implant_osseointegration_checkpoints",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		passportId: uuid("passport_id")
			.notNull()
			.references(() => patientImplantPassports.id, { onDelete: "restrict" }),
		milestoneType: text("milestone_type")
			.notNull()
			.$type<OsseointegrationMilestoneType>(),
		dueDate: date("due_date", { mode: "string" }).notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		isqValue: numeric("isq_value", { precision: 5, scale: 1 }),
		torqueNcm: numeric("torque_ncm", { precision: 5, scale: 1 }),
		clinicalNotes: text("clinical_notes"),
		status: text("status")
			.notNull()
			.default("pending")
			.$type<OsseointegrationCheckpointStatus>(),
		completedByUserId: uuid("completed_by_user_id").references(() => users.id, {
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
		uqPassportMilestoneIdx: uniqueIndex(
			"uq_implant_checkpoints_org_passport_milestone",
		).on(t.organizationId, t.passportId, t.milestoneType),
		orgPassportIdx: index("idx_implant_checkpoints_org_passport").on(
			t.organizationId,
			t.passportId,
		),
		milestoneCheck: check(
			"implant_osseointegration_checkpoints_milestone_type_check",
			sql`${t.milestoneType} IN ('suture_removal', 'control_xray_1m', 'isq_healing_abutment', 'prosthetic_handoff')`,
		),
		statusCheck: check(
			"implant_osseointegration_checkpoints_status_check",
			sql`${t.status} IN ('pending', 'completed', 'skipped', 'failed')`,
		),
	}),
);

export const orthoTreatmentCourses = pgTable(
	"ortho_treatment_courses",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		treatmentPlanId: uuid("treatment_plan_id").references(
			() => treatmentPlans.id,
			{ onDelete: "set null" },
		),
		doctorUserId: uuid("doctor_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		courseType: text("course_type").notNull().$type<OrthoCourseType>(),
		paymentModel: text("payment_model").notNull().$type<OrthoPaymentModel>(),
		totalCoursePriceKopecks: bigint("total_course_price_kopecks", {
			mode: "bigint",
		}).notNull(),
		totalPaidKopecks: bigint("total_paid_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		recognizedRevenueKopecks: bigint("recognized_revenue_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		advanceBalanceKopecks: bigint("advance_balance_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		diagnosticsCostKopecks: bigint("diagnostics_cost_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		manufacturedHardwareCostKopecks: bigint(
			"manufactured_hardware_cost_kopecks",
			{ mode: "bigint" },
		)
			.notNull()
			.default(0n),
		activationUnitPriceKopecks: bigint("activation_unit_price_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		retentionDeliveredKopecks: bigint("retention_delivered_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		plannedStepsCount: integer("planned_steps_count").notNull().default(1),
		completedStepsCount: integer("completed_steps_count").notNull().default(0),
		orthodontistAdvancePaidKopecks: bigint(
			"orthodontist_advance_paid_kopecks",
			{ mode: "bigint" },
		)
			.notNull()
			.default(0n),
		orthodontistEarnedKopecks: bigint("orthodontist_earned_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		startedAt: timestamp("started_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		terminatedAt: timestamp("terminated_at", { withTimezone: true }),
		terminationReason: text("termination_reason"),
		terminationActJson: jsonb("termination_act_json")
			.$type<OrthoZozppTerminationActSnapshot | null>(),
		status: text("status")
			.notNull()
			.default("active")
			.$type<OrthoCourseStatus>(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgPatientIdx: index("idx_ortho_courses_org_patient").on(
			t.organizationId,
			t.patientId,
		),
		orgStatusIdx: index("idx_ortho_courses_org_status").on(
			t.organizationId,
			t.status,
		),
		courseTypeCheck: check(
			"ortho_treatment_courses_course_type_check",
			sql`${t.courseType} IN ('aligners', 'self_ligating_braces', 'metal_braces', 'ceramic_braces', 'retention_only')`,
		),
		paymentModelCheck: check(
			"ortho_treatment_courses_payment_model_check",
			sql`${t.paymentModel} IN ('lump_sum_advance', 'installment_monthly', 'milestone_based')`,
		),
		statusCheck: check(
			"ortho_treatment_courses_status_check",
			sql`${t.status} IN ('active', 'retention', 'completed', 'terminated_zozpp')`,
		),
	}),
);

export const orthoCourseMilestones = pgTable(
	"ortho_course_milestones",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		courseId: uuid("course_id")
			.notNull()
			.references(() => orthoTreatmentCourses.id, { onDelete: "restrict" }),
		milestoneNo: integer("milestone_no").notNull(),
		title: text("title").notNull(),
		milestoneKind: text("milestone_kind")
			.notNull()
			.$type<OrthoMilestoneKind>(),
		milestonePriceKopecks: bigint("milestone_price_kopecks", {
			mode: "bigint",
		}).notNull(),
		labOrderId: uuid("lab_order_id").references(() => labOrders.id, {
			onDelete: "set null",
		}),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		dueDate: date("due_date", { mode: "string" }),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		fiscalReceiptQueueId: uuid("fiscal_receipt_queue_id").references(
			() => fiscalReceiptQueue.id,
			{ onDelete: "set null" },
		),
		status: text("status")
			.notNull()
			.default("planned")
			.$type<OrthoMilestoneStatus>(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		uqCourseMilestoneNoIdx: uniqueIndex(
			"uq_ortho_milestones_org_course_no",
		).on(t.organizationId, t.courseId, t.milestoneNo),
		orgCourseIdx: index("idx_ortho_milestones_org_course").on(
			t.organizationId,
			t.courseId,
		),
		kindCheck: check(
			"ortho_course_milestones_milestone_kind_check",
			sql`${t.milestoneKind} IN ('diagnostics', 'hardware_fabrication', 'installation', 'activation', 'retention_delivery')`,
		),
		statusCheck: check(
			"ortho_course_milestones_status_check",
			sql`${t.status} IN ('planned', 'in_progress', 'completed', 'cancelled_unmanufactured')`,
		),
	}),
);

export type PatientImplantPassport =
	typeof patientImplantPassports.$inferSelect;
export type NewPatientImplantPassport =
	typeof patientImplantPassports.$inferInsert;

export type ImplantOsseointegrationCheckpoint =
	typeof implantOsseointegrationCheckpoints.$inferSelect;
export type NewImplantOsseointegrationCheckpoint =
	typeof implantOsseointegrationCheckpoints.$inferInsert;

export type OrthoTreatmentCourse = typeof orthoTreatmentCourses.$inferSelect;
export type NewOrthoTreatmentCourse =
	typeof orthoTreatmentCourses.$inferInsert;

export type OrthoCourseMilestone = typeof orthoCourseMilestones.$inferSelect;
export type NewOrthoCourseMilestone =
	typeof orthoCourseMilestones.$inferInsert;
