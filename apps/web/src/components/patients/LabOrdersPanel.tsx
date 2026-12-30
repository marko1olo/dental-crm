import React from "react";
import { AlertCircle, FlaskConical, Loader2, Plus, RefreshCw } from "lucide-react";
import { DentalLabOrdersView } from "../lab/DentalLabOrdersView";
import { LabTrackingDrawer } from "../lab/LabTrackingDrawer";
import { useLabOrdersPanelLogic } from "./useLabOrdersPanelLogic";
import { LabOrderCardItem } from "./LabOrderCardItem";
import type { LabOrderFilterKey } from "./labOrdersTypes";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { DenteButton } from "../ui";
import "./LabOrdersPanel.css";

export type { LabOrder } from "./labOrdersTypes";

export interface LabOrdersPanelProps {
	readonly patientId?: string | null | undefined;
}

const FILTER_LABELS: readonly { key: LabOrderFilterKey; label: string }[] = [
	{ key: "all", label: "Все" },
	{ key: "active", label: "В работе" },
	{ key: "fitting", label: "Примерка" },
	{ key: "ready", label: "Готов в клинике" },
	{ key: "completed", label: "Сдан" },
];

/**
 * LabOrdersPanel — Канонический фасад интеграции нарядов ЗТЛ в карточке пациента (Мандаты 8e, 8n, 8am).
 * Обеспечивает:
 * - Ровно 1 Primary CTA кнопку в цвете Teal (#0d9488) «+ Новый наряд в ЗТЛ».
 * - Оформление ортопедических нарядов за 30 секунд у кресла без блокирующих преград.
 * - Прямое монтирование DentalLabOrderModal и LabTrackingDrawer в боевой DOM.
 * - Полную мобильную адаптивность Apple HIG (0px паразитного горизонтального дрифта).
 */
export function LabOrdersPanel({ patientId }: LabOrdersPanelProps): React.JSX.Element | null {
	const { hasDentalLab } = useWorkspaceProfile();
	if (hasDentalLab === false && !isDemoShowcaseMode()) {
		return null;
	}
	const effectivePatientId = patientId ?? undefined;
	if (!effectivePatientId) return <DentalLabOrdersView />;

	return <LabOrdersPanelContent patientId={effectivePatientId} />;
}

