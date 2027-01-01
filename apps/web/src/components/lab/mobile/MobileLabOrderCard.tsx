import React from "react";
import { sanitizeTelHref } from "@dental/shared";
import { AlertTriangle, Check, ChevronRight, Clock, Phone } from "lucide-react";
import type { DentalLabOrderData } from "../labMath";
import { formatLabConstructionTitle } from "../../../pages/LabOrdersPage";
import { SHADE_SWATCH_MAP } from "../labMath";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatCompactMinorDisplayMoney,
	formatMajorDisplayMoney,
} from "../../../i18n/formatDisplayMoney";
import { formatLabOrderDisplayNumber } from "../ordersView/constants";
import { formatMobileDeadlineAndTimer, getOrderStageIndex, MOBILE_LAB_STAGES } from "./mobileLabTimelineHelpers";

export interface MobileLabOrderCardProps {
	readonly order: DentalLabOrderData;
	readonly onSelect: (order: DentalLabOrderData) => void;
}

export function MobileLabOrderCard({ order, onSelect }: MobileLabOrderCardProps): React.JSX.Element {
	const clinicLocale = useClinicLocale();
	const moneyOpts = {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatCompactMinorDisplayMoney(0n, moneyOpts);
	const orderNum = formatLabOrderDisplayNumber(order);
	const toothList = order.toothFdi
		? order.toothFdi.split(/[,\s;]+/).map((s) => s.trim()).filter(Boolean)
		: order.selectedTeeth?.map(String).filter(Boolean) ??
			(order.teeth?.map(String).filter(Boolean) ?? []);
	const toothDisplay =
		toothList.length > 1
			? `Зубы ${toothList.join(", ")}`
			: toothList.length === 1
				? `Зуб ${toothList[0]}`
				: "Челюсть";
	const constructionDisplay = formatLabConstructionTitle(order.constructionType, order.material ?? undefined);
	const swatchBg = SHADE_SWATCH_MAP[order.colorVita?.toUpperCase() ?? ""]?.bg || "#f4eedb";
	const labName = order.labName?.trim() || "";
	const techName = order.technicianName?.trim() || "";
	const labPhone = order.labPhone?.trim() || "";
	const labTelHref = sanitizeTelHref(labPhone);
	const hasContactRow = Boolean(labName || techName || labTelHref);
	const stageIdx = getOrderStageIndex(order);
	const deadline = formatMobileDeadlineAndTimer(order);
	const isWarranty = Boolean(order.isWarrantyRework || order.status === "refitting" || order.priceRub === 0);

	const statusBadge = (() => {
		const st = (order.status || "").toLowerCase();
		if (["ready", "ready_in_clinic", "in_clinic", "shipped", "delivered", "received"].includes(st)) {
			return { label: "Готово в клинике", className: "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]" };
		}
		if (["fitting", "fitting_scheduled", "refitting", "try_in"].includes(st)) {
			return { label: "Примерка", className: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border-[var(--warning-line)]" };
		}
		if (["completed", "delivered_to_patient", "fitted", "patient_fixation", "installed_completed", "seated", "installed"].includes(st)) {
			return { label: "Сдано", className: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)]" };
		}
		return { label: "В работе", className: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--primary)]/30" };
	})();

	const isReadyStatus = ["ready", "ready_in_clinic", "in_clinic", "shipped", "delivered", "received"].includes((order.status || "").toLowerCase());
	const isCompletedStatus = ["completed", "delivered_to_patient", "fitted", "patient_fixation", "installed_completed", "seated", "installed"].includes((order.status || "").toLowerCase());
	const progressFillPct = isCompletedStatus || isReadyStatus ? 100 : (stageIdx / 3) * 100;

	return (
		<article className="mobile-lab-card" onClick={() => onSelect(order)} data-testid={`mobile-lab-order-card-${order.id}`}>
			<div className="mobile-lab-card-header">
				<div className="mobile-lab-patient-block">
					<div className="mobile-lab-patient-name" title={order.patientName?.trim() || undefined}>{order.patientName?.trim() || "—"}</div>
					<div className="flex items-center gap-1.5 flex-wrap">
						<span className="mobile-lab-order-id">{orderNum}</span>
						<span
							className={`px-2 py-0.5 rounded-full text-xs font-extrabold border ${statusBadge.className}`}
							data-testid={`mobile-lab-status-badge-${order.id}`}
						>
							{statusBadge.label}
						</span>
						{order.colorVita ? (
							<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-xs font-bold">
								<span className="w-2 h-2 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: swatchBg }} />
								<span>{order.colorVita}</span>
							</span>
						) : null}
					</div>
				</div>
				<div className="mobile-lab-fdi-chip">
					<span className="font-bold whitespace-nowrap shrink-0">{toothDisplay}</span>
					<span className="mobile-lab-fdi-construction min-w-0 break-words">{constructionDisplay}</span>
				</div>
			</div>

			{hasContactRow ? (
				<div className="mobile-lab-contact-row">
					{labTelHref ? (
						<a href={labTelHref} onClick={(e) => e.stopPropagation()} className="mobile-lab-call-btn" title={`Позвонить технику: ${labPhone}`} data-testid={`mobile-lab-call-btn-${order.id}`}>
							<Phone size={17} />
						</a>
					) : null}
					<div className="mobile-lab-info-block">
						{labName ? <div className="mobile-lab-name-text">{labName}</div> : null}
						{techName ? <div className="mobile-lab-tech-text">{techName}</div> : null}
					</div>
				</div>
			) : null}

			<div className="mobile-lab-progress-track">
				<div className="mobile-lab-stage-connector">
					<div className="mobile-lab-stage-connector-fill" style={{ width: `${progressFillPct}%` }} />
				</div>
				{MOBILE_LAB_STAGES.map((st, idx) => {
					const isDone = isCompletedStatus ? idx <= 3 : isReadyStatus ? idx <= 2 : idx < stageIdx;
					const isCurrent = isCompletedStatus ? false : isReadyStatus ? idx === 3 : idx === stageIdx;
					return (
						<div key={st.id} className={`mobile-lab-stage-item ${isDone ? "is-done" : ""} ${isCurrent ? "is-current" : ""}`}>
							<div className="mobile-lab-stage-circle">
								{isDone ? <Check size={12} strokeWidth={3} /> : isCurrent ? <span className="w-2 h-2 rounded-full bg-[var(--primary)]" /> : <span>{idx + 1}</span>}
							</div>
							<span className="mobile-lab-stage-label">{st.label}</span>
						</div>
					);
				})}
			</div>

			<div className="mobile-lab-footer-row">
				<div className={`mobile-lab-deadline-badge ${deadline.isUrgent ? "is-urgent" : deadline.isReady ? "is-ready" : ""}`}>
					{deadline.isUrgent ? <AlertTriangle size={13} className="shrink-0 text-[var(--bad-fg)]" /> : <Clock size={13} className="shrink-0 text-[var(--primary-text)]" />}
					<span>{deadline.text}</span>
				</div>
				<div className="dente-money flex items-center gap-1.5 font-sans tabular-nums font-bold text-xs">
					{isWarranty ? <span className="text-[var(--ok-fg)]">{`${zeroLabel} (Гарантия)`}</span> : order.priceRub != null ? <span className="text-[var(--ink)]">{formatMajorDisplayMoney(Number(order.priceRub), moneyOpts)}</span> : <span className="text-[var(--muted)]">—</span>}
					<ChevronRight size={15} className="text-[var(--muted)] shrink-0" />
				</div>
			</div>
		</article>
	);
}
