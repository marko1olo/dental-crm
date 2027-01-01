/**
 * marketingAttributionCalculator.ts — Расчет сквозной атрибуции пациентов, ROMI и CAC по каналам.
 */

import { formatInitialsOnly, formatShortEntityCode, rublesToKopecks } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { parseStrictBigIntKopecks } from "../analytics/executiveDoctorsQuery.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import type {
	ChannelStats,
	MarketingAttributionResponse,
	MarketingAttributionSummary,
	PatientAttributionItem,
	TelephonyAdminFunnel,
} from "./marketingSchemas.js";
import {
	CHANNEL_NAMES_RU_MAP,
	cleanPhoneDigits,
	detectChannelFromSource,
	normalizeChannelKey,
	ONLINE_CHANNEL_DEFS,
	sumMarketingNetPaymentKopecksBigInt,
} from "./marketingAnalyticsUtils.js";

function maskPhoneLocaleNeutral(phone?: string | null): string {
	if (!phone) return "—";
	const trimmed = phone.trim();
	const digits = trimmed.replace(/\D/g, "");
	if (digits.length < 4) return "—";
	const hasPlus = trimmed.startsWith("+");
	const tail = digits.slice(-4);
	const headLen = digits.length >= 11 ? digits.length - 10 : Math.min(2, digits.length - 4);
	const head = headLen > 0 ? digits.slice(0, headLen) : "";
	const prefix = head ? `${hasPlus ? "+" : ""}${head} ` : "";
	return `${prefix}***-${tail.slice(0, 2)}-${tail.slice(2)}`;
}

export interface RawLeadData {
	id: string;
	patientId?: string | null;
	phone?: string | null;
	source?: string | null;
	status?: string | null;
	createdAt?: Date | string | null;
}

export interface RawAppointmentData {
	id: string;
	patientId?: string | null;
	status?: string | null;
	startsAt?: Date | string | null;
}

export interface RawPaymentData {
	id: string;
	patientId: string;
	amountRub?: string | number | null;
	amountKopecks?: string | number | bigint | null;
	status?: string | null;
	parentPaymentId?: string | null;
	note?: string | null;
	fiscalReceipt?: unknown;
	signedFlowKopecks?: string | number | bigint | null;
}

export interface RawPatientData {
	id: string;
	fullName: string;
	phone?: string | null;
	notes?: string | null;
	administrativeProfile?: unknown;
	createdAt?: Date | string | null;
}

export interface RawCallEventData {
	id: string;
	channel?: string | null;
	direction?: string | null;
	durationSeconds?: number | null;
	status?: string | null;
}

export interface RawMarketingExpenseData {
	amountKopecks?: string | number | bigint | null;
	amountRub?: string | number | null;
	metadata?: unknown;
	reasonCode?: number | null;
}

/**
 * Расчет агрегированного отчета маркетинговой сквозной атрибуции.
 */
