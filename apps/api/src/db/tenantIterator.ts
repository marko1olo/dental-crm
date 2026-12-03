import { asc } from "drizzle-orm";
import type { TenantDb } from "./client.js";
import {
	withSuperuserBypass,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "./rls.js";
import { organizations } from "./schema.js";

export interface ForEachActiveOrganizationOptions {
	mode?: "read_only" | "read_write" | undefined;
	limit?: number | undefined;
	continueOnError?: boolean | undefined;
	onError?: ((organizationId: string, error: unknown) => void) | undefined;
	shouldStop?: (() => boolean) | undefined;
}

export interface OrganizationIterationResult<T> {
	readonly organizationId: string;
	readonly result: T;
}

/**
 * Single centralized catalog lookup of active organization IDs (`organizations`
 * is the non-tenant root catalog). Callers should iterate tenants via
 * `forEachActiveOrganization` so every tenant-table access executes under strict
 * `SET LOCAL app.current_tenant` RLS rather than `withSuperuserBypass`.
 */
export async function listActiveOrganizationIds(
	limit = 5000,
): Promise<string[]> {
	return withSuperuserBypass(async (tx) => {
		const rows = await tx
			.select({ id: organizations.id })
			.from(organizations)
			.orderBy(asc(organizations.createdAt), asc(organizations.id))
			.limit(limit);
		return rows.map((row) => row.id);
	});
}

/**
 * Runs `callback` once per active organization inside an RLS-scoped transaction
 * (`withTenantReadCtx` when `mode === "read_only"`, otherwise `withTenantWriteCtx`).
 */
export async function forEachActiveOrganization<T>(
	callback: (organizationId: string, tx: TenantDb) => Promise<T>,
	options: ForEachActiveOrganizationOptions = {},
): Promise<OrganizationIterationResult<T>[]> {
	const organizationIds = await listActiveOrganizationIds(options.limit);
	const results: OrganizationIterationResult<T>[] = [];
	const runner =
		options.mode === "read_only" ? withTenantReadCtx : withTenantWriteCtx;

	for (const organizationId of organizationIds) {
		if (options.shouldStop?.()) {
			break;
		}
		try {
			const result = await runner(organizationId, (tx) =>
				callback(organizationId, tx),
			);
			results.push({ organizationId, result });
		} catch (error) {
			if (!options.continueOnError) {
				throw error;
			}
			options.onError?.(organizationId, error);
		}
	}

	return results;
}

/**
 * Probes active organizations inside RLS-scoped read transactions and stops on
 * the first non-nullish match.
 */
export async function findInActiveOrganizations<T>(
	probe: (organizationId: string, tx: TenantDb) => Promise<T | null | undefined>,
	limit = 5000,
): Promise<T | null> {
	const organizationIds = await listActiveOrganizationIds(limit);
	for (const organizationId of organizationIds) {
		const found = await withTenantReadCtx(organizationId, (tx) =>
			probe(organizationId, tx),
		);
		if (found !== null && found !== undefined) {
			return found;
		}
	}
	return null;
}
