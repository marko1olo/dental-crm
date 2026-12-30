import React from "react";
import {
	Calendar,
	CheckCircle2,
	ChevronRight,
	Clock,
	Copy,
	Edit2,
	ExternalLink,
	Eye,
	FileText,
	Layers,
	Printer,
	Sparkles,
} from "lucide-react";
import {
	formatKopecksToRub,
	formatShortEntityCode,
	mapTo5StageLabStatus,
	CANONICAL_5_CLINICAL_LAB_STATUSES,
	type Canonical5LabStatus,
} from "@dental/shared";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { mapDbStatusToStage, getStageMeta } from "../lab/dentalLabCatalogData";
import { DenteButton } from "../ui";
import type { LabOrder } from "./labOrdersTypes";

export interface LabOrderCardItemProps {
	readonly order: LabOrder;
	readonly onOpenPrintOrder?: ((order: LabOrder) => void) | undefined;
	readonly onOpenEditOrder?: ((order: LabOrder) => void) | undefined;
	readonly onOpenTracking?: ((order: LabOrder) => void) | undefined;
	readonly onCopyPortalLink?: ((token: string) => void) | undefined;
	readonly onStatusTransition?: ((orderId: string, nextStatus: string) => void) | undefined;
}

interface StatusMeta {
	label: string;
	className: string;
	nextStatus?: Canonical5LabStatus | undefined;
	nextActionLabel?: string | undefined;
}

function getStatusMeta(status: string): StatusMeta {
	const s = (status || "").toLowerCase().trim();
	if (s === "cancelled") {
		return {
			label: "Отменен",
			className: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger-soft)]",
		};
	}
	if (s === "draft") {
		return {
			label: "Черновик",
			className: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
			nextStatus: "sent",
			nextActionLabel: "Отправить в ЗТЛ",
		};
	}

	if (
		s === "refitting" ||
		s === "rejected_remake" ||
		s === "rework" ||
		s === "warranty_rework" ||
		s === "correction_remake"
	) {
		return {
			label: "На переделке в ЗТЛ",
			className: "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning-soft)]",
			nextStatus: "ready",
			nextActionLabel: "Поступил из ЗТЛ",
		};
	}

	const canonical5 = mapTo5StageLabStatus(status);
	const stage = mapDbStatusToStage(status);
	const stageMeta = getStageMeta(stage);

	switch (canonical5) {
		case "sent":
			return {
				label: "Отправлен в ЗТЛ",
				className: "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--line)]",
				nextStatus: "in_progress",
				nextActionLabel: "Взять в работу",
			};
		case "in_progress":
			return {
				label: "В работе в ЗТЛ",
				className: "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning-soft)]",
				nextStatus: "fitting",
				nextActionLabel: "На примерку",
			};
		case "fitting":
			return {
				label: "Примерка каркаса / керамики",
				className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]",
				nextStatus: "ready",
				nextActionLabel: "Готов в клинике",
			};
		case "ready":
			return {
				label: "Готов в клинике",
				className: "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary-soft)]",
				nextStatus: "completed",
				nextActionLabel: "Сдать пациенту",
			};
		case "completed":
			return {
				label: "Сдан пациенту",
				className: "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success-soft)]",
			};
		default:
			return {
				label: stageMeta?.labelRu || status,
				className: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
			};
	}
}

