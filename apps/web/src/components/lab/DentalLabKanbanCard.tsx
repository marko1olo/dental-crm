import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../i18n/formatDisplayMoney";
import {
	AlertTriangle,
	Building2,
	Calendar,
	CheckCircle2,
	ChevronRight,
	Clock,
	Eye,
	MoreHorizontal,
	RotateCcw,
	Send,
	Truck,
} from "lucide-react";
import { DenteButton } from "../ui/index.js";
import {
	ORTHOPEDIC_WORK_TYPES,
	type DentalLabWorkflowOrder,
	formatRussianDate,
} from "./dentalLabWorkflowEngine";
import { DentalLabKanbanCardMenu } from "./DentalLabKanbanCardMenu";

export type CanonicalKanbanStageId = "draft" | "sent_to_lab" | "in_progress" | "fitting_scheduled" | "ready_in_clinic" | "installed_completed";

export interface DentalLabKanbanCardProps {
	readonly order: DentalLabWorkflowOrder;
	readonly columnId: CanonicalKanbanStageId;
	readonly isMenuOpen: boolean;
	readonly onToggleMenu: (e: React.MouseEvent) => void;
	readonly onCloseMenu: () => void;
	readonly onInspectOrder: (order: DentalLabWorkflowOrder) => void;
	readonly onAdvanceStage: (order: DentalLabWorkflowOrder) => void;
	readonly onPrintBlank: (order: DentalLabWorkflowOrder) => void;
	readonly onAttachBitePhoto: (order: DentalLabWorkflowOrder) => void;
	readonly onTechnicianComment: (order: DentalLabWorkflowOrder) => void;
	readonly onRepeatFitting: (order: DentalLabWorkflowOrder) => void;
	readonly onRequestWarrantyRework: (order: DentalLabWorkflowOrder) => void;
	readonly onRescheduleAppointment?: ((order: DentalLabWorkflowOrder) => void) | undefined;
	readonly onPartialDelivery?: ((order: DentalLabWorkflowOrder) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export interface FittingUrgencyInfo {
	readonly text: string;
	readonly severity: "critical" | "warning" | "normal";
}

function ymdToUtcDayMs(ymd: string): number {
	const [y = 1970, m = 1, d = 1] = ymd.split("-").map(Number);
	return Date.UTC(y, m - 1, d);
}

function resolveClinicTz(clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

export function getFittingUrgencyInfo(
	order: DentalLabWorkflowOrder,
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): FittingUrgencyInfo | null {
	const rawDate = order.fittingDate || order.scheduledVisitDateIso;
	if (!rawDate) return null;
	const tz = resolveClinicTz(clinicTimezone);
	const rawTrimmed = rawDate.trim();
	let targetYmd: string;
	if (/^\d{4}-\d{2}-\d{2}$/.test(rawTrimmed)) {
		targetYmd = rawTrimmed;
	} else {
		const targetDate = new Date(rawDate);
		if (Number.isNaN(targetDate.getTime())) return null;
		targetYmd = formatDateIsoInTimeZone(targetDate, tz);
	}
	const todayYmd = getClinicTodayYmd(tz, referenceDate);
	const diffDays = Math.round((ymdToUtcDayMs(targetYmd) - ymdToUtcDayMs(todayYmd)) / 86_400_000);
	const dateFormatted = formatRussianDate(rawDate);
	if (diffDays < 0) return { text: `Примерка просрочена • ${dateFormatted}`, severity: "critical" };
	if (diffDays === 0) return { text: `Примерка сегодня • ${dateFormatted}`, severity: "critical" };
	if (diffDays <= 3) return { text: `Примерка через ${diffDays} дн. • ${dateFormatted}`, severity: "warning" };
	return { text: `Примерка через ${diffDays} дн. • ${dateFormatted}`, severity: "normal" };
}

export interface KanbanCardHeaderProps {
	readonly order: DentalLabWorkflowOrder;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function KanbanCardHeader({ order, currencyCode, locale }: KanbanCardHeaderProps) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const zeroPriceLabel = formatMinorDisplayMoney(0n, {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	}).replace(/\u00a0/g, " ");
	const hasDelay = Boolean(order.isDelayedAlert || order.delayAlert?.isDelayedAlert);
	return (
		<>
			<div className="ztl-card-top-row flex items-center justify-between gap-2">
				{hasDelay ? (
					<span className="shrink-0 inline-flex rounded-[6px] bg-[var(--paper)]">
						<span className="ztl-card-order-num">{order.orderNumber}</span>
					</span>
				) : (
					<span className="ztl-card-order-num shrink-0">{order.orderNumber}</span>
				)}
				<span className="ztl-card-teeth-badge shrink-0">
					• Зубы: {order.selectedTeeth?.join(", ") || order.toothFdi || "челюсть"}
				</span>
			</div>

			{order.isWarrantyRework && (
				<div style={{ marginTop: "4px", fontSize: "10.5px", color: "var(--bad-fg)", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}>
					<RotateCcw size={11} />
					<span className="truncate">
						{`Гарантийная переделка (${zeroPriceLabel})${order.originalOrderNumber ? ` • исх. № ${order.originalOrderNumber}` : ""}`}
					</span>
				</div>
			)}

			{order.isPartialDelivery && (
				<div style={{ marginTop: "3px", fontSize: "10.5px", color: "var(--primary-text)", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}>
					<CheckCircle2 size={11} />
					<span className="truncate">
						Частичная поставка: готовы [{order.deliveredTeeth?.join(", ") || order.selectedTeeth?.join(", ") || "—"}]
					</span>
				</div>
			)}

			<h4 className="ztl-card-patient-name min-w-0" title={order.patientName}>
				{order.patientName}
			</h4>

			<p className="ztl-card-doctor min-w-0" title={order.doctorName}>
				{order.doctorName}
			</p>

			<div className="ztl-card-lab-name min-w-0" title={order.labName}>
				<Building2 size={11} className="shrink-0" />
				<span>{order.labName}</span>
			</div>
		</>
	);
}

export interface KanbanCardBodyProps {
	readonly order: DentalLabWorkflowOrder;
	readonly fittingUrgency: FittingUrgencyInfo | null;
	readonly onRescheduleAppointment?: ((order: DentalLabWorkflowOrder) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function KanbanCardBody({ order, fittingUrgency, onRescheduleAppointment, currencyCode, locale }: KanbanCardBodyProps) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const preset = ORTHOPEDIC_WORK_TYPES[order.workTypeId] || ORTHOPEDIC_WORK_TYPES.crown_emax;
	const hasDelayAlert = order.isDelayedAlert || order.delayAlert?.isDelayedAlert;
	const zeroLabel = formatMinorDisplayMoney(0n, moneyOpts).replace(/\u00a0/g, " ");

	return (
		<>
			<div className="ztl-card-work-type min-w-0" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px", marginTop: "3px" }}>
				<span style={{ fontWeight: 600 }}>{preset.shortNameRu}</span>
				<span style={{ display: "inline-flex", background: "var(--paper)", borderRadius: "4px" }}>
					<span style={{ background: "var(--teal-soft)", color: "var(--primary-text)", border: "1px solid var(--teal-border)", padding: "1px 5px", borderRadius: "4px", fontWeight: 700, fontSize: "10.5px" }} data-testid={`ztl-card-shade-${order.id}`}>
						VITA: {order.shadeCode}
					</span>
				</span>
				{order.translucency && (
					<span style={{ background: "var(--paper-soft, #f1f5f9)", color: "var(--ink)", border: "1px solid var(--line, #cbd5e1)", padding: "1px 4px", borderRadius: "4px", fontSize: "10px", fontWeight: 600 }} data-testid={`ztl-card-translucency-${order.id}`}>
						{order.translucency}
					</span>
				)}
			</div>

			{hasDelayAlert && (
				<div style={{ background: "var(--paper)", borderRadius: "8px", marginTop: "5px" }}>
					<div className="ztl-card-delay-alert-box" style={{ background: "var(--warn-bg)", border: "1px solid var(--warn-fg)", borderRadius: "8px", padding: "7px 9px" }} data-testid={`ztl-card-delay-alert-${order.id}`}>
						<div style={{ display: "flex", alignItems: "center", gap: "5px", color: "var(--warn-fg)", fontWeight: 700, fontSize: "11px" }}>
							<RotateCcw size={12} className="shrink-0 text-[var(--warn-fg)]" aria-hidden="true" />
							<span className="truncate">{order.delayAlert?.alertMessageRu || "Лаборатория задерживает заказ"}</span>
						</div>
						{onRescheduleAppointment && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={(e) => { e.stopPropagation(); onRescheduleAppointment(order); }}
								className="ztl-delay-reschedule-btn mt-1 bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line-strong)] text-xs font-semibold max-md:min-h-[44px] md:h-7 px-2.5"
								data-testid={`ztl-delay-reschedule-btn-${order.id}`}
								leftIcon={<Calendar className="w-3 h-3" />}
							>
								Перенести запись
							</DenteButton>
						)}
					</div>
				</div>
			)}

			{fittingUrgency && (
				<div className={`ztl-card-urgency-badge ztl-urgency-${fittingUrgency.severity}`} style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "4px 8px", borderRadius: "6px", fontSize: "10.5px", fontWeight: 700, marginTop: "4px" }} data-testid={`ztl-card-fitting-urgency-${order.id}`}>
					{fittingUrgency.severity === "critical" ? <AlertTriangle size={12} className="shrink-0" /> : <Clock size={12} className="shrink-0" />}
					<span className="truncate">{fittingUrgency.text}</span>
				</div>
			)}

			<div className="ztl-card-dates-row flex items-center justify-between gap-2 flex-wrap">
				<span className="shrink-0">Срок: <strong>{formatRussianDate(order.expectedLabDateIso)}</strong></span>
				<span className="shrink-0">• Примерка: <strong>{order.fittingDate ? formatRussianDate(order.fittingDate) : order.scheduledVisitDateIso ? formatRussianDate(order.scheduledVisitDateIso) : "—"}</strong></span>
			</div>

			<div className="ztl-card-price-row flex items-center justify-between gap-2">
				<span
					style={
						order.isWarrantyRework
							? { color: "var(--ok-fg)", background: "var(--paper)", padding: "1px 6px", borderRadius: "4px", fontWeight: 700 }
							: undefined
					}
					className="shrink-0"
				>
					{order.isWarrantyRework
						? `${zeroLabel} (Гарантия)`
						: formatMajorDisplayMoney(order.financials?.patientPriceTotalRub ?? order.priceRub ?? 0, moneyOpts)}
				</span>
				<span style={{ color: "var(--muted, #64748b)", fontSize: "10.5px" }} className="shrink-0">
					• Себестоимость: {formatMajorDisplayMoney(order.financials?.labCostTotalRub ?? order.totalLabCostRub ?? 0, moneyOpts)}
				</span>
			</div>
		</>
	);
}

export interface KanbanCardActionsProps {
	readonly order: DentalLabWorkflowOrder;
	readonly columnId: CanonicalKanbanStageId;
	readonly isMenuOpen: boolean;
	readonly onToggleMenu: (e: React.MouseEvent) => void;
	readonly onCloseMenu: () => void;
	readonly onInspectOrder: (order: DentalLabWorkflowOrder) => void;
	readonly onAdvanceStage: (order: DentalLabWorkflowOrder) => void;
	readonly onPrintBlank: (order: DentalLabWorkflowOrder) => void;
	readonly onAttachBitePhoto: (order: DentalLabWorkflowOrder) => void;
	readonly onTechnicianComment: (order: DentalLabWorkflowOrder) => void;
	readonly onRepeatFitting: (order: DentalLabWorkflowOrder) => void;
	readonly onRequestWarrantyRework: (order: DentalLabWorkflowOrder) => void;
	readonly onRescheduleAppointment?: ((order: DentalLabWorkflowOrder) => void) | undefined;
	readonly onPartialDelivery?: ((order: DentalLabWorkflowOrder) => void) | undefined;
}

export function KanbanCardActions({
	order, columnId, isMenuOpen, onToggleMenu, onCloseMenu,
	onInspectOrder, onAdvanceStage, onPrintBlank, onAttachBitePhoto,
	onTechnicianComment, onRepeatFitting, onRequestWarrantyRework,
	onRescheduleAppointment, onPartialDelivery,
}: KanbanCardActionsProps) {
	let advanceLabel = "Далее";
	let advanceTitle = "Перевести на следующий этап";
	let AdvanceIcon = ChevronRight;

	if (columnId === "draft") {
		advanceLabel = "Отправить";
		advanceTitle = "Отправить заказ и слепки в лабораторию";
		AdvanceIcon = Send;
	} else if (columnId === "sent_to_lab") {
		advanceLabel = "В работу";
		advanceTitle = "Передать заказ технику в работу";
		AdvanceIcon = Send;
	} else if (columnId === "in_progress") {
		advanceLabel = "На примерку";
		advanceTitle = "Отметить, что работа готова к примерке";
		AdvanceIcon = Calendar;
	} else if (columnId === "fitting_scheduled") {
		advanceLabel = "В клинику";
		advanceTitle = "Работа готова и пришла в клинику";
		AdvanceIcon = Truck;
	} else if (columnId === "ready_in_clinic") {
		advanceLabel = "Зафиксировать";
		advanceTitle = "Отметить, что коронку установили пациенту";
		AdvanceIcon = CheckCircle2;
	} else if (columnId === "installed_completed") {
		advanceLabel = "Сдано";
		advanceTitle = "Работа установлена и сдана пациенту";
		AdvanceIcon = CheckCircle2;
	}

	return (
		<div className="ztl-card-actions-row flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className="ztl-btn-card-action ztl-btn-open min-h-[44px] md:min-h-[30px]"
				onClick={(e) => { e.stopPropagation(); onInspectOrder(order); }}
				title="Открыть карточку заказа"
				data-testid={`ztl-card-open-${order.id}`}
				leftIcon={<Eye className="w-3.5 h-3.5" />}
			>
				Открыть
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				className={`ztl-btn-card-action flex-1 px-1.5 text-[11px] font-semibold min-h-[44px] md:min-h-[30px] ${columnId === "installed_completed" ? "font-bold text-[var(--ok-fg)]" : ""}`}
				onClick={(e) => { e.stopPropagation(); columnId === "installed_completed" ? onInspectOrder(order) : onAdvanceStage(order); }}
				title={advanceTitle}
				data-testid={`ztl-card-status-${order.id}`}
				leftIcon={<AdvanceIcon className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
			>
				{advanceLabel}
			</DenteButton>

			<div className="relative shrink-0">
				<DentalLabKanbanCardMenu
					order={order}
					columnId={columnId}
					isOpen={isMenuOpen}
					onCloseMenu={onCloseMenu}
					onInspectOrder={onInspectOrder}
					onPrintBlank={onPrintBlank}
					onAttachBitePhoto={onAttachBitePhoto}
					onTechnicianComment={onTechnicianComment}
					onRepeatFitting={onRepeatFitting}
					onRequestWarrantyRework={onRequestWarrantyRework}
					onRescheduleAppointment={onRescheduleAppointment}
					onPartialDelivery={onPartialDelivery}
					trigger={
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="icon-button ztl-btn-card-action min-h-[44px] min-w-[44px] md:min-h-[30px] md:min-w-[30px] px-2"
							onClick={(e) => { e.stopPropagation(); onToggleMenu(e); }}
							title="Другие действия"
							aria-label="Другие действия"
							aria-expanded={isMenuOpen}
							data-testid={`ztl-card-menu-btn-${order.id}`}
							leftIcon={<MoreHorizontal className="w-3.5 h-3.5" />}
						/>
					}
				/>
			</div>
		</div>
	);
}

/**
 * Карточка наряда канбан-доски ЗТЛ (Мандат 8b: Sweet Spot монолит 200-280 строк).
 */
export const DentalLabKanbanCard: React.FC<DentalLabKanbanCardProps> = ({
	order, columnId, isMenuOpen, onToggleMenu, onCloseMenu,
	onInspectOrder, onAdvanceStage, onPrintBlank, onAttachBitePhoto,
	onTechnicianComment, onRepeatFitting, onRequestWarrantyRework,
	onRescheduleAppointment, onPartialDelivery, currencyCode, locale,
}) => {
	const hasDelay = order.isDelayedAlert || order.delayAlert?.isDelayedAlert;
	const fittingUrgency = getFittingUrgencyInfo(order);

	return (
		<article
			className={`ztl-order-card ${hasDelay ? "has-delay-alert" : ""}`}
			style={{ contentVisibility: "auto", containIntrinsicSize: "1px 64px", contain: "content", cursor: "grab" }}
			onClick={() => onInspectOrder(order)}
			draggable={true}
			onDragStart={(e) => {
				e.dataTransfer.setData("text/plain", order.id);
				e.dataTransfer.effectAllowed = "move";
			}}
		>
			<KanbanCardHeader order={order} currencyCode={currencyCode} locale={locale} />
			<KanbanCardBody order={order} fittingUrgency={fittingUrgency} onRescheduleAppointment={onRescheduleAppointment} currencyCode={currencyCode} locale={locale} />
			<KanbanCardActions
				order={order} columnId={columnId} isMenuOpen={isMenuOpen} onToggleMenu={onToggleMenu}
				onCloseMenu={onCloseMenu} onInspectOrder={onInspectOrder} onAdvanceStage={onAdvanceStage}
				onPrintBlank={onPrintBlank} onAttachBitePhoto={onAttachBitePhoto} onTechnicianComment={onTechnicianComment}
				onRepeatFitting={onRepeatFitting} onRequestWarrantyRework={onRequestWarrantyRework}
				onRescheduleAppointment={onRescheduleAppointment} onPartialDelivery={onPartialDelivery}
			/>
		</article>
	);
};

export default DentalLabKanbanCard;
