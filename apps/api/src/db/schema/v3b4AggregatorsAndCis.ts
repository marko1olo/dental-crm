import type {
	BookingChannelCode,
	BookingCommissionModel,
	CisCurrencyCode,
	DmsCoverageRuleKind,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	date,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clinics, organizations } from "./auth.js";
import { dmsGuaranteeLetters } from "./clinical/clinicalRulesModules/clinicalStopFactorsTables.js";
import { patients } from "./patients.js";
import { appointments } from "./schedule.js";

export const bookingChannelConnections = pgTable(
	"booking_channel_connections",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id")
			.notNull()
			.references(() => clinics.id, { onDelete: "restrict" }),
		channelCode: text("channel_code").$type<BookingChannelCode>().notNull(),
		externalClinicId: text("external_clinic_id").notNull(),
		secretVaultKey: text("secret_vault_key"),
		commissionModel: text("commission_model")
			.$type<BookingCommissionModel>()
			.notNull()
			.default("none"),
		commissionValue: integer("commission_value").notNull().default(0),
		slotHorizonDays: integer("slot_horizon_days").notNull().default(30),
		isEnabled: boolean("is_enabled").notNull().default(false),
		lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
		lastError: text("last_error"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgClinicChannelUniq: unique(
			"booking_channel_connections_org_clinic_channel_uniq",
		).on(t.organizationId, t.clinicId, t.channelCode),
		orgEnabledIdx: index("idx_booking_channel_connections_org_enabled").on(
			t.organizationId,
			t.isEnabled,
			t.channelCode,
		),
	}),
);

export const externalBookingLinks = pgTable(
	"external_booking_links",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		channelCode: text("channel_code").$type<BookingChannelCode>().notNull(),
		externalBookingId: text("external_booking_id").notNull(),
		appointmentId: uuid("appointment_id")
			.notNull()
			.references(() => appointments.id, { onDelete: "restrict" }),
		attributedCommissionKopecks: bigint("attributed_commission_kopecks", {
			mode: "bigint",
		})
			.notNull()
			.default(0n),
		lastSyncedStatus: text("last_synced_status"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgChannelBookingUniq: unique(
			"external_booking_links_org_channel_booking_uniq",
		).on(t.organizationId, t.channelCode, t.externalBookingId),
		orgApptIdx: index("idx_external_booking_links_org_appointment").on(
			t.organizationId,
			t.appointmentId,
		),
	}),
);

export const dmsCoverageRules = pgTable(
	"dms_coverage_rules",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		guaranteeLetterId: uuid("guarantee_letter_id")
			.notNull()
			.references(() => dmsGuaranteeLetters.id, { onDelete: "restrict" }),
		ruleKind: text("rule_kind").$type<DmsCoverageRuleKind>().notNull(),
		codePattern: text("code_pattern"),
		coPayBps: integer("co_pay_bps"),
		maxQty: integer("max_qty"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgLetterIdx: index("idx_dms_coverage_rules_org_letter").on(
			t.organizationId,
			t.guaranteeLetterId,
		),
	}),
);

export const corporateServiceContracts = pgTable(
	"corporate_service_contracts",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		companyName: text("company_name").notNull(),
		companyInn: text("company_inn"),
		depositBalanceKopecks: bigint("deposit_balance_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		defaultEmployeeLimitKopecks: bigint("default_employee_limit_kopecks", {
			mode: "bigint",
		}),
		defaultCopayCompanyBps: integer("default_copay_company_bps")
			.notNull()
			.default(10000),
		validFrom: date("valid_from", { mode: "string" }).notNull(),
		validTo: date("valid_to", { mode: "string" }).notNull(),
		isActive: boolean("is_active").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgActiveIdx: index("idx_corporate_service_contracts_org_active").on(
			t.organizationId,
			t.isActive,
			t.validTo,
		),
	}),
);

export const corporateContractMembers = pgTable(
	"corporate_contract_members",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		contractId: uuid("contract_id")
			.notNull()
			.references(() => corporateServiceContracts.id, { onDelete: "restrict" }),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		personalLimitKopecks: bigint("personal_limit_kopecks", { mode: "bigint" }),
		spentKopecks: bigint("spent_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		isActive: boolean("is_active").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgContractPatientUniq: unique(
			"corporate_contract_members_org_contract_patient_uniq",
		).on(t.organizationId, t.contractId, t.patientId),
		orgPatientIdx: index("idx_corporate_contract_members_org_patient").on(
			t.organizationId,
			t.patientId,
			t.isActive,
		),
	}),
);

export const currencyExchangeSnapshots = pgTable(
	"currency_exchange_snapshots",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		baseCurrency: varchar("base_currency", { length: 3 })
			.$type<CisCurrencyCode>()
			.notNull(),
		quoteCurrency: varchar("quote_currency", { length: 3 })
			.$type<CisCurrencyCode>()
			.notNull(),
		rateMicros: bigint("rate_micros", { mode: "bigint" }).notNull(),
		effectiveDate: date("effective_date", { mode: "string" }).notNull(),
		sourceCode: text("source_code").notNull().default("manual"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgPairDateUniq: unique(
			"currency_exchange_snapshots_org_pair_date_uniq",
		).on(t.organizationId, t.baseCurrency, t.quoteCurrency, t.effectiveDate),
		orgDateIdx: index("idx_currency_exchange_snapshots_org_date").on(
			t.organizationId,
			t.effectiveDate,
		),
	}),
);
