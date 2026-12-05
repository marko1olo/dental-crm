import { useContext } from "react";
import { QueryClientContext, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { z } from "zod";
import { apiAuthFetch } from "../apiAuthFetch";
import { denteClinicalReadHeaders } from "../denteRequestHeaders";
import { denteQueryClient } from "../queryClient";
import { clinicQueryKeys } from "./clinicQueryKeys";

export type StaticCatalogKind =
	| "mkb10"
	| "consent-templates"
	| "warranty-presets"
	| "clinical-bundles"
	| "anesthetics";

export const staticCatalogPayloadSchema = z
	.object({
		ok: z.literal(true),
		catalogKind: z.string(),
		count: z.number(),
		etag: z.string(),
	})
	.passthrough();

export type StaticCatalogPayload = z.infer<typeof staticCatalogPayloadSchema>;

interface CatalogEtagCacheEntry {
	etag: string;
	payload: StaticCatalogPayload;
	cachedAt: number;
}

const MAX_CATALOG_CACHE_ENTRIES = 24;
const catalogEtagMemoryCache = new Map<StaticCatalogKind, CatalogEtagCacheEntry>();

export function clearCatalogEtagCache(kind?: StaticCatalogKind): void {
	if (kind) {
		catalogEtagMemoryCache.delete(kind);
		return;
	}
	catalogEtagMemoryCache.clear();
}

export function getCachedCatalogEtagEntry(kind: StaticCatalogKind): CatalogEtagCacheEntry | undefined {
	return catalogEtagMemoryCache.get(kind);
}

function setCachedCatalogEtagEntry(kind: StaticCatalogKind, entry: CatalogEtagCacheEntry): void {
	if (catalogEtagMemoryCache.size >= MAX_CATALOG_CACHE_ENTRIES && !catalogEtagMemoryCache.has(kind)) {
		const oldestKey = catalogEtagMemoryCache.keys().next().value;
		if (oldestKey) {
			catalogEtagMemoryCache.delete(oldestKey);
		}
	}
	catalogEtagMemoryCache.set(kind, entry);
}

export async function fetchCatalogWithEtag(
	kind: StaticCatalogKind,
	fetchFn: typeof fetch = apiAuthFetch,
): Promise<StaticCatalogPayload> {
	const cached = catalogEtagMemoryCache.get(kind);
	const headers = denteClinicalReadHeaders(
		cached?.etag ? { "If-None-Match": cached.etag } : undefined,
	);
	const res = await fetchFn(`/api/catalogs/${encodeURIComponent(kind)}`, {
		method: "GET",
		headers,
	});

	if (res.status === 304) {
		if (cached) {
			setCachedCatalogEtagEntry(kind, {
				...cached,
				cachedAt: Date.now(),
			});
			return cached.payload;
		}
		throw new Error(`Received 304 Not Modified for catalog "${kind}" with empty local cache`);
	}

	const rawText = await res.text();
	if (!res.ok) {
		throw new Error(`Catalog "${kind}" load failed (${res.status}): ${rawText.slice(0, 180)}`);
	}

	const parsedJson: unknown = rawText.trim().length > 0 ? JSON.parse(rawText) : {};
	const validated = staticCatalogPayloadSchema.safeParse(parsedJson);
	if (!validated.success) {
		throw new Error(`Invalid catalog "${kind}" payload: ${validated.error.issues[0]?.message ?? "schema mismatch"}`);
	}

	const responseEtag = res.headers.get("ETag")?.trim() || validated.data.etag;
	setCachedCatalogEtagEntry(kind, {
		etag: responseEtag,
		payload: validated.data,
		cachedAt: Date.now(),
	});

	return validated.data;
}

export function extractCatalogItems<TItem = Record<string, unknown>>(
	payload: StaticCatalogPayload | undefined,
): TItem[] {
	if (!payload) {
		return [];
	}
	const candidateKeys = ["items", "entries", "templates", "presets", "bundles", "anesthetics"];
	for (const key of candidateKeys) {
		const value = Reflect.get(payload, key);
		if (Array.isArray(value)) {
			return value.filter((item): item is TItem => typeof item === "object" && item !== null);
		}
	}
	return [];
}

export interface UseCatalogQueryOptions {
	enabled?: boolean | undefined;
	staleTime?: number | undefined;
	gcTime?: number | undefined;
	fetchFn?: typeof fetch | undefined;
}

export function useCatalogQuery(
	kind: StaticCatalogKind,
	options: UseCatalogQueryOptions = {},
): UseQueryResult<StaticCatalogPayload, Error> {
	const activeQueryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const cachedEntry = getCachedCatalogEtagEntry(kind);
	return useQuery<StaticCatalogPayload, Error>({
		queryKey: clinicQueryKeys.catalogs.kind(kind),
		queryFn: () => fetchCatalogWithEtag(kind, options.fetchFn ?? apiAuthFetch),
		enabled: options.enabled ?? true,
		staleTime: options.staleTime ?? 5 * 60_000,
		gcTime: options.gcTime ?? (typeof document === "undefined" ? Infinity : 30 * 60_000),
		retry: 1,
		...(cachedEntry ? { placeholderData: cachedEntry.payload } : {}),
	}, activeQueryClient);
}
