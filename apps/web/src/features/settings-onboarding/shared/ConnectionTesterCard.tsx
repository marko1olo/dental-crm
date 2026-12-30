import type { ConnectionTestResult } from "@dental/shared";
import { Activity, AlertTriangle, CheckCircle2, Clock, RefreshCw, WifiOff } from "lucide-react";
import React, { useMemo, useState } from "react";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteStatusBanner,
	type DenteBadgeTone,
} from "../../../components/ui";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	TESTER_META_BY_TARGET,
	sanitizeClinicalText,
	useConnectionTestersStatus,
	useRunConnectionTester,
	type CanonicalTesterTarget,
	type ConnectionTestRequestBody,
} from "./connectionTesterApi";

export interface ConnectionTesterCardProps {
	readonly target: CanonicalTesterTarget;
	readonly title?: string | undefined;
	readonly description?: string | undefined;
	readonly requestTargetOverride?: string | undefined;
	readonly buildRequestBody?: (() => ConnectionTestRequestBody) | undefined;
	readonly onTestSuccess?: ((result: ConnectionTestResult) => void) | undefined;
	readonly onTestError?: ((error: Error) => void) | undefined;
	readonly compact?: boolean | undefined;
	readonly embedded?: boolean | undefined;
	readonly showTechnicalDetails?: boolean | undefined;
	readonly className?: string | undefined;
}

