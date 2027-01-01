import React, { useState, useMemo, useCallback } from "react";
import { Truck, Printer, X, CheckSquare, Loader2, CheckCircle2, FlaskConical } from "lucide-react";
import { escapeHtml, parseKopecks, rublesToKopecks, toExactKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatCompactMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteButton, DenteCard, DenteCheckbox, DenteEmptyState, DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../ui/index.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import { formatLabConstructionTitle, formatLabMaterial } from "../../../pages/LabOrdersPage";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { SHADE_SWATCH_MAP, type DentalLabOrderData } from "../labMath";
import { formatRuDate } from "../orderEngine/labDateUtils";
import { formatLabOrderDisplayNumber } from "./constants";
import { renderLabDueBadge } from "./labDueBadges";
import { LabOrdersTableRowButtons } from "./LabOrdersTableRowButtons";
import type { LabOrdersTableProps } from "./types";

function resolveOrderPriceKopecks(order: DentalLabOrderData): number | null {
	if (typeof order.priceKopecks === "number" && Number.isFinite(order.priceKopecks)) {
		return toExactKopecks(Math.round(order.priceKopecks));
	}
	if (order.priceRub == null) return null;
	if (typeof order.priceRub === "number") {
		return Number.isFinite(order.priceRub) ? rublesToKopecks(order.priceRub) : null;
	}
	const trimmed = String(order.priceRub).trim();
	if (!/^-?\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
	return parseKopecks(trimmed);
}

function formatCompactTeethBadge(rawTeeth: string | null | undefined): string {
	const trimmed = rawTeeth?.trim();
	if (!trimmed) return "Челюсть";
	const parts = trimmed
		.split(/[\s,;]+/)
		.map((p) => p.trim())
		.filter(Boolean);
	if (parts.length >= 3 && parts.every((p) => /^\d{2}$/.test(p))) {
		const nums = parts.map(Number);
		const isSequential = nums.every((n, idx) => idx === 0 || n === (nums[idx - 1] ?? 0) + 1);
		if (isSequential) {
			return `№ ${nums[0]}–${nums[nums.length - 1]}`;
		}
		return `№ ${parts[0]}+${parts.length - 1}`;
	}
	return `№ ${trimmed}`;
}

export function generateBatchRegistryPrintHtml(
	orders: readonly DentalLabOrderData[],
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): string {
	const rows = orders.map((o, idx) => {
		const orderCode = escapeHtml(o.orderNumber || o.id || "—");
		const patientName = escapeHtml(o.patientName || "—");
		const doctorName = escapeHtml(o.doctorName || "—");
		const toothText = o.toothFdi ? `№ ${escapeHtml(o.toothFdi)}` : "—";
		const construction = escapeHtml(o.constructionType || "—");
		const materialText = o.material ? ` (${escapeHtml(o.material)})` : "";
		const colorVita = escapeHtml(o.colorVita || "—");
		const dueDateText = o.dueDate ? escapeHtml(formatRuDate(o.dueDate, clinicTimezone)) : "—";
		return `
		<tr>
			<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${idx + 1}</td>
			<td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${orderCode}</td>
			<td style="border:1px solid #cbd5e1;padding:6px;">${patientName}</td>
			<td style="border:1px solid #cbd5e1;padding:6px;">${doctorName}</td>
			<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${toothText}</td>
			<td style="border:1px solid #cbd5e1;padding:6px;">${construction}${materialText}</td>
			<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${colorVita}</td>
			<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${dueDateText}</td>
		</tr>
	`;
	}).join("");

	return `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><title>Реестр нарядов ЗТЛ для курьера</title>
	<style>
		@page { size: A4 landscape; margin: 10mm; }
		body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; padding: 8px; font-size: 11px; }
		h1 { font-size: 16px; margin: 0 0 4px 0; }
		table { width: 100%; border-collapse: collapse; margin-top: 10px; }
		th { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 6px; text-align: left; font-size: 11px; }
		.signatures { margin-top: 30px; display: table; width: 100%; }
		.sig-col { display: table-cell; width: 33.3%; text-align: center; }
		.sig-line { border-bottom: 1px solid #0f172a; margin: 30px 20px 4px 20px; }
	</style></head><body>
		<h1>Реестр передачи заказ-нарядов ЗТЛ курьеру</h1>
		<p>Дата формирования: ${escapeHtml(formatRuDate(referenceDate, clinicTimezone))} • Передано нарядов: ${orders.length}</p>
		<table>
			<thead>
				<tr>
					<th style="width:30px;text-align:center;">№</th>
					<th>№ Наряда</th>
					<th>Пациент</th>
					<th>Врач</th>
					<th style="text-align:center;">Зуб</th>
					<th>Конструкция / Материал</th>
					<th style="text-align:center;">VITA</th>
					<th style="text-align:center;">Срок сдачи</th>
				</tr>
			</thead>
			<tbody>${rows}</tbody>
		</table>
		<div class="signatures">
			<div class="sig-col"><div class="sig-line"></div><div>Сдал (Ответственный клиники)</div></div>
			<div class="sig-col"><div class="sig-line"></div><div>Принял курьер лаборатории</div></div>
			<div class="sig-col"><div class="sig-line"></div><div>Принял зубной техник ЗТЛ</div></div>
		</div>
	</body></html>`;
}

export function LabOrdersTable(props: LabOrdersTableProps): React.JSX.Element {
	const { orders, onBatchStatusChange, initialSelectedIds, ...rowProps } = props;
	const clinicLocale = useClinicLocale();
	const zeroLabel = formatCompactMinorDisplayMoney(0n, {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
	});
	const clinicTimezone = useEffectiveClinicTimezone();
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialSelectedIds ?? []));
	const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);

	const validOrderIds = useMemo(() => {
		return orders.map((o) => o.id).filter((id): id is string => Boolean(id));
	}, [orders]);

	const isAllSelected = validOrderIds.length > 0 && validOrderIds.every((id) => selectedIds.has(id));
	const isSomeSelected = validOrderIds.some((id) => selectedIds.has(id));

	const handleToggleSelectAll = useCallback(() => {
		setSelectedIds((prev) => {
			if (validOrderIds.every((id) => prev.has(id))) {
				return new Set();
			}
			return new Set(validOrderIds);
		});
	}, [validOrderIds]);

	const handleToggleSelect = useCallback((orderId: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(orderId)) {
				next.delete(orderId);
			} else {
				next.add(orderId);
			}
			return next;
		});
	}, []);

	const handleBatchCourierHandover = useCallback(async () => {
		if (selectedIds.size === 0 || !onBatchStatusChange || isSubmittingBatch) return;
		setIsSubmittingBatch(true);
		try {
			await onBatchStatusChange([...selectedIds], "sent");
			setSelectedIds(new Set());
		} finally {
			setIsSubmittingBatch(false);
		}
	}, [selectedIds, onBatchStatusChange, isSubmittingBatch]);

	const handlePrintRegistry = useCallback(() => {
		const selectedOrders = orders.filter((o) => o.id && selectedIds.has(o.id));
		if (selectedOrders.length === 0) return;
		const html = generateBatchRegistryPrintHtml(selectedOrders, clinicTimezone);
		DentePrintEngine.printHtml(html, {
			iframeId: "dente-lab-orders-print-iframe",
			title: "Реестр заказ-нарядов в лабораторию",
		});
	}, [orders, selectedIds, clinicTimezone]);

	const columns = useMemo<DenteVirtualColumn<DentalLabOrderData>[]>(
		() => [
			{
				key: "select",
				header: "",
				widthClass: "w-[26px]",
				align: "center",
				render: (order) =>
					order.id ? (
						<div onClick={(e) => e.stopPropagation()}>
							<DenteCheckbox
								checked={selectedIds.has(order.id)}
								onCheckedChange={() => handleToggleSelect(order.id ?? "")}
								aria-label={`Выбрать наряд ${formatLabOrderDisplayNumber(order)}`}
								containerClassName="justify-center"
							/>
						</div>
					) : null,
			},
			{
				key: "orderNumber",
				header: "№ Наряда",
				widthClass: "w-[80px] min-[1440px]:w-[92px] overflow-hidden",
				render: (order) => (
					<span className="font-sans tabular-nums font-bold text-[11px] min-[1440px]:text-xs text-[var(--teal-text)] whitespace-nowrap block truncate" title={formatLabOrderDisplayNumber(order)}>
						{formatLabOrderDisplayNumber(order)}
					</span>
				),
			},
			{
				key: "patient",
				header: "Пациент",
				widthClass: "w-[88px] min-[1440px]:w-[116px]",
				render: (order) => (
					<div className="flex items-center gap-1 flex-wrap min-w-0">
						<span className="font-bold text-xs text-[var(--ink)] break-normal leading-snug" title={order.patientName?.trim() || undefined}>
							{order.patientName?.trim() || "—"}
						</span>
						{order.stageNumber ? (
							<span className="px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)] shrink-0">
								Этап {order.stageNumber}
							</span>
						) : null}
					</div>
				),
			},
			{
				key: "tooth",
				header: "Зуб",
				widthClass: "w-[68px] min-[1440px]:w-[80px]",
				align: "center",
				render: (order) => (
					<span
						className="inline-flex items-center justify-center whitespace-nowrap px-2 py-0.5 rounded text-[11px] font-semibold bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] font-sans tabular-nums"
						title={order.toothFdi ? `№ ${order.toothFdi}` : "Челюсть"}
					>
						{formatCompactTeethBadge(order.toothFdi)}
					</span>
				),
			},
			{
				key: "construction",
				header: "Конструкция",
				headerTitle: "Конструкция и материал",
				widthClass: "w-[138px] min-[1440px]:w-auto",
				render: (order) => {
					const title = formatLabConstructionTitle(order.constructionType, order.material ?? undefined);
					const displayMaterial = formatLabMaterial(order.material);
					const showMaterial = Boolean(displayMaterial) && displayMaterial.trim().toLowerCase() !== title.trim().toLowerCase();
					return (
						<div className="flex flex-col min-w-0">
							<span className="font-semibold text-xs text-[var(--ink)] leading-snug break-normal" title={`${order.constructionType || ""} ${displayMaterial}`}>
								{title}
							</span>
							{showMaterial && (
								<span className="text-[11px] text-[var(--ink-muted)] leading-tight break-normal line-clamp-2" title={displayMaterial}>
									{displayMaterial}
								</span>
							)}
						</div>
					);
				},
			},
			{
				key: "vita",
				header: "VITA",
				widthClass: "w-[46px] min-[1440px]:w-[52px] pr-2",
				render: (order) => {
					const swatchBg = SHADE_SWATCH_MAP[order.colorVita?.toUpperCase() ?? ""]?.bg || "#f4eedb";
					return order.colorVita ? (
						<span className="inline-flex items-center gap-1 font-bold text-xs whitespace-nowrap">
							<span className="w-2.5 h-2.5 rounded-full border border-[var(--line-strong)] shrink-0" style={{ backgroundColor: swatchBg }} />
							<span>{order.colorVita}</span>
						</span>
					) : (
						<span className="text-[var(--ink-muted)] text-xs">—</span>
					);
				},
			},
			{
				key: "status",
				header: "Статус ЗТЛ",
				widthClass: "w-[110px] min-[1440px]:w-[126px] whitespace-nowrap",
				render: (order) => rowProps.getStatusBadge(order.status),
			},
			{
				key: "dueDate",
				header: "Срок",
				widthClass: "w-[126px] min-[1440px]:w-[148px] whitespace-nowrap pr-2",
				render: (order) => renderLabDueBadge(order, clinicTimezone),
			},
			{
				key: "price",
				header: "Стоимость",
				widthClass: "w-[74px] min-[1440px]:w-[88px] pl-1",
				align: "right",
				render: (order) => {
					const kopecks = resolveOrderPriceKopecks(order);
					const isWarranty =
						Boolean(order.isWarrantyRework || order.isWarranty || order.isWarrantyRemake) ||
						order.status === "refitting" ||
						kopecks === 0;
					if (isWarranty) {
						return (
							<span className="text-[var(--ok-fg)] font-bold text-xs whitespace-nowrap" title={`Гарантийная рекламация: ${zeroLabel} для пациента`}>
								{`${zeroLabel} (Гар.)`}
							</span>
						);
					}
					if (kopecks == null) return <span className="text-[var(--ink-muted)]">—</span>;
					return (
						<div className="inline-flex flex-col items-end gap-0.5 justify-center">
							<DenteMoney kopecks={kopecks} size="xs" />
							{Boolean(order.paidFromCashOperationId) && (
								<span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[11px] leading-tight font-bold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/20 whitespace-nowrap">
									<CheckCircle2 className="w-2.5 h-2.5 shrink-0" />Оплачен
								</span>
							)}
						</div>
					);
				},
			},
			{
				key: "actions",
				header: "Действия",
				widthClass: "w-[252px] min-[1440px]:w-[280px] whitespace-nowrap pr-1.5",
				align: "right",
				stickyRight: true,
				render: (order) => (
					<div onClick={(e) => e.stopPropagation()} className="flex items-center justify-end">
						<LabOrdersTableRowButtons
							order={order}
							compactLaptopActions
							openMenuOrderId={rowProps.openMenuOrderId}
							setOpenMenuOrderId={rowProps.setOpenMenuOrderId}
							onOpenReadyInClinicPrompt={rowProps.onOpenReadyInClinicPrompt}
							onOpenPrintOrder={rowProps.onOpenPrintOrder}
							onOpenTracking={rowProps.onOpenTracking}
							onView3DScan={rowProps.onView3DScan}
							onPayFromCashbox={rowProps.onPayFromCashbox}
							onMarkInstalled={rowProps.onMarkInstalled}
							onAttach3DScan={rowProps.onAttach3DScan}
							onAttachBitePhoto={rowProps.onAttachBitePhoto}
							onTechnicianComment={rowProps.onTechnicianComment}
							onRepeatFitting={rowProps.onRepeatFitting}
							onReclamation={rowProps.onReclamation}
							onOpenEditOrder={rowProps.onOpenEditOrder}
							copyPortalLink={rowProps.copyPortalLink}
						/>
					</div>
				),
			},
		],
		[selectedIds, handleToggleSelect, rowProps, clinicTimezone, zeroLabel],
	);

	return (
		<div className="relative w-full space-y-2" data-testid="lab-orders-table-container">
			{validOrderIds.length > 0 && (
				<div className="flex items-center justify-between px-3 py-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs max-[769px]:min-h-[44px]">
					<DenteCheckbox
						checked={isAllSelected}
						indeterminate={isSomeSelected && !isAllSelected}
						onCheckedChange={handleToggleSelectAll}
						aria-label="Выбрать все наряды"
						label={`Выбрать все наряды (${validOrderIds.length})`}
					/>
					{selectedIds.size > 0 && (
						<span className="text-[var(--primary-text)] font-semibold">Выбрано: {selectedIds.size}</span>
					)}
				</div>
			)}

			<div data-testid="lab-orders-dense-table" className="hidden lg:block">
				<DenteVirtualTable
					rows={orders}
					columns={columns}
					getRowKey={(order, idx) => order.id || `lab-ord-${idx}`}
					rowHeightPx={56}
					containerHeightPx={560}
					className="[&_table]:table-fixed [&_table]:w-full [&_table]:min-w-[994px] [&_th]:px-1 [&_td]:px-1"
					ariaLabel="Реестр заказ-нарядов в зуботехническую лабораторию"
					onRowClick={(order) => {
						if (order.id) rowProps.onSelectTimelineOrder(order.id);
					}}
					emptyState={
						<DenteEmptyState
							icon={<FlaskConical className="w-10 h-10" />}
							title="Нарядов в лабораторию не найдено"
							description="Измените фильтры или создайте новый заказ-наряд"
						/>
					}
					renderMobileCard={(order) => {
						const num = formatLabOrderDisplayNumber(order);
						const title = formatLabConstructionTitle(order.constructionType, order.material ?? undefined);
						const mobileKopecks = resolveOrderPriceKopecks(order);
						return (
							<DenteCard
								padding="sm"
								interactive
								className={order.id && selectedIds.has(order.id) ? "border-[var(--primary)] bg-[var(--teal-surface)]" : ""}
							>
								<div className="space-y-2">
									<div className="flex items-center justify-between gap-2">
										<div className="flex items-center gap-2 min-w-0">
											{order.id && (
												<div onClick={(e) => e.stopPropagation()}>
													<DenteCheckbox
														checked={selectedIds.has(order.id)}
														onCheckedChange={() => handleToggleSelect(order.id ?? "")}
														aria-label={`Выбрать наряд ${num}`}
													/>
												</div>
											)}
											<span className="font-sans tabular-nums font-bold text-xs text-[var(--primary-text)] whitespace-nowrap shrink-0">{num}</span>
											<span className="font-semibold text-sm text-[var(--ink)] truncate">{order.patientName?.trim() || "—"}</span>
										</div>
										{rowProps.getStatusBadge(order.status)}
									</div>
									<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
										<span className="flex items-center gap-1.5 min-w-0">
											<span className="truncate">{title}</span>
											<span className="whitespace-nowrap shrink-0 font-sans tabular-nums font-semibold text-[var(--ink)]">
												{order.toothFdi ? `Зуб ${order.toothFdi}` : "Челюсть"}
											</span>
										</span>
										{mobileKopecks != null && <DenteMoney kopecks={mobileKopecks} size="sm" />}
									</div>
									<div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--line)]" onClick={(e) => e.stopPropagation()}>
										{renderLabDueBadge(order, clinicTimezone)}
										<LabOrdersTableRowButtons
											order={order}
											openMenuOrderId={rowProps.openMenuOrderId}
											setOpenMenuOrderId={rowProps.setOpenMenuOrderId}
											onOpenReadyInClinicPrompt={rowProps.onOpenReadyInClinicPrompt}
											onOpenPrintOrder={rowProps.onOpenPrintOrder}
											onOpenTracking={rowProps.onOpenTracking}
											onView3DScan={rowProps.onView3DScan}
											onPayFromCashbox={rowProps.onPayFromCashbox}
											onMarkInstalled={rowProps.onMarkInstalled}
											onAttach3DScan={rowProps.onAttach3DScan}
											onAttachBitePhoto={rowProps.onAttachBitePhoto}
											onTechnicianComment={rowProps.onTechnicianComment}
											onRepeatFitting={rowProps.onRepeatFitting}
											onReclamation={rowProps.onReclamation}
											onOpenEditOrder={rowProps.onOpenEditOrder}
											copyPortalLink={rowProps.copyPortalLink}
										/>
									</div>
								</div>
							</DenteCard>
						);
					}}
				/>
			</div>

			<div className="grid grid-cols-1 gap-2.5 lg:hidden" data-testid="lab-orders-tablet-cards">
				{orders.length === 0 ? (
					<div className="col-span-full">
						<DenteEmptyState
							icon={<FlaskConical className="w-10 h-10" />}
							title="Нарядов в лабораторию не найдено"
							description="Измените фильтры или создайте новый заказ-наряд"
						/>
					</div>
				) : (
					orders.map((order, idx) => {
						const num = formatLabOrderDisplayNumber(order);
						const title = formatLabConstructionTitle(order.constructionType, order.material ?? undefined);
						const cardKopecks = resolveOrderPriceKopecks(order);
						return (
							<DenteCard
								key={order.id || `lab-ord-card-${idx}`}
								padding="sm"
								interactive
								className={order.id && selectedIds.has(order.id) ? "border-[var(--primary)] bg-[var(--teal-surface)]" : ""}
								onClick={() => {
									if (order.id) rowProps.onSelectTimelineOrder(order.id);
								}}
							>
								<div className="space-y-2 min-w-0">
									<div className="flex items-center justify-between gap-2 min-w-0">
										<div className="flex items-center gap-2 min-w-0">
											{order.id && (
												<div onClick={(e) => e.stopPropagation()} className="shrink-0">
													<DenteCheckbox
														checked={selectedIds.has(order.id)}
														onCheckedChange={() => handleToggleSelect(order.id ?? "")}
														aria-label={`Выбрать наряд ${num}`}
													/>
												</div>
											)}
											<span className="font-sans tabular-nums font-bold text-xs text-[var(--primary-text)] whitespace-nowrap shrink-0">{num}</span>
											<span className="font-semibold text-sm text-[var(--ink)] break-words leading-snug">{order.patientName?.trim() || "—"}</span>
										</div>
										{rowProps.getStatusBadge(order.status)}
									</div>
									<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)] min-w-0">
										<span className="flex flex-wrap items-center gap-1.5 min-w-0">
											<span className="break-words leading-snug text-[var(--ink)]">{title}</span>
											<span className="whitespace-nowrap shrink-0 font-sans tabular-nums font-semibold text-[var(--ink)] px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)]">
												{formatCompactTeethBadge(order.toothFdi)}
											</span>
										</span>
										{cardKopecks != null && <DenteMoney kopecks={cardKopecks} size="sm" />}
									</div>
									<div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)] max-[769px]:[&_button]:min-h-[44px] max-[769px]:[&_button]:h-11" onClick={(e) => e.stopPropagation()}>
										{renderLabDueBadge(order, clinicTimezone)}
										<LabOrdersTableRowButtons
											order={order}
											openMenuOrderId={rowProps.openMenuOrderId}
											setOpenMenuOrderId={rowProps.setOpenMenuOrderId}
											onOpenReadyInClinicPrompt={rowProps.onOpenReadyInClinicPrompt}
											onOpenPrintOrder={rowProps.onOpenPrintOrder}
											onOpenTracking={rowProps.onOpenTracking}
											onView3DScan={rowProps.onView3DScan}
											onPayFromCashbox={rowProps.onPayFromCashbox}
											onMarkInstalled={rowProps.onMarkInstalled}
											onAttach3DScan={rowProps.onAttach3DScan}
											onAttachBitePhoto={rowProps.onAttachBitePhoto}
											onTechnicianComment={rowProps.onTechnicianComment}
											onRepeatFitting={rowProps.onRepeatFitting}
											onReclamation={rowProps.onReclamation}
											onOpenEditOrder={rowProps.onOpenEditOrder}
											copyPortalLink={rowProps.copyPortalLink}
										/>
									</div>
								</div>
							</DenteCard>
						);
					})
				)}
			</div>

			{selectedIds.size > 0 ? (
				<div
					className="sticky bottom-3 z-30 mt-3 mx-auto max-w-2xl px-4 py-2.5 rounded-2xl bg-[var(--paper-strong)] text-[var(--ink)] shadow-xl border border-[var(--line-strong)] flex items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200"
					data-testid="lab-orders-batch-action-bar"
				>
					<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
						<CheckSquare className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<span>Выбрано нарядов: <strong className="text-[var(--primary-text)] font-mono text-sm">{selectedIds.size}</strong></span>
					</div>

					<div className="flex items-center gap-2">
						{onBatchStatusChange ? (
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={handleBatchCourierHandover}
								data-testid="batch-courier-handover-btn"
								leftIcon={
									isSubmittingBatch ? (
										<Loader2 className="w-4 h-4 animate-spin" />
									) : (
										<Truck className="w-4 h-4" />
									)
								}
							>
								Сдать курьеру ({selectedIds.size})
							</DenteButton>
						) : null}

						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={handlePrintRegistry}
							data-testid="batch-print-registry-btn"
							leftIcon={<Printer className="w-4 h-4" />}
						>
							Печать реестра
						</DenteButton>

						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							onClick={() => setSelectedIds(new Set())}
							title="Снять выбор"
							aria-label="Снять выбор"
							className="w-9 px-0"
							leftIcon={<X className="w-4 h-4" />}
						/>
					</div>
				</div>
			) : null}
		</div>
	);
}