export function calculateMarketingAttributionReport(params: {
	organizationId: string;
	allLeads: RawLeadData[];
	allAppts: RawAppointmentData[];
	allPayments: RawPaymentData[];
	allPatients: RawPatientData[];
	allCallEvents: RawCallEventData[];
	allMarketingExpenses: RawMarketingExpenseData[];
}): MarketingAttributionResponse {
	const {
		organizationId,
		allLeads,
		allAppts,
		allPayments,
		allPatients,
		allCallEvents,
		allMarketingExpenses,
	} = params;

	// Phone to channel map
	const phoneToChannel = new Map<string, string>();
	for (const lead of allLeads) {
		const cp = cleanPhoneDigits(lead.phone);
		if (cp) {
			phoneToChannel.set(cp, detectChannelFromSource(lead.source));
		}
	}

	// Patient to channel map
	const patientToChannel = new Map<string, string>();
	for (const p of allPatients) {
		const cp = cleanPhoneDigits(p.phone);
		if (cp) {
			const ch = phoneToChannel.get(cp);
			if (ch) {
				patientToChannel.set(p.id, ch);
				continue;
			}
		}

		const adminProfile = isPlainRecord(p.administrativeProfile)
			? p.administrativeProfile
			: null;
		const readOptStr = (rec: Record<string, unknown> | null, key: string): string | null => {
			if (!rec) return null;
			const v = rec[key];
			return typeof v === "string" && v.length > 0 ? v : null;
		};
		const prefNote = readOptStr(adminProfile, "preferredAppointmentNote");
		const explicitSource =
			readOptStr(adminProfile, "utmSource") ||
			readOptStr(adminProfile, "leadSource") ||
			readOptStr(adminProfile, "advertisingSource") ||
			readOptStr(adminProfile, "marketingSource") ||
			(prefNote && prefNote.startsWith("src:") ? prefNote.slice(4) : null);

		if (explicitSource) {
			patientToChannel.set(p.id, detectChannelFromSource(explicitSource));
		}
	}

	// Patient revenue map (in kopecks, net of refunds; uses canonical double-entry flow math)
	const paymentsByPatient = new Map<string, RawPaymentData[]>();
	for (const pay of allPayments) {
		if (pay.status && pay.status !== "paid" && pay.status !== "refunded") continue;
		const list = paymentsByPatient.get(pay.patientId) ?? [];
		list.push(pay);
		paymentsByPatient.set(pay.patientId, list);
	}
	const patientRevenueKop = new Map<string, number>();
	for (const [patientId, rows] of paymentsByPatient.entries()) {
		const netBig = sumMarketingNetPaymentKopecksBigInt(rows);
		patientRevenueKop.set(
			patientId,
			requireSafeKopecksNumber(netBig, `marketing.attribution.patient.${patientId}`),
		);
	}

	// Channel spend map (preserves signed BigInt expense refunds/adjustments)
	const channelSpendBigMap = new Map<string, bigint>();
	for (const row of allMarketingExpenses) {
		const meta = isPlainRecord(row.metadata) ? row.metadata : null;
		let spendKopBig = 0n;
		if (row.amountKopecks !== null && row.amountKopecks !== undefined) {
			spendKopBig = parseStrictBigIntKopecks(row.amountKopecks, "marketing.expense.amountKopecks");
		} else if (row.amountRub !== null && row.amountRub !== undefined) {
			const parsedRub = Number(row.amountRub);
			if (Number.isFinite(parsedRub)) {
				spendKopBig = BigInt(rublesToKopecks(parsedRub));
			}
		}
		const chKey = typeof meta?.channelKey === "string" ? meta.channelKey : undefined;
		const targetKey = normalizeChannelKey(chKey);
		channelSpendBigMap.set(targetKey, (channelSpendBigMap.get(targetKey) ?? 0n) + spendKopBig);
	}
	const readChannelSpendKop = (key: string): number =>
		requireSafeKopecksNumber(channelSpendBigMap.get(key) ?? 0n, `marketing.spend.${key}`);

	// Online channels analysis
	const selfBookingChannels: ChannelStats[] = ONLINE_CHANNEL_DEFS.map((def) => {
		const channelLeads = allLeads.filter((l) => detectChannelFromSource(l.source) === def.key);

		const channelPatientIds = new Set<string>();
		for (const [pid, chKey] of patientToChannel.entries()) {
			if (chKey === def.key) channelPatientIds.add(pid);
		}

		const channelAppts = allAppts.filter(
			(a) => a.patientId != null && channelPatientIds.has(a.patientId),
		);

		const attendedCount = channelAppts.filter(
			(a) => a.status === "completed" || a.status === "arrived" || a.status === "in_treatment",
		).length;
		const noShowCount = channelAppts.filter((a) => a.status === "no_show").length;
		const bookingsCount = Math.max(
			channelAppts.length,
			channelLeads.filter((l) => l.status === "consult_booked").length,
		);

		let revenueKopecksBig = 0n;
		let paidPatientsCount = 0;
		for (const pid of channelPatientIds) {
			const rev = patientRevenueKop.get(pid) ?? 0;
			if (rev !== 0) {
				revenueKopecksBig += BigInt(rev);
			}
			if (rev > 0) {
				paidPatientsCount += 1;
			}
		}
		const revenueKopecks = requireSafeKopecksNumber(
			revenueKopecksBig,
			`marketing.channel.${def.key}.revenueKopecks`,
		);

		// Отдельных событий просмотров виджета и кликов выбора слота нет — возвращаем null, не 0.
		const viewsCount: number | null = null;
		const slotSelectedCount: number | null = null;
		const spentKopecks = readChannelSpendKop(def.key);
		const romiPercent =
			spentKopecks > 0
				? Math.round(((revenueKopecks - spentKopecks) / spentKopecks) * 100)
				: null;
		const cacKopecks =
			paidPatientsCount > 0 && spentKopecks >= 0
				? Math.round(spentKopecks / paidPatientsCount)
				: null;

		return {
			key: def.key,
			nameRu: def.nameRu,
			categoryRu: def.categoryRu,
			isOnlineSelfBooking: true,
			viewsCount,
			slotSelectedCount,
			bookingsCount,
			attendedCount,
			noShowCount,
			paidPatientsCount,
			revenueKopecks,
			spentKopecks,
			romiPercent,
			cacKopecks,
		};
	});

	// Telephony admin funnel
	const telephonyLeads = allLeads.filter((l) => detectChannelFromSource(l.source) === "telephony");
	const nonOnlinePatientIds = new Set<string>();
	for (const p of allPatients) {
		const ch = patientToChannel.get(p.id);
		if (!ch || ch === "telephony") {
			nonOnlinePatientIds.add(p.id);
		}
	}

	const telephonyAppts = allAppts.filter(
		(a) => a.patientId != null && nonOnlinePatientIds.has(a.patientId),
	);
	const telephonyAttended = telephonyAppts.filter(
		(a) => a.status === "completed" || a.status === "arrived" || a.status === "in_treatment",
	).length;
	const telephonyNoShow = telephonyAppts.filter((a) => a.status === "no_show").length;
	const bookedAppointmentsCount = Math.max(telephonyAppts.length, telephonyLeads.length);

	let telephonyRevenueBig = 0n;
	let telephonyPaidPatients = 0;
	for (const pid of nonOnlinePatientIds) {
		const rev = patientRevenueKop.get(pid) ?? 0;
		if (rev !== 0) telephonyRevenueBig += BigInt(rev);
		if (rev > 0) telephonyPaidPatients += 1;
	}
	const telephonyRevenueKopecks = requireSafeKopecksNumber(
		telephonyRevenueBig,
		"marketing.telephony.revenueKopecks",
	);

	const realCalls = allCallEvents.filter((c) => c.channel === "phone");
	const realIncomingCalls = realCalls.filter((c) => c.direction === "inbound" || !c.direction);
	const realAnsweredCalls = realIncomingCalls.filter(
		(c) => (c.durationSeconds != null && c.durationSeconds > 0) || c.status === "delivered",
	);
	const realTotalDuration = realAnsweredCalls.reduce(
		(acc, c) => acc + (c.durationSeconds || 0),
		0,
	);

	const incomingCallsCount = realIncomingCalls.length;
	const answeredCallsCount = realAnsweredCalls.length;
	const avgCallDurationSeconds =
		realAnsweredCalls.length > 0 ? Math.round(realTotalDuration / realAnsweredCalls.length) : null;
	const telephonySpentKopecks = readChannelSpendKop("telephony");

	const telephonyAdminFunnel: TelephonyAdminFunnel = {
		incomingCallsCount,
		answeredCallsCount,
		bookedAppointmentsCount,
		attendedCount: telephonyAttended,
		noShowCount: telephonyNoShow,
		paidPatientsCount: telephonyPaidPatients,
		revenueKopecks: telephonyRevenueKopecks,
		spentKopecks: telephonySpentKopecks,
		avgCallDurationSeconds,
		attendanceRatePercent:
			bookedAppointmentsCount > 0
				? Number(((telephonyAttended / bookedAppointmentsCount) * 100).toFixed(1))
				: null,
		conversionCallToBookingPercent:
			incomingCallsCount > 0
				? Number(((bookedAppointmentsCount / incomingCallsCount) * 100).toFixed(1))
				: null,
	};

	const totalOnlineBookings = selfBookingChannels.reduce((acc, c) => acc + c.bookingsCount, 0);
	const totalOnlineAttended = selfBookingChannels.reduce((acc, c) => acc + c.attendedCount, 0);
	const totalOnlineRevenue = selfBookingChannels.reduce((acc, c) => acc + c.revenueKopecks, 0);
	const totalOnlineSpent = selfBookingChannels.reduce((acc, c) => acc + c.spentKopecks, 0);

	const grandTotalBookings = totalOnlineBookings + telephonyAdminFunnel.bookedAppointmentsCount;
	const onlineSharePercent =
		grandTotalBookings > 0 ? Math.round((totalOnlineBookings / grandTotalBookings) * 100) : null;
	const adminSharePercent = onlineSharePercent !== null ? 100 - onlineSharePercent : null;

	// Build real patient attributions list respecting 152-ФЗ and ст. 13 323-ФЗ
	const attributions: PatientAttributionItem[] = [];
	const ATTRIBUTION_PAGE_LIMIT = 50;
	for (const p of allPatients) {
		if (attributions.length >= ATTRIBUTION_PAGE_LIMIT) break;
		const chKey = patientToChannel.get(p.id) || "telephony";
		const chName = CHANNEL_NAMES_RU_MAP[chKey] || "Телефония / Звонок";
		const categoryRu = chKey === "telephony" ? "Коллтрекинг" : "Самозапись";
		const rev = patientRevenueKop.get(p.id) ?? 0;
		const pAppts = allAppts.filter((a) => a.patientId === p.id);
		const hasAttended = pAppts.some(
			(a) => a.status === "completed" || a.status === "arrived" || a.status === "in_treatment",
		);
		const currentStage: PatientAttributionItem["currentStage"] =
			rev > 0 ? "paid_plan" : hasAttended ? "attended" : pAppts.length > 0 ? "booked" : "call";

		const pAdminProfile = isPlainRecord(p.administrativeProfile)
			? p.administrativeProfile
			: null;
		const readProfileUtm = (key: string): string => {
			const val = pAdminProfile?.[key];
			return typeof val === "string" ? val : "";
		};

		attributions.push({
			id: `attr-${p.id}`,
			patientId: p.id,
			patientFullName: formatInitialsOnly(p.fullName) || `Пациент #${formatShortEntityCode(p.id, 6)}`,
			phone: maskPhoneLocaleNeutral(p.phone),
			createdAtIso: p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString(),
			channelKey: chKey,
			channelNameRu: chName,
			categoryRu,
			utm: {
				utm_source: chKey,
				utm_campaign: readProfileUtm("utmCampaign"),
				utm_medium: readProfileUtm("utmMedium"),
				utm_content: readProfileUtm("utmContent"),
				utm_term: readProfileUtm("utmTerm"),
			},
			externalIds: {},
			currentStage,
			totalPaidKopecks: rev,
			treatmentPlanTitle: null,
			notes: "Сквозная атрибуция (ПДн защищены по 152-ФЗ / 323-ФЗ)",
		});
	}

	const summary: MarketingAttributionSummary = {
		totalOnlineBookings,
		totalOnlineAttended,
		totalOnlineRevenueKopecks: totalOnlineRevenue,
		totalOnlineSpentKopecks: totalOnlineSpent,
		onlineSharePercent,
		adminSharePercent,
		savedAdminHours: null,
		totalCount: allPatients.length,
		truncated: allPatients.length > ATTRIBUTION_PAGE_LIMIT,
	};

	return {
		organizationId,
		selfBookingChannels,
		telephonyAdminFunnel,
		attributions,
		summary,
	};
}
