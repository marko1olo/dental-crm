import {
	MAX_SAFE_RUB_ABS,
	formatKopecksWholeRubRu,
	rublesToKopecks,
} from "@dental/shared";
import { formatPatientInitials } from "../sanitizers.js";
import type {
	DoctorMorningDigestResult,
	ExecutiveEveningReportResult,
} from "../types.js";
import { formatDateKeyRu } from "./digestTimeAndKeyboard.pure.js";

export interface DigestAppointmentView {
	readonly id: string;
	readonly time: string;
	readonly patientName: string;
	readonly category?: string | undefined;
	readonly chairName?: string | undefined;
	readonly notes?: string | undefined;
	readonly status?: string | undefined;
}

export interface ExecutiveEveningMetrics {
	totalRevenue: number;
	cashRevenue: number;
	cardRevenue: number;
	sbpRevenue: number;
	refundedRub: number;
	netCashRub: number;
	autopilotAttributedRub: number;
	totalAppointments: number;
	confirmedAppointments: number;
	completedAppointments: number;
	cancelledAppointments: number;
	totalChairs: number;
	bookedMinutes: number;
}

const COMPLEX_CASE_KEYWORDS = [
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
] as const;

export const DEMO_MORNING_APPOINTMENTS: readonly DigestAppointmentView[] = [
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
		notes: "Дентальная имплантация, позиция 36",
	},
	{
		id: "app-4",
		time: "16:00",
		patientName: "Морозова Елена Игоревна",
		chairName: "Кабинет 1",
		notes: "Терапевтический приём: кариес дентина",
	},
];

function classifyComplexCaseBrief(notes: string): string {
	const lower = notes.toLowerCase();
	if (lower.includes("имплант")) return "Имплантация";
	if (lower.includes("эндо") || lower.includes("пульпит") || lower.includes("канал")) {
		return "Эндодонтия";
	}
	if (lower.includes("синус")) return "Синус-лифтинг";
	if (lower.includes("коронк") || lower.includes("ортопед")) return "Ортопедия";
	if (lower.includes("удален")) return "Хирургия";
	return "Сложный приём";
}

export function formatDoctorMorningDigestResult(input: {
	readonly appointmentList: readonly DigestAppointmentView[];
	readonly doctorName: string;
	readonly targetDate: string;
	readonly crmBaseUrl: string;
	readonly isTomorrow: boolean;
	readonly dbUnavailable: boolean;
	readonly demoShowcase: boolean;
}): DoctorMorningDigestResult {
	const effectiveAppointments =
		input.appointmentList.length === 0 && input.demoShowcase
			? DEMO_MORNING_APPOINTMENTS
			: input.appointmentList;

	const patientCount = effectiveAppointments.length;
	const firstApp = effectiveAppointments[0];
	const firstAppointmentTime = firstApp ? firstApp.time : null;

	const complexCases = effectiveAppointments.filter((app) => {
		const text = (app.notes || "").toLowerCase();
		return COMPLEX_CASE_KEYWORDS.some((kw) => text.includes(kw));
	});

	const formattedDate = formatDateKeyRu(input.targetDate);
	const lines: string[] = input.isTomorrow
		? [
				`📆 Расписание на завтра (${formattedDate})`,
				`🩺 Специалист: ${input.doctorName}`,
				``,
			]
		: [
				`🌅 Доброе утро, ${input.doctorName}!`,
				`📅 Дайджест смены на ${formattedDate}`,
				``,
			];

	if (input.dbUnavailable && effectiveAppointments.length === 0) {
		lines.push(
			`⚠️ База данных временно недоступна — расписание на смену не загружено.`,
		);
	} else {
		lines.push(
			input.isTomorrow
				? `👥 Запланировано пациентов: ${patientCount}`
				: `👥 Пациентов на сегодня: ${patientCount}`,
		);
		if (firstApp) {
			const safeFirstPatient = formatPatientInitials(firstApp.patientName);
			lines.push(
				`⏰ Первый приём: ${firstApp.time} — ${safeFirstPatient} (${firstApp.chairName})`,
			);
		} else {
			lines.push(
				input.isTomorrow ? `⏰ На завтра записей нет.` : `⏰ На сегодня записей нет.`,
			);
		}
	}

	lines.push(``);

	if (complexCases.length > 0) {
		lines.push(`⚡ Сложные клинические случаи (${complexCases.length}):`);
		for (const c of complexCases) {
			const safePatient = formatPatientInitials(c.patientName);
			const briefCase = classifyComplexCaseBrief(c.notes || "");
			lines.push(`• ${c.time} — ${briefCase} (${safePatient})`);
		}
	} else {
		lines.push(`⚡ Сложных хирургических/эндодонтических случаев не запланировано.`);
	}

	lines.push(``);
	lines.push(
		`🛎️ Уведомления о приходе пациентов и CITO будут приходить сюда моментально.`,
	);

	const cleanBaseUrl = input.crmBaseUrl.trim().replace(/\/+$/, "");
	return {
		text: lines.join("\n"),
		patientCount,
		firstAppointmentTime,
		complexCasesCount: complexCases.length,
		replyMarkup: {
			inline_keyboard: [
				[
					{ text: "📅 Расписание на сегодня", callback_data: "cockpit:doctor_schedule" },
					{ text: "✓ Смена принята", callback_data: `cockpit:shift_ack:${input.targetDate}` },
				],
				...(cleanBaseUrl
					? [[{ text: "🖥️ Открыть ЭМК в CRM", url: `${cleanBaseUrl}/#/schedule` }]]
					: []),
			],
		},
	};
}

