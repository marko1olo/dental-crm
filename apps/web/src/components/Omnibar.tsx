import { clientLogger } from "../services/logging/clientLogger";
import { onClinicEvent } from "../lib/clinicEventBus";
import {
	useHotkeyScope,
	useRegisterHotkeys,
} from "../lib/hotkeys/HotkeyScopeRegistry";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../hooks/useOverlayEscapeStack";
import { matchSmartClinicQuery } from "../lib/search/smartClinicSearch";
import {
	Banknote,
	BarChart3,
	BookOpen,
	Calendar,
	Camera,
	CheckCircle2,
	FileText,
	FlaskConical,
	Keyboard,
	Layers,
	Megaphone,
	MessageSquare,
	Mic,
	MicOff,
	Moon,
	Package,
	ScanLine,
	Search,
	Settings,
	Sliders,
	Sparkles,
	Stethoscope,
	Sun,
	UserPlus,
	Users,
	X,
	Zap,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Patient } from "@dental/shared";
import { SETTINGS_SECTIONS, searchSettingsRegistry } from "@dental/shared/settings";
import { applyLowSpecOverrideToDom } from "../hooks/useHardwareSettings";
import { applyThemeToRoot, resolveTheme } from "../lib/themeClasses";
import { useThemeStore } from "../store/themeStore";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import { useWorkspaceProfile } from "../hooks/useWorkspaceProfile";
import { hasCapability, resolveClinicMode } from "../lib/clinicCapabilities";
import { getVisibleRailViews, viewsHiddenByFeatureFlags } from "../workspaceShellModules/sidebarNavigationData";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { useUnifiedDictation } from "../hooks/useUnifiedDictation";
import { searchPatientsQuick } from "./patients/patientSearchFuzzy";
import { DenteButton } from "./ui/DenteButton";
import { DenteInput } from "./ui/DenteInput";
import { WorkspaceActionsSlot } from "./workspaceActions/WorkspaceActions";
import { workspaceActionsLabels } from "./workspaceActions/workspaceActionsLabels";
import { useShallow } from "zustand/react/shallow";
import { emitClinicEvent } from "../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";

