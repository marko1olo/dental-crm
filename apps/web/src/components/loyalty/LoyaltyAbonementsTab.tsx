/**
 * LoyaltyAbonementsTab.tsx — Вкладка «Абонементы» в Студии лояльности.
 * Подключает 4 канонических маршрута:
 * GET /api/loyalty/abonements, POST /api/loyalty/abonements,
 * POST /api/loyalty/abonements/:id/redeem, POST /api/loyalty/abonements/:id/refund.
 */

import React, { useCallback, useEffect, useState } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { Check, Layers, Plus, RefreshCw, RotateCcw } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney";
import {
	createPatientAbonementApi,
	fetchPatientAbonementsApi,
	redeemPatientAbonementApi,
	refundPatientAbonementApi,
	toSafeKopecksInt,
	type AbonementPaymentMethod,
	type PatientAbonementDto,
} from "../../services/loyaltyApi";
import { extractStaffTokenClaims } from "../../lib/denteRequestHeaders";
import { readDenteStaffToken } from "../../lib/safeLocalStorage";
import { clientLogger } from "../../services/logging/clientLogger";
import { useOptionalAppLogicSelector } from "../../contexts/AppLogicContext";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSelect,
} from "../ui";

const PAYMENT_METHOD_OPTIONS: readonly {
	readonly value: AbonementPaymentMethod;
	readonly label: string;
}[] = [
	{ value: "card", label: "Банковская карта" },
	{ value: "cash", label: "Наличные" },
	{ value: "sbp", label: "СБП" },
	{ value: "bank_transfer", label: "Безналичный расчёт" },
];

const REFUND_MODE_OPTIONS = [
	{
		value: "pro_rata_package_price",
		label: "Пропорционально цене пакета",
	},
	{
		value: "deduct_full_list_price_capped_at_paid",
		label: "С вычетом полной прайсовой цены",
	},
] as const;

function parsePaymentMethod(val: string): AbonementPaymentMethod {
	if (
		val === "cash" ||
		val === "card" ||
		val === "sbp" ||
		val === "online" ||
		val === "bank_transfer"
	) {
		return val;
	}
	return "card";
}

function abonementStatusBadge(status: string): {
	readonly label: string;
	readonly tone: "success" | "neutral" | "warning" | "danger";
} {
	switch (status) {
		case "active":
			return { label: "Активен", tone: "success" };
		case "exhausted":
			return { label: "Исчерпан", tone: "neutral" };
		case "expired":
			return { label: "Истёк", tone: "warning" };
		case "refunded":
			return { label: "Возврат", tone: "danger" };
		default:
			return { label: status, tone: "neutral" };
	}
}

