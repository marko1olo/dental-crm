import React, { useCallback, useEffect, useState } from "react";
import {
	generateUuidV7,
	type CrptMarkingValidationResponse,
	type PaymentExecutionSagaDto,
	type PaymentSagaChannel,
	type PaymentSagaState,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	AlertTriangle,
	CheckCircle2,
	CreditCard,
	RefreshCw,
	ScanBarcode,
	ShieldCheck,
	XCircle,
} from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton, DenteInput, DenteMoney, DenteSelect, DenteTextarea } from "../../ui";
import {
	confirmPaymentSagaTerminalRequest,
	fetchPatientsForShiftSaga,
	initiatePaymentSagaRequest,
	loadStoredPaymentSagas,
	PAYMENT_SAGA_CHANNELS,
	reconcilePaymentSagaRequest,
	saveStoredPaymentSagas,
	validateFiscalMarkingCodes,
	type SagaPatientOption,
} from "./shiftClosingApi";

function describeSagaState(state: PaymentSagaState): {
	readonly label: string;
	readonly toneClass: string;
} {
	switch (state) {
		case "COMPLETED":
		case "LEDGER_COMMITTED":
			return {
				label: "Проведено и закрыто",
				toneClass: "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]",
			};
		case "TERMINAL_APPROVED":
		case "FISCAL_PRINTING":
			return {
				label: "Одобрено терминалом",
				toneClass: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]",
			};
		case "FISCAL_DEFERRED":
			return {
				label: "Чек в отложенной очереди",
				toneClass: "bg-[var(--warning-soft)] text-[var(--warning-ink,var(--warning))] border-[var(--warning)]/30",
			};
		case "RECONCILING_CRASH":
			return {
				label: "Сверка после обрыва связи",
				toneClass: "bg-[var(--warning-soft)] text-[var(--warning-ink,var(--warning))] border-[var(--warning)]/30",
			};
		case "NEEDS_MANUAL_RECONCILIATION":
			return {
				label: "Нужна сверка по слипу",
				toneClass: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/30",
			};
		case "TERMINAL_DECLINED":
			return {
				label: "Отказ терминала",
				toneClass: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/30",
			};
		default:
			return {
				label: "Ожидает ответа терминала",
				toneClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
			};
	}
}

