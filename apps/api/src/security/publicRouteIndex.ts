import crypto from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { publicRouteIndex } from "../db/schema.js";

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

export function computePublicRouteTokenHash(
	kind: PublicRouteIndexKind,
	rawToken: string,
): string {
	return crypto
		.createHash("sha256")
		.update(`${kind}:${rawToken.trim()}`, "utf8")
		.digest("hex");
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
	options: { readonly activeAt?: Date | undefined } = {},
): Promise<PublicRouteIndexLookupResult> {
	const clean = rawToken.trim();
	if (!clean) return { status: "not_found" };
	const tokenHash = computePublicRouteTokenHash(kind, clean);

	const row = await dbRaw.transaction(
		async (tx) => {
			const [found] = await tx
				.select({
					organizationId: publicRouteIndex.organizationId,
					resourceId: publicRouteIndex.resourceId,
					metadataJson: publicRouteIndex.metadataJson,
					expiresAt: publicRouteIndex.expiresAt,
				})
				.from(publicRouteIndex)
				.where(
					and(
						eq(publicRouteIndex.tokenHash, tokenHash),
						eq(publicRouteIndex.kind, kind),
					),
				)
				.limit(1);
			return found ?? null;
		},
		{
			isolationLevel: "read committed",
			accessMode: "read only",
		},
	);

	if (!row) return { status: "not_found" };
	const effectiveActiveAt = options.activeAt ?? new Date();
	if (row.expiresAt && row.expiresAt <= effectiveActiveAt) {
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
	const metadataJsonStr = JSON.stringify(input.metadataJson ?? {});
	await dbRaw.transaction(
		async (tx) => {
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
	await dbRaw.transaction(
		async (tx) => {
			await tx.execute(
				sql`SELECT public.dente_remove_public_route_index(${kind}::text, ${clean}::text, ${organizationId}::uuid)`,
			);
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
