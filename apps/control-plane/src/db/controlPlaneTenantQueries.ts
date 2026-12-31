import {
	ControlPlaneBillingError,
	type ControlPlaneTenantRecord,
	type FleetNodeHeartbeatInput,
	type FleetNodeRecord,
	type ReserveTenantSlugInput,
} from "../types/controlPlaneTypes.js";
import type { ControlPlanePgClient, ControlPlanePgPool } from "./controlPlanePool.js";
import {
	buildSlugSuggestions,
	mapFleetNodeRow,
	mapTenantRow,
	readPgErrorCode,
	readPgErrorConstraint,
	readRowNullableString,
	readRowString,
} from "./controlPlaneRowMappers.js";

export interface ReserveTenantSlugPgResult {
	readonly tenant: ControlPlaneTenantRecord;
	readonly clinicSlug: string;
	readonly androidPackageId: string | null;
}

async function resolveFreeSlugSuggestions(
	client: ControlPlanePgClient,
	normalizedSlug: string,
): Promise<readonly string[]> {
	const candidates = buildSlugSuggestions(normalizedSlug);
	const takenRes = await client.query(
		`SELECT "clinic_slug" FROM "control_plane_tenants" WHERE "clinic_slug" = ANY($1::text[])`,
		[candidates],
	);
	const taken = new Set(
		takenRes.rows
			.map((row) => readRowNullableString(row, "clinic_slug"))
			.filter((val): val is string => val !== null),
	);
	return candidates.filter((candidate) => !taken.has(candidate));
}

