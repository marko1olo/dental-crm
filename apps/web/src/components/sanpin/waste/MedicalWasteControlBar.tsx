import { Plus, Printer, Search, Sparkles, Tag } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput, DenteSelect } from "../../ui/index.js";

interface MedicalWasteControlBarProps {
	searchQuery: string;
	setSearchQuery: (q: string) => void;
	classFilter: string;
	setClassFilter: (c: string) => void;
	handleQuickShiftWaste: () => void;
	isQuickShiftLoading: boolean;
	onOpenWasteJournalModal: () => void;
	onOpenAddEntryModal: () => void;
}

export function MedicalWasteControlBar({
	searchQuery,
	setSearchQuery,
	classFilter,
	setClassFilter,
	handleQuickShiftWaste,
	isQuickShiftLoading,
	onOpenWasteJournalModal,
	onOpenAddEntryModal,
}: MedicalWasteControlBarProps) {
	return (
		<div className="sanpin-control-bar">
			<div className="sanpin-filter-group">
				<DenteInput
					type="text"
					placeholder="Поиск по описанию, компании утилизатору..."
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					onClear={searchQuery ? () => setSearchQuery("") : undefined}
					leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					containerClassName="min-w-[260px]"
				/>
				<DenteSelect
					value={classFilter}
					onChange={setClassFilter}
					ariaLabel="Фильтр класса отходов"
					options={[
						{ value: "all", label: "Все классы отходов" },
						{ value: "class_B", label: "Класс Б (Эпидемически опасные)" },
						{ value: "class_A", label: "Класс А (Эпидемически безопасные)" },
						{ value: "class_G", label: "Класс Г (Токсикологически опасные)" },
						{ value: "class_V", label: "Класс В (Чрезвычайно опасные)" },
					]}
				/>
			</div>

			<div className="flex flex-wrap gap-2 items-center">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					loading={isQuickShiftLoading}
					onClick={handleQuickShiftWaste}
					leftIcon={<Sparkles strokeWidth={1.75} />}
					title="Сдать отходы смены (пакет 2.5 кг + контейнер игл 0.8 кг)"
					data-testid="nurse-waste-quick-shift-tab-btn"
				>
					{isQuickShiftLoading ? "Списание отходов..." : "Сдать отходы смены"}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenWasteJournalModal}
					leftIcon={<Tag strokeWidth={1.75} />}
					title="Интерактивный технологический журнал учета отходов и печать термоэтикеток"
					data-testid="open-waste-journal-modal-btn"
				>
					Наклейки и журнал отходов
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => window.print()}
					leftIcon={<Printer strokeWidth={1.75} />}
				>
					Печать журнала отходов
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenAddEntryModal}
					leftIcon={<Plus strokeWidth={1.75} />}
				>
					Зафиксировать отходы
				</DenteButton>
			</div>
		</div>
	);
}
