-- Horizon-V3F2: Hybrid Branch Offline Leases, Escrow Deposit Partitioning & Zero-Brick Fleet Upgrade Guard
-- Strictly PG18, BIGINT kopecks, ENABLE + FORCE ROW LEVEL SECURITY, GRANT to dente_rls_tester

CREATE TABLE IF NOT EXISTS "branch_offline_leases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE CASCADE,
	"device_id" text NOT NULL,
	"legal_inn" text NOT NULL,
	"lease_epoch" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"max_offline_receipts" integer DEFAULT 500 NOT NULL,
	"issued_at" timestamptz DEFAULT now() NOT NULL,
	"expires_at" timestamptz NOT NULL,
	"revoked_at" timestamptz,
	"settled_at" timestamptz,
	"revocation_reason" text,
	"settled_mutation_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ed25519_key_id" text NOT NULL,
	"ed25519_signature_b64" text NOT NULL,
	"payload_sha256" text NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "chk_bol_status" CHECK ("status" IN ('active', 'settled', 'revoked', 'expired', 'overdraft_reconciliation')),
	CONSTRAINT "chk_bol_limits" CHECK ("lease_epoch" >= 1 AND "max_offline_receipts" > 0 AND "expires_at" > "issued_at")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bol_org_clinic_device" ON "branch_offline_leases" ("organization_id", "clinic_id", "device_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bol_org_expires" ON "branch_offline_leases" ("organization_id", "expires_at");
--> statement-breakpoint
ALTER TABLE "branch_offline_leases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "branch_offline_leases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "branch_offline_leases";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "branch_offline_leases"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "branch_deposit_escrow_reserves" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"lease_id" uuid NOT NULL REFERENCES "branch_offline_leases"("id") ON DELETE CASCADE,
	"clinic_id" uuid NOT NULL REFERENCES "clinics"("id") ON DELETE CASCADE,
	"wallet_source_type" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"source_legal_inn" text NOT NULL,
	"offline_spend_reserve_kopecks" bigint NOT NULL,
	"spent_offline_kopecks" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'reserved' NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "uq_bder_lease_wallet" UNIQUE ("lease_id", "wallet_source_type", "wallet_id"),
	CONSTRAINT "chk_bder_wallet_type" CHECK ("wallet_source_type" IN ('family_group', 'patient_advance')),
	CONSTRAINT "chk_bder_status" CHECK ("status" IN ('reserved', 'partially_spent', 'settled', 'released', 'overdraft_reconciliation')),
	CONSTRAINT "chk_bder_spent_within_reserve" CHECK (
		"offline_spend_reserve_kopecks" >= 0
		AND "spent_offline_kopecks" >= 0
		AND "spent_offline_kopecks" <= "offline_spend_reserve_kopecks"
	)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bder_org_wallet" ON "branch_deposit_escrow_reserves" ("organization_id", "wallet_source_type", "wallet_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bder_org_lease" ON "branch_deposit_escrow_reserves" ("organization_id", "lease_id");
--> statement-breakpoint
ALTER TABLE "branch_deposit_escrow_reserves" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "branch_deposit_escrow_reserves" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "branch_deposit_escrow_reserves";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "branch_deposit_escrow_reserves"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "enforce_branch_deposit_escrow_invariant"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	v_wallet_balance bigint := 0;
	v_total_reserved bigint := 0;
	v_lease_inn text;
