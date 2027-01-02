import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
	computePayloadHash,
	type LanMeshHandshakePayload,
	lanMeshHandshakePayloadSchema,
	type LanMeshRole,
	lanMeshRoleSchema,
	type QueuedMeshMutation,
	type SyncMutationEntityKind,
	type SyncMutationEnvelope,
} from "@dental/shared";
import { CANONICAL_BASELINE_FILE, SQUASHED_THRESHOLD } from "../../db/migrate.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";

const meshLogger = createApiLogger("lanMeshService");

const DEFAULT_APP_VERSION_FALLBACK = "0.1.0";
const MAX_PACKAGE_JSON_BYTES = 256 * 1024;
let cachedRuntimeAppVersion: string | null = null;
let cachedRuntimeSchemaVersion: number | null = null;

/**
 * Resolves application version dynamically from package.json / environment without hardcoded stubs.
 */
export function resolveRuntimeAppVersion(): string {
	const envVer = process.env.DENTE_APP_VERSION?.trim();
	if (envVer) return envVer;
	if (cachedRuntimeAppVersion) return cachedRuntimeAppVersion;

	const hereDir = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [
		path.resolve(hereDir, "../../../package.json"),
		path.resolve(hereDir, "../../../../../package.json"),
	];
	for (const pkgPath of candidates) {
		try {
			const stat = fs.lstatSync(pkgPath);
			if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_PACKAGE_JSON_BYTES) {
				meshLogger.warn(
					{ pkgPath, isSymlink: stat.isSymbolicLink(), sizeBytes: stat.size },
					"Skipped unsafe or oversized package.json while resolving runtime version",
				);
				continue;
			}
			const raw = fs.readFileSync(pkgPath, "utf8");
			const parsed: unknown = JSON.parse(raw);
			if (
				parsed &&
				typeof parsed === "object" &&
				"version" in parsed &&
				typeof parsed.version === "string" &&
				parsed.version.trim()
			) {
				cachedRuntimeAppVersion = parsed.version.trim();
				return cachedRuntimeAppVersion;
			}
		} catch (err: unknown) {
			meshLogger.debug(
				{ err: safeLogError(err), pkgPath },
				"Fallback reading package.json version",
			);
		}
	}
	cachedRuntimeAppVersion = DEFAULT_APP_VERSION_FALLBACK;
	return cachedRuntimeAppVersion;
}

/**
 * Resolves schema version dynamically from `apps/api/drizzle/*.sql` migration sequence numbers.
 */
export function resolveRuntimeSchemaVersion(): number {
	const envSchema = process.env.DENTE_SCHEMA_VERSION?.trim();
	if (envSchema) {
		const parsed = Number.parseInt(envSchema, 10);
		if (Number.isFinite(parsed) && parsed > 0) return parsed;
	}
	if (cachedRuntimeSchemaVersion !== null) return cachedRuntimeSchemaVersion;

	const hereDir = path.dirname(fileURLToPath(import.meta.url));
	const drizzleCandidates = [
		path.resolve(hereDir, "../../../drizzle"),
		path.resolve(process.cwd(), "apps/api/drizzle"),
	];
	let maxNum = 0;
	for (const dirPath of drizzleCandidates) {
		try {
			const entries = fs.readdirSync(dirPath);
			for (const entry of entries) {
				if (!entry.endsWith(".sql")) continue;
				if (entry === CANONICAL_BASELINE_FILE) {
					if (SQUASHED_THRESHOLD > maxNum) {
						maxNum = SQUASHED_THRESHOLD;
					}
					continue;
				}
				const match = /^(\d+)/.exec(entry);
				if (match?.[1]) {
					const num = Number.parseInt(match[1], 10);
					if (Number.isFinite(num) && num > maxNum) {
						maxNum = num;
					}
				}
			}
			if (maxNum > 0) {
				cachedRuntimeSchemaVersion = maxNum;
				return cachedRuntimeSchemaVersion;
			}
		} catch (err: unknown) {
			meshLogger.debug(
				{ err: safeLogError(err), dirPath },
				"Fallback scanning drizzle migrations",
			);
		}
	}
	return 1;
}

