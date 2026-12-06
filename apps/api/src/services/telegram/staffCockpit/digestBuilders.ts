/**
 * staffCockpit/digestBuilders.ts
 *
 * Layer 1: Форматирование утреннего дайджеста врача, реалтайм-пушей событий,
 * вечернего отчета руководству и оповещений о дефиците на складе.
 */

import { and, eq, gte, inArray, lt, lte } from "drizzle-orm";
import {
	kopecksToRubles,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	tomorrowDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../../accessGuard.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import {
	appointments,
	chairs,
	inventoryItems,
	patients,
	payments,
	revenueAttributionEvents,
	users,
} from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import {
	formatPatientInitials,
	sanitizePhoneForCall,
	sanitizeStaffPushFor323FZ,
} from "./sanitizers.js";
import type {
	ChairOccupancyReportResult,
	DoctorEventPushParams,
	DoctorEventPushResult,
	DoctorMorningDigestResult,
	ExecutiveEveningReportResult,
	HallPatientsReportResult,
	InventoryShortageItem,
	LowInventoryAlertResult,
	StaffCockpitRole,
} from "./types.js";

function mustWallClockUtc(
	dateKey: string,
	hours: number,
	minutes: number,
	timeZone: string,
): Date {
	return (
		wallClockToUtcInTimeZone(dateKey, hours, minutes, timeZone) ??
		new Date(`${dateKey}T00:00:00.000Z`)
	);
}

const logger = createApiLogger("telegramStaffCockpitDigest");
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatTimeInZone(dateInput: Date | string, timeZone: string): string {
	const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
	try {
		return new Intl.DateTimeFormat("ru-RU", {
			timeZone,
			hour: "2-digit",
			minute: "2-digit",
			hour12: false,
		}).format(d);
	} catch (err) {
		logger.warn({ err: safeLogError(err), timeZone }, "[digestBuilders] Invalid timezone, falling back to UTC time");
		return d.toISOString().slice(11, 16);
	}
}

// ============================================================================
// РОЛЕВАЯ КЛАВИАТУРА КОКПИТА ПЕРСОНАЛА
// ============================================================================

export function buildStaffRoleMenuKeyboard(
	role: StaffCockpitRole,
	crmBaseUrl: string,
	options?: { isSoloDoctor?: boolean },
): { inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> } {
	if (options?.isSoloDoctor && (role === "chief_doctor" || role === "dentist")) {
		return {
			inline_keyboard: [
				[
					{ text: "📅 Расписание на сегодня", callback_data: "cockpit:doctor_schedule" },
					{ text: "📊 Итоги дня", callback_data: "cockpit:executive_fin" },
				],
				[
					{ text: "📆 На завтра", callback_data: "cockpit:tomorrow" },
					{ text: "📦 Остатки на складе", callback_data: "cockpit:stock_alert" },
				],
				[
					{ text: "🖥️ Открыть DENTE CRM", url: crmBaseUrl },
				],
			],
		};
	}

	switch (role) {
		case "chief_doctor":
			return {
				inline_keyboard: [
					[
						{ text: "📊 Вечерний финансовый отчет", callback_data: "cockpit:executive_fin" },
					],
					[
						{ text: "📦 Остатки на складе", callback_data: "cockpit:stock_alert" },
						{ text: "🪑 Загрузка кресел", callback_data: "cockpit:chair_occupancy" },
					],
					[
						{ text: "🖥️ Открыть DENTE CRM", url: crmBaseUrl },
					],
				],
			};
		case "dentist":
			return {
				inline_keyboard: [
					[
						{ text: "📅 Расписание на сегодня", callback_data: "cockpit:doctor_schedule" },
						{ text: "🌅 Утренний дайджест", callback_data: "cockpit:doctor_digest" },
					],
					[
						{ text: "📆 Расписание на завтра", callback_data: "cockpit:tomorrow" },
					],
					[
						{ text: "🖥️ Открыть DENTE CRM", url: crmBaseUrl },
					],
				],
			};
		case "administrator":
			return {
				inline_keyboard: [
					[
						{ text: "📅 Расписание клиники", callback_data: "cockpit:doctor_schedule" },
						{ text: "🛎️ Пациенты в холле", callback_data: "cockpit:hall_patients" },
					],
					[
						{ text: "💬 Вызов врача (Интерком)", callback_data: "dente:intercom" },
					],
					[
						{ text: "🖥️ Открыть DENTE CRM", url: crmBaseUrl },
					],
				],
			};
		case "assistant":
			return {
				inline_keyboard: [
					[
						{ text: "📅 Мои приёмы на сегодня", callback_data: "cockpit:doctor_schedule" },
						{ text: "📦 Заявка на расходники", callback_data: "cockpit:stock_alert" },
					],
					[
						{ text: "💬 Интерком кабинета", callback_data: "dente:intercom" },
					],
					[
						{ text: "🖥️ Открыть DENTE CRM", url: crmBaseUrl },
					],
				],
			};
		default:
			return {
				inline_keyboard: [
					[
						{ text: "📅 Расписание", callback_data: "cockpit:doctor_schedule" },
						{ text: "🖥️ DENTE CRM", url: crmBaseUrl },
					],
				],
			};
	}
}

// ============================================================================
// УТРЕННИЙ ДАЙДЖЕСТ СМЕНЫ ВРАЧА (08:00)
// ============================================================================

export async function buildDoctorMorningDigest(params: {
	organizationId: string;
	doctorUserId: string;
	doctorName?: string;
	dateKey?: string;
	crmBaseUrl?: string;
	isTomorrow?: boolean;
	includeAllDoctors?: boolean;
}): Promise<DoctorMorningDigestResult> {
	const crmBaseUrl = params.crmBaseUrl || "https://dente.clinic";
	let resolvedZone = DEFAULT_CLINIC_TIME_ZONE;
	let targetDate =
		params.dateKey ||
		(params.isTomorrow
			? tomorrowDateKeyInTimeZone(resolvedZone)
			: todayDateKeyInTimeZone(resolvedZone));

	let doctorName = params.doctorName || "Доктор";
	let dbUnavailable = false;
	let appointmentList: Array<{
		id: string;
		time: string;
		patientName: string;
		category?: string;
		chairName?: string;
		notes?: string;
		status?: string;
	}> = [];

	// Запрос расписания врача на день (READ ONLY + IANA TZ клиники)
	try {
		await withTenantReadCtx(params.organizationId, async (tx) => {
			resolvedZone = (await clinicTimeZone(params.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			if (!params.dateKey) {
				targetDate = params.isTomorrow
					? tomorrowDateKeyInTimeZone(resolvedZone)
					: todayDateKeyInTimeZone(resolvedZone);
			}
			const dayStart = mustWallClockUtc(targetDate, 0, 0, resolvedZone);
			const nextDayKey = shiftCalendarDay(targetDate, 1);
			const dayEndExclusive = mustWallClockUtc(nextDayKey, 0, 0, resolvedZone);

			const hasValidDoctorUuid = UUID_REGEX.test(params.doctorUserId);
			if (!params.doctorName && hasValidDoctorUuid) {
				const [docUser] = await tx
					.select({ fullName: users.fullName })
					.from(users)
					.where(eq(users.id, params.doctorUserId))
					.limit(1);
				if (docUser?.fullName) doctorName = docUser.fullName;
			}

			if (hasValidDoctorUuid || params.includeAllDoctors) {
				const rows = await tx
					.select({
						id: appointments.id,
						startsAt: appointments.startsAt,
						patientFullName: patients.fullName,
						chairName: chairs.name,
						status: appointments.status,
						comment: appointments.comment,
						reason: appointments.reason,
					})
					.from(appointments)
					.leftJoin(patients, eq(appointments.patientId, patients.id))
					.leftJoin(chairs, eq(appointments.chairId, chairs.id))
					.where(
						and(
							eq(appointments.organizationId, params.organizationId),
							...(!params.includeAllDoctors && hasValidDoctorUuid
								? [eq(appointments.doctorUserId, params.doctorUserId)]
								: []),
							gte(appointments.startsAt, dayStart),
							lt(appointments.startsAt, dayEndExclusive),
						),
					)
					.orderBy(appointments.startsAt);

				appointmentList = rows.map((r) => ({
					id: r.id,
					time: formatTimeInZone(r.startsAt, resolvedZone),
					patientName: r.patientFullName || "Пациент",
					chairName: r.chairName || "Кабинет 1",
					notes: [r.reason, r.comment].filter(Boolean).join(". "),
					status: r.status,
				}));
			}
		});
	} catch (err) {
		dbUnavailable = true;
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				doctorUserId: params.doctorUserId,
				targetDate,
			},
			"[buildDoctorMorningDigest] Failed to load doctor schedule from database",
		);
	}

	// Демо-данные строго для изолированного режима демонстрации (Mandate 8z/8wy)
	if (appointmentList.length === 0 && isDemoShowcaseMode()) {
		appointmentList = [
			{
				id: "app-1",
				time: "09:00",
				patientName: "Смирнова Анна Сергеевна",
				chairName: "Кабинет 1",
				notes: "Осмотр, профгигиена",
			},
			{
				id: "app-2",
				time: "11:00",
				patientName: "Ковалев Дмитрий Васильевич",
				chairName: "Кабинет 1",
				notes: "Эндодонтия: пульпит зуба 46, обработка каналов",
			},
			{
				id: "app-3",
				time: "14:30",
				patientName: "Васильев Петр Алексеевич",
				chairName: "Кабинет 2",
				notes: "Имплантация Nobel Biocare, позиция 36",
			},
			{
				id: "app-4",
				time: "16:00",
				patientName: "Морозова Елена Игоревна",
				chairName: "Кабинет 1",
				notes: "Терапевтический приём: кариес дентина",
			},
		];
	}

	const patientCount = appointmentList.length;
	const firstApp = appointmentList[0];
	const firstAppointmentTime = firstApp ? firstApp.time : null;

	// Выявление сложных клинических случаев (эндодонтия, имплантация, сложное удаление, синус-лифтинг)
	const complexKeywords = [
		"эндо",
		"пульпит",
		"периодонтит",
		"канал",
		"имплант",
		"синус",
		"удален",
		"коронка",
		"ортопед",
		"хирург",
	];
	const complexCases = appointmentList.filter((app) => {
		const text = (app.notes || "").toLowerCase();
		return complexKeywords.some((kw) => text.includes(kw));
	});

	const formattedDate = targetDate.split("-").reverse().join(".");
	const lines: string[] = params.isTomorrow
		? [
				`📆 Расписание на завтра (${formattedDate})`,
				`🩺 Специалист: ${doctorName}`,
				``,
			]
		: [
				`🌅 Доброе утро, ${doctorName}!`,
				`📅 Дайджест смены на ${formattedDate}`,
				``,
			];

	if (dbUnavailable && appointmentList.length === 0) {
		lines.push(`⚠️ База данных временно недоступна — расписание на смену не загружено.`);
	} else {
		lines.push(
			params.isTomorrow
				? `👥 Запланировано пациентов: ${patientCount}`
				: `👥 Пациентов на сегодня: ${patientCount}`,
		);
		if (firstApp) {
			const safeFirstPatient = formatPatientInitials(firstApp.patientName);
			lines.push(`⏰ Первый приём: ${firstApp.time} — ${safeFirstPatient} (${firstApp.chairName})`);
		} else {
			lines.push(params.isTomorrow ? `⏰ На завтра записей нет.` : `⏰ На сегодня записей нет.`);
		}
	}

	lines.push(``);

	if (complexCases.length > 0) {
		lines.push(`⚡ Сложные клинические случаи (${complexCases.length}):`);
		for (const c of complexCases) {
			const safePatient = formatPatientInitials(c.patientName);
			let briefCase = "Сложный приём";
			const lower = (c.notes || "").toLowerCase();
			if (lower.includes("имплант")) briefCase = "Имплантация";
			else if (lower.includes("эндо") || lower.includes("пульпит") || lower.includes("канал")) briefCase = "Эндодонтия";
			else if (lower.includes("синус")) briefCase = "Синус-лифтинг";
			else if (lower.includes("коронк") || lower.includes("ортопед")) briefCase = "Ортопедия";
			else if (lower.includes("удален")) briefCase = "Хирургия";

			lines.push(`• ${c.time} — ${briefCase} (${safePatient})`);
		}
	} else {
		lines.push(`⚡ Сложных хирургических/эндодонтических случаев не запланировано.`);
	}

	lines.push(``);
	lines.push(`🛎️ Уведомления о приходе пациентов и CITO будут приходить сюда моментально.`);

	const replyMarkup = {
		inline_keyboard: [
			[
				{ text: "📅 Расписание на сегодня", callback_data: "cockpit:doctor_schedule" },
				{ text: "✓ Смена принята", callback_data: `cockpit:shift_ack:${targetDate}` },
			],
			[
				{ text: "🖥️ Открыть ЭМК в CRM", url: `${crmBaseUrl}/#/schedule` },
			],
		],
	};

	return {
		text: lines.join("\n"),
		patientCount,
		firstAppointmentTime,
		complexCasesCount: complexCases.length,
		replyMarkup,
	};
}

// ============================================================================
// РЕАЛТАЙМ-ПУШИ СОБЫТИЙ ДЛЯ ВРАЧА
// ============================================================================

export function buildDoctorEventPush(params: DoctorEventPushParams): DoctorEventPushResult {
	const safeInitials = formatPatientInitials(params.patientFullName);
	const crmBaseUrl = params.crmBaseUrl || "https://dente.clinic";
	let rawText = "";

	switch (params.eventType) {
		case "patient_arrived":
			rawText = `🛎️ Пациент ${safeInitials} подошла в холл клиники (визит на ${params.time}).`;
			break;
		case "appointment_cancelled":
			rawText = `⚠️ Пациент ${safeInitials} отменил запись на ${params.time} — слот освободился.`;
			break;
		case "cito_acute_pain": {
			const toothPart = params.tooth ? `зуб ${params.tooth}` : "";
			const notePart = params.note ? params.note : "пульпит";
			const detail = [toothPart, notePart].filter(Boolean).join(", ");
			rawText = `🚨 CITO: Пациент с острой болью на ${params.time}${detail ? ` (${detail})` : ""}. Требуется неотложная помощь!`;
			break;
		}
		case "lab_work_delivered": {
			const item = params.labItemName || "коронка";
			const orderNum = params.labOrderNumber || "142";
			rawText = `🦷 Зуботехническая лаборатория: ${item} по наряду №${orderNum} доставлена в клинику.`;
			break;
		}
	}

	// Санитизируем по 323-ФЗ
	const sanitization = sanitizeStaffPushFor323FZ(rawText);
	const safeText = sanitization.safeText;

	const keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> = [];
	const row1: Array<{ text: string; url?: string; callback_data?: string }> = [];

	if (params.appointmentId) {
		row1.push({
			text: "👁️ Медкарта в CRM",
			url: `${crmBaseUrl}/#/patient/record/${params.appointmentId}`,
		});
	} else {
		row1.push({
			text: "👁️ Медкарта в CRM",
			url: `${crmBaseUrl}/#/schedule`,
		});
	}

	const phone = sanitizePhoneForCall(params.patientPhone);
	if (phone) {
		row1.push({
			text: "📞 Позвонить пациенту",
			url: `tel:${phone}`,
		});
	}

	keyboard.push(row1);

	// Кнопка подтверждения [✓ Принято]
	const ackKey = `cockpit:ack:${params.eventType}:${params.appointmentId || params.labOrderNumber || "event"}`;
	keyboard.push([
		{
			text: "✓ Принято",
			callback_data: ackKey,
		},
	]);

	return {
		text: rawText,
		safeText,
		replyMarkup: { inline_keyboard: keyboard },
		sanitization,
	};
}

// ============================================================================
// ВЕЧЕРНИЙ ФИНАНСОВЫЙ ОТЧЕТ ДЛЯ ГЛАВВРАЧА И УПРАВЛЯЮЩЕГО
// ============================================================================

export async function buildExecutiveEveningReport(params: {
	organizationId: string;
	dateKey?: string;
	crmBaseUrl?: string;
}): Promise<ExecutiveEveningReportResult> {
	const crmBaseUrl = params.crmBaseUrl || "https://dente.clinic";
	let resolvedZone = DEFAULT_CLINIC_TIME_ZONE;
	let targetDate = params.dateKey || todayDateKeyInTimeZone(resolvedZone);

	let totalRevenue = 0;
	let cashRevenue = 0;
	let cardRevenue = 0;
	let sbpRevenue = 0;
	let refundedRub = 0;
	let netCashRub = 0;
	let autopilotAttributedRub = 0;

	let totalAppointments = 0;
	let confirmedAppointments = 0;
	let completedAppointments = 0;
	let cancelledAppointments = 0;
	let totalChairs = 0;
	let bookedMinutes = 0;
	let dbUnavailable = false;

	try {
		await withTenantReadCtx(params.organizationId, async (tx) => {
			resolvedZone = (await clinicTimeZone(params.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			if (!params.dateKey) {
				targetDate = todayDateKeyInTimeZone(resolvedZone);
			}
			const dayStart = mustWallClockUtc(targetDate, 0, 0, resolvedZone);
			const nextDayKey = shiftCalendarDay(targetDate, 1);
			const dayEndExclusive = mustWallClockUtc(nextDayKey, 0, 0, resolvedZone);

			// 1. Считаем платежи и возвраты за день в копейках (BIGINT) без потери точности
			const paymentRows = await tx
				.select({
					amountKopecks: payments.amountKopecks,
					method: payments.method,
					status: payments.status,
					note: payments.note,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, params.organizationId),
						inArray(payments.status, ["paid", "refunded"]),
						gte(payments.paidAt, dayStart),
						lt(payments.paidAt, dayEndExclusive),
					),
				);

			let totalKopecks = 0n;
			let refundedKopecks = 0n;
			let cashKopecks = 0n;
			let cardKopecks = 0n;
			let sbpKopecks = 0n;
			for (const p of paymentRows) {
				const rawKop = Math.trunc(Number(p.amountKopecks ?? 0));
				if (!Number.isFinite(rawKop)) continue;
				if (p.status === "refunded" || rawKop < 0) {
					refundedKopecks += BigInt(Math.abs(rawKop));
					continue;
				}
				const kopecks = BigInt(rawKop);
				totalKopecks += kopecks;
				const noteLower = (p.note || "").toLowerCase();
				if (p.method === "cash") {
					cashKopecks += kopecks;
				} else if (p.method === "online" || noteLower.includes("сбп") || noteLower.includes("qr")) {
					sbpKopecks += kopecks;
				} else {
					cardKopecks += kopecks;
				}
			}
			const netKopecks = totalKopecks > refundedKopecks ? totalKopecks - refundedKopecks : 0n;
			totalRevenue = kopecksToRubles(Number(totalKopecks));
			cashRevenue = kopecksToRubles(Number(cashKopecks));
			cardRevenue = kopecksToRubles(Number(cardKopecks));
			sbpRevenue = kopecksToRubles(Number(sbpKopecks));
			refundedRub = kopecksToRubles(Number(refundedKopecks));
			netCashRub = kopecksToRubles(Number(netKopecks));

			// 1b. Атрибутированная выручка автопилота за день (без двойного счёта)
			const attrRows = await tx
				.select({
					grossAmountKopecks: revenueAttributionEvents.grossAmountKopecks,
					refundedKopecks: revenueAttributionEvents.refundedKopecks,
				})
				.from(revenueAttributionEvents)
				.where(
					and(
						eq(revenueAttributionEvents.organizationId, params.organizationId),
						gte(revenueAttributionEvents.attributedAt, dayStart),
						lt(revenueAttributionEvents.attributedAt, dayEndExclusive),
					),
				);
			let attrNetKop = 0n;
			for (const a of attrRows) {
				const g = BigInt(Math.max(0, Number(a.grossAmountKopecks ?? 0)));
				const r = BigInt(Math.max(0, Number(a.refundedKopecks ?? 0)));
				attrNetKop += g > r ? g - r : 0n;
			}
			autopilotAttributedRub = kopecksToRubles(Number(attrNetKop));

			// 2. Считаем количество кресел
			const chairRows = await tx
				.select({ id: chairs.id })
				.from(chairs)
				.where(eq(chairs.organizationId, params.organizationId));
			if (chairRows.length > 0) totalChairs = chairRows.length;

			// 3. Анализируем расписание в часовом поясе клиники
			const appRows = await tx
				.select({
					id: appointments.id,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					status: appointments.status,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, params.organizationId),
						gte(appointments.startsAt, dayStart),
						lt(appointments.startsAt, dayEndExclusive),
					),
				);

			totalAppointments = appRows.length;
			for (const a of appRows) {
				if (a.status === "confirmed" || a.status === "arrived" || a.status === "in_treatment") {
					confirmedAppointments += 1;
				} else if (a.status === "completed") {
					confirmedAppointments += 1;
					completedAppointments += 1;
				} else if (a.status === "cancelled" || a.status === "no_show") {
					cancelledAppointments += 1;
				}

				if (a.status !== "cancelled") {
					const durMs = new Date(a.endsAt).getTime() - new Date(a.startsAt).getTime();
					bookedMinutes += Math.max(0, durMs / (1000 * 60));
				}
			}
		});
	} catch (err) {
		dbUnavailable = true;
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				targetDate,
			},
			"[buildExecutiveEveningReport] Failed to load evening financial report from database",
		);
	}

	// Демо-данные строго для изолированного режима демонстрации (Mandate 8z/8wy)
	if (totalRevenue === 0 && totalAppointments === 0 && isDemoShowcaseMode()) {
		totalRevenue = 284500;
		cashRevenue = 42000;
		cardRevenue = 186500;
		sbpRevenue = 56000;
		totalAppointments = 20;
		confirmedAppointments = 19;
		completedAppointments = 17;
		cancelledAppointments = 1;
		totalChairs = 3;
		bookedMinutes = 1440; // 24 часа суммарно на 3 кресла
	}

	// Расчет загрузки кресел: рабочий день клиники 10 часов (600 минут) на каждое кресло
	const availableMinutes = totalChairs * 10 * 60;
	const chairOccupancy = availableMinutes > 0
		? Math.min(100, Math.round((bookedMinutes / availableMinutes) * 100))
		: 0;

	const confirmationRate = totalAppointments > 0
		? Math.round((confirmedAppointments / totalAppointments) * 100)
		: 0;

	const formattedDate = targetDate.split("-").reverse().join(".");
	const formatNum = (n: number) => n.toLocaleString("ru-RU");

	const lines: string[] = [
		`📊 ИТОГОВЫЙ ВЕЧЕРНИЙ ОТЧЕТ КЛИНИКИ`,
		`📅 Дата: ${formattedDate}`,
		``,
	];

	if (dbUnavailable && !isDemoShowcaseMode()) {
		lines.push(`⚠️ База данных временно недоступна — финансовые показатели за день не загружены.`);
		lines.push(``);
	}

	lines.push(
		`💰 Выручка за день: ${formatNum(totalRevenue)} ₽`,
		`• Наличные (касса): ${formatNum(cashRevenue)} ₽`,
		`• Терминал (эквайринг): ${formatNum(cardRevenue)} ₽`,
		`• СБП (QR-код): ${formatNum(sbpRevenue)} ₽`,
		...(refundedRub > 0 ? [`• Возвраты за день: -${formatNum(refundedRub)} ₽ (чистыми: ${formatNum(netCashRub)} ₽)`] : []),
		...(autopilotAttributedRub > 0 ? [`• Из них через автопилот и дожим: ${formatNum(autopilotAttributedRub)} ₽`] : []),
		``,
		`🪑 Загрузка кресел: ${chairOccupancy}% (${totalChairs} кресел)`,
		`✅ Подтверждение визитов: ${confirmationRate}% (${confirmedAppointments} из ${totalAppointments})`,
	);

	if (cancelledAppointments > 0) {
		lines.push(`⚠️ Отмен / неявок: ${cancelledAppointments}`);
	}

	const replyMarkup = {
		inline_keyboard: [
			[
				{ text: "📊 Полный финансовый отчет в CRM", url: `${crmBaseUrl}/#/analytics` },
			],
			[
				{ text: "✓ Отчёт принят", callback_data: `cockpit:ack:exec_fin:${targetDate}` },
			],
		],
	};

	return {
		text: lines.join("\n"),
		totalRevenueRub: totalRevenue,
		cashRevenueRub: cashRevenue,
		cardRevenueRub: cardRevenue,
		sbpRevenueRub: sbpRevenue,
		refundedRub,
		netCashRub,
		autopilotAttributedRub,
		chairOccupancyPercent: chairOccupancy,
		confirmationRatePercent: confirmationRate,
		replyMarkup,
	};
}

