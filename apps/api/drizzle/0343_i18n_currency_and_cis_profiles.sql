-- Wave W17 (DDL 0343): Global i18n JSONB translations, 6 CIS currencies (RUB/KZT/UZS/BYN/AMD/KGS),
-- organization country_code + locale profile, and country_fiscal_codes (17-digit UZ IKPU + RF KND 1151156 Code 1/2).
-- Fully idempotent for repeated execution (npm run db:migrate x2), PG18 native uuidv7(), ON DELETE RESTRICT, FORCE RLS.

-- 1. Organization country_code, locale profile & 6-currency CIS constraint update
-- Note: currency_code (varchar(3) NOT NULL DEFAULT 'RUB') already exists on organizations from DDL 0321.
ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "country_code" varchar(8) NOT NULL DEFAULT 'RU';--> statement-breakpoint

ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "default_locale" varchar(16) NOT NULL DEFAULT 'ru';--> statement-breakpoint

ALTER TABLE "organizations"
	ADD COLUMN IF NOT EXISTS "supported_locales" jsonb NOT NULL DEFAULT '["ru"]'::jsonb;--> statement-breakpoint

ALTER TABLE "organizations"
	DROP CONSTRAINT IF EXISTS "chk_organizations_currency_code";--> statement-breakpoint

ALTER TABLE "organizations"
	ADD CONSTRAINT "chk_organizations_currency_code"
	CHECK ("currency_code" IN ('RUB', 'KZT', 'UZS', 'BYN', 'AMD', 'KGS'));--> statement-breakpoint

ALTER TABLE "organizations"
	DROP CONSTRAINT IF EXISTS "chk_organizations_country_code";--> statement-breakpoint

ALTER TABLE "organizations"
	ADD CONSTRAINT "chk_organizations_country_code"
	CHECK ("country_code" IN ('RU', 'KZ', 'UZ', 'BY', 'AM', 'KG'));--> statement-breakpoint

-- 2. Multilingual JSONB translations on service catalog & document templates
ALTER TABLE "service_catalog_items"
	ADD COLUMN IF NOT EXISTS "translations" jsonb NOT NULL DEFAULT '{}'::jsonb;--> statement-breakpoint

ALTER TABLE "document_templates"
	ADD COLUMN IF NOT EXISTS "translations" jsonb NOT NULL DEFAULT '{}'::jsonb;--> statement-breakpoint

-- 3. Country fiscal codes registry (17-digit UZ IKPU tasnif.soliq.uz + RF KND 1151156 Code 1/2)
CREATE TABLE IF NOT EXISTS "country_fiscal_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
	"service_catalog_item_id" uuid NOT NULL REFERENCES "service_catalog_items"("id") ON DELETE RESTRICT,
	"country_code" varchar(8) NOT NULL,
	"fiscal_code" text NOT NULL,
	"package_code" text,
	"tax_deduction_code" varchar(2),
	"metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_country_fiscal_codes_org_service_country"
		UNIQUE ("organization_id", "service_catalog_item_id", "country_code"),
	CONSTRAINT "chk_country_fiscal_codes_country"
		CHECK ("country_code" IN ('RU', 'KZ', 'UZ', 'BY', 'AM', 'KG')),
	CONSTRAINT "chk_country_fiscal_codes_uz_ikpu"
		CHECK ("country_code" <> 'UZ' OR "fiscal_code" ~ '^[0-9]{17}$'),
	CONSTRAINT "chk_country_fiscal_codes_tax_deduction"
		CHECK ("tax_deduction_code" IS NULL OR "tax_deduction_code" IN ('1', '2'))
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_country_fiscal_codes_org_country"
	ON "country_fiscal_codes" ("organization_id", "country_code", "service_catalog_item_id");--> statement-breakpoint

ALTER TABLE "country_fiscal_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "country_fiscal_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "country_fiscal_codes_tenant_isolation" ON "country_fiscal_codes";--> statement-breakpoint
CREATE POLICY "country_fiscal_codes_tenant_isolation" ON "country_fiscal_codes"
	USING (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	)
	WITH CHECK (
		"organization_id"::text = current_setting('app.current_tenant', true)
		AND current_setting('app.current_tenant', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	);
