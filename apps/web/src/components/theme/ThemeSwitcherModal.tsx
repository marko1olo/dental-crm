import {
	Check,
	Clock,
	Droplets,
	Eye,
	EyeOff,
	Flame,
	Flower2,
	Image as ImageIcon,
	Laptop,
	Moon,
	MoveHorizontal,
	Sparkles,
	Sun,
	Trees,
	Waves,
	Zap,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { type ThemeMode, useThemeStore } from "../../store/themeStore";
import { logger } from "../../utils/logger";
import {
	type AtmosphereIntensity,
	type AuthArtSettingsState,
	isAtmosphereLowSpecActive,
	isSaveDataOrSlowConnection,
	loadRichAtmosphereManifest,
	loadStarterAtmosphereManifest,
	mergeAtmosphereManifests,
	readAtmosphereSettings,
	saveAtmosphereSettings,
} from "../auth/atmospherePreferences";
import { type AuthArtItem, resolveArtAssetUrl } from "../auth/authArtSelector";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { DENTE_THEMES, type ThemeMetadata } from "./themeData";

interface ThemeSwitcherModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
}

const THEME_ICONS: Record<
	ThemeMode,
	React.ComponentType<{ size?: number; className?: string; style?: React.CSSProperties }>
> = {
	light: Sun,
	dark: Moon,
	night: Sparkles,
	ocean: Droplets,
	sakura: Flower2,
	emerald: Trees,
	cyber_xray: Zap,
	warm_sand: Flame,
	calm_teal: Waves,
	contrast: Eye,
	auto: Laptop,
};

interface AtmospherePackOption {
	readonly id: string;
	readonly label: string;
	readonly subtitle: string;
	readonly packKey: "all" | "nature" | "dental-epic" | "abstract" | "off";
}

const ATMOSPHERE_PACK_OPTIONS: readonly AtmospherePackOption[] = [
	{
		id: "all",
		label: "Все коллекции",
		subtitle: "Автоподбор по теме",
		packKey: "all",
	},
	{
		id: "nature",
		label: "Природа",
		subtitle: "Горы, рассвет, вода",
		packKey: "nature",
	},
	{
		id: "dental-epic",
		label: "Стоматология арт",
		subtitle: "Керамика и оптика",
		packKey: "dental-epic",
	},
	{
		id: "abstract",
		label: "Абстракция и свет",
		subtitle: "Шёлк и мягкий свет",
		packKey: "abstract",
	},
	{
		id: "off",
		label: "Без фонов",
		subtitle: "Чистый минимализм",
		packKey: "off",
	},
];

function findPackPreviewItem(
	items: readonly AuthArtItem[],
	packKey: AtmospherePackOption["packKey"],
	isLightTheme: boolean,
): AuthArtItem | null {
	if (packKey === "off" || items.length === 0) return null;
	const pool = packKey === "all" ? items : items.filter((item) => item.pack === packKey);
	if (pool.length === 0) return null;
	const preferredSlot = isLightTheme ? "day" : "evening";
	return (
		pool.find((item) => item.slot === preferredSlot) ??
		pool.find((item) => (isLightTheme ? (item.meanLuminance ?? 0.5) >= 0.42 : (item.meanLuminance ?? 0.3) < 0.45)) ??
		pool[0] ??
		null
	);
}

