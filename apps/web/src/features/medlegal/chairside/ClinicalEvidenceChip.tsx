import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileWarning, RefreshCw, ShieldCheck } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteTextarea,
	ResponsiveModalSurface,
} from "../../../components/ui";
import {
	fetchVisitEvidenceScoreCached,
	recordVisitRefusalOverride,
	VisitEvidenceAccessDeniedError,
	VisitNotReadyError,
} from "../medlegalApi";
import { formatAgeRegimeLabel, isUuidString, sanitizeClinicalEvidenceItemTitle } from "../medlegalCopyHelpers";
import type { ClinicalEvidenceEvaluation } from "../medlegalSchemas";

export type ClassifiedEvidenceScoreError =
	| { readonly kind: "access_denied" }
	| { readonly kind: "not_ready" }
	| { readonly kind: "error"; readonly message: string };

export function classifyEvidenceScoreError(err: unknown): ClassifiedEvidenceScoreError {
	if (err instanceof VisitEvidenceAccessDeniedError) {
		return { kind: "access_denied" };
	}
	if (err instanceof VisitNotReadyError) {
		return { kind: "not_ready" };
	}
	return {
		kind: "error",
		message:
			err instanceof Error
				? err.message
				: "Не удалось загрузить оценку полноты карты.",
	};
}

export function shouldRenderClinicalEvidenceChip(params: {
	readonly visitId?: string | null | undefined;
	readonly open: boolean;
	readonly error: string | null;
	readonly evaluation: ClinicalEvidenceEvaluation | null;
}): boolean {
	if (!isUuidString(params.visitId)) {
		return false;
	}
	if (!params.open && !params.error && !params.evaluation) {
		return false;
	}
	if (
		!params.error &&
		params.evaluation &&
		params.evaluation.scorePercent >= 100 &&
		!params.evaluation.refusalOverrideApplied
	) {
		return false;
	}
	return true;
}

export interface ClinicalEvidenceChipProps {
	readonly visitId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly patientName?: string | null | undefined;
}

