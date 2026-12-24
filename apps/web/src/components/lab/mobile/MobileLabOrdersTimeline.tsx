import React, { useMemo, useState } from "react";
import { FlaskConical, Plus, RefreshCw } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui/index.js";
import type { DentalLabOrderData } from "../labMath";
import { LabSettlementActsPanel } from "../LabSettlementActsPanel";
import { LabPartnersAndTokensPanel } from "../LabPartnersAndTokensPanel";
import { MobileLabOrderStatusSheet } from "./MobileLabOrderStatusSheet";
import { MobileLabTimelineHeader } from "./MobileLabTimelineHeader";
import { MobileLabOrderCard } from "./MobileLabOrderCard";
if (typeof document !== "undefined") { void import("./mobileLabOrders.css"); }

export { getOrderStageIndex, formatMobileDeadlineAndTimer, MOBILE_LAB_STAGES } from "./mobileLabTimelineHelpers";

export interface MobileLabOrdersTimelineProps {
	readonly orders: DentalLabOrderData[];
	readonly isLoading: boolean;
	readonly error: string | null;
	readonly onRefresh: () => void;
	readonly onOpenNewOrder: () => void;
	readonly onOpenTrackerModal: () => void;
	readonly onOpenTracking?: ((order: DentalLabOrderData) => void) | undefined;
	readonly onStatusChange: (orderId: string, newStatus: string) => void;
	readonly onPrintOrder: (order: DentalLabOrderData) => void;
	readonly onTechnicianComment: (order: DentalLabOrderData) => void;
	readonly onAttachScan: (order: DentalLabOrderData) => void;
	readonly onReclamation: (order: DentalLabOrderData) => void;
	readonly copyPortalLink: (token?: string) => void;
}

