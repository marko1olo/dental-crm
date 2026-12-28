/**
 * clinicalScheduleSeeder.ts — Clinical Appointments and Chair Duties Seeding (Layer 1).
 */

import {
	resolveValidIanaTimeZone,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { appointments, communicationOutbox, communicationTasks, doctorShiftRosters, users } from "../../../db/schema.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import {
	type DbTx,
	DEMO_APPOINTMENT_1_ID,
	DEMO_APPOINTMENT_2_ID,
	DEMO_APPOINTMENT_3_ID,
	DEMO_APPOINTMENT_4_ID,
	DEMO_APPOINTMENT_5_ID,
	DEMO_APPOINTMENT_6_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_SHOWCASE_ORG_ID,
} from "./types.js";

export interface SeedClinicalScheduleParams {
	readonly organizationId: string;
	readonly p0Id: string;
	readonly p1Id: string;
	readonly p2Id: string;
	readonly p3Id: string;
	readonly doctorUserId: string;
	readonly orthopedistUserId: string;
	readonly surgeonUserId: string;
	readonly primaryChairId: string;
	readonly chair2Id: string;
	readonly chair3Id: string;
}

export interface DemoChairShiftRow {
	readonly id: string;
	readonly organizationId: string;
	readonly doctorId: string;
	readonly doctorName: string;
	readonly cabinetId: string;
	readonly chairId: string;
	readonly dateIso: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly role: string;
	readonly specialty: string;
}

export interface BuildDemoChairShiftRowsInput {
	readonly organizationId: string;
	readonly doctorUserId: string;
	readonly orthopedistUserId: string;
	readonly surgeonUserId: string;
	readonly primaryChairId: string;
	readonly chair2Id: string;
	readonly chair3Id: string;
	readonly todayIso: string;
	readonly tomorrowIso: string;
	readonly doctorNamesById?: ReadonlyMap<string, string> | undefined;
}

export function buildDemoChairShiftRows(input: BuildDemoChairShiftRowsInput): DemoChairShiftRow[] {
	const {
		organizationId,
		doctorUserId,
		orthopedistUserId,
		surgeonUserId,
		primaryChairId,
		chair2Id,
		chair3Id,
		todayIso,
		tomorrowIso,
		doctorNamesById,
	} = input;
	const resolveDoctorName = (id: string): string => doctorNamesById?.get(id) ?? "";
	return [
		// Сегодня: терапевт
		{
			id: `shift-demo-doc1-${todayIso}`,
			organizationId,
			doctorId: doctorUserId,
			doctorName: resolveDoctorName(doctorUserId),
			cabinetId: "1",
			chairId: primaryChairId,
			dateIso: todayIso,
			startTime: "09:00",
			endTime: "21:00",
			role: "doctor",
			specialty: "Терапевт",
		},
		// Сегодня: ортопед (утренняя смена на Кресле 2)
		{
			id: `shift-demo-ortho-${todayIso}`,
			organizationId,
			doctorId: orthopedistUserId,
			doctorName: resolveDoctorName(orthopedistUserId),
			cabinetId: "2",
			chairId: chair2Id,
			dateIso: todayIso,
			startTime: "09:00",
			endTime: "15:00",
			role: "doctor",
			specialty: "Ортопед",
		},
		// Сегодня: хирург (вечерняя смена на Кресле 2)
		{
			id: `shift-demo-surg-${todayIso}`,
			organizationId,
			doctorId: surgeonUserId,
			doctorName: resolveDoctorName(surgeonUserId),
			cabinetId: "2",
			chairId: chair2Id,
			dateIso: todayIso,
			startTime: "15:00",
			endTime: "21:00",
			role: "doctor",
			specialty: "Хирург-имплантолог",
		},
		// Сегодня: ортодонт
		{
			id: `shift-demo-orthodontist-${todayIso}`,
			organizationId,
			doctorId: DEMO_DOCTOR_2_ID,
			doctorName: resolveDoctorName(DEMO_DOCTOR_2_ID),
			cabinetId: "3",
			chairId: chair3Id,
			dateIso: todayIso,
			startTime: "09:00",
			endTime: "21:00",
			role: "doctor",
			specialty: "Ортодонт",
		},
		// Завтра: терапевт
		{
			id: `shift-demo-doc1-${tomorrowIso}`,
			organizationId,
			doctorId: doctorUserId,
			doctorName: resolveDoctorName(doctorUserId),
			cabinetId: "1",
			chairId: primaryChairId,
			dateIso: tomorrowIso,
			startTime: "09:00",
			endTime: "21:00",
			role: "doctor",
			specialty: "Терапевт",
		},
		// Завтра: ортопед
		{
			id: `shift-demo-ortho-${tomorrowIso}`,
			organizationId,
			doctorId: orthopedistUserId,
			doctorName: resolveDoctorName(orthopedistUserId),
			cabinetId: "2",
			chairId: chair2Id,
			dateIso: tomorrowIso,
			startTime: "09:00",
			endTime: "21:00",
			role: "doctor",
			specialty: "Ортопед",
		},
	];
}

