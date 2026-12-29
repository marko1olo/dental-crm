import { kopecksMul, kopecksToRubles, rublesToKopecks, type Dashboard } from "@dental/shared";
import { ClipboardList, CreditCard, FileText } from "lucide-react";
import { useMemo } from "react";
import { DenteButton, DenteVirtualList } from "./components/ui/index.js";

type TreatmentPlanItem = Dashboard["treatmentPlanItems"][number];
type Payment = Dashboard["payments"][number];
type ServiceCatalogItem = Dashboard["serviceCatalog"][number];
type BillingDocument = Dashboard["documents"][number];

type FinanceLedgerProps = {
	categoryLabels: Record<ServiceCatalogItem["category"], string>;
	documents: BillingDocument[];
	formatDateTime: (value: string) => string;
	money: (value: number | null) => string;
	onFocusPaymentCapture: () => void;
	onGoToVisit: () => void;
	paymentFiscalReceiptLabel: (
		payment: Pick<Payment, "id" | "fiscalReceiptNumber" | "fiscalReceipt">,
	) => string;
	paymentMethodLabels: Record<Payment["method"], string>;
	payments: Payment[];
	serviceCatalog: ServiceCatalogItem[];
	treatmentItems: TreatmentPlanItem[];
	treatmentStatusLabels: Record<TreatmentPlanItem["status"], string>;
	onCreateDocument?: (kind: string) => void;
	onOpenTaxCertificate?: (() => void) | undefined;
	canGoToVisit?: boolean | undefined;
};

