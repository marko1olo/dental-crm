import React from "react";
import { CheckCircle2, ShieldCheck, RotateCcw, Send, ExternalLink, FileText } from "lucide-react";
import type { OrthopedicsChairsideFooterBarProps } from "./orthopedicsBannerTypes.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteInput } from "../../ui/DenteInput.js";

export function OrthopedicsChairsideFooterBar({
	overrideActive,
	overrideReason,
	onToggleOverride,
	onChangeOverrideReason,
	isWarrantyRework,
	onToggleWarrantyRework,
	warrantyLiabilityType,
	onSelectWarrantyLiability,
	labOrderSentNumber,
	isLabOrderSending,
	onImmediateSendToLab,
	onOpenLabOrder,
	onOpenPassportA4,
}: OrthopedicsChairsideFooterBarProps) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[var(--line)]">
			<div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					multiline
					onClick={onToggleOverride}
					leftIcon={<ShieldCheck size={15} />}
					className={`max-w-full min-h-[44px] sm:h-9 px-3.5 rounded-lg text-xs font-bold text-left ${
						overrideActive ? "text-[var(--primary-text)] border-[var(--teal-border)] bg-[var(--teal-surface)] shadow-xs" : ""
					}`}
					data-testid="doctor-clinical-override-toggle"
					title="Клинический оверрайд врача при авансе < 50% без задержек и согласований"
				>
					{overrideActive ? "Оверрайд врача: АКТИВЕН" : "Клинический оверрайд (Аванс < 50%)"}
				</DenteButton>
				{overrideActive && (
					<DenteInput
						type="text"
						containerClassName="flex-1 min-w-0"
						value={overrideReason}
						onChange={(e) => onChangeOverrideReason(e.target.value)}
						placeholder="Причина оверрайда"
						aria-label="Причина клинического оверрайда"
						className="min-h-[44px] sm:h-9 flex-1 px-2.5 text-xs rounded-lg border border-[var(--teal-border)] bg-[var(--paper-subtle)] text-[var(--ink)] focus:outline-none"
					/>
				)}
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onToggleWarrantyRework}
					leftIcon={<RotateCcw size={14} className={isWarrantyRework ? "text-[var(--danger)]" : "text-[var(--ink-muted)]"} />}
					className={`min-h-[44px] sm:h-9 px-2.5 rounded-lg text-xs font-bold ${
						isWarrantyRework ? "bg-[var(--danger)]/10 border-[var(--danger)] text-[var(--danger)] ring-1 ring-[var(--danger)] shadow-2xs" : "secondary-button"
					}`}
					data-testid="chairside-warranty-rework-toggle"
					title="Повторное изготовление по гарантии: пациент 0 ₽"
				>
					{isWarrantyRework ? "Гарантия: 0 ₽ с пациента" : "Гарантийная замена (0 ₽)"}
				</DenteButton>
				{isWarrantyRework && (
					<div className="flex items-center rounded-lg border border-[var(--danger)]/30 overflow-hidden text-xs">
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => onSelectWarrantyLiability("clinic_warranty")} className={`min-h-[44px] sm:h-9 px-2 rounded-none font-bold border-0 ${warrantyLiabilityType === "clinic_warranty" ? "bg-[var(--danger)]/10 text-[var(--danger)]" : ""}`} data-testid="chairside-liability-clinic">
							Гарантия клиники
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => onSelectWarrantyLiability("lab_defect")} className={`min-h-[44px] sm:h-9 px-2 rounded-none font-bold border-0 border-l border-[var(--danger)]/30 ${warrantyLiabilityType === "lab_defect" ? "bg-[var(--danger)]/10 text-[var(--danger)]" : ""}`} data-testid="chairside-liability-lab">
							Брак ЗТЛ (0 ₽)
						</DenteButton>
					</div>
				)}
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				{labOrderSentNumber && (
					<span className="text-[11px] font-mono text-[var(--primary-text)] font-bold px-2 py-0.5 rounded bg-[var(--teal-surface)] border border-[var(--teal-border)] inline-flex items-center gap-1">
						<CheckCircle2 size={12} className="shrink-0" />
						<span>Отправлен {labOrderSentNumber}</span>
					</span>
				)}
				{onOpenPassportA4 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenPassportA4}
						leftIcon={<FileText size={14} className="text-[var(--primary-text)] shrink-0" />}
						className="secondary-button min-h-[44px] sm:h-9 px-3 text-xs font-bold"
						data-testid="open-orthopedic-passport-btn"
						title="Сформировать Паспорт ортопедической конструкции и Гарантийный талон (А4)"
					>
						Паспорт (А4)
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onImmediateSendToLab}
					leftIcon={<Send size={14} />}
					className="primary-button min-h-[44px] sm:h-9 px-4 rounded-lg text-xs font-extrabold shadow-xs"
					data-testid="direct-send-lab-order-btn"
					title="Отправить заказ-наряд в зуботехническую лабораторию"
				>
					{isLabOrderSending ? "Отправка в ЗТЛ" : "Отправить в лабораторию"}
				</DenteButton>
				{onOpenLabOrder && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onOpenLabOrder}
						rightIcon={<ExternalLink size={14} />}
						className="secondary-button px-3 text-xs font-bold text-[var(--primary-text)]"
						data-testid="open-lab-order-constructor-btn"
						title="Открыть конструктор заказ-нарядов"
					>
						Наряд ЗТЛ
					</DenteButton>
				)}
			</div>
		</div>
	);
}