export interface LoyaltyAbonementsTabProps {
	readonly patientId: string;
	readonly onMutated?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const LoyaltyAbonementsTab: React.FC<LoyaltyAbonementsTabProps> = ({
	patientId,
	onMutated,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const formatMinorMoney = (minorUnits: number | bigint) =>
		formatMinorDisplayMoney(minorUnits, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			trimWholeFraction: true,
		});
	const activeBranchId = useAppStore(
		(s) =>
			s.activeClinicId ||
			s.dashboard?.clinicSettings?.profile?.organizationId ||
			"",
	);
	const activeDoctorId = useOptionalAppLogicSelector(
		(ctx) => ctx?.activeDoctor?.id ?? "",
	);
	const staffTokenUserId = extractStaffTokenClaims(readDenteStaffToken()).userId ?? "";
	const activeStaffId = activeDoctorId || staffTokenUserId;

	const [items, setItems] = useState<readonly PatientAbonementDto[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [busyKey, setBusyKey] = useState<string | null>(null);

	// Форма оформления абонемента
	const [title, setTitle] = useState("");
	const [totalUnitsInput, setTotalUnitsInput] = useState("");
	const [packagePriceRubInput, setPackagePriceRubInput] = useState("");
	const [listUnitPriceRubInput, setListUnitPriceRubInput] = useState("");
	const [paymentMethod, setPaymentMethod] = useState<AbonementPaymentMethod>("card");
	const [allowFamilyMembers, setAllowFamilyMembers] = useState(false);

	// Инлайн-подтверждение возврата
	const [refundTargetId, setRefundTargetId] = useState<string | null>(null);
	const [refundMode, setRefundMode] = useState<
		"pro_rata_package_price" | "deduct_full_list_price_capped_at_paid"
	>("pro_rata_package_price");
	const [refundReason, setRefundReason] = useState("");

	const loadAbonements = useCallback(async () => {
		if (!patientId.trim()) return;
		setIsLoading(true);
		setLoadError(null);
		try {
			const list = await fetchPatientAbonementsApi({ patientId });
			setItems(list);
		} catch (err: unknown) {
			clientLogger.warn("[LoyaltyAbonementsTab] Load abonements failed", err);
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить абонементы пациента. Повторите попытку.",
			);
		} finally {
			setIsLoading(false);
		}
	}, [patientId]);

	useEffect(() => {
		void loadAbonements();
	}, [loadAbonements]);

	const runStep = async (key: string, task: () => Promise<void>) => {
		setBusyKey(key);
		try {
			await task();
		} catch (err: unknown) {
			clientLogger.warn(`[LoyaltyAbonementsTab] Action ${key} failed`, err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию по абонементу. Повторите попытку.",
				"error",
			);
		} finally {
			setBusyKey(null);
		}
	};

	const handleCreateAbonement = () => {
		const trimmedTitle = title.trim();
		const totalUnits = Number.parseInt(totalUnitsInput, 10);
		const parsedPurchase = parseNonNegativeMajorDraft(packagePriceRubInput, effectiveCurrency);
		const parsedListUnit = parseNonNegativeMajorDraft(listUnitPriceRubInput, effectiveCurrency);

		if (trimmedTitle.length < 2) {
			showToast("Укажите название абонемента, например «Профгигиена × 4»", "warning");
			return;
		}
		if (!Number.isInteger(totalUnits) || totalUnits < 1 || totalUnits > 100) {
			showToast("Укажите количество процедур от 1 до 100", "warning");
			return;
		}
		if (parsedPurchase.kind !== "valid" || parsedPurchase.minorUnits <= 0n) {
			showToast("Укажите стоимость пакета больше нуля", "warning");
			return;
		}
		if (parsedListUnit.kind === "invalid") {
			showToast("Проверьте прайсовую цену одной процедуры", "warning");
			return;
		}
		if (!activeBranchId) {
			showToast("Не выбран филиал клиники для оформления абонемента", "warning");
			return;
		}

		void runStep("create", async () => {
			await createPatientAbonementApi({
				patientId,
				sellingClinicId: activeBranchId,
				title: trimmedTitle,
				totalUnits,
				purchasePriceKopecks: Number(parsedPurchase.minorUnits),
				listPricePerUnitKopecks:
					parsedListUnit.kind === "valid" ? Number(parsedListUnit.minorUnits) : 0,
				paymentMethod,
				allowFamilyMembers,
			});
			setTitle("");
			setTotalUnitsInput("");
			setPackagePriceRubInput("");
			setListUnitPriceRubInput("");
			showToast(`Абонемент «${trimmedTitle}» оформлен`, "success");
			await loadAbonements();
			onMutated?.();
		});
	};

	const handleRedeemUnit = (ab: PatientAbonementDto) => {
		const clinicId = ab.sellingClinicId || activeBranchId;
		if (!clinicId || !activeStaffId) {
			showToast("Выберите врача и филиал для списания визита по абонементу", "warning");
			return;
		}
		void runStep(`redeem_${ab.id}`, async () => {
			const res = await redeemPatientAbonementApi(ab.id, {
				redeemingClinicId: clinicId,
				doctorUserId: activeStaffId,
				patientId,
				unitsToDeduct: 1,
			});
			showToast(
				`Списан 1 визит по абонементу «${ab.title}». Остаток: ${res.remainingUnits}`,
				"success",
			);
			await loadAbonements();
			onMutated?.();
		});
	};

	const handleRefundAbonement = (ab: PatientAbonementDto) => {
		void runStep(`refund_${ab.id}`, async () => {
			const res = await refundPatientAbonementApi(ab.id, {
				calculationMode: refundMode,
				...(refundReason.trim() ? { reasonText: refundReason.trim() } : {}),
			});
			const netKop = toSafeKopecksInt(res.netCashRefundKopecks);
			setRefundTargetId(null);
			setRefundReason("");
			showToast(
				`Возврат по абонементу оформлен: ${formatMinorMoney(netKop)}`,
				"success",
			);
			await loadAbonements();
			onMutated?.();
		});
	};

	return (
		<div className="loyalty-grid-2" data-testid="loyalty-abonements-tab">
			<div className="loyalty-card space-y-3">
				<div className="loyalty-card-title">
					<span>Абонементы пациента</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => void loadAbonements()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
					>
						Обновить
					</DenteButton>
				</div>

				{loadError ? (
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)]">
						<span>{loadError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadAbonements()}
						>
							Повторить
						</DenteButton>
					</div>
				) : null}