export interface PaymentSagaAndMarkingPanelProps {
	readonly isOpen: boolean;
	readonly defaultExpanded?: boolean | undefined;
	readonly hideCollapseToggle?: boolean | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const PaymentSagaAndMarkingPanel: React.FC<PaymentSagaAndMarkingPanelProps> = ({
	isOpen,
	defaultExpanded = false,
	hideCollapseToggle = false,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const [isExpanded, setIsExpanded] = useState(defaultExpanded);
	const [patients, setPatients] = useState<SagaPatientOption[]>([]);
	const [patientsLoadError, setPatientsLoadError] = useState<string | null>(null);
	const [selectedPatientId, setSelectedPatientId] = useState("");
	const [channel, setChannel] = useState<PaymentSagaChannel>("pos_sb_pilot");
	const [amountRub, setAmountRub] = useState("1500");
	const [purpose, setPurpose] = useState("Оплата стоматологических услуг");
	const [sagas, setSagas] = useState<PaymentExecutionSagaDto[]>(() => loadStoredPaymentSagas());
	const [reconcileSagaIdInput, setReconcileSagaIdInput] = useState("");
	const [rrnInput, setRrnInput] = useState("");
	const [authCodeInput, setAuthCodeInput] = useState("");
	const [sagaBusyId, setSagaBusyId] = useState<string | null>(null);
	const [isInitiating, setIsInitiating] = useState(false);
	const [sagaError, setSagaError] = useState<string | null>(null);

	// Тихая проверка маркировки (не блокирует закрытие смены по мандату 8e)
	const [markingInput, setMarkingInput] = useState("");
	const [isCheckingMarking, setIsCheckingMarking] = useState(false);
	const [markingResult, setMarkingResult] = useState<CrptMarkingValidationResponse | null>(null);
	const [markingError, setMarkingError] = useState<string | null>(null);

	const loadPatients = useCallback(async (isActiveRef?: { current: boolean }) => {
		setPatientsLoadError(null);
		try {
			const list = await fetchPatientsForShiftSaga();
			if (isActiveRef && !isActiveRef.current) return;
			setPatients(list);
			const first = list[0];
			if (first) {
				setSelectedPatientId((prev) => prev || first.id);
			}
		} catch (err: unknown) {
			if (isActiveRef && !isActiveRef.current) return;
			const message =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить список пациентов";
			clientLogger.warn(
				"[PaymentSagaAndMarkingPanel] Ошибка загрузки пациентов",
				err,
				{ module: "Shift" },
			);
			setPatients([]);
			setPatientsLoadError(message);
		}
	}, []);

	useEffect(() => {
		if (!isOpen) return;
		const isActiveRef = { current: true };
		void loadPatients(isActiveRef);
		return () => {
			isActiveRef.current = false;
		};
	}, [isOpen, loadPatients]);

	const upsertSaga = (nextSaga: PaymentExecutionSagaDto) => {
		setSagas((prev) => {
			const updated = [nextSaga, ...prev.filter((item) => item.id !== nextSaga.id)].slice(0, 15);
			saveStoredPaymentSagas(updated);
			return updated;
		});
	};

	const handleInitiateSaga = async () => {
		const patientId = selectedPatientId.trim();
		if (!patientId) {
			setSagaError("Выберите пациента из списка для запуска терминальной операции.");
			return;
		}
		const parsedAmount = parseNonNegativeMajorDraft(amountRub, effectiveCurrency);
		if (parsedAmount.kind !== "valid") {
			setSagaError(`Укажите сумму операции цифрами, например ${inputMeta.example}.`);
			return;
		}
		const amountKopecks = Number(parsedAmount.minorUnits);
		if (!Number.isSafeInteger(amountKopecks) || amountKopecks <= 0) {
			setSagaError("Укажите положительную сумму операции.");
			return;
		}

		setIsInitiating(true);
		setSagaError(null);
		try {
			const res = await initiatePaymentSagaRequest({
				patientId,
				clientMutationId: generateUuidV7(),
				operationKind: "sale",
				paymentChannel: channel,
				amountKopecks,
				purpose: purpose.trim() || "Оплата приёма",
			});
			upsertSaga(res.saga);
		} catch (err: unknown) {
			setSagaError(err instanceof Error ? err.message : "Ошибка запуска платёжной операции");
		} finally {
			setIsInitiating(false);
		}
	};

	const handleReconcileSaga = async (targetSagaId: string) => {
		const cleanId = targetSagaId.trim();
		if (!cleanId) return;
		setSagaBusyId(cleanId);
		setSagaError(null);
		try {
			const updated = await reconcilePaymentSagaRequest(cleanId);
			upsertSaga(updated);
			setReconcileSagaIdInput("");
		} catch (err: unknown) {
			setSagaError(err instanceof Error ? err.message : "Ошибка сверки статуса терминала");
		} finally {
			setSagaBusyId(null);
		}
	};

	const handleConfirmTerminal = async (sagaId: string, approved: boolean) => {
		setSagaBusyId(sagaId);
		setSagaError(null);
		try {
			const updated = await confirmPaymentSagaTerminalRequest(sagaId, {
				approved,
				...(approved && rrnInput.trim() ? { rrn: rrnInput.trim() } : {}),
				...(approved && authCodeInput.trim() ? { authCode: authCodeInput.trim() } : {}),
				...(!approved ? { errorMessage: "Отменено кассиром по данным слипа терминала" } : {}),
				deferFiscalOnOffline: true,
			});
			upsertSaga(updated);
		} catch (err: unknown) {
			setSagaError(err instanceof Error ? err.message : "Ошибка подтверждения операции терминала");
		} finally {
			setSagaBusyId(null);
		}
	};

	const handleValidateMarking = async () => {
		const codes = markingInput
			.split(/[\r\n,;]+/)
			.map((line) => line.trim())
			.filter((line) => line.length >= 4);
		if (codes.length === 0) {
			setMarkingError("Введите или отсканируйте хотя бы один код маркировки (от 4 символов).");
			return;
		}
		setIsCheckingMarking(true);
		setMarkingError(null);
		try {
			const report = await validateFiscalMarkingCodes(codes);
			setMarkingResult(report);
		} catch (err: unknown) {
			setMarkingError(err instanceof Error ? err.message : "Не удалось проверить маркировку");
		} finally {
			setIsCheckingMarking(false);
		}
	};

	const pendingReconcileCount = sagas.filter(
		(s) =>
			s.state === "TERMINAL_PENDING" ||
			s.state === "RECONCILING_CRASH" ||
			s.state === "NEEDS_MANUAL_RECONCILIATION",
	).length;

	return (
		<div
			className={
				hideCollapseToggle
					? "space-y-2.5"
					: "p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3"
			}
			data-testid="shift-payment-saga-and-marking-panel"
		>
			{!hideCollapseToggle && (
				<div className="flex items-center justify-between gap-2">
					<div className="min-w-0">
						<div className="text-xs sm:text-sm font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<CreditCard className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
							<span>Сверка обрывов терминала и маркировки</span>
							{pendingReconcileCount > 0 && (
								<span className="h-5 px-2 rounded-full bg-[var(--warning-soft)] text-[var(--warning-ink,var(--warning))] text-xs font-semibold inline-flex items-center">
									{pendingReconcileCount}
								</span>
							)}
						</div>
						<p className="text-xs text-[var(--ink-muted)] mt-0.5">
							Восстановление зависших оплат СБП и банковского терминала без дублирования чеков
						</p>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsExpanded((prev) => !prev)}
						className="max-md:min-h-[44px] shrink-0"
						data-testid="btn-toggle-saga-marking-panel"
					>
						{isExpanded ? "Свернуть" : "Открыть сверку"}
					</DenteButton>
				</div>
			)}

			{isExpanded && (
				<div className={hideCollapseToggle ? "space-y-3" : "pt-3 border-t border-[var(--line)] space-y-3"}>
					{/* Запуск новой или сверка зависшей операции терминала */}
					<div className="space-y-2">
						{patientsLoadError && (
							<div
								className="p-2.5 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-xs text-[var(--danger)] flex flex-wrap items-center justify-between gap-2"
								role="alert"
								data-testid="saga-patients-load-error"
							>
								<div className="flex items-center gap-2 min-w-0">
									<AlertTriangle className="w-4 h-4 shrink-0" />
									<span>{patientsLoadError}</span>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void loadPatients()}
								>
									Повторить
								</DenteButton>
							</div>
						)}

						<DenteSelect
							label="Пациент"
							value={selectedPatientId}
							onChange={(val) => setSelectedPatientId(val)}
							ariaLabel="Пациент для терминальной операции"
							options={
								patients.length === 0
									? [{ value: "", label: patientsLoadError ? "Ошибка загрузки списка" : "Список пациентов пуст" }]
									: patients.map((p) => ({
											value: p.id,
											label: p.fullName,
										}))
							}
						/>
						<div className="grid grid-cols-2 gap-2">
							<DenteSelect
								label="Канал оплаты"
								value={channel}
								onChange={(val) => {
									const next = PAYMENT_SAGA_CHANNELS.find((c) => c.value === val);
									if (next) setChannel(next.value);
								}}
								ariaLabel="Канал терминальной оплаты"
								options={PAYMENT_SAGA_CHANNELS.map((c) => ({
									value: c.value,
									label: c.label,
								}))}
							/>
							<DenteInput
								label={`Сумма (${inputMeta.symbol})`}
								type="text"
								inputMode={inputMeta.inputMode}
								placeholder={inputMeta.placeholder}
								value={amountRub}
								onChange={(e) => setAmountRub(e.target.value)}
								aria-label="Сумма терминальной операции"
							/>
						</div>

						<div className="flex flex-wrap items-center gap-2">
							<DenteInput
								type="text"
								value={purpose}
								onChange={(e) => setPurpose(e.target.value)}
								placeholder="Назначение платежа"
								className="flex-1 min-w-[180px]"
								aria-label="Назначение платежа"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isInitiating}
								onClick={() => void handleInitiateSaga()}
								className="max-md:min-h-[44px] shrink-0"
								data-testid="btn-initiate-payment-saga"
							>
								Провести через терминал
							</DenteButton>
						</div>

						<div className="flex flex-wrap items-center gap-2">
							<DenteInput
								type="text"
								value={reconcileSagaIdInput}
								onChange={(e) => setReconcileSagaIdInput(e.target.value)}
								placeholder="Код операции терминала"
								className="flex-1 min-w-[200px]"
								aria-label="Код операции терминала"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={Boolean(sagaBusyId && sagaBusyId === reconcileSagaIdInput.trim())}
								onClick={() => void handleReconcileSaga(reconcileSagaIdInput)}
								className="max-md:min-h-[44px] shrink-0"
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
								data-testid="btn-reconcile-by-id"
							>
								Сверить сбой
							</DenteButton>
						</div>

						{sagaError && (
							<div className="p-2.5 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-xs text-[var(--danger)] flex items-center gap-2">
								<AlertTriangle className="w-4 h-4 shrink-0" />
								<span>{sagaError}</span>
							</div>
						)}

						{sagas.length > 0 && (
							<div className="space-y-2" data-testid="payment-saga-list">
								{sagas.map((saga) => {
									const badge = describeSagaState(saga.state);
									const needsManualOrPending =
										saga.state === "INITIATED" ||
										saga.state === "TERMINAL_PENDING" ||
										saga.state === "RECONCILING_CRASH" ||
										saga.state === "NEEDS_MANUAL_RECONCILIATION";
									const isBusy = sagaBusyId === saga.id;

									return (
										<div
											key={saga.id}
											className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2"
											data-testid={`payment-saga-item-${saga.id}`}
										>
											<div className="flex flex-wrap items-center justify-between gap-2">
												<div className="flex items-center gap-2 min-w-0">
													<DenteMoney
														kopecks={saga.amountKopecks}
														currencyCode={effectiveCurrency}
														locale={effectiveLocale}
														size="sm"
														align="left"
														showKopecks
														className="font-semibold"
													/>
													<span className="text-xs text-[var(--ink-muted)] truncate">
														{PAYMENT_SAGA_CHANNELS.find((c) => c.value === saga.paymentChannel)?.label ??
															saga.paymentChannel}
													</span>
												</div>
												<span
													className={`h-6 px-2.5 rounded-full border text-xs font-medium inline-flex items-center ${badge.toneClass}`}
													data-saga-state={saga.state}
												>
													{badge.label}
												</span>
											</div>

											{saga.lastError && (
												<p className="text-xs text-[var(--warning-ink,var(--warning))] m-0">
													{saga.lastError}
												</p>
											)}

											{needsManualOrPending && (
												<div className="space-y-2 pt-1">
													<div className="grid grid-cols-2 gap-2">
														<DenteInput
															type="text"
															value={rrnInput}
															onChange={(e) => setRrnInput(e.target.value)}
															placeholder="Номер ссылки со слипа"
															aria-label="Номер ссылки со слипа"
														/>
														<DenteInput
															type="text"
															value={authCodeInput}
															onChange={(e) => setAuthCodeInput(e.target.value)}
															placeholder="Код авторизации"
															aria-label="Код авторизации"
														/>
													</div>
													<div className="flex flex-wrap items-center gap-2">
														<DenteButton
															type="button"
															variant="secondary"
															size="sm"
															loading={isBusy}
															onClick={() => void handleReconcileSaga(saga.id)}
															className="max-md:min-h-[44px]"
															data-testid={`btn-reconcile-saga-${saga.id}`}
														>
															Запросить сверку
														</DenteButton>
														<DenteButton
															type="button"
															variant="secondary"
															size="sm"
															loading={isBusy}
															onClick={() => void handleConfirmTerminal(saga.id, true)}
															className="max-md:min-h-[44px]"
															leftIcon={<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
															data-testid={`btn-confirm-saga-approved-${saga.id}`}
														>
															Оплата прошла по слипу
														</DenteButton>
														<DenteButton
															type="button"
															variant="ghost"
															size="sm"
															loading={isBusy}
															onClick={() => void handleConfirmTerminal(saga.id, false)}
															className="max-md:min-h-[44px]"
															leftIcon={<XCircle className="w-3.5 h-3.5 shrink-0" />}
															data-testid={`btn-confirm-saga-declined-${saga.id}`}
														>
															Отмена на терминале
														</DenteButton>
													</div>
												</div>
											)}
										</div>
									);
								})}
							</div>
						)}
					</div>

					{/* Тихая неблокирующая проверка маркировки */}
					<div className="pt-2.5 border-t border-[var(--line)] space-y-1.5">
						<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<ScanBarcode className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
							<span>Маркировка (не блокирует закрытие смены)</span>
						</div>

						<div className="flex flex-wrap items-center gap-2">
							<DenteTextarea
								rows={1}
								value={markingInput}
								onChange={(e) => setMarkingInput(e.target.value)}
								placeholder="Отсканируйте код маркировки (по одному в строке)"
								containerClassName="flex-1 min-w-[180px]"
								className="min-h-[44px] md:min-h-[36px] font-mono text-xs"
								aria-label="Коды маркировки для проверки"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isCheckingMarking}
								onClick={() => void handleValidateMarking()}
								className="max-md:min-h-[44px] shrink-0"
								data-testid="btn-validate-marking-codes"
							>
								Проверить коды
							</DenteButton>
						</div>

						{markingError && (
							<div className="text-xs text-[var(--warning-ink,var(--warning))]">
								{markingError}
							</div>
						)}

						{markingResult && (
							<div
								className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5 text-xs"
								data-testid="marking-validation-result"
							>
								<div className="flex items-center gap-1.5 font-medium">
									<ShieldCheck className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
									<span>
										{markingResult.allAllowed
											? "Все коды разрешены к отпуску"
											: "Есть замечания по отдельным кодам — допустим отпуск с уведомлением"}
									</span>
								</div>
								{markingResult.results.map((item) => (
									<div
										key={item.reqId}
										className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]"
									>
										<span className="font-mono truncate">{item.code}</span>
										<span
											className={
												item.isAllowed
													? "text-[var(--success-ink)] font-medium shrink-0"
													: "text-[var(--warning-ink,var(--warning))] font-medium shrink-0"
											}
										>
											{item.isAllowed
												? item.checkMode === "local_module"
													? "Разрешён (локальный модуль)"
													: "Разрешён"
												: item.blockReason || "Требует внимания"}
										</span>
									</div>
								))}
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	);
};