// ============================================================================
// АЛЕРТ КРИТИЧЕСКИХ ОСТАТКОВ НА СКЛАДЕ
// ============================================================================

export async function buildLowInventoryAlert(params: {
	organizationId: string;
	items?: InventoryShortageItem[];
	crmBaseUrl?: string;
}): Promise<LowInventoryAlertResult> {
	const crmBaseUrl = params.crmBaseUrl || "https://dente.clinic";
	const hasExplicitItems = params.items !== undefined;
	let shortageItems: InventoryShortageItem[] = params.items ? [...params.items] : [];
	let dbUnavailable = false;

	if (!hasExplicitItems) {
		try {
			await withTenantReadCtx(params.organizationId, async (tx) => {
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
							eq(inventoryItems.organizationId, params.organizationId),
							lte(inventoryItems.currentQty, inventoryItems.minQty),
						),
					);

				shortageItems = rows.map((r) => ({
					name: r.name,
					category: r.category,
					currentQty: Number(r.currentQty) || 0,
					minQty: Number(r.minQty) || 0,
					unit: r.unit || "шт",
				}));
			});
		} catch (err) {
			dbUnavailable = true;
			logger.warn(
				{
					err: safeLogError(err),
					organizationId: params.organizationId,
				},
				"[buildLowInventoryAlert] Failed to load inventory shortages from database",
			);

			// Демо-данные строго для изолированного режима демонстрации (Mandate 8z/8wy)
			if (isDemoShowcaseMode()) {
				shortageItems = [
					{
						name: "Артикаин 1:100 000 (Септанест)",
						category: "anesthesia",
						currentQty: 5,
						minQty: 20,
						unit: "карпул",
					},
					{
						name: "Стерильные смотровые перчатки (M)",
						category: "consumable",
						currentQty: 1,
						minQty: 5,
						unit: "уп",
					},
					{
						name: "Карпульные инъекционные иглы 30G",
						category: "consumable",
						currentQty: 15,
						minQty: 50,
						unit: "шт",
					},
				];
			}
		}
	}

	if (dbUnavailable && shortageItems.length === 0) {
		return {
			text: "⚠️ База данных временно недоступна — остатки на складе не проверены.",
			isShortage: false,
			anestheticsCount: 0,
			consumablesCount: 0,
			replyMarkup: { inline_keyboard: [] },
		};
	}

	if (shortageItems.length === 0) {
		return {
			text: "✅ Складской остаток в норме. Критического дефицита материалов и анестетиков нет.",
			isShortage: false,
			anestheticsCount: 0,
			consumablesCount: 0,
			replyMarkup: { inline_keyboard: [] },
		};
	}

	const anestheticsKeywords = ["артикаин", "септанест", "ультракаин", "скандонест", "убистезин", "анестети"];
	const anesthetics = shortageItems.filter((i) => {
		const lower = (i.name + " " + i.category).toLowerCase();
		return anestheticsKeywords.some((kw) => lower.includes(kw));
	});

	const consumables = shortageItems.filter((i) => !anesthetics.includes(i));

	const lines: string[] = [
		`🚨 ВНИМАНИЕ: Критический остаток на складе!`,
		``,
	];

	if (anesthetics.length > 0) {
		lines.push(`💉 Анестетики:`);
		for (const a of anesthetics) {
			lines.push(`• ${a.name} — осталось ${a.currentQty} ${a.unit} (мин. запас: ${a.minQty} ${a.unit})`);
		}
		lines.push(``);
	}

	if (consumables.length > 0) {
		lines.push(`🧤 Расходные материалы:`);
		for (const c of consumables) {
			lines.push(`• ${c.name} — осталось ${c.currentQty} ${c.unit} (мин. запас: ${c.minQty} ${c.unit})`);
		}
		lines.push(``);
	}

	lines.push(`📦 Рекомендуется немедленно сформировать заявку поставщику.`);

	const replyMarkup = {
		inline_keyboard: [
			[
				{ text: "📦 Сформировать заказ в CRM", url: `${crmBaseUrl}/#/inventory` },
			],
			[
				{ text: "✓ Принято", callback_data: "cockpit:ack:stock_alert" },
			],
		],
	};

	return {
		text: lines.join("\n"),
		isShortage: true,
		anestheticsCount: anesthetics.length,
		consumablesCount: consumables.length,
		replyMarkup,
	};
}

