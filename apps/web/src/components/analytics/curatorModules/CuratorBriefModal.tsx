import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, FileText, RefreshCw } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteMoney,
	DenteSkeleton,
	DenteStatusBanner,
	ResponsiveModalSurface,
} from "../../ui";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import {
	formatPortalStatusRu,
	generateCuratorBriefRequest,
	type CuratorBriefDto,
} from "../../../features/revenue-autopilot";

export interface CuratorBriefModalProps {
	readonly open: boolean;
	readonly planId: string | null;
	readonly patientName: string;
	readonly planTitle: string;
	readonly onClose: () => void;
}

export const CuratorBriefModal: React.FC<CuratorBriefModalProps> = ({
	open,
	planId,
	patientName,
	planTitle,
	onClose,
}) => {
	const [brief, setBrief] = useState<CuratorBriefDto | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [focusQuestion, setFocusQuestion] = useState("");
	const [copied, setCopied] = useState(false);

	const loadBrief = useCallback(
		async (question?: string, signal?: AbortSignal) => {
			if (!planId) return;
			setIsLoading(true);
			setErrorText(null);
			try {
				const result = await generateCuratorBriefRequest({
					planId,
					focusQuestion: question?.trim() || undefined,
					signal,
				});
				if (!signal?.aborted) {
					setBrief(result);
				}
			} catch (err: unknown) {
				if (signal?.aborted) return;
				setErrorText(
					err instanceof Error
						? err.message
						: "Не удалось подготовить тезисы перед звонком",
				);
			} finally {
				if (!signal?.aborted) {
					setIsLoading(false);
				}
			}
		},
		[planId],
	);

	useEffect(() => {
		if (!open || !planId) {
			setBrief(null);
			setErrorText(null);
			setFocusQuestion("");
			setCopied(false);
			return;
		}
		const controller = new AbortController();
		void loadBrief(undefined, controller.signal);
		return () => controller.abort();
	}, [open, planId, loadBrief]);

	const handleCopy = () => {
		if (!brief) return;
		const fullText = [
			`${patientName} — ${planTitle}`,
			...brief.talkingPoints,
			brief.summary,
		]
			.filter(Boolean)
			.join("\n");
		void copyToClinicClipboard(fullText).then((ok) => {
			if (ok) {
				setCopied(true);
				showToast("Тезисы скопированы", "info");
				window.setTimeout(() => setCopied(false), 1800);
			} else {
				setCopied(false);
				showToast("Не удалось скопировать тезисы", "error");
			}
		});
	};

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={onClose}
			title="Шпаргалка перед звонком"
			subtitle={`${patientName} · ${planTitle}`}
			size="md"
			cancelLabel="Закрыть"
			primaryAction={
				brief
					? {
							label: copied ? "Скопировано" : "Скопировать тезисы",
							onClick: handleCopy,
						}
					: undefined
			}
			testId="curator-brief-modal"
		>
			<div className="space-y-4">
				{errorText ? (
					<DenteStatusBanner
						tone="warning"
						message="Не удалось подготовить тезисы"
						detail={errorText}
						actionLabel="Повторить"
						onAction={() => void loadBrief(focusQuestion)}
					/>
				) : null}

				{isLoading && !brief ? (
					<div className="space-y-3">
						<DenteSkeleton variant="card" />
						<DenteSkeleton variant="card" />
					</div>
				) : brief ? (
					<>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
								<div className="text-xs text-[var(--ink-muted)]">Сумма плана</div>
								<DenteMoney
									kopecks={brief.planTotalKopecks}
									size="md"
									align="left"
									className="mt-1 block"
								/>
							</div>
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
								<div className="text-xs text-[var(--ink-muted)]">
									Налоговый вычет 13%
								</div>
								<DenteMoney
									kopecks={brief.ndfl13DeductionEstimateKopecks}
									size="md"
									align="left"
									emphasize="positive"
									className="mt-1 block"
								/>
							</div>
						</div>

						<div className="flex flex-wrap items-center gap-2">
							<DenteBadge
								tone={brief.portalStatus === "viewed" ? "success" : "info"}
								icon={<FileText className="w-3 h-3" />}
							>
								{formatPortalStatusRu(brief.portalStatus)}
							</DenteBadge>
						</div>

						<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2">
							<div className="text-xs font-semibold text-[var(--ink-muted)]">
								Ключевые аргументы к разговору
							</div>
							<ul className="m-0 pl-4 space-y-1.5 text-sm text-[var(--ink)]">
								{brief.talkingPoints.map((pt, idx) => (
									<li key={idx}>{pt}</li>
								))}
							</ul>
							{brief.summary ? (
								<p className="m-0 pt-2 border-t border-[var(--line)] text-xs text-[var(--ink-muted)] leading-relaxed">
									{brief.summary}
								</p>
							) : null}
						</div>

						<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
							<div className="flex-1 min-w-0">
								<DenteInput
									value={focusQuestion}
									onChange={(e) => setFocusQuestion(e.target.value)}
									placeholder="Уточнить вопрос пациента перед звонком..."
									aria-label="Уточнение к шпаргалке"
								/>
							</div>
							<DenteButton
								variant="secondary"
								size="md"
								type="button"
								loading={isLoading}
								onClick={() => void loadBrief(focusQuestion)}
								leftIcon={
									copied ? (
										<Check className="w-4 h-4" aria-hidden="true" />
									) : (
										<RefreshCw className="w-4 h-4" aria-hidden="true" />
									)
								}
							>
								Обновить
							</DenteButton>
							{!brief ? null : (
								<DenteButton
									variant="ghost"
									size="md"
									type="button"
									onClick={handleCopy}
									className="sm:hidden"
									leftIcon={<Copy className="w-4 h-4" aria-hidden="true" />}
								>
									Копировать
								</DenteButton>
							)}
						</div>
					</>
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
