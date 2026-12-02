/**
 * InvoicesTab.tsx — Экран «Счета и СБП» личного кабинета пациента (PWA / Mobile 390px)
 * (DOMAIN: PORTAL PATIENT CABINET - TAB 3: INVOICES & SBP PAYMENTS)
 *
 * Соответствие:
 * - Список счетов с бейджами «Оплачен / К оплате».
 * - Кнопка быстрой оплаты через СБП без комиссии (0%) с генерацией QR-кода.
 * - Скачивание детализированного чека 54-ФЗ и ссылка на проверку ФНС.
 * - Режим отображения: понятные блоки без латыни / структурированная таблица.
 */

import React, { useState } from "react";
import {
	Activity,
	Award,
	CheckCircle2,
	Clock,
	CreditCard,
	Download,
	ExternalLink,
	FileCheck,
	FileText,
	Layers,
	Pill,
	Printer,
	QrCode,
	Scan,
	ShieldCheck,
	Sparkles,
	Stethoscope,
} from "lucide-react";
import type {
	PatientInvoiceItem,
	PatientPersonalCabinetData,
} from "../patientCabinetEngine.js";
import {
	downloadDetailedReceipt,
	downloadPaymentInvoice,
	filterInvoices,
	formatRussianDateIso,
	formatRubles,
	generateCompletedWorksActHtml,
	generateDetailedReceiptHtml,
	generateFnsReceiptCheckUrl,
	generatePaymentInvoiceHtml,
	generatePatientTaxCertificate1151156,
	openPrintWindow,
} from "../patientCabinetEngine.js";
import { groupServicesIntoFriendlyBlocks } from "../patientCareInstructionsEngine.js";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteMoney } from "../../../ui/DenteMoney";
import { DenteSegmented } from "../../../ui/DenteSegmented";
import { DenteVirtualTable, type DenteVirtualColumn } from "../../../ui/DenteVirtualTable";

export interface InvoicesTabProps {
	readonly data: PatientPersonalCabinetData;
	readonly onOpenSbpForInvoice: (inv: PatientInvoiceItem) => void;
	readonly onOpenCardPayment?: (inv: PatientInvoiceItem) => void;
	readonly onShowToast: (msg: string) => void;
}

const renderCategoryIcon = (categoryGroup: string) => {
	switch (categoryGroup) {
		case "caries":
			return <Activity size={18} style={{ color: "var(--pc-primary)" }} />;
		case "anesthesia":
			return <Pill size={18} style={{ color: "var(--pc-primary)" }} />;
		case "xray":
			return <Scan size={18} style={{ color: "var(--pc-primary)" }} />;
		case "hygiene":
			return <Sparkles size={18} style={{ color: "var(--pc-primary)" }} />;
		case "implant":
			return <ShieldCheck size={18} style={{ color: "var(--pc-primary)" }} />;
		case "crowns":
			return <Award size={18} style={{ color: "var(--pc-primary)" }} />;
		case "surgery":
			return <Stethoscope size={18} style={{ color: "var(--pc-primary)" }} />;
		case "ortho":
			return <Layers size={18} style={{ color: "var(--pc-primary)" }} />;
		default:
			return <FileText size={18} style={{ color: "var(--pc-primary)" }} />;
	}
};

