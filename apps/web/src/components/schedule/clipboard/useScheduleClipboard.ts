import {
	extractWallTimePartsInTimeZone,
	resolveValidIanaTimeZone,
	shiftCalendarDay,
} from "@dental/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { fromDateTimeLocalValue } from "../../../utils/dateTimeUtils";
import { showToast } from "../../GlobalToast";
import {
	deleteClipboardItem,
	fetchClipboardItems,
	pasteClipboardItem,
} from "./clipboardApi";
import type { ClipboardItem } from "./clipboardTypes";

function defaultPasteLocalValue(clinicTimezone: string): string {
	const parts = extractWallTimePartsInTimeZone(new Date(), clinicTimezone);
	if (!parts) return "";
	const nextHour = parts.hours + 1;
	const dateKey = nextHour >= 24 ? shiftCalendarDay(parts.dateKey, 1) : parts.dateKey;
	const normalizedHour = String(nextHour % 24).padStart(2, "0");
	return `${dateKey}T${normalizedHour}:00`;
}

export function useScheduleClipboard(
	onPasted?: (dashboard: unknown) => void,
	reloadToken?: number,
) {
	const appLogic = useOptionalAppLogicContext();
	const authRef = useRef(appLogic?.auth);
	authRef.current = appLogic?.auth;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const loadAbortRef = useRef<AbortController | null>(null);
	const clinicTimezone = resolveValidIanaTimeZone(
		appLogic?.dashboard?.clinicSettings?.profile?.timezone,
		"Europe/Moscow",
	);

	const [items, setItems] = useState<ClipboardItem[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [pasteStartsAt, setPasteStartsAt] = useState(() =>
		defaultPasteLocalValue(clinicTimezone),
	);
	const [busyId, setBusyId] = useState<string | null>(null);

	const load = useCallback(async () => {
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		setError(null);
		setLoading(true);
		try {
			const currentAuth = authRef.current;
			const res = await fetchClipboardItems(
				currentAuth ? currentAuth.denteClinicalReadHeaders() : {},
				controller.signal,
			);
			if (res.aborted || controller.signal.aborted) return;
			if (res.error) {
				setItems([]);
				setError(res.error);
			} else if (res.items) {
				setItems(res.items);
			}
		} finally {
			if (loadAbortRef.current === controller) {
				loadAbortRef.current = null;
				setLoading(false);
			}
		}
	}, [orgId, staffToken, clinicToken]);

	useEffect(() => {
		void load();
		return () => {
			loadAbortRef.current?.abort();
		};
	}, [load]);

	const prevReloadTokenRef = useRef(reloadToken);
	useEffect(() => {
		if (reloadToken === undefined || reloadToken === prevReloadTokenRef.current) return;
		prevReloadTokenRef.current = reloadToken;
		void load();
	}, [reloadToken, load]);

	const clearItem = async (item: ClipboardItem) => {
		if (busyId) return;
		setBusyId(item.id);
		try {
			const res = await deleteClipboardItem(item.id);
			if (!res.ok) {
				if (res.error) showToast(res.error, "error");
				return;
			}
			setItems((prev) => prev.filter((row) => row.id !== item.id));
			showToast(`«${item.patientName}» убран из буфера`, "success");
		} finally {
			setBusyId(null);
		}
	};

	const pasteItem = async (item: ClipboardItem) => {
		const resolvedIso = pasteStartsAt.trim()
			? fromDateTimeLocalValue(pasteStartsAt, clinicTimezone)
			: "";
		const startsAtMs = resolvedIso ? Date.parse(resolvedIso) : Number.NaN;
		if (!resolvedIso || Number.isNaN(startsAtMs)) {
			showToast("Укажите дату и время начала приёма для вставки.", "error");
			return;
		}
		const startsAtIso = new Date(startsAtMs).toISOString();
		if (busyId) return;
		setBusyId(item.id);
		try {
			const res = await pasteClipboardItem(item.id, startsAtIso);
			if (!res.ok) {
				if (res.error) showToast(res.error, "error");
				return;
			}
			setItems((prev) => prev.filter((row) => row.id !== item.id));
			showToast(
				`Приём «${item.patientName}» вставлен на выбранное время`,
				"success",
			);
			if (res.dashboard && onPasted) onPasted(res.dashboard);
		} finally {
			setBusyId(null);
		}
	};

	return {
		items,
		error,
		loading,
		pasteStartsAt,
		setPasteStartsAt,
		busyId,
		load,
		clearItem,
		pasteItem,
	};
}
