import React from "react";
import {
	Activity,
	Check,
	ShieldCheck,
	Sparkles,
	Zap,
} from "lucide-react";
import { DenteButton } from "../../ui";

export interface PediatricQuickProtocolsProps {
	onApplyPrimaryNorm: () => void;
	onApplyFirstMolarNorm: () => void;
	onApplyEarlyMixedNorm: () => void;
	onApplyPermanentNorm: () => void;
	onApplyProcedurePreset: (presetId: "saforide" | "fissurit" | "pulpotec") => void;
	onInsertCariogramToClinicalNote?: (() => void) | undefined;
}

export const PediatricQuickProtocols: React.FC<PediatricQuickProtocolsProps> = ({
	onApplyPrimaryNorm,
	onApplyFirstMolarNorm,
	onApplyEarlyMixedNorm,
	onApplyPermanentNorm,
	onApplyProcedurePreset,
	onInsertCariogramToClinicalNote,
}) => {
	const handleInsertToCard = onInsertCariogramToClinicalNote || (() => {});
	const cardBtnCls = "!h-auto min-h-[44px] sm:min-h-[36px] !px-3 !py-2 !rounded-xl !justify-between !text-left !whitespace-normal";

	return (
		<div className="p-3 sm:p-4 rounded-2xl bg-[var(--odontogram-surface,var(--paper-soft,#f8fafc))] dark:bg-slate-900/60 border border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] dark:border-slate-800 space-y-2.5 shadow-2xs">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2">
					<Zap className="w-4 h-4 text-[var(--primary)] shrink-0" />
					<span className="text-xs font-black text-[var(--primary-text,var(--primary))]">
						Клинические протоколы и физиологическая норма
					</span>
				</div>
				<span className="text-[11px] font-bold text-[var(--odontogram-ink-muted,var(--muted,#64748b))]">
					Клинические стандарты • Готовый дневник приёма
				</span>
			</div>

			{/* Quick Action Buttons Grid */}
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
				{/* 1. 3 года: Временный прикус — норма */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyPrimaryNorm}
					className={cardBtnCls}
					title="Установить норму временного прикуса (3 года): 20 интактных молочных зубов (51–85), кариеса нет, резорбция 0%"
					data-testid="pediatric-preset-3y-btn"
					rightIcon={<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink,#0f172a)] whitespace-nowrap">
							3 года: Молочный
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							51–85 интактны
						</div>
					</div>
				</DenteButton>

				{/* 2. 6 лет: Первый моляр — норма */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyFirstMolarNorm}
					className={cardBtnCls}
					title="Установить норму (6 лет): прорезывание первых моляров (16, 26, 36, 46) + 20 молочных зубов"
					data-testid="pediatric-preset-6y-btn"
					rightIcon={<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink,#0f172a)] whitespace-nowrap">
							6 лет: 1-й моляр
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							16, 26, 36, 46 интактны
						</div>
					</div>
				</DenteButton>

				{/* 3. 9 лет: Сменный прикус — норма */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyEarlyMixedNorm}
					className={cardBtnCls}
					title="Установить норму сменного прикуса (9 лет): резцы 11..42, моляры 16..46, молочные 53..85"
					data-testid="pediatric-preset-9y-btn"
					rightIcon={<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink,#0f172a)] whitespace-nowrap">
							9 лет: Сменный
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							11..42, моляры 16..46
						</div>
					</div>
				</DenteButton>

				{/* 4. 12 лет: Постоянный прикус — норма */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyPermanentNorm}
					className={cardBtnCls}
					title="Установить норму постоянного прикуса (12 лет): 28 постоянных зубов 17..27, 47..37 без 8-ок"
					data-testid="pediatric-preset-12y-btn"
					rightIcon={<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink,#0f172a)] whitespace-nowrap">
							12 лет: Постоянный
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							28 зубов без 8-ок
						</div>
					</div>
				</DenteButton>

				{/* 5. Серебрение */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyProcedurePreset("saforide")}
					className={cardBtnCls}
					title="Клинический протокол: Серебрение эмали (51, 52, 61, 62)"
					data-testid="pediatric-preset-saforide-btn"
					rightIcon={<Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink,#0f172a)] whitespace-nowrap">
							Серебрение эмали
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							Резцы 51, 52, 61, 62
						</div>
					</div>
				</DenteButton>

				{/* 6. Герметизация фиссур */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyProcedurePreset("fissurit")}
					className={cardBtnCls}
					title="Клинический протокол: Запечатывание фиссур (16, 26, 36, 46)"
					data-testid="pediatric-preset-fissurit-btn"
					rightIcon={<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink,#0f172a)] whitespace-nowrap">
							Герметизация фиссур
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							Моляры 16, 26, 36, 46
						</div>
					</div>
				</DenteButton>

				{/* 7. Витальная пульпотомия */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyProcedurePreset("pulpotec")}
					className={cardBtnCls}
					title="Клинический протокол: Витальная пульпотомия"
					data-testid="pediatric-preset-pulpotec-btn"
					rightIcon={<Activity className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold text-[var(--ink,#0f172a)] whitespace-nowrap">
							Пульпотомия витальная
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							Моляр 54 витальный
						</div>
					</div>
				</DenteButton>

				{/* 8. Вставить протокол в медицинскую карту */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleInsertToCard}
					className={cardBtnCls}
					title="Мгновенно перенести текущий протокол, Cariogram и поведение по Франклу в дневник приёма"
					data-testid="pediatric-preset-insert-card-btn"
					rightIcon={<Zap className="w-4 h-4 text-[var(--primary)] shrink-0" />}
				>
					<div className="min-w-0">
						<div className="font-bold whitespace-nowrap text-[var(--primary-text,var(--primary))]">
							В карту
						</div>
						<div className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] whitespace-nowrap">
							Перенос в дневник
						</div>
					</div>
				</DenteButton>
			</div>
		</div>
	);
};
