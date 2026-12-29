import React from "react";
import { formatShortEntityCode, isValidUuid, isValidUuidV7 } from "@dental/shared";
import { DenteBadge } from "../../ui/DenteBadge";
import type { CanonicalStageFilter, DentalLabDetailedStageKey } from "./types";
import { CANONICAL_DEMO_LAB_ORDERS } from "./canonicalDemoLabOrders";

export { CANONICAL_DEMO_LAB_ORDERS };

export const CANONICAL_STAGE_FILTERS: readonly CanonicalStageFilter[] = [
	{ id: "all", label: "Все заказы", shortLabel: "Все", statuses: [] },
	{
		id: "in_progress",
		label: "В работе",
		shortLabel: "В работе",
		statuses: [
			"sent", "sent_to_lab", "impression_scan", "draft", "in_progress",
			"framework_fitting", "cad_modeling", "milling_casting", "milling_framework",
		],
	},
	{
		id: "fitting",
		label: "Примерка",
		shortLabel: "Примерка",
		statuses: ["fitting", "refitting", "ceramic_layering", "try_in"],
	},
	{
		id: "in_clinic",
		label: "В клинике",
		shortLabel: "В клинике",
		statuses: ["ready", "ready_in_clinic", "shipped", "delivered", "received"],
	},
	{
		id: "completed",
		label: "Сдано",
		shortLabel: "Сдано",
		statuses: [
			"completed", "patient_fixation", "delivered_completed",
			"delivered_to_patient", "installed_completed", "fitted",
		],
	},
];

export const DENTAL_LAB_DETAILED_STAGE_KEYS: readonly DentalLabDetailedStageKey[] = [
	{ id: "impression_scan", label: "Слепок" },
	{ id: "framework_fitting", label: "Каркас" },
	{ id: "ceramic_layering", label: "Керамика" },
	{ id: "ready_in_clinic", label: "Готовая в клинике" },
	{ id: "patient_fixation", label: "Зафиксировано" },
];

function isLegacyCollidingLabOrderNumber(orderId: string, explicit: string): boolean {
	if (!orderId || !explicit || !isValidUuidV7(orderId)) return false;
	// Legacy rows previously stored UUIDv7 timestamp prefixes (`ЗТЛ-01A214` / `ЗТЛ-01A21400`)
	// that collide across 4.66h / 65.5s windows; match them to substitute trailing rand_b entropy.
	if (!explicit.startsWith("ЗТЛ-")) return false;
	const suffix = explicit.slice(4);
	return (suffix.length === 6 || suffix.length === 8) && orderId.toUpperCase().startsWith(suffix);
}

export function formatLabOrderCode(
	order: {
		readonly id?: string | null | undefined;
		readonly orderNumber?: string | number | null | undefined;
	},
	options?: {
		readonly prefix?: string | undefined;
		readonly length?: number | undefined;
		readonly emptyLabel?: string | undefined;
	},
): string {
	const orderId = typeof order.id === "string" ? order.id.trim() : "";
	const explicit = order.orderNumber != null ? String(order.orderNumber).trim() : "";
	if (explicit && !isLegacyCollidingLabOrderNumber(orderId, explicit)) {
		return explicit;
	}
	const shortCode = formatShortEntityCode(orderId, options?.length ?? 8);
	if (!shortCode) {
		return options?.emptyLabel ?? "ЗТЛ";
	}
	const prefix = options?.prefix ?? "ЗТЛ-";
	return `${prefix}${shortCode}`;
}

export function formatLabOrderDisplayNumber(order: {
	readonly id?: string | null | undefined;
	readonly orderNumber?: string | number | null | undefined;
}): string {
	const orderId = typeof order.id === "string" ? order.id.trim() : "";
	const explicit = order.orderNumber != null ? String(order.orderNumber).trim() : "";
	if (explicit && !isLegacyCollidingLabOrderNumber(orderId, explicit)) {
		return explicit;
	}
	if (isValidUuid(orderId)) {
		return `ЗТЛ-${formatShortEntityCode(orderId, 4)}`;
	}
	const rawIdClean = orderId.replace(/^lab-?/i, "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
	return rawIdClean ? `ЗТЛ-${rawIdClean.slice(-4)}` : "ЗТЛ";
}

export function getStatusBadge(status?: string): React.ReactNode {
	switch (status) {
		case "draft":
			return (
				<DenteBadge tone="neutral" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					Черновик
				</DenteBadge>
			);
		case "sent":
		case "sent_to_lab":
		case "scan_sent":
			return (
				<DenteBadge tone="info" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					Отправлен в ЗТЛ
				</DenteBadge>
			);
		case "in_progress":
		case "in_production":
		case "cad_modeling":
		case "model_cad_design":
			return (
				<DenteBadge tone="warning" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					В производстве
				</DenteBadge>
			);
		case "fitting":
		case "fitting_scheduled":
		case "refitting":
		case "try_in":
			return (
				<DenteBadge tone="info" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					На примерке
				</DenteBadge>
			);
		case "ready":
		case "ready_in_clinic":
		case "shipped":
		case "delivered":
		case "received":
		case "in_clinic":
			return (
				<DenteBadge
					tone="neutral"
					className="h-5 px-2.5 text-[11px] font-semibold max-w-full bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]/25"
				>
					Готов в клинике
				</DenteBadge>
			);
		case "completed":
		case "delivered_to_patient":
		case "fitted":
		case "patient_fixation":
		case "installed_completed":
		case "seated":
			return (
				<DenteBadge tone="success" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					Сдано
				</DenteBadge>
			);
		case "warranty_rework":
		case "rejected_remake":
			return (
				<DenteBadge tone="danger" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					Гарантия / Переделка
				</DenteBadge>
			);
		case "cancelled":
			return (
				<DenteBadge tone="danger" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					Аннулирован
				</DenteBadge>
			);
		default:
			return (
				<DenteBadge tone="neutral" className="h-5 px-2.5 text-[11px] font-semibold max-w-full">
					{status || "Черновик"}
				</DenteBadge>
			);
	}
}
