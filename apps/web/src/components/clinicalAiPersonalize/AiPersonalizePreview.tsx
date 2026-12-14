import React, { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSegmented,
	type DenteSegmentedOption,
} from "../ui";
import type {
	DoctorVoiceSettings,
	PersonalizedPlanResult,
	PostVisitPersonalizedResult,
} from "./types";

export interface AiPersonalizePreviewProps {
	doctorVoice: DoctorVoiceSettings;
	planResult: PersonalizedPlanResult | null;
	postResult: PostVisitPersonalizedResult | null;
	copied: string | null;
	onCopy: (label: string, text: string) => void;
}

type PreviewTab = "case" | "plan" | "post";

function ListBlock({
	title,
	items,
}: {
	title: string;
	items: string[] | undefined;
}) {
	if (!items || items.length === 0) return null;
	return (
		<div className="mt-3">
			<strong className="text-sm text-[var(--ink)]">{title}</strong>
			<ul className="mt-1.5 pl-5 list-disc space-y-1 text-sm text-[var(--ink-2)]">
				{items.map((item) => (
					<li key={item}>{item}</li>
				))}
			</ul>
		</div>
	);
}

function MarkdownishText({ text }: { text: string }) {
	const parts = (text ?? "").split(/(\*\*[^*]+\*\*)/g);
	return (
		<div className="whitespace-pre-wrap leading-relaxed text-sm text-[var(--ink)]">
			{parts.map((part, idx) => {
				if (part?.startsWith("**") && part?.endsWith("**") && part.length > 4) {
					return <strong key={`bold-${idx}`}>{part.slice(2, -2)}</strong>;
				}
				return <span key={`text-${idx}`}>{part}</span>;
			})}
		</div>
	);
}

