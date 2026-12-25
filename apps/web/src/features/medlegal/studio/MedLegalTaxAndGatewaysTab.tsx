import React, { useCallback, useEffect, useState } from "react";
import {
	Download,
	FileSpreadsheet,
	PackageCheck,
	RefreshCw,
	Send,
	ShieldCheck,
} from "lucide-react";
import { showToast } from "../../../components/GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteSegmented,
	DenteTextarea,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../components/ui";
import {
	batchSignEgiszMo,
	exportTaxSubmissionTksZip,
	fetchEgiszSlaMonitor,
	fetchPatientPaymentsForTax,
	fetchTaxDeductionSubmissions,
	issueTaxDeductionCorrection,
	prepareTaxDeductionBatch,
	routeMdlpBatchDisposal,
} from "../medlegalApi";
import {
	formatEgiszSlaLabel,
	formatRuDateTime,
	formatTaxStatusLabel,
	isUuidString,
} from "../medlegalCopyHelpers";
import type {
	EgiszSlaItem,
	EgiszSlaMonitorResponse,
	MdlpBatchRouteResponse,
	TaxDeductionSubmissionRecord,
} from "../medlegalSchemas";
import type { StudioPatientOption } from "./MedLegalClaimsAndVaultTab";
import { useAppStore } from "../../../store/appStore";
import {
	resolveClinicCalendarYear,
	validateTaxCorrectionAmounts,
} from "../medlegalW40bHelpers";

type SubMode = "tax" | "protocols" | "labeling";

export interface MedLegalTaxAndGatewaysTabProps {
	readonly patients: readonly StudioPatientOption[];
	readonly initialPatientId?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export const MedLegalTaxAndGatewaysTab: React.FC<MedLegalTaxAndGatewaysTabProps> = ({
	patients,
	initialPatientId,
	clinicTimezone: explicitClinicTimezone,
}) => {
	const [subMode, setSubMode] = useState<SubMode>("tax");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// Tax deduction state
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);
	const clinicTimezone = explicitClinicTimezone ?? storeClinicTimezone;
	const currentYear = resolveClinicCalendarYear(new Date(), clinicTimezone);
	const [taxYear, setTaxYear] = useState(String(currentYear));
	const [selectedPatientId, setSelectedPatientId] = useState(
		initialPatientId && isUuidString(initialPatientId)
			? initialPatientId
			: (patients[0]?.id ?? ""),
	);
	const [payerFullNameInput, setPayerFullNameInput] = useState("");
	const [kinshipCode, setKinshipCode] = useState<"1" | "2" | "3" | "4">("1");
	const [financingKind, setFinancingKind] = useState<
		| "direct_cash_card_sbp"
		| "clinic_internal_installment"
		| "bank_pos_credit"
		| "bank_subsidized_installment"
	>("direct_cash_card_sbp");
	const xmlEncoding = "windows-1251" as const;
	const [taxOfficeCode, setTaxOfficeCode] = useState("");
	const [submissions, setSubmissions] = useState<TaxDeductionSubmissionRecord[]>([]);
	const [correctingId, setCorrectingId] = useState<string | null>(null);
	const [refundCode1Rub, setRefundCode1Rub] = useState("0");
	const [refundCode2Rub, setRefundCode2Rub] = useState("0");
	const [correctionReason, setCorrectionReason] = useState("Возврат оплаты пациенту");

	// Protocols SLA state
	const [onlyAlerting, setOnlyAlerting] = useState(false);
	const [slaData, setSlaData] = useState<EgiszSlaMonitorResponse | null>(null);

	// Labeling queue state
	const [disposalReason, setDisposalReason] = useState<
		"medical_care" | "registrar_emergency" | "defect" | "expired" | "damage"
	>("medical_care");
	const [sgtinInput, setSgtinInput] = useState("");
	const [batchNumberInput, setBatchNumberInput] = useState("");
	const [emergencyReason, setEmergencyReason] = useState("");
	const [mdlpResult, setMdlpResult] = useState<MdlpBatchRouteResponse | null>(null);

