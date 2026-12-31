/**
 * Zero-PHI Control Plane Release & Global Fleet Rollout contracts.
 * Reuses `@dental/shared/release` as the single SSOT for channels, platforms,
 * and TUF-lite signed release manifests.
 */

import {
	RELEASE_CHANNELS,
	RELEASE_PLATFORMS,
	releaseChannelNormalizedSchema,
	releaseChannelSchema,
	releasePlatformSchema,
	signedReleaseManifestSchema,
	type ReleaseChannel,
	type ReleasePlatform,
	type SignedReleaseManifest,
} from "@dental/shared/release";
import { z } from "zod";
import type { ControlPlaneQueryResultRow } from "../db/controlPlanePool.js";
import {
	readRowBigInt,
	readRowInt,
	readRowNullableString,
	readRowString,
} from "../db/controlPlaneRowMappers.js";

export {
	RELEASE_CHANNELS,
	RELEASE_PLATFORMS,
	releaseChannelNormalizedSchema,
	releaseChannelSchema,
	releasePlatformSchema,
	signedReleaseManifestSchema,
	type ReleaseChannel,
	type ReleasePlatform,
	type SignedReleaseManifest,
};

export const DEFAULT_CHANNEL_ROLLOUT_PCT: Readonly<Record<ReleaseChannel, number>> = {
	canary: 5,
	early: 20,
	stable: 100,
	pinned: 0,
};

export const PublishReleaseArtifactInputSchema = z
	.object({
		manifest: signedReleaseManifestSchema,
		rolloutPct: z.number().int().min(0).max(100).optional(),
		metadata: z.record(z.string().max(128), z.unknown()).optional(),
	})
	.strict();
export type PublishReleaseArtifactInput = z.infer<typeof PublishReleaseArtifactInputSchema>;

export const SetReleaseKillSwitchInputSchema = z
	.object({
		active: z.boolean(),
		reason: z.string().trim().max(500).optional(),
		rolloutPct: z.number().int().min(0).max(100).optional(),
	})
	.strict();
export type SetReleaseKillSwitchInput = z.infer<typeof SetReleaseKillSwitchInputSchema>;

export const ListReleaseArtifactsQuerySchema = z
	.object({
		platform: releasePlatformSchema.optional(),
		channel: releaseChannelNormalizedSchema.optional(),
		includeRevoked: z.boolean().optional(),
		limit: z.number().int().min(1).max(200).optional(),
	})
	.strict();
export type ListReleaseArtifactsFilter = z.infer<typeof ListReleaseArtifactsQuerySchema>;

export const UpsertTenantReleasePinInputSchema = z
	.object({
		tenantId: z.string().uuid(),
		platform: releasePlatformSchema,
		pinnedVersion: z.string().trim().min(1).max(64),
		channel: releaseChannelNormalizedSchema.default("pinned"),
	})
	.strict();
export type UpsertTenantReleasePinInput = z.infer<typeof UpsertTenantReleasePinInputSchema>;

export const FleetNodeReleaseHeartbeatInputSchema = z
	.object({
		tenantId: z.string().uuid(),
		nodeFingerprint: z.string().trim().min(8).max(128),
		platform: releasePlatformSchema,
		channel: releaseChannelNormalizedSchema,
		currentVersion: z.string().trim().min(1).max(64),
		migrationHead: z.string().trim().max(160).default(""),
		nativeVersionCode: z.number().int().nonnegative().safe().default(0),
		rolledBackFromVersion: z.string().trim().min(1).max(64).optional(),
	})
	.strict();
export type FleetNodeReleaseHeartbeatInput = z.infer<typeof FleetNodeReleaseHeartbeatInputSchema>;