BEGIN
	IF NEW.status NOT IN ('reserved', 'partially_spent') THEN
		RETURN NEW;
	END IF;

	PERFORM pg_advisory_xact_lock(hashtextextended(NEW.wallet_source_type || ':' || NEW.wallet_id::text, 0));

	SELECT l.legal_inn
	INTO v_lease_inn
	FROM branch_offline_leases l
	WHERE l.id = NEW.lease_id
	  AND l.organization_id = NEW.organization_id;

	IF v_lease_inn IS NULL THEN
		RAISE EXCEPTION 'ESCROW_LEASE_NOT_FOUND: lease % missing for organization %', NEW.lease_id, NEW.organization_id
			USING ERRCODE = 'P0001';
	END IF;

	IF NEW.source_legal_inn <> v_lease_inn THEN
		RAISE EXCEPTION 'ESCROW_CROSS_INN_VIOLATION: wallet INN % differs from branch lease INN %', NEW.source_legal_inn, v_lease_inn
			USING ERRCODE = 'P0001';
	END IF;

	IF EXISTS (
		SELECT 1
		FROM branch_deposit_escrow_reserves r
		WHERE r.organization_id = NEW.organization_id
		  AND r.wallet_source_type = NEW.wallet_source_type
		  AND r.wallet_id = NEW.wallet_id
		  AND r.status IN ('reserved', 'partially_spent')
		  AND r.id <> NEW.id
		  AND r.source_legal_inn <> NEW.source_legal_inn
	) THEN
		RAISE EXCEPTION 'ESCROW_CROSS_INN_VIOLATION: wallet % already reserved under a different legal INN', NEW.wallet_id
			USING ERRCODE = 'P0001';
	END IF;

	IF NEW.wallet_source_type = 'family_group' THEN
		SELECT COALESCE(fg.balance_kopecks, 0)
		INTO v_wallet_balance
		FROM family_groups fg
		WHERE fg.id = NEW.wallet_id
		  AND fg.organization_id = NEW.organization_id
		FOR UPDATE;
	ELSIF NEW.wallet_source_type = 'patient_advance' THEN
		SELECT COALESCE(adt.deposit_amount_kopecks, 0)
		INTO v_wallet_balance
		FROM advance_deposit_taggings adt
		WHERE adt.id = NEW.wallet_id
		  AND adt.organization_id = NEW.organization_id
		FOR UPDATE;
	END IF;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'ESCROW_WALLET_NOT_FOUND: % wallet % not found in org %', NEW.wallet_source_type, NEW.wallet_id, NEW.organization_id
			USING ERRCODE = 'P0001';
	END IF;

	SELECT COALESCE(SUM(GREATEST(0, r.offline_spend_reserve_kopecks - r.spent_offline_kopecks)), 0)
	INTO v_total_reserved
	FROM branch_deposit_escrow_reserves r
	WHERE r.organization_id = NEW.organization_id
	  AND r.wallet_source_type = NEW.wallet_source_type
	  AND r.wallet_id = NEW.wallet_id
	  AND r.status IN ('reserved', 'partially_spent')
	  AND r.id <> NEW.id;

	IF (v_total_reserved + GREATEST(0, NEW.offline_spend_reserve_kopecks - NEW.spent_offline_kopecks)) > v_wallet_balance THEN
		RAISE EXCEPTION 'ESCROW_INSUFFICIENT_WALLET_BALANCE: requested total reserve % exceeds wallet balance %',
			(v_total_reserved + GREATEST(0, NEW.offline_spend_reserve_kopecks - NEW.spent_offline_kopecks)), v_wallet_balance
			USING ERRCODE = 'P0001';
	END IF;

	RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_bder_enforce_wallet_balance" ON "branch_deposit_escrow_reserves";
--> statement-breakpoint
CREATE TRIGGER "trg_bder_enforce_wallet_balance"
	BEFORE INSERT OR UPDATE OF "offline_spend_reserve_kopecks", "spent_offline_kopecks", "status", "source_legal_inn", "wallet_id", "wallet_source_type", "lease_id"
	ON "branch_deposit_escrow_reserves"
	FOR EACH ROW
	EXECUTE FUNCTION "enforce_branch_deposit_escrow_invariant"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_upgrade_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"clinic_id" uuid REFERENCES "clinics"("id") ON DELETE SET NULL,
	"node_id" uuid REFERENCES "fleet_nodes"("id") ON DELETE SET NULL,
	"device_id" text NOT NULL,
	"target_version" text NOT NULL,
	"previous_version" text,
	"target_slot" text NOT NULL,
	"stage" text NOT NULL,
	"migration_head" text,
	"free_disk_bytes" bigint,
	"pgdata_size_bytes" bigint,
	"backup_path" text,
	"rollback_reason" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "chk_fue_target_slot" CHECK ("target_slot" IN ('slot_a', 'slot_b')),
	CONSTRAINT "chk_fue_stage" CHECK ("stage" IN ('preflight_check', 'shadow_dry_run', 'canary_applying', 'boot_verifying', 'committed', 'rolled_back', 'quarantined', 'blocked_safety_gate'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fue_org_device_created" ON "fleet_upgrade_events" ("organization_id", "device_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "fleet_upgrade_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "fleet_upgrade_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "fleet_upgrade_events";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "fleet_upgrade_events"
	USING (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	)
	WITH CHECK (
		current_setting('app.current_tenant', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		AND "organization_id" = current_setting('app.current_tenant', true)::uuid
	);
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "branch_offline_leases" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "branch_deposit_escrow_reserves" TO "dente_rls_tester";
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "fleet_upgrade_events" TO "dente_rls_tester";
	END IF;
END $$;