function formatVerifiedAtRu(iso: string | null | undefined): string | null {
	if (!iso) return null;
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return null;
	return date.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function resolveStatusVisual(
	status: ConnectionTestResult["status"] | null,
	lastVerifyOk: boolean | null | undefined,
): { readonly label: string; readonly tone: DenteBadgeTone } {
	if (status === "ok" || (status === null && lastVerifyOk === true)) {
		return { label: "Подключено", tone: "success" };
	}
	if (status === "not_configured") {
		return { label: "Не настроено", tone: "neutral" };
	}
	if (status === "offline") {
		return { label: "Нет связи", tone: "warning" };
	}
	if (status === "error" || (status === null && lastVerifyOk === false)) {
		return { label: "Ошибка проверки", tone: "danger" };
	}
	return { label: "Не проверялось", tone: "neutral" };
}

export const ConnectionTesterCard: React.FC<ConnectionTesterCardProps> = ({
	target,
	title,
	description,
	requestTargetOverride,
	buildRequestBody,
	onTestSuccess,
	onTestError,
	compact = false,
	embedded = false,
	showTechnicalDetails = false,
	className = "",
}) => {
	const meta = TESTER_META_BY_TARGET[target];
	const { data: overviewList } = useConnectionTestersStatus();
	const effectiveTarget = requestTargetOverride ?? target;
	const testMutation = useRunConnectionTester(effectiveTarget);

	const [lastResult, setLastResult] = useState<ConnectionTestResult | null>(null);
	const [requestError, setRequestError] = useState<string | null>(null);
	const [demoNotice, setDemoNotice] = useState<string | null>(null);
	const isDemo = isDemoShowcaseMode();

	const overviewItem = useMemo(
		() => overviewList?.find((item) => item.target === target) ?? null,
		[overviewList, target],
	);

	const handleRunTest = async () => {
		setRequestError(null);
		setDemoNotice(null);
		if (isDemo) {
			const msg =
				"Недоступно в демо-режиме: проверка внешних подключений отключена, чтобы не обращаться к боевым сервисам.";
			setDemoNotice(msg);
			showToast("Проверка внешних подключений отключена в демо-режиме", "info");
			return;
		}
		try {
			const payload = buildRequestBody ? buildRequestBody() : undefined;
			const result = await testMutation.mutateAsync(payload);
			setLastResult(result);
			const cleanSummary = showTechnicalDetails
				? result.summaryRu
				: sanitizeClinicalText(result.summaryRu);
			if (result.ok) {
				showToast(cleanSummary, "success");
			} else if (result.status === "not_configured") {
				showToast(cleanSummary, "info");
			} else {
				showToast(cleanSummary, "warning");
			}
			onTestSuccess?.(result);
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить подключение";
			setRequestError(msg);
			showToast(msg, "error");
			onTestError?.(err instanceof Error ? err : new Error(msg));
		}
	};

	const statusVisual =
		isDemo && !lastResult && overviewItem?.lastVerifyOk == null
			? { label: "Недоступно в демо", tone: "neutral" as DenteBadgeTone }
			: resolveStatusVisual(
					lastResult?.status ?? null,
					overviewItem?.lastVerifyOk,
				);

	const verifiedAt = formatVerifiedAtRu(
		lastResult?.checkedAt ?? overviewItem?.lastVerifiedAt,
	);

	const rawSummary =
		lastResult?.summaryRu ?? overviewItem?.lastVerifyMessage ?? null;
	const displaySummary = rawSummary
		? showTechnicalDetails
			? rawSummary
			: sanitizeClinicalText(rawSummary)
		: null;

	const rawHint = lastResult?.remediationHintRu ?? null;
	const displayHint = rawHint
		? showTechnicalDetails
			? rawHint
			: sanitizeClinicalText(rawHint)
		: null;

	const content = (
		<>
			<div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
				<div className="min-w-0 flex-1 space-y-1.5">
					<div className="flex flex-wrap items-center gap-2">
						<span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							{statusVisual.tone === "success" ? (
								<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							) : statusVisual.tone === "danger" ? (
								<AlertTriangle className="w-4 h-4 text-[var(--bad-fg)] shrink-0" aria-hidden="true" />
							) : statusVisual.tone === "warning" ? (
								<WifiOff className="w-4 h-4 text-[var(--warn-fg)] shrink-0" aria-hidden="true" />
							) : (
								<Activity className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
							)}
							<span>{title ?? meta.titleRu}</span>
						</span>
						<span data-testid={`connection-tester-status-${target}`}>
							<DenteBadge tone={statusVisual.tone}>
								{statusVisual.label}
							</DenteBadge>
						</span>
						{verifiedAt ? (
							<span className="inline-flex items-center gap-1 text-xs text-[var(--ink-muted)]">
								<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								<span>Проверено: {verifiedAt}</span>
							</span>
						) : null}
					</div>

					<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
						{description ?? meta.descriptionRu}
					</p>

					{displaySummary ? (
						<p
							className="text-xs font-medium text-[var(--ink)] m-0 leading-relaxed"
							data-testid={`connection-tester-summary-${target}`}
						>
							{displaySummary}
						</p>
					) : null}

					{displayHint ? (
						<p
							className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed"
							data-testid={`connection-tester-hint-${target}`}
						>
							Рекомендация: {displayHint}
						</p>
					) : null}

					{showTechnicalDetails && lastResult?.technicalDetail ? (
						<div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)] font-mono">
							Код: {lastResult.technicalDetail.code}
							{typeof lastResult.technicalDetail.httpStatus === "number"
								? ` · HTTP ${lastResult.technicalDetail.httpStatus}`
								: ""}
							{lastResult.technicalDetail.endpointRedacted
								? ` · ${lastResult.technicalDetail.endpointRedacted}`
								: ""}
						</div>
					) : null}
				</div>

				<div className="shrink-0 flex items-center sm:justify-end">
					<DenteButton
						type="button"
						variant="secondary"
						size={compact ? "sm" : "md"}
						onClick={() => void handleRunTest()}
						loading={testMutation.isPending}
						data-testid={`connection-tester-btn-${target}`}
						className="w-full sm:w-auto max-sm:min-h-[44px]"
						leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>{testMutation.isPending ? "Проверяем" : "Проверить связь"}</span>
					</DenteButton>
				</div>
			</div>

			{demoNotice ? (
				<p
					className="mt-2.5 text-xs text-[var(--ink-muted)] m-0 leading-relaxed"
					role="status"
					data-testid={`connection-tester-demo-notice-${target}`}
				>
					{demoNotice}
				</p>
			) : null}

			{requestError ? (
				<div className="mt-3" data-testid={`connection-tester-error-${target}`}>
					<DenteStatusBanner
						tone="warning"
						message="Ошибка проверки подключения"
						detail={requestError}
						actionLabel="Повторить"
						onAction={() => void handleRunTest()}
					/>
				</div>
			) : null}
		</>
	);

	if (embedded) {
		return (
			<div
				className={`rounded-xl border-0 bg-[var(--paper)] p-3 ${className}`.trim()}
				data-testid={`connection-tester-card-${target}`}
			>
				{content}
			</div>
		);
	}

	return (
		<DenteCard
			padding={compact ? "sm" : "md"}
			className={className}
			data-testid={`connection-tester-card-${target}`}
		>
			{content}
		</DenteCard>
	);
};
