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

	const documentsById = useMemo(
		() => new Map(safeDocuments.map((document) => [document.id, document])),
		[safeDocuments],
	);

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
										<h3>{service?.title ?? item.serviceId}</h3>
										<p>
											{item.toothCode ? `Зуб ${item.toothCode} · ` : ""}
											{service ? categoryLabels[service.category] : "услуга"} ·{" "}
											{treatmentStatusLabels[item.status]}
										</p>
									</div>
									<strong className="font-mono tabular-nums text-right">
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
					{onCreateDocument && safePayments.some((p) => p.taxDeductionCode) && (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							title="Сгенерировать справку ИФНС для налогового вычета"
							onClick={() => onCreateDocument("tax_deduction_certificate")}
							leftIcon={<FileText className="w-3.5 h-3.5" aria-hidden="true" />}
						>
							Справка ИФНС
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
						renderItem={(payment) => (
							<article className="finance-row">
								<CreditCard aria-hidden="true" />
								<div>
									<h3>{paymentMethodLabels[payment.method]}</h3>
									<p className="finance-payment-link">
										{payment.documentId
											? `Документ: ${documentsById.get(payment.documentId)?.title ?? "документ не найден"}`
											: "Документ оплаты не привязан"}
									</p>
									<p>
										{payment.paidAt
											? formatDateTime(payment.paidAt)
											: "ожидает оплаты"}{" "}
										· чек {paymentFiscalReceiptLabel(payment)} · код{" "}
										{payment.taxDeductionCode ?? "не выбран"} ·{" "}
										{payment.note ?? "без примечания"}
									</p>
								</div>
								<strong className="font-mono tabular-nums text-right">
									{money(payment.amountRub)}
								</strong>
							</article>
						)}
					/>
				) : (
					<article className="finance-empty-state">
						<CreditCard aria-hidden="true" />
						<p>
							Платежей по текущему пациенту пока нет. Примите оплату выше, и она
							появится здесь с чеком, кодом вычета и примечанием.
						</p>
						<DenteButton
							variant="secondary"
							size="md"
							type="button"
							onClick={onFocusPaymentCapture}
						>
							К оплате
						</DenteButton>
					</article>
				)}
			</section>
		</div>
	);
}
