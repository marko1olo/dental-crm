import type {
	ChairOccupancyReportResult,
	HallPatientsReportResult,
	InventoryShortageItem,
	LowInventoryAlertResult,
} from "../types.js";
import { formatDateKeyRu } from "./digestTimeAndKeyboard.pure.js";

export interface HallPatientRowView {
	readonly time: string;
	readonly patient: string;
	readonly doctor: string;
	readonly chair: string;
}

export interface ChairOccupancyStat {
	readonly name: string;
	readonly minutes: number;
	readonly count: number;
}

const ANESTHETICS_KEYWORDS = [
	"артикаин",
	"септанест",
	"ультракаин",
	"скандонест",
	"убистезин",
	"анестети",
] as const;

export const DEMO_INVENTORY_SHORTAGES: readonly InventoryShortageItem[] = [
	{
		name: "Артикаин 4% с эпинефрином 1:100 000",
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

export function formatLowInventoryAlertResult(input: {
	readonly shortageItems: readonly InventoryShortageItem[];
	readonly crmBaseUrl: string;
	readonly dbUnavailable: boolean;
}): LowInventoryAlertResult {
	if (input.dbUnavailable && input.shortageItems.length === 0) {
		return {
			text: "⚠️ База данных временно недоступна — остатки на складе не проверены.",
			isShortage: false,
			anestheticsCount: 0,
			consumablesCount: 0,
			replyMarkup: { inline_keyboard: [] },
		};
	}

	if (input.shortageItems.length === 0) {
		return {
			text: "✅ Складской остаток в норме. Критического дефицита материалов и анестетиков нет.",
			isShortage: false,
			anestheticsCount: 0,
			consumablesCount: 0,
			replyMarkup: { inline_keyboard: [] },
		};
	}

	const anesthetics = input.shortageItems.filter((i) => {
		const lower = `${i.name} ${i.category}`.toLowerCase();
		return ANESTHETICS_KEYWORDS.some((kw) => lower.includes(kw));
	});
	const anestheticsSet = new Set(anesthetics);
	const consumables = input.shortageItems.filter((i) => !anestheticsSet.has(i));

	const lines: string[] = [`🚨 ВНИМАНИЕ: Критический остаток на складе!`, ``];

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

	const cleanBaseUrl = input.crmBaseUrl.trim().replace(/\/+$/, "");
	return {
		text: lines.join("\n"),
		isShortage: true,
		anestheticsCount: anesthetics.length,
		consumablesCount: consumables.length,
		replyMarkup: {
			inline_keyboard: [
				...(cleanBaseUrl
					? [[{ text: "📦 Сформировать заказ в CRM", url: `${cleanBaseUrl}/#/inventory` }]]
					: []),
				[{ text: "✓ Принято", callback_data: "cockpit:ack:stock_alert" }],
			],
		},
	};
}

export function formatChairOccupancyReportResult(input: {
	readonly targetDate: string;
	readonly crmBaseUrl: string;
	readonly totalChairs: number;
	readonly totalBookedMinutes: number;
	readonly perChairStats: readonly ChairOccupancyStat[];
	readonly dbUnavailable: boolean;
}): ChairOccupancyReportResult {
	const availableMinutes = input.totalChairs > 0 ? input.totalChairs * 600 : 0;
	const occupancyPercent =
		availableMinutes > 0
			? Math.min(100, Math.round((input.totalBookedMinutes / availableMinutes) * 100))
			: null;
	const formattedDate = formatDateKeyRu(input.targetDate);

	const lines: string[] = [
		`🪑 Загрузка кресел клиники`,
		`📅 Дата: ${formattedDate}`,
		``,
	];

	if (input.dbUnavailable) {
		lines.push(`⚠️ Не удалось загрузить расписание кресел из базы данных.`);
	} else if (input.totalChairs === 0) {
		lines.push(`Кресла пока не настроены в расписании клиники.`);
	} else {
		lines.push(
			`📊 Общая загрузка: ${occupancyPercent}% (${Math.round(input.totalBookedMinutes / 60)} ч из ${input.totalChairs * 10} ч)`,
		);
		lines.push(``);
		for (const c of input.perChairStats) {
			const pct = Math.min(100, Math.round((c.minutes / 600) * 100));
			lines.push(`• ${c.name}: ${pct}% (${c.count} виз., ${c.minutes} мин)`);
		}
	}

	const cleanBaseUrl = input.crmBaseUrl.trim().replace(/\/+$/, "");
	return {
		text: lines.join("\n"),
		totalChairs: input.totalChairs,
		bookedMinutes: input.totalBookedMinutes,
		occupancyPercent,
		replyMarkup: {
			inline_keyboard: [
				...(cleanBaseUrl
					? [[{ text: "🖥️ Открыть сетку в CRM", url: `${cleanBaseUrl}/#/schedule` }]]
					: []),
				[{ text: "✓ Принято", callback_data: `cockpit:ack:chair_occupancy:${input.targetDate}` }],
			],
		},
	};
}

export function formatHallPatientsReportResult(input: {
	readonly targetDate: string;
	readonly crmBaseUrl: string;
	readonly waiting: readonly HallPatientRowView[];
	readonly inChair: readonly HallPatientRowView[];
	readonly dbUnavailable: boolean;
}): HallPatientsReportResult {
	const formattedDate = formatDateKeyRu(input.targetDate);
	const lines: string[] = [
		`🛎️ Пациенты в холле и в креслах (${formattedDate})`,
		``,
	];

	if (input.dbUnavailable) {
		lines.push(`⚠️ База данных временно недоступна.`);
	} else if (input.waiting.length === 0 && input.inChair.length === 0) {
		lines.push(`Сейчас в холле и на активном приёме пациентов нет.`);
	} else {
		if (input.waiting.length > 0) {
			lines.push(`⏳ Ожидают в холле (${input.waiting.length}):`);
			for (const w of input.waiting) {
				lines.push(`• ${w.time} — ${w.patient} → ${w.doctor} (${w.chair})`);
			}
			lines.push(``);
		}
		if (input.inChair.length > 0) {
			lines.push(`🦷 На приёме сейчас (${input.inChair.length}):`);
			for (const c of input.inChair) {
				lines.push(`• ${c.time} — ${c.patient} (${c.doctor}, ${c.chair})`);
			}
		}
	}

	const cleanBaseUrl = input.crmBaseUrl.trim().replace(/\/+$/, "");
	return {
		text: lines.join("\n"),
		waitingCount: input.waiting.length,
		inChairCount: input.inChair.length,
		replyMarkup: {
			inline_keyboard: [
				...(cleanBaseUrl
					? [[{ text: "🖥️ Открыть регистратуру в CRM", url: `${cleanBaseUrl}/#/schedule` }]]
					: []),
				[{ text: "✓ Обновлено", callback_data: `cockpit:ack:hall_patients:${input.targetDate}` }],
			],
		},
	};
}
