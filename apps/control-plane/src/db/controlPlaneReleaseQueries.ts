/**
 * PostgreSQL 18 queries for Zero-PHI release artifacts, rollouts, tenant pins,
 * and fleet-wide 24h canary rollback telemetry.
 */

import { ControlPlaneBillingError } from "../types/controlPlaneTypes.js";
import {
	DEFAULT_CHANNEL_ROLLOUT_PCT,
	mapFleetNodeReleaseHeartbeatRow,
	mapReleaseArtifactWithRolloutRow,
	mapTenantReleasePinRow,
	type CanaryRollbackStatsQuery,
	type FleetCanaryRollbackStats,
	type FleetNodeReleaseHeartbeatInput,
	type FleetNodeReleaseHeartbeatRecord,
	type ListReleaseArtifactsFilter,
	type PublishReleaseArtifactInput,
	type ReleaseArtifactWithRollout,
	type ReleasePlatform,
	type SetReleaseKillSwitchInput,
	type TenantReleasePinRecord,
	type UpsertTenantReleasePinInput,
} from "../types/releaseTypes.js";
import type { ControlPlanePgClient, ControlPlanePgPool } from "./controlPlanePool.js";
import {
	readPgErrorCode,
	readRowBigInt,
	readRowInt,
	UUID_RE,
} from "./controlPlaneRowMappers.js";

const SELECT_RELEASE_JOIN_SQL = `
	SELECT
		a."id",
		a."platform",
		a."channel",
		a."version",
		a."version_seq",
		a."sha256",
		a."size_bytes",
		a."min_native_version_code",
		a."min_schema_version",
		a."is_delta",
		a."mandatory",
		a."release_notes_ru",
		a."artifact_url",
		a."blockmap_url",
		a."key_id",
		a."signature_ed25519",
		a."published_at",
		a."expires_at",
		a."revoked_at",
		a."metadata_json",
		a."created_at",
		r."rollout_pct",
		r."kill_switch_active",
		r."kill_switch_reason",
		r."updated_at" AS "rollout_updated_at"
	FROM "release_artifacts" a
	INNER JOIN "release_rollouts" r ON r."release_id" = a."id"
`;

export async function publishReleaseArtifactInTx(
	client: ControlPlanePgClient,
	input: PublishReleaseArtifactInput,
): Promise<ReleaseArtifactWithRollout> {
	const { manifest } = input;
	const lockKey = `${manifest.platform}:${manifest.channel}`;
	await client.query(
		`SELECT pg_advisory_xact_lock(hashtext('cp_release_pub:' || $1))`,
		[lockKey],
	);

	const maxSeqRes = await client.query(
		`SELECT COALESCE(MAX("version_seq"), 0)::bigint AS max_seq
		FROM "release_artifacts"
		WHERE "platform" = $1 AND "channel" = $2`,
		[manifest.platform, manifest.channel],
	);
	const maxSeqRow = maxSeqRes.rows[0];
	const maxSeq = maxSeqRow ? readRowBigInt(maxSeqRow, "max_seq") : 0n;
	if (BigInt(manifest.versionSeq) <= maxSeq) {
		throw new ControlPlaneBillingError(
			409,
			"VERSION_SEQ_DOWNGRADE",
			`Номер последовательности ${manifest.versionSeq} должен быть строго больше текущего ${maxSeq.toString()}.`,
			{ currentMaxVersionSeq: Number(maxSeq), receivedVersionSeq: manifest.versionSeq },
		);
	}

	const rolloutPct = input.rolloutPct ?? DEFAULT_CHANNEL_ROLLOUT_PCT[manifest.channel];
	let insertedId: string;
	try {
		const artRes = await client.query(
			`INSERT INTO "release_artifacts" (
				"platform", "channel", "version", "version_seq", "sha256", "size_bytes",
				"min_native_version_code", "min_schema_version", "is_delta", "mandatory",
				"release_notes_ru", "artifact_url", "blockmap_url", "key_id",
				"signature_ed25519", "published_at", "expires_at", "metadata_json"
			) VALUES (
				$1, $2, $3, $4::bigint, $5, $6::bigint,
				$7, $8, $9, $10,
				$11, $12, $13, $14,
				$15, $16::timestamptz, $17::timestamptz, $18::jsonb
			) RETURNING "id"`,
			[
				manifest.platform,
				manifest.channel,
				manifest.version,
				String(manifest.versionSeq),
				manifest.sha256.toLowerCase(),
				String(manifest.sizeBytes),
				manifest.minNativeVersionCode,
				manifest.minSchemaVersion,
				manifest.isDelta,
				manifest.mandatory,
				manifest.releaseNotesRu,
				manifest.artifactUrl,
				manifest.blockmapUrl ?? null,
				manifest.keyId,
				manifest.signatureEd25519,
				manifest.publishedAtIso,
				manifest.expiresAtIso,
				JSON.stringify(input.metadata ?? {}),
			],
		);
		const artRow = artRes.rows[0];
		const rawId = artRow ? Reflect.get(artRow, "id") : undefined;
		if (typeof rawId !== "string") {
			throw new Error("Failed to insert release_artifacts row");
		}
		insertedId = rawId;
	} catch (err) {
		if (readPgErrorCode(err) === "23505") {
			throw new ControlPlaneBillingError(
				409,
				"RELEASE_ALREADY_EXISTS",
				`Релиз ${manifest.version} для ${manifest.platform}/${manifest.channel} уже опубликован.`,
			);
		}
		throw err;
	}

	await client.query(
		`INSERT INTO "release_rollouts" ("release_id", "rollout_pct", "kill_switch_active", "kill_switch_reason")
		VALUES ($1, $2, false, NULL)`,
		[insertedId, rolloutPct],
	);

	const fullRes = await client.query(
		`${SELECT_RELEASE_JOIN_SQL} WHERE a."id" = $1 LIMIT 1`,
		[insertedId],
	);
	const fullRow = fullRes.rows[0];
	if (!fullRow) {
		throw new Error(`Failed to reload release artifact ${insertedId}`);
	}
	return mapReleaseArtifactWithRolloutRow(fullRow);
}