export const EvaluateNodeUpdateInputSchema = z
	.object({
		tenantId: z.string().uuid().optional(),
		nodeFingerprint: z.string().trim().min(8).max(128),
		platform: releasePlatformSchema,
		channel: releaseChannelNormalizedSchema,
		currentVersion: z.string().trim().min(1).max(64),
		currentVersionSeq: z.number().int().nonnegative().safe().default(0),
		migrationHead: z.string().trim().max(160).default(""),
		nativeVersionCode: z.number().int().nonnegative().safe().default(0),
	})
	.strict();
export type EvaluateNodeUpdateInput = z.infer<typeof EvaluateNodeUpdateInputSchema>;

export interface ReleaseArtifactRecord {
	readonly id: string;
	readonly platform: ReleasePlatform;
	readonly channel: ReleaseChannel;
	readonly version: string;
	readonly versionSeq: number;
	readonly sha256: string;
	readonly sizeBytes: number;
	readonly minNativeVersionCode: number;
	readonly minSchemaVersion: string;
	readonly isDelta: boolean;
	readonly mandatory: boolean;
	readonly releaseNotesRu: string;
	readonly artifactUrl: string;
	readonly blockmapUrl: string | null;
	readonly keyId: string;
	readonly signatureEd25519: string;
	readonly publishedAtIso: string;
	readonly expiresAtIso: string;
	readonly revokedAtIso: string | null;
	readonly metadataJson: Readonly<Record<string, unknown>>;
	readonly createdAtIso: string;
}

export interface ReleaseRolloutRecord {
	readonly releaseId: string;
	readonly rolloutPct: number;
	readonly killSwitchActive: boolean;
	readonly killSwitchReason: string | null;
	readonly updatedAtIso: string;
}

export interface ReleaseArtifactWithRollout {
	readonly artifact: ReleaseArtifactRecord;
	readonly rollout: ReleaseRolloutRecord;
}

export interface TenantReleasePinRecord {
	readonly id: string;
	readonly tenantId: string;
	readonly platform: ReleasePlatform;
	readonly pinnedVersion: string;
	readonly channel: ReleaseChannel;
	readonly updatedAtIso: string;
}

export interface FleetNodeReleaseHeartbeatRecord {
	readonly id: string;
	readonly nodeFingerprint: string;
	readonly tenantId: string;
	readonly platform: ReleasePlatform;
	readonly channel: ReleaseChannel;
	readonly currentVersion: string;
	readonly migrationHead: string;
	readonly nativeVersionCode: number;
	readonly rollbackEvents24h: number;
	readonly lastRollbackAtIso: string | null;
	readonly rolledBackFromVersion: string | null;
	readonly lastSeenAtIso: string;
}

export interface CanaryRollbackStatsQuery {
	readonly platform?: ReleasePlatform | undefined;
	readonly windowHours?: number | undefined;
	readonly rollbackThresholdBps?: number | undefined;
	readonly minCanarySample?: number | undefined;
	readonly nowMs?: number | undefined;
}

/**
 * Strictly aggregate Zero-PHI stats across all clinics/tenants on the canary channel.
 * Contains zero tenant IDs, clinic names, or node fingerprints.
 */
export interface FleetCanaryRollbackStats {
	readonly platform: ReleasePlatform | "all";
	readonly windowHours: number;
	readonly activeCanaryNodes: number;
	readonly rolledBackCanaryNodes: number;
	readonly activeCanaryTenants: number;
	readonly rolledBackCanaryTenants: number;
	readonly rollbackRateBps: number;
	readonly tenantRollbackRateBps: number;
	readonly thresholdBps: number;
	readonly minCanarySample: number;
	readonly killSwitchTriggered: boolean;
}

export type UpdateBlockedReason =
	| "PINNED"
	| "NO_RELEASE_AVAILABLE"
	| "UP_TO_DATE"
	| "REVOKED"
	| "MANIFEST_EXPIRED"
	| "SIGNATURE_INVALID"
	| "KILL_SWITCH_ACTIVE"
	| "MIN_NATIVE_VERSION_REQUIRED"
	| "MIN_SCHEMA_VERSION_REQUIRED"
	| "OUTSIDE_ROLLOUT_BUCKET";

