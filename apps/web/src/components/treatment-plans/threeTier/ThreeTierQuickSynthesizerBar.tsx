import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Mic, MicOff, Sparkles } from "lucide-react";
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
	readonly defaultCollapsed?: boolean | undefined;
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
	defaultCollapsed = false,
	primaryActionAllowed = false,
	className = "",
}) => {
	const [summaryText, setSummaryText] = useState("");
	const [isExpanded, setIsExpanded] = useState(!defaultCollapsed);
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
				{ signal: controller.signal },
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

	if ((hasResult || defaultCollapsed) && !isExpanded) {
		return (
			<section
				className={`rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 px-3 py-1.5 flex items-center justify-between gap-2 ${className}`}
				data-testid="three-tier-quick-synthesizer"
			>
				<div className="flex items-center gap-2 min-w-0">
					<span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--teal-surface)] text-[var(--accent-text)] shrink-0">
						<Sparkles className="w-3.5 h-3.5 shrink-0" />
					</span>
					<span className="text-xs font-medium text-[var(--ink-2)] leading-snug">
						{hasResult ? (
							<>
								<span className="hidden sm:inline">
									Варианты плана подобраны по прейскуранту ({summaryText.trim().split(/\s+/).slice(0, 5).join(" ")})
								</span>
								<span className="sm:hidden">Варианты подобраны</span>
							</>
						) : (
							<>
								<span className="hidden sm:inline">Быстрый подбор 3 вариантов плана по прейскуранту</span>
								<span className="sm:hidden">Подбор по прейскуранту</span>
							</>
						)}
					</span>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setIsExpanded(true)}
					className="shrink-0 max-md:min-h-[44px]"
				>
					<span className="hidden sm:inline">{hasResult ? "Изменить запрос" : "Подобрать"}</span>
					<span className="sm:hidden">{hasResult ? "Изменить" : "Подобрать"}</span>
				</DenteButton>
			</section>
		);
	}

	return (
		<section
			className={`rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)]/70 p-1.5 max-sm:px-2 max-sm:py-1 sm:p-3 space-y-1 max-sm:space-y-0.5 sm:space-y-2 ${className}`}
			data-testid="three-tier-quick-synthesizer"
		>
			<div className="flex items-center gap-2 min-w-0">
				<span className="inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-lg bg-[var(--teal-surface)] text-[var(--accent-text)] shrink-0">
					<Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
				</span>
				<div className="min-w-0">
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0 leading-snug">
						Подбор 3 вариантов плана по прейскуранту
					</h3>
					<p className="hidden sm:block text-xs text-[var(--ink-muted)] m-0">
						Надиктуйте или опишите лечение — соберём сметы Эконом, Оптимум и Премиум
					</p>
				</div>
			</div>

			<div className="flex items-center justify-between gap-2 min-w-0">
				<div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0" aria-label="Отмеченные зубы">
					{selectedTeeth.length > 0 ? (
						selectedTeeth.slice(0, 6).map((tooth) => {
							const isActive = highlightedTooth === tooth;
							return (
								<DenteButton
									key={tooth}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => {
										onHighlightTooth?.(isActive ? null : tooth);
										setSummaryText((prev) => {
											const token = `зуб ${tooth}`;
											if (prev.toLowerCase().includes(token)) return prev;
											const trimmed = prev.trim();
											return trimmed ? `${trimmed}, ${token}` : `Лечение: ${token}`;
										});
									}}
									className={`rounded-full shrink-0 max-md:min-h-[44px] ${
										isActive
											? "!bg-[var(--teal-soft)]/55 !text-[#115e59] !border-[#0f766e]/60 dark:!bg-[#0f766e]/35 dark:!text-[#99f6e4] dark:!border-[#5eead4]/70"
											: ""
									}`}
								>
									+ Зуб {tooth}
								</DenteButton>
							);
						})
					) : (
						<span className="text-xs text-[var(--ink-muted)] truncate">
							Опишите лечение текстом или голосом
						</span>
					)}
				</div>
				<DenteButton
					type="button"
					variant={isRecording ? "destructive" : "secondary"}
					size="sm"
					aria-label={isRecording ? "Остановить диктовку" : "Диктовать текст"}
					aria-pressed={isRecording}
					onClick={() => {
						void toggleDictation();
					}}
					className="shrink-0 max-md:min-h-[44px]"
					leftIcon={
						isRecording ? (
							<MicOff className="w-3.5 h-3.5 shrink-0" />
						) : (
							<Mic className="w-3.5 h-3.5 shrink-0" />
						)
					}
				>
					{isRecording ? "Стоп" : "Диктовать"}
				</DenteButton>
			</div>

			<div className="space-y-1 max-sm:space-y-0.5 sm:space-y-2">
				<DenteTextarea
					rows={2}
					value={summaryText}
					onChange={(e) => setSummaryText(e.target.value)}
					placeholder="Например: гигиена, лечение кариеса зуба 16, коронка на 25"
					aria-label="Клиническое описание для 3 вариантов плана"
					className="min-h-[44px] max-sm:min-h-[40px] sm:min-h-[72px] max-sm:py-1"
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
						leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
					>
						<span>{isLoading ? "Подбираю варианты" : "Подобрать 3 варианта"}</span>
					</DenteButton>
				</div>
			</div>

			{errorText && (
				<div
					role="alert"
					className="flex items-start gap-2 rounded-xl border border-[var(--danger-fg)]/30 bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-fg)]"
				>
					<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
					<span>{errorText}</span>
				</div>
			)}
		</section>
	);
};
