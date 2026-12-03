import React, { useState } from "react";
import { Archive, CheckCircle2, FileText, Receipt } from "lucide-react";
import { EgiszBackgroundQueueTable } from "./EgiszBackgroundQueueTable";
import { MedicalRecordExtractDrawer } from "./MedicalRecordExtractDrawer";
import type { RemdDocumentRecord } from "./egiszJournalData";
import { SAMPLE_REMD_JOURNAL_RECORDS } from "./egiszJournalData";
import { generateFnsTaxCertificatePrintHtml, generateMedicalRecordExtractPrintHtml } from "./egiszRemdPrintTemplates";
import { SAMPLE_FNS_TAX_1151156_PRESET } from "./sampleFnsTaxPreset";
import type { FnsTaxPaymentItem } from "./cdaR2/fnsTaxTypes";
import { formatKopecksToRubles } from "@dental/shared";
import { TaxDeductionCertificateModal } from "../documents/DocumentsStudioModal";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";
import { DenteButton, DenteSegmented, ResponsiveModalSurface } from "../ui";
import { DentePrintEngine } from "../print/DentePrintEngine";
import "./egiszRemd.css";

export interface TaxDeductionCertificateDrawerProps {
	readonly patientName: string;
	readonly patientInn?: string | undefined;
	readonly payments?: readonly FnsTaxPaymentItem[] | undefined;
	readonly defaultYear?: number | undefined;
	readonly onPrintCertificate?: ((year: number) => void) | undefined;
	readonly onExportPdf?: ((year: number) => void) | undefined;
}

