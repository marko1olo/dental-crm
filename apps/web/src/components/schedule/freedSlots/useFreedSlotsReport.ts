import { useCallback, useEffect, useRef, useState } from "react";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { HttpResponseError, isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { fetchFreedSlotsReportRaw } from "../../../services/scheduleApi";
import { type FreedSlotsReport, DEMO_SHOWCASE_FREED_REPORT } from "./types";

function isFreedSlotsReport(value: unknown): value is FreedSlotsReport {
	return (
		isPlainRecord(value) &&
		Array.isArray(value.slots) &&
		typeof value.horizonDays === "number" &&
		typeof value.note === "string"
	);
}

function loadFailureText(status: number, serverMessage: string | null): string {
	if (serverMessage && /[а-яё]/i.test(serverMessage)) return serverMessage;
	if (status === 401 || status === 403)
		return "Нет прав смотреть освободившиеся окна: доступ закрыт или истёк вход в программу.";
	if (status === 404) return "Раздел освободившихся окон не отвечает.";
	if (status >= 500) return "Сбой на сервере клиники: список окон не собран.";
	return `Программа не смогла получить список окон (ответ ${status}).`;
}

export function useFreedSlotsReport() {
	const appLogic = useAppLogicContext();
	const authRef = useRef(appLogic?.auth);
	authRef.current = appLogic?.auth;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const loadAbortRef = useRef<AbortController | null>(null);
	const [report, setReport] = useState<FreedSlotsReport | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);

	const load = useCallback(async () => {
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		setError(null);
		setLoading(true);
		try {
			const currentAuth = authRef.current;
			const rawPayload = await fetchFreedSlotsReportRaw({
				headers: currentAuth ? currentAuth.denteClinicalReadHeaders() : undefined,
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			const parsedPayload = unwrapApiEnvelope(rawPayload);
			if (!isFreedSlotsReport(parsedPayload)) {
				if (isDemoShowcaseMode()) {
					setReport(DEMO_SHOWCASE_FREED_REPORT);
					setError(null);
					return;
				}
				setReport(null);
				setError("Сервер ответил, но списка окон в ответе нет.");
				return;
			}
			if (parsedPayload.slots.length === 0 && isDemoShowcaseMode()) {
				setReport(DEMO_SHOWCASE_FREED_REPORT);
				return;
			}
			setReport(parsedPayload);
		} catch (err: unknown) {
			if (
				controller.signal.aborted ||
				(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
			) {
				return;
			}
			if (isDemoShowcaseMode()) {
				setReport(DEMO_SHOWCASE_FREED_REPORT);
				setError(null);
				return;
			}
			setReport(null);
			if (err instanceof HttpResponseError) {
				setError(loadFailureText(err.status, err.message));
			} else {
				setError("Сервер клиники не ответил. Проверьте, что программа клиники запущена и есть сеть.");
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

	return { report, error, loading, reload: load };
}
