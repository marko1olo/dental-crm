import {
	clinicConfigBundleV2Schema,
	formatBranchNameLabelRu,
	formatConfigSettingValueRu,
	type ClinicConfigBundleV2,
	type ConfigAuditSnapshot,
} from "@dental/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
	AlertTriangle,
	Check,
	ChevronDown,
	ChevronRight,
	Download,
	FileText,
	GitCompare,
	History,
	RefreshCw,
	RotateCcw,
	ShieldCheck,
	Upload,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteSelect,
} from "../../../../components/ui";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../../../lib/query/clinicQueryKeys";
import type { SettingsBranchOption } from "../../shell/types";
import {
	applyConfigBundle,
	exportConfigBundleAuditSnapshot,
	fetchConfigBundleExport,
	previewConfigBundleDiff,
	useConfigBundleAuditSnapshotsQuery,
	type ConfigBundleApplyResultDto,
	type ConfigBundleDiffReportDto,
	type ConfigDiffEntryDto,
} from "./itAdminApi";

export interface ItAdminBranchCloneTabProps {
	readonly branches: readonly SettingsBranchOption[];
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
	readonly isRollingBack: boolean;
	readonly initialSnapshots?: readonly ConfigAuditSnapshot[] | undefined;
}

function formatSnapshotDate(iso: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return parsed.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export const ItAdminBranchCloneTab: React.FC<ItAdminBranchCloneTabProps> = ({
	branches,
	onRollbackBatch,
	isRollingBack,
	initialSnapshots,
}) => {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId();
	const snapshotsQuery = useConfigBundleAuditSnapshotsQuery(20);
	const snapshots = snapshotsQuery.data ?? initialSnapshots ?? [];

	const safeBranches = useMemo(
		() => (Array.isArray(branches) ? branches : []),
		[branches],
	);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const [sourceClinicId, setSourceClinicId] = useState<string>(safeBranches[0]?.id ?? "org");
	const [targetClinicId, setTargetClinicId] = useState<string>(
		safeBranches[1]?.id ?? safeBranches[0]?.id ?? "org",
	);

	useEffect(() => {
		if (safeBranches.length === 0) return;
		setSourceClinicId((prev) =>
			prev === "org" ? (safeBranches[0]?.id ?? "org") : prev,
		);
		setTargetClinicId((prev) =>
			prev === "org"
				? (safeBranches[1]?.id ?? safeBranches[0]?.id ?? "org")
				: prev,
		);
	}, [safeBranches]);
	const [uploadedBundle, setUploadedBundle] = useState<ClinicConfigBundleV2 | null>(null);
	const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);

	const [diffReport, setDiffReport] = useState<ConfigBundleDiffReportDto | null>(null);
	const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(new Set());
	const [applyRoleMatrix, setApplyRoleMatrix] = useState(false);
	const [lastApplyResult, setLastApplyResult] = useState<ConfigBundleApplyResultDto | null>(
		null,
	);

	const [isExporting, setIsExporting] = useState(false);
	const [isDiffLoading, setIsDiffLoading] = useState(false);
	const [isApplying, setIsApplying] = useState(false);
	const [exportingBatchId, setExportingBatchId] = useState<string | null>(null);
	const [expandedSnapshotId, setExpandedSnapshotId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [showSkipped, setShowSkipped] = useState(false);

	const branchSelectOptions = useMemo(
		() => [
			{ value: "org", label: "Вся организация (общие настройки)" },
			...safeBranches.map((b) => ({
				value: b.id,
				label: b.name,
				...(b.address ? { description: b.address } : {}),
			})),
		],
		[safeBranches],
	);

	const handleExportJson = async () => {
		setIsExporting(true);
		setActionError(null);
		try {
			const clinicArg = sourceClinicId === "org" ? undefined : sourceClinicId;
			const bundle = await fetchConfigBundleExport(clinicArg);
			const jsonText = JSON.stringify(bundle, null, 2);
			if (typeof window !== "undefined" && typeof document !== "undefined") {
				const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
				const url = URL.createObjectURL(blob);
				try {
					const a = document.createElement("a");
					a.href = url;
					a.download = `dente-config-${bundle.scope}-${new Date().toISOString().slice(0, 10)}.json`;
					document.body.appendChild(a);
					a.click();
					document.body.removeChild(a);
				} finally {
					URL.revokeObjectURL(url);
				}
			}
			showToast("Конфигурация экспортирована (без секретов и персональных данных)", "success");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось экспортировать конфигурацию";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsExporting(false);
		}
	};

	const handleUploadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		if (!file) return;
		setActionError(null);
		try {
			const text = await file.text();
			const rawJson: unknown = JSON.parse(text);
			const parsed = clinicConfigBundleV2Schema.safeParse(rawJson);
			if (!parsed.success) {
				setActionError("Файл не соответствует формату конфигурации DENTE v2.");
				showToast("Некорректный формат файла конфигурации", "error");
				return;
			}
			setUploadedBundle(parsed.data);
			setUploadedFileName(file.name);
			showToast(`Загружен шаблон конфигурации: ${file.name}`, "info");
		} catch {
			setActionError("Не удалось прочитать JSON-файл конфигурации.");
			showToast("Ошибка чтения файла конфигурации", "error");
		} finally {
			event.target.value = "";
		}
	};

	const handlePreviewDiff = async () => {
		setIsDiffLoading(true);
		setActionError(null);
		setLastApplyResult(null);
		try {
			const effectiveBundle =
				uploadedBundle ??
				(sourceClinicId === "org" ? await fetchConfigBundleExport(undefined) : undefined);
			const report = await previewConfigBundleDiff({
				...(effectiveBundle
					? { sourceBundle: effectiveBundle }
					: { sourceClinicId }),
				targetClinicId: targetClinicId === "org" ? null : targetClinicId,
			});
			setDiffReport(report);
			const defaultKeys = new Set<string>([
				...report.added.map((e) => e.key),
				...report.changed.map((e) => e.key),
			]);
			setSelectedKeys(defaultKeys);
			setApplyRoleMatrix(report.roleMatrixChanged);
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось выполнить сравнение";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsDiffLoading(false);
		}
	};

	const allEntries: readonly ConfigDiffEntryDto[] = useMemo(() => {
		if (!diffReport) return [];
		return [...diffReport.added, ...diffReport.changed];
	}, [diffReport]);

	const toggleKey = (key: string) => {
		setSelectedKeys((prev) => {
			const next = new Set(prev);
			if (next.has(key)) {
				next.delete(key);
			} else {
				next.add(key);
			}
			return next;
		});
	};

	const handleApplySelected = async () => {
		if (!diffReport) return;
		if (selectedKeys.size === 0 && !applyRoleMatrix) {
			showToast("Отметьте хотя бы один параметр для применения", "warning");
			return;
		}
		setIsApplying(true);
		setActionError(null);
		try {
			const res = await applyConfigBundle({
				targetClinicId: diffReport.targetClinicId,
				selectedKeys: Array.from(selectedKeys),
				bundle: diffReport.sourceBundle,
				applyRoleMatrix,
				reason: diffReport.targetBranchName
					? `Клонирование настроек в филиал «${diffReport.targetBranchName}»`
					: "Применение конфигурационного пакета к организации",
			});
			setLastApplyResult(res);
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "it-admin", "config-audit-snapshots"],
			});
			void queryClient.invalidateQueries({
				queryKey: clinicQueryKeys.settings.all(orgId),
			});
			showToast(`Применено параметров: ${res.appliedCount}`, "success");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось применить конфигурацию";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsApplying(false);
		}
	};

	const handleRollbackSnapshotBatch = async (batchId: string) => {
		await onRollbackBatch(batchId);
		if (lastApplyResult?.batchId === batchId) {
			setLastApplyResult(null);
		}
		void queryClient.invalidateQueries({
			queryKey: ["clinic", orgId, "it-admin", "config-audit-snapshots"],
		});
		void queryClient.invalidateQueries({
			queryKey: clinicQueryKeys.settings.all(orgId),
		});
	};

	const handleRollbackApplied = async () => {
		if (!lastApplyResult?.batchId) return;
		await handleRollbackSnapshotBatch(lastApplyResult.batchId);
	};

	const handleExportSnapshotReport = async (
		batchId: string,
		format: "markdown" | "json",
	) => {
		setExportingBatchId(batchId);
		try {
			const exported = await exportConfigBundleAuditSnapshot(batchId, format);
			showToast(`Отчёт изменений сохранён: ${exported.fileName}`, "success");
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : "Не удалось скачать отчёт изменений";
			showToast(msg, "error");
		} finally {
			setExportingBatchId(null);
		}
	};

	return (
		<div className="space-y-4" data-testid="it-admin-branch-clone-tab">
			<DenteCard
				title="Клонирование филиала и экспорт конфигурации"
				subtitle="Перенос параметров клиники без секретов, токенов и персональных данных пациентов."
			>
				<div className="space-y-4">
					<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
						<div className="space-y-1.5">
							<span className="text-xs font-medium text-[var(--ink-2)]">
								Источник настроек
							</span>
							<DenteSelect
								ariaLabel="Источник настроек"
								testId="clone-source-select"
								value={sourceClinicId}
								onChange={(val) => {
									setSourceClinicId(val);
									setUploadedBundle(null);
									setUploadedFileName(null);
								}}
								options={branchSelectOptions}
							/>
						</div>

						<div className="space-y-1.5">
							<span className="text-xs font-medium text-[var(--ink-2)]">
								Целевой филиал или организация
							</span>
							<DenteSelect
								ariaLabel="Целевой филиал"
								testId="clone-target-select"
								value={targetClinicId}
								onChange={setTargetClinicId}
								options={branchSelectOptions}
							/>
						</div>
					</div>

					<input
						ref={fileInputRef}
						type="file"
						accept=".json,application/json"
						onChange={(e) => void handleUploadFile(e)}
						className="sr-only"
						aria-label="Загрузить JSON файл конфигурации"
					/>

					<div className="flex flex-wrap items-center gap-2.5">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isDiffLoading}
							onClick={() => void handlePreviewDiff()}
							data-testid="btn-preview-config-diff"
							leftIcon={<GitCompare className="w-4 h-4 shrink-0" />}
						>
							Сравнить настройки
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isExporting}
							onClick={() => void handleExportJson()}
							data-testid="btn-export-config-json"
							leftIcon={<Download className="w-4 h-4 shrink-0" />}
						>
							Экспорт JSON
						</DenteButton>

						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							onClick={() => fileInputRef.current?.click()}
							data-testid="btn-upload-config-json"
							leftIcon={<Upload className="w-4 h-4 shrink-0" />}
						>
							Загрузить JSON
						</DenteButton>

						{uploadedFileName ? (
							<DenteBadge tone="accent">Файл: {uploadedFileName}</DenteBadge>
						) : null}
					</div>

					{actionError ? (
						<div
							className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
							role="alert"
						>
							<span className="text-xs text-[var(--bad-fg)]">{actionError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handlePreviewDiff()}
							>
								Повторить
							</DenteButton>
						</div>
					) : null}
				</div>
			</DenteCard>

			{lastApplyResult ? (
				<DenteCard padding="sm" data-testid="clone-apply-success-banner">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="min-w-0 flex-1 space-y-1">
							<div className="flex items-center gap-2 text-sm text-[var(--ink)]">
								<ShieldCheck className="w-4 h-4 text-[var(--ok-fg)] shrink-0" aria-hidden="true" />
								<span>
									Применено параметров: <strong>{lastApplyResult.appliedCount}</strong>
								</span>
							</div>
							{lastApplyResult.summaryLineRu ? (
								<p className="m-0 text-xs text-[var(--ink-muted)] break-words">
									{lastApplyResult.summaryLineRu}
								</p>
							) : null}
						</div>
						{lastApplyResult.batchId ? (
							<div className="flex flex-wrap items-center gap-2 shrink-0">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={exportingBatchId === lastApplyResult.batchId}
									onClick={() => {
										if (lastApplyResult.batchId) {
											void handleExportSnapshotReport(
												lastApplyResult.batchId,
												"markdown",
											);
										}
									}}
									data-testid="btn-export-applied-diff-report"
									leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
								>
									Скачать отчёт изменений
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isRollingBack}
									onClick={() => void handleRollbackApplied()}
									data-testid="btn-rollback-cloned-batch"
									leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
								>
									Откатить пакет
								</DenteButton>
							</div>
						) : null}
					</div>
				</DenteCard>
			) : null}

			{diffReport ? (
				<DenteCard
					title="Предпросмотр различий"
					subtitle={`Цель: ${diffReport.targetBranchName ?? "Вся организация"} · Новых: ${diffReport.added.length}, изменено: ${diffReport.changed.length}, без изменений: ${diffReport.unchanged.length}`}
					headerActions={
						allEntries.length > 0 ? (
							<div className="flex items-center gap-2">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() =>
										setSelectedKeys(new Set(allEntries.map((e) => e.key)))
									}
								>
									Выбрать все
								</DenteButton>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setSelectedKeys(new Set())}
								>
									Снять выбор
								</DenteButton>
							</div>
						) : undefined
					}
					data-testid="clone-diff-preview-card"
				>
					<div className="space-y-4">
						{diffReport.requiredSecretKeys.length > 0 ? (
							<div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 flex items-start gap-2 text-xs text-[var(--ink)]">
								<AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
								<div>
									Секретные ключи ({diffReport.requiredSecretKeys.length}) не переносятся автоматически.
									После клонирования задайте их во вкладке «Сейф секретов».
								</div>
							</div>
						) : null}

						{allEntries.length === 0 && !diffReport.roleMatrixChanged ? (
							<p className="m-0 text-sm text-[var(--ink-muted)] py-4 text-center">
								Различий между выбранными конфигурациями не обнаружено.
							</p>
						) : (
							<div className="space-y-2.5">
								{allEntries.map((entry) => {
									const checked = selectedKeys.has(entry.key);
									return (
										<label
											key={entry.key}
											className="rounded-xl bg-[var(--paper-soft)]/70 p-3 flex items-start gap-3 cursor-pointer"
										>
											<input
												type="checkbox"
												checked={checked}
												onChange={() => toggleKey(entry.key)}
												className="mt-1 h-4 w-4 rounded border-[var(--line)] accent-[var(--primary)] shrink-0"
												data-testid={`diff-checkbox-${entry.key}`}
											/>
											<div className="min-w-0 flex-1 space-y-2">
												<div className="flex flex-wrap items-center gap-2">
													<span className="text-sm font-semibold text-[var(--ink)]">
														{entry.titleRu}
													</span>
													<DenteBadge
														tone={entry.riskLevel === "critical" ? "warning" : "success"}
													>
														{entry.riskLevel === "critical" ? "Критическое" : "Безопасное"}
													</DenteBadge>
													<span className="text-xs font-mono text-[var(--ink-muted)] break-all">
														{entry.key}
													</span>
												</div>
												<div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
													<div className="p-2.5 rounded-lg bg-[var(--paper)] min-w-0">
														<div className="text-[var(--ink-muted)] mb-0.5">Было</div>
														<div className="font-mono text-[var(--ink)] break-words">
															{formatConfigSettingValueRu(entry.currentValue, {
																emptyLabel: "Не задано",
															})}
														</div>
													</div>
													<div className="p-2.5 rounded-lg bg-[var(--teal-surface,var(--paper))] min-w-0">
														<div className="text-[var(--ink-muted)] mb-0.5">Станет</div>
														<div className="font-mono text-[var(--ink)] break-words">
															{formatConfigSettingValueRu(entry.nextValue, {
																emptyLabel: "Не задано",
															})}
														</div>
													</div>
												</div>
											</div>
										</label>
									);
								})}

								{diffReport.roleMatrixChanged ? (
									<label className="rounded-xl bg-amber-500/10 p-3 flex items-center gap-3 cursor-pointer">
										<input
											type="checkbox"
											checked={applyRoleMatrix}
											onChange={(e) => setApplyRoleMatrix(e.target.checked)}
											className="h-4 w-4 rounded border-[var(--line)] accent-[var(--primary)] shrink-0"
										/>
										<span className="text-sm font-medium text-[var(--ink)]">
											Применить также переопределения матрицы прав ролей
										</span>
									</label>
								) : null}
							</div>
						)}

						{diffReport.skippedProtectedKeys.length > 0 ? (
							<div className="text-xs text-[var(--ink-muted)] space-y-2">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowSkipped((prev) => !prev)}
									data-testid="btn-toggle-skipped-keys"
								>
									{showSkipped ? "Скрыть" : "Показать"} пропущенные параметры (
									{diffReport.skippedProtectedKeys.length})
								</DenteButton>
								{showSkipped ? (
									<ul className="space-y-1 pl-4">
										{diffReport.skippedProtectedKeys.slice(0, 20).map((item) => (
											<li key={item.key}>
												<span className="font-mono">{item.key}</span> — {item.reasonRu}
											</li>
										))}
									</ul>
								) : null}
							</div>
						) : null}

						<div className="flex justify-end pt-2 border-t border-[var(--line)]">
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								loading={isApplying}
								onClick={() => void handleApplySelected()}
								data-testid="btn-apply-config-bundle"
								leftIcon={<Check className="w-4 h-4 shrink-0" />}
							>
								Применить изменения ({selectedKeys.size})
							</DenteButton>
						</div>
					</div>
				</DenteCard>
			) : null}

			<DenteCard
				title="История клонирования и дифф-снимки"
				subtitle="Автоматическая фиксация различий «было → стало» при каждом применении настроек."
				data-testid="clone-audit-snapshots-card"
				headerActions={
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={snapshotsQuery.isFetching}
						onClick={() => void snapshotsQuery.refetch()}
						data-testid="btn-refresh-clone-snapshots"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						Обновить
					</DenteButton>
				}
			>
				{snapshotsQuery.isLoading && !initialSnapshots ? (
					<div className="py-6 text-sm text-[var(--ink-muted)] text-center">
						Загрузка снимков изменений...
					</div>
				) : snapshotsQuery.isError && snapshots.length === 0 ? (
					<div
						className="p-3 rounded-xl bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
						role="alert"
					>
						<span className="text-xs text-[var(--bad-fg)]">
							{snapshotsQuery.error instanceof Error
								? snapshotsQuery.error.message
								: "Не удалось загрузить историю клонирования"}
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void snapshotsQuery.refetch()}
						>
							Повторить
						</DenteButton>
					</div>
				) : snapshots.length === 0 ? (
					<DenteEmptyState
						icon={<History className="w-10 h-10" />}
						title="Снимков клонирования пока нет"
						description="После применения шаблона настроек здесь появится краткий срез «было → стало» и отчёт изменений."
					/>
				) : (
					<div className="space-y-3" data-testid="clone-audit-snapshots-list">
						{snapshots.map((snapshot) => {
							const isExpanded = expandedSnapshotId === snapshot.batchId;
							const targetLabel =
								snapshot.targetScope === "branch" && snapshot.targetBranchName
									? formatBranchNameLabelRu(snapshot.targetBranchName)
									: "Вся организация";
							const detailItems = [...snapshot.changed, ...snapshot.added];
							return (
								<div
									key={snapshot.batchId}
									className="rounded-xl bg-[var(--paper-soft)]/70 p-3.5 space-y-2.5"
									data-testid={`clone-snapshot-item-${snapshot.batchId}`}
								>
									<div className="flex flex-wrap items-start justify-between gap-2">
										<div className="min-w-0 flex-1 space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-sm font-semibold text-[var(--ink)]">
													{snapshot.reason ?? targetLabel}
												</span>
												<DenteBadge tone="neutral">{targetLabel}</DenteBadge>
												<DenteBadge tone="accent">
													Изменений: {snapshot.appliedCount + (snapshot.roleMatrixUpdated ? 1 : 0)}
												</DenteBadge>
												{snapshot.roleMatrixUpdated ? (
													<DenteBadge tone="neutral">Права ролей</DenteBadge>
												) : null}
												{snapshot.revertedAt ? (
													<DenteBadge tone="warning">Откачено</DenteBadge>
												) : null}
											</div>
											<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
												<span>{formatSnapshotDate(snapshot.appliedAt)}</span>
												<span>•</span>
												<span>{snapshot.actorDisplayName ?? "Администратор"}</span>
											</div>
										</div>
									</div>

									<p
										className="m-0 text-xs text-[var(--ink)] leading-relaxed break-words"
										data-testid={`clone-snapshot-summary-${snapshot.batchId}`}
									>
										{snapshot.summaryLineRu}
									</p>

									{isExpanded ? (
										<div
											className="pt-2 border-t border-[var(--line)] space-y-1.5"
											data-testid={`clone-snapshot-details-${snapshot.batchId}`}
										>
											{detailItems.map((item) => (
												<div
													key={item.key}
													className="rounded-lg bg-[var(--paper)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
												>
													<div className="flex flex-wrap items-center gap-2 min-w-0">
														<span className="font-medium text-[var(--ink)]">
															{item.titleRu}
														</span>
														<DenteBadge
															tone={item.riskLevel === "critical" ? "warning" : "success"}
														>
															{item.riskLevel === "critical"
																? "Критическое"
																: "Безопасное"}
														</DenteBadge>
													</div>
													<span className="text-[var(--ink-muted)] break-words">
														Было: {item.beforeTextRu} → Стало:{" "}
														<strong className="text-[var(--ink)]">
															{item.afterTextRu}
														</strong>
													</span>
												</div>
											))}
											{snapshot.roleMatrixUpdated ? (
												<div className="rounded-lg bg-[var(--paper)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
													<div className="flex flex-wrap items-center gap-2 min-w-0">
														<span className="font-medium text-[var(--ink)]">
															Матрица прав ролей
														</span>
														<DenteBadge tone="warning">Критическое</DenteBadge>
													</div>
													<span className="text-[var(--ink-muted)]">
														Было: Прежние правила → Стало:{" "}
														<strong className="text-[var(--ink)]">
															Обновлена
														</strong>
													</span>
												</div>
											) : null}
										</div>
									) : null}

									<div className="flex flex-wrap items-center gap-2">
										{detailItems.length > 0 || snapshot.roleMatrixUpdated ? (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() =>
													setExpandedSnapshotId((prev) =>
														prev === snapshot.batchId ? null : snapshot.batchId,
													)
												}
												data-testid={`btn-toggle-snapshot-details-${snapshot.batchId}`}
												leftIcon={
													isExpanded ? (
														<ChevronDown className="w-3.5 h-3.5 shrink-0" />
													) : (
														<ChevronRight className="w-3.5 h-3.5 shrink-0" />
													)
												}
											>
												{isExpanded ? "Скрыть детали" : "Детали"}
											</DenteButton>
										) : null}

										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={exportingBatchId === snapshot.batchId}
											onClick={() =>
												void handleExportSnapshotReport(
													snapshot.batchId,
													"markdown",
												)
											}
											data-testid={`btn-export-snapshot-md-${snapshot.batchId}`}
											leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
										>
											Скачать отчёт
										</DenteButton>

										{!snapshot.revertedAt ? (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												loading={isRollingBack}
												onClick={() =>
													void handleRollbackSnapshotBatch(snapshot.batchId)
												}
												data-testid={`btn-rollback-snapshot-${snapshot.batchId}`}
												leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
											>
												Откатить
											</DenteButton>
										) : null}

										{isExpanded ? (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												loading={exportingBatchId === snapshot.batchId}
												onClick={() =>
													void handleExportSnapshotReport(
														snapshot.batchId,
														"json",
													)
												}
												data-testid={`btn-export-snapshot-json-${snapshot.batchId}`}
												leftIcon={<Download className="w-3.5 h-3.5 shrink-0" />}
											>
												Файл JSON
											</DenteButton>
										) : null}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</DenteCard>
		</div>
	);
};