	const loadSubMode = useCallback(
		async (target: SubMode) => {
			setError(null);
			try {
				if (target === "tax") {
					const parsedYear = Number.parseInt(taxYear, 10);
					setSubmissions(
						await fetchTaxDeductionSubmissions({
							...(Number.isFinite(parsedYear) ? { taxYear: parsedYear } : {}),
							limit: 50,
						}),
					);
				} else if (target === "protocols") {
					setSlaData(await fetchEgiszSlaMonitor(onlyAlerting, 50));
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Не удалось загрузить данные.");
			}
		},
		[taxYear, onlyAlerting],
	);

	useEffect(() => {
		void loadSubMode(subMode);
	}, [subMode, loadSubMode]);

	const handlePrepareBatch = async () => {
		if (!isUuidString(selectedPatientId)) {
			setError("Выберите пациента для подготовки справки.");
			return;
		}
		const parsedYear = Number.parseInt(taxYear, 10);
		if (!Number.isFinite(parsedYear) || parsedYear < 2024 || parsedYear > 2100) {
			setError("Укажите отчётный год начиная с 2024.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const patientPayments = await fetchPatientPaymentsForTax(selectedPatientId);
			const eligibleIds = patientPayments
				.filter((p) => {
					if (p.status === "refunded" || p.status === "voided" || p.status === "failed") {
						return false;
					}
					if (p.amountKopecks <= 0) return false;
					const dateIso = p.paidAt ?? p.createdAt;
					if (!dateIso) return true;
					return resolveClinicCalendarYear(dateIso, clinicTimezone) === parsedYear;
				})
				.map((p) => p.id);

			if (eligibleIds.length === 0) {
				throw new Error(
					`За ${parsedYear} год по выбранному пациенту не найдено оплаченных чеков для включения в справку.`,
				);
			}

			const trimmedPayer = payerFullNameInput.trim();
			const trimmedTaxCode = taxOfficeCode.trim();
			const res = await prepareTaxDeductionBatch({
				taxYear: parsedYear,
				submissionChannel: "paper_and_xml_zip",
				xmlEncoding,
				...(trimmedTaxCode ? { taxOfficeCode: trimmedTaxCode } : {}),
				items: [
					{
						patientId: selectedPatientId,
						paymentIds: eligibleIds,
						financingKind,
						patientKinshipCode: kinshipCode,
						...(trimmedPayer.length >= 2 ? { payerFullName: trimmedPayer } : {}),
					},
				],
			});
			showToast(`Подготовлено справок: ${res.submissions.length}`, "success", 3500);
			await loadSubMode("tax");
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось подготовить справки для налогового вычета.",
			);
		} finally {
			setBusy(false);
		}
	};

	const closeCorrectionPanel = useCallback(() => {
		setCorrectingId(null);
		setRefundCode1Rub("0");
		setRefundCode2Rub("0");
		setCorrectionReason("Возврат оплаты пациенту");
		setError(null);
	}, []);

	const handleSubmitCorrection = async (submissionId: string, forceCancel999: boolean) => {
		const validated = validateTaxCorrectionAmounts({
			forceCancel999,
			refundCode1Rub,
			refundCode2Rub,
		});
		if (!validated.ok) {
			setError(validated.error);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const trimmedReason = correctionReason.trim();
			await issueTaxDeductionCorrection(submissionId, {
				refundedCode1Kopecks: validated.refundedCode1Kopecks,
				refundedCode2Kopecks: validated.refundedCode2Kopecks,
				forceCancel999,
				...(trimmedReason ? { reason: trimmedReason } : {}),
			});
			closeCorrectionPanel();
			showToast(
				forceCancel999 ? "Справка аннулирована" : "Корректирующая справка сформирована",
				"success",
				3500,
			);
			await loadSubMode("tax");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Не удалось оформить корректировку.");
		} finally {
			setBusy(false);
		}
	};

	const handleBatchSignProtocols = async () => {
		const pendingIds = (slaData?.items ?? [])
			.filter(
				(i) =>
					i.slaState === "within_sla" ||
					i.slaState === "sla_warning" ||
					i.slaState === "sla_breached",
			)
			.slice(0, 20)
			.map((i) => i.outboxId);

		if (pendingIds.length === 0) {
			showToast("Нет протоколов, ожидающих подписи руководителя", "info", 3000);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await batchSignEgiszMo({
				outboxIds: pendingIds,
				signingMode: "server_cli_batch",
			});
			showToast(`Подписано протоколов: ${res.signedCount}`, "success", 3500);
			await loadSubMode("protocols");
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось выполнить пакетное подписание протоколов.",
			);
		} finally {
			setBusy(false);
		}
	};