				{isLoading && items.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)] py-6 text-center">
						Загружаем абонементы пациента
					</div>
				) : items.length === 0 ? (
					<DenteEmptyState
						icon={<Layers className="w-9 h-9 text-[var(--ink-muted)]" strokeWidth={1.5} />}
						title="Оформленных абонементов пока нет"
						description="Оформите пакет процедур справа — визиты будут списываться без повторной оплаты на кассе."
					/>
				) : (
					<div className="space-y-2.5">
						{items.map((ab) => {
							const badge = abonementStatusBadge(ab.status);
							const priceKop = toSafeKopecksInt(ab.purchasePriceKopecks);
							const isActive = ab.status === "active" && ab.remainingUnits > 0;
							const isRefundingThis = refundTargetId === ab.id;

							return (
								<div
									key={ab.id}
									className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2"
								>
									<div className="flex flex-wrap items-start justify-between gap-2">
										<div className="min-w-0">
											<div className="font-semibold text-sm text-[var(--ink)] truncate">
												{ab.title}
											</div>
											<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2 mt-0.5">
												<span className="font-mono tabular-nums">
													Осталось: {ab.remainingUnits} из {ab.totalUnits}
												</span>
												<span>·</span>
												<DenteMoney
													kopecks={priceKop}
													currencyCode={effectiveCurrency}
													locale={effectiveLocale}
													size="xs"
													emphasize="muted"
												/>
												{ab.allowFamilyMembers ? (
													<>
														<span>·</span>
														<span>Семейный доступ</span>
													</>
												) : null}
											</div>
										</div>
										<DenteBadge tone={badge.tone}>{badge.label}</DenteBadge>
									</div>

									{isActive ? (
										<div className="flex flex-wrap items-center gap-2 pt-1">
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={busyKey === `redeem_${ab.id}`}
												onClick={() => handleRedeemUnit(ab)}
												leftIcon={<Check className="w-3.5 h-3.5" />}
												data-testid={`abonement-redeem-btn-${ab.id}`}
											>
												Списать визит
											</DenteButton>
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() =>
													setRefundTargetId(isRefundingThis ? null : ab.id)
												}
												leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
												data-testid={`abonement-refund-toggle-${ab.id}`}
											>
												Оформить возврат
											</DenteButton>
										</div>
									) : null}

									{isRefundingThis ? (
										<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 space-y-2">
											<DenteSelect
												label="Расчёт возврата"
												value={refundMode}
												onChange={(val) =>
													setRefundMode(
														val === "deduct_full_list_price_capped_at_paid"
															? val
															: "pro_rata_package_price",
													)
												}
												options={[...REFUND_MODE_OPTIONS]}
											/>
											<DenteInput
												label="Причина возврата (необязательно)"
												value={refundReason}
												onChange={(e) => setRefundReason(e.target.value)}
												placeholder="Например, отказ пациента от оставшихся визитов"
											/>
											<div className="flex justify-end gap-2">
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													onClick={() => setRefundTargetId(null)}
												>
													Отмена
												</DenteButton>
												<DenteButton
													type="button"
													variant="destructive"
													size="sm"
													loading={busyKey === `refund_${ab.id}`}
													onClick={() => handleRefundAbonement(ab)}
													data-testid={`abonement-refund-confirm-${ab.id}`}
												>
													Подтвердить возврат
												</DenteButton>
											</div>
										</div>
									) : null}
								</div>
							);
						})}
					</div>
				)}
			</div>

			<div className="loyalty-card space-y-3">
				<div className="loyalty-card-title">
					<span>Новый абонемент</span>
				</div>
				<p className="loyalty-toggle-desc">
					Пакетная предоплата процедур. Выручка распределяется по каждому визиту после его проведения.
				</p>

				<DenteInput
					label="Название пакета"
					value={title}
					onChange={(e) => setTitle(e.target.value)}
					placeholder="Например, Профгигиена × 4"
					data-testid="abonement-title-input"
				/>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					<DenteInput
						type="number"
						label="Процедур"
						value={totalUnitsInput}
						onChange={(e) => setTotalUnitsInput(e.target.value)}
						placeholder="4"
					/>
					<DenteInput
						type="number"
						min="0"
						step={inputMeta.step}
						inputMode={inputMeta.inputMode}
						label={`Цена пакета, ${inputMeta.symbol}`}
						value={packagePriceRubInput}
						onChange={(e) => setPackagePriceRubInput(e.target.value)}
						placeholder={effectiveCurrency === "RUB" ? "16000" : inputMeta.placeholder}
					/>
					<DenteInput
						type="number"
						min="0"
						step={inputMeta.step}
						inputMode={inputMeta.inputMode}
						label={`Прайс за 1 шт., ${inputMeta.symbol}`}
						value={listUnitPriceRubInput}
						onChange={(e) => setListUnitPriceRubInput(e.target.value)}
						placeholder={effectiveCurrency === "RUB" ? "4500" : inputMeta.placeholder}
					/>
				</div>

				<DenteSelect
					label="Способ оплаты"
					value={paymentMethod}
					onChange={(val) => setPaymentMethod(parsePaymentMethod(val))}
					options={[...PAYMENT_METHOD_OPTIONS]}
				/>

				<DenteCheckbox
					checked={allowFamilyMembers}
					onCheckedChange={setAllowFamilyMembers}
					label="Разрешить списание членам семьи"
				/>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					className="loyalty-primary-cta w-full"
					loading={busyKey === "create"}
					onClick={handleCreateAbonement}
					leftIcon={<Plus className="w-4 h-4" />}
					data-testid="abonement-create-submit-btn"
				>
					Оформить абонемент
				</DenteButton>
			</div>
		</div>
	);
};