export const MobileLabOrdersTimeline: React.FC<MobileLabOrdersTimelineProps> = React.memo(
	function MobileLabOrdersTimeline({
		orders, isLoading, error, onRefresh, onOpenNewOrder, onOpenTrackerModal, onOpenTracking,
		onStatusChange, onPrintOrder, onTechnicianComment, onAttachScan, onReclamation, copyPortalLink,
	}) {
		const [searchQuery, setSearchQuery] = useState("");
		const [statusFilter, setStatusFilter] = useState<string>("all");
		const [mobileSection, setMobileSection] = useState<"orders" | "settlements" | "partners">("orders");
		const [selectedOrderForSheet, setSelectedOrderForSheet] = useState<DentalLabOrderData | null>(null);

		const filterTabs = useMemo(() => {
			const fittingCount = orders.filter((o) => ["fitting", "fitting_scheduled", "refitting", "ceramic_layering", "try_in"].includes((o.status || "").toLowerCase())).length;
			const baseTabs = [
				{ id: "all", label: "Все", count: orders.length },
				{ id: "in_progress", label: "В работе", count: orders.filter((o) => ["sent", "sent_to_lab", "impression_scan", "draft", "in_progress", "framework_fitting", "cad_modeling", "milling_casting", "milling_framework"].includes((o.status || "").toLowerCase())).length },
				...(fittingCount > 0 ? [{ id: "fitting", label: "Примерка", count: fittingCount }] : []),
				{ id: "ready", label: "В клинике", count: orders.filter((o) => ["ready", "ready_in_clinic", "in_clinic", "shipped", "delivered", "received"].includes((o.status || "").toLowerCase())).length },
				{ id: "completed", label: "Сдано", count: orders.filter((o) => ["completed", "patient_fixation", "delivered_completed", "delivered_to_patient", "installed_completed", "fitted", "seated", "installed"].includes((o.status || "").toLowerCase())).length },
			];
			return baseTabs;
		}, [orders]);

		const filteredOrders = useMemo(() => {
			return orders.filter((o) => {
				const status = (o.status || "").toLowerCase();
				if (statusFilter === "in_progress" && !["sent", "sent_to_lab", "impression_scan", "draft", "in_progress", "framework_fitting", "cad_modeling", "milling_casting", "milling_framework"].includes(status)) return false;
				if (statusFilter === "fitting" && !["fitting", "fitting_scheduled", "refitting", "ceramic_layering", "try_in"].includes(status)) return false;
				if (statusFilter === "ready" && !["ready", "ready_in_clinic", "in_clinic", "shipped", "delivered", "received"].includes(status)) return false;
				if (statusFilter === "completed" && !["completed", "patient_fixation", "delivered_completed", "delivered_to_patient", "installed_completed", "fitted", "seated", "installed"].includes(status)) return false;
				if (searchQuery.trim()) {
					const q = searchQuery.toLowerCase();
					const pat = (o.patientName || "").toLowerCase();
					const doc = (o.doctorName || "").toLowerCase();
					const tooth = (o.toothFdi || "").toLowerCase();
					const mat = (o.material || "").toLowerCase();
					const num = String(o.orderNumber || o.id || "").toLowerCase();
					return pat.includes(q) || doc.includes(q) || tooth.includes(q) || mat.includes(q) || num.includes(q);
				}
				return true;
			});
		}, [orders, statusFilter, searchQuery]);

		return (
			<div className="mobile-lab-container" data-testid="mobile-lab-orders-timeline-view">
				<MobileLabTimelineHeader
					searchQuery={searchQuery} setSearchQuery={setSearchQuery}
					statusFilter={statusFilter} setStatusFilter={setStatusFilter}
					filterTabs={filterTabs} isLoading={isLoading} onRefresh={onRefresh}
					onOpenTrackerModal={onOpenTrackerModal}
					showOrdersControls={mobileSection === "orders"}
				/>

				<div className="px-3 pt-2">
					<DenteSegmented
						size="sm"
						ariaLabel="Раздел лаборатории"
						value={mobileSection}
						onChange={setMobileSection}
						options={[
							{ value: "orders", label: "Наряды", testId: "mobile-lab-tab-orders" },
							{ value: "settlements", label: "Сверка ЗТЛ", testId: "mobile-lab-tab-settlements" },
							{ value: "partners", label: "Партнёры", testId: "mobile-lab-tab-partners" },
						]}
					/>
				</div>

				<div className="mobile-lab-timeline">
					{mobileSection === "settlements" ? (
						<div className="pt-2 pb-4">
							<LabSettlementActsPanel />
						</div>
					) : mobileSection === "partners" ? (
						<div className="pt-2 pb-4">
							<LabPartnersAndTokensPanel />
						</div>
					) : isLoading && orders.length === 0 ? (
						<div className="p-12 text-center text-[var(--muted)] flex items-center justify-center gap-2">
							<RefreshCw size={18} className="animate-spin text-teal-600" />
							<span>Загрузка нарядов...</span>
						</div>
					) : error && orders.length === 0 ? (
						<div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">{error}</div>
					) : filteredOrders.length === 0 ? (
						<div className="py-10 px-6 text-center rounded-2xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)] text-[var(--muted)] text-xs space-y-2 mt-2">
							<FlaskConical size={32} className="mx-auto text-[var(--primary)]" />
							<div className="font-bold text-sm text-[var(--ink)]">Нет активных заказов в лабораторию</div>
							<div className="text-xs">Оформите новый наряд для передачи в зуботехническую лабораторию</div>
						</div>
					) : (
						filteredOrders.map((order) => (
							<MobileLabOrderCard key={order.id} order={order} onSelect={setSelectedOrderForSheet} />
						))
					)}
				</div>

				{mobileSection === "orders" && (
					<div className="mobile-lab-thumb-bar">
						<DenteButton
							type="button"
							variant="primary"
							size="lg"
							fullWidth
							onClick={onOpenNewOrder}
							className="mobile-lab-primary-cta"
							data-testid="mobile-lab-add-order-btn"
							leftIcon={<Plus className="w-4 h-4" />}
						>
							Новый наряд
						</DenteButton>
					</div>
				)}

				<MobileLabOrderStatusSheet
					isOpen={Boolean(selectedOrderForSheet)}
					onClose={() => setSelectedOrderForSheet(null)}
					order={selectedOrderForSheet}
					onStatusChange={onStatusChange}
					onPrintOrder={onPrintOrder}
					onTechnicianComment={onTechnicianComment}
					onAttachScan={onAttachScan}
					onReclamation={onReclamation}
					copyPortalLink={copyPortalLink}
					onOpenTracking={onOpenTracking}
				/>
			</div>
		);
	},
);
