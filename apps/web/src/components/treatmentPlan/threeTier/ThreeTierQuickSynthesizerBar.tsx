import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, MicOff, Sparkles } from "lucide-react";
import type { Synthesize3TierPlanResponse } from "@dental/shared";
import { useUnifiedDictation } from "../../../hooks/useUnifiedDictation";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteTextarea } from "../../ui/DenteTextarea";
import { synthesizeThreeTierPlanApi } from "./threeTierPlanApi";

export interface ThreeTierQuickSynthesizerBarProps {
	readonly patientId?: string | undefined;
	readonly studyId?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly selectedTeeth?: readonly number[] | undefined;
	readonly highlightedTooth?: number | null | undefined;
	readonly onHighlightTooth?: ((toothNumber: number | null) => void) | undefined;
	readonly onSynthesized: (result: Synthesize3TierPlanResponse) => void;
	readonly hasResult?: boolean | undefined;
	readonly primaryActionAllowed?: boolean | undefined;
	readonly className?: string | undefined;
}

export const ThreeTierQuickSynthesizerBar: React.FC<
	ThreeTierQuickSynthesizerBarProps
> = ({
	patientId,
	studyId,
	doctorId,
	selectedTeeth = [],
	highlightedTooth = null,
	onHighlightTooth,
	onSynthesized,
	hasResult = false,
	primaryActionAllowed = false,
	className = "",
}) => {
	const [summaryText, setSummaryText] = useState("");
	const [isExpanded, setIsExpanded] = useState(true);
	const [isLoading, setIsLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	const { isRecording, toggleDictation } = useUnifiedDictation({
		patientId: patientId ?? null,
		onResult: (recognized) => {
			const clean = recognized.trim();
			if (!clean) return;
			setSummaryText((prev) => (prev.trim() ? `${prev.trim()} ${clean}` : clean));
		},
	});

	useEffect(() => {
		return () => {
			abortRef.current?.abort();
		};
	}, []);

	const handleGenerate = useCallback(async () => {
		setErrorText(null);
		if (!patientId) {
			setErrorText(
				"Откройте карту пациента, чтобы подобрать варианты по активному прейскуранту клиники.",
			);
			return;
		}
		const trimmed = summaryText.trim();
		const fallbackSummary =
			trimmed ||
			(selectedTeeth.length > 0
				? `Клиническая санация зубов ${selectedTeeth.join(", ")}`
				: "");

		if (!fallbackSummary) {
			setErrorText(
				"Опишите клиническую задачу или выберите зубы для расчёта трёх вариантов.",
			);
			return;
		}

		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setIsLoading(true);

		try {
			const response = await synthesizeThreeTierPlanApi(
				{
					patientId,
					...(studyId ? { studyId } : {}),
					...(doctorId ? { doctorId } : {}),
					voiceSummary: fallbackSummary,
					...(selectedTeeth.length > 0
						? { selectedTeeth: [...selectedTeeth] }
						: {}),
					installmentMonths: 12,
				},
				controller.signal,
			);
			onSynthesized(response);
			setIsExpanded(false);
		} catch (err: unknown) {
			if (err instanceof Error && err.name === "AbortError") {
				return;
			}
			const message =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сформировать три варианта плана. Повторите попытку.";
			setErrorText(message);
		} finally {
			setIsLoading(false);
		}
	}, [patientId, studyId, doctorId, summaryText, selectedTeeth, onSynthesized]);

	if (hasResult && !isExpanded) {
		return (
			<section
				className={`rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 px-3 py-1 sm:py-1.5 flex items-center justify-between gap-2 ${className}`}
				data-testid="three-tier-quick-synthesizer"
			>
				<div className="flex items-center gap-2 min-w-0">
					<span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--teal-surface)] text-[var(--accent-text)] shrink-0">
						<Sparkles className="w-3.5 h-3.5 shrink-0" />
					</span>
					<span className="text-xs font-medium text-[var(--ink-2)] leading-snug">
						<span className="hidden sm:inline">
							Варианты плана подобраны по прейскуранту ({summaryText.trim().split(/\s+/).slice(0, 5).join(" ")})
						</span>
						<span className="sm:hidden">Варианты подобраны</span>
					</span>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setIsExpanded(true)}
					className="shrink-0 max-md:min-h-[44px]"
				>
					<span className="hidden sm:inline">Изменить запрос</span>
					<span className="sm:hidden">Изменить</span>
				</DenteButton>
			</section>
		);
	}

	return (
		<section
			className={`rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)]/70 p-3 sm:p-4 space-y-2.5 ${className}`}
			data-testid="three-tier-quick-synthesizer"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--teal-surface)] text-[var(--accent-text)] shrink-0">
						<Sparkles className="w-4 h-4 shrink-0" />
					</span>
					<div className="min-w-0">
						<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
							Подбор 3 вариантов плана по прейскуранту
						</h3>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Надиктуйте или опишите клинические задачи для смет Эконом, Оптимум и Премиум
						</p>
					</div>
				</div>

				{selectedTeeth.length > 0 && (
					<div className="flex flex-wrap items-center gap-1.5" aria-label="Отмеченные зубы">
						{selectedTeeth.slice(0, 8).map((tooth) => {
							const isActive = highlightedTooth === tooth;
							return (
								<button
									key={tooth}
									type="button"
									onClick={() => onHighlightTooth?.(isActive ? null : tooth)}
									className={`max-md:min-h-[44px] h-8 px-2.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
										isActive
											? "bg-[var(--teal-surface)] text-[var(--accent-text)] border-[var(--primary)]"
											: "bg-[var(--paper)] text-[var(--ink-2)] border-[var(--line)] hover:border-[var(--primary)]/50"
									}`}
								>
									Зуб {tooth}
								</button>
							);
						})}
					</div>
				)}
			</div>

			<div className="space-y-2">
				<DenteTextarea
					rows={2}
					value={summaryText}
					onChange={(e) => setSummaryText(e.target.value)}
					placeholder="Например: профессиональная гигиена, лечение кариеса зуба 16, эндодонтия 36, имплантация и коронка на 25"
					aria-label="Клиническое описание для 3 вариантов плана"
					isVoiceListening={isRecording}
					onVoiceInsert={() => {
						void toggleDictation();
					}}
				/>

				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						{isRecording && (
							<DenteBadge tone="accent" dot>
								<span className="inline-flex items-center gap-1">
									<MicOff className="w-3.5 h-3.5 shrink-0" />
									Идёт запись голоса
								</span>
							</DenteBadge>
						)}
						{hasResult && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => setIsExpanded(false)}
							>
								Свернуть
							</DenteButton>
						)}
					</div>

					<DenteButton
						variant={primaryActionAllowed ? "primary" : "secondary"}
						size="md"
						loading={isLoading}
						onClick={() => {
							void handleGenerate();
						}}
						className="max-md:w-full max-md:min-h-[44px]"
						data-testid="three-tier-synthesize-btn"
					>
						<Sparkles className="w-4 h-4 shrink-0" />
						<span>{isLoading ? "Подбор вариантов..." : "Подобрать 3 варианта"}</span>
					</DenteButton>
				</div>
			</div>

			{errorText && (
				<div
					role="alert"
					className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]"
				>
					<div className="flex items-center gap-2">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span>{errorText}</span>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => {
							void handleGenerate();
						}}
					>
						Повторить
					</DenteButton>
				</div>
			)}
		</section>
	);
};