// ============================================================================
// ЗАГРУЗКА КРЕСЕЛ (READ ONLY ПО ЧАСОВОМУ ПОЯСУ КЛИНИКИ)
// ============================================================================

export async function buildChairOccupancyReport(params: {
	organizationId: string;
	dateKey?: string;
	crmBaseUrl?: string;
}): Promise<ChairOccupancyReportResult> {
	const crmBaseUrl = params.crmBaseUrl || "https://dente.clinic";
	let resolvedZone = DEFAULT_CLINIC_TIME_ZONE;
	let targetDate = params.dateKey || todayDateKeyInTimeZone(resolvedZone);
	let dbUnavailable = false;
	const perChair = new Map<string, { name: string; minutes: number; count: number }>();
	let totalChairs = 0;
	let totalBookedMinutes = 0;

	try {
		await withTenantReadCtx(params.organizationId, async (tx) => {
			resolvedZone = (await clinicTimeZone(params.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			if (!params.dateKey) {
				targetDate = todayDateKeyInTimeZone(resolvedZone);
			}
			const dayStart = mustWallClockUtc(targetDate, 0, 0, resolvedZone);
			const nextDayKey = shiftCalendarDay(targetDate, 1);
			const dayEndExclusive = mustWallClockUtc(nextDayKey, 0, 0, resolvedZone);

			const chairRows = await tx
				.select({ id: chairs.id, name: chairs.name })
				.from(chairs)
				.where(eq(chairs.organizationId, params.organizationId));
			totalChairs = chairRows.length;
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
						eq(appointments.organizationId, params.organizationId),
						gte(appointments.startsAt, dayStart),
						lt(appointments.startsAt, dayEndExclusive),
					),
				);

			for (const a of appRows) {
				if (a.status === "cancelled" || a.status === "no_show") continue;
				const mins = Math.max(0, Math.round((new Date(a.endsAt).getTime() - new Date(a.startsAt).getTime()) / 60000));
				totalBookedMinutes += mins;
				const stat = a.chairId ? perChair.get(a.chairId) : undefined;
				if (stat) {
					stat.minutes += mins;
					stat.count += 1;
				}
			}
		});
	} catch (err: unknown) {
		dbUnavailable = true;
		logger.warn(
			{ err: safeLogError(err), organizationId: params.organizationId, targetDate },
			"[buildChairOccupancyReport] Failed to load chair occupancy from PG18",
		);
	}

	const availableMinutes = Math.max(1, totalChairs) * 600;
	const occupancyPercent = totalChairs > 0
		? Math.min(100, Math.round((totalBookedMinutes / availableMinutes) * 100))
		: 0;
	const formattedDate = targetDate.split("-").reverse().join(".");

	const lines: string[] = [
		`🪑 ЗАГРУЗКА КРЕСЕЛ КЛИНИКИ`,
		`📅 Дата: ${formattedDate}`,
		``,
	];

	if (dbUnavailable) {
		lines.push(`⚠️ Не удалось загрузить расписание кресел из базы данных.`);
	} else if (totalChairs === 0) {
		lines.push(`Кресла пока не настроены в DENTE CRM.`);
	} else {
		lines.push(`📊 Общая загрузка: ${occupancyPercent}% (${Math.round(totalBookedMinutes / 60)} ч из ${totalChairs * 10} ч)`);
		lines.push(``);
		for (const c of perChair.values()) {
			const pct = Math.min(100, Math.round((c.minutes / 600) * 100));
			lines.push(`• ${c.name}: ${pct}% (${c.count} виз., ${c.minutes} мин)`);
		}
	}

	return {
		text: lines.join("\n"),
		totalChairs,
		bookedMinutes: totalBookedMinutes,
		occupancyPercent,
		replyMarkup: {
			inline_keyboard: [
				[{ text: "🖥️ Открыть сетку в CRM", url: `${crmBaseUrl}/#/schedule` }],
				[{ text: "✓ Принято", callback_data: `cockpit:ack:chair_occupancy:${targetDate}` }],
			],
		},
	};
}