export function FinanceLedger({
	categoryLabels,
	documents = [],
	formatDateTime = (v: string) => v || "",
	money,
	onFocusPaymentCapture,
	onGoToVisit,
	paymentFiscalReceiptLabel = () => "",
	paymentMethodLabels,
	payments = [],
	serviceCatalog = [],
	treatmentItems = [],
	treatmentStatusLabels,
	onCreateDocument,
	onOpenTaxCertificate,
	canGoToVisit = true,
}: FinanceLedgerProps) {
	const safeTreatmentItems = treatmentItems || [];
	const safePayments = payments || [];
	const safeCatalog = serviceCatalog || [];
	const safeDocuments = documents || [];

	const catalogById = useMemo(
		() => new Map(safeCatalog.map((catalogItem) => [catalogItem.id, catalogItem])),
		[safeCatalog],
	);

	const billingDocumentTitleById = useMemo(
		() => new Map(safeDocuments.map((document) => [document.id, document.title])),
		[safeDocuments],
	);

	const resolvePaymentDocumentLabel = (payment: Payment): string => {
		if (payment.documentId) {
			const matchedTitle = billingDocumentTitleById.get(payment.documentId);
			if (matchedTitle) return `Документ: ${matchedTitle}`;
			return payment.invoiceId ? "Платёж по счёту" : "Платёж по плану лечения";
		}
		if (payment.invoiceId) return "Платёж по счёту";
		return "Без привязанного документа";
	};

	const handleTaxCertificate = onOpenTaxCertificate
		?? (onCreateDocument ? () => onCreateDocument("tax_deduction_certificate") : undefined);

	if (safeTreatmentItems.length === 0 && safePayments.length === 0) {
		return (
			<section
				className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
				aria-label="План лечения и платежи"
				data-testid="finance-combined-empty-state"
			>
				<div className="flex items-start sm:items-center gap-3 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center shrink-0">
						<ClipboardList className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<div className="text-sm font-semibold text-[var(--ink)]">
							Позиций плана и платежей пока нет
						</div>
						<p className="text-xs text-[var(--muted)] m-0 mt-0.5 leading-snug">
							{canGoToVisit
								? "Добавьте услуги на приёме или примите оплату выше — все операции появятся здесь."
								: "Позиции появятся после назначения услуг врачом, а оплаты — после приёма выше."}
						</p>
					</div>
				</div>
				<div className="flex items-center gap-2 shrink-0 flex-wrap">
					{handleTaxCertificate && (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							title="Оформить справку для налогового вычета"
							onClick={handleTaxCertificate}
							leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							Справка в налоговую
						</DenteButton>
					)}
					{canGoToVisit && (
						<DenteButton variant="secondary" size="sm" type="button" onClick={onGoToVisit}>
							Открыть приём
						</DenteButton>
					)}
				</div>
			</section>
		);
	}

	return (
		<div className="finance-split max-w-full min-w-0 overflow-x-hidden">
			<section className="finance-list min-w-0 max-w-full" aria-label="План лечения">
				<div className="panel-heading flex justify-between items-center">
					<div className="flex items-center gap-2">
						<h3 className="m-0">План лечения</h3>
						<span className={`status-pill shrink-0 w-fit ${safeTreatmentItems.length > 0 ? "status-arrived" : "bg-[var(--paper-soft)] text-[var(--ink-2)] border border-[var(--line)]"}`}>
							{safeTreatmentItems.length}
						</span>
					</div>
				</div>
				{safeTreatmentItems.length ? (
					<DenteVirtualList
						items={safeTreatmentItems}
						itemHeightPx={84}
						containerHeightPx={480}
						getItemKey={(item) => item.id}
						dataTestId="finance-treatment-virtual-list"
						renderItem={(item) => {
							const service = catalogById.get(item.serviceId);
							// ROT-030: деньги считаем в целых копейках, рубли — только на входе/форматтере.
							const safeRub = (value: number): number => (Number.isFinite(value) ? value : 0);
							const totalKopecks = Math.max(
								0,
								kopecksMul(rublesToKopecks(safeRub(item.unitPriceRub)), safeRub(item.quantity)) -
									rublesToKopecks(safeRub(item.discountRub)),
							);
							const total = kopecksToRubles(totalKopecks);
							return (
								<article className={`finance-row plan-${item.status}`}>
									<ClipboardList aria-hidden="true" />
									<div>
										<h3>{service?.title || item.snapshotServiceName || "Стоматологическая услуга"}</h3>
										<p>
											{item.toothCode ? `Зуб ${item.toothCode} · ` : ""}
											{service
												? categoryLabels[service.category]
												: item.snapshotServiceCategory && item.snapshotServiceCategory in categoryLabels
													? categoryLabels[item.snapshotServiceCategory]
													: "услуга"}{" "}
											· {treatmentStatusLabels[item.status]}
										</p>
									</div>
									<strong className="dente-money font-sans tabular-nums text-right">
										{money(total)}
									</strong>
								</article>
							);
						}}
					/>
				) : (
					<article className="finance-empty-state max-md:pb-16">
						<ClipboardList aria-hidden="true" />
						<p>
							{canGoToVisit
								? "План лечения для текущего пациента пуст. Добавьте услугу из приёма или прайса, чтобы сумма, документы и оплата считались без ручного пересчёта."
								: "План лечения для текущего пациента пока не сформирован. Позиции появятся после назначения услуг врачом."}
						</p>
						{canGoToVisit && (
							<DenteButton variant="secondary" size="md" type="button" onClick={onGoToVisit}>
								Открыть приём
							</DenteButton>
						)}
					</article>
				)}
			</section>

			<section className="finance-list min-w-0 max-w-full" aria-label="История оплат">
				<div className="panel-heading flex justify-between items-center">
					<div className="flex items-center gap-2">
						<h3 className="m-0">Платежи</h3>
						<span className={`status-pill shrink-0 w-fit ${safePayments.length > 0 ? "status-confirmed" : "bg-[var(--paper-soft)] text-[var(--ink-2)] border border-[var(--line)]"}`}>
							{safePayments.length}
						</span>
					</div>
					{(handleTaxCertificate && (onOpenTaxCertificate || safePayments.some((p) => p.taxDeductionCode))) && (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							title="Сформировать справку для налогового вычета"
							onClick={handleTaxCertificate}
							leftIcon={<FileText className="w-3.5 h-3.5" aria-hidden="true" />}
						>
							Справка в налоговую
						</DenteButton>
					)}
				</div>
				{safePayments.length ? (
					<DenteVirtualList
						items={safePayments}
						itemHeightPx={96}
						containerHeightPx={480}
						getItemKey={(payment) => payment.id}
						dataTestId="finance-payments-virtual-list"
						renderItem={(payment) => {
							const isRefund =
								payment.status === "refunded" ||
								payment.fiscalReceipt?.operationType === "income_return";
							return (
								<article className="finance-row">
									<CreditCard aria-hidden="true" />
									<div>
										<h3>
											{paymentMethodLabels[payment.method]}
											{isRefund ? " · Возврат" : ""}
										</h3>
										<p className="finance-payment-link">
											{resolvePaymentDocumentLabel(payment)}
										</p>
										<p>
											{payment.paidAt
												? formatDateTime(payment.paidAt)
												: "ожидает оплаты"}
											{paymentFiscalReceiptLabel(payment) ? ` · чек ${paymentFiscalReceiptLabel(payment)}` : ""}
											{payment.taxDeductionCode ? ` · код ${payment.taxDeductionCode}` : ""}
											{payment.note ? ` · ${payment.note}` : ""}
										</p>
									</div>
									<strong
										className={`dente-money font-sans tabular-nums whitespace-nowrap text-right ${
											isRefund ? "text-[var(--danger-ink)]" : ""
										}`}
									>
										{isRefund ? `−${money(Math.abs(payment.amountRub))}` : money(payment.amountRub)}
									</strong>
								</article>
							);
						}}
					/>
				) : (
					<article className="finance-empty-state">
						<CreditCard aria-hidden="true" />
						<p>
							Платежей по этому пациенту пока нет. Примите оплату выше — она отобразится здесь.
						</p>
					</article>
				)}
			</section>
		</div>
	);
}
