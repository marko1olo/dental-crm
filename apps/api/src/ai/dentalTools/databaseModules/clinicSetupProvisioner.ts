/**
 * clinicSetupProvisioner.ts — Идемпотентный провайдинг кресел, врачей, 30-дневных смен,
 * прайс-листа в *Kopecks BIGINT и кассы без фейковых серийных номеров.
 * Мандаты: 8b, 8n, 8e, 8bm, 8bo.
 */

import { randomInt, randomUUID } from "node:crypto";
import { resolveValidIanaTimeZone, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import {
	cashBoxes,
	chairs,
	doctorShiftRosters,
	serviceCatalogItems,
	userInvitations,
	users,
} from "../../../db/schema.js";
import { hashInviteToken } from "../../../routes/auth/invitationManagementRoutes.js";
import { hashCredential } from "../../../utils/cryptoHelper.js";
import type { ToolDbClient } from "./dbTypes.js";
import { STANDARD_INITIAL_SERVICES } from "./clinicSetupServices.js";
import type { ParsedConfigureClinicSetupInput } from "./clinicSetupTypes.js";

type DbClient = ToolDbClient;

export interface ClinicProvisionSchedule {
	startHour: number;
	endHour: number;
	workDays: number[];
	timezone?: string | undefined;
}

export interface ProvisionedDoctorSummary {
	id: string;
	fullName: string;
	specialty: string;
	createdNew: boolean;
	oneTimePin: string | null;
	inviteToken: string | null;
}

const DEFAULT_SHIFT_HORIZON_DAYS = 30;

function defaultChairName(index: number, names?: string[]): string {
	const custom = names?.[index]?.trim();
	if (custom) return custom;
	if (index === 0) return "Кабинет 1 (Терапия)";
	if (index === 1) return "Кабинет 2 (Хирургия / Имплантация)";
	if (index === 2) return "Кабинет 3 (Ортопедия / Ортодонтия)";
	return `Кабинет ${index + 1}`;
}

export function buildPlannedChairNames(count: number, names?: string[]): string[] {
	const result: string[] = [];
	for (let i = 0; i < count; i++) {
		result.push(defaultChairName(i, names));
	}
	return result;
}

export function countPlannedShiftDates(schedule: ClinicProvisionSchedule, days = DEFAULT_SHIFT_HORIZON_DAYS): string[] {
	const clinicTimeZone = resolveValidIanaTimeZone(schedule.timezone);
	const todayKey = todayDateKeyInTimeZone(clinicTimeZone);
	const dates: string[] = [];
	for (let offset = 0; offset < days; offset++) {
		const dateIso = shiftCalendarDay(todayKey, offset);
		const [yearStr, monthStr, dayStr] = dateIso.split("-");
		const dayOfWeek = new Date(
			Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr)),
		).getUTCDay();
		if (schedule.workDays.includes(dayOfWeek)) {
			dates.push(dateIso);
		}
	}
	return dates;
}

export async function provisionChairs(
	activeDb: DbClient,
	orgId: string,
	clinicId: string,
	count: number,
	names?: string[],
	schedule?: unknown,
): Promise<Array<{ id: string; name: string; createdNew: boolean }>> {
	const existing = await activeDb
		.select({ id: chairs.id, name: chairs.name })
		.from(chairs)
		.where(eq(chairs.organizationId, orgId))
		.limit(200);

	const existingByName = new Map(existing.map((c) => [c.name.trim().toLowerCase(), c]));
	const resolved: Array<{ id: string; name: string; createdNew: boolean }> = [];

	for (let i = 0; i < count; i++) {
		const targetName = defaultChairName(i, names);
		const match = existingByName.get(targetName.toLowerCase());
		if (match) {
			resolved.push({ id: match.id, name: match.name, createdNew: false });
			continue;
		}
		const [chair] = await activeDb
			.insert(chairs)
			.values({
				organizationId: orgId,
				clinicId,
				name: targetName,
				isActive: true,
				workingHours: schedule,
			})
			.returning({ id: chairs.id, name: chairs.name });
		if (chair) {
			existingByName.set(chair.name.trim().toLowerCase(), chair);
			resolved.push({ id: chair.id, name: chair.name, createdNew: true });
		}
	}
	return resolved;
}

