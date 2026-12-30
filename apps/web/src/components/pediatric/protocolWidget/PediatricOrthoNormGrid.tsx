import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface PediatricOrthoNormGridProps {
	readonly orthoFrenulumNormal: boolean;
	readonly setOrthoFrenulumNormal: React.Dispatch<React.SetStateAction<boolean>>;
	readonly orthoNasalBreathing: boolean;
	readonly setOrthoNasalBreathing: React.Dispatch<React.SetStateAction<boolean>>;
	readonly orthoNoHarmfulHabits: boolean;
	readonly setOrthoNoHarmfulHabits: React.Dispatch<React.SetStateAction<boolean>>;
}

export const PediatricOrthoNormGrid: React.FC<PediatricOrthoNormGridProps> = ({
	orthoFrenulumNormal,
	setOrthoFrenulumNormal,
	orthoNasalBreathing,
	setOrthoNasalBreathing,
	orthoNoHarmfulHabits,
	setOrthoNoHarmfulHabits,
}) => {
	const isAllNormal = orthoFrenulumNormal && orthoNasalBreathing && orthoNoHarmfulHabits;

	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
			<div className="mb-2 flex items-center justify-between">
				<span className="text-xs font-semibold text-[var(--ink)]">
					Первичный осмотр — ортодонтическая норма:
				</span>
				<span className="text-[11px] font-medium text-[var(--primary-text)]">
					{isAllNormal ? "Физиологическая норма" : "Выявлены отклонения / требуется консультация ортодонта"}
				</span>
			</div>
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="pediatric-ortho-norm-grid">
				<DenteButton
					variant="secondary"
					size="lg"
					onClick={() => setOrthoFrenulumNormal((prev) => !prev)}
					className={`!h-auto min-h-[48px] justify-between rounded-xl px-3 py-2 text-left select-none [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between ${
						orthoFrenulumNormal
							? "border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--ink)] ring-1 ring-[var(--teal-ring)]"
							: "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)] ring-1 ring-[var(--warning-line)]"
					}`}
					title="Анатомическое прикрепление уздечек губ и языка"
					data-testid="pediatric-ortho-frenulum-toggle"
				>
					<span className="min-w-0 pr-1">
						<span className="block text-xs font-semibold truncate">Уздечки губ и языка</span>
						<span className="block text-[11px] opacity-80 truncate">{orthoFrenulumNormal ? "Норма прикрепления" : "Патология / укорочение"}</span>
					</span>
					{orthoFrenulumNormal ? <Check className="h-4 w-4 shrink-0 text-[var(--primary-text)]" /> : <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]">Аномалия</span>}
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="lg"
					onClick={() => setOrthoNasalBreathing((prev) => !prev)}
					className={`!h-auto min-h-[48px] justify-between rounded-xl px-3 py-2 text-left select-none [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between ${
						orthoNasalBreathing
							? "border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--ink)] ring-1 ring-[var(--teal-ring)]"
							: "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)] ring-1 ring-[var(--warning-line)]"
					}`}
					title="Тип дыхания ребенка (носовое / ротовое)"
					data-testid="pediatric-ortho-breathing-toggle"
				>
					<span className="min-w-0 pr-1">
						<span className="block text-xs font-semibold truncate">Носовое дыхание</span>
						<span className="block text-[11px] opacity-80 truncate">{orthoNasalBreathing ? "Свободное через нос" : "Ротовое дыхание"}</span>
					</span>
					{orthoNasalBreathing ? <Check className="h-4 w-4 shrink-0 text-[var(--primary-text)]" /> : <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]">Нарушено</span>}
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="lg"
					onClick={() => setOrthoNoHarmfulHabits((prev) => !prev)}
					className={`!h-auto min-h-[48px] justify-between rounded-xl px-3 py-2 text-left select-none [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between ${
						orthoNoHarmfulHabits
							? "border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--ink)] ring-1 ring-[var(--teal-ring)]"
							: "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)] ring-1 ring-[var(--warning-line)]"
					}`}
					title="Вредные привычки: сосание пальца, соски, посторонних предметов"
					data-testid="pediatric-ortho-habits-toggle"
				>
					<span className="min-w-0 pr-1">
						<span className="block text-xs font-semibold truncate">Вредные привычки</span>
						<span className="block text-[11px] opacity-80 truncate">{orthoNoHarmfulHabits ? "Отсутствуют (норма)" : "Выявлены (палец/соска)"}</span>
					</span>
					{orthoNoHarmfulHabits ? <Check className="h-4 w-4 shrink-0 text-[var(--primary-text)]" /> : <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]">Выявлены</span>}
				</DenteButton>
			</div>
		</div>
	);
};
