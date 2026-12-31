import crypto from "node:crypto";
import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { dbRaw, tenantAlsStorage, transactionStorage } from "../db/client.js";
import { publicRouteIndex } from "../db/schema.js";
import { createApiLogger } from "../observability/logger.js";
import {
	derivePurposeSubkey,
	deriveTenantDomainKey,
	resolveBackupDecryptionKeys,
} from "./keyRing.js";

const publicRouteIndexLog = createApiLogger("publicRouteIndex");

export class PublicRouteIndexNestedTxError extends Error {
	readonly code = "PUBLIC_ROUTE_INDEX_NESTED_TX";
	constructor(operation: string) {
		super(
			`publicRouteIndex.${operation} must not be called inside an open database transaction (risk of pg.Pool exhaustion on max:5/10). Resolve public_route_index before opening a tenant TX.`,
		);
		this.name = "PublicRouteIndexNestedTxError";
	}
}

function assertNotInsideOpenTransaction(operation: string): void {
	if (tenantAlsStorage.getStore() || transactionStorage.getStore()) {
		const err = new PublicRouteIndexNestedTxError(operation);
		publicRouteIndexLog.error(
			{ operation, code: err.code },
			"[publicRouteIndex] Blocked nested dbRaw.transaction inside open ALS transaction",
		);
		throw err;
	}
}
const PUBLIC_ROUTE_PEPPER_PURPOSE = "public_route_index";
const PUBLIC_ROUTE_PEPPER_SCOPE = "v1";
const PUBLIC_ROUTE_PEPPER_ENV_NAMES = ["DENTE_PUBLIC_ROUTE_PEPPER"] as const;

export type PublicRouteIndexKind =
	| "budget_token"
	| "warranty_certificate"
	| "lab_order_token"
	| "lab_partner_token"
	| "appointment_action_code"
	| "photo_bridge_session"
	| "patient_id"
	| "sber_order"
	| "sbp_operation"
	| "medflex_clinic"
	| "max_bot"
	| "whatsapp_verify_token"
	| "whatsapp_phone_number_id"
	| "dicom_ae"
	| "single_org_fallback"
	| "org_directory"
	| "clinic_phone"
	| "portal_revoked_token"
	| "implant_passport_qr"
	| "booking_channel_clinic"
	| "fleet_node_fingerprint"
	| "open_api_key_hash"
	| "gap_offer_claim"
	| "signing_packet"
	| "clinic_mobile_app_slug";

export type PublicRouteIndexLookupResult =
	| {
			readonly status: "found";
			readonly organizationId: string;
			readonly resourceId: string | null;
			readonly metadataJson: Record<string, unknown>;
			readonly expiresAt: Date | null;
	  }
	| {
			readonly status: "ambiguous";
			readonly candidateOrgIds: string[];
	  }
	| {
			readonly status: "not_found";
	  };

export function getActivePublicRoutePepper(): Buffer {
	return deriveTenantDomainKey(
		PUBLIC_ROUTE_PEPPER_PURPOSE,
		PUBLIC_ROUTE_PEPPER_SCOPE,
		{ envNames: PUBLIC_ROUTE_PEPPER_ENV_NAMES },
	);
}

export function getActivePublicRoutePepperSetting(): string {
	return `hex:${getActivePublicRoutePepper().toString("hex")}`;
}

export function resolvePublicRoutePepperCandidates(): readonly Buffer[] {
	const peppers: Buffer[] = [];
	const seenHex = new Set<string>();
	const addPepper = (buf: Buffer): void => {
		const hex = buf.toString("hex");
		if (seenHex.has(hex)) return;
		seenHex.add(hex);
		peppers.push(buf);
	};

	addPepper(getActivePublicRoutePepper());

	const rawPrevious = process.env.DENTE_PUBLIC_ROUTE_PEPPER_PREVIOUS?.trim();
	if (rawPrevious) {
		for (const item of rawPrevious.split(",")) {
			const trimmed = item.trim();
			if (trimmed.length >= 16) {
				addPepper(
					deriveTenantDomainKey(
						PUBLIC_ROUTE_PEPPER_PURPOSE,
						PUBLIC_ROUTE_PEPPER_SCOPE,
						{ explicitSecret: trimmed },
					),
				);
			}
		}
	}

	for (const masterKey of resolveBackupDecryptionKeys()) {
		const derived = crypto
			.createHmac(
				"sha256",
				derivePurposeSubkey(masterKey, PUBLIC_ROUTE_PEPPER_PURPOSE),
			)
			.update(`${PUBLIC_ROUTE_PEPPER_PURPOSE}:${PUBLIC_ROUTE_PEPPER_SCOPE}`)
			.digest();
		addPepper(derived);
	}

	return peppers;
}

