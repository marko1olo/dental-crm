import React, { useState } from "react";
import { ArrowRight, Check, Mic, ShieldCheck } from "../components/Icons";
import { buildLiveDemoUrl } from "../lib/demoLinks";

export type VoiceScenarioId = "acute_pain" | "implant_consult" | "ortho_crown";

export interface VoiceDiaryScenario {
	readonly id: VoiceScenarioId;
	readonly tabLabel: string;
	readonly roleLabel: string;
	readonly spokenQuote: string;
	readonly durationLabel: string;
	readonly toothFdi: string;
	readonly complaints: string;
	readonly statusLocalis: string;
	readonly treatmentPlan: string;
	readonly estimateDraft: readonly { readonly item: string; readonly price: string }[];
	readonly estimateTotal: string;
	readonly demoPreset: "therapy" | "implant" | "ortho";
}

export const VOICE_DIARY_SCENARIOS: readonly VoiceDiaryScenario[] = [
	{
		id: "acute_pain",
		tabLabel: "Острая боль (24)",
		roleLabel: "Терапевт · 12 сек диктовки",
		spokenQuote:
			"«Зуб 24, жалоба на резкую боль от холодного и сладкого, проходит сразу. На медиально-окклюзионной поверхности глубокая кариозная полость, зондирование дна болезненно, перкуссия спокойна. Анестезия артикаин 1,7 мл, коффердам, препарирование, композитная пломба, полировка. Контроль через 6 месяцев».",
		durationLabel: "12 сек",
		toothFdi: "24 (поверхности M, O)",
		complaints: "Кратковременная боль от холодного и сладкого в области 24 зуба.",
		statusLocalis: "Глубокая кариозная полость на MO-поверхности 24; зондирование дна болезненно, перкуссия безболезненна.",
		treatmentPlan: "Инфильтрационная анестезия 1,7 мл, изоляция коффердамом, реставрация световым композитом, шлифовка по прикусу.",
		estimateDraft: [
			{ item: "Инфильтрационная анестезия", price: "900 ₽" },
			{ item: "Лечение глубокого кариеса 24 (MO)", price: "7 800 ₽" },
			{ item: "Изоляция коффердамом", price: "800 ₽" },
		],
		estimateTotal: "9 500 ₽",
		demoPreset: "therapy",
	},
	{
		id: "implant_consult",
		tabLabel: "Имплантация (36)",
		roleLabel: "Хирург · 15 сек диктовки",
		spokenQuote:
			"«Консультация по отсутствующему 36 зубу, удалён два года назад. По КЛКТ ширина гребня 7,2 мм, высота до канала 12,5 мм — костная пластика не нужна. Ставим титановый имплантат 4,2 на 10 мм, формирователь через три месяца, затем циркониевая коронка. Собери пациенту три варианта сметы».",
		durationLabel: "15 сек",
		toothFdi: "36 (отсутствует)",
		complaints: "Отсутствие жевательного 36 зуба, неудобство при жевании слева.",
		statusLocalis: "Дефект зубного ряда в области 36. По КЛКТ: ширина альвеолярного гребня 7,2 мм, высота до нижнечелюстного канала 12,5 мм.",
		treatmentPlan: "1 этап: установка имплантата 4,2×10 мм. 2 этап (через 3 мес.): формирователь десны и коронка из диоксида циркония.",
		estimateDraft: [
			{ item: "Хирургический этап: имплантат 36", price: "36 000 ₽" },
			{ item: "Формирователь десны и слепки", price: "6 500 ₽" },
			{ item: "Коронка из диоксида циркония на абатменте", price: "26 500 ₽" },
		],
		estimateTotal: "69 000 ₽",
		demoPreset: "implant",
	},
	{
		id: "ortho_crown",
		tabLabel: "Ортопедия (11)",
		roleLabel: "Ортопед · 14 сек диктовки",
		spokenQuote:
			"«Зуб 11, скол старой композитной реставрации, эстетическая жалоба. Депульпирован ранее, периапикально по снимку спокойно. Планируем цельнокерамическую коронку оттенок A2, фотопротокол и наряд в лабораторию со сроком сдачи через 7 рабочих дней».",
		durationLabel: "14 сек",
		toothFdi: "11 (эстетическая зона)",
		complaints: "Скол старой реставрации на переднем 11 зубе, недовольство формой и цветом.",
		statusLocalis: "Дефект реставрации 11 зуба >50% коронки, перкуссия безболезненна, периапикальных изменений на снимке нет.",
		treatmentPlan: "Препарирование 11 под цельнокерамическую коронку (оттенок A2), временная коронка, наряд в лабораторию на 7 рабочих дней.",
		estimateDraft: [
			{ item: "Временная коронка 11 на период изготовления", price: "3 200 ₽" },
			{ item: "Цельнокерамическая коронка 11 (оттенок A2)", price: "28 500 ₽" },
			{ item: "Фиксация коронки на адгезивный цемент", price: "2 300 ₽" },
		],
		estimateTotal: "34 000 ₽",
		demoPreset: "ortho",
	},
] as const;

export interface VoiceDiaryDemoIslandProps {
	readonly initialScenario?: VoiceScenarioId | undefined;
	readonly compact?: boolean | undefined;
}

