import {
	clinicConfigBundleV2Schema,
	type ClinicConfigBundleV2,
} from "@dental/shared";
import {
	AlertTriangle,
	Check,
	Download,
	GitCompare,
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
	DenteSelect,
} from "../../../../components/ui";
import type { SettingsBranchOption } from "../../shell/types";
import {
	applyConfigBundle,
	fetchConfigBundleExport,
	previewConfigBundleDiff,
	type ConfigBundleApplyResultDto,
	type ConfigBundleDiffReportDto,
	type ConfigDiffEntryDto,
} from "./itAdminApi";

export interface ItAdminBranchCloneTabProps {
	readonly branches: readonly SettingsBranchOption[];
	readonly onRollbackBatch: (batchId: string) => void | Promise<void>;
	readonly isRollingBack: boolean;
}

function formatDiffVal(val: unknown): string {
	if (val === null || val === undefined) return "Не задано";
	if (typeof val === "boolean") return val ? "Включено" : "Выключено";
	if (typeof val === "string" || typeof val === "number") return String(val);
	return JSON.stringify(val);
}

export const ItAdminBranchCloneTab: React.FC<ItAdminBranchCloneTabProps> = ({
	branches,
	onRollbackBatch,
	isRollingBack,
}) => {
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
			showToast(`Применено параметров: ${res.appliedCount}`, "success");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось применить конфигурацию";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsApplying(false);
		}
	};

	const handleRollbackApplied = async () => {
		if (!lastApplyResult?.batchId) return;
		await onRollbackBatch(lastApplyResult.batchId);
		setLastApplyResult(null);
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
						<div className="flex items-center gap-2 text-sm text-[var(--ink)]">
							<ShieldCheck className="w-4 h-4 text-[var(--ok-fg)] shrink-0" aria-hidden="true" />
							<span>
								Применено параметров: <strong>{lastApplyResult.appliedCount}</strong>
								{lastApplyResult.batchId ? ` (пакет ${lastApplyResult.batchId.slice(0, 8)})` : ""}
							</span>
						</div>
						{lastApplyResult.batchId ? (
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
															{formatDiffVal(entry.currentValue)}
														</div>
													</div>
													<div className="p-2.5 rounded-lg bg-[var(--teal-surface,var(--paper))] min-w-0">
														<div className="text-[var(--ink-muted)] mb-0.5">Станет</div>
														<div className="font-mono text-[var(--ink)] break-words">
															{formatDiffVal(entry.nextValue)}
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
		</div>
	);
};