export function computePublicRouteTokenHmac(
	kind: PublicRouteIndexKind,
	rawToken: string,
	pepper: Buffer | string = getActivePublicRoutePepper(),
): string {
	const keyBuf = Buffer.isBuffer(pepper) ? pepper : Buffer.from(pepper, "utf8");
	const digest = crypto
		.createHmac("sha256", keyBuf)
		.update(`${kind}:${rawToken.trim()}`, "utf8")
		.digest("hex");
	return `hmac_v1:${digest}`;
}

export function computeLegacyPublicRouteTokenHash(
	kind: PublicRouteIndexKind,
	rawToken: string,
): string {
	return crypto
		.createHash("sha256")
		.update(`${kind}:${rawToken.trim()}`, "utf8")
		.digest("hex");
}

export function computePublicRouteTokenHash(
	kind: PublicRouteIndexKind,
	rawToken: string,
): string {
	return computePublicRouteTokenHmac(kind, rawToken);
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function readCandidateOrgIds(meta: Record<string, unknown>, primaryOrgId: string): string[] {
	const rawList = meta.candidateOrgIds;
	if (!Array.isArray(rawList)) return [primaryOrgId];
	const unique = new Set<string>();
	for (const entry of rawList) {
		if (typeof entry === "string" && entry.trim().length > 0) {
			unique.add(entry.trim());
		}
	}
	if (unique.size === 0) unique.add(primaryOrgId);
	return [...unique];
}

/**
 * Читает индекс публичных маршрутов `public_route_index` (non-RLS, 0 ПДн)
 * в READ ONLY транзакции на `dbRaw` без `app.superuser_bypass`.
 */
export async function resolvePublicRouteIndex(
	kind: PublicRouteIndexKind,
	rawToken: string,
	options: {
		readonly activeAt?: Date | undefined;
		readonly includeExpired?: boolean | undefined;
	} = {},
): Promise<PublicRouteIndexLookupResult> {
	const clean = rawToken.trim();
	if (!clean) return { status: "not_found" };
	assertNotInsideOpenTransaction("resolvePublicRouteIndex");

	const peppers = resolvePublicRoutePepperCandidates();
	const hmacCandidates = peppers.map((pepper) =>
		computePublicRouteTokenHmac(kind, clean, pepper),
	);
	const legacyHash = computeLegacyPublicRouteTokenHash(kind, clean);
	const orderedCandidates = [...new Set([...hmacCandidates, legacyHash])];

	const rows = await dbRaw.transaction(
		async (tx) =>
			tx
				.select({
					tokenHash: publicRouteIndex.tokenHash,
					organizationId: publicRouteIndex.organizationId,
					resourceId: publicRouteIndex.resourceId,
					metadataJson: publicRouteIndex.metadataJson,
					expiresAt: publicRouteIndex.expiresAt,
				})
				.from(publicRouteIndex)
				.where(
					and(
						eq(publicRouteIndex.kind, kind),
						inArray(publicRouteIndex.tokenHash, orderedCandidates),
					),
				),
		{
			isolationLevel: "read committed",
			accessMode: "read only",
		},
	);

	if (rows.length === 0) return { status: "not_found" };

	const byHash = new Map(rows.map((r) => [r.tokenHash, r]));
	let row: (typeof rows)[number] | null = null;
	for (const candidateHash of orderedCandidates) {
		const matched = byHash.get(candidateHash);
		if (matched) {
			row = matched;
			break;
		}
	}
	if (!row) return { status: "not_found" };

	if (row.tokenHash === legacyHash && !hmacCandidates.includes(row.tokenHash)) {
		publicRouteIndexLog.info(
			{ kind, legacyHashFallback: true },
			"[publicRouteIndex] Resolved token via legacy SHA-256 fallback",
		);
	}

	const effectiveActiveAt = options.activeAt ?? new Date();
	if (!options.includeExpired && row.expiresAt && row.expiresAt <= effectiveActiveAt) {
		return { status: "not_found" };
	}

	const metadataJson = isPlainRecord(row.metadataJson) ? row.metadataJson : {};
	if (metadataJson.ambiguous === true) {
		return {
			status: "ambiguous",
			candidateOrgIds: readCandidateOrgIds(metadataJson, row.organizationId),
		};
	}

	return {
		status: "found",
		organizationId: row.organizationId,
		resourceId: row.resourceId ?? null,
		metadataJson,
		expiresAt: row.expiresAt ?? null,
	};
}

export async function upsertPublicRouteIndex(input: {
	readonly kind: PublicRouteIndexKind;
	readonly rawToken: string;
	readonly organizationId: string;
	readonly resourceId?: string | null | undefined;
	readonly metadataJson?: Record<string, unknown> | undefined;
	readonly expiresAt?: Date | null | undefined;
}): Promise<void> {
	const clean = input.rawToken.trim();
	if (!clean || !input.organizationId) return;
	assertNotInsideOpenTransaction("upsertPublicRouteIndex");
	const metadataJsonStr = JSON.stringify(input.metadataJson ?? {});
	const pepperSetting = getActivePublicRoutePepperSetting();
	await dbRaw.transaction(
		async (tx) => {
			await tx.execute(
				sql`SELECT set_config('app.public_route_pepper', ${pepperSetting}, true)`,
			);
			await tx.execute(
				sql`SELECT public.dente_upsert_public_route_index(${input.kind}::text, ${clean}::text, ${input.organizationId}::uuid, ${input.resourceId ?? null}::uuid, ${metadataJsonStr}::jsonb, ${input.expiresAt ?? null}::timestamptz)`,
			);
		},
		{
			isolationLevel: "read committed",
			accessMode: "read write",
		},
	);
}

export async function deletePublicRouteIndex(
	kind: PublicRouteIndexKind,
	rawToken: string,
	organizationId: string,
): Promise<void> {
	const clean = rawToken.trim();
	if (!clean || !organizationId) return;
	assertNotInsideOpenTransaction("deletePublicRouteIndex");
	const pepperSetting = getActivePublicRoutePepperSetting();
	const previousHashes = resolvePublicRoutePepperCandidates()
		.slice(1)
		.map((pepper) => computePublicRouteTokenHmac(kind, clean, pepper));
	await dbRaw.transaction(
		async (tx) => {
			await tx.execute(
				sql`SELECT set_config('app.public_route_pepper', ${pepperSetting}, true)`,
			);
			await tx.execute(
				sql`SELECT public.dente_remove_public_route_index(${kind}::text, ${clean}::text, ${organizationId}::uuid)`,
			);
			for (const prevHash of previousHashes) {
				await tx.execute(
					sql`SELECT public.dente_remove_public_route_index_by_hash(${prevHash}::text, ${organizationId}::uuid)`,
				);
			}
		},
		{
			isolationLevel: "read committed",
			accessMode: "read write",
		},
	);
}

export async function listPublicRouteIndexEntries(
	kind: PublicRouteIndexKind,
	options: {
		readonly limit?: number | undefined;
		readonly expiresAfter?: Date | undefined;
		readonly expiresBefore?: Date | undefined;
	} = {},
): Promise<
	Array<{
		readonly organizationId: string;
		readonly resourceId: string | null;
		readonly metadataJson: Record<string, unknown>;
		readonly expiresAt: Date | null;
	}>
> {
	const limit = Math.max(1, Math.min(1000, options.limit ?? 100));
	assertNotInsideOpenTransaction("listPublicRouteIndexEntries");
	const conditions = [eq(publicRouteIndex.kind, kind)];
	if (options.expiresAfter) {
		conditions.push(gt(publicRouteIndex.expiresAt, options.expiresAfter));
	}
	if (options.expiresBefore) {
		conditions.push(lt(publicRouteIndex.expiresAt, options.expiresBefore));
	}

	const rows = await dbRaw.transaction(
		async (tx) =>
			tx
				.select({
					organizationId: publicRouteIndex.organizationId,
					resourceId: publicRouteIndex.resourceId,
					metadataJson: publicRouteIndex.metadataJson,
					expiresAt: publicRouteIndex.expiresAt,
				})
				.from(publicRouteIndex)
				.where(and(...conditions))
				.limit(limit),
		{
			isolationLevel: "read committed",
			accessMode: "read only",
		},
	);

	return rows.map((row) => ({
		organizationId: row.organizationId,
		resourceId: row.resourceId ?? null,
		metadataJson: isPlainRecord(row.metadataJson) ? row.metadataJson : {},
		expiresAt: row.expiresAt ?? null,
	}));
}