export function generateUuidV7(): string {
	const bytes = crypto.randomBytes(16);
	const now = BigInt(Date.now());
	bytes[0] = Number((now >> 40n) & 0xffn);
	bytes[1] = Number((now >> 32n) & 0xffn);
	bytes[2] = Number((now >> 24n) & 0xffn);
	bytes[3] = Number((now >> 16n) & 0xffn);
	bytes[4] = Number((now >> 8n) & 0xffn);
	bytes[5] = Number(now & 0xffn);
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function toSyncEntityKind(kind: string): SyncMutationEntityKind {
	const normalized = kind.toLowerCase().trim();
	if (normalized === "appointment") return "appointment";
	if (normalized === "visit") return "visit";
	if (
		normalized === "tooth_status" ||
		normalized === "odontogram" ||
		normalized === "odontogram_status" ||
		normalized === "odontogram_state"
	) {
		return "odontogram_state";
	}
	if (normalized === "payment" || normalized === "receipt") return "payment";
	if (normalized === "invoice" || normalized === "patient_invoice") return "patient_invoice";
	if (normalized === "visit_diary" || normalized === "diary") return "visit_diary";
	if (normalized === "treatment_item" || normalized === "service") return "treatment_item";
	if (normalized === "clinical_task") return "clinical_task";
	if (normalized === "patient_administrative_profile") return "patient_administrative_profile";
	return "patient";
}

export function parseLanMeshRole(rawRole: string | undefined): LanMeshRole | undefined {
	if (!rawRole) return undefined;
	const parsed = lanMeshRoleSchema.safeParse(rawRole.trim());
	return parsed.success ? parsed.data : undefined;
}

export function parseMeshHandshakeEnvelope(rawResponse: unknown): LanMeshHandshakePayload | null {
	if (!rawResponse || typeof rawResponse !== "object" || Array.isArray(rawResponse)) {
		return null;
	}
	if (!("handshake" in rawResponse)) return null;
	const candidate = Reflect.get(rawResponse, "handshake");
	const parsed = lanMeshHandshakePayloadSchema.safeParse(candidate);
	return parsed.success ? parsed.data : null;
}

export const LAN_MESH_BRIDGE_SECRET_ENV = "DENTE_LAN_MESH_SECRET";
export const LAN_MESH_BRIDGE_SECRET_HEADER = "x-dente-mesh-bridge-secret";
export const LAN_MESH_BRIDGE_SCOPE = "mesh_bridge";

export function buildInternalAuthHeaders(
	clinicId: string,
	nodeId: string,
	extra: Record<string, string | number> = {},
): Record<string, string | number> {
	const clinicToken = signToken(
		{
			organizationId: clinicId,
			role: "clinic",
			nodeId,
			tokenScope: LAN_MESH_BRIDGE_SCOPE,
		},
		authTokenSecret(),
		300,
	);
	const meshBridgeSecret = process.env[LAN_MESH_BRIDGE_SECRET_ENV]?.trim();
	return {
		"x-dente-clinic-token": clinicToken,
		"Idempotency-Key": generateUuidV7(),
		...(meshBridgeSecret ? { [LAN_MESH_BRIDGE_SECRET_HEADER]: meshBridgeSecret } : {}),
		...extra,
	};
}

export function buildSubnetCandidateIps(primaryIp: string): string[] {
	const candidates: string[] = ["127.0.0.1"];
	const candidateSet = new Set<string>(candidates);

	if (primaryIp !== "127.0.0.1") {
		const parts = primaryIp.split(".");
		if (parts.length === 4) {
			const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
			const currentOctet = Number.parseInt(parts[3] || "0", 10);

			for (const octet of [1]) {
				const ip = `${prefix}.${octet}`;
				if (!candidateSet.has(ip)) {
					candidateSet.add(ip);
					candidates.push(ip);
				}
			}
			for (let octet = 2; octet <= 254; octet++) {
				if (octet === currentOctet) continue;
				const ip = `${prefix}.${octet}`;
				if (!candidateSet.has(ip)) {
					candidateSet.add(ip);
					candidates.push(ip);
				}
			}
		}
	}

	return candidates;
}

export function buildSyncMutationEnvelope(
	nodeId: string,
	mutation: QueuedMeshMutation,
): SyncMutationEnvelope {
	return {
		mutationId: mutation.id,
		idempotencyKey: mutation.idempotencyKey,
		payloadHash: computePayloadHash(mutation.payload),
		entityKind: toSyncEntityKind(mutation.entityKind),
		entityId: mutation.entityId,
		action:
			mutation.action === "delete"
				? "delete"
				: mutation.action === "create"
					? "create"
					: "update",
		payload: mutation.payload,
		updatedAt: new Date(mutation.timestamp).toISOString(),
		clientId: nodeId,
	};
}
