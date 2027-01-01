/**
 * apps/web/src/components/lab/ordersView/DentalLabRegistryOrderCard.tsx
 *
 * DENTE Dental CRM — Карточка наряда в реестре ЗТЛ:
 * 1 умная контекстная кнопка следующего шага + компактное меню «···».
 */

import React from "react";
import { Box, Check, MoreHorizontal, Phone, Printer } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatCompactMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { DenteButton, DentePopover } from "../../ui/index.js";
import { useAppStore } from "../../../store/appStore.js";
import {
	CANONICAL_LAB_STAGES,
	formatRuDate,
	getMaterialMeta,
	getStageMeta,
	isOrderOverdue,
	type DentalLabOrderEntry,
	type DentalLabStage,
} from "../dentalLabCatalogData.js";

export interface DentalLabRegistryOrderCardProps {
	readonly ord: DentalLabOrderEntry;
	readonly onMarkInClinic: (id: string) => void;
	readonly onCallPatient: (order: DentalLabOrderEntry) => void;
	readonly onPrintOrder: (order: DentalLabOrderEntry) => void;
	readonly onAdvanceStage: (id: string, targetStage?: DentalLabStage) => void;
	readonly onView3DScan?: ((order: DentalLabOrderEntry) => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | number | undefined;
}

interface NextStageAction {
	readonly label: string;
	readonly onTrigger: () => void;
}

function resolveNextStageAction(
	ord: DentalLabOrderEntry,
	onMarkInClinic: (id: string) => void,
	onAdvanceStage: (id: string, targetStage?: DentalLabStage) => void,
): NextStageAction | null {
	if (ord.stage === "seated" || ord.stage === "cancelled") {
		return null;
	}
	if (ord.stage === "in_clinic") {
		return {
			label: "На примерку",
			onTrigger: () => onAdvanceStage(ord.id, "fitting_ready"),
		};
	}
	if (ord.stage === "fitting_ready") {
		return {
			label: "Сдать пациенту",
			onTrigger: () => onAdvanceStage(ord.id, "seated"),
		};
	}
	return {
		label: "Пришло в клинику",
		onTrigger: () => onMarkInClinic(ord.id),
	};
}

export const DentalLabRegistryOrderCard: React.FC<DentalLabRegistryOrderCardProps> = ({
	ord,
	onMarkInClinic,
	onCallPatient,
	onPrintOrder,
	onAdvanceStage,
	onView3DScan,
	clinicTimezone,
	referenceDate,
}) => {
	const clinicLocale = useClinicLocale();
	const moneyOpts = { currencyCode: clinicLocale.currencyCode, locale: clinicLocale.staffUiLocale };
	const zeroLabel = formatCompactMinorDisplayMoney(0n, moneyOpts);
	const storeClinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const effectiveClinicTimezone = clinicTimezone ?? storeClinicTimezone;
	const stageMeta = getStageMeta(ord.stage);
	const matMeta = getMaterialMeta(ord.materialId);
	const overdue = isOrderOverdue(ord, effectiveClinicTimezone, referenceDate);
	const nextAction = resolveNextStageAction(ord, onMarkInClinic, onAdvanceStage);

	const validTeeth = Array.isArray(ord.teeth)
		? ord.teeth.filter((t) => typeof t === "number" && !Number.isNaN(t) && t > 0)
		: [];

	return (
		<article data-testid={`lab-order-card-${ord.id}`} className="dental-lab-order-card">
			<div className="flex items-center justify-between gap-1.5 flex-wrap">
				<div className="flex items-center gap-1.5 min-w-0">
					<span className="text-xs font-bold font-mono px-2 py-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] shrink-0">
						{ord.orderNumber}
					</span>
					{ord.isUrgent && (
						<span className="text-xs font-semibold px-1.5 py-0.5 rounded-md bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/40 shrink-0">
							Срочно
						</span>
					)}
					{(ord.isWarranty || ord.isWarrantyRework) && (
						<span className="text-xs font-semibold px-1.5 py-0.5 rounded-md bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warn-border)] shrink-0">
							{`Гарантия (${zeroLabel})`}
						</span>
					)}
					<span className="text-xs text-[var(--ink-muted)] truncate">{ord.laboratoryName}</span>
				</div>
				<span
					data-testid={`order-stage-badge-${ord.id}`}
					className="text-xs font-semibold px-2.5 py-0.5 rounded-xl border flex items-center gap-1.5 shrink-0"
					style={{
						backgroundColor: stageMeta.bgToken,
						borderColor: stageMeta.borderToken,
						color: stageMeta.textToken,
					}}
				>
					<span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: stageMeta.borderToken }} />
					{stageMeta.labelRu}
				</span>
			</div>

			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
				<div className="min-w-0">
					<strong className="text-[var(--ink)] text-sm block break-words">{ord.patientName}</strong>
					<div className="text-xs text-[var(--ink-muted)] break-words">
						{matMeta.titleRu} • Оттенок: <strong className="text-[var(--ink)]">{ord.shadeCode}</strong>
					</div>
				</div>
				<div className="text-left sm:text-right shrink-0">
					<span className="font-semibold text-xs bg-[var(--teal-soft)] text-[var(--primary-text)] px-2 py-0.5 rounded-lg border border-[var(--primary)]/30">
						Зубы FDI: {validTeeth.length > 0 ? validTeeth.join(", ") : "—"}
					</span>
				</div>
			</div>

