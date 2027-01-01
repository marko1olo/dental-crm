import React, { useRef, useState } from "react";
import { generateUuidV7, type WorldCurrencyCode } from "@dental/shared";
import { RefreshCw, RotateCcw, Wifi } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney.js";
import { requireSafeKopecksNumber } from "../../utils/strictNumberParsing.js";
import {
	fetchAcquiringPaymentStatusApi,
	probeAcquiringProviderApi,
	refundAcquiringPaymentApi,
	type AcquiringPaymentStatusResponse,
	type AcquiringProbeResponse,
	type AcquiringProviderCodeClient,
} from "../../services/cashboxApi.js";
import { showToast } from "../GlobalToast.js";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteMoney,
	DenteSelect,
} from "../ui";

export const ACQUIRING_GATEWAY_OPTIONS: readonly {
	readonly value: AcquiringProviderCodeClient;
	readonly label: string;
}[] = [
	{ value: "tbank", label: "Т-Банк" },
	{ value: "yookassa", label: "ЮKassa" },
	{ value: "alfa", label: "Альфа-Банк" },
	{ value: "tochka", label: "Точка Банк" },
	{ value: "sberbank", label: "Сбербанк" },
];

const ACQUIRING_STATUS_LABELS_RU: Readonly<Record<string, string>> = {
	paid: "Оплачено",
	succeeded: "Оплачено",
	authorized: "Одобрено банком",
	pending: "Ожидает оплаты",
	waiting_for_capture: "Ожидает подтверждения",
	refund_pending: "Возврат обрабатывается",
	refunded: "Возвращено",
	partial_refund: "Частичный возврат",
	partial_refunded: "Частичный возврат",
	partially_refunded: "Частичный возврат",
	expired: "Истёк срок оплаты",
	rejected: "Отклонено банком",
	canceled: "Отменено",
	cancelled: "Отменено",
	failed: "Ошибка оплаты",
	needs_manual_reconciliation: "Требуется сверка",
};

export function formatAcquiringStatusRu(status: string): string {
	const normalized = status.trim().toLowerCase();
	return ACQUIRING_STATUS_LABELS_RU[normalized] ?? "Неизвестный статус";
}

function isGatewayProvider(value: string): value is AcquiringProviderCodeClient {
	return ACQUIRING_GATEWAY_OPTIONS.some((opt) => opt.value === value);
}

function parseSafeWholeKopecksBigInt(value: unknown): bigint | null {
	if (typeof value === "bigint") return value;
	if (typeof value === "number") {
		return Number.isSafeInteger(value) ? BigInt(value) : null;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		return /^-?\d+$/.test(trimmed) ? BigInt(trimmed) : null;
	}
	return null;
}

export interface AcquiringGatewayControlPanelProps {
	readonly initialBankProvider?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const AcquiringGatewayControlPanel: React.FC<
	AcquiringGatewayControlPanelProps
> = ({ initialBankProvider, currencyCode, locale }) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const [provider, setProvider] = useState<AcquiringProviderCodeClient>(() =>
		initialBankProvider && isGatewayProvider(initialBankProvider)
			? initialBankProvider
			: "tbank",
	);
	const [probeResult, setProbeResult] = useState<AcquiringProbeResponse | null>(
		null,
	);
	const [isProbing, setIsProbing] = useState(false);

	const [paymentRef, setPaymentRef] = useState("");
	const [paymentStatus, setPaymentStatus] =
		useState<AcquiringPaymentStatusResponse | null>(null);
	const [isCheckingStatus, setIsCheckingStatus] = useState(false);

	const [refundRubInput, setRefundRubInput] = useState("");
	const [refundReason, setRefundReason] = useState("Возврат по просьбе пациента");
	const [isRefunding, setIsRefunding] = useState(false);
	const [fiscalizationOwnerLabel, setFiscalizationOwnerLabel] = useState<string | null>(null);
	const pendingRefundKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

	const handleProviderChange = (val: string) => {
		if (!isGatewayProvider(val) || val === provider) return;
		setProvider(val);
		setProbeResult(null);
		setPaymentRef("");
		setPaymentStatus(null);
		setRefundRubInput("");
		setFiscalizationOwnerLabel(null);
		pendingRefundKeyRef.current = null;
	};

