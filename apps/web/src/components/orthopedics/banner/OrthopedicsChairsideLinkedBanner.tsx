import React from "react";
import { CheckCircle2, Check, FileText } from "lucide-react";
import type { OrthopedicsChairsideLabOrderBannerProps } from "./orthopedicsBannerTypes.js";
import { DenteButton } from "../../ui/DenteButton.js";

export function OrthopedicsChairsideLabOrderBanner({
	readinessHeadline,
	orderNumber,
	technicianName,
	selectedMaterial,
	selectedShade,
	warrantyPassport,
	fittingConfirmed,
	onConfirmFitting,
	onOpenPassportA4,
}: OrthopedicsChairsideLabOrderBannerProps) {
	return (
		<div
			data-testid="ortho-chairside-linked-lab-order-banner"
			className="mb-2.5 p-2.5 sm:p-3 rounded-xl border border-[var(--teal-border)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-2.5"
		>
			<div className="min-w-0 flex-1 space-y-1">
				<div className="flex items-center gap-2 flex-wrap">
					<CheckCircle2 size={16} className="text-[var(--primary-text)] shrink-0" />
					<span data-testid="ortho-chairside-readiness-headline" className="text-xs font-bold text-[var(--ink)]">
						{readinessHeadline}
					</span>
					<span className="px-1.5 py-0.5 rounded bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)] text-[10px] font-bold">
						Примерка / фиксация
					</span>
				</div>
				<div
					data-testid="ortho-chairside-bound-attributes"
					className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-medium text-[var(--ink-muted)]"
				>
					<span>
						Наряд: <strong className="font-mono text-[var(--ink)]">{orderNumber}</strong>
					</span>
					<span>
						Техник: <strong className="text-[var(--ink)]">{technicianName}</strong>
					</span>
					<span>
						Материал: <strong className="text-[var(--ink)]">{selectedMaterial} ({selectedShade})</strong>
					</span>
					<span>
						Гарантийный паспорт: <strong className="font-mono text-[var(--ink)]">{warrantyPassport}</strong>
					</span>
				</div>
			</div>
			<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
				{onOpenPassportA4 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="banner-orthopedic-passport-btn"
						onClick={onOpenPassportA4}
						leftIcon={<FileText size={14} className="text-[var(--primary-text)] shrink-0" />}
						className="secondary-button min-h-[44px] sm:h-9 px-3 text-xs font-bold"
						title="Сформировать Паспорт ортопедической конструкции и Гарантийный талон (А4)"
					>
						Паспорт (А4)
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="ortho-chairside-confirm-fitting-btn"
					onClick={onConfirmFitting}
					leftIcon={<Check size={15} />}
					className={`min-h-[44px] sm:h-9 px-3.5 rounded-lg text-xs font-medium shadow-xs ${
						fittingConfirmed
							? "bg-[var(--paper-soft)] text-[var(--primary-text)] border-[var(--teal-border)]"
							: "bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					}`}
				>
					{fittingConfirmed ? (
						<>
							<span className="hidden sm:inline">Примерка и фиксация подтверждены</span>
							<span className="sm:hidden">Фиксация</span>
						</>
					) : (
						<>
							<span className="hidden sm:inline">Подтвердить примерку / фиксацию</span>
							<span className="sm:hidden">Примерка / фиксация</span>
						</>
					)}
				</DenteButton>
			</div>
		</div>
	);
}