export function ThemeSwitcherModal({
	isOpen,
	onClose,
}: ThemeSwitcherModalProps) {
	const currentTheme = useThemeStore((state) => state.themeMode);
	const setThemeMode = useThemeStore((state) => state.setThemeMode);
	const [artSettings, setArtSettings] = useState<AuthArtSettingsState>(() => readAtmosphereSettings());
	const [galleryItems, setGalleryItems] = useState<AuthArtItem[]>([]);

	const isLightTheme =
		currentTheme === "light" ||
		currentTheme === "warm_sand" ||
		currentTheme === "sakura" ||
		currentTheme === "calm_teal" ||
		currentTheme === "contrast";

	useEffect(() => {
		if (!isOpen) return undefined;
		setArtSettings(readAtmosphereSettings());

		let mounted = true;
		loadStarterAtmosphereManifest()
			.then((starter) => {
				if (!mounted) return;
				setGalleryItems(starter);
				if (!isSaveDataOrSlowConnection() && !isAtmosphereLowSpecActive()) {
					return loadRichAtmosphereManifest().then((rich) => {
						if (mounted && rich.length > 0) {
							setGalleryItems(mergeAtmosphereManifests(starter, rich));
						}
					});
				}
				return undefined;
			})
			.catch((err: unknown) => {
				logger.warn("[ThemeSwitcherModal] Failed to load atmosphere manifest", err);
			});

		return () => {
			mounted = false;
		};
	}, [isOpen]);

	const packCounts = useMemo(() => {
		const counts: Record<string, number> = {
			all: galleryItems.length,
			nature: 0,
			"dental-epic": 0,
			abstract: 0,
		};
		for (const item of galleryItems) {
			if (item.pack in counts) {
				counts[item.pack] = (counts[item.pack] ?? 0) + 1;
			}
		}
		return counts;
	}, [galleryItems]);

	if (!isOpen) return null;

	const handleSelectTheme = (mode: ThemeMode) => {
		setThemeMode(mode);
	};

	const handleUpdateAtmosphere = (patch: Partial<AuthArtSettingsState>) => {
		const updated = saveAtmosphereSettings(patch);
		setArtSettings(updated);
	};

	const activePackKey: AtmospherePackOption["packKey"] = !artSettings.enabled
		? "off"
		: artSettings.pack === "nature" ||
				artSettings.pack === "dental-epic" ||
				artSettings.pack === "abstract"
			? artSettings.pack
			: "all";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Темы и визуальная атмосфера"
			subtitle="Палитра кабинета и фоновые сцены"
			size="xl"
			mobilePresentation="bottom-sheet"
			testId="theme-switcher-modal"
			footer={
				<div className="w-full flex items-center justify-between gap-3 text-xs">
					<span className="text-[var(--ink-muted)]">Применяется сразу</span>
					<DenteButton variant="primary" size="md" onClick={onClose}>
						Готово
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-3 sm:space-y-5">
				{/* Секция 1: Визуальный пикер паков атмосферы */}
				<section aria-labelledby="atmosphere-section-title" className="space-y-2 sm:space-y-3">
					<div className="flex items-start justify-between gap-2">
						<div className="min-w-0">
							<h3 id="atmosphere-section-title" className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
								<ImageIcon className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<span>Фоновая атмосфера экранов</span>
							</h3>
							<p className="text-xs text-[var(--ink-muted)] mt-0.5 leading-snug">
								Для входа, блокировки у кресла, записи и ТВ-табло
							</p>
						</div>
						{galleryItems.length > 0 && (
							<span className="text-xs px-2.5 py-1 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
								{galleryItems.length} сцен
							</span>
						)}
					</div>

					<div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-2.5">
						{ATMOSPHERE_PACK_OPTIONS.map((option) => {
							const isSelected = activePackKey === option.packKey;
							const previewItem = findPackPreviewItem(galleryItems, option.packKey, isLightTheme);
							const previewCount =
								option.packKey === "off" ? 0 : (packCounts[option.packKey] ?? 0);

							return (
								<DenteButton
									key={option.id}
									variant="secondary"
									size="md"
									multiline
									onClick={() => {
										if (option.packKey === "off") {
											handleUpdateAtmosphere({ enabled: false });
										} else {
											handleUpdateAtmosphere({ enabled: true, pack: option.packKey });
										}
									}}
									aria-pressed={isSelected}
									data-testid={`atmosphere-pack-${option.id}`}
									className={`${option.packKey === "off" ? "max-sm:col-span-2 max-sm:min-h-[48px] max-sm:py-1.5" : "min-h-[98px] sm:min-h-[112px]"} p-1.5 sm:p-2 rounded-xl flex-col items-stretch text-left justify-between gap-1.5 ${
										isSelected
											? "border border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--teal-surface)]"
											: "border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)]"
									}`}
								>
									<div className={option.packKey === "off" ? "max-sm:flex max-sm:items-center max-sm:gap-3" : ""}>
									<div className={`relative ${option.packKey === "off" ? "w-full aspect-[16/7] sm:aspect-[2/1] max-sm:w-9 max-sm:h-9 max-sm:aspect-square max-sm:shrink-0" : "w-full aspect-[16/7] sm:aspect-[2/1]"} rounded-lg overflow-hidden border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-center`}>
											{previewItem ? (
												<img
													src={resolveArtAssetUrl(previewItem, false)}
													alt={option.label}
													loading="lazy"
													className="w-full h-full object-cover"
													style={{
														objectPosition: `${previewItem.focalPoint?.x ?? 50}% ${previewItem.focalPoint?.y ?? 50}%`,
													}}
												/>
											) : option.packKey === "off" ? (
												<EyeOff className="w-5 h-5 text-[var(--ink-muted)]" aria-hidden="true" />
											) : (
												<Sparkles className="w-5 h-5 text-[var(--primary-text)]" aria-hidden="true" />
											)}
											{isSelected && (
												<span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shadow-xs">
													<Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
												</span>
											)}
											{previewCount > 0 && (
												<span className="absolute bottom-1 left-1.5 px-1.5 py-0.5 rounded bg-black/55 text-white text-[10px] font-medium">
													{previewCount}
												</span>
											)}
										</div>
										<div className="min-w-0 space-y-0.5 px-0.5 pt-1 max-sm:pt-0 text-left">
											<div className="text-xs font-semibold text-[var(--ink)] leading-snug">
												{option.label}
											</div>
											<div className="text-[11px] text-[var(--ink-muted)] leading-snug">
												{option.subtitle}
											</div>
										</div>
										</div>
									</DenteButton>
								);
							})}
						</div>

						{/* Тонкая настройка атмосферы */}
						{artSettings.enabled && (
							<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 sm:p-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
								<div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
									<span className="text-xs font-medium text-[var(--ink-muted)]">
										Насыщенность фона:
									</span>
									<DenteSegmented<AtmosphereIntensity>
										ariaLabel="Насыщенность фона"
										size="sm"
										className="max-md:[&_[role=tab]]:min-h-[44px] max-md:w-full"
										value={artSettings.intensity}
										onChange={(intensity) => handleUpdateAtmosphere({ intensity })}
										options={[
											{ value: "subtle", label: "Лёгкая" },
											{ value: "balanced", label: "Средняя" },
											{ value: "vivid", label: "Яркая" },
										]}
									/>
								</div>

								<div className="grid grid-cols-2 lg:flex lg:flex-wrap items-center gap-2">
									<DenteButton
										variant="secondary"
										size="sm"
										aria-pressed={artSettings.dynamicByTimeOfDay}
										onClick={() =>
											handleUpdateAtmosphere({
												dynamicByTimeOfDay: !artSettings.dynamicByTimeOfDay,
											})
										}
										leftIcon={<Clock className="w-3.5 h-3.5 shrink-0" />}
										className={`max-md:px-2 max-md:text-xs w-full lg:w-auto ${
											artSettings.dynamicByTimeOfDay
												? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)]"
												: ""
										}`}
									>
										<span>
											Время суток: {artSettings.dynamicByTimeOfDay ? "Вкл" : "Выкл"}
										</span>
									</DenteButton>

									<DenteButton
										variant="secondary"
										size="sm"
										aria-pressed={artSettings.driftEnabled}
										onClick={() =>
											handleUpdateAtmosphere({
												driftEnabled: !artSettings.driftEnabled,
											})
										}
										leftIcon={<MoveHorizontal className="w-3.5 h-3.5 shrink-0" />}
										className={`max-md:px-2 max-md:text-xs w-full lg:w-auto ${
											artSettings.driftEnabled
												? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)]"
												: ""
										}`}
									>
										<span>
											Движение: {artSettings.driftEnabled ? "Вкл" : "Выкл"}
										</span>
									</DenteButton>
								</div>
							</div>
						)}
					</section>

					{/* Секция 2: 10 клинических палитр интерфейса */}
					<section aria-labelledby="themes-grid-title" className="space-y-3">
						<div>
							<h3 id="themes-grid-title" className="text-sm font-semibold text-[var(--ink)]">
								Цветовая палитра интерфейса
							</h3>
							<p className="text-xs text-[var(--ink-muted)] mt-0.5">
								10 медицинских палитр — фоны автоматически гармонируют с выбранной темой
							</p>
						</div>

						<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
							{DENTE_THEMES.map((theme: ThemeMetadata) => {
								const isSelected = currentTheme === theme.id;
								const Icon = THEME_ICONS[theme.id] || Sparkles;

								return (
									<DenteButton
										key={theme.id}
										variant="secondary"
										size="md"
										multiline
										aria-pressed={isSelected}
										onClick={() => handleSelectTheme(theme.id)}
										className={`flex-col items-stretch text-left p-3 sm:p-3.5 rounded-xl justify-between ${
											isSelected
												? "border border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--teal-surface)]"
												: "border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)]"
										}`}
									>
										{/* Шапка карточки */}
										<div className="flex items-center justify-between w-full mb-1.5 gap-2">
											<div className="flex items-center gap-2 min-w-0">
												<span
													className="w-3 h-3 rounded-full shrink-0 border border-[var(--line)]"
													style={{ backgroundColor: theme.primaryDot }}
													aria-hidden="true"
												/>
												<Icon
													size={15}
													className="shrink-0 opacity-85"
													style={{ color: isSelected ? "var(--primary-text)" : "var(--ink-2)" }}
													aria-hidden="true"
												/>
												<span className="font-semibold text-xs sm:text-sm leading-snug">
													{theme.name}
												</span>
											</div>

											<div className="flex items-center gap-1.5 shrink-0">
												<span className="text-[10px] px-1.5 py-0.5 rounded-md font-medium bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]">
													{theme.badge}
												</span>
												{isSelected && (
													<span className="w-4 h-4 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] shrink-0 flex items-center justify-center">
														<Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
													</span>
												)}
											</div>
										</div>

										{/* Описание */}
										<p className="text-[11px] sm:text-xs mb-2 flex-1 leading-relaxed text-[var(--ink-muted)] m-0 w-full text-left">
											{theme.description}
										</p>

										{/* Подвал карточки */}
										<div className="flex items-center justify-between w-full pt-1.5 border-t border-[var(--line)] text-[10.5px] text-[var(--ink-muted)]">
											<div className="flex items-center gap-1.5">
												<span className="font-mono opacity-75">Контраст:</span>
												<span className="font-semibold text-[var(--ink)]">
													{theme.wcagRatio}
												</span>
											</div>

											<div className="flex items-center gap-1.5">
												<span
													className="w-3.5 h-3.5 rounded border border-[var(--line)]"
													style={{ backgroundColor: theme.secondaryDot }}
													title="Фон"
												/>
												<span
													className="w-3.5 h-3.5 rounded border border-[var(--line)]"
													style={{ backgroundColor: theme.primaryDot }}
													title="Акцент"
												/>
											</div>
										</div>
									</DenteButton>
								);
							})}
						</div>
					</section>
			</div>
		</ResponsiveModalSurface>
	);
}
