/**
 * marketingRomiChannelsService.ts — Сервис управления каналами ROMI и персистентности в PostgreSQL 18.
 */

import { eq } from "drizzle-orm";
import { toPlainRecord } from "../../../lib/safeHttpJson.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import { organizations } from "../../../db/schema.js";
import { isDemoShowcaseMode } from "../../../security/bypass.js";
import {
	type AdvertisingChannelInput,
	advertisingChannelInputSchema,
	buildDenteDefaultAdvertisingChannels,
	isDemoOrganizationId,
} from "@dental/shared";

export function buildSafeDefaultRomiChannels(orgId: string): AdvertisingChannelInput[] {
	if (!isDemoShowcaseMode() || !isDemoOrganizationId(orgId)) {
		return [];
	}
	return buildDenteDefaultAdvertisingChannels().filter(
		(ch) => ch.channelKey !== "instagram",
	);
}

export async function readOrSeedOrganizationRomiChannels(
	orgId: string,
	executor?: TenantDb,
): Promise<{
	flags: Record<string, unknown>;
	channels: AdvertisingChannelInput[];
}> {
	const run = async (tx: TenantDb) => {
		const [org] = await tx
			.select({ flags: organizations.workspaceFeatureFlags })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const existingFlags = toPlainRecord(org?.flags);
		const rawChannels = existingFlags.marketingRomiChannels;

		if (Array.isArray(rawChannels)) {
			const validatedChannels: AdvertisingChannelInput[] = [];
			for (const item of rawChannels) {
				const parsed = advertisingChannelInputSchema.safeParse(item);
				if (parsed.success) {
					validatedChannels.push(parsed.data);
				}
			}
			// Явно сохранённый массив (включая [] после удаления каналов) не воскрешает дефолты.
			return {
				flags: existingFlags,
				channels: validatedChannels,
			};
		}

		// Для реальной пустой клиники возвращаем [] без 10 захардкоженных РФ-каналов.
		return {
			flags: existingFlags,
			channels: buildSafeDefaultRomiChannels(orgId),
		};
	};

	if (executor) {
		return run(executor);
	}
	return withTenantReadCtx(orgId, run);
}