export const AiPersonalizePreview: React.FC<AiPersonalizePreviewProps> = ({
	doctorVoice,
	planResult,
	postResult,
	copied,
	onCopy,
}) => {
	const [previewTab, setPreviewTab] = useState<PreviewTab>("case");

	const tabOptions = useMemo<readonly DenteSegmentedOption<PreviewTab>[]>(() => {
		const opts: DenteSegmentedOption<PreviewTab>[] = [
			{
				value: "case",
				label: "Пример записи",
				testId: "preview-tab-case",
			},
		];
		if (planResult) {
			opts.push({
				value: "plan",
				label: "Объяснение плана",
				testId: "preview-tab-plan",
			});
		}
		if (postResult) {
			opts.push({
				value: "post",
				label: "Памятка пациенту",
				testId: "preview-tab-post",
			});
		}
		return opts;
	}, [planResult, postResult]);

	const sampleClinicalText = useMemo(() => {
		const { conciseness, xrayDetail, mkb10Mode } = doctorVoice;
		const mkbNote =
			mkb10Mode === "auto_insert"
				? "Диагноз по МКБ-10: К02.1 Кариес дентина (авто-подстановка)."
				: mkb10Mode === "require_confirm"
					? "Диагноз: К02.1 Кариес дентина (подтверждено врачом)."
					: "Диагноз: Кариес дентина (подсказка МКБ: К02.1).";

		const xrayNote =
			xrayDetail === "expert"
				? "Прицельный снимок 2.6: очаг деструкции дентина окклюзионно на глубину 2.8 мм до свода пульпарной камеры. Кортикальная пластинка интактна, периодонтальная щель равномерная."
				: xrayDetail === "detailed"
					? "Прицельный снимок 2.6: кариозный дефект в пределах околопульпарного дентина, корни сформированы, периодонт без расширения."
					: "Рентген 2.6: дефект коронковой части зуба, верхушки корней спокойны.";

		if (conciseness === "concise") {
			return `Зуб 2.6. ${mkbNote}\nЖалобы: кратковременная боль от холодного и сладкого.\nОбъективно: полость на жевательной поверхности 2.6, дно плотное, зондирование по эмалево-дентинной границе чувствительно, ЭОД 6 мкА.\n${xrayNote}\nПротокол: местная анестезия артикаином, препарирование, адгезивная система, пломба из светоотверждаемого композита, шлифовка, окклюзия проверена.`;
		}

		if (conciseness === "detailed") {
			return `Зуб 2.6. ${mkbNote}
Жалобы пациента: возникновение резких болевых ощущений от термических и химических раздражителей (холодная вода, сладкая пища), быстро проходящих после устранения раздражителя.
Анамнез заболевания: дефект замечен пациентом около 2 месяцев назад, ранее не лечился.
Аллергологический анамнез: не отягощён, аллергию на местные анестетики отрицает.
Объективный статус: на жевательной поверхности зуба 2.6 глубокая кариозная полость, заполненная пигментированным плотным дентином. Зондирование слабо болезненно по эмалево-дентинному соединению. Сообщение с пульпарной камерой отсутствует.
Термопроба: реакция на холод кратковременная, до 4 секунд.
Электроодонтометрия (ЭОД): 6 мкА (пульпа жизнеспособна).
Перкуссия: безболезненна. Слизистая оболочка без отёка и гиперемии.
${xrayNote}
Протокол вмешательства:
1. Инфильтрационная анестезия раствором артикаина 4% — 1.7 мл.
2. Изоляция рабочего поля коффердамом.
3. Препарирование и некрэктомия твёрдых тканей с водяным охлаждением.
4. Антисептическая обработка полости раствором хлоргексидина.
5. Изолирующая прокладка и адгезивная подготовка эмали и дентина.
6. Послойная реставрация светоотверждаемым композитным материалом.
7. Финишная шлифовка, полировка и контроль окклюзионных контактов.`;
		}

		return `Зуб 2.6. ${mkbNote}
Жалобы: кратковременная боль от холодного и сладкого, проходящая сразу после устранения раздражителя.
Объективно: глубокая кариозная полость на окклюзионной поверхности 2.6, дно плотное, зондирование чувствительно по эмалево-дентинной границе, ЭОД 6 мкА.
${xrayNote}
Протокол: анестезия артикаином 1.7 мл, коффердам, препарирование, 2% хлоргексидин, адгезивная подготовка, реставрация композитом, полировка и контроль окклюзии.`;
	}, [doctorVoice]);

	const activeTab: PreviewTab =
		previewTab === "plan" && !planResult
			? "case"
			: previewTab === "post" && !postResult
				? "case"
				: previewTab;

	return (
		<DenteCard
			padding="sm"
			className="border-0 shadow-none bg-[var(--paper-soft)]"
			data-testid="ai-personalize-preview"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 mb-2">
				{tabOptions.length > 1 ? (
					<DenteSegmented
						size="sm"
						value={activeTab}
						onChange={setPreviewTab}
						options={tabOptions}
						ariaLabel="Выбор предпросмотра текста"
					/>
				) : (
					<span
						data-testid="preview-tab-case"
						className="text-sm font-semibold text-[var(--ink)]"
					>
						Пример записи
					</span>
				)}
				<DenteBadge tone="neutral">Предпросмотр</DenteBadge>
			</div>

			{activeTab === "case" ? (
				<div className="rounded-xl p-3 bg-[var(--paper)] space-y-2">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Пример записи по выбранному стилю врача:
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onCopy("preview_case", sampleClinicalText)}
							leftIcon={
								copied === "preview_case" ? (
									<Check className="w-3.5 h-3.5" />
								) : (
									<Copy className="w-3.5 h-3.5" />
								)
							}
						>
							{copied === "preview_case" ? "Скопировано" : "Копировать"}
						</DenteButton>
					</div>
					<div className="text-[13px] whitespace-pre-wrap leading-snug text-[var(--ink)] max-h-[160px] overflow-y-auto pr-1">
						{sampleClinicalText}
					</div>
				</div>
			) : null}

			{activeTab === "plan" && planResult ? (
				<div className="space-y-3" data-testid="ai-plan-result">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<strong className="text-sm text-[var(--ink)]">
							Объяснение плана лечения
						</strong>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() =>
								onCopy(
									"plan",
									`${planResult.patientFriendlyExplanation}\n\n---\n\n${planResult.patientHygieneAdvice}`,
								)
							}
							leftIcon={
								copied === "plan" ? (
									<Check className="w-3.5 h-3.5" />
								) : (
									<Copy className="w-3.5 h-3.5" />
								)
							}
						>
							{copied === "plan" ? "Скопировано" : "Копировать всё"}
						</DenteButton>
					</div>
					<MarkdownishText text={planResult.patientFriendlyExplanation} />
					<div className="pt-2 border-t border-[var(--line)]">
						<strong className="text-sm text-[var(--ink)]">Гигиена дома</strong>
						<div className="mt-1.5">
							<MarkdownishText text={planResult.patientHygieneAdvice} />
						</div>
					</div>
				</div>
			) : null}

			{activeTab === "post" && postResult ? (
				<div className="space-y-2" data-testid="ai-post-result">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<strong className="text-sm text-[var(--ink)]">
							Памятка после приёма
						</strong>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onCopy("post", postResult.telegramSummary)}
							leftIcon={
								copied === "post" ? (
									<Check className="w-3.5 h-3.5" />
								) : (
									<Copy className="w-3.5 h-3.5" />
								)
							}
						>
							{copied === "post" ? "Скопировано" : "Копировать для мессенджера"}
						</DenteButton>
					</div>
					{postResult.telegramSummary ? (
						<p className="text-sm text-[var(--ink)] leading-relaxed">
							{postResult.telegramSummary}
						</p>
					) : null}
					<ListBlock
						title="Можно после процедуры"
						items={postResult.allowedAfter}
					/>
					<ListBlock
						title="Временные ограничения"
						items={postResult.temporaryRestrictions}
					/>
					<ListBlock
						title="Лекарства и полоскания"
						items={postResult.medicationAndRinsePlan}
					/>
					<ListBlock title="Гигиена" items={postResult.hygieneInstructions} />
					<ListBlock title="Питание" items={postResult.nutritionInstructions} />
					<ListBlock
						title="Срочно к врачу, если"
						items={postResult.urgentWarningSigns}
					/>
				</div>
			) : null}
		</DenteCard>
	);
};
