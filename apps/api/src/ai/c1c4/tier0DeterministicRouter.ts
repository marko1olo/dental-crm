import {
	formatKopecksHumanRu,
	parseTier0DeterministicCommand,
	searchSettingsRegistry,
	type Tier0RouteResult,
} from "@dental/shared";
import { and, eq, ilike, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { appointments, services } from "../../db/schema.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../services/reports/managerReports/timezone.js";

export async function routeTier0DeterministicWithDb(input: {
	organizationId: string;
	userRole: string;
	isSoloDoctor: boolean;
	prompt: string;
	tx?: TenantDb | undefined;
}): Promise<Tier0RouteResult> {
	const baseResult = parseTier0DeterministicCommand(input.prompt);
	if (!baseResult.matched) {
		return baseResult;
	}
	const normalizedRole = input.userRole.trim().toLowerCase();
	const runRead = <T>(fn: (db: TenantDb) => Promise<T>): Promise<T> =>
		input.tx ? fn(input.tx) : withTenantReadCtx(input.organizationId, fn);

	if (baseResult.intentKind === "settings_lookup") {
		const rawQuery = baseResult.parsedPayload["query"];
		const query = typeof rawQuery === "string" ? rawQuery : "";
		const matches = searchSettingsRegistry({
			query,
			role: normalizedRole,
			isSoloDoctor: input.isSoloDoctor,
			showItAdmin:
				normalizedRole === "owner" ||
				normalizedRole === "system_admin" ||
				normalizedRole === "head_doctor",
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
			const rows = await runRead(async (tx) =>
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
		const { tz, countRow } = await runRead(async (tx) => {
			const resolvedTz =
				(await clinicTimeZone(input.organizationId, tx)) ??
				DEFAULT_CLINIC_TIME_ZONE;
			const [row] = await tx
				.select({ total: sql<number>`count(*)::int` })
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, input.organizationId),
						sql`(${appointments.startsAt} AT TIME ZONE ${resolvedTz})::date = (NOW() AT TIME ZONE ${resolvedTz})::date`,
					),
				);
			return { tz: resolvedTz, countRow: row?.total ?? 0 };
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