	const handleRouteMdlp = async () => {
		if (sgtinInput.trim().length < 20) {
			setError("Укажите полный код маркировки упаковки (от 20 символов).");
			return;
		}
		if (disposalReason === "registrar_emergency" && emergencyReason.trim().length < 5) {
			setError("Для резервного списания укажите причину (минимум 5 символов).");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const trimmedEmergencyReason = emergencyReason.trim();
			const res = await routeMdlpBatchDisposal({
				disposalReason,
				emergencyManualMode: disposalReason === "registrar_emergency",
				...(trimmedEmergencyReason ? { emergencyActReason: trimmedEmergencyReason } : {}),
				dispatchImmediately: true,
				items: [
					{
						sgtin: sgtinInput.trim(),
						series: batchNumberInput.trim() || null,
					},
				],
			});
			setMdlpResult(res);
			showToast("Документ маркировки сформирован", "success", 3000);
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось обработать маркировку лекарственного препарата.",
			);
		} finally {
			setBusy(false);
		}
	};

	const handleExportTaxZip = async (submissionId: string) => {
		try {
			await exportTaxSubmissionTksZip(submissionId);
		} catch (err) {
			clientLogger.warn(
				"[MedLegalTaxAndGatewaysTab] Ошибка выгрузки налогового архива",
				err,
				{ module: "MedLegal" },
			);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось скачать архив для отправки в налоговую. Попробуйте повторить.";
			setError(msg);
			showToast(msg, "error", 4000);
		}
	};

	const taxColumns: DenteVirtualColumn<TaxDeductionSubmissionRecord>[] = [
		{
			key: "cert",
			header: "Справка и налогоплательщик",
			render: (row) => (
				<div className="min-w-0">
					<div className="font-medium text-[var(--ink)] truncate">
						№ {row.certificateNumber} ({row.taxYear} г., корр. {row.correctionNumber}) ·{" "}
						{row.payerFullName}
					</div>
					<div className="text-xs text-[var(--ink-muted)] truncate">
						Степень родства: {row.patientKinshipCode === "1" ? "Сам пациент" : `Код ${row.patientKinshipCode}`} ·{" "}
						{row.xmlFileName ?? "Пакет готов"}
					</div>
				</div>
			),
		},
		{
			key: "sums",
			header: "Суммы (Код 1 / Код 2)",
			align: "right",
			render: (row) => (
				<div className="text-xs space-y-0.5">
					<div>
						<DenteMoney kopecks={row.code1Kopecks} size="sm" />
					</div>
					{row.code2Kopecks > 0 ? (
						<div className="text-[var(--ink-muted)]">
							Дорогост.: <DenteMoney kopecks={row.code2Kopecks} size="sm" />
						</div>
					) : null}
				</div>
			),
		},
		{
			key: "status",
			header: "Статус",
			render: (row) => (
				<DenteBadge
					tone={
						row.submissionStatus === "exported_or_sent" || row.submissionStatus === "fns_accepted"
							? "success"
							: row.submissionStatus === "cancelled_999" || row.submissionStatus === "fns_rejected"
								? "danger"
								: "info"
					}
				>
					{formatTaxStatusLabel(row.submissionStatus)}
				</DenteBadge>
			),
		},
		{
			key: "actions",
			header: "Действия",
			align: "right",
			render: (row) => (
				<div className="flex flex-wrap items-center justify-end gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Download className="w-3.5 h-3.5" />}
						onClick={() => void handleExportTaxZip(row.id)}
					>
						Архив
					</DenteButton>
					{row.submissionStatus !== "cancelled_999" &&
					row.submissionStatus !== "superseded_by_correction" ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								if (correctingId === row.id) {
									closeCorrectionPanel();
								} else {
									setRefundCode1Rub("0");
									setRefundCode2Rub("0");
									setCorrectionReason("Возврат оплаты пациенту");
									setError(null);
									setCorrectingId(row.id);
								}
							}}
						>
							Коррекция
						</DenteButton>
					) : null}
				</div>
			),
		},
	];

	const egiszColumns: DenteVirtualColumn<EgiszSlaItem>[] = [
		{
			key: "doc",
			header: "Протокол и срок передачи",
			render: (row) => (
				<div>
					<div className="font-medium text-[var(--ink)]">
						Код формы {row.docTypeNsiCode} · до {formatRuDateTime(row.slaDeadlineAtIso, clinicTimezone)}
					</div>
					{row.flkHumanHint ? (
						<div className="text-xs text-[var(--warn-fg)] mt-0.5">
							{row.flkHumanHint}
						</div>
					) : null}
				</div>
			),
		},
		{
			key: "sla",
			header: "Состояние",
			render: (row) => (
				<DenteBadge
					tone={
						row.slaState === "registered"
							? "success"
							: row.slaState === "sla_breached"
								? "danger"
								: row.slaState === "sla_warning"
									? "warning"
									: "info"
					}
					dot
				>
					{formatEgiszSlaLabel(row.slaState)}
				</DenteBadge>
			),
		},
		{
			key: "rem",
			header: "Остаток времени",
			align: "right",
			render: (row) => (
				<span className="text-xs font-mono text-[var(--ink-2)]">
					{row.remainingMinutes >= 0
						? `${Math.round(row.remainingMinutes / 60)} ч`
						: `Просрочка ${Math.abs(Math.round(row.remainingMinutes / 60))} ч`}
				</span>
			),
		},
	];

	return (
		<div className="space-y-4">
			<DenteSegmented<SubMode>
				value={subMode}
				onChange={setSubMode}
				fullWidth
				options={[
					{ value: "tax", label: "Налоговые справки", shortLabel: "Налоги" },
					{ value: "protocols", label: "Передача протоколов", shortLabel: "Протоколы" },
					{ value: "labeling", label: "Маркировка препаратов", shortLabel: "Маркировка" },
				]}
			/>

			{error ? (
				<div className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
					<span>{error}</span>
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => void loadSubMode(subMode)}>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{subMode === "tax" ? (
				<DenteCard
					title="Справки для налогового вычета"
					subtitle="Вычет, семейные плательщики и рассрочки"
					headerActions={
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={busy}
							leftIcon={<FileSpreadsheet className="w-4 h-4" />}
							onClick={() => void handlePrepareBatch()}
						>
							Подготовить справки
						</DenteButton>
					}
				>
					<div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3 mb-3">
						<DenteInput
							label="Налоговый год"
							type="number"
							value={taxYear}
							onChange={(e) => setTaxYear(e.target.value)}
						/>
						<DenteInput
							label="Код налоговой"
							value={taxOfficeCode}
							onChange={(e) => setTaxOfficeCode(e.target.value)}
							placeholder="7704"
						/>
						{patients.length > 0 ? (
							<div className="col-span-2 sm:col-span-1 min-w-0">
								<DenteSelect
									label="Пациент"
									value={selectedPatientId}
									onChange={setSelectedPatientId}
									options={patients.map((p) => ({
										value: p.id,
										label: p.fullName,
									}))}
								/>
							</div>
						) : (
							<div className="col-span-2 sm:col-span-1 min-w-0">
								<div className="rounded-xl border border-dashed border-[var(--line)] px-3 py-2 text-xs text-[var(--ink-muted)]">
									Откройте этот раздел после загрузки картотеки, чтобы выбрать пациента из списка.
								</div>
							</div>
						)}
						<div className="col-span-2 sm:col-span-1 min-w-0">
							<DenteSelect
								label="Источник оплаты"
								value={financingKind}
								onChange={(v) => {
									if (
										v === "direct_cash_card_sbp" ||
										v === "clinic_internal_installment" ||
										v === "bank_pos_credit" ||
										v === "bank_subsidized_installment"
									) {
										setFinancingKind(v);
									}
								}}
								options={[
									{ value: "direct_cash_card_sbp", label: "Прямая оплата (нал/карта/СБП)" },
									{ value: "clinic_internal_installment", label: "Рассрочка клиники" },
									{ value: "bank_pos_credit", label: "Банковский кредит" },
									{ value: "bank_subsidized_installment", label: "Субсидируемая рассрочка" },
								]}
							/>
						</div>
						<div className="col-span-2 sm:col-span-1 min-w-0">
							<DenteSelect
								label="Родство"
								value={kinshipCode}
								onChange={(v) => {
									if (v === "1" || v === "2" || v === "3" || v === "4") {
										setKinshipCode(v);
									}
								}}
								options={[
									{ value: "1", label: "Сам пациент" },
									{ value: "2", label: "Супруг/супруга" },
									{ value: "3", label: "За родителя" },
									{ value: "4", label: "За ребёнка" },
								]}
							/>
						</div>
						{kinshipCode !== "1" ? (
							<div className="col-span-2 sm:col-span-1 min-w-0">
								<DenteInput
									label="ФИО плательщика (если иной)"
									value={payerFullNameInput}
									onChange={(e) => setPayerFullNameInput(e.target.value)}
									placeholder="Укажите ФИО плательщика"
								/>
							</div>
						) : null}
					</div>

					{correctingId ? (
						<div className="mb-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 p-3 space-y-2.5">
							<div className="text-xs font-semibold text-[var(--ink)]">
								Выпуск корректирующей справки или аннулирование при возврате средств
							</div>
							<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
								<DenteInput
									label="Уменьшение по коду 1, ₽"
									value={refundCode1Rub}
									onChange={(e) => setRefundCode1Rub(e.target.value)}
								/>
								<DenteInput
									label="Уменьшение по коду 2, ₽"
									value={refundCode2Rub}
									onChange={(e) => setRefundCode2Rub(e.target.value)}
								/>
								<DenteInput
									label="Основание корректировки"
									value={correctionReason}
									onChange={(e) => setCorrectionReason(e.target.value)}
								/>
							</div>
							<div className="flex flex-wrap justify-end gap-2">
								<DenteButton type="button" variant="ghost" size="sm" onClick={closeCorrectionPanel}>
									Отмена
								</DenteButton>
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									loading={busy}
									onClick={() => void handleSubmitCorrection(correctingId, true)}
								>
									Аннулировать справку
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={busy}
									onClick={() => void handleSubmitCorrection(correctingId, false)}
								>
									Выпустить корректировку
								</DenteButton>
							</div>
						</div>
					) : null}

					<DenteVirtualTable<TaxDeductionSubmissionRecord>
						rows={submissions}
						columns={taxColumns}
						getRowKey={(row) => row.id}
						containerHeightPx={320}
						ariaLabel="Реестр налоговых справок"
						emptyState={
							<DenteEmptyState
								icon={<FileSpreadsheet className="w-8 h-8" />}
								title="Подготовленных справок за выбранный год нет"
								description="Выберите пациента и нажмите «Подготовить справки», чтобы собрать пакет по оплаченным услугам."
							/>
						}
					/>
				</DenteCard>
			) : null}

			{subMode === "protocols" ? (
				<DenteCard
					title="Монитор передачи протоколов приёма"
					subtitle="Контроль соблюдения сроков передачи подписанных документов и пакетное подписание руководителем"
					headerActions={
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
								onClick={() => void loadSubMode("protocols")}
							>
								Обновить
							</DenteButton>
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								loading={busy}
								leftIcon={<ShieldCheck className="w-4 h-4" />}
								onClick={() => void handleBatchSignProtocols()}
							>
								Подписать ожидающие
							</DenteButton>
						</div>
					}
				>
					{slaData ? (
						<div className="flex flex-wrap items-center gap-2 mb-3">
							<DenteBadge tone="neutral">Всего: {slaData.summary.total}</DenteBadge>
							<DenteBadge tone="success">Передано: {slaData.summary.registered}</DenteBadge>
							<DenteBadge tone="info">В сроке: {slaData.summary.withinSla}</DenteBadge>
							<DenteBadge tone="warning">Истекает срок: {slaData.summary.warning}</DenteBadge>
							<DenteBadge tone="danger">Просрочено: {slaData.summary.breached}</DenteBadge>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setOnlyAlerting((prev) => !prev)}
							>
								{onlyAlerting ? "Показать все записи" : "Только требующие внимания"}
							</DenteButton>
						</div>
					) : null}

					<DenteVirtualTable<EgiszSlaItem>
						rows={slaData?.items ?? []}
						columns={egiszColumns}
						getRowKey={(row) => row.outboxId}
						containerHeightPx={340}
						ariaLabel="Очередь передачи медицинских протоколов"
						emptyState={
							<DenteEmptyState
								icon={<Send className="w-8 h-8" />}
								title="Очередь передачи протоколов пуста"
								description="Протоколы после подписания врачом будут автоматически появляться здесь для контроля сроков."
							/>
						}
					/>
				</DenteCard>
			) : null}

			{subMode === "labeling" ? (
				<DenteCard
					title="Очередь маркировки лекарственных препаратов"
					subtitle="Маршрутизация выбытия препаратов и списания брака с честным отображением готовности шлюза"
					headerActions={
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							loading={busy}
							leftIcon={<PackageCheck className="w-4 h-4" />}
							onClick={() => void handleRouteMdlp()}
						>
							Сформировать списание
						</DenteButton>
					}
				>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
						<DenteSelect
							label="Основание выбытия"
							value={disposalReason}
							onChange={(v) => {
								if (
									v === "medical_care" ||
									v === "registrar_emergency" ||
									v === "defect" ||
									v === "expired" ||
									v === "damage"
								) {
									setDisposalReason(v);
								}
							}}
							options={[
								{ value: "medical_care", label: "Штатное медицинское применение" },
								{ value: "registrar_emergency", label: "Резервное списание без регистратора" },
								{ value: "defect", label: "Производственный брак" },
								{ value: "expired", label: "Истёк срок годности" },
								{ value: "damage", label: "Бой или повреждение" },
							]}
						/>
						<DenteInput
							label="Код маркировки упаковки"
							placeholder="Введите код маркировки с упаковки"
							value={sgtinInput}
							onChange={(e) => setSgtinInput(e.target.value)}
						/>
						<DenteInput
							label="Серия / партия"
							placeholder="Укажите номер серии"
							value={batchNumberInput}
							onChange={(e) => setBatchNumberInput(e.target.value)}
						/>
					</div>

					{disposalReason === "registrar_emergency" ? (
						<div className="mt-3">
							<DenteTextarea
								label="Причина резервного оформления без сканера"
								rows={2}
								value={emergencyReason}
								onChange={(e) => setEmergencyReason(e.target.value)}
								placeholder="Например, плановое обслуживание регистратора выбытия"
							/>
						</div>
					) : null}

					{mdlpResult ? (
						<div className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 text-xs space-y-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="font-semibold text-[var(--ink)]">
									Документ № {mdlpResult.routed.docNum} от {mdlpResult.routed.docDate}
								</span>
								<DenteBadge
									tone={
										mdlpResult.routed.status === "queued_offline_pending_gateway"
											? "warning"
											: "success"
									}
									dot
								>
									{mdlpResult.routed.status === "queued_offline_pending_gateway"
										? "Ожидает подключения шлюза или регистратора"
										: "Готово к отправке"}
								</DenteBadge>
							</div>
							{mdlpResult.routed.offlineHoldReason ? (
								<p className="m-0 text-[var(--ink-muted)]">
									{mdlpResult.routed.offlineHoldReason}
								</p>
							) : null}
						</div>
					) : null}
				</DenteCard>
			) : null}
		</div>
	);
};
