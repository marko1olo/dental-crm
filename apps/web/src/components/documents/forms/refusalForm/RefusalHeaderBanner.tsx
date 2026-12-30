import React from "react";
import { ShieldCheck, Printer, FileText, Tablet, Copy } from "lucide-react";
import { DenteButton, DenteCard } from "../../../ui/index.js";

interface RefusalHeaderBannerProps {
	onPrintRefusal: () => void;
	onPrintBlankRefusal: () => void;
	onOpenTablet: () => void;
	onCopySummary: () => void;
}

export const RefusalHeaderBanner: React.FC<RefusalHeaderBannerProps> = ({
	onPrintRefusal,
	onPrintBlankRefusal,
	onOpenTablet,
	onCopySummary,
}) => (
	<>
		<div>
			<h3>Отказ от вмешательства</h3>
			<p>
				Что предложено, почему нужно, какие риски объяснены и когда срочно обращаться.
			</p>
		</div>

		<DenteCard padding="sm" className="flex flex-wrap items-center justify-between gap-3 my-3 bg-[var(--paper-soft)]">
			<div className="flex items-center gap-2">
				<ShieldCheck size={18} className="text-amber-600 dark:text-amber-400 shrink-0" />
				<div>
					<div className="text-xs font-semibold text-[var(--ink)]">
						Бланк отказа от медицинского вмешательства (ИДС)
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Официальный бланк отказа от вмешательства • Защита врача и клиники
					</div>
				</div>
			</div>
			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					leftIcon={<Printer className="w-3.5 h-3.5" />}
					onClick={onPrintRefusal}
					title="Быстрая печать официального бланка Отказа А4"
				>
					Печать А4 (Отказ)
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					leftIcon={<FileText className="w-3.5 h-3.5" />}
					onClick={onPrintBlankRefusal}
					title="Печать чистого бланка для заполнения шариковой ручкой"
				>
					Чистый бланк
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					leftIcon={<Tablet className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					onClick={onOpenTablet}
					title="Открыть в планшете для подписания стилусом или пальцем"
				>
					Планшет и стилус
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					leftIcon={<Copy className="w-3.5 h-3.5" />}
					onClick={onCopySummary}
					title="Копировать выжимку для медкарты или передачи пациенту"
				>
					Выжимка
				</DenteButton>
			</div>
		</DenteCard>
	</>
);