// ============================================================================
// ПАЦИЕНТЫ В ХОЛЛЕ И НА ПРИЁМЕ (323-ФЗ СТ. 13)
// ============================================================================

export async function buildHallPatientsReport(params: {
	organizationId: string;
	dateKey?: string;
	crmBaseUrl?: string;
}): Promise<HallPatientsReportResult> {
	const crmBaseUrl = params.crmBaseUrl || "https://dente.clinic";
	let resolvedZone = DEFAULT_CLINIC_TIME_ZONE;
	let targetDate = params.dateKey || todayDateKeyInTimeZone(resolvedZone);
	let dbUnavailable = false;
	const waiting: Array<{ time: string; patient: string; doctor: string; chair: string }> = [];
	const inChair: Array<{ time: string; patient: string; doctor: string; chair: string }> = [];

	try {
		await withTenantReadCtx(params.organizationId, async (tx) => {
			resolvedZone = (await clinicTimeZone(params.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			if (!params.dateKey) {
				targetDate = todayDateKeyInTimeZone(resolvedZone);
			}
			const dayStart = mustWallClockUtc(targetDate, 0, 0, resolvedZone);
			const nextDayKey = shiftCalendarDay(targetDate, 1);
			const dayEndExclusive = mustWallClockUtc(nextDayKey, 0, 0, resolvedZone);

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
						eq(appointments.organizationId, params.organizationId),
						inArray(appointments.status, ["arrived", "in_treatment"]),
						gte(appointments.startsAt, dayStart),
						lt(appointments.startsAt, dayEndExclusive),
					),
				)
				.orderBy(appointments.startsAt);

			for (const r of rows) {
				const entry = {
					time: formatTimeInZone(r.startsAt, resolvedZone),
					patient: formatPatientInitials(r.patientFullName || "Пациент"),
					doctor: r.doctorFullName || "Врач",
					chair: r.chairName || "Кабинет",
				};
				if (r.status === "arrived") waiting.push(entry);
				else inChair.push(entry);
			}
		});
	} catch (err: unknown) {
		dbUnavailable = true;
		logger.warn(
			{ err: safeLogError(err), organizationId: params.organizationId, targetDate },
			"[buildHallPatientsReport] Failed to load hall patients from PG18",
		);
	}

	const formattedDate = targetDate.split("-").reverse().join(".");
	const lines: string[] = [
		`🛎️ ПАЦИЕНТЫ В ХОЛЛЕ И В КРЕСЛАХ (${formattedDate})`,
		``,
	];

	if (dbUnavailable) {
		lines.push(`⚠️ База данных временно недоступна.`);
	} else if (waiting.length === 0 && inChair.length === 0) {
		lines.push(`Сейчас в холле и на активном приёме пациентов нет.`);
	} else {
		if (waiting.length > 0) {
			lines.push(`⏳ Ожидают в холле (${waiting.length}):`);
			for (const w of waiting) {
				lines.push(`• ${w.time} — ${w.patient} → ${w.doctor} (${w.chair})`);
			}
			lines.push(``);
		}
		if (inChair.length > 0) {
			lines.push(`🦷 На приёме сейчас (${inChair.length}):`);
			for (const c of inChair) {
				lines.push(`• ${c.time} — ${c.patient} (${c.doctor}, ${c.chair})`);
			}
		}
	}

	return {
		text: lines.join("\n"),
		waitingCount: waiting.length,
		inChairCount: inChair.length,
		replyMarkup: {
			inline_keyboard: [
				[{ text: "🖥️ Открыть регистратуру в CRM", url: `${crmBaseUrl}/#/schedule` }],
				[{ text: "✓ Обновлено", callback_data: `cockpit:ack:hall_patients:${targetDate}` }],
			],
		},
	};
}
