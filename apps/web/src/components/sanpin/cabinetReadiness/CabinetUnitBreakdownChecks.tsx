import { CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import React from "react";
import { DenteButton, DenteCard } from "../../ui/index.js";

interface CabinetUnitBreakdownChecksProps {
	turbineSterile: boolean;
	setTurbineSterile: (v: boolean) => void;
	contraAngleSterile: boolean;
	setContraAngleSterile: (v: boolean) => void;
	class5Verified: boolean;
	setClass5Verified: (v: boolean) => void;
	mirrorReady: boolean;
	setMirrorReady: (v: boolean) => void;
	probeReady: boolean;
	setProbeReady: (v: boolean) => void;
	tweezersReady: boolean;
	setTweezersReady: (v: boolean) => void;
	excavatorReady: boolean;
	setExcavatorReady: (v: boolean) => void;
	spatulaReady: boolean;
	setSpatulaReady: (v: boolean) => void;
	salivaConnected: boolean;
	setSalivaConnected: (v: boolean) => void;
	hveConnected: boolean;
	setHveConnected: (v: boolean) => void;
	requiresCofferdam: boolean;
	rubberDamReady: boolean;
	setRubberDamReady: (v: boolean) => void;
	clampsReady: boolean;
	setClampsReady: (v: boolean) => void;
	forcepsReady: boolean;
	setForcepsReady: (v: boolean) => void;
	onQuickFillAllReady?: (() => void) | undefined;
}

export function CabinetUnitBreakdownChecks(p: CabinetUnitBreakdownChecksProps) {
	const areTraysReady =
		p.mirrorReady && p.probeReady && p.tweezersReady && p.excavatorReady && p.spatulaReady;
	const areHandpiecesAndAspirationReady =
		p.turbineSterile && p.contraAngleSterile && p.class5Verified && p.salivaConnected && p.hveConnected;

	const handleToggleTrays = () => {
		const next = !areTraysReady;
		p.setMirrorReady(next);
		p.setProbeReady(next);
		p.setTweezersReady(next);
		p.setExcavatorReady(next);
		p.setSpatulaReady(next);
	};

	const handleToggleAspiration = () => {
		const next = !areHandpiecesAndAspirationReady;
		p.setTurbineSterile(next);
		p.setContraAngleSterile(next);
		p.setClass5Verified(next);
		p.setSalivaConnected(next);
		p.setHveConnected(next);
	};

	const handleConfirmAllReady = () => {
		if (p.onQuickFillAllReady) {
			p.onQuickFillAllReady();
		} else {
			p.setMirrorReady(true);
			p.setProbeReady(true);
			p.setTweezersReady(true);
			p.setExcavatorReady(true);
			p.setSpatulaReady(true);
			p.setTurbineSterile(true);
			p.setContraAngleSterile(true);
			p.setClass5Verified(true);
			p.setSalivaConnected(true);
			p.setHveConnected(true);
			if (p.requiresCofferdam) {
				p.setRubberDamReady(true);
				p.setClampsReady(true);
				p.setForcepsReady(true);
			}
		}
	};

	return (
		<div className="p-3.5 rounded-xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex flex-col gap-3 text-xs" data-testid="cabinet-clinical-readiness-block">
			<div className="flex items-center gap-2 text-[var(--ink,#1e293b)] font-bold text-xs sm:text-sm">
				<ShieldCheck className="w-4 h-4 text-[var(--teal,#0d9488)] shrink-0" />
				<span>Клиническая готовность кабинета к приёму</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
				<DenteCard
					as="div"
					interactive
					padding="sm"
					role="button"
					tabIndex={0}
					onClick={handleToggleTrays}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							handleToggleTrays();
						}
					}}
					className={`text-left flex flex-col gap-1 min-h-[52px] ${
						areTraysReady
							? "border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-300"
							: "text-[var(--ink-muted)]"
					}`}
					title="Стерильные инструментальные лотки"
				>
					<div className="flex items-center justify-between">
						<span className="font-bold text-xs text-[var(--ink)]">Стерильные инструментальные лотки</span>
						<CheckCircle2 className={`w-4 h-4 shrink-0 ${areTraysReady ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--ink-muted)]"}`} />
					</div>
					<span className="text-[11px] text-[var(--ink-muted)]">
						{areTraysReady ? "В наличии и укомплектованы (готово)" : "Требуется пополнение лотков"}
					</span>
				</DenteCard>

				<DenteCard
					as="div"
					interactive
					padding="sm"
					role="button"
					tabIndex={0}
					onClick={handleToggleAspiration}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							handleToggleAspiration();
						}
					}}
					className={`text-left flex flex-col gap-1 min-h-[52px] ${
						areHandpiecesAndAspirationReady
							? "border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-300"
							: "text-[var(--ink-muted)]"
					}`}
					title="Аспирационная система и наконечники"
				>
					<div className="flex items-center justify-between">
						<span className="font-bold text-xs text-[var(--ink)]">Аспирационная система и наконечники</span>
						<CheckCircle2 className={`w-4 h-4 shrink-0 ${areHandpiecesAndAspirationReady ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--ink-muted)]"}`} />
					</div>
					<span className="text-[11px] text-[var(--ink-muted)]">
						{areHandpiecesAndAspirationReady ? "Продезинфицированы и готовы (готово)" : "Требуется проверка аспирации"}
					</span>
				</DenteCard>
			</div>

			<div className="pt-1 flex items-center justify-end">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={handleConfirmAllReady}
					title="Подтвердить готовность кабинета к смене"
					leftIcon={<Sparkles className="w-4 h-4" />}
					className="w-full sm:w-auto"
				>
					Подтвердить готовность кабинета к смене
				</DenteButton>
			</div>
		</div>
	);
}