export const TaxDeductionCertificateDrawer: React.FC<TaxDeductionCertificateDrawerProps> = ({
	patientName,
	patientInn = "",
	payments,
	defaultYear = 2026,
	onPrintCertificate,
}) => {
	const [selectedYear, setSelectedYear] = useState<number>(defaultYear);
	const [relationshipCode, setRelationshipCode] = useState<string>("1");
	const [isFullModalOpen, setIsFullModalOpen] = useState(false);
	const years = [2026, 2025, 2024, 2023];

	const effectivePayments = payments ?? (isDemoShowcaseMode() ? SAMPLE_FNS_TAX_1151156_PRESET.payments : []);
	const totalKopecks = effectivePayments.reduce((sum, p) => sum + (p.amountKopecks || 0), 0);
	const code1Kopecks = effectivePayments.filter((p) => p.serviceCode === "1").reduce((sum, p) => sum + (p.amountKopecks || 0), 0);
	const code2Kopecks = effectivePayments.filter((p) => p.serviceCode === "2").reduce((sum, p) => sum + (p.amountKopecks || 0), 0);

	return (
		<div className="egisz-tax-drawer space-y-4" data-testid="tax-deduction-drawer">
			<div className="space-y-1.5">
				<label className="block text-xs font-medium text-[var(--ink-muted)]">Отчетный налоговый период</label>
				<div className="flex flex-wrap gap-1.5" role="radiogroup">
					{years.map((y) => {
						const active = selectedYear === y;
						return (
							<DenteButton
								key={y}
								variant={active ? "secondary" : "ghost"}
								size="sm"
								onClick={() => setSelectedYear(y)}
								className={active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs text-[var(--ink)]" : ""}
							>
								{y} год
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4">
				<div className="text-xs font-medium text-[var(--ink-muted)]">Оплачено за медицинские услуги</div>
				<div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[var(--ink)]" data-testid="tax-total-amount">
					{`${formatKopecksToRubles(totalKopecks)} ₽`}
				</div>
				<div className="mt-1 text-xs text-[var(--ink-muted)] font-mono tabular-nums">
					{`Обычное лечение (код 1): ${formatKopecksToRubles(code1Kopecks)} ₽ • Дорогостоящее (код 2): ${formatKopecksToRubles(code2Kopecks)} ₽`}
				</div>
			</div>

			<div className="space-y-1.5">
				<label className="block text-xs font-medium text-[var(--ink-muted)]">Получатель вычета</label>
				<div className="flex flex-wrap gap-1.5">
					{[
						{ code: "1", title: "Сам пациент" },
						{ code: "2", title: "Супруг(а)" },
						{ code: "3", title: "Родитель" },
						{ code: "4", title: "Ребенок" },
					].map((r) => {
						const active = relationshipCode === r.code;
						return (
							<DenteButton
								key={r.code}
								variant={active ? "secondary" : "ghost"}
								size="sm"
								onClick={() => setRelationshipCode(r.code)}
								className={active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs text-[var(--ink)]" : ""}
							>
								{r.title}
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3">
				<div className="text-sm font-semibold text-[var(--ink)]">{patientName}</div>
				<div className="text-xs text-[var(--ink-muted)] mt-0.5">
					ИНН: {patientInn || "не указан"} • Справка для налогового вычета (13% НДФЛ)
				</div>
			</div>

			<div className="space-y-2">
				<div className="text-xs font-semibold text-[var(--ink-muted)]">
					Подтвержденные оплаты ({effectivePayments.length})
				</div>
				{effectivePayments.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)] py-2">Нет зарегистрированных оплат за выбранный период</div>
				) : (
					effectivePayments.map((p, idx) => (
						<div
							key={idx}
							className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2"
						>
							<div className="min-w-0">
								<div className="font-semibold text-xs text-[var(--ink)] truncate">{p.serviceDescription}</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{typeof p.date === "string" ? p.date : p.date.toLocaleDateString("ru-RU")} • Код: {p.serviceCode}
								</div>
							</div>
							<div className="font-semibold text-sm font-mono tabular-nums text-[var(--ink)] shrink-0">
								{`${formatKopecksToRubles(p.amountKopecks)} ₽`}
							</div>
						</div>
					))
				)}
			</div>

			<div className="flex flex-col gap-2 pt-2">
				<DenteButton
					variant="primary"
					size="md"
					onClick={() => onPrintCertificate?.(selectedYear)}
					className="w-full egisz-primary-cta-btn"
					data-testid="print-fns-tax-btn"
					title="Печать бланка ФНС с QR-кодом"
					leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
				>
					Сформировать справку ФНС
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setIsFullModalOpen(true)}
					className="w-full"
					data-testid="open-full-tax-modal-btn"
				>
					Открыть полную форму справки (13% НДФЛ)
				</DenteButton>
			</div>

			{isFullModalOpen && (
				<TaxDeductionCertificateModal
					isOpen={isFullModalOpen}
					onClose={() => setIsFullModalOpen(false)}
					patientName={patientName}
					payerInn={patientInn}
				/>
			)}
		</div>
	);
};

export type EgiszHubSection = "queue" | "tax_deduction" | "extracts";

export interface EgiszCertificatesHubModalProps {
	readonly isOpen?: boolean | undefined;
	readonly onClose: () => void;
	readonly initialSection?: EgiszHubSection | undefined;
	readonly patientName?: string | undefined;
	readonly patientInn?: string | undefined;
	readonly payments?: readonly FnsTaxPaymentItem[] | undefined;
	readonly records?: readonly RemdDocumentRecord[] | undefined;
	readonly onRetryRecord?: ((record: RemdDocumentRecord) => void) | undefined;
}

export const EgiszCertificatesHubModal: React.FC<EgiszCertificatesHubModalProps> = ({
	isOpen = true,
	onClose,
	initialSection = "queue",
	patientName = "Пациент",
	patientInn = "",
	payments,
	records,
	onRetryRecord,
}) => {
	const [activeSection, setActiveSection] = useState<EgiszHubSection>(initialSection);
	if (!isOpen) return null;

	const effectiveRecords: readonly RemdDocumentRecord[] =
		records ?? (isDemoShowcaseMode() ? SAMPLE_REMD_JOURNAL_RECORDS : []);
	const effectivePayments = payments ?? (isDemoShowcaseMode() ? SAMPLE_FNS_TAX_1151156_PRESET.payments : []);

	const openPrint = (html: string) => {
		DentePrintEngine.printHtml(html, {
			iframeId: "dente-egisz-cert-print-iframe",
			title: "Справка об оплате медицинских услуг",
		});
	};

	const handlePrintFns = (taxYear: number) => {
		openPrint(generateFnsTaxCertificatePrintHtml({
			documentNumber: `FNS-${taxYear}-001`,
			documentDate: new Date().toISOString(),
			taxYear,
			clinic: { name: "ООО «ДЕНТЕ КЛИНИК»", inn: "7701987654", ogrn: "1157746000000" },
			taxpayer: { fullName: patientName, inn: patientInn || undefined },
			patient: { fullName: patientName, relationshipCode: "1" },
			payments: [...effectivePayments],
			signer: { fullName: "Главврач Клиники", position: "Главный врач" },
		}));
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="ЕГИСЗ и официальные справки"
			subtitle="Фоновая отправка в Минздрав и печать справок пациентам"
			size="xl"
			testId="egisz-certificates-hub-modal"
		>
			<div className="space-y-4">
				<DenteSegmented<EgiszHubSection>
					ariaLabel="Разделы справок и ЕГИСЗ"
					className="max-sm:flex-wrap max-sm:overflow-visible max-sm:w-full"
					value={activeSection}
					onChange={setActiveSection}
					options={[
						{
							value: "queue",
							label: "Фоновый журнал",
							shortLabel: "Журнал",
							icon: <Archive className="w-4 h-4" strokeWidth={1.75} />,
						},
						{
							value: "tax_deduction",
							label: "Справка для налогового вычета",
							shortLabel: "Вычет 13%",
							icon: <Receipt className="w-4 h-4" strokeWidth={1.75} />,
						},
						{
							value: "extracts",
							label: "Выписки и справки",
							shortLabel: "Выписки",
							icon: <FileText className="w-4 h-4" strokeWidth={1.75} />,
						},
					]}
				/>

				<div>
					{activeSection === "queue" && (
						<EgiszBackgroundQueueTable records={effectiveRecords} onRetryRecord={onRetryRecord} />
					)}
					{activeSection === "tax_deduction" && (
						<TaxDeductionCertificateDrawer
							patientName={patientName}
							patientInn={patientInn}
							payments={effectivePayments}
							onPrintCertificate={handlePrintFns}
						/>
					)}
					{activeSection === "extracts" && (
						<MedicalRecordExtractDrawer
							patientName={patientName}
							onPrintExtract={(p) => openPrint(generateMedicalRecordExtractPrintHtml(p))}
						/>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
