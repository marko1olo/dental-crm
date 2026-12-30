import React, { useState, useMemo, useCallback } from "react";
import {
	Search,
	HardDrive,
	Check,
	Activity,
	FolderOpen,
	ShieldCheck,
	Sliders,
} from "lucide-react";
import {
	UNIVERSAL_SENSOR_CATALOG,
	type UniversalSensorModel,
	type SensorBrandId,
} from "./sensorGateway/index";
import { testSensorConnection } from "./sensorGateway/hardwareDetection";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput, ResponsiveModalSurface } from "../ui";

export interface UniversalSensorCatalogModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly selectedSensorId?: string | undefined;
	readonly activeSensorId?: string | undefined;
	readonly onSelectSensor: (sensor: UniversalSensorModel) => void;
}

const BRAND_FILTERS: readonly { readonly id: SensorBrandId | "all"; readonly label: string }[] = [
	{ id: "all", label: "Все бренды" },
	{ id: "vatech", label: "Vatech" },
	{ id: "carestream", label: "Carestream" },
	{ id: "planmeca", label: "Planmeca" },
	{ id: "sirona", label: "Sirona / Schick" },
	{ id: "dexis", label: "Dexis" },
	{ id: "acteon", label: "Acteon / Sopix" },
	{ id: "woodpecker", label: "Woodpecker" },
	{ id: "handy", label: "Handy" },
	{ id: "kavo", label: "KaVo / Gendex" },
	{ id: "eighteeth", label: "Eighteeth" },
	{ id: "xpect_vision", label: "Xpect Vision" },
	{ id: "duerr", label: "Dürr Dental" },
];

