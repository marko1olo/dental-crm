import React from "react";
import { FileText, Printer, Truck } from "lucide-react";
import { formatShortEntityCode, sanitizeSignatureSvg } from "@dental/shared";
import { DenteButton } from "../../ui/index.js";
import type { LabOrderData } from "./guestPortalTypes.js";
import { getLabPortalStatusLabel } from "./guestPortalTypes.js";
import { formatGostOrderNumber, generateBarcodeSvg, generateQrCodeSvg } from "../labMath.js";
import { MATERIAL_LABELS } from "../guestLabPortalHelpers.js";
import { formatRuDate } from "../orderEngine/labDateUtils.js";
import { useAppStore } from "../../../store/appStore.js";

export interface GuestLabPortalCourierWaybillProps {
	readonly order: LabOrderData;
	readonly showWaybill: boolean;
	readonly onToggleWaybill: () => void;
	readonly clinicTimezone?: string | null | undefined;
}

export function GuestLabPortalCourierWaybill({
	order,
	showWaybill,
	onToggleWaybill,
	clinicTimezone,
}: GuestLabPortalCourierWaybillProps): React.JSX.Element {
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const effectiveTimezone = clinicTimezone ?? order.clinicTimezone ?? storeClinicTimezone;
	const statusLabel = getLabPortalStatusLabel(order.status);
	const orderNumberDisplay = formatGostOrderNumber(order.id);
	const materialDisplay = order.material ? (MATERIAL_LABELS[order.material] ?? order.material) : "—";
	const dueDateDisplay = order.dueDate ? formatRuDate(order.dueDate, effectiveTimezone) : "По согласованию";
	const createdDisplay = order.createdAt ? formatRuDate(order.createdAt, effectiveTimezone) : "—";

	return (
		<>
			<div className="mb-4 flex justify-between items-center flex-wrap gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					data-testid="toggle-courier-waybill-btn"
					onClick={onToggleWaybill}
					className={showWaybill ? "border-[var(--primary)] text-[var(--primary-text)] bg-[var(--paper-soft)]" : ""}
					leftIcon={<FileText className="w-4 h-4" />}
				>
					{showWaybill ? "Скрыть накладную курьера" : "Накладная курьеру (QR и штрихкод)"}
				</DenteButton>

				{showWaybill && (
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						data-testid="courier-waybill-print-btn"
						onClick={() => window.print()}
						leftIcon={<Printer className="w-4 h-4" />}
					>
						Распечатать накладную
					</DenteButton>
				)}
			</div>

			{showWaybill && (
				<div data-testid="courier-waybill-card" className="border-2 border-dashed border-[var(--primary)]/50 rounded-2xl p-5 bg-[var(--paper)] mb-4 text-left shadow-xs">
					<div className="flex justify-between items-start mb-4 border-b border-[var(--line)] pb-3 flex-wrap gap-2.5">
						<div>
							<div className="flex items-center gap-1.5 text-[var(--primary-text)] font-bold text-xs">
								<Truck size={16} /><span>Курьерская накладная передачи в клинику</span>
							</div>
							<h4 className="m-0 mt-1 text-lg font-bold text-[var(--ink)] tracking-tight">{orderNumberDisplay}</h4>
							<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
								{order.orderNumber ? `Наряд ${order.orderNumber}` : `Заказ № ${formatShortEntityCode(order.id, 8)}`} · Пациент: <strong className="text-[var(--ink)]">{order.patientInitials || order.patientFullName || "Пациент не указан"}</strong>
							</p>
						</div>
						<span className="px-2.5 py-1 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--primary-text)] font-bold text-[11px]">
							{statusLabel}
						</span>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center mb-4">
						<div className="flex flex-col gap-1.5">
							<div className="text-xs text-[var(--ink-muted)]">Штрихкод для сканера регистратуры (Code 128):</div>
							<div data-testid="courier-waybill-barcode" className="guest-portal-code-plate" dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(generateBarcodeSvg(orderNumberDisplay)) }} />
						</div>
						<div className="flex flex-col gap-1.5 items-start">
							<div className="text-xs text-[var(--ink-muted)]">QR-код для отметки курьера и приёмки:</div>
							<div data-testid="courier-waybill-qr" className="guest-portal-code-plate" dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(generateQrCodeSvg(`DENTE-ZTL-ORDER:${order.id}:${order.patientFullName || ""}:${order.toothFdi || ""}`)) }} />
						</div>
					</div>

					<div className="text-xs text-[var(--ink-muted)] border-t border-[var(--line)] pt-2.5 flex justify-between flex-wrap gap-2">
						<div>Зуб: <strong className="text-[var(--ink)]">{order.toothFdi || "—"}</strong> · Материал: <strong className="text-[var(--ink)]">{materialDisplay}</strong> · Цвет: <strong className="text-[var(--ink)]">{order.colorVita || "—"}</strong></div>
						<div>Срок сдачи: <strong className="text-[var(--ink)]">{dueDateDisplay}</strong> · Создан: {createdDisplay}</div>
					</div>
				</div>
			)}
		</>
	);
}
