import type React from "react";
import { Clock, FileCode2, PackageCheck, Printer, ShieldCheck, Trash2 } from "lucide-react";
import { DenteButton } from "../../ui";
import { showToast } from "../../GlobalToast";

export interface MdlpFooterActionsProps {
	readonly docNum: string;
	readonly docDate: string;
	readonly scannedItemsCount: number;
	readonly onChangeDocNum: (value: string) => void;
	readonly onChangeDocDate: (value: string) => void;
	readonly onClearAll: () => void;
	readonly onDeferredDisposal: () => void;
	readonly onGenerateXml: () => void;
	readonly onConfirmDisposal?: (() => void) | undefined;
	readonly onOpenSeniorNurseAct?: (() => void) | undefined;
}

export const MdlpFooterActions: React.FC<MdlpFooterActionsProps> = ({
	docNum,
	docDate,
	scannedItemsCount,
	onChangeDocNum,
	onChangeDocDate,
	onClearAll,
	onDeferredDisposal,
	onGenerateXml,
	onConfirmDisposal,
	onOpenSeniorNurseAct,
}) => {
	const handleClearClick = () => {
		if (scannedItemsCount === 0) {
			showToast("Список отсканированных упаковок уже пуст", "info");
			return;
		}
		onClearAll();
	};

	const handleGenerateXmlClick = () => {
		if (scannedItemsCount === 0) {
			showToast("Добавьте упаковки или используйте пакетное списание", "warning");
			return;
		}
		onGenerateXml();
	};

	return (
		<footer className="border-t border-[var(--line)] bg-[var(--paper-soft)]/50 p-2 sm:px-6 sm:py-2.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
			{/* Левая часть: Номер и дата документа */}
			<div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0 w-full sm:w-auto">
				<div className="flex items-center gap-1.5 flex-1 sm:flex-none min-w-0">
					<span className="text-xs text-[var(--muted)] whitespace-nowrap">Документ:</span>
					<input
						type="text"
						value={docNum}
						onChange={(e) => onChangeDocNum(e.target.value)}
						className="h-8 px-2 text-xs font-mono rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] w-full sm:w-40 focus:border-[var(--primary)] outline-none min-w-0"
						placeholder="№ документа"
						data-testid="mdlp-doc-num-input"
					/>
				</div>
				<div className="flex items-center gap-1.5 flex-1 sm:flex-none min-w-0">
					<span className="text-xs text-[var(--muted)] whitespace-nowrap">от</span>
					<input
						type="date"
						value={docDate}
						onChange={(e) => onChangeDocDate(e.target.value)}
						className="h-8 px-1.5 text-xs font-mono rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] w-full sm:w-32 focus:border-[var(--primary)] outline-none min-w-0"
						data-testid="mdlp-doc-date-input"
					/>
				</div>
				<div className="hidden xl:flex items-center gap-1 text-[11px] text-[var(--muted)] border-l border-[var(--line)] pl-2.5 ml-1" title="Фиксация выбытия маркированных препаратов">
					<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)]" />
					<span>Учет медикаментов</span>
				</div>
			</div>

			{/* Правая часть: Действия */}
			<div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-end">
				<DenteButton
					variant="destructive-ghost"
					size="sm"
					onClick={handleClearClick}
					data-testid="mdlp-clear-all-btn"
					title="Очистить список сканирования"
					leftIcon={<Trash2 className="w-3.5 h-3.5" />}
				>
					<span className="hidden sm:inline">Очистить</span>
				</DenteButton>

				{onOpenSeniorNurseAct && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onOpenSeniorNurseAct}
						data-testid="print-disposal-act-btn"
						title="Сформировать акт списания для старшей медсестры"
						leftIcon={<Printer className="w-3.5 h-3.5" />}
					>
						<span className="hidden sm:inline">Акт списания</span>
						<span className="sm:hidden">Акт</span>
					</DenteButton>
				)}

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onDeferredDisposal}
					data-testid="mdlp-footer-deferred-btn"
					title="Лекарство выдается врачу немедленно, пакет выбытия встает в фоновую очередь на отправку"
					leftIcon={<Clock className="w-3.5 h-3.5 text-[var(--primary)]" />}
				>
					<span className="hidden sm:inline">В буфер</span>
					<span className="sm:hidden">Буфер</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleGenerateXmlClick}
					data-testid="mdlp-generate-xml-btn"
					title="Сформировать XML документ для маркировки"
					leftIcon={<FileCode2 className="w-3.5 h-3.5" />}
				>
					Экспорт XML
				</DenteButton>

				{/* Мандат 8am: Ровно ОДНА Primary CTA кнопка «Вывести из оборота» */}
				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					className="w-full sm:w-auto"
					onClick={() => onConfirmDisposal?.()}
					data-testid="mdlp-confirm-disposal-primary-cta"
					title="Вывести отсканированные упаковки из оборота"
					leftIcon={<PackageCheck className="w-4 h-4" />}
				>
					Вывести из оборота
				</DenteButton>
			</div>
		</footer>
	);
};
