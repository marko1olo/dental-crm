import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { bankStatementTransactions } from "./bankStatementsTables.js";
import { labOrders } from "./clinical/clinicalRulesModules/clinicalProtocolsTables.js";

export interface LabCatalogPriceEntry {
	code: string;
	title: string;
	priceKopecks: number;
	slaDays?: number | undefined;
}

export const dentalLabPartners = pgTable(
	"dental_lab_partners",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		name: text("name").notNull(),
		legalName: text("legal_name"),
		inn: text("inn"),
		contactName: text("contact_name"),
		contactPhone: text("contact_phone"),
		contactEmail: text("contact_email"),
		defaultSlaDays: integer("default_sla_days").notNull().default(5),
		anonymizePatientFio: boolean("anonymize_patient_fio")
			.notNull()
			.default(true),
		catalogPricesJson: jsonb("catalog_prices_json")
			.$type<LabCatalogPriceEntry[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		status: text("status").notNull().default("active"),
		notes: text("notes"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdx: index("dental_lab_partners_org_idx").on(t.organizationId),
		orgStatusIdx: index("dental_lab_partners_org_status_idx").on(
			t.organizationId,
			t.status,
		),
		slaDaysChk: check(
			"dental_lab_partners_sla_days_chk",
			sql`${t.defaultSlaDays} >= 0 AND ${t.defaultSlaDays} <= 365`,
		),
		statusChk: check(
			"dental_lab_partners_status_chk",
			sql`${t.status} IN ('active', 'paused', 'archived')`,
		),
	}),
);

export const labPartnerAccessTokens = pgTable(
	"lab_partner_access_tokens",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		labPartnerId: uuid("lab_partner_id")
			.notNull()
			.references(() => dentalLabPartners.id, { onDelete: "restrict" }),
		tokenHash: text("token_hash").notNull().unique(),
		tokenPrefix: text("token_prefix").notNull(),
		label: text("label").notNull(),
		scopes: text("scopes")
			.array()
			.notNull()
			.default(
				sql`ARRAY['orders:read', 'orders:write', 'cad:read', 'cad:write']::text[]`,
			),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		createdByUserId: uuid("created_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgIdx: index("lab_partner_access_tokens_org_idx").on(t.organizationId),
		partnerIdx: index("lab_partner_access_tokens_partner_idx").on(
			t.organizationId,
			t.labPartnerId,
		),
	}),
);

export const labSettlementActs = pgTable(
	"lab_settlement_acts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		labPartnerId: uuid("lab_partner_id")
			.notNull()
			.references(() => dentalLabPartners.id, { onDelete: "restrict" }),
		actNumber: text("act_number").notNull(),
		periodYm: text("period_ym").notNull(),
		postingPeriodYm: text("posting_period_ym").notNull(),
		status: text("status").notNull().default("draft"),
		ordersCount: integer("orders_count").notNull().default(0),
		warrantyRevisionsCount: integer("warranty_revisions_count")
			.notNull()
			.default(0),
		grossCostKopecks: bigint("gross_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		warrantyDeductionKopecks: bigint("warranty_deduction_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		netPayableKopecks: bigint("net_payable_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		bankStatementTxId: uuid("bank_statement_tx_id").references(
			() => bankStatementTransactions.id,
			{ onDelete: "set null" },
		),
		approvedByUserId: uuid("approved_by_user_id").references(() => users.id, {
			onDelete: "set null",
		}),
		approvedAt: timestamp("approved_at", { withTimezone: true }),
		paidAt: timestamp("paid_at", { withTimezone: true }),
		disputeReason: text("dispute_reason"),
		notes: text("notes"),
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
		orgActNumberUniq: uniqueIndex(
			"lab_settlement_acts_org_act_number_uniq",
		).on(t.organizationId, t.actNumber),
		orgPartnerPeriodIdx: index(
			"lab_settlement_acts_org_partner_period_idx",
		).on(t.organizationId, t.labPartnerId, t.periodYm),
		orgStatusIdx: index("lab_settlement_acts_org_status_idx").on(
			t.organizationId,
			t.status,
		),
		statusChk: check(
			"lab_settlement_acts_status_chk",
			sql`${t.status} IN ('draft', 'sent_to_lab', 'disputed', 'approved', 'paid')`,
		),
	}),
);

export const labOrderRevisions = pgTable(
	"lab_order_revisions",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		labOrderId: uuid("lab_order_id")
			.notNull()
			.references(() => labOrders.id, { onDelete: "restrict" }),
		labPartnerId: uuid("lab_partner_id").references(
			() => dentalLabPartners.id,
			{ onDelete: "set null" },
		),
		revisionNumber: integer("revision_number").notNull(),
		stage: text("stage").notNull(),
		faultParty: text("fault_party").notNull().default("none"),
		deltaCostKopecks: bigint("delta_cost_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		cadFileAssetId: uuid("cad_file_asset_id"),
		cadStorageKey: text("cad_storage_key"),
		cadFileName: text("cad_file_name"),
		cadFileFormat: text("cad_file_format"),
		cadFileSizeBytes: bigint("cad_file_size_bytes", { mode: "bigint" }),
		cadSha256: text("cad_sha256"),
		comment: text("comment"),
		actorKind: text("actor_kind").notNull().default("clinic_staff"),
		actorId: uuid("actor_id"),
		settledActId: uuid("settled_act_id").references(
			() => labSettlementActs.id,
			{ onDelete: "set null" },
		),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orderRevUniq: uniqueIndex("lab_order_revisions_order_rev_uniq").on(
			t.labOrderId,
			t.revisionNumber,
		),
		orgOrderIdx: index("lab_order_revisions_org_order_idx").on(
			t.organizationId,
			t.labOrderId,
		),
		orgActIdx: index("lab_order_revisions_org_act_idx").on(
			t.organizationId,
			t.settledActId,
		),
		stageChk: check(
			"lab_order_revisions_stage_chk",
			sql`${t.stage} IN ('initial', 'try_in', 'correction', 'remake_warranty')`,
		),
		faultPartyChk: check(
			"lab_order_revisions_fault_party_chk",
			sql`${t.faultParty} IN ('none', 'lab', 'clinic_doctor', 'patient')`,
		),
		warrantyZeroChk: check(
			"lab_order_revisions_warranty_lab_zero_chk",
			sql`NOT (${t.stage} = 'remake_warranty' AND ${t.faultParty} = 'lab' AND ${t.deltaCostKopecks} <> 0)`,
		),
	}),
);

export type DentalLabPartnerRow = typeof dentalLabPartners.$inferSelect;
export type LabPartnerAccessTokenRow = typeof labPartnerAccessTokens.$inferSelect;
export type LabSettlementActRow = typeof labSettlementActs.$inferSelect;
export type LabOrderRevisionRow = typeof labOrderRevisions.$inferSelect;
