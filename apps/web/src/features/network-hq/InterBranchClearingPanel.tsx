/**
 * InterBranchClearingPanel.tsx — Межфилиальный клиринг и перенос авансов пациентов.
 *
 * Инварианты:
 * - Все суммы хранятся в целых копейках (rublesToKopecks) и отображаются через <DenteMoney />.
 * - Спокойный ИНН-щит: если ИНН исходного и целевого филиала различаются, перенос заблокирован
 *   с понятным пояснением без ведомственных шифров в тексте.
 * - Строго 0px в solo_doctor или при <= 1 филиале.
 */

import React, { useMemo, useState } from "react";
import { AlertTriangle, ArrowRightLeft, RefreshCw } from "lucide-react";
import { formatKopecksRu, rublesToKopecks } from "@dental/shared";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteSkeleton,
	DenteVirtualTable,
	type DenteSelectOption,
	type DenteVirtualColumn,
} from "../../components/ui/index.js";
import { useAppStore } from "../../store/appStore.js";
import type { NetworkClearingEntry } from "./networkHqSchemas.js";
import {
	useActiveBranchContext,
	useAdvanceTransferMutation,
	useNetworkClearingEntriesQuery,
	useNetworkConsolidatedPnlQuery,
} from "./useNetworkHqApi.js";

export interface InnShieldEvaluation {
	readonly hasInnConflict: boolean;
	readonly sourceInn: string | null;
	readonly targetInn: string | null;
	readonly message: string | null;
}

/**
 * Чистая проверка совпадения юридических лиц (ИНН) перед переносом аванса между филиалами.
 */
export function evaluateInterBranchInnShield(
	sourceInn: string | null | undefined,
	targetInn: string | null | undefined,
): InnShieldEvaluation {
	const cleanSource = sourceInn?.trim() || null;
	const cleanTarget = targetInn?.trim() || null;
	if (!cleanSource || !cleanTarget || cleanSource === cleanTarget) {
		return {
			hasInnConflict: false,
			sourceInn: cleanSource,
			targetInn: cleanTarget,
			message: null,
		};
	}
	return {
		hasInnConflict: true,
		sourceInn: cleanSource,
		targetInn: cleanTarget,
		message:
			"Филиалы относятся к разным юрлицам: по правилам кассового учёта аванс нужно вернуть на исходной кассе и принять заново в целевом филиале.",
	};
}

export interface InterBranchClearingPanelProps {
	readonly defaultPatientId?: string | undefined;
	readonly forceVisible?: boolean | undefined;
}

const CLEARING_KIND_LABELS: Record<string, string> = {
	advance_transfer: "Перенос аванса",
	treatment_offset: "Взаимозачёт лечения",
	stock_transfer: "Перемещение склада",
	royalty: "Роялти",
};

