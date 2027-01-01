/**
 * LabSettlementActsPanel.tsx — Быстрая сверка и оплата актов ЗТЛ в 1 действие.
 *
 * Все суммы в целых копейках (<DenteMoney />). Пустые строки скрыты по умолчанию.
 */

import React, { useMemo, useState } from "react";
import { CreditCard, FilePlus2, RefreshCw } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatCompactMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteMoney,
	DenteSelect,
	DenteSkeleton,
	DenteVirtualTable,
	type DenteSelectOption,
	type DenteVirtualColumn,
} from "../ui/index.js";
import type { LabSettlementActDto } from "./exchange/labExchangeSchemas.js";
import {
	useApproveLabSettlementActMutation,
	useGenerateLabSettlementActMutation,
	useLabPartnersQuery,
	useLabSettlementActsQuery,
	useReconcileLabSettlementActMutation,
} from "./exchange/useLabExchangeApi.js";

function resolveClinicTz(clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

export function currentPeriodYm(
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): string {
	return getClinicTodayYmd(resolveClinicTz(clinicTimezone), referenceDate).slice(0, 7);
}

const RU_MONTH_NAMES = [
	"Январь",
	"Февраль",
	"Март",
	"Апрель",
	"Май",
	"Июнь",
	"Июль",
	"Август",
	"Сентябрь",
	"Октябрь",
	"Ноябрь",
	"Декабрь",
] as const;

export function buildRussianPeriodOptions(
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): readonly DenteSelectOption[] {
	const todayYmd = getClinicTodayYmd(resolveClinicTz(clinicTimezone), referenceDate);
	const [baseYear = 2026, baseMonth = 1] = todayYmd.split("-").map(Number);
	const options: DenteSelectOption[] = [];
	for (let offset = 0; offset < 12; offset += 1) {
		const dt = new Date(Date.UTC(baseYear, baseMonth - 1 - offset, 1));
		const y = dt.getUTCFullYear();
		const mIdx = dt.getUTCMonth();
		const ym = `${y}-${String(mIdx + 1).padStart(2, "0")}`;
		const monthLabel = RU_MONTH_NAMES[mIdx] ?? ym;
		options.push({ value: ym, label: `${monthLabel} ${y}` });
	}
	return options;
}

function isZeroAct(act: LabSettlementActDto): boolean {
	return (
		act.grossCostKopecks === 0 &&
		act.warrantyDeductionKopecks === 0 &&
		act.netPayableKopecks === 0
	);
}

const ACT_STATUS_META: Record<
	LabSettlementActDto["status"],
	{ readonly label: string; readonly variant: "neutral" | "warning" | "success" | "danger" }
> = {
	draft: { label: "К оплате", variant: "warning" },
	approved: { label: "К оплате", variant: "warning" },
	paid: { label: "Оплачен", variant: "success" },
	disputed: { label: "На уточнении", variant: "danger" },
};

export function filterVisibleSettlementActs(
	acts: readonly LabSettlementActDto[],
	showZeroActs: boolean,
): readonly LabSettlementActDto[] {
	return showZeroActs ? acts : acts.filter((a) => !isZeroAct(a));
}

export async function executeQuickPayLabAct({
	row,
	approveAct,
	reconcileAct,
	generateTxId = generateUuidV7,
}: {
	readonly row: Pick<LabSettlementActDto, "id" | "status">;
	readonly approveAct: (input: { readonly actId: string }) => Promise<unknown>;
	readonly reconcileAct: (input: { readonly actId: string; readonly bankStatementTxId: string }) => Promise<unknown>;
	readonly generateTxId?: (() => string) | undefined;
}): Promise<void> {
	if (row.status === "draft") {
		await approveAct({ actId: row.id });
	}
	await reconcileAct({
		actId: row.id,
		bankStatementTxId: generateTxId(),
	});
}

export interface LabSettlementActsPanelProps {
	readonly initialShowZeroActs?: boolean | undefined;
}

export const LabSettlementActsPanel: React.FC<LabSettlementActsPanelProps> = ({
	initialShowZeroActs = false,
}) => {
	const clinicLocale = useClinicLocale();
	const [periodYm, setPeriodYm] = useState<string>(() => currentPeriodYm());
	const [selectedPartnerId, setSelectedPartnerId] = useState<string>("");
	const [statusFilter, setStatusFilter] = useState<string>("all");
	const [showZeroActs, setShowZeroActs] = useState(initialShowZeroActs);
	const [payingActId, setPayingActId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const partnersQuery = useLabPartnersQuery(undefined, true);
	const actsQuery = useLabSettlementActsQuery({
		labPartnerId: selectedPartnerId || undefined,
		periodYm: periodYm || undefined,
		status: statusFilter,
	});
	const generateMutation = useGenerateLabSettlementActMutation();
	const approveMutation = useApproveLabSettlementActMutation();
	const reconcileMutation = useReconcileLabSettlementActMutation();

	const partners = partnersQuery.data?.partners ?? [];
	const partnerNameMap = useMemo(() => {
		const map = new Map<string, string>();
		for (const p of partners) map.set(p.id, p.name);
		return map;
	}, [partners]);

	const partnerOptions: DenteSelectOption[] = useMemo(
		() => [
			{ value: "", label: "Все лаборатории" },
			...partners.map((p) => ({ value: p.id, label: p.name })),
		],
		[partners],
	);

	const statusOptions: DenteSelectOption[] = [
		{ value: "all", label: "Все статусы" },
		{ value: "draft", label: "Ожидают оплаты" },
		{ value: "paid", label: "Оплачены" },
		{ value: "disputed", label: "На уточнении" },
	];

	const periodOptions = useMemo(() => buildRussianPeriodOptions(), []);

	const handleGenerateAct = async () => {
		setActionError(null);
		const targetPartner = selectedPartnerId || partners[0]?.id;
		if (!targetPartner) {
			setActionError("Сначала добавьте лабораторию во вкладке «Партнёры»");
			return;
		}
		if (!/^\d{4}-\d{2}$/.test(periodYm)) {
			setActionError("Укажите период в формате ГГГГ-ММ");
			return;
		}
		try {
			await generateMutation.mutateAsync({
				labPartnerId: targetPartner,
				periodYm,
			});
		} catch (err: unknown) {
			setActionError(err instanceof Error ? err.message : "Ошибка формирования акта");
		}
	};

	const handleQuickPayAct = async (row: LabSettlementActDto) => {
		setActionError(null);
		setPayingActId(row.id);
		try {
			await executeQuickPayLabAct({
				row,
				approveAct: (input) => approveMutation.mutateAsync(input),
				reconcileAct: (input) => reconcileMutation.mutateAsync(input),
			});
		} catch (err: unknown) {
			setActionError(err instanceof Error ? err.message : "Не удалось оплатить акт");
		} finally {
			setPayingActId(null);
		}
	};

	const acts = actsQuery.data?.acts ?? [];
	const nonZeroActs = useMemo(() => filterVisibleSettlementActs(acts, false), [acts]);
	const zeroActsCount = acts.length - nonZeroActs.length;
	const visibleActs = showZeroActs ? acts : nonZeroActs;

	const totalPendingPayableKopecks = useMemo(
		() =>
			acts
				.filter((a) => a.status !== "paid" && a.status !== "disputed")
				.reduce((sum, a) => sum + a.netPayableKopecks, 0),
		[acts],
	);

	const columns: DenteVirtualColumn<LabSettlementActDto>[] = [
		{
			key: "actNumber",
			header: "Акт / Период",
			widthClass: "min-w-[180px]",
			render: (row) => (
				<div className={isZeroAct(row) ? "opacity-60" : ""}>
					<div className="text-sm font-semibold text-[var(--ink)]">{row.actNumber}</div>
					<div className="text-xs text-[var(--ink-muted)]">
						{row.labPartnerName ?? partnerNameMap.get(row.labPartnerId) ?? "Лаборатория"} · {row.periodYm}
					</div>
				</div>
			),
		},
		{
			key: "grossCostKopecks",
			header: "Наряды",
			align: "right",
			render: (row) => (
				<span className={isZeroAct(row) ? "opacity-60" : ""}>
					<DenteMoney kopecks={row.grossCostKopecks} />
				</span>
			),
		},
		{
			key: "warrantyDeductionKopecks",
			header: "Вычеты",
			align: "right",
			render: (row) => (
				<span className={isZeroAct(row) ? "opacity-60" : ""}>
					<DenteMoney
						kopecks={row.warrantyDeductionKopecks}
						emphasize={row.warrantyDeductionKopecks > 0 ? "debt" : "default"}
					/>
				</span>
			),
		},
		{
			key: "netPayableKopecks",
			header: "К оплате",
			align: "right",
			render: (row) => (
				<span className={`font-semibold ${isZeroAct(row) ? "opacity-60" : ""}`}>
					<DenteMoney kopecks={row.netPayableKopecks} />
				</span>
			),
		},
		{
			key: "status",
			header: "Статус и оплата",
			widthClass: "min-w-[200px]",
			render: (row) => {
				const meta = ACT_STATUS_META[row.status];
				const canPay = row.status === "draft" || row.status === "approved";
				const isBusy = payingActId === row.id;
				return (
					<div className="flex items-center justify-between gap-2">
						<DenteBadge tone={meta.variant}>{meta.label}</DenteBadge>
						{canPay && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isBusy}
								leftIcon={<CreditCard className="w-3.5 h-3.5" />}
								onClick={() => void handleQuickPayAct(row)}
								data-testid={`btn-quick-pay-act-${row.id}`}
								className="border-[var(--primary)]/40 text-[var(--primary-text)] font-semibold"
							>
								Оплатить акт
							</DenteButton>
						)}
					</div>
				);
			},
		},
	];

	return (
		<div className="space-y-3" data-testid="lab-settlement-acts-panel">
			<DenteCard className="p-3.5 space-y-3">
				<div className="flex flex-wrap items-end justify-between gap-3">
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1 min-w-0 w-full">
						<DenteSelect
							label="Лаборатория"
							options={partnerOptions}
							value={selectedPartnerId}
							onChange={setSelectedPartnerId}
						/>
						<DenteSelect
							label="Месяц сверки"
							options={periodOptions}
							value={periodYm}
							onChange={setPeriodYm}
							testId="lab-settlement-period-select"
						/>
						<DenteSelect
							label="Статус"
							options={statusOptions}
							value={statusFilter}
							onChange={setStatusFilter}
						/>
					</div>

					<div className="w-full sm:w-auto flex flex-wrap items-center justify-between sm:justify-end gap-2 min-w-0">
						<div className="text-left sm:text-right">
							<div className="text-xs text-[var(--ink-muted)]">К оплате за период</div>
							<div className="text-base font-bold text-[var(--ink)]">
								<DenteMoney kopecks={totalPendingPayableKopecks} />
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								loading={actsQuery.isFetching}
								leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
								onClick={() => void actsQuery.refetch()}
								aria-label="Обновить акты"
								className="max-md:min-h-[44px]"
							>
								Обновить
							</DenteButton>
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								loading={generateMutation.isPending}
								className="max-md:min-h-[44px]"
								leftIcon={<FilePlus2 className="w-3.5 h-3.5" />}
								onClick={() => void handleGenerateAct()}
								data-testid="btn-generate-lab-act"
							>
								Сформировать акт
							</DenteButton>
						</div>
					</div>
				</div>

				{actionError && (
					<div className="p-2.5 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
						{actionError}
					</div>
				)}
			</DenteCard>

			<DenteCard className="p-4 space-y-3">
				{actsQuery.isLoading ? (
					<DenteSkeleton variant="row" lines={4} />
				) : actsQuery.isError ? (
					<div className="p-3 rounded-xl bg-[var(--danger-soft)] text-xs text-[var(--danger)] flex items-center justify-between">
						<span>{actsQuery.error?.message || "Ошибка загрузки актов сверки"}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void actsQuery.refetch()}
						>
							Повторить
						</DenteButton>
					</div>
				) : (
					<>
						<DenteVirtualTable
							rows={visibleActs}
							columns={columns}
							getRowKey={(row) => row.id}
							containerHeightPx={360}
							emptyState={
								<DenteEmptyState
									title={
										zeroActsCount > 0
											? "Начислений по нарядам за этот период нет"
											: "Актов сверки пока нет"
									}
									description={
										zeroActsCount > 0
											? "Пустые акты без начислений скрыты, чтобы не засорять список"
											: "Выберите лабораторию и месяц для расчёта нарядов"
									}
								/>
							}
							renderMobileCard={(row) => {
								const meta = ACT_STATUS_META[row.status];
								const canPay = row.status === "draft" || row.status === "approved";
								const isBusy = payingActId === row.id;
								const labTitle =
									row.labPartnerName ??
									partnerNameMap.get(row.labPartnerId) ??
									"Лаборатория";
								return (
									<div
										className={`p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2 ${
											isZeroAct(row) ? "opacity-60" : ""
										}`}
									>
										<div className="flex items-start justify-between gap-2">
											<div className="min-w-0">
												<div className="font-semibold text-sm text-[var(--ink)] break-words">
													{row.actNumber}
												</div>
												<div
													className="text-xs text-[var(--ink-muted)] break-words"
													data-testid={`mobile-act-partner-${row.id}`}
												>
													{labTitle} · {row.periodYm}
												</div>
											</div>
											<DenteBadge tone={meta.variant}>{meta.label}</DenteBadge>
										</div>
										<div className="flex items-center justify-between text-xs">
											<span className="text-[var(--ink-muted)]">К оплате</span>
											<DenteMoney kopecks={row.netPayableKopecks} />
										</div>
										{canPay && (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												fullWidth
												loading={isBusy}
												onClick={() => void handleQuickPayAct(row)}
												data-testid={`btn-quick-pay-act-mobile-${row.id}`}
												className="min-h-[44px] border-[var(--primary)]/40 text-[var(--primary-text)] font-semibold"
											>
												Оплатить акт
											</DenteButton>
										)}
									</div>
								);
							}}
						/>

						{zeroActsCount > 0 && (
							<div className="flex justify-end pt-1">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									data-testid="toggle-zero-acts-btn"
									onClick={() => setShowZeroActs((prev) => !prev)}
									className="text-xs text-[var(--ink-muted)]"
								>
									{showZeroActs
										? `Скрыть пустые акты (${formatCompactMinorDisplayMoney(0n, { currencyCode: clinicLocale.currencyCode, locale: clinicLocale.staffUiLocale })})`
										: `Показать пустые акты без начислений (${zeroActsCount})`}
								</DenteButton>
							</div>
						)}
					</>
				)}
			</DenteCard>
		</div>
	);
};