			<div className="grid grid-cols-5 gap-1 pt-0.5">
				{CANONICAL_LAB_STAGES.map((st) => (
					<div
						key={st.id}
						title={st.labelRu}
						className={`h-1.5 rounded-full transition-all ${
							st.id === ord.stage
								? "bg-[var(--primary)] ring-1 ring-[var(--primary)]"
								: st.stepNumber <= stageMeta.stepNumber
									? "bg-[var(--primary)]/70"
									: "bg-[var(--line)]"
						}`}
					/>
				))}
			</div>

			<div className="flex items-center justify-between pt-2 border-t border-[var(--line)] flex-wrap gap-2 text-xs">
				<div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
					<span className={overdue ? "font-semibold text-[var(--bad-fg)]" : "text-[var(--ink-muted)]"}>
						Срок: {ord.dueDate ? formatRuDate(ord.dueDate, effectiveClinicTimezone) : "—"} {overdue && "(Просрочен)"}
					</span>
					<span className="text-[var(--ink-muted)] whitespace-nowrap">
						Себестоимость: <strong className="text-[var(--ink)] dente-money">{formatCompactMinorDisplayMoney(ord.labCostKopecks, moneyOpts)}</strong>
					</span>
				</div>

				<div className="flex items-center gap-1.5 shrink-0">
					{nextAction ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid={`order-next-action-btn-${ord.id}`}
							onClick={nextAction.onTrigger}
							leftIcon={<Check className="w-3.5 h-3.5" />}
							className="border-[var(--primary)]/40 text-[var(--primary-text)] font-semibold max-md:min-h-[44px]"
						>
							{nextAction.label}
						</DenteButton>
					) : null}

					<DentePopover
						align="end"
						widthPx={220}
						ariaLabel={`Действия по наряду ${ord.orderNumber ?? ""}`}
						trigger={
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								data-testid={`order-more-menu-btn-${ord.id}`}
								aria-label="Дополнительные действия"
								title="Дополнительные действия"
								leftIcon={<MoreHorizontal className="w-4 h-4" />}
								className="px-2 max-md:min-h-[44px] max-md:min-w-[44px]"
							/>
						}
					>
						{(close) => (
							<div className="space-y-1">
								{onView3DScan && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										fullWidth
										data-testid={`view-3d-scan-btn-${ord.id}`}
										leftIcon={<Box className="w-3.5 h-3.5" />}
										onClick={() => {
											close();
											onView3DScan(ord);
										}}
										className="justify-start max-md:min-h-[44px]"
									>
										3D-скан
									</DenteButton>
								)}
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									data-testid={`print-order-btn-${ord.id}`}
									leftIcon={<Printer className="w-3.5 h-3.5" />}
									onClick={() => {
										close();
										onPrintOrder(ord);
									}}
									className="justify-start max-md:min-h-[44px]"
								>
									Печатный бланк
								</DenteButton>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									data-testid={`call-patient-btn-${ord.id}`}
									leftIcon={<Phone className="w-3.5 h-3.5" />}
									onClick={() => {
										close();
										onCallPatient(ord);
									}}
									className="justify-start max-md:min-h-[44px]"
								>
									Позвонить пациенту
								</DenteButton>
							</div>
						)}
					</DentePopover>
				</div>
			</div>
		</article>
	);
};
