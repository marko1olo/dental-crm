/**
 * apps/web/src/components/settings/migrationModules/HumanClarificationQuizCard.tsx
 *
 * Экран №2B: Живой диалог уточнений (ровно 1 вопрос на экран, 5 реальных строк, «Не знаю»).
 */

import type {
	BundlePreviewSource,
	ClarificationQuestionCard,
	ClarificationSessionState,
} from "@dental/shared";
import { Eye, EyeOff, HelpCircle, SlidersHorizontal, Sparkles } from "lucide-react";
import React, { useState } from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteStatusBanner,
} from "../../ui";

export interface HumanClarificationQuizCardProps {
	readonly session: ClarificationSessionState;
	readonly sourcesPreview: readonly BundlePreviewSource[];
	readonly deductionToast: string | null;
	readonly busy: boolean;
	readonly onAnswer: (questionId: string, selectedOptionId: string) => void;
	readonly onOpenExpert: () => void;
	readonly onSkipToAutopilot: () => void;
}

export function formatFullRowsToggleLabel(count: number): string {
	const abs = Math.abs(Math.trunc(count));
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	if (mod10 === 1 && mod100 !== 11) {
		return `Показать ${abs} полную строку целиком`;
	}
	if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) {
		return `Показать ${abs} полные строки целиком`;
	}
	return `Показать ${abs} полных строк целиком`;
}