export const InvoicesTab: React.FC<InvoicesTabProps> = ({
	data,
	onOpenSbpForInvoice,
	onOpenCardPayment,
	onShowToast,
}) => {
	const [filter, setFilter] = useState<"all" | "unpaid" | "paid">("all");
	const [viewMode, setViewMode] = useState<"friendly" | "standard">("friendly");

	const filteredInvoices = filterInvoices(data.invoices, filter);

	const unpaidCount = data.invoices.filter(
		(i) => i.status === "unpaid" || i.status === "partially_paid",
	).length;
	const paidCount = data.invoices.filter((i) => i.status === "paid").length;

	return (
		<div className="pc-tab-content-container" data-testid="pc-invoices-tab">
			{/* 1. ПАНЕЛЬ ФИЛЬТРОВ И ПЕРЕКЛЮЧАТЕЛЬ РЕЖИМА */}
			<div className="pc-invoices-toolbar">
				<DenteSegmented
					size="sm"
					ariaLabel="Фильтры счетов"
					value={filter}
					onChange={setFilter}
					className="pc-filter-chips-row"
					options={[
						{
							value: "all",
							label: "Все счета",
							count: data.invoices.length,
							testId: "filter-invoices-all",
						},
						{
							value: "unpaid",
							label: "К оплате",
							count: unpaidCount,
							testId: "filter-invoices-unpaid",
						},
						{
							value: "paid",
							label: "Оплаченные",
							count: paidCount,
							testId: "filter-invoices-paid",
						},
					]}
				/>

				<div className="pc-view-mode-wrapper">
					<DenteButton
						variant="secondary"
						size="sm"
						className="pc-btn-secondary pc-tax-knd-shortcut-btn"
						leftIcon={<FileText className="w-3.5 h-3.5" />}
						onClick={() => {
							openPrintWindow(generatePatientTaxCertificate1151156(data, new Date().getFullYear()));
							onShowToast(
								"Официальная справка для налогового вычета (13% НДФЛ) готова к печати!",
							);
						}}
						data-testid="print-tax-deduction-btn"
					>
						Справка для вычета (ФНС)
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						className="pc-btn-secondary pc-mode-toggle-btn"
						leftIcon={<Sparkles className="w-3.5 h-3.5" />}
						onClick={() =>
							setViewMode(viewMode === "friendly" ? "standard" : "friendly")
						}
						data-testid="toggle-friendly-invoices"
					>
						{viewMode === "friendly"
							? "Понятные блоки (без латыни)"
							: "Классическая таблица"}
					</DenteButton>
				</div>
			</div>

			{/* 2. СПИСОК СЧЕТОВ */}
			{filteredInvoices.length === 0 ? (
				<div className="pc-empty-state">
					<CreditCard size={36} className="pc-icon-muted" />
					<p className="pc-empty-title">Нет счетов в выбранной категории</p>
				</div>
			) : (
				<div className="pc-invoices-grid">
					{filteredInvoices.map((inv) => {
						const isUnpaid =
							inv.status === "unpaid" || inv.status === "partially_paid";
						const breakdown = groupServicesIntoFriendlyBlocks(inv.items);

						return (
							<div
								key={inv.id}
								className={`pc-invoice-card ${isUnpaid ? "unpaid" : "paid"}`}
								data-testid={`invoice-card-${inv.id}`}
							>
								{/* Шапка счета */}
								<div className="pc-invoice-header">
									<div className="pc-inv-meta-col">
										<div className="pc-inv-title-line">
											<strong className="pc-inv-number">
												Счет {inv.invoiceNumber}
											</strong>
											<span
												className={`pc-status-badge ${isUnpaid ? "unpaid" : "paid"}`}
											>
												{isUnpaid ? <Clock size={13} /> : <CheckCircle2 size={13} />}
												<span>{isUnpaid ? "Ожидает оплаты" : "Оплачен"}</span>
											</span>
										</div>
										<p className="pc-inv-subtitle">
											От {formatRussianDateIso(inv.issueDateIso)} &bull;{" "}
											{inv.titleRu}
										</p>
									</div>

									<div className="pc-inv-amount-col">
										<div
											className={`pc-inv-total-amount ${isUnpaid ? "unpaid" : "paid"}`}
										>
											{formatRubles(inv.totalAmountRub)}
										</div>
										{inv.paidAmountRub > 0 && inv.remainingAmountRub > 0 && (
											<div className="pc-inv-partial-note">
												Оплачено: {formatRubles(inv.paidAmountRub)} &bull;
												Остаток: {formatRubles(inv.remainingAmountRub)}
											</div>
										)}
									</div>
								</div>

								{/* Детализация счета: Понятные блоки или Таблица */}
								{viewMode === "friendly" ? (
									<div
										className="pc-friendly-breakdown-list"
										data-testid={`friendly-blocks-${inv.id}`}
									>
										{breakdown.groups.map((grp) => (
											<div
												key={grp.categoryGroup}
												className="pc-friendly-group-card"
											>
												<div className="pc-friendly-group-head">
													<div className="pc-group-icon-title">
														<span className="pc-group-icon-box">
															{renderCategoryIcon(grp.categoryGroup)}
														</span>
														<div>
															<strong className="pc-group-name">
																{grp.categoryGroupRu}
															</strong>
															<div className="pc-group-desc">
																{grp.summaryRu}
															</div>
														</div>
													</div>
													<div className="pc-group-subtotal">
														{formatRubles(grp.subtotalRub)}
													</div>
												</div>

												<div className="pc-group-items-list">
													{grp.items.map((it) => (
														<div key={it.id} className="pc-friendly-item-row">
															<div className="pc-friendly-item-info">
																<span className="pc-friendly-item-name">
																	{it.friendlyName}
																</span>
																<div className="pc-friendly-item-desc">
																	{it.plainDescriptionRu}
																</div>
															</div>
															<div className="pc-friendly-item-cost">
																{formatRubles(it.totalRub)}
															</div>
														</div>
													))}
												</div>
											</div>
										))}
									</div>
								) : (
									<div className="pc-table-wrapper">
										<DenteVirtualTable
											ariaLabel={`Детализация счёта № ${inv.invoiceNumber}`}
											rows={inv.items}
											getRowKey={(item, idx) => `${inv.id}-${idx}-${item.titleRu}`}
											containerHeightPx={260}
											rowHeightPx={42}
											columns={[
												{
													key: "title",
													header: "Наименование услуги",
													render: (item) => <span className="text-xs text-[var(--ink)]">{item.titleRu}</span>,
												},
												{
													key: "tooth",
													header: "Зуб",
													render: (item) => <span className="text-xs font-mono text-[var(--muted)]">{item.toothFdi || "—"}</span>,
												},
												{
													key: "qty",
													header: "Кол-во",
													align: "right",
													render: (item) => <span className="text-xs font-mono">{item.quantity}</span>,
												},
												{
													key: "price",
													header: "Цена",
													align: "right",
													render: (item) => <DenteMoney kopecks={rublesToKopecks(item.priceRub)} size="xs" />,
												},
												{
													key: "total",
													header: "Сумма",
													align: "right",
													render: (item) => <DenteMoney kopecks={rublesToKopecks(item.totalRub)} size="xs" className="font-bold" />,
												},
											] satisfies DenteVirtualColumn<(typeof inv.items)[number]>[]}
											renderMobileCard={(item) => (
												<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 text-xs">
													<div className="min-w-0">
														<div className="font-medium text-[var(--ink)] truncate">{item.titleRu}</div>
														<div className="text-[11px] text-[var(--muted)]">
															{item.toothFdi ? `Зуб ${item.toothFdi} · ` : ""}Кол-во: {item.quantity}
														</div>
													</div>
													<DenteMoney kopecks={rublesToKopecks(item.totalRub)} size="sm" className="font-bold shrink-0" />
												</div>
											)}
										/>
									</div>
								)}

								{/* Кнопки действий: СБП, Карта, Счет А4 или Чек, Акт */}
								<div className="pc-invoice-actions">
									{isUnpaid ? (
										<div className="pc-unpaid-actions-row">
											<DenteButton
												variant="secondary"
												size="md"
												className="pc-btn-secondary pc-sbp-pay-btn !border-[var(--primary)]/50 !text-[var(--primary)] font-semibold"
												leftIcon={<QrCode className="w-4 h-4" />}
												onClick={() => onOpenSbpForInvoice(inv)}
												data-testid={`pay-sbp-btn-${inv.id}`}
											>
												Оплатить через СБП (0% комиссии)
											</DenteButton>

											<DenteButton
												variant="secondary"
												size="md"
												className="pc-btn-secondary pc-card-pay-btn"
												leftIcon={<CreditCard className="w-4 h-4" />}
												onClick={() => {
													if (onOpenCardPayment) {
														onOpenCardPayment(inv);
													} else {
														onShowToast("Оплата картой подключается — открыта оплата через СБП");
														onOpenSbpForInvoice(inv);
													}
												}}
												data-testid={`pay-card-btn-${inv.id}`}
											>
												Банковской картой
											</DenteButton>

											<DenteButton
												variant="secondary"
												size="sm"
												className="pc-btn-secondary pc-invoice-print-btn"
												leftIcon={<Printer className="w-3.5 h-3.5" />}
												data-testid={`print-invoice-btn-${inv.id}`}
												onClick={() => {
													openPrintWindow(generatePaymentInvoiceHtml(inv, data));
												}}
											>
												Счет на оплату А4
											</DenteButton>

											<DenteButton
												variant="secondary"
												size="sm"
												className="pc-btn-secondary pc-invoice-download-btn"
												leftIcon={<Download className="w-3.5 h-3.5" />}
												data-testid={`download-invoice-btn-${inv.id}`}
												onClick={() => {
													downloadPaymentInvoice(inv, data);
													onShowToast(
														`Счет на оплату № ${inv.invoiceNumber} сохранен!`,
													);
												}}
											>
												Скачать счет А4
											</DenteButton>
										</div>
									) : (
										<div className="pc-paid-actions-row">
											{inv.fiscalReceiptNumber && (
												<span className="pc-fiscal-badge">
													Кассовый чек № {inv.fiscalReceiptNumber}
												</span>
											)}

											<DenteButton
												variant="secondary"
												size="sm"
												className="pc-btn-secondary pc-receipt-download-btn !border-[var(--primary)]/50 !text-[var(--primary)] font-semibold"
												leftIcon={<Download className="w-3.5 h-3.5" />}
												data-testid={`download-receipt-btn-${inv.id}`}
												onClick={() => {
													downloadDetailedReceipt(inv, data);
													onShowToast(
														`Кассовый чек № ${inv.invoiceNumber} сохранен!`,
													);
												}}
											>
												Кассовый чек
											</DenteButton>

											<DenteButton
												variant="secondary"
												size="sm"
												className="pc-btn-secondary pc-receipt-print-btn"
												leftIcon={<Printer className="w-3.5 h-3.5" />}
												data-testid={`print-receipt-btn-${inv.id}`}
												onClick={() => {
													openPrintWindow(generateDetailedReceiptHtml(inv, data));
												}}
											>
												Печать чека с QR
											</DenteButton>

											<DenteButton
												variant="secondary"
												size="sm"
												className="pc-btn-secondary pc-act-print-btn"
												leftIcon={<FileCheck className="w-3.5 h-3.5" />}
												data-testid={`print-act-btn-${inv.id}`}
												onClick={() => {
													openPrintWindow(generateCompletedWorksActHtml(inv, data));
													onShowToast(
														`Акт выполненных работ по счету № ${inv.invoiceNumber} готов к печати!`,
													);
												}}
											>
												Акт выполненных работ
											</DenteButton>

											<a
												href={inv.fiscalReceiptUrl || generateFnsReceiptCheckUrl(inv)}
												target="_blank"
												rel="noreferrer"
												className="pc-btn-secondary pc-fns-link-btn"
												data-testid={`fns-check-link-${inv.id}`}
											>
												<ExternalLink size={15} />
												<span>Проверить в ФНС</span>
											</a>
										</div>
									)}
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};

export default InvoicesTab;