export function formatExecutiveEveningReportResult(input: {
	readonly metrics: ExecutiveEveningMetrics;
	readonly targetDate: string;
	readonly crmBaseUrl: string;
	readonly dbUnavailable: boolean;
	readonly demoShowcase: boolean;
}): ExecutiveEveningReportResult {
	const m: ExecutiveEveningMetrics = { ...input.metrics };
	if (m.totalRevenue === 0 && m.totalAppointments === 0 && input.demoShowcase) {
		m.totalRevenue = 284500;
		m.cashRevenue = 42000;
		m.cardRevenue = 186500;
		m.sbpRevenue = 56000;
		m.totalAppointments = 20;
		m.confirmedAppointments = 19;
		m.completedAppointments = 17;
		m.cancelledAppointments = 1;
		m.totalChairs = 3;
		m.bookedMinutes = 1440;
	}

	const availableMinutes = m.totalChairs * 10 * 60;
	const chairOccupancy =
		availableMinutes > 0
			? Math.min(100, Math.round((m.bookedMinutes / availableMinutes) * 100))
			: 0;
	const confirmationRate =
		m.totalAppointments > 0
			? Math.round((m.confirmedAppointments / m.totalAppointments) * 100)
			: 0;

	const formattedDate = formatDateKeyRu(input.targetDate);
	const formatRubAmount = (n: number): string => {
		if (!Number.isFinite(n) || Math.abs(n) > MAX_SAFE_RUB_ABS) {
			return formatKopecksWholeRubRu(0);
		}
		return formatKopecksWholeRubRu(rublesToKopecks(n));
	};

	const lines: string[] = [
		`📊 Итоговый вечерний отчёт клиники`,
		`📅 Дата: ${formattedDate}`,
		``,
	];

	if (input.dbUnavailable && !input.demoShowcase) {
		lines.push(
			`⚠️ База данных временно недоступна — финансовые показатели за день не загружены.`,
		);
		lines.push(``);
	}

	lines.push(
		`💰 Выручка за день: ${formatRubAmount(m.totalRevenue)}`,
		`• Наличные (касса): ${formatRubAmount(m.cashRevenue)}`,
		`• Терминал (эквайринг): ${formatRubAmount(m.cardRevenue)}`,
		`• СБП (QR-код): ${formatRubAmount(m.sbpRevenue)}`,
		...(m.refundedRub > 0
			? [
					`• Возвраты за день: ${formatRubAmount(-Math.abs(m.refundedRub))} (чистыми: ${formatRubAmount(m.netCashRub)})`,
				]
			: []),
		...(m.autopilotAttributedRub > 0
			? [`• Из них через автопилот и дожим: ${formatRubAmount(m.autopilotAttributedRub)}`]
			: []),
		``,
		`🪑 Загрузка кресел: ${chairOccupancy}% (${m.totalChairs} кресел)`,
		`✅ Подтверждение визитов: ${confirmationRate}% (${m.confirmedAppointments} из ${m.totalAppointments})`,
	);

	if (m.cancelledAppointments > 0) {
		lines.push(`⚠️ Отмен / неявок: ${m.cancelledAppointments}`);
	}

	const cleanBaseUrl = input.crmBaseUrl.trim().replace(/\/+$/, "");
	return {
		text: lines.join("\n"),
		totalRevenueRub: m.totalRevenue,
		cashRevenueRub: m.cashRevenue,
		cardRevenueRub: m.cardRevenue,
		sbpRevenueRub: m.sbpRevenue,
		refundedRub: m.refundedRub,
		netCashRub: m.netCashRub,
		autopilotAttributedRub: m.autopilotAttributedRub,
		chairOccupancyPercent: chairOccupancy,
		confirmationRatePercent: confirmationRate,
		replyMarkup: {
			inline_keyboard: [
				...(cleanBaseUrl
					? [[{ text: "📊 Полный финансовый отчет в CRM", url: `${cleanBaseUrl}/#/analytics` }]]
					: []),
				[{ text: "✓ Отчёт принят", callback_data: `cockpit:ack:exec_fin:${input.targetDate}` }],
			],
		},
	};
}
