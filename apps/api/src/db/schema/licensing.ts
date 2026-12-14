import type {
	LicensePlanTier,
	LicenseSubscriptionStatus,
	SignedOfflineLicenseCertificate,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	bigint,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";

/**
 * Подписки и криптографически подписанные офлайн-сертификаты Ed25519 клиник.
 */
export const organizationSubscriptions = pgTable(
	"organization_subscriptions",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		planTier: text("plan_tier")
			.$type<LicensePlanTier>()
			.notNull()
			.default("small_clinic"),
		status: text("status")
			.$type<LicenseSubscriptionStatus>()
			.notNull()
			.default("trial"),
		licenseId: uuid("license_id"),
		signingKeyId: text("signing_key_id"),
		maxChairs: integer("max_chairs").notNull().default(3),
		maxStaff: integer("max_staff").notNull().default(15),
		featuresJson: jsonb("features_json")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		monthlyPriceKopecks: bigint("monthly_price_kopecks", { mode: "bigint" })
			.notNull()
			.default(0n),
		issuedAt: timestamp("issued_at", { withTimezone: true }),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		gracePeriodDays: integer("grace_period_days").notNull().default(14),
		graceEndsAt: timestamp("grace_ends_at", { withTimezone: true }),
		lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
		lastOnlineSyncAt: timestamp("last_online_sync_at", { withTimezone: true }),
		offlineCertificateJson: jsonb("offline_certificate_json").$type<
			SignedOfflineLicenseCertificate | null
		>(),
		certificateSha256: text("certificate_sha256"),
		updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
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
		uqOrganization: unique("uq_organization_subscriptions_org").on(
			t.organizationId,
		),
		statusExpiresIdx: index("idx_organization_subscriptions_status_expires").on(
			t.status,
			t.expiresAt,
		),
	}),
);

export type OrganizationSubscriptionRow =
	typeof organizationSubscriptions.$inferSelect;
export type NewOrganizationSubscriptionRow =
	typeof organizationSubscriptions.$inferInsert;
