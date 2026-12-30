import {
	Check,
	Layers,
	PackageCheck,
	ShieldCheck,
	Sparkles,
	Zap,
} from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface ClinicalWriteoffQuickStripProps {
	readonly onQuickCarpuleWriteoff: () => void;
	readonly onQuickAnesthesiaPackageWriteoff?: (() => void) | undefined;
	readonly onQuickTherapyWriteoff: () => void;
	readonly onQuickSurgeryWriteoff: () => void;
	readonly onQuickHygieneWriteoff?: (() => void) | undefined;
}

export const ClinicalWriteoffQuickStrip: React.FC<
	ClinicalWriteoffQuickStripProps
> = ({
	onQuickCarpuleWriteoff,
	onQuickAnesthesiaPackageWriteoff,
	onQuickTherapyWriteoff,
	onQuickSurgeryWriteoff,
	onQuickHygieneWriteoff,
}) => {
	return (
		<>
			<div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-xs">
				<div className="flex items-center gap-2 text-[var(--ink)]">
					<ShieldCheck size={18} strokeWidth={1.75} className="text-[var(--primary-text)] shrink-0" />
					<span className="font-bold">
						Списание материалов лечащим врачом или ассистентом
					</span>
				</div>
				<span className="text-xs font-semibold text-[var(--primary-text)] inline-flex items-center gap-1">
					<Check size={12} strokeWidth={1.75} aria-hidden="true" />
					<span>Электронный акт списания</span>
				</span>
			</div>

			<div
				className="flex flex-wrap items-center gap-2 p-3 rounded-xl border border-[var(--teal-border)] bg-[var(--teal-surface)] text-xs"
				data-testid="quick-writeoff-strip"
			>
				<span className="font-bold text-[var(--primary-text)] flex items-center gap-1">
					<Zap size={14} strokeWidth={1.75} />
					<span>Экспресс-списание:</span>
				</span>
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<PackageCheck strokeWidth={1.75} />}
					onClick={onQuickCarpuleWriteoff}
					data-testid="btn-quick-carpule-writeoff"
					title="Пакетное списание анестезии на приём (карпула + игла) без поштучного подсчета у кресла"
				>
					Пакет анестезии на приём
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<PackageCheck strokeWidth={1.75} />}
					onClick={onQuickAnesthesiaPackageWriteoff}
					data-testid="btn-quick-anesthesia-package-writeoff"
					title="Списать полный пакет анестезии (карпула + игла + антисептик)"
				>
					Полный пакет анестезии
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<Layers strokeWidth={1.75} />}
					onClick={onQuickTherapyWriteoff}
					data-testid="btn-quick-therapy-writeoff"
					data-cy="btn-quick-therapy-writeoff"
					title="Пакетное списание расходников терапии (стандартный набор)"
				>
					Списать стандартный набор терапевта
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<Sparkles strokeWidth={1.75} />}
					onClick={onQuickSurgeryWriteoff}
					data-testid="btn-quick-surgery-writeoff"
					title="Пакетное списание расходников хирургии (анестезия + скальпель + шовный материал)"
				>
					Пакет «Хирургия»
				</DenteButton>
				{onQuickHygieneWriteoff && (
					<DenteButton
						variant="secondary"
						size="md"
						leftIcon={<Sparkles strokeWidth={1.75} />}
						onClick={onQuickHygieneWriteoff}
						data-testid="btn-quick-hygiene-writeoff"
						title="Пакетное списание расходников профгигиены (порошок, паста, щетки)"
					>
						Пакет «Гигиена»
					</DenteButton>
				)}
			</div>
		</>
	);
};