export const ClinicalEvidenceChip: React.FC<ClinicalEvidenceChipProps> = ({
	visitId,
	patientId,
	patientName,
}) => {
	const [open, setOpen] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [evaluation, setEvaluation] = useState<ClinicalEvidenceEvaluation | null>(null);

	const [showRefusalForm, setShowRefusalForm] = useState(false);
	const [refusalTitle, setRefusalTitle] = useState("Отказ от предложенного лечения или диагностики");
	const [refusalSummary, setRefusalSummary] = useState(
		"Пациент проинформирован о рисках, возможных осложнениях и альтернативах, от вмешательства отказался добровольно.",
	);
	const [savingRefusal, setSavingRefusal] = useState(false);
	const [refusalError, setRefusalError] = useState<string | null>(null);
	const [refusalSuccess, setRefusalSuccess] = useState<string | null>(null);

	const isMountedRef = useRef(true);
	const activeRequestIdRef = useRef(0);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
		};
	}, []);

	const loadScore = useCallback(
		async (options?: { readonly forceRefresh?: boolean | undefined }) => {
			const requestId = ++activeRequestIdRef.current;
			if (!isUuidString(visitId)) {
				setEvaluation(null);
				setError(null);
				setLoading(false);
				return;
			}
			setLoading(true);
			setError(null);
			try {
				const result = await fetchVisitEvidenceScoreCached(visitId, options);
				if (!isMountedRef.current || activeRequestIdRef.current !== requestId) {
					return;
				}
				setEvaluation(result);
			} catch (err) {
				if (!isMountedRef.current || activeRequestIdRef.current !== requestId) {
					return;
				}
				const classified = classifyEvidenceScoreError(err);
				if (classified.kind === "access_denied" || classified.kind === "not_ready") {
					setEvaluation(null);
					setError(null);
					setOpen(false);
					return;
				}
				setError(classified.message);
			} finally {
				if (isMountedRef.current && activeRequestIdRef.current === requestId) {
					setLoading(false);
				}
			}
		},
		[visitId],
	);

	useEffect(() => {
		setEvaluation(null);
		setError(null);
		void loadScore();
		return () => {
			activeRequestIdRef.current += 1;
		};
	}, [loadScore]);

	if (
		!isUuidString(visitId) ||
		!shouldRenderClinicalEvidenceChip({
			visitId,
			open,
			error,
			evaluation,
		})
	) {
		return null;
	}

	const handleSubmitRefusal = async (e: React.FormEvent) => {
		e.preventDefault();
		const targetPatientId = evaluation?.patientId ?? patientId;
		if (!isUuidString(targetPatientId)) {
			setRefusalError("Не определена карта пациента для сохранения отказа.");
			return;
		}
		if (!refusalTitle.trim() || !refusalSummary.trim()) {
			setRefusalError("Заполните заголовок и клиническое обоснование отказа.");
			return;
		}
		setSavingRefusal(true);
		setRefusalError(null);
		setRefusalSuccess(null);
		try {
			await recordVisitRefusalOverride({
				patientId: targetPatientId,
				visitId,
				title: refusalTitle.trim(),
				summary: refusalSummary.trim(),
			});
			setRefusalSuccess("Отказ зафиксирован в карте пациента.");
			setShowRefusalForm(false);
			await loadScore({ forceRefresh: true });
		} catch (err) {
			setRefusalError(
				err instanceof Error
					? err.message
					: "Не удалось зафиксировать отказ от вмешательства.",
			);
		} finally {
			setSavingRefusal(false);
		}
	};

	const scorePercent = evaluation?.scorePercent ?? 0;
	const missingCount = evaluation?.missingRequiredCodes.length ?? 0;
	const triggerTone = error
		? "text-[var(--bad-fg)] border-[var(--bad-fg)]/30"
		: missingCount > 0
			? "text-[var(--warn-fg)] border-[var(--warn-fg)]/30"
			: "text-[var(--ok-fg)] border-[var(--ok-fg)]/30";

	const handleCloseModal = () => {
		setOpen(false);
		setShowRefusalForm(false);
		setRefusalError(null);
	};

	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="clinical-evidence-chip"
				className={`${triggerTone} max-sm:px-2`}
				onClick={() => setOpen(true)}
				leftIcon={
					error ? (
						<AlertTriangle className="w-3.5 h-3.5" />
					) : missingCount > 0 ? (
						<FileWarning className="w-3.5 h-3.5" />
					) : (
						<ShieldCheck className="w-3.5 h-3.5" />
					)
				}
				title="Неблокирующий контроль полноты документации приёма"
			>
				<span>
					{error
						? "Проверка карты"
						: evaluation?.refusalOverrideApplied
							? `Отказ ${scorePercent}%`
							: `Полнота ${scorePercent}%`}
				</span>
			</DenteButton>

			<ResponsiveModalSurface
				open={open}
				onClose={handleCloseModal}
				title="Полнота оформления приёма"
				subtitle={patientName ?? undefined}
				size="md"
				testId="clinical-evidence-modal"
				headerActions={
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
						loading={loading}
						onClick={() => void loadScore({ forceRefresh: true })}
					>
						Обновить
					</DenteButton>
				}
				footer={null}
			>
				<div className="space-y-2 sm:space-y-3 text-sm text-[var(--ink)]">
					{error ? (
						<div className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-2.5 text-xs text-[var(--bad-fg)] space-y-2">
							<p className="m-0">{error}</p>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void loadScore({ forceRefresh: true })}
							>
								Повторить
							</DenteButton>
						</div>
					) : evaluation ? (
						<>
							<div className="flex flex-wrap items-center gap-1.5">
								<DenteBadge tone={missingCount > 0 ? "warning" : "success"} dot>
									Полнота карты: {scorePercent}%
								</DenteBadge>
								<DenteBadge tone="neutral">
									{formatAgeRegimeLabel(evaluation.ageRegime)}
								</DenteBadge>
								{evaluation.isDmsVisit ? (
									<DenteBadge tone="info">Приём по ДМС</DenteBadge>
								) : null}
								{evaluation.refusalOverrideApplied ? (
									<DenteBadge tone="success">Отказ пациента оформлен</DenteBadge>
								) : null}
							</div>

							<ul className="m-0 p-0 list-none space-y-1 sm:space-y-1.5">
								{evaluation.items.map((item) => (
									<li
										key={item.code}
										className="flex items-start gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 px-2.5 py-1 sm:py-2 text-xs leading-tight"
									>
										{item.satisfied ? (
											<CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--ok-fg)]" />
										) : (
											<AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--warn-fg)]" />
										)}
										<div className="min-w-0 flex-1">
											<div className="font-medium text-[var(--ink)]">
												{sanitizeClinicalEvidenceItemTitle(item.titleRu)}
											</div>
											<div className="text-[11px] sm:text-xs text-[var(--ink-muted)] mt-0.5">
												{item.satisfied
													? "Подтверждено в приёме"
													: item.severity === "mandatory"
														? "Рекомендуется дооформить до завершения визита"
														: "Дополнительная рекомендация"}
											</div>
										</div>
									</li>
								))}
							</ul>

							<p className="m-0 text-xs text-[var(--ink-muted)]">
								Напоминание для оформления приёма — сохранение карты, печать и оплата доступны в любой момент.
							</p>

							{refusalSuccess ? (
								<div className="rounded-lg border border-[var(--ok-fg)]/30 bg-[var(--success-soft)] px-2.5 py-2 text-xs text-[var(--ok-fg)]">
									{refusalSuccess}
								</div>
							) : null}

							{!showRefusalForm ? (
								<div className="flex justify-end">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => setShowRefusalForm(true)}
									>
										Оформить отказ пациента
									</DenteButton>
								</div>
							) : (
								<form
									onSubmit={(e) => void handleSubmitRefusal(e)}
									className="space-y-2 border-t border-[var(--line)] pt-2.5"
								>
									<DenteInput
										label="Основание документа"
										value={refusalTitle}
										onChange={(e) => setRefusalTitle(e.target.value)}
									/>
									<DenteTextarea
										label="Разъяснённые риски и выбор пациента"
										rows={3}
										value={refusalSummary}
										onChange={(e) => setRefusalSummary(e.target.value)}
									/>
									{refusalError ? (
										<p className="m-0 text-xs text-[var(--bad-fg)]">{refusalError}</p>
									) : null}
									<div className="flex items-center justify-end gap-2">
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => setShowRefusalForm(false)}
										>
											Отмена
										</DenteButton>
										<DenteButton
											type="submit"
											variant="primary"
											size="sm"
											loading={savingRefusal}
										>
											Сохранить отказ
										</DenteButton>
									</div>
								</form>
							)}
						</>
					) : (
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							Проверяем полноту оформления документов приёма…
						</p>
					)}
				</div>
			</ResponsiveModalSurface>
		</>
	);
};