export async function reserveTenantSlugInTx(
	client: ControlPlanePgClient,
	input: ReserveTenantSlugInput,
): Promise<ReserveTenantSlugPgResult> {
	const normalizedSlug = input.clinicSlug.trim().toLowerCase();
	const normalizedPkg = input.androidPackageId?.trim().toLowerCase() ?? null;

	const existingSlugRes = await client.query(
		`SELECT "tenant_id" FROM "control_plane_tenants" WHERE "clinic_slug" = $1 FOR UPDATE`,
		[normalizedSlug],
	);
	const existingSlugRow = existingSlugRes.rows[0];
	if (existingSlugRow && readRowString(existingSlugRow, "tenant_id") !== input.tenantId) {
		const suggestedSlugs = await resolveFreeSlugSuggestions(client, normalizedSlug);
		throw new ControlPlaneBillingError(
			409,
			"SLUG_ALREADY_TAKEN",
			`Адрес "${normalizedSlug}" уже занят другой клиникой.`,
			{ suggestedSlugs },
		);
	}

	if (normalizedPkg) {
		const existingPkgRes = await client.query(
			`SELECT "tenant_id" FROM "control_plane_tenants" WHERE "android_package_id" = $1 FOR UPDATE`,
			[normalizedPkg],
		);
		const existingPkgRow = existingPkgRes.rows[0];
		if (existingPkgRow && readRowString(existingPkgRow, "tenant_id") !== input.tenantId) {
			throw new ControlPlaneBillingError(
				409,
				"ANDROID_PACKAGE_ALREADY_TAKEN",
				`Идентификатор приложения "${normalizedPkg}" уже занят.`,
			);
		}
	}

	try {
		const upsertRes = await client.query(
			`INSERT INTO "control_plane_tenants" (
				"tenant_id",
				"clinic_slug",
				"android_package_id",
				"deployment_mode",
				"tunnel_public_key_ed25519",
				"relay_cell_id"
			) VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT ("tenant_id") DO UPDATE SET
				"clinic_slug" = EXCLUDED."clinic_slug",
				"android_package_id" = COALESCE(EXCLUDED."android_package_id", "control_plane_tenants"."android_package_id"),
				"deployment_mode" = EXCLUDED."deployment_mode",
				"tunnel_public_key_ed25519" = COALESCE(EXCLUDED."tunnel_public_key_ed25519", "control_plane_tenants"."tunnel_public_key_ed25519"),
				"relay_cell_id" = EXCLUDED."relay_cell_id",
				"updated_at" = now()
			RETURNING *`,
			[
				input.tenantId,
				normalizedSlug,
				normalizedPkg,
				input.deploymentMode,
				input.tunnelPublicKeyEd25519 ?? null,
				input.relayCellId,
			],
		);
		const tenantRow = upsertRes.rows[0];
		if (!tenantRow) {
			throw new Error("Failed to upsert control_plane_tenants row");
		}

		if (normalizedPkg) {
			// Drop any stale clinic_slug row for this tenant before upserting so renames
			// never leave orphaned slugs or collide on UNIQUE (android_package_id).
			await client.query(
				`DELETE FROM "clinic_mobile_apps_global"
				WHERE "tenant_id" = $1 AND "clinic_slug" <> $2`,
				[input.tenantId, normalizedSlug],
			);
			const mobileUpsertRes = await client.query(
				`INSERT INTO "clinic_mobile_apps_global" (
					"tenant_id",
					"clinic_slug",
					"android_package_id",
					"app_display_name"
				) VALUES ($1, $2, $3, $4)
				ON CONFLICT ("clinic_slug") DO UPDATE SET
					"android_package_id" = EXCLUDED."android_package_id",
					"app_display_name" = EXCLUDED."app_display_name",
					"updated_at" = now()
				WHERE "clinic_mobile_apps_global"."tenant_id" = EXCLUDED."tenant_id"
				RETURNING "tenant_id"`,
				[
					input.tenantId,
					normalizedSlug,
					normalizedPkg,
					input.appDisplayName ?? normalizedSlug,
				],
			);
			if (mobileUpsertRes.rows.length === 0) {
				const suggestedSlugs = await resolveFreeSlugSuggestions(client, normalizedSlug);
				throw new ControlPlaneBillingError(
					409,
					"SLUG_ALREADY_TAKEN",
					`Адрес "${normalizedSlug}" уже занят другой клиникой.`,
					{ suggestedSlugs },
				);
			}
		} else {
			// Keep existing mobile app registration aligned when slug is renamed without packageId.
			await client.query(
				`UPDATE "clinic_mobile_apps_global"
				SET "clinic_slug" = $2, "updated_at" = now()
				WHERE "tenant_id" = $1 AND "clinic_slug" <> $2`,
				[input.tenantId, normalizedSlug],
			);
		}

		const tenant = mapTenantRow(tenantRow);
		return {
			tenant,
			clinicSlug: normalizedSlug,
			androidPackageId: tenant.androidPackageId,
		};
	} catch (err) {
		if (readPgErrorCode(err) === "23505") {
			const constraint = readPgErrorConstraint(err) ?? "";
			if (constraint.includes("android_package_id")) {
				throw new ControlPlaneBillingError(
					409,
					"ANDROID_PACKAGE_ALREADY_TAKEN",
					`Идентификатор приложения "${normalizedPkg ?? ""}" уже занят.`,
				);
			}
			const suggestedSlugs = await resolveFreeSlugSuggestions(client, normalizedSlug);
			throw new ControlPlaneBillingError(
				409,
				"SLUG_ALREADY_TAKEN",
				`Адрес "${normalizedSlug}" уже занят другой клиникой.`,
				{ suggestedSlugs },
			);
		}
		throw err;
	}
}

export async function upsertFleetNodeHeartbeatPg(
	pool: ControlPlanePgPool,
	input: FleetNodeHeartbeatInput,
): Promise<FleetNodeRecord> {
	const res = await pool.query(
		`INSERT INTO "fleet_nodes_global" (
			"tenant_id",
			"node_fingerprint",
			"app_version",
			"pg_version",
			"ram_tier",
			"last_dr_drill_status",
			"last_heartbeat_at"
		) VALUES ($1, $2, $3, $4, $5, $6, now())
		ON CONFLICT ("tenant_id", "node_fingerprint") DO UPDATE SET
			"app_version" = EXCLUDED."app_version",
			"pg_version" = COALESCE(EXCLUDED."pg_version", "fleet_nodes_global"."pg_version"),
			"ram_tier" = COALESCE(EXCLUDED."ram_tier", "fleet_nodes_global"."ram_tier"),
			"last_dr_drill_status" = COALESCE(EXCLUDED."last_dr_drill_status", "fleet_nodes_global"."last_dr_drill_status"),
			"last_heartbeat_at" = now()
		RETURNING *`,
		[
			input.tenantId,
			input.nodeFingerprint,
			input.appVersion,
			input.pgVersion ?? null,
			input.ramTier ?? null,
			input.lastDrDrillStatus ?? null,
		],
	);
	const row = res.rows[0];
	if (!row) {
		throw new Error("Failed to upsert fleet_nodes_global row");
	}
	return mapFleetNodeRow(row);
}