export function HumanClarificationQuizCard({
	session,
	sourcesPreview,
	deductionToast,
	busy,
	onAnswer,
	onOpenExpert,
	onSkipToAutopilot,
}: HumanClarificationQuizCardProps): React.ReactElement {
	const clinicLocale = useClinicLocale();
	const [showFullRows, setShowFullRows] = useState(false);

	const card: ClarificationQuestionCard | undefined =
		session.pendingQuestions[0];

	if (!card) {
		return (
			<DenteCard title="Все вопросы разобраны">
				<div className="space-y-3">
					<p className="text-sm text-[var(--ink-2)]">
						Настройка завершена — можно переходить к переносу данных клиники.
					</p>
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						onClick={onSkipToAutopilot}
					>
						Перейти к запуску
					</DenteButton>
				</div>
			</DenteCard>
		);
	}

	const answeredCount = session.resolvedQuestions.length;
	const totalCount = answeredCount + session.pendingQuestions.length;

	const matchingSource = sourcesPreview.find(
		(s) => s.sourceKey === card.sourceTable,
	);
	const sampleRowsToDisplay: Array<Record<string, string>> =
		matchingSource && matchingSource.sampleRows.length > 0
			? matchingSource.sampleRows.slice(0, 5)
			: card.fullRowPeek
				? [card.fullRowPeek.cells]
				: [];

	const recommendedOption =
		card.options.find((o) => o.isRecommended) ??
		card.options.find((o) => !o.isSafeDontKnow);
	const otherOptions = card.options.filter(
		(o) => !o.isSafeDontKnow && o.optionId !== recommendedOption?.optionId,
	);
	const safeDontKnowOption = card.options.find((o) => o.isSafeDontKnow);
	const cleanExamples = card.inlineExamples
		.map((example) => example.trim())
		.filter(Boolean);

	return (
		<div className="space-y-4">
			<DenteStatusBanner
				visible={Boolean(deductionToast)}
				tone="info"
				message={deductionToast}
			/>

			<DenteCard
				title={card.titleRu}
				subtitle={card.explanationRu}
				headerActions={
					<div className="flex items-center gap-2">
						<DenteBadge tone="accent">
							Вопрос {answeredCount + 1} из {totalCount}
						</DenteBadge>
						<DenteBadge tone="neutral">
							Строк: {new Intl.NumberFormat(clinicLocale.staffUiLocale).format(card.impactRowsCount)}
						</DenteBadge>
					</div>
				}
			>
				{cleanExamples.length > 0 && (
					<div className="mb-4 flex flex-wrap items-center gap-1.5">
						<span className="text-xs text-[var(--muted)] mr-1">
							Примеры из вашей таблицы:
						</span>
						{cleanExamples.map((example, idx) => (
							<span
								key={`${card.questionId}-ex-${idx}`}
								className="rounded-md border border-[var(--line)] bg-[var(--paper-soft)] px-2 py-0.5 text-xs font-medium text-[var(--ink)]"
							>
								{example}
							</span>
						))}
					</div>
				)}

				{sampleRowsToDisplay.length > 0 && (
					<div className="mb-4">
						<DenteButton
							variant="ghost"
							size="sm"
							leftIcon={
								showFullRows ? (
									<EyeOff className="w-3.5 h-3.5" />
								) : (
									<Eye className="w-3.5 h-3.5" />
								)
							}
							onClick={() => setShowFullRows((v) => !v)}
						>
							{showFullRows
								? "Скрыть строки таблицы"
								: formatFullRowsToggleLabel(sampleRowsToDisplay.length)}
						</DenteButton>

						{showFullRows && (
							<div className="mt-2.5 space-y-2 rounded-xl bg-[var(--paper-soft)] p-3">
								{sampleRowsToDisplay.map((rowObj, rowIdx) => (
									<div
										key={`peek-row-${rowIdx}`}
										className="rounded-lg bg-[var(--paper)] p-2.5 text-xs"
									>
										<div className="mb-1.5 font-semibold text-[var(--muted)]">
											Строка #{rowIdx + 1} · {card.sourceTable}
										</div>
										<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1">
											{Object.entries(rowObj)
												.slice(0, 9)
												.map(([colKey, cellVal]) => (
													<div
														key={`${rowIdx}-${colKey}`}
														className="flex items-baseline gap-1.5 min-w-0"
													>
														<span className="text-[var(--muted)] shrink-0">
															{colKey}:
														</span>
														<span className="font-medium text-[var(--ink)] break-words">
															{cellVal || "—"}
														</span>
													</div>
												))}
										</div>
									</div>
								))}
							</div>
						)}
					</div>
				)}

				<div className="space-y-2.5">
					{recommendedOption && (
						<DenteButton
							variant="primary"
							size="lg"
							fullWidth
							clinicalAutonomy
							loading={busy}
							leftIcon={<Sparkles className="w-4 h-4" />}
							onClick={() =>
								onAnswer(card.questionId, recommendedOption.optionId)
							}
							data-testid="m5-quiz-recommended-btn"
						>
							{recommendedOption.labelRu}
						</DenteButton>
					)}

					<div
						className={`grid grid-cols-1 gap-2 ${
							otherOptions.length > 1 ? "sm:grid-cols-2" : ""
						}`}
					>
						{otherOptions.map((option) => (
							<DenteButton
								key={option.optionId}
								variant="secondary"
								size="md"
								fullWidth
								disabled={busy}
								onClick={() => onAnswer(card.questionId, option.optionId)}
							>
								{option.labelRu}
							</DenteButton>
						))}
					</div>

					{safeDontKnowOption && (
						<div className="pt-1">
							<DenteButton
								variant="ghost"
								size="md"
								fullWidth
								disabled={busy}
								leftIcon={<HelpCircle className="w-4 h-4" />}
								onClick={() =>
									onAnswer(card.questionId, safeDontKnowOption.optionId)
								}
								data-testid="m5-quiz-dont-know-btn"
							>
								{safeDontKnowOption.labelRu}
							</DenteButton>
						</div>
					)}
				</div>
			</DenteCard>

			<div className="flex flex-wrap items-center justify-between gap-2">
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<SlidersHorizontal className="w-3.5 h-3.5" />}
					onClick={onOpenExpert}
				>
					Настроить поля вручную
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onSkipToAutopilot}
				>
					Проверить общий итог переноса
				</DenteButton>
			</div>
		</div>
	);
}