export async function listReleaseArtifactsPg(
	pool: ControlPlanePgPool,
	filter?: ListReleaseArtifactsFilter,
): Promise<readonly ReleaseArtifactWithRollout[]> {
	const conditions: string[] = [];
	const values: unknown[] = [];

	if (filter?.platform) {
		values.push(filter.platform);
		conditions.push(`a."platform" = $${values.length}`);
	}
	if (filter?.channel) {
		values.push(filter.channel);
		conditions.push(`a."channel" = $${values.length}`);
	}
	if (!filter?.includeRevoked) {
		conditions.push(`a."revoked_at" IS NULL`);
	}

	const limit = Math.max(1, Math.min(200, filter?.limit ?? 100));
	values.push(limit);

	const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
	const res = await pool.query(
		`${SELECT_RELEASE_JOIN_SQL} ${whereClause} ORDER BY a."version_seq" DESC, a."created_at" DESC LIMIT $${values.length}`,
		values,
	);
	return res.rows.map(mapReleaseArtifactWithRolloutRow);
}

export async function getReleaseArtifactByIdPg(
	pool: ControlPlanePgPool,
	releaseId: string,
): Promise<ReleaseArtifactWithRollout | null> {
	if (!UUID_RE.test(releaseId)) return null;
	const res = await pool.query(
		`${SELECT_RELEASE_JOIN_SQL} WHERE a."id" = $1 LIMIT 1`,
		[releaseId],
	);
	const row = res.rows[0];
	return row ? mapReleaseArtifactWithRolloutRow(row) : null;
}

export async function setReleaseKillSwitchInTx(
	client: ControlPlanePgClient,
	releaseId: string,
	input: SetReleaseKillSwitchInput,
): Promise<ReleaseArtifactWithRollout> {
	if (!UUID_RE.test(releaseId)) {
		throw new ControlPlaneBillingError(400, "INVALID_UUID", "Некорректный идентификатор релиза.");
	}
	const lockRes = await client.query(
		`SELECT "release_id", "rollout_pct" FROM "release_rollouts" WHERE "release_id" = $1 FOR UPDATE`,
		[releaseId],
	);
	const lockedRow = lockRes.rows[0];
	if (!lockedRow) {
		throw new ControlPlaneBillingError(404, "RELEASE_NOT_FOUND", "Релиз не найден.");
	}

	const currentRolloutPct = readRowInt(lockedRow, "rollout_pct");
	const nextRolloutPct = input.rolloutPct ?? currentRolloutPct;
	const nextReason = input.active ? (input.reason ?? "Остановка выпуска администратором.") : null;

	await client.query(
		`UPDATE "release_rollouts"
		SET "kill_switch_active" = $2,
			"kill_switch_reason" = $3,
			"rollout_pct" = $4,
			"updated_at" = now()
		WHERE "release_id" = $1`,
		[releaseId, input.active, nextReason, nextRolloutPct],
	);

	const fullRes = await client.query(
		`${SELECT_RELEASE_JOIN_SQL} WHERE a."id" = $1 LIMIT 1`,
		[releaseId],
	);
	const fullRow = fullRes.rows[0];
	if (!fullRow) {
		throw new ControlPlaneBillingError(404, "RELEASE_NOT_FOUND", "Релиз не найден.");
	}
	return mapReleaseArtifactWithRolloutRow(fullRow);
}

