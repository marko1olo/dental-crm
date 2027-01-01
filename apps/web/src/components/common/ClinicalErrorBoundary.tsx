/**
 * DENTE CRM — Clinical Error Boundary & Draft Recovery Architecture
 *
 * Catches localized rendering errors in clinical workspaces (VisitView, LeadsKanbanView, ScheduleView)
 * without tearing down the entire React application or displaying a blank white screen.
 *
 * KEY FEATURES:
 * - Localized isolation: Only the affected workspace crashes; navigation shell, header, and other tabs remain functional.
 * - 1-Click "Повторить попытку": Re-mounts the workspace component tree without a full page refresh.
 * - 1-Click "Восстановить черновик из локального кэша": Inspects L1 RAM and persistent storage
 *   (IndexedDB / localStorage) to restore unsaved doctor notes, complaints, and dental charts.
 * - Zero Emojis, WCAG compliant contrast, macOS / Apple Clinical HIG styling with design tokens.
 */

import React, { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, FileText, RefreshCw } from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { getEffectiveClinicTimezoneFromStore } from "../../lib/effectiveClinicTimezone";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { loadVisitDraftSync } from "../../services/offline/offlineStorage";
import { useVisitStore } from "../../store/visitStore";
import { useAppStore } from "../../store/appStore";
import { DenteButton } from "../ui";

export interface ClinicalErrorBoundaryProps {
	/** Human-readable name of the protected clinical workspace (e.g., "Медкарта приёма", "Расписание", "Канбан") */
	workspaceName: string;
	/** Key identifying the domain workspace: 'visit' | 'schedule' | 'leads' | string */
	workspaceKey?: "visit" | "schedule" | "leads" | string;
	/** Optional visit identifier for automated draft recovery */
	visitId?: string;
	/** Optional patient identifier */
	patientId?: string;
	/** Custom draft recovery callback if workspace has custom persistence */
	onRecoverDraft?: () => void | Promise<void>;
	/** Callback when user resets or retries the error boundary */
	onReset?: () => void;
	/** Show collapsed technical error details (defaults to import.meta.env.DEV) */
	showDevDetails?: boolean | undefined;
	/** Child elements */
	children?: ReactNode | undefined;
}

export interface ClinicalErrorBoundaryState {
	hasError: boolean;
	error: Error | null;
	errorInfo: ErrorInfo | null;
	occurredAt: Date | null;
	draftRecovered: boolean;
	recoveredSummary: string | null;
}

export class ClinicalErrorBoundary extends Component<
	ClinicalErrorBoundaryProps,
	ClinicalErrorBoundaryState