export const VoiceDiaryDemoIsland: React.FC<VoiceDiaryDemoIslandProps> = ({
	initialScenario = "acute_pain",
	compact = false,
}) => {
	const [scenarioId, setScenarioId] = useState<VoiceScenarioId>(initialScenario);
	const current =
		VOICE_DIARY_SCENARIOS.find((s) => s.id === scenarioId) ?? VOICE_DIARY_SCENARIOS[0];
	if (!current) return null;

	return (
		<div
			className="dente-card p-5 sm:p-6 flex flex-col gap-5"
			data-testid="voice-diary-demo-island"
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div className="space-y-1">
					<div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
						<Mic className="w-4 h-4 shrink-0" />
						<span>Живой пример: голос врача → структурированный дневник</span>
					</div>
					{!compact && (
						<h3 className="text-lg sm:text-xl font-bold text-[var(--ink)] tracking-tight">
							Выберите клинический случай и посмотрите, как диктовка раскладывается по карте
						</h3>
					)}
				</div>

				<div
					className="dente-segmented w-full sm:w-auto"
					role="group"
					aria-label="Сценарии голосовой диктовки врача"
				>
					{VOICE_DIARY_SCENARIOS.map((sc) => (
						<button
							key={sc.id}
							type="button"
							aria-pressed={scenarioId === sc.id}
							data-voice-scenario={sc.id}
							onClick={() => setScenarioId(sc.id)}
							className="dente-segmented-btn flex-1 sm:flex-none text-xs"
						>
							{sc.tabLabel}
						</button>
					))}
				</div>
			</div>

			<div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
				{/* Левая колонка: живая речь врача */}
				<div className="lg:col-span-5 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 sm:p-5 flex flex-col justify-between gap-4">
					<div className="space-y-3">
						<div className="flex items-center justify-between gap-2 text-xs">
							<span className="font-semibold text-[var(--ink)]">{current.roleLabel}</span>
							<span className="dente-badge">Диктовка готова</span>
						</div>
						<p
							className="text-sm text-[var(--ink)] leading-relaxed italic"
							data-testid="voice-spoken-quote"
						>
							{current.spokenQuote}
						</p>
					</div>

					<div className="pt-3 border-t border-[var(--line)] flex items-start gap-2 text-xs text-[var(--ink-2)]">
						<ShieldCheck className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
						<span>
							Врач всегда проверяет и утверждает запись вручную — программа не ставит медицинские диагнозы.
						</span>
					</div>
				</div>

				{/* Правая колонка: структурированный черновик карты и сметы */}
				<div className="lg:col-span-7 rounded-2xl border border-[var(--primary-border)] bg-[var(--paper)] p-4 sm:p-5 flex flex-col justify-between gap-4">
					<div className="space-y-3 text-xs sm:text-sm">
						<div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
							<span className="font-bold text-[var(--ink)]">Черновик дневника приёма</span>
							<span className="dente-badge" data-testid="voice-tooth-fdi">
								Зуб {current.toothFdi}
							</span>
						</div>

						<dl className="space-y-2">
							<div className="grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-3">
								<dt className="sm:col-span-3 font-semibold text-[var(--ink-muted)]">Жалобы</dt>
								<dd className="sm:col-span-9 text-[var(--ink)]">{current.complaints}</dd>
							</div>
							<div className="grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-3">
								<dt className="sm:col-span-3 font-semibold text-[var(--ink-muted)]">Статус</dt>
								<dd className="sm:col-span-9 text-[var(--ink)]">{current.statusLocalis}</dd>
							</div>
							<div className="grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-3">
								<dt className="sm:col-span-3 font-semibold text-[var(--ink-muted)]">План</dt>
								<dd className="sm:col-span-9 text-[var(--ink)]">{current.treatmentPlan}</dd>
							</div>
						</dl>

						<div className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-3 space-y-1.5">
							<div className="flex items-center justify-between text-xs font-semibold text-[var(--ink-muted)]">
								<span>Черновик сметы по прейскуранту клиники</span>
								<span className="dente-money font-bold text-[var(--accent-text)]" data-testid="voice-estimate-total">
									{current.estimateTotal}
								</span>
							</div>
							<ul className="space-y-1 text-xs text-[var(--ink-2)]">
								{current.estimateDraft.map((row) => (
									<li key={row.item} className="flex items-center justify-between gap-2">
										<span className="inline-flex items-center gap-1.5 min-w-0">
											<Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
											<span className="truncate">{row.item}</span>
										</span>
										<span className="dente-money font-medium text-[var(--ink)] shrink-0">
											{row.price}
										</span>
									</li>
								))}
							</ul>
						</div>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-3 pt-1">
						<span className="text-xs text-[var(--ink-muted)]">
							Входит в базовый тариф без отдельной подписки на голосовой модуль.
						</span>
						<a
							href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: current.demoPreset })}
							className="dente-btn-secondary w-fit text-xs"
						>
							<span>Проверить карту в живом демо</span>
							<ArrowRight className="w-4 h-4" />
						</a>
					</div>
				</div>
			</div>
		</div>
	);
};

export default VoiceDiaryDemoIsland;
