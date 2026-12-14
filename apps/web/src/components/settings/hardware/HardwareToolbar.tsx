import React from "react";
import { CheckCircle2, Circle, Plus, RefreshCw, Zap } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui";
import {
	HARDWARE_CATEGORY_LABELS,
	type HardwareDeviceCategory,
	type HardwareDeviceConfig,
} from "../../../services/hardware/hardwarePresets.js";

const HARDWARE_CATEGORIES: readonly HardwareDeviceCategory[] = [
	"radiography_2d",
	"radiography_3d",
	"intraoral_scanner",
	"document_scanner",
	"clinical_photo",
];

function isHardwareCategory(value: string): value is HardwareDeviceCategory {
	return (
		value === "radiography_2d" ||
		value === "radiography_3d" ||
		value === "intraoral_scanner" ||
		value === "document_scanner" ||
		value === "clinical_photo"
	);
}

export type ImagingSubTab = "devices" | "dicom_ae" | "ct_import";

interface Props {
	devices: HardwareDeviceConfig[];
	filterCategory: HardwareDeviceCategory | "all";
	stats: { ready: number; notFound: number; untested: number };
	testingDeviceIds: Set<string>;
	isPresetsPickerOpen: boolean;
	imagingSubTab?: ImagingSubTab | undefined;
	onSelectImagingSubTab?: ((tab: ImagingSubTab) => void) | undefined;
	onFilterChange: (cat: HardwareDeviceCategory | "all") => void;
	onTestAll: () => void;
	onTogglePresetsPicker: () => void;
}

const IMAGING_SUBTAB_OPTIONS: ReadonlyArray<{ value: ImagingSubTab; label: string }> = [
	{ value: "devices", label: "Датчики и аппараты" },
	{ value: "dicom_ae", label: "Сетевой приём снимков" },
	{ value: "ct_import", label: "Импорт КТ-носителя" },
];

function isImagingSubTab(value: string): value is ImagingSubTab {
	return value === "devices" || value === "dicom_ae" || value === "ct_import";
}

export const HardwareToolbar: React.FC<Props> = ({
	devices,
	filterCategory,
	stats,
	testingDeviceIds,
	isPresetsPickerOpen,
	imagingSubTab = "devices",
	onSelectImagingSubTab,
	onFilterChange,
	onTestAll,
	onTogglePresetsPicker,
}) => {
	const filterOptions = [
		{ value: "all", label: `Все типы (${devices.length})` },
		...HARDWARE_CATEGORIES.map((cat) => {
			const count = devices.filter((d) => d.category === cat).length;
			return {
				value: cat,
				label: `${HARDWARE_CATEGORY_LABELS[cat]}${count > 0 ? ` (${count})` : ""}`,
			};
		}),
	];

	return (
		<div className="hw-studio-toolbar flex-wrap gap-2" role="toolbar" aria-label="Панель управления оборудованием клиники">
			<div className="hw-studio-toolbar-left flex flex-wrap items-center gap-2 w-full sm:w-auto flex-1 min-w-0">
				{onSelectImagingSubTab ? (
					<div className="w-full sm:w-52 shrink-0">
						<DenteSelect
							ariaLabel="Подразделы приёма снимков"
							value={imagingSubTab}
							onChange={(val) => {
								if (isImagingSubTab(val)) {
									onSelectImagingSubTab(val);
								}
							}}
							options={IMAGING_SUBTAB_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
						/>
					</div>
				) : null}

				{imagingSubTab === "devices" ? (
					<div className="w-full sm:w-52 shrink-0">
						<DenteSelect
							ariaLabel="Фильтр типа оборудования"
							value={filterCategory}
							onChange={(val) => {
								if (val === "all" || isHardwareCategory(val)) {
									onFilterChange(val);
								}
							}}
							options={filterOptions}
						/>
					</div>
				) : null}
			</div>

			{imagingSubTab === "devices" ? (
				<div className="hw-studio-toolbar-right">
				<div className="hw-studio-counters" title="Статус подключений оборудования">
					<span className="hw-counter-pill ready" title="Аппараты готовы к снимкам">
						<CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
						<span>{stats.ready}</span>
					</span>
					{stats.notFound > 0 && (
						<span className="hw-counter-pill warn" title="Каталог не найден или требует настройки">
							<Zap size={12} className="text-amber-500 shrink-0" />
							<span>{stats.notFound}</span>
						</span>
					)}
					{stats.untested > 0 && (
						<span className="hw-counter-pill untested" title="Не проверено">
							<Circle size={12} className="text-slate-400 shrink-0" />
							<span>{stats.untested}</span>
						</span>
					)}
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					multiline={true}
					className="hw-btn-compact"
					onClick={onTestAll}
					title="Проверить связь со всеми аппаратами"
					leftIcon={<RefreshCw size={13} className={testingDeviceIds.size > 0 ? "animate-spin" : ""} />}
				>
					Проверить все
				
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					multiline={true}
					className="hw-btn-compact primary"
					onClick={onTogglePresetsPicker}
					leftIcon={<Plus size={14} />}
				>
					{isPresetsPickerOpen ? "Закрыть каталог" : "Добавить аппарат"}
				</DenteButton>
			</div>
			) : null}
		</div>
	);
};
