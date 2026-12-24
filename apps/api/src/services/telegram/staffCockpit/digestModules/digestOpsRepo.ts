import { and, eq, gte, inArray, lt, lte } from "drizzle-orm";
import { parseStrictFiniteNumber } from "@dental/shared";
import type { TenantDb } from "../../../../db/client.js";
import {
	appointments,
	chairs,
	inventoryItems,
	patients,
	users,
} from "../../../../db/schema.js";
import { formatPatientInitials } from "../sanitizers.js";
import type { InventoryShortageItem } from "../types.js";
import type {
	ChairOccupancyStat,
	HallPatientRowView,
} from "./digestOpsFormatters.pure.js";
import { resolveClinicDayWindowInTx } from "./digestRepo.js";
import { formatTimeInZone } from "./digestTimeAndKeyboard.pure.js";

export async function fetchLowInventoryShortagesInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<InventoryShortageItem[]> {
	const rows = await tx
		.select({
			name: inventoryItems.name,
			category: inventoryItems.category,
			currentQty: inventoryItems.currentQty,
			minQty: inventoryItems.minQty,
			unit: inventoryItems.unit,
		})
		.from(inventoryItems)
		.where(
			and(
				eq(inventoryItems.organizationId, organizationId),
				lte(inventoryItems.currentQty, inventoryItems.minQty),
			),
		);

	return rows.map((r) => ({
		name: r.name,
		category: r.category,
		currentQty: parseStrictFiniteNumber(r.currentQty) ?? 0,
		minQty: parseStrictFiniteNumber(r.minQty) ?? 0,
		unit: r.unit || "шт",
	}));
}

export async function fetchChairOccupancyInTx(
	tx: TenantDb,
	input: {
		readonly organizationId: string;
		readonly dateKey?: string | undefined;
	},
): Promise<{
	readonly targetDate: string;
	readonly totalChairs: number;
	readonly totalBookedMinutes: number;
	readonly perChairStats: ChairOccupancyStat[];
}> {
	const { targetDate, dayStart, dayEndExclusive } =
		await resolveClinicDayWindowInTx(tx, input.organizationId, input.dateKey);

	const chairRows = await tx
		.select({ id: chairs.id, name: chairs.name })
		.from(chairs)
		.where(eq(chairs.organizationId, input.organizationId));

	const perChair = new Map<
		string,
		{ name: string; minutes: number; count: number }
	>();
	for (const c of chairRows) {
		perChair.set(c.id, { name: c.name, minutes: 0, count: 0 });
	}

	const appRows = await tx
		.select({
			chairId: appointments.chairId,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
			status: appointments.status,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, input.organizationId),
				gte(appointments.startsAt, dayStart),
				lt(appointments.startsAt, dayEndExclusive),
			),
		);

	let totalBookedMinutes = 0;
	for (const a of appRows) {
		if (a.status === "cancelled" || a.status === "no_show") continue;
		const mins = Math.max(
			0,
			Math.round(
				(new Date(a.endsAt).getTime() - new Date(a.startsAt).getTime()) /
					60000,
			),
		);
		totalBookedMinutes += mins;
		const stat = a.chairId ? perChair.get(a.chairId) : undefined;
		if (stat) {
			stat.minutes += mins;
			stat.count += 1;
		}
	}

	return {
		targetDate,
		totalChairs: chairRows.length,
		totalBookedMinutes,
		perChairStats: Array.from(perChair.values()),
	};
}

export async function fetchHallPatientsInTx(
	tx: TenantDb,
	input: {
		readonly organizationId: string;
		readonly dateKey?: string | undefined;
		readonly onInvalidTimeZone: (err: unknown, tz: string) => void;
	},
): Promise<{
	readonly targetDate: string;
	readonly waiting: HallPatientRowView[];
	readonly inChair: HallPatientRowView[];
}> {
	const { resolvedZone, targetDate, dayStart, dayEndExclusive } =
		await resolveClinicDayWindowInTx(tx, input.organizationId, input.dateKey);

	const rows = await tx
		.select({
			startsAt: appointments.startsAt,
			status: appointments.status,
			patientFullName: patients.fullName,
			doctorFullName: users.fullName,
			chairName: chairs.name,
		})
		.from(appointments)
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.leftJoin(users, eq(appointments.doctorUserId, users.id))
		.leftJoin(chairs, eq(appointments.chairId, chairs.id))
		.where(
			and(
				eq(appointments.organizationId, input.organizationId),
				inArray(appointments.status, ["arrived", "in_treatment"]),
				gte(appointments.startsAt, dayStart),
				lt(appointments.startsAt, dayEndExclusive),
			),
		)
		.orderBy(appointments.startsAt);

	const waiting: HallPatientRowView[] = [];
	const inChair: HallPatientRowView[] = [];
	for (const r of rows) {
		const entry: HallPatientRowView = {
			time: formatTimeInZone(
				r.startsAt,
				resolvedZone,
				input.onInvalidTimeZone,
			),
			patient: formatPatientInitials(r.patientFullName || ""),
			doctor: r.doctorFullName || "Врач",
			chair: r.chairName || "Кабинет",
		};
		if (r.status === "arrived") waiting.push(entry);
		else inChair.push(entry);
	}

	return { targetDate, waiting, inChair };
}
