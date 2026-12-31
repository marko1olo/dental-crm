/**
 * apps/web/src/components/patients/formula/FormulaHeaderBar.tsx
 *
 * Верхняя панель зубной формулы: прикус, индекс КПУ, 1-клик быстрые действия (Мандаты 8e, 8b)
 */

import React from "react";
import { ShieldCheck } from "lucide-react";
import { ToothMolar, ToothDeciduous } from "../../icons/DentalIcons";
import { DenteButton } from "../../ui";
import type { DentitionMode, KpuStats } from "./formulaTypes";

interface FormulaHeaderBarProps {
	readonly patientAge: number | null;
	readonly dentitionMode: DentitionMode;
	readonly onDentitionModeChange: (mode: DentitionMode) => void;
	readonly kpuStats: KpuStats;
	readonly onMarkIntact: () => void;
	readonly onMarkWisdomMissing: () => void;
}

export const FormulaHeaderBar: React.FC<FormulaHeaderBarProps> = React.memo(
	function FormulaHeaderBar({
		patientAge, dentitionMode, onDentitionModeChange, kpuStats, onMarkIntact, onMarkWisdomMissing,
	}) {
		return (
			<div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-[var(--glass-border)]">
				<div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
					<div className="w-8 h-8 rounded-xl bg-[var(--teal-surface)] text-[var(--teal-text)] flex items-center justify-center shrink-0">
						<ToothMolar className="w-4 h-4" />
					</div>
					<div className="min-w-0 flex-1 basis-[220px]">
						<div className="flex items-center gap-2 flex-wrap">
							<h3 className="text-sm font-black m-0 text-[var(--ink)]">Зубная формула пациента</h3>
							{patientAge !== null && (
								<span className="text-[11px] font-bold px-1.5 py-0.2 rounded bg-[var(--paper-soft)] border border-[var(--glass-border)] text-[var(--muted)]">
									{patientAge} лет
								</span>
							)}
						</div>
						<p className="text-xs text-[var(--muted)] m-0 break-words">
							Интерактивная одонтограмма FDI • Синхронизация с медицинской картой
						</p>
					</div>

					<div className="flex items-center flex-wrap max-w-full gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle,var(--glass-border))] sm:ml-2">
						{(["adult", "mixed", "pediatric"] as const).map((mode) => (
							<DenteButton
								key={mode}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onDentitionModeChange(mode)}
								className={`px-2.5 py-1 h-auto! min-h-[44px] md:h-7! md:min-h-[28px] text-xs font-semibold rounded-md gap-1 ${
									dentitionMode === mode
										? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-2xs font-bold"
										: "text-[var(--muted)] hover:text-[var(--ink)]"
								}`}
								leftIcon={mode === "pediatric" ? <ToothDeciduous className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0" /> : undefined}
							>
								<span>
									{mode === "adult"
										? "Взрослая (11–48)"
										: mode === "mixed"
											? "Сменная"
											: "Детская (51–85)"}
								</span>
							</DenteButton>
						))}
					</div>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					<div
						className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle,var(--glass-border))] text-xs font-bold"
						title={
							dentitionMode === "pediatric" || kpuStats.isPediatricOnly
								? `Индекс кп (Кариес: ${kpuStats.primaryC ?? kpuStats.c}, Пломбировано: ${kpuStats.primaryP ?? kpuStats.p})`
								: kpuStats.isMixed
									? `Индекс КПУ+кп (Кариес: ${kpuStats.c}, Пломбировано: ${kpuStats.p}, Удалено: ${kpuStats.u})`
									: `Индекс КПУ (Кариес: ${kpuStats.c}, Пломбировано: ${kpuStats.p}, Удалено: ${kpuStats.u})`
						}
					>
						{dentitionMode === "pediatric" || kpuStats.isPediatricOnly ? (
							<>
								<span className="text-[var(--muted)]">кп:</span>
								<span className="font-mono text-[var(--bad-fg)] font-extrabold">{kpuStats.primaryC ?? kpuStats.c}к</span>
								<span className="text-[var(--glass-border)]">•</span>
								<span className="font-mono text-[var(--teal-text)] font-extrabold">{kpuStats.primaryP ?? kpuStats.p}п</span>
								<span className="text-[var(--glass-border)]">=</span>
								<span className="font-mono font-black text-[var(--ink)]">{kpuStats.primaryTotal ?? (kpuStats.c + kpuStats.p)}</span>
							</>
						) : (
							<>
								<span className="text-[var(--muted)]">{kpuStats.isMixed ? "КПУ+кп:" : "КПУ:"}</span>
								<span className="font-mono text-[var(--bad-fg)] font-extrabold">{kpuStats.c}К</span>
								<span className="text-[var(--glass-border)]">•</span>
								<span className="font-mono text-[var(--teal-text)] font-extrabold">{kpuStats.p}П</span>
								<span className="text-[var(--glass-border)]">•</span>
								<span className="font-mono text-[var(--muted)] font-extrabold">{kpuStats.u}У</span>
								<span className="text-[var(--glass-border)]">=</span>
								<span className="font-mono font-black text-[var(--ink)]">{kpuStats.total}</span>
							</>
						)}
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="btn-formula-mark-intact"
						onClick={onMarkIntact}
						className="bg-[var(--paper)]! border-[var(--ok-fg)]/70! text-[var(--ok-fg)]! hover:bg-[var(--ok-bg)]! gap-1.5 whitespace-nowrap"
						title="Физиологическая норма: отметить всю зубную формулу санированной (интактной)"
						leftIcon={<ShieldCheck className="w-3.5 h-3.5 text-current shrink-0" />}
					>
						<span>✓ Все интактны / норма</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="btn-formula-mark-wisdom-missing"
						onClick={onMarkWisdomMissing}
						className="whitespace-nowrap"
						title="Отметить третьи моляры (18, 28, 38, 48) как отсутствующие"
					>
						<span>Без 8-рок</span>
					</DenteButton>
				</div>
			</div>
		);
	},
);

FormulaHeaderBar.displayName = "FormulaHeaderBar";
