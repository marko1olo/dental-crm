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
import { AlertTriangle, ArrowRightLeft, RefreshCw, ShieldCheck } from "lucide-react";
import { formatClinicDateTime, formatKopecksRu, formatShortEntityCode, rublesToKopecks } from "@dental/shared";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSegmented,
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
	useWarrantyRemakeClearingMutation,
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
	readonly clinicTimezone?: string | null | undefined;
}

const CLEARING_KIND_LABELS: Record<string, string> = {
	advance_transfer: "Перенос аванса",
	treatment_offset: "Взаимозачёт лечения",
	stock_transfer: "Перемещение склада",
	warranty_remake_recharge: "Гарантийная переделка",
	royalty: "Роялти",
};

const EMPTY_PATIENTS: readonly { readonly id: string; readonly fullName?: string | null | undefined; readonly phone?: string | null | undefined }[] = [];
const EMPTY_DOCTORS: readonly { readonly id: string; readonly fullName?: string | null | undefined }[] = [];

export const InterBranchClearingPanel: React.FC<InterBranchClearingPanelProps> = ({
	defaultPatientId,
	forceVisible = false,
	clinicTimezone,
}) => {
	const { isSoloDoctor, isMultiBranch, branches, activeClinicId, effectiveTimezone } =
		useActiveBranchContext();
	const resolvedTimeZone = clinicTimezone?.trim() || effectiveTimezone;
	const patients = useAppStore((s) => s.dashboard?.patients) ?? EMPTY_PATIENTS;
	const rawStaff = useAppStore((s) => s.dashboard?.clinicSettings?.staff);
	const doctors = useMemo(
		() =>
			rawStaff
				? rawStaff.filter(
						(m) => m.role === "doctor" || m.role === "owner" || m.specialties.length > 0,
					)
				: EMPTY_DOCTORS,
		[rawStaff],
	);

	const visible = forceVisible || (!isSoloDoctor && isMultiBranch);
	const pnlQuery = useNetworkConsolidatedPnlQuery({ enabled: visible });
	const clearingQuery = useNetworkClearingEntriesQuery({
		clinicId: activeClinicId,
		patientId: defaultPatientId,
		enabled: visible,
	});
	const transferMutation = useAdvanceTransferMutation();
	const warrantyRemakeMutation = useWarrantyRemakeClearingMutation();

	const [clearingMode, setClearingMode] = useState<"advance" | "warranty_remake">("advance");
	const [fromClinicId, setFromClinicId] = useState<string>(
		() => activeClinicId || branches[0]?.id || "",
	);
	const [toClinicId, setToClinicId] = useState<string>(
		() => branches[1]?.id || "",
	);
	const [patientId, setPatientId] = useState<string>(defaultPatientId ?? "");
	const [labRevisionId, setLabRevisionId] = useState<string>("");
	const [responsibleDoctorId, setResponsibleDoctorId] = useState<string>("");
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
				label: p.fullName?.trim() || p.phone?.trim() || "—",
				...(p.phone ? { description: p.phone } : {}),
			})),
		[patients],
	);

	const doctorOptions: DenteSelectOption[] = useMemo(
		() => [
			{ value: "", label: "Без указания врача" },
			...doctors.map((d) => ({
				value: d.id,
				label: d.fullName?.trim() || "—",
			})),
		],
		[doctors],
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

	const handleSubmitWarrantyRemake = async (event: React.FormEvent) => {
		event.preventDefault();
		setSubmitError(null);
		setSuccessBanner(null);

		if (!resolvedFromClinicId || !resolvedToClinicId) {
			setSubmitError("Выберите филиалы отправителя и получателя");
			return;
		}
		if (resolvedFromClinicId === resolvedToClinicId) {
			setSubmitError("Филиалы отправителя и получателя должны отличаться");
			return;
		}
		if (!labRevisionId.trim()) {
			setSubmitError("Укажите идентификатор ревизии наряда лаборатории");
			return;
		}
		const amountNum = Number(amountRub.replace(/\s+/g, "").replace(",", "."));
		if (!Number.isFinite(amountNum) || amountNum <= 0) {
			setSubmitError("Укажите корректную сумму компенсации больше нуля");
			return;
		}

		try {
			const res = await warrantyRemakeMutation.mutateAsync({
				fromClinicId: resolvedFromClinicId,
				toClinicId: resolvedToClinicId,
				...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
				labRevisionId: labRevisionId.trim(),
				...(responsibleDoctorId ? { responsibleDoctorUserId: responsibleDoctorId } : {}),
				amountKopecks: rublesToKopecks(amountNum),
				...(notes.trim() ? { notes: notes.trim() } : {}),
			});
			setAmountRub("");
			setLabRevisionId("");
			setNotes("");
			if (res.status === "synced") {
				setSuccessBanner(
					`Компенсация гарантийной переделки проведена: ${formatKopecksRu(res.data.entry.amountKopecks)}`,
				);
			}
		} catch (err: unknown) {
			setSubmitError(
				err instanceof Error
					? err.message
					: "Не удалось провести компенсацию гарантийной переделки",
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
					{formatClinicDateTime(row.createdAt, { timeZone: resolvedTimeZone })}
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
						{branchNameMap.get(row.fromClinicId) ?? formatShortEntityCode(row.fromClinicId, 8)}{" "}
						в{" "}
						{branchNameMap.get(row.toClinicId) ?? formatShortEntityCode(row.toClinicId, 8)}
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
				<div className="flex flex-wrap items-start justify-between gap-2">
					<div className="flex items-start gap-2.5 min-w-0">
						{clearingMode === "advance" ? (
							<ArrowRightLeft className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-1" />
						) : (
							<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-1" />
						)}
						<div>
							<h3 className="text-base font-semibold text-[var(--ink)]">
								{clearingMode === "advance"
									? "Межфилиальный перенос аванса"
									: "Компенсация гарантийной переделки"}
							</h3>
							<p className="text-xs text-[var(--ink-muted)]">
								{clearingMode === "advance"
									? "Перевод остатка аванса пациента между филиалами одного юридического лица"
									: "Взаимозачёт между филиалами за повторную лабораторную работу по гарантии"}
							</p>
						</div>
					</div>

					<DenteSegmented<"advance" | "warranty_remake">
						size="sm"
						ariaLabel="Тип межфилиального расчёта"
						value={clearingMode}
						onChange={(next) => {
							setClearingMode(next);
							setSubmitError(null);
							setSuccessBanner(null);
						}}
						options={[
							{ value: "advance", label: "Перенос аванса", testId: "clearing-mode-advance" },
							{
								value: "warranty_remake",
								label: "Гарантийная переделка",
								testId: "clearing-mode-warranty-remake",
							},
						]}
					/>
				</div>

				{clearingMode === "advance" && innShield.hasInnConflict && innShield.message && (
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

				{submitError && (clearingMode === "warranty_remake" || !innShield.hasInnConflict) && (
					<div className="p-3 rounded-xl bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
						{submitError}
					</div>
				)}

				{successBanner && (
					<div className="p-3 rounded-xl bg-[var(--success-soft)] text-xs text-[var(--success)]">
						{successBanner}
					</div>
				)}

				{clearingMode === "advance" ? (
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
				) : (
					<form
						onSubmit={(e) => void handleSubmitWarrantyRemake(e)}
						className="space-y-3"
						data-testid="warranty-remake-clearing-form"
					>
						<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
							<DenteSelect
								label="Филиал-виновник"
								options={branchOptions}
								value={resolvedFromClinicId}
								onChange={setFromClinicId}
								testId="warranty-remake-from-branch"
							/>
							<DenteSelect
								label="Принимающий филиал"
								options={branchOptions}
								value={resolvedToClinicId}
								onChange={setToClinicId}
								testId="warranty-remake-to-branch"
							/>
							<DenteInput
								label="Ревизия наряда ЗТЛ"
								placeholder="Код ревизии лаборатории"
								value={labRevisionId}
								onChange={(e) => setLabRevisionId(e.target.value)}
								data-testid="warranty-remake-revision-input"
							/>
							<DenteInput
								label="Компенсация (₽)"
								type="number"
								min="1"
								step="1"
								placeholder="7500"
								value={amountRub}
								onChange={(e) => setAmountRub(e.target.value)}
								className="font-mono tabular-nums text-right"
								data-testid="warranty-remake-amount-input"
							/>
						</div>
						<div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
							<DenteSelect
								label="Ответственный врач (необязательно)"
								options={doctorOptions}
								value={responsibleDoctorId}
								onChange={setResponsibleDoctorId}
								testId="warranty-remake-doctor-select"
							/>
							<DenteInput
								label="Комментарий к переделке (необязательно)"
								placeholder="Скол облицовки по гарантии"
								value={notes}
								onChange={(e) => setNotes(e.target.value)}
								data-testid="warranty-remake-notes-input"
							/>
						</div>
						<div className="flex justify-end pt-1">
							<DenteButton
								type="submit"
								variant="primary"
								size="md"
								className="max-sm:w-full"
								loading={warrantyRemakeMutation.isPending}
								data-testid="btn-submit-warranty-remake"
							>
								Зачесть переделку
							</DenteButton>
						</div>
					</form>
				)}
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
