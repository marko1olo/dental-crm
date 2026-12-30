import React, { useState } from "react";
import {
	AlertTriangle,
	CheckCircle2,
	ChevronDown,
	ChevronUp,
	HardDrive,
	Info,
	RefreshCw,
	ShieldCheck,
	Wifi,
} from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	type DenteBadgeTone,
} from "../../../../components/ui";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import { useLanHealthWatchdogQuery } from "./lanHealthWatchdogApi";
import {
	type LanHealthActionKind,
	type LanHealthCheckItem,
	type LanHealthCheckStatus,
	type LanHealthWatchdogReport,
} from "./lanHealthWatchdogEvaluator";

export interface LanHealthWatchdogCardProps {
	readonly initialReport?: LanHealthWatchdogReport | null | undefined;
	readonly onNavigateTab?: ((tab: "queues" | "backups" | "standby" | "topology") => void) | undefined;
}

function mapStatusToBadgeTone(status: LanHealthCheckStatus): DenteBadgeTone {
	if (status === "ok") return "success";
	if (status === "critical") return "danger";
	if (status === "warning") return "warning";
	return "neutral";
}

function renderStatusIcon(status: LanHealthCheckStatus): React.ReactNode {
	if (status === "ok") {
		return <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--ok-fg)] mt-0.5" aria-hidden="true" />;
	}
	if (status === "critical") {
		return <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--bad-fg)] mt-0.5" aria-hidden="true" />;
	}
	if (status === "warning") {
		return <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--warn-fg)] mt-0.5" aria-hidden="true" />;
	}
	return <Info className="w-4 h-4 shrink-0 text-[var(--ink-muted)] mt-0.5" aria-hidden="true" />;
}

export const LanHealthWatchdogCard: React.FC<LanHealthWatchdogCardProps> = ({
	initialReport = null,
	onNavigateTab,
}) => {
	const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
	const watchdogQuery = useLanHealthWatchdogQuery({ enabled: initialReport === null });
	const report = initialReport ?? watchdogQuery.data ?? null;

	const handleCheckAction = (kind: LanHealthActionKind) => {
		if (kind === "refresh_all") {
			void watchdogQuery.refetch();
			return;
		}
		if (kind === "open_queues") {
			if (onNavigateTab) {
				onNavigateTab("queues");
			} else {
				navigateClinicHash("settings/it-admin");
			}
			return;
		}
		if (kind === "open_backups") {
			if (onNavigateTab) {
				onNavigateTab("backups");
			} else {
				navigateClinicHash("settings/data?tab=backup");
			}
			return;
		}
		if (kind === "open_standby") {
			if (onNavigateTab) {
				onNavigateTab("standby");
			} else {
				navigateClinicHash("settings/data?tab=backup");
			}
			return;
		}
		if (kind === "open_topology_switch") {
			if (onNavigateTab) {
				onNavigateTab("topology");
			} else {
				navigateClinicHash("#/auth/topology");
			}
		}
	};

	const renderCheckItem = (item: LanHealthCheckItem) => {
		const actionKind = item.actionKind;
		const actionLabel = item.actionLabel;
		return (
			<div
				key={item.id}
				data-testid={`lan-health-check-${item.id}`}
				className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/60 p-3 flex flex-col justify-between gap-2 min-w-0"
			>
				<div className="space-y-1.5 min-w-0">
					<div className="flex items-start justify-between gap-2 min-w-0">
						<span className="inline-flex items-start gap-2 text-xs font-semibold text-[var(--ink)] min-w-0 flex-1 leading-snug">
							{renderStatusIcon(item.status)}
							<span className="break-words">{item.title}</span>
						</span>
						<DenteBadge tone={mapStatusToBadgeTone(item.status)} className="shrink-0">
							{item.badgeLabel}
						</DenteBadge>
					</div>
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed break-words">
						{item.summary}
					</p>
				</div>

				{actionLabel && actionKind ? (
					<div className="pt-1 flex items-center justify-end">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => handleCheckAction(actionKind)}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid={`lan-health-action-${item.id}`}
						>
							{actionLabel}
						</DenteButton>
					</div>
				) : null}
			</div>
		);
	};

	return (
		<DenteCard
			title="Здоровье сети и сервера клиники"
			subtitle="8 автоматических проверок связи, сертификата, копий, очередей, диска и защиты от конфликта серверов."
			data-testid="lan-health-watchdog-card"
			headerActions={
				<div className="flex items-center gap-2 shrink-0">
					{report ? (
						<DenteBadge tone={mapStatusToBadgeTone(report.overallStatus)}>
							{report.overallLabel}
						</DenteBadge>
					) : null}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={watchdogQuery.isFetching}
						onClick={() => void watchdogQuery.refetch()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						className="max-md:min-h-[44px]"
						data-testid="btn-lan-health-watchdog-refresh"
					>
						Проверить сейчас
					</DenteButton>
				</div>
			}
		>
			{watchdogQuery.isError && !report ? (
				<div
					className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] flex flex-wrap items-center justify-between gap-2"
					role="alert"
				>
					<span className="text-xs text-[var(--bad-fg)]">
						Не удалось проверить сеть клиники. Данные не затронуты — нажмите «Повторить».
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void watchdogQuery.refetch()}
					>
						Повторить
					</DenteButton>
				</div>
			) : !report ? (
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" data-testid="lan-health-watchdog-loading">
					{Array.from({ length: 4 }).map((_, idx) => (
						<div
							key={idx}
							className="h-20 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 animate-pulse"
						/>
					))}
				</div>
			) : (
				<div className="space-y-3">
					<div
						className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
						data-testid="lan-health-watchdog-grid"
					>
						{report.checks.map(renderCheckItem)}
					</div>

					<div className="pt-2 border-t border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
						<div className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1.5">
							<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<span>
								В норме: {report.okCount} из {report.checks.length}
								{report.attentionCount > 0 ? ` · требуют внимания: ${report.attentionCount}` : ""}
							</span>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => handleCheckAction("open_topology_switch")}
								leftIcon={<Wifi className="w-3.5 h-3.5 shrink-0" />}
								className="w-full sm:w-auto max-md:min-h-[44px]"
								data-testid="btn-lan-health-switch-topology"
							>
								Сменить режим этого ПК
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowTechnicalDetails((prev) => !prev)}
								rightIcon={
									showTechnicalDetails ? (
										<ChevronUp className="w-3.5 h-3.5 shrink-0" />
									) : (
										<ChevronDown className="w-3.5 h-3.5 shrink-0" />
									)
								}
								className="w-full sm:w-auto max-md:min-h-[44px]"
								data-testid="btn-lan-health-tech-details"
							>
								{showTechnicalDetails ? "Скрыть детали" : "Технические детали"}
							</DenteButton>
						</div>
					</div>

					{showTechnicalDetails ? (
						<div
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 space-y-1.5"
							data-testid="lan-health-tech-details-panel"
						>
							<div className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
								<HardDrive className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<span>Сводка параметров узла</span>
							</div>
							<div className="space-y-1">
								{report.checks.map((item) => (
									<div
										key={item.id}
										className="text-xs text-[var(--ink-muted)] font-mono break-words"
									>
										<span className="font-sans font-medium text-[var(--ink)]">{item.title}: </span>
										{item.technicalDetail}
									</div>
								))}
							</div>
						</div>
					) : null}
				</div>
			)}
		</DenteCard>
	);
};