export async function upsertTenantReleasePinInTx(
	client: ControlPlanePgClient,
	input: UpsertTenantReleasePinInput,
): Promise<TenantReleasePinRecord> {
	try {
		const res = await client.query(
			`INSERT INTO "tenant_release_pins" ("tenant_id", "platform", "pinned_version", "channel", "updated_at")
			VALUES ($1, $2, $3, $4, now())
			ON CONFLICT ("tenant_id", "platform") DO UPDATE SET
				"pinned_version" = EXCLUDED."pinned_version",
				"channel" = EXCLUDED."channel",
				"updated_at" = now()
			RETURNING *`,
			[input.tenantId, input.platform, input.pinnedVersion, input.channel],
		);
		const row = res.rows[0];
		if (!row) {
			throw new Error("Failed to upsert tenant_release_pins row");
		}
		return mapTenantReleasePinRow(row);
	} catch (err) {
		if (readPgErrorCode(err) === "23503") {
			throw new ControlPlaneBillingError(
				404,
				"TENANT_NOT_FOUND",
				"Клиника не найдена в реестре control plane.",
			);
		}
		throw err;
	}
}

export async function getTenantReleasePinPg(
	pool: ControlPlanePgPool,
	tenantId: string,
	platform: ReleasePlatform,
): Promise<TenantReleasePinRecord | null> {
	if (!UUID_RE.test(tenantId)) return null;
	const res = await pool.query(
		`SELECT * FROM "tenant_release_pins" WHERE "tenant_id" = $1 AND "platform" = $2 LIMIT 1`,
		[tenantId, platform],
	);
	const row = res.rows[0];
	return row ? mapTenantReleasePinRow(row) : null;
}

export async function upsertFleetNodeReleaseHeartbeatPg(
	pool: ControlPlanePgPool,
	input: FleetNodeReleaseHeartbeatInput,
	nowIso: string = new Date().toISOString(),
): Promise<FleetNodeReleaseHeartbeatRecord> {
	const hasRollback = Boolean(input.rolledBackFromVersion);
	const windowStartIso = new Date(Date.parse(nowIso) - 24 * 60 * 60 * 1000).toISOString();

	try {
		const res = await pool.query(
			`INSERT INTO "fleet_node_heartbeats" (
				"node_fingerprint", "tenant_id", "platform", "channel",
				"current_version", "migration_head", "native_version_code",
				"rollback_events_24h", "last_rollback_at", "rolled_back_from_version", "last_seen_at"
			) VALUES (
				$1, $2, $3, $4,
				$5, $6, $7,
				$8, $9::timestamptz, $10, $11::timestamptz
			)
			ON CONFLICT ("node_fingerprint", "platform") DO UPDATE SET
				"tenant_id" = EXCLUDED."tenant_id",
				"channel" = EXCLUDED."channel",
				"current_version" = EXCLUDED."current_version",
				"migration_head" = EXCLUDED."migration_head",
				"native_version_code" = EXCLUDED."native_version_code",
				"rollback_events_24h" = CASE
					WHEN $12::boolean THEN
						CASE
							WHEN "fleet_node_heartbeats"."last_rollback_at" IS NOT NULL
								AND "fleet_node_heartbeats"."last_rollback_at" >= $13::timestamptz
							THEN "fleet_node_heartbeats"."rollback_events_24h" + 1
							ELSE 1
						END
					WHEN "fleet_node_heartbeats"."last_rollback_at" IS NOT NULL
						AND "fleet_node_heartbeats"."last_rollback_at" >= $13::timestamptz
					THEN "fleet_node_heartbeats"."rollback_events_24h"
					ELSE 0
				END,
				"last_rollback_at" = CASE
					WHEN $12::boolean THEN $11::timestamptz
					ELSE "fleet_node_heartbeats"."last_rollback_at"
				END,
				"rolled_back_from_version" = CASE
					WHEN $12::boolean THEN EXCLUDED."rolled_back_from_version"
					WHEN "fleet_node_heartbeats"."last_rollback_at" IS NOT NULL
						AND "fleet_node_heartbeats"."last_rollback_at" >= $13::timestamptz
					THEN "fleet_node_heartbeats"."rolled_back_from_version"
					ELSE NULL
				END,
				"last_seen_at" = $11::timestamptz
			WHERE "fleet_node_heartbeats"."tenant_id" = EXCLUDED."tenant_id"
			RETURNING *`,
			[
				input.nodeFingerprint,
				input.tenantId,
				input.platform,
				input.channel,
				input.currentVersion,
				input.migrationHead,
				input.nativeVersionCode,
				hasRollback ? 1 : 0,
				hasRollback ? nowIso : null,
				input.rolledBackFromVersion ?? null,
				nowIso,
				hasRollback,
				windowStartIso,
			],
		);
		const row = res.rows[0];
		if (!row) {
			throw new ControlPlaneBillingError(
				409,
				"FLEET_NODE_OWNERSHIP_CONFLICT",
				"Узел с таким идентификатором уже зарегистрирован за другой клиникой.",
			);
		}
		return mapFleetNodeReleaseHeartbeatRow(row);
	} catch (err) {
		if (readPgErrorCode(err) === "23503") {
			throw new ControlPlaneBillingError(
				404,
				"TENANT_NOT_FOUND",
				"Клиника не найдена в реестре control plane.",
			);
		}
		throw err;
	}
}