export interface NodeUpdateEvaluationResult {
	readonly platform: ReleasePlatform;
	readonly requestedChannel: ReleaseChannel;
	readonly effectiveChannel: ReleaseChannel;
	readonly currentVersion: string;
	readonly targetVersion: string | null;
	readonly pinnedVersion: string | null;
	readonly updateAvailable: boolean;
	readonly updateAllowed: boolean;
	readonly rolloutPct: number;
	readonly inRolloutBucket: boolean;
	readonly killSwitchActive: boolean;
	readonly canaryRollbackRateBps: number;
	readonly activeCanaryNodes: number;
	readonly blockedReason: UpdateBlockedReason | null;
	readonly reason: string;
	readonly manifest: SignedReleaseManifest | null;
}

/**
 * Deterministic domain-separated canonical representation for Ed25519 TUF-lite signing.
 */
export function canonicalizeReleaseManifestForSigning(
	manifest: Omit<SignedReleaseManifest, "signatureEd25519">,
): string {
	const canonical = {
		version: manifest.version,
		versionSeq: manifest.versionSeq,
		channel: manifest.channel,
		platform: manifest.platform,
		minNativeVersionCode: manifest.minNativeVersionCode,
		minSchemaVersion: manifest.minSchemaVersion,
		artifactUrl: manifest.artifactUrl,
		blockmapUrl: manifest.blockmapUrl ?? null,
		sha256: manifest.sha256.toLowerCase(),
		sizeBytes: manifest.sizeBytes,
		isDelta: manifest.isDelta,
		releaseNotesRu: manifest.releaseNotesRu,
		mandatory: manifest.mandatory,
		keyId: manifest.keyId,
		expiresAtIso: manifest.expiresAtIso,
		publishedAtIso: manifest.publishedAtIso,
	};
	return `DENTE_RELEASE_MANIFEST_V1\n${JSON.stringify(canonical)}`;
}

export function artifactToSignedManifest(artifact: ReleaseArtifactRecord): SignedReleaseManifest {
	return {
		version: artifact.version,
		versionSeq: artifact.versionSeq,
		channel: artifact.channel,
		platform: artifact.platform,
		minNativeVersionCode: artifact.minNativeVersionCode,
		minSchemaVersion: artifact.minSchemaVersion,
		artifactUrl: artifact.artifactUrl,
		...(artifact.blockmapUrl !== null ? { blockmapUrl: artifact.blockmapUrl } : {}),
		sha256: artifact.sha256,
		sizeBytes: artifact.sizeBytes,
		isDelta: artifact.isDelta,
		releaseNotesRu: artifact.releaseNotesRu,
		mandatory: artifact.mandatory,
		keyId: artifact.keyId,
		expiresAtIso: artifact.expiresAtIso,
		publishedAtIso: artifact.publishedAtIso,
		signatureEd25519: artifact.signatureEd25519,
	};
}

export function parseMigrationOrdinal(raw: string): number | null {
	const match = /^(\d+)/.exec(raw.trim());
	if (!match?.[1]) return null;
	const parsed = Number.parseInt(match[1], 10);
	return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function readRowBoolean(row: ControlPlaneQueryResultRow, col: string): boolean {
	const val = Reflect.get(row, col);
	if (typeof val === "boolean") return val;
	throw new Error(`Expected boolean column "${col}" in control-plane row`);
}

function readRowSafeBigIntNumber(row: ControlPlaneQueryResultRow, col: string): number {
	const big = readRowBigInt(row, col);
	if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) {
		throw new Error(`Column "${col}" exceeds safe integer range`);
	}
	return Number(big);
}