export const LabOrderCardItem: React.FC<LabOrderCardItemProps> = ({
	order,
	onOpenPrintOrder,
	onOpenEditOrder,
	onOpenTracking,
	onCopyPortalLink,
	onStatusTransition,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const statusMeta = getStatusMeta(order.status);
	const shortOrderCode = formatShortEntityCode(order.id, 6);
	const orderNum = order.orderNumber || order.gostOrderNumber || (shortOrderCode ? `#${shortOrderCode}` : "ЗТЛ");
	const toothDisplay = order.toothFdi ? `Зуб ${order.toothFdi}` : "Ортопедическая конструкция";
	const dueDateObj = order.dueDate ? new Date(order.dueDate) : null;
	const createdDateObj = order.createdAt ? new Date(order.createdAt) : null;
	const formattedDue = dueDateObj && !Number.isNaN(dueDateObj.getTime())
		? dueDateObj.toLocaleDateString("ru-RU", { timeZone: clinicTimezone })
		: null;
	const formattedCreated = createdDateObj && !Number.isNaN(createdDateObj.getTime())
		? createdDateObj.toLocaleDateString("ru-RU", { timeZone: clinicTimezone })
		: null;
	const priceKop = order.priceKopecks ?? order.amountKopecks;
	const priceDisplay = priceKop != null
		? formatKopecksToRub(priceKop)
		: typeof order.priceRub === "number" && order.priceRub > 0
			? `${order.priceRub.toLocaleString("ru-RU")} ₽`
			: null;

	return (
		<article
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 shadow-xs transition-shadow hover:shadow-sm"
			data-testid={`patient-lab-order-card-${order.id}`}
		>
			{/* Верхняя строка: Номер наряда, статус и дата */}
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-subtle,rgba(0,0,0,0.06))] pb-2.5">
				<div className="flex items-center gap-2 flex-wrap">
					<span className="font-mono text-xs font-bold text-[var(--primary-text)] bg-[var(--primary-soft)] px-2 py-0.5 rounded-md border border-[var(--line)]">
						{orderNum}
					</span>
					<span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${statusMeta.className}`}>
						{statusMeta.label}
					</span>
					{order.isWarranty && (
						<span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[var(--warning-soft)] text-[var(--warning)] border border-[var(--line)]">
							Гарантия
						</span>
					)}
				</div>

				<div className="flex items-center gap-2 text-xs text-[var(--muted)]">
					{formattedDue ? (
						<span className="inline-flex items-center gap-1 font-medium text-[var(--ink)]">
							<Calendar className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							<span>{`Срок: ${formattedDue}`}</span>
						</span>
					) : formattedCreated ? (
						<span className="inline-flex items-center gap-1">
							<Clock className="w-3 h-3 text-[var(--muted)]" />
							<span>{`Создан: ${formattedCreated}`}</span>
						</span>
					) : null}
				</div>
			</div>

			{/* Средний блок: Зубы, материал, цвет VITA и заметки */}
			<div className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
				<div className="space-y-1">
					<div className="flex items-center gap-2 flex-wrap">
						<span className="text-sm font-bold text-[var(--ink)] flex items-center gap-1.5">
							<Layers className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							{toothDisplay}
						</span>
						{order.material && (
							<span className="text-xs text-[var(--muted)]">{`• ${order.material}`}</span>
						)}
					</div>

					<div className="flex items-center gap-2 flex-wrap text-xs text-[var(--muted)]">
						{order.colorVita && (
							<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] font-medium text-[var(--ink)]">
								<Sparkles className="w-3 h-3 text-[var(--warning)]" />
								<span>{`VITA: ${order.colorVita}`}</span>
							</span>
						)}
						{order.doctorName && (
							<span>{`Врач: ${order.doctorName}`}</span>
						)}
						{priceDisplay && (
							<span className="font-semibold text-[var(--ink)] font-mono">
								{priceDisplay}
							</span>
						)}
					</div>

					{order.clinicalNotes && (
						<p className="text-xs text-[var(--muted)] line-clamp-1 italic pt-0.5">
							{order.clinicalNotes}
						</p>
					)}
				</div>

				{/* Быстрый перевод статуса у кресла (Мандат 8e) */}
				{statusMeta.nextStatus && onStatusTransition && (
					<div className="shrink-0 pt-1 sm:pt-0">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => {
								if (statusMeta.nextStatus) {
									onStatusTransition(order.id, statusMeta.nextStatus);
								}
							}}
							className="w-full sm:w-auto px-3 text-xs font-semibold rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--primary-soft)] text-[var(--primary-text)] hover:border-[var(--primary)] gap-1.5 shadow-2xs"
							title={`Перевести статус наряд-заказа: ${statusMeta.nextActionLabel}`}
							leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
							rightIcon={<ChevronRight className="w-3 h-3 opacity-60" />}
						>
							<span>{statusMeta.nextActionLabel}</span>
						</DenteButton>
					</div>
				)}
			</div>

			{/* Нижняя строка действий: Печать, Ссылка технику, Таймлайн, Редактировать */}
			<div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-[var(--line-subtle,rgba(0,0,0,0.06))]">
				<div className="flex items-center gap-1.5 flex-wrap">
					{onOpenPrintOrder && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onOpenPrintOrder(order)}
							className="px-2.5 text-xs font-medium gap-1"
							title="Печать заказа (Бланк ЗТЛ-1)"
							aria-label="Печать заказа (Бланк ЗТЛ-1)"
							leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--muted)]" />}
						>
							<span>Печать заказа</span>
						</DenteButton>
					)}

					{onCopyPortalLink && order.secureToken && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onCopyPortalLink(order.secureToken)}
							className="px-2.5 text-xs font-medium gap-1"
							title="Скопировать ссылку для лаборатории"
							leftIcon={<ExternalLink className="w-3.5 h-3.5 text-[var(--muted)]" />}
						>
							<span className="hidden sm:inline">Ссылка технику</span>
							<span className="sm:hidden">Технику</span>
						</DenteButton>
					)}

					{onOpenTracking && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onOpenTracking(order)}
							className="px-2.5 text-xs font-medium gap-1"
							title="Открыть этапы и таймлайн заказа"
							leftIcon={<Eye className="w-3.5 h-3.5 text-[var(--muted)]" />}
						>
							<span>Этапы</span>
						</DenteButton>
					)}
				</div>

				{onOpenEditOrder && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenEditOrder(order)}
						className="px-2.5 text-xs font-medium gap-1 ml-auto"
						title="Редактировать заказ в лабораторию"
						leftIcon={<Edit2 className="w-3 h-3 text-[var(--muted)]" />}
					>
						<span>Изменить</span>
					</DenteButton>
				)}
			</div>
		</article>
	);
};

export default LabOrderCardItem;