export async function provisionDoctorsAndShifts(
	activeDb: DbClient,
	orgId: string,
	doctorsList: ParsedConfigureClinicSetupInput["doctors"],
	schedule: ClinicProvisionSchedule,
	createdChairs: Array<{ id: string; name: string }>,
) {
	const existingUsers = await activeDb
		.select({ id: users.id, fullName: users.fullName, email: users.email })
		.from(users)
		.where(eq(users.organizationId, orgId))
		.limit(500);

	const byEmail = new Map<string, { id: string; fullName: string }>();
	const byName = new Map<string, { id: string; fullName: string }>();
	for (const u of existingUsers) {
		byName.set(u.fullName.trim().toLowerCase(), u);
		if (u.email) byEmail.set(u.email.trim().toLowerCase(), u);
	}

	const provisionedDocs: ProvisionedDoctorSummary[] = [];
	const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

	for (const doc of doctorsList) {
		const normName = doc.fullName.trim().toLowerCase();
		const normEmail = doc.email?.trim().toLowerCase();
		const existingDoc = (normEmail ? byEmail.get(normEmail) : undefined) ?? byName.get(normName);

		if (existingDoc) {
			provisionedDocs.push({
				id: existingDoc.id,
				fullName: existingDoc.fullName,
				specialty: doc.specialty,
				createdNew: false,
				oneTimePin: null,
				inviteToken: null,
			});
			continue;
		}

		const oneTimePin = String(randomInt(1000, 10000));
		const pinCodeHash = await hashCredential(oneTimePin);
		const [u] = await activeDb
			.insert(users)
			.values({
				organizationId: orgId,
				fullName: doc.fullName.trim(),
				role: "doctor",
				phone: doc.phone ?? null,
				email: doc.email ?? null,
				pinCodeHash,
				isActive: true,
			})
			.returning({ id: users.id, fullName: users.fullName });

		if (!u) continue;
		byName.set(u.fullName.trim().toLowerCase(), u);

		let inviteToken: string | null = null;
		if (normEmail) {
			const rawInviteToken = randomUUID();
			inviteToken = rawInviteToken;
			await activeDb.insert(userInvitations).values({
				organizationId: orgId,
				email: normEmail,
				role: "doctor",
				inviteToken: hashInviteToken(rawInviteToken),
				expiresAt: inviteExpiresAt,
				status: "pending",
			});
		}

		provisionedDocs.push({
			id: u.id,
			fullName: u.fullName,
			specialty: doc.specialty,
			createdNew: true,
			oneTimePin,
			inviteToken,
		});
	}

	const existingRosters = await activeDb
		.select({ doctorId: doctorShiftRosters.doctorId, dateIso: doctorShiftRosters.dateIso })
		.from(doctorShiftRosters)
		.where(eq(doctorShiftRosters.organizationId, orgId))
		.limit(5000);
	const existingShiftKeys = new Set(existingRosters.map((r) => `${r.doctorId}:${r.dateIso}`));

	const createdShifts: Array<{ date: string; doctorName: string; time: string }> = [];
	const startHourStr = `${String(schedule.startHour).padStart(2, "0")}:00`;
	const endHourStr = schedule.endHour >= 24 ? "23:59" : `${String(schedule.endHour).padStart(2, "0")}:00`;
	const plannedDates = countPlannedShiftDates(schedule, DEFAULT_SHIFT_HORIZON_DAYS);

	for (const dateIso of plannedDates) {
		for (let dIdx = 0; dIdx < provisionedDocs.length; dIdx++) {
			const doc = provisionedDocs[dIdx];
			const assignedChair = createdChairs[dIdx % createdChairs.length];
			if (!doc || !assignedChair) continue;
			const shiftKey = `${doc.id}:${dateIso}`;
			if (existingShiftKeys.has(shiftKey)) continue;
			await activeDb.insert(doctorShiftRosters).values({
				id: randomUUID(),
				organizationId: orgId,
				doctorId: doc.id,
				doctorName: doc.fullName,
				chairId: assignedChair.id,
				dateIso,
				startTime: startHourStr,
				endTime: endHourStr,
				role: "doctor",
				specialty: doc.specialty,
			});
			existingShiftKeys.add(shiftKey);
			createdShifts.push({
				date: dateIso,
				doctorName: doc.fullName,
				time: `${startHourStr} - ${endHourStr}`,
			});
		}
	}

	return { createdDoctors: provisionedDocs, createdShifts };
}

