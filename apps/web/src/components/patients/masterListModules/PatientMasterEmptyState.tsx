import React from "react";
import { Plus, Search, Upload, Users } from "lucide-react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { EmptyState } from "../../EmptyState";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

interface PatientMasterEmptyStateProps {
	readonly query: string;
	readonly onOpenCreatePatient: () => void;
	readonly onClearSearch: () => void;
}

export const PatientMasterEmptyState: React.FC<PatientMasterEmptyStateProps> = ({
	query,
	onOpenCreatePatient,
	onClearSearch,
}) => {
	const isSearching = Boolean(query.trim());
	return (
		<EmptyState
			className="patient-empty-state"
			icon={!isSearching ? <Users size={32} /> : <Search size={28} />}
			title={!isSearching ? "В картотеке пока нет пациентов" : "Пациент не найден"}
			description={
				!isSearching
					? "Создайте медицинскую карту первого пациента или выполните пакетный импорт существующей базы из Excel, 1С или внешних файлов."
					: `По запросу «${query.trim()}» ничего не найдено. Проверьте правильность написания ФИО или номера телефона.`
			}
			action={
				!isSearching ? (
					<div className="patient-empty-actions flex flex-col sm:flex-row flex-wrap gap-2 justify-center mt-2 w-full">
						<DenteButton
							type="button"
							variant="secondary"
							className="min-h-[44px] sm:min-h-[36px] px-4 font-bold shadow-xs"
							leftIcon={<Plus size={16} aria-hidden="true" />}
							onClick={onOpenCreatePatient}
							data-testid="empty-state-create-patient-btn"
						>
							<span>Создать карту</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							className="min-h-[44px] sm:min-h-[36px] px-4 font-semibold"
							leftIcon={<Upload size={16} aria-hidden="true" />}
							onClick={() => {
								navigateClinicHash({ view: "settings", preserveParams: true });
								showToast("Переход в настройки клиники: раздел «Импорт баз данных из Excel / 1C»", "info", 4000);
							}}
							data-testid="empty-state-import-patients-btn"
						>
							<span>Импорт базы из Excel / 1С</span>
						</DenteButton>
					</div>
				) : (
					<div className="patient-empty-actions flex flex-wrap gap-2 justify-center mt-2">
						<DenteButton
							type="button"
							variant="secondary"
							className="min-h-[44px] sm:min-h-[36px] px-4 font-bold"
							leftIcon={<Plus size={16} aria-hidden="true" />}
							onClick={onOpenCreatePatient}
							data-testid="empty-state-create-patient-btn"
						>
							<span>Создать карту</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							className="min-h-[44px] sm:min-h-[36px] px-3.5 font-semibold"
							onClick={onClearSearch}
						>
							Сбросить поиск
						</DenteButton>
					</div>
				)
			}
			glass={false}
			style={{ padding: "24px 16px" }}
		/>
	);
};