function readRowRecord(row: ControlPlaneQueryResultRow, col: string): Record<string, unknown> {
	const val = Reflect.get(row, col);
	if (val !== null && typeof val === "object" && !Array.isArray(val)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(val)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

function parsePlatform(raw: string): ReleasePlatform {
	const parsed = releasePlatformSchema.safeParse(raw);
	if (!parsed.success) {
		throw new Error(`Unknown release platform in DB: ${raw}`);
	}
	return parsed.data;
}

function parseChannel(raw: string): ReleaseChannel {
	const parsed = releaseChannelSchema.safeParse(raw);
	if (!parsed.success) {
		throw new Error(`Unknown release channel in DB: ${raw}`);
	}
	return parsed.data;
}

export function mapReleaseArtifactWithRolloutRow(
	row: ControlPlaneQueryResultRow,
): ReleaseArtifactWithRollout {
	const id = readRowString(row, "id");
	return {
		artifact: {
			id,
			platform: parsePlatform(readRowString(row, "platform")),
			channel: parseChannel(readRowString(row, "channel")),
			version: readRowString(row, "version"),
			versionSeq: readRowSafeBigIntNumber(row, "version_seq"),
			sha256: readRowString(row, "sha256"),
			sizeBytes: readRowSafeBigIntNumber(row, "size_bytes"),
			minNativeVersionCode: readRowInt(row, "min_native_version_code"),
			minSchemaVersion: readRowString(row, "min_schema_version"),
			isDelta: readRowBoolean(row, "is_delta"),
			mandatory: readRowBoolean(row, "mandatory"),
			releaseNotesRu: readRowString(row, "release_notes_ru"),
			artifactUrl: readRowString(row, "artifact_url"),
			blockmapUrl: readRowNullableString(row, "blockmap_url"),
			keyId: readRowString(row, "key_id"),
			signatureEd25519: readRowString(row, "signature_ed25519"),
			publishedAtIso: readRowString(row, "published_at"),
			expiresAtIso: readRowString(row, "expires_at"),
			revokedAtIso: readRowNullableString(row, "revoked_at"),
			metadataJson: readRowRecord(row, "metadata_json"),
			createdAtIso: readRowString(row, "created_at"),
		},
		rollout: {
			releaseId: id,
			rolloutPct: readRowInt(row, "rollout_pct"),
			killSwitchActive: readRowBoolean(row, "kill_switch_active"),
			killSwitchReason: readRowNullableString(row, "kill_switch_reason"),
			updatedAtIso: readRowString(row, "rollout_updated_at"),
		},
	};
}

export function mapTenantReleasePinRow(row: ControlPlaneQueryResultRow): TenantReleasePinRecord {
	return {
		id: readRowString(row, "id"),
		tenantId: readRowString(row, "tenant_id"),
		platform: parsePlatform(readRowString(row, "platform")),
		pinnedVersion: readRowString(row, "pinned_version"),
		channel: parseChannel(readRowString(row, "channel")),
		updatedAtIso: readRowString(row, "updated_at"),
	};
}

export function mapFleetNodeReleaseHeartbeatRow(
	row: ControlPlaneQueryResultRow,
): FleetNodeReleaseHeartbeatRecord {
	return {
		id: readRowString(row, "id"),
		nodeFingerprint: readRowString(row, "node_fingerprint"),
		tenantId: readRowString(row, "tenant_id"),
		platform: parsePlatform(readRowString(row, "platform")),
		channel: parseChannel(readRowString(row, "channel")),
		currentVersion: readRowString(row, "current_version"),
		migrationHead: readRowString(row, "migration_head"),
		nativeVersionCode: readRowInt(row, "native_version_code"),
		rollbackEvents24h: readRowInt(row, "rollback_events_24h"),
		lastRollbackAtIso: readRowNullableString(row, "last_rollback_at"),
		rolledBackFromVersion: readRowNullableString(row, "rolled_back_from_version"),
		lastSeenAtIso: readRowString(row, "last_seen_at"),
	};
}