export const InterBranchClearingPanel: React.FC<InterBranchClearingPanelProps> = ({
	defaultPatientId,
	forceVisible = false,
}) => {
	const { isSoloDoctor, isMultiBranch, branches, activeClinicId } =
		useActiveBranchContext();
	const patients = useAppStore((s) => s.dashboard?.patients ?? []);

	const visible = forceVisible || (!isSoloDoctor && isMultiBranch);
	const pnlQuery = useNetworkConsolidatedPnlQuery({ enabled: visible });
	const clearingQuery = useNetworkClearingEntriesQuery({
		clinicId: activeClinicId,
		patientId: defaultPatientId,
		enabled: visible,
	});
	const transferMutation = useAdvanceTransferMutation();

	const [fromClinicId, setFromClinicId] = useState<string>(
		() => activeClinicId || branches[0]?.id || "",
	);
	const [toClinicId, setToClinicId] = useState<string>(
		() => branches[1]?.id || "",
	);
	const [patientId, setPatientId] = useState<string>(defaultPatientId ?? "");
	const [amountRub, setAmountRub] = useState<string>("");
	const [notes, setNotes] = useState<string>("");
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [successBanner, setSuccessBanner] = useState<string | null>(null);

	const branchInnMap = useMemo(() => {
		const map = new Map<string, string | null>();
		for (const branch of branches) {
			map.set(branch.id, branch.legalInn ?? null);
		}
		for (const row of pnlQuery.data?.branches ?? []) {
			map.set(row.clinicId, row.legalInn);
		}
		return map;
	}, [branches, pnlQuery.data?.branches]);

	const branchNameMap = useMemo(() => {
		const map = new Map<string, string>();
		for (const branch of branches) {
			map.set(branch.id, branch.name);
		}
		return map;
	}, [branches]);

	const branchOptions: DenteSelectOption[] = useMemo(
		() =>
			branches.map((b) => {
				const inn = branchInnMap.get(b.id);
				return {
					value: b.id,
					label: inn ? `${b.name} (ИНН ${inn})` : b.name,
				};
			}),
		[branchInnMap, branches],
	);

	const patientOptions: DenteSelectOption[] = useMemo(
		() =>
			patients.map((p) => ({
				value: p.id,
				label: p.fullName || "Пациент",
				...(p.phone ? { description: p.phone } : {}),
			})),
		[patients],
	);

	const resolvedFromClinicId = fromClinicId || branches[0]?.id || "";
	const resolvedToClinicId =
		toClinicId ||
		branches.find((b) => b.id !== resolvedFromClinicId)?.id ||
		"";
	const resolvedPatientId = patientId || defaultPatientId || "";

	const innShield = evaluateInterBranchInnShield(
		branchInnMap.get(resolvedFromClinicId),
		branchInnMap.get(resolvedToClinicId),
	);

	if (!visible) {
		return null;
	}

	const handleSubmitTransfer = async (event: React.FormEvent) => {
		event.preventDefault();
		setSubmitError(null);
		setSuccessBanner(null);

		if (innShield.hasInnConflict) {
			setSubmitError(innShield.message);
			return;
		}
		if (!resolvedFromClinicId || !resolvedToClinicId) {
			setSubmitError("Выберите исходный и целевой филиалы");
			return;
		}
		if (resolvedFromClinicId === resolvedToClinicId) {
			setSubmitError("Исходный и целевой филиалы должны отличаться");
			return;
		}
		if (!resolvedPatientId) {
			setSubmitError("Выберите пациента для переноса аванса");
			return;
		}
		const amountNum = Number(amountRub.replace(/\s+/g, "").replace(",", "."));
		if (!Number.isFinite(amountNum) || amountNum <= 0) {
			setSubmitError("Укажите корректную сумму переноса больше нуля");
			return;
		}

		try {
			const res = await transferMutation.mutateAsync({
				fromClinicId: resolvedFromClinicId,
				toClinicId: resolvedToClinicId,
				patientId: resolvedPatientId,
				amountKopecks: rublesToKopecks(amountNum),
				...(notes.trim() ? { notes: notes.trim() } : {}),
			});
			setAmountRub("");
			setNotes("");
			if (res.status === "synced") {
				setSuccessBanner(
					`Аванс перенесён. Остаток на исходном филиале: ${formatKopecksRu(res.data.remainingSourceBalanceKopecks)}`,
				);
			}
		} catch (err: unknown) {
			setSubmitError(
				err instanceof Error
					? err.message
					: "Не удалось выполнить перенос аванса",
			);
		}
	};

	const entries = clearingQuery.data?.items ?? [];

	const columns: DenteVirtualColumn<NetworkClearingEntry>[] = [
		{
			key: "createdAt",
			header: "Дата",
			widthClass: "w-[130px]",
			render: (row) => (
				<span className="text-xs text-[var(--ink-muted)]">
					{new Date(row.createdAt).toLocaleString("ru-RU", {
						day: "2-digit",
						month: "2-digit",
						hour: "2-digit",
						minute: "2-digit",
					})}
				</span>
			),
		},
		{
			key: "direction",
			header: "Направление",
			widthClass: "min-w-[200px]",
			render: (row) => (
				<div className="text-xs">
					<div className="font-medium text-[var(--ink)]">
						{branchNameMap.get(row.fromClinicId) ?? row.fromClinicId.slice(0, 8)}{" "}
						в{" "}
						{branchNameMap.get(row.toClinicId) ?? row.toClinicId.slice(0, 8)}
					</div>
					<div className="text-[var(--ink-muted)]">
						{CLEARING_KIND_LABELS[row.kind] ?? row.kind}
					</div>
				</div>
			),
		},
		{
			key: "amountKopecks",
			header: "Сумма",
			align: "right",
			render: (row) => <DenteMoney kopecks={row.amountKopecks} />,
		},
		{
			key: "status",
			header: "Статус",
			render: (row) => (
				<DenteBadge tone={row.status === "settled" ? "success" : "warning"}>
					{row.status === "settled" ? "Проведено" : "Ожидает расчёта"}
				</DenteBadge>
			),
		},
	];

	return (
		<div className="space-y-4 pt-2" data-testid="inter-branch-clearing-panel">
			<DenteCard className="p-4 space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<ArrowRightLeft className="w-4 h-4 text-[var(--primary)]" />
						<div>
							<h3 className="text-base font-semibold text-[var(--ink)]">
								Межфилиальный перенос аванса
							</h3>
							<p className="text-xs text-[var(--ink-muted)]">
								Перевод остатка аванса пациента между филиалами одного юридического лица
							</p>
						</div>
					</div>
				</div>

				{innShield.hasInnConflict && innShield.message && (
					<div
						className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] text-xs text-[var(--ink)]"
						data-testid="clearing-inn-shield-alert"
					>
						<AlertTriangle className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
						<div className="space-y-1">
							<div className="font-semibold">
								Разные юридические лица ({innShield.sourceInn} и {innShield.targetInn})
							</div>
							<p className="text-[var(--ink-muted)] m-0">{innShield.message}</p>
						</div>
					</div>
				)}

				{submitError && !innShield.hasInnConflict && (
					<div className="p-3 rounded-xl bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
						{submitError}
					</div>
				)}

				{successBanner && (
					<div className="p-3 rounded-xl bg-[var(--success-soft)] text-xs text-[var(--success)]">
						{successBanner}
					</div>
				)}

				<form
					onSubmit={(e) => void handleSubmitTransfer(e)}
					className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
				>
					<DenteSelect
						label="Из филиала"
						options={branchOptions}
						value={resolvedFromClinicId}
						onChange={setFromClinicId}
						testId="clearing-from-branch-select"
					/>
					<DenteSelect
						label="В филиал"
						options={branchOptions}
						value={resolvedToClinicId}
						onChange={setToClinicId}
						testId="clearing-to-branch-select"
					/>
					{patientOptions.length > 0 ? (
						<DenteSelect
							label="Пациент"
							options={patientOptions}
							value={resolvedPatientId}
							onChange={setPatientId}
							placeholder="Выберите пациента"
							testId="clearing-patient-select"
						/>
					) : (
						<DenteInput
							label="Код пациента"
							placeholder="Укажите идентификатор пациента"
							value={resolvedPatientId}
							onChange={(e) => setPatientId(e.target.value)}
						/>
					)}
					<DenteInput
						label="Сумма (₽)"
						type="number"
						min="1"
						step="1"
						placeholder="5000"
						value={amountRub}
						onChange={(e) => setAmountRub(e.target.value)}
						className="font-mono tabular-nums text-right"
					/>
					<DenteButton
						type="submit"
						variant={innShield.hasInnConflict ? "secondary" : "primary"}
						size="md"
						loading={transferMutation.isPending}
						data-testid="btn-submit-advance-transfer"
					>
						Перенести аванс
					</DenteButton>
				</form>
			</DenteCard>

			<DenteCard className="p-4 space-y-3">
				<div className="flex items-center justify-between gap-2">
					<h3 className="text-sm font-semibold text-[var(--ink)]">
						Журнал межфилиальных расчётов
					</h3>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={clearingQuery.isFetching}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
						onClick={() => void clearingQuery.refetch()}
					>
						Обновить
					</DenteButton>
				</div>

				{clearingQuery.isLoading ? (
					<DenteSkeleton variant="row" lines={4} />
				) : clearingQuery.isError ? (
					<div className="p-3 rounded-xl bg-[var(--danger-soft)] text-xs text-[var(--danger)] flex items-center justify-between">
						<span>{clearingQuery.error?.message || "Ошибка загрузки журнала"}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void clearingQuery.refetch()}
						>
							Повторить
						</DenteButton>
					</div>
				) : (
					<DenteVirtualTable
						rows={entries}
						columns={columns}
						getRowKey={(row) => row.id}
						containerHeightPx={340}
						emptyState={
							<DenteEmptyState
								title="Переводов пока нет"
								description="Здесь отображаются переносы авансов и взаимозачёты между филиалами сети"
							/>
						}
					/>
				)}
			</DenteCard>
		</div>
	);
};
