import { showToast } from "../../../GlobalToast";
import { useRegisterHotkeys } from "../../../../lib/hotkeys/HotkeyScopeRegistry";

export function useEmkToolbarKeyboardShortcuts(
	canUndo: boolean,
	canRedo: boolean,
	handleUndo: () => boolean,
	handleRedo: () => boolean,
) {
	useRegisterHotkeys([
		{
			id: "emk-undo",
			combo: "mod+z",
			scope: "view",
			title: "Отменить действие в карте",
			category: "visit",
			context: "Медкарта приёма",
			displayKeys: ["Ctrl", "Z"],
			handler: () => {
				if (!canUndo) return false;
				const ok = handleUndo();
				if (ok) showToast("Действие отменено", "info", 2000);
				return ok;
			},
		},
		{
			id: "emk-redo-shift-z",
			combo: "mod+shift+z",
			scope: "view",
			title: "Вернуть действие в карте",
			category: "visit",
			context: "Медкарта приёма",
			displayKeys: ["Ctrl", "Shift", "Z"],
			handler: () => {
				if (!canRedo) return false;
				const ok = handleRedo();
				if (ok) showToast("Действие возвращено", "info", 2000);
				return ok;
			},
		},
		{
			id: "emk-redo-y",
			combo: "mod+y",
			scope: "view",
			handler: () => {
				if (!canRedo) return false;
				const ok = handleRedo();
				if (ok) showToast("Действие возвращено", "info", 2000);
				return ok;
			},
		},
	]);
}