> {
	constructor(props: ClinicalErrorBoundaryProps) {
		super(props);
		this.state = {
			hasError: false,
			error: null,
			errorInfo: null,
			occurredAt: null,
			draftRecovered: false,
			recoveredSummary: null,
		};
	}

	static getDerivedStateFromError(error: unknown): Partial<ClinicalErrorBoundaryState> {
		return {
			hasError: true,
			error: error instanceof Error ? error : new Error(String(error)),
			occurredAt: new Date(),
		};
	}

	componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
		logger.error(
			`[ClinicalErrorBoundary] Rendering crash caught in workspace '${this.props.workspaceName}'`,
			error,
			errorInfo.componentStack,
		);
	}

	private handleRetry = (): void => {
		this.setState({
			hasError: false,
			error: null,
			errorInfo: null,
			draftRecovered: false,
			recoveredSummary: null,
		});
		this.props.onReset?.();
	};

	private handleRecoverDraft = async (): Promise<void> => {
		const { workspaceKey = "visit", visitId, onRecoverDraft } = this.props;

		try {
			if (onRecoverDraft) {
				await onRecoverDraft();
				this.setState({
					draftRecovered: true,
					recoveredSummary: "Черновик восстановлен пользовательским обработчиком.",
				});
				showToast("Черновик восстановлен из локального кэша", "success");
				return;
			}

			if (workspaceKey === "visit") {
				const effectiveVisitId = visitId || useAppStore.getState().dashboard?.activeVisit?.id;
				if (effectiveVisitId) {
					const draft = loadVisitDraftSync(effectiveVisitId);
					if (draft && isPlainRecord(draft.data)) {
						const form = draft.data;
						useVisitStore.getState().setVisitNoteForm({
							complaint: typeof form.complaint === "string" ? form.complaint : "",
							anamnesis: typeof form.anamnesis === "string" ? form.anamnesis : "",
							objectiveStatus: typeof form.objectiveStatus === "string" ? form.objectiveStatus : "",
							diagnosis: typeof form.diagnosis === "string" ? form.diagnosis : "",
							treatmentPlan: typeof form.treatmentPlan === "string" ? form.treatmentPlan : "",
						});
						const clinicTz = getEffectiveClinicTimezoneFromStore();
						const draftTime = new Date(draft.updatedAt);
						const formattedDraftTime = Number.isNaN(draftTime.getTime())
							? "—"
							: formatInClinicTz(draftTime, clinicTz, "HH:mm:ss");
						this.setState({
							draftRecovered: true,
							recoveredSummary: `Восстановлен черновик приёма от ${formattedDraftTime}.`,
						});
						showToast("Черновик медицинской карты восстановлен из памяти", "success");
						this.handleRetry();
						return;
					}
				}

				// If no specific visit draft found, check store form
				const currentForm = useVisitStore.getState().visitNoteForm;
				if (currentForm.complaint || currentForm.diagnosis) {
					this.setState({
						draftRecovered: true,
						recoveredSummary: "Данные активной формы сохранены в оперативной памяти.",
					});
					showToast("Данные формы сохранены в памяти", "info");
					this.handleRetry();
					return;
				}
			}

			this.setState({
				draftRecovered: true,
				recoveredSummary: "Локальный черновик для этого раздела не найден. После повторной загрузки проверьте последние изменения.",
			});
			showToast("Локальный черновик для этого раздела не найден", "info");
			this.handleRetry();
		} catch (err) {
			logger.error("[ClinicalErrorBoundary] Failed to recover draft", err);
			showToast("Не удалось автоматически восстановить черновик", "warning");
		}
	};

	render(): ReactNode {
		const { hasError, error, occurredAt, draftRecovered, recoveredSummary } = this.state;
		const {
			workspaceName,
			workspaceKey = "visit",
			onRecoverDraft,
			children,
			showDevDetails = Boolean(import.meta.env?.DEV),
		} = this.props;
		const canRecoverDraft = workspaceKey === "visit" || Boolean(onRecoverDraft);

		if (!hasError) {
			return children;
		}

		return (
			<section
				className="clinical-error-boundary-card w-full max-w-3xl min-w-0 overflow-hidden box-border px-4 py-4 sm:p-6 my-3 sm:my-4 mx-auto rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-md"
				role="alert"
				aria-live="assertive"
			>
				<div className="flex items-start gap-3 mb-3 min-w-0">
					<div className="flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-[var(--danger)]/10 text-[var(--danger)] shrink-0">
						<AlertTriangle className="w-5 h-5" />
					</div>
					<div className="min-w-0 flex-1">
						<h2 className="text-base sm:text-lg font-semibold leading-snug break-words">
							Не удалось открыть «{workspaceName}»
						</h2>
						<p className="text-xs sm:text-sm text-[var(--ink-muted)] leading-relaxed break-words mt-0.5">
							{canRecoverDraft
								? "При отображении раздела произошёл сбой. Остальные вкладки работают. Нажмите «Повторить» или проверьте сохранённый черновик записи."
								: "При отображении раздела произошёл сбой. Остальные вкладки работают. Нажмите «Повторить», чтобы загрузить раздел снова."}
						</p>
					</div>
				</div>

				{occurredAt && !Number.isNaN(occurredAt.getTime()) && (
					<p className="text-xs text-[var(--ink-muted)] mb-3">
						Время сбоя:{" "}
						{formatInClinicTz(
							occurredAt,
							getEffectiveClinicTimezoneFromStore(),
							"HH:mm:ss",
						)}
					</p>
				)}

				{error && showDevDetails && (
					<details className="mb-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs min-w-0 overflow-hidden">
						<summary className="px-3 py-2 cursor-pointer text-[var(--ink-muted)] font-medium select-none">
							Подробности для поддержки
						</summary>
						<div className="px-3 pb-2.5 font-mono text-[11px] text-[var(--ink-muted)] break-words max-h-24 overflow-y-auto">
							{error.message}
						</div>
					</details>
				)}

				{draftRecovered && recoveredSummary && (
					<div className="flex items-center gap-2 p-2.5 mb-3 rounded-lg bg-[var(--ok-bg)] border border-[var(--line)] text-[var(--ok-fg)] text-xs min-w-0">
						<CheckCircle2 className="w-4 h-4 shrink-0" />
						<span className="break-words">{recoveredSummary}</span>
					</div>
				)}

				<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 pt-1 min-w-0">
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						multiline
						onClick={this.handleRetry}
						className="w-full sm:w-auto min-h-[44px] md:min-h-[36px] whitespace-normal text-center"
						leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
					>
						Повторить
					</DenteButton>

					{canRecoverDraft && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							multiline
							onClick={this.handleRecoverDraft}
							className="w-full sm:w-auto min-h-[44px] md:min-h-[36px] whitespace-normal text-center"
							leftIcon={<FileText className="w-4 h-4 shrink-0" />}
						>
							Восстановить черновик
						</DenteButton>
					)}
				</div>
			</section>
		);
	}
}