function LabOrdersPanelContent({ patientId }: { readonly patientId: string }): React.JSX.Element {
	const logic = useLabOrdersPanelLogic(patientId);
	const portalBasePath = "/#/portal/lab-order/";

	return (
		<div
			className="lab-orders-panel space-y-3.5"
			data-testid="patient-lab-orders-panel"
			data-patient-id={patientId}
			data-portal-path={portalBasePath}
		>
			{/* Верхняя шапка: Заголовок, счетчик и единственная Primary CTA кнопка */}
			<header className="flex flex-wrap items-center justify-between gap-2.5 p-3 sm:p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-soft)] border border-[var(--primary)]/25 flex items-center justify-center shrink-0">
						<FlaskConical className="w-5 h-5 text-[var(--primary-text)]" />
					</div>
					<div className="min-w-0">
						<h2 className="text-sm sm:text-base font-bold text-[var(--ink)] truncate">
							Наряды в лабораторию (ЗТЛ)
						</h2>
						<p className="text-xs text-[var(--muted)] truncate">
							Ортопедические конструкции, примерки и отслеживание статуса
						</p>
					</div>
				</div>

				<div className="flex items-center gap-2 shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void logic.fetchOrders()}
						disabled={logic.loading}
						className="px-2.5 text-xs font-medium rounded-xl text-[var(--muted)] hover:text-[var(--ink)] gap-1"
						title="Обновить список нарядов ЗТЛ"
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${logic.loading ? "animate-spin" : ""}`} />}
					>
						<span className="hidden sm:inline">Обновить</span>
					</DenteButton>

					{/* Мандат 8am: Ровно 1 Primary CTA кнопка в Teal */}
					<DenteButton
						type="button"
						variant="primary"
						onClick={logic.handleOpenCreateOrder}
						className="px-3.5 text-xs font-medium shadow-xs gap-1.5 shrink-0"
						data-testid="lab-order-panel-create-btn"
						leftIcon={<Plus className="w-4 h-4 shrink-0" />}
					>
						<span>+ Новый наряд в ЗТЛ</span>
					</DenteButton>
				</div>
			</header>

			{/* Фильтры по этапам жизненного цикла нарядов ЗТЛ */}
			{logic.orders.length > 0 && (
				<nav
					className="flex items-center gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle,rgba(0,0,0,0.06))] overflow-x-auto scrollbar-none"
					aria-label="Фильтры нарядов ЗТЛ"
				>
					{FILTER_LABELS.map(({ key, label }) => {
						const count = logic.filterCounts[key];
						const isActive = logic.filter === key;
						return (
							<DenteButton
								key={key}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => logic.setFilter(key)}
								data-testid={`lab-filter-${key}`}
								className={`px-3 text-xs font-semibold gap-1.5 whitespace-nowrap shrink-0 ${
									isActive
										? "bg-[var(--paper)] text-[var(--ink)] shadow-xs font-bold border border-[var(--line)]"
										: "text-[var(--muted)] hover:text-[var(--ink)]"
								}`}
							>
								<span>{label}</span>
								<span
									className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
										isActive
											? "bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold"
											: "bg-[var(--paper)] text-[var(--muted)]"
									}`}
								>
									{count}
								</span>
							</DenteButton>
						);
					})}
				</nav>
			)}

			{/* Состояния: Ошибка, Загрузка, Пустой список или Карточки нарядов */}
			{logic.error && (
				<div
					className="p-3.5 rounded-2xl border border-[var(--danger-line)] bg-[var(--danger-soft)] text-[var(--danger-ink)] text-xs flex items-center justify-between gap-2"
					role="alert"
				>
					<div className="flex items-center gap-2">
						<AlertCircle className="w-4 h-4 text-[var(--danger)] shrink-0" />
						<span>{logic.error}</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void logic.fetchOrders()}
						className="px-2.5 text-[var(--danger-ink)] border-[var(--danger-line)] font-medium hover:bg-[var(--danger-soft)] shrink-0"
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{logic.loading && logic.orders.length === 0 ? (
				<div className="p-8 text-center bg-[var(--paper-soft)] rounded-2xl border border-[var(--line)] flex flex-col items-center justify-center gap-2">
					<Loader2 className="w-6 h-6 animate-spin text-[var(--primary-text)]" />
					<span className="text-xs text-[var(--muted)]">Загрузка нарядов лаборатории...</span>
				</div>
			) : logic.orders.length === 0 ? (
				<div
					className="p-8 text-center bg-[var(--paper-soft)] rounded-2xl border border-dashed border-[var(--line)] flex flex-col items-center gap-3 my-2"
					data-testid="lab-orders-empty-state"
				>
					<div className="w-14 h-14 rounded-2xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center shadow-2xs">
						<FlaskConical className="w-7 h-7 text-[var(--primary-text)]" />
					</div>
					<div className="space-y-1">
						<h3 className="font-bold text-sm text-[var(--ink)]">Нет оформленных заказов в лабораторию</h3>
						<p className="text-xs text-[var(--muted)] max-w-md">
							Оформите заказ на изготовление коронок, мостовидных протезов или вкладок для этого пациента.
						</p>
					</div>
					<DenteButton
						type="button"
						variant="primary"
						onClick={logic.handleOpenCreateOrder}
						className="px-4 gap-1.5 text-xs font-medium shadow-xs"
						data-testid="lab-order-panel-create-empty-btn"
						leftIcon={<Plus className="w-4 h-4" />}
					>
						<span>+ Заказ в лабораторию</span>
					</DenteButton>
				</div>
			) : logic.filteredOrders.length === 0 ? (
				<div className="p-6 text-center bg-[var(--paper-soft)] rounded-2xl border border-[var(--line)] text-xs text-[var(--muted)]">
					Нет нарядов ЗТЛ с выбранным фильтром.
				</div>
			) : (
				<div className="lab-orders-list space-y-2.5" data-testid="lab-orders-active-list">
					{logic.filteredOrders.map((order) => (
						<LabOrderCardItem
							key={order.id}
							order={order}
							onOpenPrintOrder={() => logic.handleOpenPrintOrder(order)}
							onOpenEditOrder={() => logic.handleOpenEditOrder(order)}
							onOpenTracking={() => logic.handleOpenTrackingDrawer(order)}
							onCopyPortalLink={() => logic.copyPortalLink(order.secureToken)}
							onStatusTransition={logic.handleStatusTransition}
						/>
					))}
				</div>
			)}

			{/* Живое монтирование шторки отслеживания этапов ЗТЛ */}
			{logic.isTrackingDrawerOpen && logic.selectedOrderForTracking && (
				<LabTrackingDrawer
					isOpen={logic.isTrackingDrawerOpen}
					onClose={() => {
						logic.setIsTrackingDrawerOpen(false);
						logic.setSelectedOrderForTracking(null);
					}}
					order={logic.selectedOrderForTracking}
					onStageUpdate={async (orderId, newStage) => {
						logic.handleStatusTransition(orderId, newStage);
					}}
					onFittingDateUpdate={logic.handleFittingDateUpdate}
				/>
			)}
		</div>
	);
}

export default LabOrdersPanel;