export async function provisionInitialServices(
	activeDb: DbClient,
	orgId: string,
	selectedCodes?: string[],
): Promise<number> {
	const codeFilter = selectedCodes && selectedCodes.length > 0 ? new Set(selectedCodes) : null;
	const targetServices = codeFilter
		? STANDARD_INITIAL_SERVICES.filter((s) => codeFilter.has(s.code))
		: STANDARD_INITIAL_SERVICES;

	const existing = await activeDb
		.select({ code: serviceCatalogItems.code })
		.from(serviceCatalogItems)
		.where(eq(serviceCatalogItems.organizationId, orgId))
		.limit(1000);
	const existingCodes = new Set(existing.map((row) => row.code));

	let count = 0;
	for (const s of targetServices) {
		if (existingCodes.has(s.code)) continue;
		await activeDb.insert(serviceCatalogItems).values({
			organizationId: orgId,
			code: s.code,
			title: s.title,
			category: s.category,
			specialty: s.specialty,
			basePriceKopecks: BigInt(s.priceKopecks),
			priceKopecks: BigInt(s.priceKopecks),
			salaryPriceKopecks:
				s.salaryPriceKopecks !== undefined && s.salaryPriceKopecks !== null
					? BigInt(s.salaryPriceKopecks)
					: null,
			durationMinutes: s.durationMinutes,
			order804nCode: s.code,
			taxDeductible: true,
			isActive: true,
		});
		existingCodes.add(s.code);
		count++;
	}
	return count;
}

export async function provisionKkm(
	activeDb: DbClient,
	orgId: string,
	kkm: ParsedConfigureClinicSetupInput["kkmSettings"],
	now: Date,
) {
	const [existingCashbox] = await activeDb
		.select({
			id: cashBoxes.id,
			kkmModel: cashBoxes.kkmModel,
			kkmSerialNumber: cashBoxes.kkmSerialNumber,
			kkmActive: cashBoxes.kkmActive,
		})
		.from(cashBoxes)
		.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, "main")))
		.limit(1);

	const kkmActive = kkm?.kkmActive ?? false;
	const kkmModel = kkm?.model?.trim() || null;
	const kkmSerial = kkm?.serialNumber?.trim() || null;

	if (existingCashbox) {
		const nextModel = kkmModel ?? existingCashbox.kkmModel ?? null;
		const nextSerial = kkmSerial ?? existingCashbox.kkmSerialNumber ?? null;
		const nextActive = kkm ? kkmActive : existingCashbox.kkmActive;
		await activeDb
			.update(cashBoxes)
			.set({
				kkmModel: nextModel,
				kkmSerialNumber: nextSerial,
				kkmActive: nextActive,
				updatedAt: now,
			})
			.where(eq(cashBoxes.id, existingCashbox.id));
		return { model: nextModel, serialNumber: nextSerial, active: nextActive };
	}

	await activeDb.insert(cashBoxes).values({
		organizationId: orgId,
		name: "Основная касса",
		type: "main",
		isMain: true,
		isCashless: false,
		balanceKopecks: 0n,
		kkmModel,
		kkmSerialNumber: kkmSerial,
		kkmActive,
	});
	return { model: kkmModel, serialNumber: kkmSerial, active: kkmActive };
}