/**
 * Fleet-wide Zero-PHI canary rollback aggregation across ALL clinics (never filtered by tenant_id).
 */
export async function getFleetCanaryRollbackStatsPg(
	pool: ControlPlanePgPool,
	params: CanaryRollbackStatsQuery,
): Promise<FleetCanaryRollbackStats> {
	const windowHours = Math.max(1, Math.min(168, Math.trunc(params.windowHours ?? 24)));
	const thresholdBps = Math.max(1, Math.min(10_000, Math.trunc(params.rollbackThresholdBps ?? 200)));
	const minCanarySample = Math.max(1, Math.min(100_000, Math.trunc(params.minCanarySample ?? 5)));
	const nowMs = params.nowMs ?? Date.now();
	const sinceIso = new Date(nowMs - windowHours * 60 * 60 * 1000).toISOString();

	const values: unknown[] = [sinceIso];
	let platformClause = "";
	if (params.platform) {
		values.push(params.platform);
		platformClause = `AND "platform" = $2`;
	}

	const res = await pool.query(
		`SELECT
			COUNT(DISTINCT "node_fingerprint")::int AS "active_canary_nodes",
			COUNT(DISTINCT "node_fingerprint") FILTER (
				WHERE "rollback_events_24h" > 0 AND "last_rollback_at" >= $1::timestamptz
			)::int AS "rolled_back_canary_nodes",
			COUNT(DISTINCT "tenant_id")::int AS "active_canary_tenants",
			COUNT(DISTINCT "tenant_id") FILTER (
				WHERE "rollback_events_24h" > 0 AND "last_rollback_at" >= $1::timestamptz
			)::int AS "rolled_back_canary_tenants"
		FROM "fleet_node_heartbeats"
		WHERE "channel" = 'canary'
			AND "last_seen_at" >= $1::timestamptz
			${platformClause}`,
		values,
	);
	const row = res.rows[0];
	const activeCanaryNodes = row ? readRowInt(row, "active_canary_nodes") : 0;
	const rolledBackCanaryNodes = row ? readRowInt(row, "rolled_back_canary_nodes") : 0;
	const activeCanaryTenants = row ? readRowInt(row, "active_canary_tenants") : 0;
	const rolledBackCanaryTenants = row ? readRowInt(row, "rolled_back_canary_tenants") : 0;
	const rollbackRateBps =
		activeCanaryNodes > 0
			? Math.round((rolledBackCanaryNodes * 10_000) / activeCanaryNodes)
			: 0;
	const tenantRollbackRateBps =
		activeCanaryTenants > 0
			? Math.round((rolledBackCanaryTenants * 10_000) / activeCanaryTenants)
			: 0;
	// Vote per DISTINCT tenant so one compromised clinic cannot trigger a fleet-wide DoS kill-switch.
	const killSwitchTriggered =
		activeCanaryTenants >= minCanarySample && tenantRollbackRateBps >= thresholdBps;

	return {
		platform: params.platform ?? "all",
		windowHours,
		activeCanaryNodes,
		rolledBackCanaryNodes,
		activeCanaryTenants,
		rolledBackCanaryTenants,
		rollbackRateBps,
		tenantRollbackRateBps,
		thresholdBps,
		minCanarySample,
		killSwitchTriggered,
	};
}