export function Omnibar() {
	const {
		isOmnibarOpen,
		setOmnibarOpen,
		setCurrentView,
		dashboard,
		setActivePatientId,
		selectedWorkspaceRole,
	} = useAppStore(useShallow((s) => ({ isOmnibarOpen: s.isOmnibarOpen, setOmnibarOpen: s.setOmnibarOpen, setCurrentView: s.setCurrentView, dashboard: s.dashboard, setActivePatientId: s.setActivePatientId, selectedWorkspaceRole: s.selectedWorkspaceRole })));
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveClinicMode = resolveClinicMode(dashboard?.clinicSettings?.profile?.mode) ?? clinicMode;
	const featureFlags = useWorkspaceProfile();
	const isDemo = isDemoShowcaseMode();
	const [query, setQuery] = useState("");
	const [selectedIndex, setSelectedIndex] = useState(0);
	const [remotePatients, setRemotePatients] = useState<Patient[]>([]);
	const inputRef = useRef<HTMLInputElement>(null);

	const {
		isRecording,
		toggleDictation,
		stopDictation,
	} = useUnifiedDictation({
		context: "general",
		onFullTranscript: (text) => {
			if (text && text.trim()) {
				setQuery(text.trim());
				setSelectedIndex(0);
			}
		},
		onInterim: (interim) => {
			if (interim && interim.trim()) {
				setQuery(interim.trim());
				setSelectedIndex(0);
			}
		},
	});

	useEffect(() => {
		const handleOpenHud = (detail: unknown) => {
			setOmnibarOpen(true);
			if (detail && typeof detail === "object" && "query" in detail && typeof detail.query === "string") {
				setQuery(detail.query);
			}
		};
		const unsubOmnibar = onClinicEvent("ui:open-omnibar", handleOpenHud);
		const unsubCommandHud = onClinicEvent("ui:open-command-hud", handleOpenHud);
		return () => {
			unsubOmnibar();
			unsubCommandHud();
		};
	}, [setOmnibarOpen]);

	useEffect(() => {
		const checkUrl = () => {
			if (typeof window !== "undefined") {
				const s = (window.location.search || "").toLowerCase();
				const h = (window.location.hash || "").toLowerCase();
				if (s.includes("omnibar") || h.includes("omnibar") || s.includes("spotlight") || h.includes("spotlight")) {
					setOmnibarOpen(true);
				}
			}
		};
		checkUrl();
		window.addEventListener("hashchange", checkUrl);
		window.addEventListener("popstate", checkUrl);
		return () => {
			window.removeEventListener("hashchange", checkUrl);
			window.removeEventListener("popstate", checkUrl);
		};
	}, [setOmnibarOpen]);

	useEffect(() => {
		const q = query.trim();
		if (q.length < 2) {
			setRemotePatients([]);
			return;
		}
		const abortController = new AbortController();
		const timer = setTimeout(async () => {
			try {
				const res = await fetch(`/api/patients?search=${encodeURIComponent(q)}&limit=15`, {
					signal: abortController.signal,
				});
				if (res.ok) {
					const json = await res.json();
					const payload = json?.data ?? json;
					const items = Array.isArray(payload) ? payload : (payload?.patients || payload?.items || []);
					setRemotePatients(items);
				}
			} catch (err) {
				if (err instanceof DOMException && err.name === "AbortError") {
					return;
				}
				clientLogger.warn("[Omnibar] Remote patient search failed:", err);
			}
		}, 150);
		return () => {
			clearTimeout(timer);
			abortController.abort();
		};
	}, [query]);

	const mergedPatients = useMemo<Patient[]>(() => {
		const local = dashboard?.patients ?? [];
		const map = new Map<string, Patient>();
		for (const p of local) {
			if (p?.id) map.set(p.id, p);
		}
		for (const p of remotePatients) {
			if (p?.id) {
				const existing = map.get(p.id);
				map.set(p.id, existing ? { ...existing, ...p } : p);
			}
		}
		return Array.from(map.values());
	}, [dashboard?.patients, remotePatients]);

	const commands = useMemo(() => {
		const hiddenByModules = viewsHiddenByFeatureFlags(featureFlags);
		const allowedViewSet = new Set(
			getVisibleRailViews(selectedWorkspaceRole, effectiveClinicMode).filter(
				(v) => !hiddenByModules.includes(v),
			),
		);
		const allowMarketingSection = hasCapability(effectiveClinicMode, "marketingSection");
		const isSoloMode = effectiveClinicMode === "solo_doctor";
		const isOneChairOrSolo = isSoloMode || effectiveClinicMode === "one_chair";
		const showShift = allowedViewSet.has("shift");
		const showLeads = allowedViewSet.has("leads") && allowMarketingSection && (featureFlags.hasLeadsKanban || isDemo);
		const showMarketing = allowedViewSet.has("marketing") && allowMarketingSection && (featureFlags.hasMarketingModule || isDemo);
		const showLab = allowedViewSet.has("lab") && (featureFlags.hasDentalLab || isDemo);
		const showInventory = allowedViewSet.has("inventory") && (featureFlags.hasInventoryModule || isDemo);
		const showAnalytics =
			allowedViewSet.has("analytics") &&
			(featureFlags.hasAnalyticsModule || isDemo || isOneChairOrSolo);
		const showScanner = allowedViewSet.has("scanner") && (featureFlags.hasCsoScanner || isDemo);
		const showClinicalTools = allowedViewSet.has("visit") || allowedViewSet.has("shift");
		const showImagingTools = allowedViewSet.has("imaging");

		const list = [
			...(allowedViewSet.has("shift") ? [{
				id: "nav-shift",
				title: "Смена",
				icon: <Calendar />,
				category: "Навигация",
				action: () => setCurrentView("shift"),
			}] : []),
			...(allowedViewSet.has("schedule") ? [{
				id: "nav-schedule",
				title: "Расписание",
				icon: <Calendar />,
				category: "Навигация",
				action: () => setCurrentView("schedule"),
			}] : []),
			...(allowedViewSet.has("patients") ? [{
				id: "nav-patients",
				title: "Пациенты",
				icon: <Users />,
				category: "Навигация",
				action: () => setCurrentView("patients"),
			}] : []),
			...(allowedViewSet.has("pipeline") ? [{
				id: "nav-pipeline",
				title: "Планы лечения (Воронка)",
				icon: <Layers />,
				category: "Навигация",
				action: () => setCurrentView("pipeline"),
			}] : []),
			...(allowedViewSet.has("imaging") ? [{
				id: "nav-imaging",
				title: "Снимки",
				icon: <Camera />,
				category: "Навигация",
				action: () => setCurrentView("imaging"),
			}] : []),
			...(allowedViewSet.has("visit") ? [{
				id: "nav-visit",
				title: "Прием",
				icon: <Stethoscope />,
				category: "Навигация",
				action: () => setCurrentView("visit"),
			}] : []),
			...(allowedViewSet.has("documents") ? [{
				id: "nav-documents",
				title: "Документы",
				icon: <FileText />,
				category: "Навигация",
				action: () => setCurrentView("documents"),
			}] : []),
			...(allowedViewSet.has("finance") ? [{
				id: "nav-finance",
				title: "Финансы",
				icon: <Banknote />,
				category: "Навигация",
				action: () => setCurrentView("finance"),
			}] : []),
			...(showAnalytics
				? [
						{
							id: "nav-analytics",
							title: "Аналитика",
							icon: <BarChart3 />,
							category: "Навигация",
							action: () => setCurrentView("analytics"),
						},
					]
				: []),
			...(allowedViewSet.has("communications") ? [{
				id: "nav-communications",
				title: "Связь",
				icon: <MessageSquare />,
				category: "Навигация",
				action: () => setCurrentView("communications"),
			}] : []),
			...(showInventory
				? [
						{
							id: "nav-inventory",
							title: "Склад",
							icon: <Package />,
							category: "Навигация",
							action: () => setCurrentView("inventory"),
						},
					]
				: []),
			...(showLab
				? [
						{
							id: "nav-lab",
							title: "Лаборатория (ЗТЛ)",
							icon: <FlaskConical />,
							category: "Навигация",
							action: () => setCurrentView("lab"),
						},
					]
				: []),
			...(showScanner
				? [
						{
							id: "nav-scanner",
							title: "Стерилизация",
							icon: <ScanLine />,
							category: "Навигация",
							action: () => setCurrentView("scanner"),
						},
					]
				: []),
			...(showLeads
				? [
						{
							id: "nav-leads",
							title: "Обращения (Лиды)",
							icon: <UserPlus />,
							category: "Навигация",
							action: () => setCurrentView("leads"),
						},
					]
				: []),
			...(showMarketing
				? [
						{
							id: "nav-marketing",
							title: "Маркетинг",
							icon: <Megaphone />,
							category: "Навигация",
							action: () => setCurrentView("marketing"),
						},
					]
				: []),
			...(allowedViewSet.has("settings") ? [{
				id: "nav-settings",
				title: "Настройки",
				icon: <Settings />,
				category: "Навигация",
				action: () => setCurrentView("settings"),
			}] : []),

			...(allowedViewSet.has("patients") ? [{
				id: "action-new-patient",
				title: "Создать карточку пациента",
				icon: <Users />,
				category: "Быстрые действия",
				action: () => {
					setCurrentView("patients");
				},
			}] : []),
			...(allowedViewSet.has("schedule") ? [
				{
					id: "action-new-appointment",
					title: "Новая запись на прием",
					icon: <Calendar />,
					category: "Быстрые действия",
					action: () => {
						setCurrentView("schedule");
					},
				},
				{
					id: "action-waitlist-quickfill",
					title: "Лист ожидания и быстрая запись (Автозаполнение)",
					icon: <Calendar />,
					category: "Быстрые действия",
					action: () => {
						setCurrentView("schedule");
					},
				},
			] : []),
			...(showShift
				? [
						{
							id: "action-start-shift",
							title: "Открыть смену",
							icon: <CheckCircle2 />,
							category: "Быстрые действия",
							action: () => {
								setCurrentView("shift");
							},
						},
					]
				: []),
			{
				id: "action-copilot",
				title: "Клинический ассистент",
				icon: <Sparkles className="text-[var(--teal)]" />,
				category: "Быстрые действия",
				action: () => {
					if (typeof window !== "undefined") {
						const copilotBridge: unknown = Reflect.get(window, "__denteCopilot");
						if (
							typeof copilotBridge === "object" &&
							copilotBridge !== null &&
							"open" in copilotBridge &&
							typeof copilotBridge.open === "function"
						) {
							copilotBridge.open();
						} else {
							emitClinicEvent("copilot:toggle");
						}
					}
				},
			},
			...(showClinicalTools ? [{
				id: "action-chairside-hud",
				title: "Подсказки ассистента у кресла",
				icon: <Sparkles className="text-[var(--teal)]" />,
				category: "Быстрые действия",
				action: () => {
					if (typeof window !== "undefined") {
						emitClinicEvent("copilot:toggle-chairside-hud");
					}
				},
			}] : []),
			...(showImagingTools ? [{
				id: "action-cbct-tuner",
				title: "Тюнер контраста и срезов КЛКТ (Ползунки W/L, Gamma, ОПТГ)",
				icon: <Sliders className="text-[var(--teal)]" />,
				category: "Быстрые действия",
				action: () => {
					if (typeof window !== "undefined") {
						useModalOrchestratorStore.getState().open({ kind: "cbct_direct" });
					}
				},
			}] : []),
			{
				id: "action-shortcuts-overlay",
				title: "Горячие клавиши (Шпаргалка ? / F1)",
				icon: <Keyboard className="text-[var(--teal)]" />,
				category: "Справка и обучение",
				action: () => {
					if (typeof window !== "undefined") {
						emitClinicEvent("ui:open-shortcuts");
					}
				},
			},
			...(showClinicalTools ? [{
				id: "action-clinical-help-drawer",
				title: "Клинические руководства (Шторка быстрых правил)",
				icon: <BookOpen className="text-[var(--teal)]" />,
				category: "Справка и обучение",
				action: () => {
					if (typeof window !== "undefined") {
						emitClinicEvent("ui:open-help");
					}
				},
			}] : []),
			{
				id: "settings-quick-theme-dark",
				title: "Переключить тему на тёмную",
				keywords: "темная ночной режим тема оформление",
				icon: <Moon />,
				category: "Настройки",
				action: () => {
					useThemeStore.getState().setThemeMode("dark");
					if (typeof document !== "undefined") {
						const state = useThemeStore.getState();
						applyThemeToRoot(
							document.documentElement,
							resolveTheme("dark", true, {
								isAccessibilityMode: state.isAccessibilityMode,
								a11yFontSize: state.a11yFontSize,
							}),
						);
					}
				},
			},
			{
				id: "settings-quick-theme-light",
				title: "Переключить тему на светлую",
				keywords: "светлая дневная тема оформление",
				icon: <Sun />,
				category: "Настройки",
				action: () => {
					useThemeStore.getState().setThemeMode("light");
					if (typeof document !== "undefined") {
						const state = useThemeStore.getState();
						applyThemeToRoot(
							document.documentElement,
							resolveTheme("light", false, {
								isAccessibilityMode: state.isAccessibilityMode,
								a11yFontSize: state.a11yFontSize,
							}),
						);
					}
				},
			},
			{
				id: "settings-quick-lowspec-on",
				title: "Включить режим слабого компьютера",
				keywords: "тормозит лаги размытие блюр производительность ускорить",
				icon: <Zap />,
				category: "Настройки",
				action: () => {
					applyLowSpecOverrideToDom("force_low_spec");
				},
			},
			{
				id: "settings-quick-lowspec-auto",
				title: "Автоматический режим графики",
				keywords: "тормозит производительность графика восстановить",
				icon: <Zap />,
				category: "Настройки",
				action: () => {
					applyLowSpecOverrideToDom("auto");
				},
			},
		];
		return list;
	}, [
		clinicMode,
		effectiveClinicMode,
		selectedWorkspaceRole,
		featureFlags,
		isDemo,
		setCurrentView,
	]);

	const patientResults = useMemo(() => {
		const allowedByRole = getVisibleRailViews(selectedWorkspaceRole, effectiveClinicMode);
		if (!allowedByRole.includes("patients")) return [];
		const q = query.trim();
		if (q.length < 2 || mergedPatients.length === 0) {
			return [];
		}
		return searchPatientsQuick(mergedPatients, q, 10).map((res) => {
			const rawCardNum = Reflect.get(res.patient, "cardNumber");
			const rawChartNum = Reflect.get(res.patient, "chartNumber");
			const rawMedCardNum = Reflect.get(res.patient, "medicalCardNumber");
			const cardNum =
				(typeof rawCardNum === "string" ? rawCardNum : null) ||
				(typeof rawChartNum === "string" ? rawChartNum : null) ||
				(typeof rawMedCardNum === "string" ? rawMedCardNum : null);
			return {
				id: `patient-${res.patient.id}`,
				title: `${res.patient.fullName || "Пациент"}${res.patient.phone ? ` (${res.patient.phone})` : ""}${cardNum ? ` [Карта: ${cardNum}]` : ""}`,
				icon: <Users className="text-[var(--teal)]" />,
				category: "Пациенты (Медицинская карта)",
				action: () => {
					if (setActivePatientId && res.patient.id) {
						setActivePatientId(res.patient.id);
					}
					setCurrentView("patients");
					if (typeof window !== "undefined" && res.patient.id) {
						window.location.hash = `/patients/${res.patient.id}`;
					}
				},
			};
		});
	}, [query, mergedPatients, selectedWorkspaceRole, effectiveClinicMode, setActivePatientId, setCurrentView]);

	const settingsResults = useMemo(() => {
		const allowedByRole = getVisibleRailViews(selectedWorkspaceRole, effectiveClinicMode);
		if (!allowedByRole.includes("settings")) return [];
		const q = query.trim();
		if (q.length < 2) {
			return [];
		}
		const matches = searchSettingsRegistry({
			query: q,
			role: selectedWorkspaceRole,
			clinicMode: effectiveClinicMode ?? undefined,
			isSoloDoctor: effectiveClinicMode === "solo_doctor",
			limit: 8,
		});
		return matches.map((res) => {
			const sectionTitle =
				SETTINGS_SECTIONS.find((s) => s.id === res.definition.section)?.titleRu ??
				"Настройки";
			return {
				id: `setting-${res.definition.key}`,
				title: `${res.definition.titleRu} (${sectionTitle})`,
				icon: <Settings />,
				category: "Настройки",
				action: () => {
					setCurrentView("settings");
					if (typeof window !== "undefined") {
						window.location.hash = `settings/${res.definition.section}?focus=${encodeURIComponent(res.definition.key)}`;
					}
				},
			};
		});
	}, [query, selectedWorkspaceRole, effectiveClinicMode, setCurrentView]);

	const filteredCommands = useMemo(() => {
		const q = (query ?? "").trim();
		const matchedCommands = q
			? (commands ?? []).filter((cmd) => {
					const kwNorm =
						"keywords" in cmd && typeof cmd.keywords === "string"
							? cmd.keywords
							: "";
					return matchSmartClinicQuery(
						[cmd?.title, cmd?.category, kwNorm],
						q,
					).matched;
			  })
			: (commands ?? []);
		return [...patientResults, ...settingsResults, ...matchedCommands];
	}, [commands, query, patientResults, settingsResults]);

	useHotkeyScope("omnibar", isOmnibarOpen, "omnibar-palette");

	useOverlayEscapeStack({
		id: "global-omnibar",
		isOpen: isOmnibarOpen,
		priority: OVERLAY_PRIORITY.OMNIBAR,
		onClose: () => setOmnibarOpen(false),
	});

	useRegisterHotkeys(
		[
			{
				id: "omnibar-down",
				combo: "arrowdown",
				scope: "omnibar",
				allowInInputs: true,
				handler: () => {
					setSelectedIndex((prev) =>
						prev < (filteredCommands ?? []).length - 1 ? prev + 1 : prev,
					);
				},
			},
			{
				id: "omnibar-up",
				combo: "arrowup",
				scope: "omnibar",
				allowInInputs: true,
				handler: () => {
					setSelectedIndex((prev) => (prev > 0 ? prev - 1 : 0));
				},
			},
			{
				id: "omnibar-enter",
				combo: "enter",
				scope: "omnibar",
				allowInInputs: true,
				handler: () => {
					if (filteredCommands?.[selectedIndex]) {
						filteredCommands[selectedIndex].action();
						setOmnibarOpen(false);
					}
				},
			},
		],
		isOmnibarOpen,
	);

	useEffect(() => {
		if (!isOmnibarOpen) {
			if (isRecording) {
				void stopDictation();
			}
			setQuery("");
			setSelectedIndex(0);
			return;
		}
		const timer = setTimeout(() => inputRef.current?.focus(), 50);
		return () => clearTimeout(timer);
	}, [isOmnibarOpen]);


	/* Кнопка поиска живёт в слоте `search` группы действий рабочей области, в
     обычном потоке страницы, и НИЧЕГО не перекрывает. Раньше она портировалась
     в body своим `position: fixed` островом с z-index 9998; затем — в плавающий
     док, который пытался «уступать» контенту под собой и по геометрии не мог:
     именно эта кнопка была замерена сидящей на `<label>Email</label>` формы
     пациента при 1600x1100 (доля перекрытия 0.443 < порога 0.5, подъёма нет),
     и `document.elementFromPoint` в центре подписи возвращал её, а не поле.
     Обоснование и удаление механизма —
     `workspaceActions/workspaceActionsPlacement.ts`.

     Портал в body для раскрытого окна поиска обязателен и остаётся.
     Omnibar монтируется внутри <section class="workspace">, у которой задан
     backdrop-filter. ИСТОЧНИК, чтобы это больше не искали: `premium.css:147`
     перечисляет `.workspace` первым селектором правила, объявляющего на
     `premium.css:172` `backdrop-filter: var(--glass-blur) saturate(180%)`, где
     `--glass-blur: blur(12px)` (`premium.css:14/60/106` — по одному объявлению
     на тему). Браузер приводит это к `blur(12px) saturate(1.8)`, поэтому поиск
     по литералу «saturate(1.8)» в styles/*.css НИЧЕГО НЕ НАХОДИТ, хотя свойство
     реально применено. Проверено на живой странице: вычисленный
     `backdrop-filter` у `section.workspace` равен `blur(12px) saturate(1.8)` на
     390x844, 840x900 и 1600x1100 (`scratch/probe-corner-reserve.mjs`).
     Ненулевой backdrop-filter создаёт контейнерный блок для потомков с
     position: fixed, поэтому `fixed inset-0` растягивался по секции, а не по
     экрану.
     Замерено, scratch/probe-fixed-containing-block.mjs:
       окно 1600x1100 — секция ровно 1100 высотой, попадание в угол было
         правильным ПО СОВПАДЕНИЮ;
       окно 390x844 — секция 1637 высотой, элемент оказывался на y=1532,
         то есть ниже окна.
     Раскрытое окно поиска — модальный слой, а не сегмент группы действий,
     поэтому оно не переезжает в неё: у группы слой ниже модальных окон по
     шкале main.css. */
	return (
		<>
			{/* Кнопка не снимается с экрана, когда окно поиска открыто, и не
          выезжает анимацией. Она сегмент группы: исчезающий сегмент дёргал бы
          всю строку топбара, а выезд снизу был жестом плавающего угла, которого
          больше нет. Состояние читается с самой кнопки — `aria-expanded`
          подсвечивает её, пока окно открыто. */}
			<WorkspaceActionsSlot slot="search">
				<DenteButton
					variant="secondary"
					size="sm"
					className="dnt-actions__control"
					onClick={() => {
						if (typeof window !== "undefined") {
							emitClinicEvent("ui:open-command-hud");
						}
					}}
					aria-expanded={isOmnibarOpen}
					title={workspaceActionsLabels.search.title}
					data-tour="reception-search"
					leftIcon={<Search className="dnt-actions__control-icon" aria-hidden="true" />}
				>
					<span className="dnt-actions__control-text">
						<span className="dnt-actions__control-label">
							{workspaceActionsLabels.search.label}
						</span>
						<span className="dnt-actions__control-hint">
							{workspaceActionsLabels.search.hint}
						</span>
					</span>
				</DenteButton>
			</WorkspaceActionsSlot>
			{typeof document !== "undefined" &&
				isOmnibarOpen &&
				createPortal(
					<div className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh] px-4 pointer-events-auto">
						{/* Backdrop */}
						<div
							className="dente-backdrop-enter absolute inset-0 bg-neutral-900/40 backdrop-blur-sm"
							onClick={() => setOmnibarOpen(false)}
						/>

						{/* Omnibar Dialog */}
						<div
							role="dialog"
							aria-modal="true"
							aria-label="Быстрый поиск и команды"
							data-testid="omnibar-dialog"
							className="dente-dialog-enter relative w-full max-w-2xl bg-[var(--paper)] shadow-2xl rounded-2xl overflow-hidden border border-[var(--line)] flex flex-col text-[var(--ink)]"
							style={{ maxHeight: "60vh" }}
						>
								{/* Header/Input with clean Omnibar search styling and Voice Dictation */}
								<div className="omnibar-search-wrap omnibar-header rounded-t-2xl overflow-hidden border-b border-[var(--line)] relative flex items-center">
									<Search className="w-[18px] h-[18px] absolute left-4 pointer-events-none omnibar-icon-search text-[var(--muted)] shrink-0" aria-hidden="true" />
									<DenteInput
										ref={inputRef}
										type="text"
										containerClassName="min-w-0 flex-1"
										className="omnibar-search-input omnibar-input w-full h-14 min-h-[56px] max-h-[56px] pl-11 sm:pl-12 pr-28 bg-transparent border-0 outline-none shadow-none ring-0 focus:outline-none focus:ring-0 focus:shadow-none focus-visible:outline-none focus-visible:shadow-none rounded-none text-sm sm:text-base text-[var(--ink)] placeholder:text-[var(--muted)]"
										placeholder={isRecording ? "Слушаю вас..." : "Поиск разделов и действий..."}
										value={query}
										id="omnibar-input"
										data-tour="global-search-input"
										onChange={(e) => {
											setQuery(e.target.value);
											setSelectedIndex(0);
										}}
									/>
									<div className="absolute right-2 sm:right-3 flex items-center gap-1.5 z-10">
										<DenteButton
											variant={isRecording ? "destructive-ghost" : "secondary"}
											size="sm"
											onClick={async () => {
												try {
													await toggleDictation();
												} catch (err) {
													clientLogger.warn("[Omnibar] Dictation toggle error:", err);
												}
											}}
											className={`w-11 h-11 min-h-[44px] min-w-[44px] sm:w-9 sm:h-9 sm:min-h-[36px] sm:min-w-[36px] rounded-xl sm:rounded-lg transition-all ${isRecording ? "animate-pulse" : ""}`}
											title={isRecording ? "Остановить запись" : "Голосовой поиск (Диктовка)"}
											aria-label={isRecording ? "Остановить запись" : "Голосовой поиск"}
											data-testid="omnibar-voice-dictation-btn"
										>
											{isRecording ? (
												<span className="relative flex items-center justify-center">
													<span className="absolute w-2 h-2 rounded-full bg-rose-500 animate-ping" />
													<MicOff className="w-4 h-4 relative" />
												</span>
											) : (
												<Mic className="w-4 h-4" />
											)}
										</DenteButton>
										<DenteButton
											variant="ghost"
											size="sm"
											onClick={() => {
												if (isRecording) {
													void stopDictation();
												}
												setOmnibarOpen(false);
											}}
											className="w-11 h-11 min-h-[44px] min-w-[44px] sm:w-9 sm:h-9 sm:min-h-[36px] sm:min-w-[36px] rounded-xl sm:rounded-lg"
											aria-label="Закрыть омнибар"
										>
											<X className="w-5 h-5" />
										</DenteButton>
									</div>
								</div>

								{/* Results */}
								<div
									className="overflow-y-auto p-2"
									style={{ maxHeight: "calc(60vh - 56px)" }}
								>
									{(filteredCommands ?? []).length === 0 ? (
										<div className="p-8 text-center text-[var(--muted)]">
											Ничего не найдено
										</div>
									) : (
										<div className="flex flex-col gap-1">
											{(filteredCommands ?? []).map((cmd, idx) => {
												// Quick check if category changed to add a header
												const showCategory =
													idx === 0 ||
													filteredCommands[idx - 1]?.category !== cmd?.category;
												return (
													<React.Fragment key={cmd.id}>
														{showCategory && (
															<div className="px-3 pt-3 pb-1 text-xs font-semibold text-[var(--muted)] tracking-wider">
																{cmd.category}
															</div>
														)}
														<DenteButton
															variant="ghost"
															size="md"
															multiline
															fullWidth
															className={`justify-start text-left px-3 py-2.5 min-h-[44px] rounded-xl border-0 font-normal transition-colors ${
																idx === selectedIndex
																	? "bg-[var(--paper-soft)] text-[var(--ink)] ring-1 ring-[var(--primary)]/30"
																	: "bg-transparent text-[var(--ink)] hover:bg-[var(--paper-soft)]"
															}`}
															onClick={() => {
																cmd.action();
																setOmnibarOpen(false);
															}}
															onMouseEnter={() => setSelectedIndex(idx)}
														>
															<span className="flex items-center gap-3 w-full min-w-0">
																<span
																	className={`flex items-center justify-center w-8 h-8 rounded-lg shrink-0 ${idx === selectedIndex ? "bg-[var(--primary)] text-white" : "bg-[var(--paper-soft)] text-[var(--muted)]"}`}
																>
																	{React.isValidElement<{ size?: number }>(cmd.icon)
																		? React.cloneElement(cmd.icon, { size: 16 })
																		: cmd.icon}
																</span>
																<span className="font-medium text-sm text-left truncate min-w-0 flex-1">{cmd.title}</span>

																{idx === selectedIndex && (
																	<span className="hidden sm:inline ml-auto text-xs text-[var(--primary)] font-medium shrink-0">
																		↵ Выбрать
																	</span>
																)}
															</span>
														</DenteButton>
													</React.Fragment>
												);
											})}
										</div>
									)}
								</div>

								{/* Footer (desktop keyboard hints only) */}
								<div className="hidden sm:flex bg-[var(--paper-soft)] px-4 py-2 border-t border-[var(--line)] items-center justify-between text-xs text-[var(--muted)]">
									<div className="flex items-center gap-4">
										<span className="flex items-center gap-1">
											<kbd className="font-sans px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-[10px] font-semibold text-[var(--ink)] shadow-sm">
												↑
											</kbd>
											<kbd className="font-sans px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-[10px] font-semibold text-[var(--ink)] shadow-sm">
												↓
											</kbd>
											<span>навигация</span>
										</span>
										<span className="flex items-center gap-1">
											<kbd className="font-sans px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-[10px] font-semibold text-[var(--ink)] shadow-sm">
												↵
											</kbd>
											<span>выбрать</span>
										</span>
									</div>
									<div className="flex items-center gap-1">
										<span>DENTE OS</span>
									</div>
								</div>
							</div>
						</div>,
					document.body,
				)}
		</>
	);
}
