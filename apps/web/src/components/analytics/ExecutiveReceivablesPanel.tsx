import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Download, RefreshCw, Users, Wallet } from "lucide-react";
import { z } from "zod";
import { rublesToKopecks } from "@dental/shared";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { todayIso } from "./periodMapping";
import { showToast } from "../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import {
	generateManagerReportsCsv,
	type ManagerReportsDataBundle,
	triggerCsvDownload,
} from "./analyticsCsvUtils";

const receivableRowSchema = z.object({
	patientId: z.string().optional(),
	patientName: z.string(),
	debtRub: z.number(),
	debtKopecks: z.number().optional(),
	bucket: z.string(),
	oldestChargeAt: z.string().nullable().optional(),
});

const prepaymentRowSchema = z.object({
	patientId: z.string().optional(),
	patientName: z.string(),
	prepaidRub: z.number(),
	prepaidKopecks: z.number().optional(),
});

const receivablesResponseSchema = z.object({
	rows: z.array(receivableRowSchema).optional(),
	totalDebtRub: z.number().optional(),
	totalDebtKopecks: z.number().optional(),
	byBucket: z.record(z.string(), z.number()).optional(),
	prepayments: z.array(prepaymentRowSchema).optional(),
	totalPrepaidRub: z.number().optional(),
	totalPrepaidKopecks: z.number().optional(),
});

type ReceivableRow = z.infer<typeof receivableRowSchema>;
type PrepaymentRow = z.infer<typeof prepaymentRowSchema>;
type ReceivablesResponseDto = z.infer<typeof receivablesResponseSchema>;

export interface ExecutiveReceivablesPanelProps {
	readonly period?: string | undefined;
}

const BUCKET_LABELS_RU: Readonly<Record<string, string>> = {
	current: "Текущая (в срок)",
	up_to_30: "Просрочка до 30 дней",
	up_to_90: "Просрочка 31–90 дней",
	over_90: "Просрочка свыше 90 дней",
	undated: "Без даты визита",
	"0-30": "До 30 дней",
	"31-60": "31–60 дней",
	"61-90": "61–90 дней",
	"90+": "Свыше 90 дней",
};

const managerSummarySchema = z.object({
	period: z.object({ from: z.string().optional(), to: z.string().optional() }).optional(),
	revenue: z
		.object({
			totalRub: z.number().optional(),
			points: z
				.array(
					z.object({
						bucket: z.string(),
						revenueRub: z.number(),
						paymentCount: z.number(),
						payingPatients: z.number(),
					}),
				)
				.optional(),
		})
		.optional(),
	appointments: z
		.object({
			total: z.number().optional(),
			completionRate: z.number().nullable().optional(),
			noShowRate: z.number().nullable().optional(),
		})
		.optional(),
	doctors: z
		.object({
			rows: z
				.array(
					z.object({
						doctorName: z.string(),
						revenueRub: z.number(),
						appointmentsTotal: z.number(),
						appointmentsCompleted: z.number(),
						appointmentsCancelled: z.number(),
						appointmentsNoShow: z.number(),
						completionRate: z.number().nullable().optional(),
						averageTicketRub: z.number().nullable().optional(),
					}),
				)
				.optional(),
			unattributedRevenueRub: z.number().optional(),
		})
		.optional(),
	chairs: z
		.object({
			rows: z
				.array(
					z.object({
						chairName: z.string(),
						appointments: z.number(),
						bookedMinutes: z.number(),
						utilization: z.number().nullable().optional(),
					}),
				)
				.optional(),
		})
		.optional(),
});

