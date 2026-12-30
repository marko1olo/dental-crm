import {
	formatKopecksHumanRu,
	parseTier0DeterministicCommand,
	searchSettingsRegistry,
	type Tier0RouteResult,
} from "@dental/shared";
import { and, eq, ilike, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { appointments, services } from "../../db/schema.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";

export async function routeTier0DeterministicWithDb(input: {
	organizationId: string;
	userRole: string;
	isSoloDoctor: boolean;
	prompt: string;
}): Promise<Tier0RouteResult> {
	const baseResult = parseTier0DeterministicCommand(input.prompt);
	if (!baseResult.matched) {
		return baseResult;
	}

	if (baseResult.intentKind === "settings_lookup") {
		const rawQuery = baseResult.parsedPayload["query"];
		const query = typeof rawQuery === "string" ? rawQuery : "";
		const matches = searchSettingsRegistry({
			query,
			role: input.userRole,
			isSoloDoctor: input.isSoloDoctor,
			showItAdmin:
				input.userRole === "owner" ||
				input.userRole === "system_admin" ||
				input.userRole === "head_doctor",
			limit: 5,
		});
		const items = matches.map((entry) => ({
			key: entry.definition.key,
			titleRu: entry.definition.titleRu,
			section: entry.definition.section,
			defaultValue: entry.definition.defaultValue,
		}));
		const summary =
			items.length === 0
				? `По запросу «${query}» доступных параметров не найдено.`
				: `Найдены параметры (${items.length}): ${items
						.map((i) => `${i.titleRu} (${i.key})`)
						.join("; ")}.`;
		return {
			...baseResult,
			parsedPayload: { ...baseResult.parsedPayload, items },
			responseTextRu: summary,
		};
	}

	if (baseResult.intentKind === "pricelist_search") {
		const rawQuery = baseResult.parsedPayload["query"];
		const query = typeof rawQuery === "string" ? rawQuery.trim() : "";
		if (query.length >= 2) {
			const rows = await withTenantReadCtx(input.organizationId, async (tx) =>
				tx
					.select({
						id: services.id,
						code: services.code,
						title: services.title,
						priceKopecks: services.priceKopecks,
					})
					.from(services)
					.where(
						and(
							eq(services.organizationId, input.organizationId),
							eq(services.isActive, true),
							ilike(services.title, `%${query}%`),
						),
					)
					.orderBy(services.title)
					.limit(8),
			);
			const formatted = rows.map((r) => {
				const safeKop = requireSafeKopecksNumber(r.priceKopecks, "priceKopecks");
				return {
					id: r.id,
					code: r.code,
					title: r.title,
					priceKopecks: safeKop,
					priceDisplay: formatKopecksHumanRu(safeKop),
				};
			});
			const summary =
				formatted.length === 0
					? `В прейскуранте не найдено активных позиций по запросу «${query}».`
					: `Прейскурант (${formatted.length}): ${formatted
							.map((r) => `${r.title} — ${r.priceDisplay}`)
							.join("; ")}.`;
			return {
				...baseResult,
				parsedPayload: { ...baseResult.parsedPayload, services: formatted },
				responseTextRu: summary,
			};
		}
	}

	if (baseResult.intentKind === "schedule_check") {
		const tz = await withTenantReadCtx(input.organizationId, (tx) =>
			clinicTimeZone(input.organizationId, tx),
		);
		const countRow = await withTenantReadCtx(input.organizationId, async (tx) => {
			const [row] = await tx
				.select({ total: sql<number>`count(*)::int` })
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, input.organizationId),
						sql`(${appointments.startsAt} AT TIME ZONE ${tz})::date = (NOW() AT TIME ZONE ${tz})::date`,
					),
				);
			return row?.total ?? 0;
		});
		return {
			...baseResult,
			parsedPayload: {
				...baseResult.parsedPayload,
				todayAppointmentsCount: countRow,
				clinicTimezone: tz,
			},
			responseTextRu: `На сегодня в расписании клиники запланировано записей: ${countRow}.`,
		};
	}

	return baseResult;
}