/**
 * Засевает записи на приём в расписании клиники (сегодня и завтра) по креслам и врачам.
 * Также гарантирует наличие активных смен врачей (doctor_shift_rosters) на сегодня и завтра.
 */
export async function seedClinicalSchedule(
	tx: DbTx,
	params: SeedClinicalScheduleParams,
): Promise<Array<{ id: string }>> {
	const {
		organizationId,
		p0Id,
		p1Id,
		p2Id,
		p3Id,
		doctorUserId,
		orthopedistUserId,
		surgeonUserId,
		primaryChairId,
		chair2Id,
		chair3Id,
	} = params;

	const isCanonicalDemoOrg = organizationId === DEMO_SHOWCASE_ORG_ID;

	const now = new Date();
	const resolvedClinicTz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const todayIso = todayDateKeyInTimeZone(resolvedClinicTz, now);
	const tomorrowIso = shiftCalendarDay(todayIso, 1);

	const today10 = wallClockToUtcInTimeZone(todayIso, 10, 0, resolvedClinicTz) ?? new Date(now);
	const today1045 = new Date(today10.getTime() + 45 * 60 * 1000);

	const today1130 = wallClockToUtcInTimeZone(todayIso, 11, 30, resolvedClinicTz) ?? new Date(now);
	const today1230 = new Date(today1130.getTime() + 60 * 60 * 1000);

	const today1400 = wallClockToUtcInTimeZone(todayIso, 14, 0, resolvedClinicTz) ?? new Date(now);
	const today1500 = new Date(today1400.getTime() + 60 * 60 * 1000);

	const today1600 = wallClockToUtcInTimeZone(todayIso, 16, 0, resolvedClinicTz) ?? new Date(now);
	const today1730 = new Date(today1600.getTime() + 90 * 60 * 1000);

	const tomorrow10 = wallClockToUtcInTimeZone(tomorrowIso, 10, 0, resolvedClinicTz) ?? new Date(now);
	const tomorrow11 = new Date(tomorrow10.getTime() + 60 * 60 * 1000);

	const tomorrow12 = wallClockToUtcInTimeZone(tomorrowIso, 12, 0, resolvedClinicTz) ?? new Date(now);
	const tomorrow13 = new Date(tomorrow12.getTime() + 60 * 60 * 1000);

	// 1. HM-03: Не делаем слепой DELETE FROM appointments — иначе FK visits.appointment_id
	// (ON DELETE SET NULL) обнуляет связь всех исторических визитов с приёмами!
	// Канонические ID на сегодня/завтра вставляются идемпотентно через onConflictDoNothing().

	// 2. Засеваем или обновляем визиты в расписании на сегодня и завтра
	const insertedAppointments = await tx
		.insert(appointments)
		.values([
			{
				...(isCanonicalDemoOrg ? { id: DEMO_APPOINTMENT_1_ID } : {}),
				organizationId,
				patientId: p0Id,
				doctorUserId,
				chairId: primaryChairId,
				status: "in_treatment",
				startsAt: today10,
				endsAt: today1045,
				reason: "Эстетическая реставрация и эндодонтия",
				comment: "Коффердам, прицельный снимок после обтурации",
			},
			{
				...(isCanonicalDemoOrg ? { id: DEMO_APPOINTMENT_2_ID } : {}),
				organizationId,
				patientId: p1Id,
				doctorUserId: orthopedistUserId,
				chairId: chair2Id,
				status: "planned",
				startsAt: today1130,
				endsAt: today1230,
				reason: "Примерка циркониевой коронки на винтовой фиксации",
				comment: "Проверить окклюзию и цвет A2 по шкале VITA",
			},
			{
				...(isCanonicalDemoOrg ? { id: DEMO_APPOINTMENT_3_ID } : {}),
				organizationId,
				patientId: p2Id,
				doctorUserId,
				chairId: chair3Id,
				status: "planned",
				startsAt: today1400,
				endsAt: today1500,
				reason: "Комплексная профгигиена AirFlow и реминерализация",
				comment: "Чувствительность эмали в области шеек",
			},
			{
				...(isCanonicalDemoOrg ? { id: DEMO_APPOINTMENT_4_ID } : {}),
				organizationId,
				patientId: p3Id,
				doctorUserId: surgeonUserId,
				chairId: chair2Id,
				status: "planned",
				startsAt: today1600,
				endsAt: today1730,
				reason: "Хирургическая имплантация Osstem TS III",
				comment: "Установка формирователя десны, анестезия Ubistesin 4%",
			},
			{
				...(isCanonicalDemoOrg ? { id: DEMO_APPOINTMENT_5_ID } : {}),
				organizationId,
				patientId: p0Id,
				doctorUserId,
				chairId: primaryChairId,
				status: "planned",
				startsAt: tomorrow10,
				endsAt: tomorrow11,
				reason: "Обтурация корневых каналов гуттаперчей",
				comment: "Латеральная компакция, контрольная визиография",
			},
			{
				...(isCanonicalDemoOrg ? { id: DEMO_APPOINTMENT_6_ID } : {}),
				organizationId,
				patientId: p1Id,
				doctorUserId: orthopedistUserId,
				chairId: chair2Id,
				status: "planned",
				startsAt: tomorrow12,
				endsAt: tomorrow13,
				reason: "Постоянная фиксация мостовидного протеза",
				comment: "Адгезивный протокол, композитный цемент RelyX U200",
			},
		])
		.onConflictDoUpdate({
			target: appointments.id,
			set: {
				startsAt: sql`EXCLUDED.starts_at`,
				endsAt: sql`EXCLUDED.ends_at`,
				status: sql`EXCLUDED.status`,
				reason: sql`EXCLUDED.reason`,
				comment: sql`EXCLUDED.comment`,
				chairId: sql`EXCLUDED.chair_id`,
				doctorUserId: sql`EXCLUDED.doctor_user_id`,
			},
		})
		.returning({ id: appointments.id });

	// 2. Засеваем смены врачей на сегодня и завтра, чтобы сетка расписания была активна
	const shiftDoctorIds = Array.from(
		new Set([doctorUserId, orthopedistUserId, surgeonUserId, DEMO_DOCTOR_2_ID]),
	);
	const doctorRows = await tx
		.select({ id: users.id, fullName: users.fullName })
		.from(users)
		.where(and(eq(users.organizationId, organizationId), inArray(users.id, shiftDoctorIds)));
	const doctorNamesById = new Map(doctorRows.map((row) => [row.id, row.fullName]));

	const shiftRows = buildDemoChairShiftRows({
		organizationId,
		doctorUserId,
		orthopedistUserId,
		surgeonUserId,
		primaryChairId,
		chair2Id,
		chair3Id,
		todayIso,
		tomorrowIso,
		doctorNamesById,
	});

	await tx
		.insert(doctorShiftRosters)
		.values(shiftRows)
		.onConflictDoUpdate({
			target: doctorShiftRosters.id,
			set: {
				dateIso: sql`EXCLUDED.date_iso`,
				startTime: sql`EXCLUDED.start_time`,
				endTime: sql`EXCLUDED.end_time`,
				chairId: sql`EXCLUDED.chair_id`,
				cabinetId: sql`EXCLUDED.cabinet_id`,
			},
		});

	if (insertedAppointments.length === 0) {
		const existing = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(eq(appointments.organizationId, organizationId));
		return existing;
	}

	return insertedAppointments;
}
