/**
 * clinicalStopFactorsTables.ts — Layer 0: Anesthesia monitoring, allergies, contraindications & insurance contracts.
 *
 * Verbatim extraction from clinicalRulesSchema.ts to satisfy the <= 500 lines limit.
 */

import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	date,
	index,
	jsonb,
	numeric,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "../../auth.js";
import { patients } from "../../patients.js";

// insurance contracts (DMS / voluntary health insurance)
export const insuranceContracts = pgTable(
	"insurance_contracts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		companyName: text("company_name").notNull(),
		policyNumberMask: text("policy_number_mask"),
		coverageTherapyPct: numeric("coverage_therapy_pct", {
			precision: 5,
			scale: 2,
			mode: "number",
		})
			.notNull()
			.default(0),
		coverageSurgeryPct: numeric("coverage_surgery_pct", {
			precision: 5,
			scale: 2,
			mode: "number",
		})
			.notNull()
			.default(0),
		coverageOrthoPct: numeric("coverage_ortho_pct", {
			precision: 5,
			scale: 2,
			mode: "number",
		})
			.notNull()
			.default(0),
		coverageHygienePct: numeric("coverage_hygiene_pct", {
			precision: 5,
			scale: 2,
			mode: "number",
		})
			.notNull()
			.default(0),
		annualLimitKopecks: bigint("annual_limit_kopecks", { mode: "bigint" }).notNull().default(0n),
		patientFranchisePct: numeric("patient_franchise_pct", {
			precision: 5,
			scale: 2,
			mode: "number",
		})
			.notNull()
			.default(0),
		requiresGuaranteeLetter: boolean("requires_guarantee_letter")
			.notNull()
			.default(true),
		isActive: boolean("is_active").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("insurance_contracts_organizationId_idx").on(
			t.organizationId,
		),
	}),
);

// DMS guarantee letters (Гарантийные письма ДМС)
export const dmsGuaranteeLetters = pgTable(
	"dms_guarantee_letters",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		contractId: uuid("contract_id").references(() => insuranceContracts.id),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id),
		patientFullName: text("patient_full_name").notNull(),
		patientBirthDate: date("patient_birth_date", { mode: "string" }),
		policyNumber: text("policy_number").notNull(),
		insurerKey: text("insurer_key").notNull().default("custom"),
		insurerName: text("insurer_name").notNull(),
		letterNumber: text("letter_number").notNull(),
		issueDate: date("issue_date", { mode: "string" }).notNull(),
		validFrom: date("valid_from", { mode: "string" }).notNull(),
		validUntil: date("valid_until", { mode: "string" }).notNull(),
		maxCoverageKopecks: bigint("max_coverage_kopecks", { mode: "bigint" }).notNull().default(0n),
		usedAmountKopecks: bigint("used_amount_kopecks", { mode: "bigint" }).notNull().default(0n),
		franchisePct: numeric("franchise_pct", {
			precision: 5,
			scale: 2,
			mode: "number",
		})
			.notNull()
			.default(0),
		franchiseType: text("franchise_type").notNull().default("percent"),
		franchiseFixedKopecks: bigint("franchise_fixed_kopecks", { mode: "bigint" }).notNull().default(0n),
		programExclusions: jsonb("program_exclusions")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		approvedServiceCodes: jsonb("approved_service_codes")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		approvedTeethFdi: jsonb("approved_teeth_fdi")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		approvedDiagnosisCodes: jsonb("approved_diagnosis_codes")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		curatorFullName: text("curator_full_name"),
		curatorPhone: text("curator_phone"),
		notes: text("notes").notNull().default(""),
		status: text("status").notNull().default("active"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("dms_guarantee_letters_organization_id_idx").on(
			t.organizationId,
		),
		patientIdIdx: index("dms_guarantee_letters_patient_id_idx").on(
			t.patientId,
		),
		statusIdx: index("dms_guarantee_letters_status_idx").on(t.status),
		letterNumberIdx: index("dms_guarantee_letters_letter_number_idx").on(
			t.organizationId,
			t.letterNumber,
		),
	}),
);
