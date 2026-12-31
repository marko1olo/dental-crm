import type {
	FefoTrafficLightInfo,
	FefoTrafficLightOptions,
} from "./fefoTypes.js";
import { daysLabel } from "./fefoDateUtils.js";
import {
	getWarehouseFefoTrafficLight,
	isBatchExpired,
} from "./fefoWarehouseUtils.js";

export { getWarehouseFefoTrafficLight, isBatchExpired };

export type ExpiryTrafficStatus = "good" | "warning_soon" | "expired" | "normal" | "unknown";

export interface ExpiryTrafficLightInfo {
	readonly status: ExpiryTrafficStatus;
	readonly color: "emerald" | "amber" | "rose" | "teal" | "neutral";
	readonly daysLeft: number | null;
	readonly labelRu: string;
	readonly badgeTextRu: string;
	readonly isBlocked: boolean;
	readonly className: string;
}

export function getExpiryTrafficLight(
	expirationDate: string | null | undefined,
	referenceDate: Date = new Date(),
): ExpiryTrafficLightInfo {
	if (!expirationDate || !expirationDate.trim()) {
		return {
			status: "unknown",
			color: "neutral",
			daysLeft: null,
			labelRu: "Срок не указан",
			badgeTextRu: "Бессрочно / Не указан",
			isBlocked: false,
			className: "text-[var(--muted)] bg-[var(--paper-soft)] border-[var(--line)]",
		};
	}

	const trimmed = expirationDate.trim();
	let isoCandidate: string;
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		isoCandidate = trimmed;
	} else if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) {
		const [dd, mm, yyyy] = trimmed.split(".");
		isoCandidate = `${yyyy}-${mm}-${dd}`;
	} else {
		isoCandidate = trimmed;
	}

	const expires = new Date(`${isoCandidate}T00:00:00Z`);
	if (Number.isNaN(expires.getTime())) {
		return {
			status: "unknown",
			color: "neutral",
			daysLeft: null,
			labelRu: "Некорректная дата",
			badgeTextRu: "Некорректная дата",
			isBlocked: false,
			className: "text-[var(--muted)] bg-[var(--paper-soft)] border-[var(--line)]",
		};
	}

	const startOfDay = (d: Date) =>
		Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
	const daysLeft = Math.round(
		(startOfDay(expires) - startOfDay(referenceDate)) / (1000 * 60 * 60 * 24),
	);

	const readable = `${String(expires.getUTCDate()).padStart(2, "0")}.${String(expires.getUTCMonth() + 1).padStart(2, "0")}.${expires.getUTCFullYear()}`;

	if (daysLeft <= 0) {
		const overdueDays = Math.abs(daysLeft);
		return {
			status: "expired", color: "rose", daysLeft, isBlocked: true,
			labelRu: daysLeft === 0 ? `Истекает сегодня (${readable})` : `Просрочено на ${overdueDays} дн. (${readable})`,
			badgeTextRu: "Просрочено — отпуск заблокирован",
			className: "text-[var(--bad-fg)] bg-[var(--bad-bg)] border-[var(--bad-line)]",
		};
	}

	if (daysLeft < 30) {
		return {
			status: "warning_soon", color: "amber", daysLeft, isBlocked: false,
			labelRu: `Истекает через ${daysLeft} дн. (${readable}) — первоочередной отпуск`,
			badgeTextRu: "Истекает скоро",
			className: "text-[var(--warn-fg)] bg-[var(--warn-bg)] border-[var(--warn-border)]",
		};
	}

	if (daysLeft > 180) {
		return {
			status: "good", color: "emerald", daysLeft, isBlocked: false,
			labelRu: `Годен до ${readable}`,
			badgeTextRu: "Срок в норме (> 6 мес)",
			className: "text-[var(--ok-fg)] bg-[var(--ok-bg)] border-[var(--ok-border)]",
		};
	}

	return {
		status: "normal", color: "teal", daysLeft, isBlocked: false,
		labelRu: `Годен до ${readable}`,
		badgeTextRu: `Срок в норме (${Math.round(daysLeft / 30)} мес)`,
		className: "text-[var(--primary-text)] bg-[var(--teal-surface)] border-[var(--teal-border)]",
	};
}