	const handleProbeProvider = async () => {
		setIsProbing(true);
		try {
			const res = await probeAcquiringProviderApi(provider);
			setProbeResult(res);
			showToast(
				res.humanMessageRu ||
					(res.ok
						? "Связь с банком-эквайером подтверждена"
						: "Не удалось установить связь с банком"),
				res.ok ? "success" : "warning",
			);
		} catch (err) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить связь с банком. Повторите попытку.";
			setProbeResult({ ok: false, humanMessageRu: msg });
			showToast(msg, "error");
		} finally {
			setIsProbing(false);
		}
	};

	const handleCheckStatus = async () => {
		const trimmed = paymentRef.trim();
		if (!trimmed) {
			showToast("Укажите номер банковской операции для проверки статуса", "warning");
			return;
		}
		setIsCheckingStatus(true);
		try {
			const res = await fetchAcquiringPaymentStatusApi(provider, trimmed);
			setPaymentStatus(res);
			showToast(`Статус операции обновлён: ${formatAcquiringStatusRu(res.status)}`, "success");
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось получить статус банковской операции",
				"error",
			);
		} finally {
			setIsCheckingStatus(false);
		}
	};

	const handleRefundPayment = async () => {
		const trimmed = paymentRef.trim();
		if (!trimmed) {
			showToast("Укажите номер банковской операции для возврата", "warning");
			return;
		}
		const parsedRefund = parseNonNegativeMajorDraft(refundRubInput, effectiveCurrency);
		if (parsedRefund.kind !== "valid" || parsedRefund.minorUnits <= 0n) {
			const precisionMsg =
				inputMeta.minorUnitDigits === 0
					? "Введите целую сумму возврата больше нуля"
					: inputMeta.minorUnitDigits === 3
						? "Введите сумму возврата больше нуля (не более трёх знаков после запятой)"
						: "Введите сумму возврата больше нуля (не более двух знаков после запятой)";
			showToast(precisionMsg, "warning");
			return;
		}
		const refundKopecks = requireSafeKopecksNumber(parsedRefund.minorUnits, "refundKopecks");
		const normalizedReason = refundReason.trim() || "Возврат по просьбе пациента";
		const attemptFingerprint = `${provider}:${trimmed}:${refundKopecks}:${normalizedReason}`;
		const idempotencyKey =
			pendingRefundKeyRef.current?.fingerprint === attemptFingerprint
				? pendingRefundKeyRef.current.key
				: generateUuidV7();
		pendingRefundKeyRef.current = { fingerprint: attemptFingerprint, key: idempotencyKey };

		setIsRefunding(true);
		let refundSucceeded = false;
		try {
			const res = await refundAcquiringPaymentApi(
				provider,
				trimmed,
				{
					refundKopecks,
					reason: normalizedReason,
				},
				{ idempotencyKey },
			);
			refundSucceeded = true;
			pendingRefundKeyRef.current = null;
			setFiscalizationOwnerLabel(
				res.fiscalizationOwner === "acquirer_cloud_kkt"
					? "Чек возврата формирует банк (облачная касса)"
					: res.fiscalizationOwner === "local_kkt"
						? "Чек возврата поставлен в локальную кассу клиники"
						: null,
			);
			showToast(
				`Возврат отправлен в банк (${formatAcquiringStatusRu(res.status)})`,
				"success",
			);
		} catch (err) {
			showToast(
				err instanceof Error ? err.message : "Не удалось оформить возврат через банк",
				"error",
			);
		} finally {
			setIsRefunding(false);
		}

		if (!refundSucceeded) return;

		try {
			const refreshed = await fetchAcquiringPaymentStatusApi(provider, trimmed);
			setPaymentStatus(refreshed);
		} catch (refreshErr) {
			showToast(
				refreshErr instanceof Error
					? `Возврат проведён, но статус не обновился: ${refreshErr.message}. Нажмите «Проверить статус».`
					: "Возврат проведён, но не удалось обновить статус операции. Нажмите «Проверить статус».",
				"warning",
			);
		}
	};

	return (
		<details
			className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-3"
			data-testid="acquiring-gateway-control-panel"
		>
			<summary className="cursor-pointer select-none flex items-center justify-between gap-3 text-sm font-semibold text-[var(--ink)]">
				<span>Онлайн-терминал: связь, статус и возврат</span>
				{probeResult && (
					<DenteBadge tone={probeResult.ok ? "success" : "warning"}>
						{probeResult.ok ? "Связь есть" : "Нет связи"}
					</DenteBadge>
				)}
			</summary>

			<div className="pt-3 border-t border-[var(--line-subtle)] space-y-3">
				<div className="flex flex-col sm:flex-row sm:items-end gap-3">
					<div className="flex-1 min-w-0">
						<DenteSelect
							label="Платёжный шлюз"
							value={provider}
							onChange={handleProviderChange}
							options={[...ACQUIRING_GATEWAY_OPTIONS]}
							testId="select-acquiring-gateway-provider"
						/>
					</div>
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						className="max-md:min-h-[44px]"
						leftIcon={<Wifi className="w-4 h-4" />}
						onClick={() => void handleProbeProvider()}
						loading={isProbing}
						clinicalAutonomy
						data-testid="btn-acquiring-probe"
					>
						{isProbing ? "Проверяем связь" : "Проверить связь"}
					</DenteButton>
				</div>

				{probeResult?.humanMessageRu && (
					<p className="text-xs text-[var(--ink-muted)] m-0">
						{probeResult.humanMessageRu}
					</p>
				)}

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
					<DenteInput
						label="Номер операции в банке"
						value={paymentRef}
						onChange={(e) => setPaymentRef(e.target.value)}
						placeholder="Номер из чека или выписки банка"
						data-testid="input-acquiring-payment-ref"
					/>
					<DenteInput
						label={`Сумма возврата, ${inputMeta.symbol}`}
						inputMode={inputMeta.inputMode}
						value={refundRubInput}
						onChange={(e) => setRefundRubInput(e.target.value)}
						placeholder={effectiveCurrency === "RUB" ? "1500" : inputMeta.example}
						className="text-right font-sans tabular-nums"
						data-testid="input-acquiring-refund-rub"
					/>
					<DenteInput
						label="Причина возврата"
						value={refundReason}
						onChange={(e) => setRefundReason(e.target.value)}
						placeholder="Отмена услуги"
						data-testid="input-acquiring-refund-reason"
					/>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						className="max-md:min-h-[44px]"
						leftIcon={<RefreshCw className="w-4 h-4" />}
						onClick={() => void handleCheckStatus()}
						loading={isCheckingStatus}
						clinicalAutonomy
						data-testid="btn-acquiring-check-status"
					>
						{isCheckingStatus ? "Запрашиваем статус" : "Проверить статус"}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						className="max-md:min-h-[44px]"
						leftIcon={<RotateCcw className="w-4 h-4" />}
						onClick={() => void handleRefundPayment()}
						loading={isRefunding}
						clinicalAutonomy
						data-testid="btn-acquiring-refund"
					>
						{isRefunding ? "Оформляем возврат" : "Оформить возврат"}
					</DenteButton>
				</div>

				{fiscalizationOwnerLabel && (
					<p className="text-xs text-[var(--ink-muted)] m-0" data-testid="acquiring-fiscal-owner">
						{fiscalizationOwnerLabel}
					</p>
				)}

				{paymentStatus && (() => {
					const paidKopecksBigInt = parseSafeWholeKopecksBigInt(paymentStatus.paidKopecks);
					return (
						<div
							className="px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs"
							data-testid="acquiring-status-result"
						>
							<span className="text-[var(--ink)]">
								Операция {paymentStatus.providerPaymentId} · статус:{" "}
								<strong>{formatAcquiringStatusRu(paymentStatus.status)}</strong>
							</span>
							{paidKopecksBigInt !== null ? (
								<DenteMoney
									kopecks={paidKopecksBigInt}
									currencyCode={effectiveCurrency}
									locale={effectiveLocale}
									showKopecks
									size="sm"
								/>
							) : (
								<span className="text-[var(--ink-muted)]">—</span>
							)}
						</div>
					);
				})()}
			</div>
		</details>
	);
};