export const UniversalSensorCatalogModal: React.FC<UniversalSensorCatalogModalProps> = ({
	isOpen,
	onClose,
	selectedSensorId,
	activeSensorId,
	onSelectSensor,
}) => {
	const effectiveSelectedId = selectedSensorId || activeSensorId;
	const [searchQuery, setSearchQuery] = useState("");
	const [activeBrand, setActiveBrand] = useState<SensorBrandId | "all">("all");
	const [activeSize, setActiveSize] = useState<string>("all");
	const [testingSensorId, setTestingSensorId] = useState<string | null>(null);

	const filteredSensors = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		return UNIVERSAL_SENSOR_CATALOG.filter((sensor) => {
			if (activeBrand !== "all" && sensor.brand !== activeBrand) return false;
			if (activeSize !== "all" && sensor.sensorSize !== activeSize) return false;
			if (!q) return true;
			return (
				sensor.name.toLowerCase().includes(q) ||
				sensor.brandName.toLowerCase().includes(q) ||
				sensor.technology.toLowerCase().includes(q) ||
				sensor.resolution.toLowerCase().includes(q)
			);
		});
	}, [searchQuery, activeBrand, activeSize]);

	const handleTestConnection = useCallback(async (sensor: UniversalSensorModel, e: React.MouseEvent) => {
		e.stopPropagation();
		setTestingSensorId(sensor.id);
		try {
			const res = await testSensorConnection(sensor.id);
			if (res.isReady) {
				showToast(`✓ ${res.statusText} (${res.latencyMs} мс)`, "success");
			} else {
				showToast(`${res.statusText}`, "info");
			}
		} catch {
			showToast(`Ошибка диагностики датчика ${sensor.name}`, "error");
		} finally {
			setTestingSensorId(null);
		}
	}, []);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Каталог радиовизиографов и датчиков"
			subtitle="30+ сертифицированных моделей: Vatech, Carestream, Dexis, Planmeca, Sirona, Woodpecker"
			size="xl"
			testId="universal-sensor-catalog-modal"
			footer={
				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)] truncate">
					<ShieldCheck size={14} className="text-[var(--primary-text)] shrink-0" />
					<span className="truncate">Бесконфликтный захват: совместим с внешними программами и Hot Folder</span>
				</div>
			}
		>
			<div className="flex flex-col gap-3 select-none">
				{/* Панель поиска и фильтрации */}
				<div className="space-y-2.5 shrink-0">
					<DenteInput
						type="text"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						onClear={() => setSearchQuery("")}
						leftIcon={<Search className="w-4 h-4" />}
						placeholder="Поиск по модели, производителю, технологии или оптическому разрешению..."
						data-testid="sensor-catalog-search-input"
					/>

					{/* Бренд-чипы */}
					<div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-xs">
						{BRAND_FILTERS.map((brand) => (
							<DenteButton
								key={brand.id}
								variant={activeBrand === brand.id ? "primary" : "secondary"}
								size="sm"
								onClick={() => setActiveBrand(brand.id)}
								className={`h-7 min-h-[28px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
									activeBrand === brand.id
										? ""
										: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)] hover:text-[var(--ink)]"
								}`}
								data-testid={`brand-filter-${brand.id}`}
							>
								{brand.label}
							</DenteButton>
						))}
					</div>
				</div>

				{/* Список моделей визиографов */}
				<div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5" data-testid="sensor-catalog-list">
					{filteredSensors.length === 0 ? (
						<div className="py-12 text-center text-[var(--muted)] space-y-2">
							<HardDrive size={32} className="mx-auto opacity-40 text-[var(--primary-text)]" />
							<p className="text-sm font-semibold">Модели по запросу не найдены</p>
							<p className="text-xs">Попробуйте изменить поисковый запрос или фильтр по бренду</p>
						</div>
					) : (
						filteredSensors.map((sensor) => {
							const isSelected = effectiveSelectedId === sensor.id;
							const isTesting = testingSensorId === sensor.id;
							return (
								<div
									key={sensor.id}
									onClick={() => onSelectSensor(sensor)}
									className={`p-3 rounded-xl border transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
										isSelected
											? "bg-[var(--teal-soft)] border-[var(--primary)]/50 shadow-sm"
											: "bg-[var(--paper-soft)] border-[var(--line)] hover:border-[var(--primary)]/40"
									}`}
									data-testid={`sensor-card-${sensor.id}`}
								>
									<div className="space-y-1 min-w-0 flex-1">
										<div className="flex items-center gap-2 flex-wrap">
											<span className="text-xs sm:text-sm font-bold text-[var(--ink)]">
												{sensor.name}
											</span>
											<span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--paper)] border border-[var(--line)] text-[var(--primary-text)]">
												{sensor.brandName}
											</span>
											<span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)]">
												{sensor.sensorSize}
											</span>
											{isSelected && (
												<span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)] flex items-center gap-1">
													<Check size={11} strokeWidth={3} />
													Активен
												</span>
											)}
										</div>

										<div className="flex items-center gap-3 text-xs text-[var(--muted)] flex-wrap pt-0.5">
											<span className="font-mono text-[var(--primary-text)]">
												{sensor.resolution} ({sensor.pixelSpacing} мм)
											</span>
											<span>•</span>
											<span>{sensor.technology}</span>
											<span>•</span>
											<span>{sensor.bitDepth}-bit ADC</span>
											<span>•</span>
											<span className="flex items-center gap-1 text-[11px] text-slate-400 truncate max-w-[220px]" title={sensor.recommendedHotFolder}>
												<FolderOpen size={12} className="shrink-0 text-slate-400" />
												{sensor.recommendedHotFolder}
											</span>
										</div>
									</div>

									<div className="flex items-center gap-2 self-end sm:self-center shrink-0">
										<DenteButton
											variant="secondary"
											size="sm"
											onClick={(e) => {
												e.stopPropagation();
												if (isTesting) return;
												handleTestConnection(sensor, e);
											}}
											className="px-2.5 text-xs font-semibold gap-1.5"
											title="Проверить отклик сенсора"
											data-testid={`btn-test-sensor-${sensor.id}`}
											leftIcon={<Activity size={13} className={`shrink-0 ${isTesting ? "animate-spin text-[var(--primary-text)]" : "text-[var(--ok-fg)]"}`} />}
										>
											<span>{isTesting ? "Проверка" : "Тест"}</span>
										</DenteButton>

										<DenteButton
											variant={isSelected ? "primary" : "secondary"}
											size="sm"
											onClick={(e) => {
												e.stopPropagation();
												onSelectSensor(sensor);
											}}
											className={`px-3.5 text-xs font-bold gap-1.5 ${
												isSelected ? "shadow-xs" : ""
											}`}
											data-testid={`btn-select-sensor-${sensor.id}`}
										>
											{isSelected ? (
												<>
													<Check size={13} strokeWidth={2.5} className="shrink-0" />
													<span>Выбран</span>
												</>
											) : (
												<span>Выбрать</span>
											)}
										</DenteButton>
									</div>
								</div>
							);
						})
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default UniversalSensorCatalogModal;