export function getFefoTrafficLight(
	expirationDateIso: string | null | undefined,
	referenceDate: string | Date = new Date(),
	options?: FefoTrafficLightOptions,
): FefoTrafficLightInfo {
	if (!expirationDateIso || !expirationDateIso.trim()) {
		return {
			status: "unknown",
			tone: "neutral",
			daysLeft: Number.MAX_SAFE_INTEGER,
			label: "Срок не указан",
			badgeText: "Срок не указан",
			className: "",
			dotColor: "#94a3b8",
			bgClass: "bg-[var(--paper-soft)]",
			textClass: "text-[var(--muted)]",
			borderClass: "border-[var(--line)]",
			tooltip: "Срок годности не указан",
		};
	}

	const trimmed = expirationDateIso.trim();
	let dateStr = trimmed;

	if (/^\d{4}-\d{2}$/.test(trimmed)) {
		const [yStr, mStr] = trimmed.split("-");
		const y = Number(yStr);
		const m = Number(mStr);
		if (Number.isFinite(y) && Number.isFinite(m) && m >= 1 && m <= 12) {
			const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
			dateStr = `${trimmed}-${String(lastDay).padStart(2, "0")}`;
		}
	} else if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) {
		const [dd, mm, yyyy] = trimmed.split(".");
		dateStr = `${yyyy}-${mm}-${dd}`;
	}

	const ref =
		referenceDate instanceof Date
			? referenceDate
			: referenceDate
				? new Date(referenceDate)
				: new Date();
	const refUtc = Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());

	const exp = new Date(dateStr.includes("T") ? dateStr : `${dateStr}T00:00:00`);
	if (Number.isNaN(exp.getTime())) {
		return {
			status: "unknown",
			tone: "neutral",
			daysLeft: Number.MAX_SAFE_INTEGER,
			label: "Срок не указан",
			badgeText: "Срок не указан",
			className: "",
			dotColor: "#94a3b8",
			bgClass: "bg-[var(--paper-soft)]",
			textClass: "text-[var(--muted)]",
			borderClass: "border-[var(--line)]",
			tooltip: "Некорректный формат срока годности",
		};
	}

	const expUtc = Date.UTC(exp.getFullYear(), exp.getMonth(), exp.getDate());
	const daysLeft = Math.round((expUtc - refUtc) / 86400000);
	const readable = exp.toLocaleDateString("ru-RU");

	const isWarehouse = options?.warehouseMode === true;
	const redThreshold = options?.redDays !== undefined ? options.redDays : isWarehouse ? 30 : 0;
	const yellowThreshold = options?.yellowDays !== undefined ? options.yellowDays : isWarehouse ? 180 : 30;

	if (daysLeft < 0) {
		return {
			status: "red", tone: "danger", daysLeft, label: `Просрочен с ${readable}`, badgeText: "Просрочен",
			className: "inventory-expiry-expired", dotColor: "#ef4444",
			bgClass: "bg-[var(--bad-bg)]", textClass: "text-[var(--bad-fg)]",
			borderClass: "border-[var(--bad-line)]", tooltip: "Срок годности истек — запрещено использовать на пациентах! Подлежит списанию в утиль (Класс Б, СанПиН 3.3686-21)",
		};
	}

	if (daysLeft === 0) {
		return {
			status: "red", tone: "danger", daysLeft: 0, label: `Истекает сегодня, ${readable}`, badgeText: "Истекает сегодня",
			className: "inventory-expiry-expired", dotColor: "#ef4444",
			bgClass: "bg-[var(--bad-bg)]", textClass: "text-[var(--bad-fg)]",
			borderClass: "border-[var(--bad-line)]", tooltip: "Срок годности истекает сегодня — критично! Использовать сегодня или списать в утиль",
		};
	}

	if (daysLeft <= redThreshold) {
		return {
			status: "red", tone: "danger", daysLeft, label: `Годен до ${readable} — ${daysLabel(daysLeft)}`, badgeText: "Критический срок (≤30 дн)",
			className: "inventory-expiry-expired", dotColor: "#ef4444",
			bgClass: "bg-[var(--bad-bg)]", textClass: "text-[var(--bad-fg)]",
			borderClass: "border-[var(--bad-line)]", tooltip: `Критический остаточный срок (${daysLabel(daysLeft)}) — приоритетная утилизация или отпуск в первую очередь`,
		};
	}

	if (daysLeft <= yellowThreshold) {
		return {
			status: "yellow", tone: "warning", daysLeft, label: `Годен до ${readable} — ${daysLabel(daysLeft)}`, badgeText: "Ближайший срок",
			className: "inventory-expiry-soon", dotColor: "#f59e0b",
			bgClass: "bg-[var(--warn-bg)]", textClass: "text-[var(--warn-fg)]",
			borderClass: "border-[var(--warn-border)]", tooltip: `Истекает скоро (${daysLabel(daysLeft)}) — расходовать в первую очередь`,
		};
	}

	return {
		status: "green", tone: "success", daysLeft, label: `Годен до ${readable}`, badgeText: "Срок в норме",
		className: "", dotColor: "#10b981", bgClass: "bg-[var(--ok-bg)]",
		textClass: "text-[var(--ok-fg)]", borderClass: "border-[var(--ok-border)]",
		tooltip: `Срок годности в норме (осталось ${daysLeft} дн.)`,
	};
}