export const ExecutiveReceivablesPanel: React.FC<ExecutiveReceivablesPanelProps> = ({
	period = "month",
}) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const [loading, setLoading] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);
	const [receivables, setReceivables] = useState<ReceivablesResponseDto | null>(null);
	const [summary, setSummary] = useState<ManagerReportsDataBundle["summary"]>(null);
	const [periodBounds, setPeriodBounds] = useState<{ from: string; to: string }>(() => {
		const today = todayIso(clinicTimezone);
		return {
			from: today,
			to: today,
		};
	});

	const loadData = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [recRes, sumRes] = await Promise.all([
				fetch("/api/reports/receivables", { headers: denteClinicalReadHeaders() }),
				fetch(`/api/reports/summary?period=${encodeURIComponent(period)}`, {
					headers: denteClinicalReadHeaders(),
				}),
			]);

			if (!recRes.ok) {
				throw new Error(`Ошибка загрузки дебиторской задолженности (HTTP ${recRes.status})`);
			}

			const recData = await parseJsonEnvelope(
				recRes,
				receivablesResponseSchema,
				"Некорректный формат дебиторской задолженности",
			);
			setReceivables(recData);

			if (sumRes.ok) {
				const sumData = await parseJsonEnvelope(
					sumRes,
					managerSummarySchema,
					"Некорректный формат финансовой сводки",
				);
				setSummary(sumData as ManagerReportsDataBundle["summary"]);
				if (sumData.period?.from && sumData.period?.to) {
					setPeriodBounds({
						from: sumData.period.from.slice(0, 10),
						to: sumData.period.to.slice(0, 10),
					});
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[ExecutiveReceivablesPanel] Failed to fetch receivables/summary", err, {
				module: "Analytics",
			});
			setError(err instanceof Error ? err.message : "Не удалось загрузить данные по дебиторке");
		} finally {
			setLoading(false);
		}
	}, [period]);

	useEffect(() => {
		void loadData();
	}, [loadData]);

	const handleDownloadCsv = useCallback(async () => {
		try {
			let servicesPayload: ManagerReportsDataBundle["services"] = null;
			try {
				const svcRes = await fetch(`/api/reports/services?period=${encodeURIComponent(period)}`, {
					headers: denteClinicalReadHeaders(),
				});
				if (svcRes.ok) {
					const unwrapped = await parseJsonEnvelope(
						svcRes,
						(u): u is unknown => u !== undefined,
						"Ошибка чтения услуг для CSV",
					);
					servicesPayload = (unwrapped ?? null) as ManagerReportsDataBundle["services"];
				}
			} catch (svcErr) {
				clientLogger.warn("[ExecutiveReceivablesPanel] Optional services CSV fetch failed", svcErr, {
					module: "Analytics",
				});
			}

			const bundle: ManagerReportsDataBundle = {
				period: periodBounds,
				summary,
				services: servicesPayload,
				receivables: receivables
					? {
							rows: (receivables.rows ?? []).map((r) => ({
								patientName: r.patientName,
								debtRub: r.debtRub,
								bucket: r.bucket,
								oldestChargeAt: r.oldestChargeAt ?? null,
							})),
							totalDebtRub: receivables.totalDebtRub ?? 0,
							prepayments: (receivables.prepayments ?? []).map((p) => ({
								patientName: p.patientName,
								prepaidRub: p.prepaidRub,
							})),
							totalPrepaidRub: receivables.totalPrepaidRub ?? 0,
						}
					: null,
				scheduleLoad: null,
			};

			const csv = generateManagerReportsCsv(bundle, { clinicTimezone });
			const filename = `DENTE_Manager_Report_${periodBounds.from}_${periodBounds.to}.csv`;
			triggerCsvDownload(csv, filename);
			showToast(`Отчёт CSV (${filename}) сформирован и скачан`, "success");
		} catch (err: unknown) {
			clientLogger.error("[ExecutiveReceivablesPanel] CSV export failed", err);
			showToast("Не удалось сформировать CSV-файл отчёта", "error");
		}
	}, [clinicTimezone, period, periodBounds, receivables, summary]);

	const rows = receivables?.rows ?? [];
	const prepayments = receivables?.prepayments ?? [];
	const totalDebtKopecks =
		receivables?.totalDebtKopecks ?? rublesToKopecks(receivables?.totalDebtRub ?? 0);
	const totalPrepaidKopecks =
		receivables?.totalPrepaidKopecks ?? rublesToKopecks(receivables?.totalPrepaidRub ?? 0);
	const summaryRevenueKopecks = rublesToKopecks(summary?.revenue?.totalRub ?? 0);

	const debtorColumns = useMemo<readonly DenteVirtualColumn<ReceivableRow>[]>(
		() => [
			{
				key: "patientName",
				header: "Пациент",
				render: (r) => (
					<div>
						<div className="text-sm font-medium text-[var(--ink)]">{r.patientName}</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{BUCKET_LABELS_RU[r.bucket] ?? r.bucket}
							{r.oldestChargeAt ? ` • с ${String(r.oldestChargeAt).slice(0, 10)}` : ""}
						</div>
					</div>
				),
			},
			{
				key: "debt",
				header: "Долг",
				align: "right",
				render: (r) => (
					<DenteMoney
						kopecks={r.debtKopecks ?? rublesToKopecks(r.debtRub)}
						size="sm"
						emphasize="debt"
					/>
				),
			},
		],
		[],
	);

	const prepaymentColumns = useMemo<readonly DenteVirtualColumn<PrepaymentRow>[]>(
		() => [
			{
				key: "patientName",
				header: "Пациент",
				render: (p) => (
					<span className="text-sm font-medium text-[var(--ink)]">{p.patientName}</span>
				),
			},
			{
				key: "prepaid",
				header: "Аванс",
				align: "right",
				render: (p) => (
					<DenteMoney
						kopecks={p.prepaidKopecks ?? rublesToKopecks(p.prepaidRub)}
						size="sm"
						emphasize="positive"
						className="text-[var(--primary-text)]"
					/>
				),
			},
		],
		[],
	);

	return (
		<div className="space-y-4" data-testid="executive-receivables-panel">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)]">
				<div>
					<h3 className="text-base font-semibold text-[var(--ink)]">
						Дебиторская задолженность и авансы пациентов
					</h3>
					<p className="text-xs text-[var(--ink-muted)]">
						Сводка по открытым долгам клиники, авансовым депозитам и выгрузка отчётности руководителя в CSV
					</p>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => void loadData()}
						clinicalAutonomy
						leftIcon={<RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />}
					>
						<span>Обновить</span>
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => void handleDownloadCsv()}
						data-testid="btn-export-manager-csv"
						clinicalAutonomy
						leftIcon={<Download className="w-4 h-4" />}
					>
						<span>Выгрузить CSV</span>
					</DenteButton>
				</div>
			</div>

			{error && (
				<div
					className="p-4 rounded-xl border border-[var(--danger-soft)] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-between gap-3 text-sm"
					role="alert"
					data-testid="executive-receivables-error-banner"
				>
					<div className="flex items-center gap-2">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span>{error}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void loadData()}
						clinicalAutonomy
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
				<DenteCard padding="md">
					<div className="text-xs text-[var(--ink-muted)]">Общий долг клинике</div>
					<div className="mt-1 text-lg font-semibold">
						{loading || error ? "—" : <DenteMoney kopecks={totalDebtKopecks} size="md" emphasize="debt" align="left" />}
					</div>
				</DenteCard>
				<DenteCard padding="md">
					<div className="text-xs text-[var(--ink-muted)]">Должников</div>
					<div className="mt-1 text-lg font-semibold font-mono tracking-tight tabular-nums text-[var(--ink)]">
						{loading || error ? "—" : rows.length}
					</div>
				</DenteCard>
				<DenteCard padding="md">
					<div className="text-xs text-[var(--ink-muted)]">Авансы пациентов</div>
					<div className="mt-1 text-lg font-semibold">
						{loading || error ? (
							"—"
						) : (
							<DenteMoney
								kopecks={totalPrepaidKopecks}
								size="md"
								emphasize="positive"
								align="left"
								className="text-[var(--primary-text)]"
							/>
						)}
					</div>
				</DenteCard>
				<DenteCard padding="md">
					<div className="text-xs text-[var(--ink-muted)]">Выручка сводки за период</div>
					<div className="mt-1 text-lg font-semibold">
						{loading || error ? "—" : <DenteMoney kopecks={summaryRevenueKopecks} size="md" align="left" />}
					</div>
				</DenteCard>
			</div>

			{!loading && !error && rows.length === 0 && prepayments.length === 0 ? (
				<DenteCard padding="none">
					<DenteEmptyState
						icon={<Wallet className="w-10 h-10" />}
						title="Непогашенной дебиторской задолженности и авансов не найдено"
						description="Все закрытые визиты и счета оплачены в полном объёме"
					/>
				</DenteCard>
			) : (
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
					<DenteCard padding="none" className="overflow-hidden">
						<div className="h-12 px-4 border-b border-[var(--line)] flex items-center justify-between">
							<span className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
								<Users className="w-4 h-4 text-[var(--primary-text)]" />
								Пациенты с задолженностью ({rows.length})
							</span>
						</div>
						<DenteVirtualTable
							rows={rows}
							columns={debtorColumns}
							getRowKey={(r, idx) => r.patientId || `${r.patientName}-${idx}`}
							rowHeightPx={56}
							containerHeightPx={380}
							ariaLabel="Пациенты с задолженностью"
							className="border-0 rounded-none"
							emptyState={
								<DenteEmptyState
									icon={<Users className="w-8 h-8" />}
									title="Задолженности отсутствуют"
									className="py-8"
								/>
							}
							renderMobileCard={(r) => (
								<div className="flex items-center justify-between gap-3">
									<div className="min-w-0">
										<div className="text-sm font-medium text-[var(--ink)] truncate">
											{r.patientName}
										</div>
										<div className="text-xs text-[var(--ink-muted)] flex items-center gap-1.5 flex-wrap">
											<DenteBadge tone="warning">
												{BUCKET_LABELS_RU[r.bucket] ?? r.bucket}
											</DenteBadge>
											{r.oldestChargeAt ? (
												<span>с {String(r.oldestChargeAt).slice(0, 10)}</span>
											) : null}
										</div>
									</div>
									<DenteMoney
										kopecks={r.debtKopecks ?? rublesToKopecks(r.debtRub)}
										size="sm"
										emphasize="debt"
									/>
								</div>
							)}
						/>
					</DenteCard>

					<DenteCard padding="none" className="overflow-hidden">
						<div className="h-12 px-4 border-b border-[var(--line)] flex items-center justify-between">
							<span className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
								<Wallet className="w-4 h-4 text-[var(--primary-text)]" />
								Авансовые депозиты ({prepayments.length})
							</span>
						</div>
						<DenteVirtualTable
							rows={prepayments}
							columns={prepaymentColumns}
							getRowKey={(p, idx) => p.patientId || `${p.patientName}-${idx}`}
							rowHeightPx={48}
							containerHeightPx={380}
							ariaLabel="Авансовые депозиты пациентов"
							className="border-0 rounded-none"
							emptyState={
								<DenteEmptyState
									icon={<Wallet className="w-8 h-8" />}
									title="Активных авансов нет"
									className="py-8"
								/>
							}
							renderMobileCard={(p) => (
								<div className="flex items-center justify-between gap-3">
									<div className="text-sm font-medium text-[var(--ink)] truncate">
										{p.patientName}
									</div>
									<DenteMoney
										kopecks={p.prepaidKopecks ?? rublesToKopecks(p.prepaidRub)}
										size="sm"
										emphasize="positive"
										className="text-[var(--primary-text)]"
									/>
								</div>
							)}
						/>
					</DenteCard>
				</div>
			)}
		</div>
	);
};
