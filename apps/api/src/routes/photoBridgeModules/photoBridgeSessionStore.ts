import { isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { onTenantTxCommit, withTenantWriteCtx } from "../../db/rls.js";
import { systemBackgroundJobs } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { safeLogError } from "../../observability/logger.js";
import {
	deletePublicRouteIndex,
	upsertPublicRouteIndex,
} from "../../security/publicRouteIndex.js";
import { resolvePhotoBridgeSessionJobRow } from "../../security/publicTokenResolver.js";
import {
	PHOTO_BRIDGE_QUEUE,
	type PhotoBridgeSession,
	photoBridgeSessionSchema,
} from "./photoBridgeTypes.js";

function isStrictUuid(value: string): boolean {
	return value.trim() === value && isValidUuid(value);
}

// Ограниченный кэш QR-сессий (синхронизируется через PostgreSQL system_background_jobs)
export const sessionsMap = new BoundedTtlMap<string, PhotoBridgeSession>({
	maxEntries: 500,
	ttlMs: 15 * 60 * 1000,
});

export async function savePhotoBridgeSessionToDb(session: PhotoBridgeSession): Promise<void> {
	if (!isStrictUuid(session.organizationId)) {
		sessionsMap.set(session.token, session);
		return;
	}

	await withTenantWriteCtx(session.organizationId, async (tx) => {
		await tx.insert(systemBackgroundJobs).values({
			organizationId: session.organizationId,
			queueName: PHOTO_BRIDGE_QUEUE,
			taskName: session.token,
			payload: z.record(z.string(), z.unknown()).parse(JSON.parse(JSON.stringify(session))),
			status: "pending",
			scheduledFor: new Date(session.expiresAt),
		});
		onTenantTxCommit(() => {
			sessionsMap.set(session.token, session);
		});
	});
	await upsertPublicRouteIndex({
		kind: "photo_bridge_session",
		rawToken: session.token,
		organizationId: session.organizationId,
		expiresAt: new Date(session.expiresAt),
	});
}

export async function loadPhotoBridgeSession(
	token: string,
	log?: FastifyRequest["log"],
): Promise<PhotoBridgeSession | null> {
	const cached = sessionsMap.get(token);
	if (cached) {
		if (cached.expiresAt <= Date.now()) {
			sessionsMap.delete(token);
			if (isStrictUuid(cached.organizationId)) {
				await withTenantWriteCtx(cached.organizationId, async (tx) => {
					await tx
						.delete(systemBackgroundJobs)
						.where(
							and(
								eq(systemBackgroundJobs.queueName, PHOTO_BRIDGE_QUEUE),
								eq(systemBackgroundJobs.taskName, token),
							),
						);
				}).catch((err) => {
					log?.warn(
						{ err: safeLogError(err), token },
						"[photo-bridge] Failed to prune expired cached session",
					);
				});
				await deletePublicRouteIndex(
					"photo_bridge_session",
					token,
					cached.organizationId,
				).catch((err) => {
					log?.warn(
						{ err: safeLogError(err), token },
						"[photo-bridge] Failed to prune expired route index",
					);
				});
			}
			return null;
		}
		return cached;
	}

	const row = await resolvePhotoBridgeSessionJobRow(PHOTO_BRIDGE_QUEUE, token);

	if (!row || !row.payload || typeof row.payload !== "object") {
		return null;
	}
	const parsed = photoBridgeSessionSchema.safeParse(row.payload);
	if (!parsed.success || !parsed.data.token || parsed.data.expiresAt <= Date.now()) {
		if (row.organizationId && isStrictUuid(row.organizationId)) {
			await withTenantWriteCtx(row.organizationId, async (tx) => {
				await tx.delete(systemBackgroundJobs).where(eq(systemBackgroundJobs.id, row.id));
			}).catch((err) => {
				log?.warn(
					{ err: safeLogError(err), token },
					"[photo-bridge] Failed to prune expired DB session",
				);
			});
			await deletePublicRouteIndex(
				"photo_bridge_session",
				token,
				row.organizationId,
			).catch((err) => {
				log?.warn(
					{ err: safeLogError(err), token },
					"[photo-bridge] Failed to prune expired route index",
				);
			});
		}
		return null;
	}

	sessionsMap.set(token, parsed.data);
	return parsed.data;
}
