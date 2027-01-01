/**
 * marketingFunnelCalculator.ts — Расчет пошаговой воронки онлайн-самозаписи и сводных отчетов.
 */

import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import type {
	FunnelStep,
	OnlineBookingFunnelResponse,
} from "./marketingSchemas.js";
import type {
	RawAppointmentData,
	RawLeadData,
	RawPatientData,
	RawPaymentData,
} from "./marketingAttributionCalculator.js";
import {
	cleanPhoneDigits,
	detectChannelFromSource,
	safePercent,
	sumMarketingNetPaymentKopecksBigInt,
} from "./marketingAnalyticsUtils.js";

/**
 * Расчет пошаговой воронки онлайн-самозаписи.
 * Исключает подмешивание пациентов всей клиники: метрики явки (attended) и оплаты (paid)
 * рассчитываются строго по когорте пациентов из онлайн-лидов (onlineLeads cohort).
 */
export function calculateOnlineBookingFunnel(params: {
	allLeads: RawLeadData[];
	allAppts: RawAppointmentData[];
	allPayments: RawPaymentData[];
	allPatients?: RawPatientData[];
}): OnlineBookingFunnelResponse {
	const { allLeads, allAppts, allPayments, allPatients = [] } = params;

	const onlineLeads = allLeads.filter((l) => detectChannelFromSource(l.source) !== "telephony");
	const booked = onlineLeads.filter(
		(l) => l.status === "consult_booked" || l.status === "showed_up" || l.status === "converted",
	).length;
	// Отдельных событий просмотров виджета и выбора слота нет — не синтезируем их из числа лидов.
	const views: number | null = null;
	const slotSelected: number | null = null;

	// Извлекаем идентификаторы пациентов когорты онлайн-записи
	const onlinePatientIds = new Set<string>();

	// Создаем быстрый индекс телефонов пациентов для сопоставления лидов без явного patientId
	const patientIdByPhone = new Map<string, string>();
	for (const pt of allPatients) {
		const digits = cleanPhoneDigits(pt.phone);
		if (digits.length >= 7) {
			patientIdByPhone.set(digits, pt.id);
		}
	}

	for (const lead of onlineLeads) {
		if (lead.patientId) {
			onlinePatientIds.add(lead.patientId);
		} else if (lead.phone) {
			const digits = cleanPhoneDigits(lead.phone);
			if (digits.length >= 7) {
				const matchedId = patientIdByPhone.get(digits);
				if (matchedId) {
					onlinePatientIds.add(matchedId);
				}
			}
		}
	}

	// Отбираем приёмы СТРОГО когорты онлайн-пациентов без Math.min-срезания реальной явки
	const onlineAppts = allAppts.filter(
		(a) =>
			a.patientId &&
			onlinePatientIds.has(a.patientId) &&
			(a.status === "completed" || a.status === "arrived" || a.status === "in_treatment"),
	);
	const attended = Math.max(0, new Set(onlineAppts.map((a) => a.patientId)).size);

	// Отбираем оплаты СТРОГО когорты онлайн-пациентов (paid и refunded для нетто-выручки)
	const onlinePayments = allPayments.filter(
		(p) =>
			p.patientId &&
			onlinePatientIds.has(p.patientId) &&
			(p.status === "paid" || p.status === "refunded" || !p.status),
	);
	const paid = Math.max(
		0,
		new Set(
			onlinePayments
				.filter((p) => p.status === "paid" || !p.status)
				.map((p) => p.patientId),
		).size,
	);

	const onlineNetKopecks = sumMarketingNetPaymentKopecksBigInt(onlinePayments);
	const totalRevenueKopecks = requireSafeKopecksNumber(
		onlineNetKopecks,
		"marketing.funnel.totalRevenueKopecks",
	);

	const stepSlotDropoff =
		views !== null && views > 0 && slotSelected !== null
			? safePercent((1 - slotSelected / views) * 100)
			: null;
	const stepBookedDropoff =
		slotSelected !== null && slotSelected > 0
			? safePercent((1 - booked / slotSelected) * 100)
			: null;
	const stepAttendedDropoff =
		booked > 0 ? safePercent((1 - attended / booked) * 100) : null;
	const stepPaidDropoff =
		attended > 0 ? safePercent((1 - paid / attended) * 100) : null;

	const steps: FunnelStep[] = [
		{ stage: "views", title: "Просмотры виджета", count: views, dropoffPercent: null },
		{
			stage: "slot_selected",
			title: "Выбор слота времени",
			count: slotSelected,
			dropoffPercent: stepSlotDropoff,
		},
		{ stage: "booked", title: "Созданные записи", count: booked, dropoffPercent: stepBookedDropoff },
		{
			stage: "attended",
			title: "Явка на приём",
			count: attended,
			dropoffPercent: stepAttendedDropoff,
		},
		{ stage: "paid", title: "Оплата услуг", count: paid, dropoffPercent: stepPaidDropoff },
	];

	const overallConversionPercent =
		views !== null && views > 0 ? safePercent((paid / views) * 100) : null;
	const attendanceRatePercent =
		booked > 0 ? safePercent((attended / booked) * 100) : null;

	return {
		steps,
		overallConversionPercent,
		attendanceRatePercent,
		totalRevenueKopecks,
	};
}

