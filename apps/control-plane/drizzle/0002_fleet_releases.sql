-- ============================================================================
-- DENTE CRM — Zero-PHI Control Plane Fleet Releases & Global Kill-Switch (PG18)
-- Database: dente_control_plane (physically isolated from clinical PG18!)
-- Applied incrementally via _cp_migrations ledger (SHA-256 immutable).
--
-- Invariants:
--   1. Zero-PHI: strictly release artifact metadata, rollout switches, clinic
--      version pins, and anonymized fleet node heartbeats.
--   2. Native PG18 UUIDv7 primary keys: DEFAULT uuidv7().
--   3. Strictly ON DELETE RESTRICT on every foreign key (zero CASCADE).
--   4. HTTPS-only artifact/blockmap URLs without embedded credentials.
-- ============================================================================

CREATE TABLE IF NOT EXISTS "release_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"platform" text NOT NULL CHECK ("platform" IN (
		'desktop_win', 'desktop_mac', 'desktop_linux', 'web',
		'android_ota', 'android_apk', 'hw_agent', 'pg_runtime'
	)),
	"channel" text NOT NULL CHECK ("channel" IN ('canary', 'early', 'stable', 'pinned')),
	"version" text NOT NULL CHECK (length("version") BETWEEN 1 AND 64),
	"version_seq" bigint NOT NULL CHECK ("version_seq" > 0),
	"sha256" text NOT NULL CHECK ("sha256" ~ '^[0-9a-fA-F]{64}$'),
	"size_bytes" bigint NOT NULL CHECK ("size_bytes" > 0),
	"min_native_version_code" integer NOT NULL DEFAULT 0 CHECK ("min_native_version_code" >= 0),
	"min_schema_version" text NOT NULL CHECK (length("min_schema_version") BETWEEN 1 AND 160),
	"is_delta" boolean NOT NULL DEFAULT false,
	"mandatory" boolean NOT NULL DEFAULT false,
	"release_notes_ru" text NOT NULL DEFAULT '' CHECK (length("release_notes_ru") <= 8000),
	"artifact_url" text NOT NULL CHECK (
		"artifact_url" ~ '^https://'
		AND "artifact_url" !~ '^https://[^/@?#[:space:]]+@'
	),
	"blockmap_url" text CHECK (
		"blockmap_url" IS NULL
		OR (
			"blockmap_url" ~ '^https://'
			AND "blockmap_url" !~ '^https://[^/@?#[:space:]]+@'
		)
	),
	"key_id" text NOT NULL CHECK (length("key_id") BETWEEN 4 AND 128),
	"signature_ed25519" text NOT NULL CHECK (length("signature_ed25519") BETWEEN 80 AND 256),
	"published_at" timestamptz NOT NULL,
	"expires_at" timestamptz NOT NULL,
	"revoked_at" timestamptz,
	"metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"created_at" timestamptz NOT NULL DEFAULT now(),
	UNIQUE ("platform", "channel", "version"),
	UNIQUE ("platform", "channel", "version_seq"),
	CHECK ("expires_at" > "published_at")
);

CREATE TABLE IF NOT EXISTS "release_rollouts" (
	"release_id" uuid PRIMARY KEY REFERENCES "release_artifacts"("id") ON DELETE RESTRICT,
	"rollout_pct" integer NOT NULL CHECK ("rollout_pct" BETWEEN 0 AND 100),
	"kill_switch_active" boolean NOT NULL DEFAULT false,
	"kill_switch_reason" text CHECK ("kill_switch_reason" IS NULL OR length("kill_switch_reason") <= 500),
	"updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "tenant_release_pins" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"platform" text NOT NULL CHECK ("platform" IN (
		'desktop_win', 'desktop_mac', 'desktop_linux', 'web',
		'android_ota', 'android_apk', 'hw_agent', 'pg_runtime'
	)),
	"pinned_version" text NOT NULL CHECK (length("pinned_version") BETWEEN 1 AND 64),
	"channel" text NOT NULL CHECK ("channel" IN ('canary', 'early', 'stable', 'pinned')),
	"updated_at" timestamptz NOT NULL DEFAULT now(),
	UNIQUE ("tenant_id", "platform")
);

CREATE TABLE IF NOT EXISTS "fleet_node_heartbeats" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"node_fingerprint" text NOT NULL CHECK (length("node_fingerprint") BETWEEN 8 AND 128),
	"tenant_id" uuid NOT NULL REFERENCES "control_plane_tenants"("tenant_id") ON DELETE RESTRICT,
	"platform" text NOT NULL CHECK ("platform" IN (
		'desktop_win', 'desktop_mac', 'desktop_linux', 'web',
		'android_ota', 'android_apk', 'hw_agent', 'pg_runtime'
	)),
	"channel" text NOT NULL CHECK ("channel" IN ('canary', 'early', 'stable', 'pinned')),
	"current_version" text NOT NULL CHECK (length("current_version") BETWEEN 1 AND 64),
	"migration_head" text NOT NULL DEFAULT '' CHECK (length("migration_head") <= 160),
	"native_version_code" integer NOT NULL DEFAULT 0 CHECK ("native_version_code" >= 0),
	"rollback_events_24h" integer NOT NULL DEFAULT 0 CHECK ("rollback_events_24h" >= 0),
	"last_rollback_at" timestamptz,
	"rolled_back_from_version" text CHECK ("rolled_back_from_version" IS NULL OR length("rolled_back_from_version") <= 64),
	"last_seen_at" timestamptz NOT NULL DEFAULT now(),
	UNIQUE ("node_fingerprint", "platform")
);

CREATE INDEX IF NOT EXISTS "idx_cp_release_artifacts_lookup"
	ON "release_artifacts" ("platform", "channel", "version_seq" DESC)
	WHERE "revoked_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_cp_release_artifacts_version"
	ON "release_artifacts" ("platform", "version");

CREATE INDEX IF NOT EXISTS "idx_cp_tenant_release_pins_tenant"
	ON "tenant_release_pins" ("tenant_id");

CREATE INDEX IF NOT EXISTS "idx_cp_fleet_hb_canary_window"
	ON "fleet_node_heartbeats" ("platform", "channel", "last_seen_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_cp_fleet_hb_rollback_window"
	ON "fleet_node_heartbeats" ("platform", "channel", "last_rollback_at" DESC)
	WHERE "last_rollback_at" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_cp_fleet_hb_tenant"
	ON "fleet_node_heartbeats" ("tenant_id");
