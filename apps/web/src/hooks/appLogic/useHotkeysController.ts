import { emitClinicEvent } from "../../lib/clinicEventBus";
import {
	hotkeyScopeRegistry,
	useRegisterHotkeys,
} from "../../lib/hotkeys/HotkeyScopeRegistry";
import { useClinicalDialogsStore } from "../../store/useClinicalDialogsStore";
import type { AppView } from "../../utils/routeUtils";

interface UseHotkeysControllerProps {
	setCurrentView: (view: AppView) => void;
	setQuery?: (q: string) => void;
	closeModals?: () => void;
}

export function useHotkeysController({
	setCurrentView,
	closeModals,
}: UseHotkeysControllerProps) {
	useRegisterHotkeys([
		{
			id: "global-escape-fallback",
			combo: "escape",
			scope: "view",
			priority: -20,
			allowInInputs: true,
			preventDefault: false,
			stopPropagation: false,
			handler: () => {
				if (
					hotkeyScopeRegistry.isScopeActive("omnibar") ||
					hotkeyScopeRegistry.isScopeActive("modal")
				) {
					return false;
				}
				if (useClinicalDialogsStore.getState().popTopOverlay()) {
					return true;
				}
				if (closeModals) {
					closeModals();
					return true;
				}
				return false;
			},
		},
		{
			id: "global-f1-shortcuts",
			combo: "f1",
			scope: "global",
			allowInInputs: true,
			title: "Шпаргалка горячих клавиш",
			description: "Открыть список всех горячих клавиш клиники (F1 или Shift+?).",
			category: "global",
			context: "Везде",
			displayKeys: ["F1"],
			handler: () => {
				emitClinicEvent("ui:open-shortcuts");
			},
		},
		{
			id: "nav-f2-schedule",
			combo: "f2",
			scope: "view",
			title: "Перейти в Расписание",
			description: "Открыть сетку и ленту приёмов на день.",
			category: "navigation",
			context: "Навигация",
			displayKeys: ["F2"],
			handler: () => setCurrentView("schedule"),
		},
		{
			id: "nav-f3-patients",
			combo: "f3",
			scope: "view",
			title: "Перейти в Пациенты",
			description: "Открыть картотеку пациентов клиники.",
			category: "navigation",
			context: "Навигация",
			displayKeys: ["F3"],
			handler: () => setCurrentView("patients"),
		},
		{
			id: "nav-f4-visit",
			combo: "f4",
			scope: "view",
			title: "Перейти в Приём врача",
			description: "Открыть клинический приём и зубную формулу.",
			category: "navigation",
			context: "Навигация",
			displayKeys: ["F4"],
			handler: () => setCurrentView("visit"),
		},
		{
			id: "nav-alt-f5-finance",
			combo: "alt+f5",
			scope: "view",
			title: "Перейти в Кассу и финансы",
			description: "Открыть кассу, счета и смену (Alt+F5).",
			category: "cashier",
			context: "Навигация",
			displayKeys: ["Alt", "F5"],
			handler: () => setCurrentView("finance"),
		},
	]);
}