/**
 * Генерация сводных данных по рекламным каналам для отчетов (JSON / CSV).
 * Начисляет чистую выручку (вкл. отрицательные возвраты) в соответствующий канал каждого пациента.
 */
export function generateMarketingReportsSummary(params: {
	allLeads: RawLeadData[];
	allPayments: RawPaymentData[];
	allPatients?: RawPatientData[];
}) {
	const { allLeads, allPayments, allPatients = [] } = params;

	const patientToChannel = new Map<string, string>();
	const phoneToChannel = new Map<string, string>();
	const channelCounts: Record<string, { leads: number; revenueKopecks: number }> = {};

	const sortedLeads = [...allLeads].sort((a, b) => a.id.localeCompare(b.id));
	for (const lead of sortedLeads) {
		const ch = detectChannelFromSource(lead.source);
		if (!channelCounts[ch]) {
			channelCounts[ch] = { leads: 0, revenueKopecks: 0 };
		}
		channelCounts[ch].leads += 1;
		if (lead.patientId && !patientToChannel.has(lead.patientId)) {
			patientToChannel.set(lead.patientId, ch);
		}
		const cp = cleanPhoneDigits(lead.phone);
		if (cp && !phoneToChannel.has(cp)) {
			phoneToChannel.set(cp, ch);
		}
	}

	for (const pt of allPatients) {
		if (patientToChannel.has(pt.id)) continue;
		const cp = cleanPhoneDigits(pt.phone);
		if (cp) {
			const matched = phoneToChannel.get(cp);
			if (matched) {
				patientToChannel.set(pt.id, matched);
			}
		}
	}

	const filteredPayments = allPayments.filter(
		(p) => !p.status || p.status === "paid" || p.status === "refunded",
	);
	const paymentsByChannel = new Map<string, RawPaymentData[]>();
	for (const pay of filteredPayments) {
		const ch = patientToChannel.get(pay.patientId) ?? "unattributed";
		const list = paymentsByChannel.get(ch) ?? [];
		list.push(pay);
		paymentsByChannel.set(ch, list);
	}

	let totalNetBig = 0n;
	for (const [ch, rows] of paymentsByChannel.entries()) {
		const chNetBig = sumMarketingNetPaymentKopecksBigInt(rows);
		totalNetBig += chNetBig;
		const chRevKop = requireSafeKopecksNumber(
			chNetBig,
			`marketing.summary.${ch}.revenueKopecks`,
		);
		if (!channelCounts[ch]) {
			channelCounts[ch] = { leads: 0, revenueKopecks: chRevKop };
		} else {
			channelCounts[ch].revenueKopecks = chRevKop;
		}
	}

	const totalRevenueKopecks = requireSafeKopecksNumber(
		totalNetBig,
		"marketing.summary.totalRevenueKopecks",
	);

	return {
		totalRevenueKopecks,
		channelCounts,
	};
}
