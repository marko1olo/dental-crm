import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	operatorReadableErrorDetail,
	operatorReadableErrorDetailFromUnknown,
} from "../../../AppHelpers";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { getErrorStatus, isPlainRecord } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import {
	createPatientConsentShareLinkApi,
	fetchCommunicationConsentsRawApi,
	saveCommunicationConsentsRawApi,
} from "../../../services/patientsApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { CHANNELS, SCOPES, cellKey, type Channel, type ConsentMatrix, type ConsentState, type Scope } from "./types";
import { buildMatrix, jsonObjectOrNull, parseConsentRows } from "./consentsApi";

export function useCommunicationConsents(patientId?: string | null) {
	const appLogic = useOptionalAppLogicContext();
	const auth = appLogic?.auth;
	const authRef = useRef(auth);
	authRef.current = auth;
	const orgId = appLogic?.dashboard?.clinicSettings?.profile?.organizationId ?? "";
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();

	const [loading, setLoading] = useState(false);
	const [saving, setSaving] = useState(false);
	const [creatingShareLink, setCreatingShareLink] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [matrix, setMatrix] = useState<ConsentMatrix>({});
	const [baseline, setBaseline] = useState<ConsentMatrix>({});
	const [loaded, setLoaded] = useState(false);
	const requestSeqRef = useRef(0);
	const abortControllerRef = useRef<AbortController | null>(null);
	const loadedPatientIdRef = useRef<string | null>(null);

	const dirty = useMemo(() => {
		const keys = new Set([...Object.keys(matrix), ...Object.keys(baseline)]);
		for (const k of keys) {
			if ((matrix[k] ?? "revoked") !== (baseline[k] ?? "revoked")) return true;
		}
		return false;
	}, [matrix, baseline]);

	const load = useCallback(async (signalOverride?: AbortSignal) => {
		const seq = ++requestSeqRef.current;
		if (!signalOverride) {
			abortControllerRef.current?.abort();
			abortControllerRef.current = new AbortController();
		}
		const signal = signalOverride ?? abortControllerRef.current?.signal;
		const pid = (patientId ?? "").trim();
		if (!pid) { loadedPatientIdRef.current = null; setMatrix({}); setBaseline({}); setLoaded(false); setError(null); setLoading(false); return; }
		setLoading(true); setError(null);
		try {
			const currentAuth = authRef.current;
			const headers =
				currentAuth && typeof currentAuth.denteClinicalReadHeaders === "function"
					? currentAuth.denteClinicalReadHeaders()
					: undefined;
			const res = await fetchCommunicationConsentsRawApi(pid, {
				...(headers ? { headers } : {}),
				...(signal ? { signal } : {}),
			});
			if (seq !== requestSeqRef.current || signal?.aborted) return;
			const raw = res.rawText;
			const json = jsonObjectOrNull(raw);
			if (!res.ok) {
				logger.error(`[comm-consents] GET ${res.status} ${raw.slice(0, 300)}`);
				const detail = operatorReadableErrorDetail(typeof json?.message === "string" ? json.message : null);
				loadedPatientIdRef.current = null;
				setError(detail ?? (res.status === 404 ? "Пациент не найден — обновите карточку." : actionFailureToast("Согласия на связь не загружены", res.status)));
				setLoaded(false); return;
			}
			const rawDefaults = json ? Reflect.get(json, "defaults") : undefined;
			const defaultsRaw = isPlainRecord(rawDefaults) ? rawDefaults : null;
			const defaults = {
				service: defaultsRaw?.service === "revoked" ? ("revoked" as const) : ("granted" as const),
				marketing: defaultsRaw?.marketing === "granted" ? ("granted" as const) : ("revoked" as const),
			};
			const next = buildMatrix(parseConsentRows(json?.consents), defaults);
			loadedPatientIdRef.current = pid;
			setMatrix(next); setBaseline({ ...next }); setLoaded(true);
		} catch (e) {
			if (
				seq !== requestSeqRef.current ||
				signal?.aborted ||
				(typeof e === "object" && e !== null && "name" in e && e.name === "AbortError")
			) {
				return;
			}
			const errStatus = getErrorStatus(e);
			const detail = operatorReadableErrorDetailFromUnknown(e);
			const msg = detail ?? actionFailureToast("Согласия на связь не загружены", errStatus);
			showToast(msg, "error");
			logger.error("[comm-consents] load failed", e);
			setError(msg); setLoaded(false);
		} finally {
			if (seq === requestSeqRef.current && !signal?.aborted) {
				setLoading(false);
			}
		}
	}, [patientId, orgId, staffToken, clinicToken]);

	useEffect(() => {
		loadedPatientIdRef.current = null;
		setMatrix({});
		setBaseline({});
		setLoaded(false);
		setError(null);
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		void load(controller.signal);
		return () => {
			controller.abort();
			requestSeqRef.current += 1;
			loadedPatientIdRef.current = null;
		};
	}, [load, patientId]);

	const toggle = useCallback((channel: Channel, scope: Scope) => {
		const k = cellKey(channel, scope);
		setMatrix((prev) => ({ ...prev, [k]: (prev[k] ?? "revoked") === "granted" ? "revoked" : "granted" }));
	}, []);

	const save = useCallback(async () => {
		const pid = (patientId ?? "").trim();
		if (!pid) { showToast("Сначала выберите пациента.", "error", 8000); return; }
		if (!loaded || loadedPatientIdRef.current !== pid) { showToast("Согласия загружаются, подождите завершения загрузки.", "info", 3000); return; }
		const entries: Array<{ channel: Channel; scope: Scope; state: ConsentState; source: string }> = [];
		for (const ch of CHANNELS) {
			for (const sc of SCOPES) {
				const state = matrix[cellKey(ch.value, sc.value)] ?? "revoked";
				const base = baseline[cellKey(ch.value, sc.value)] ?? "revoked";
				if (state !== base || state === "granted" || sc.value === "marketing") {
					entries.push({ channel: ch.value, scope: sc.value, state, source: "staff" });
				}
			}
		}
		if (entries.length === 0) {
			for (const ch of CHANNELS) for (const sc of SCOPES) {
				entries.push({ channel: ch.value, scope: sc.value, state: matrix[cellKey(ch.value, sc.value)] ?? "revoked", source: "staff" });
			}
		}
		setSaving(true); setError(null);
		try {
			const currentAuth = authRef.current;
			const headers =
				currentAuth && typeof currentAuth.denteClinicalMutationHeaders === "function"
					? currentAuth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
					: undefined;
			const res = await saveCommunicationConsentsRawApi(pid, entries, { headers });
			const raw = res.rawText;
			const json = jsonObjectOrNull(raw);
			if (!res.ok) {
				logger.error(`[comm-consents] PUT ${res.status} ${raw.slice(0, 300)}`);
				const detail = operatorReadableErrorDetail(typeof json?.message === "string" ? json.message : null);
				const msg = detail ?? (res.status === 400 ? "Согласия не сохранены: проверьте каналы и статусы." : res.status === 404 ? "Пациент не найден в клинике." : actionFailureToast("Согласия на связь не сохранены", res.status));
				setError(msg); showToast(msg, "error", 12000); return;
			}
			setBaseline({ ...matrix }); showToast("Согласия на связь сохранены.", "success", 7000); void load();
		} catch (e) {
			logger.error("[comm-consents] save failed", e);
			const detail = operatorReadableErrorDetailFromUnknown(e);
			const msg = detail ?? actionFailureToast("Согласия на связь не сохранены", getErrorStatus(e));
			setError(msg); showToast(msg, "error", 12000);
		} finally { setSaving(false); }
	}, [baseline, load, matrix, loaded, patientId]);

	const copyConsentShareLink = useCallback(async () => {
		const pid = (patientId ?? "").trim();
		if (!pid || creatingShareLink) return;
		setCreatingShareLink(true);
		setError(null);
		try {
			const currentAuth = authRef.current;
			const headers =
				currentAuth && typeof currentAuth.denteClinicalMutationHeaders === "function"
					? currentAuth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
					: undefined;
			const result = await createPatientConsentShareLinkApi(
				pid,
				{
					kind: "informed_consent",
					title: "Согласие пациента на каналы связи",
					channel: "qr",
				},
				{ ...(headers ? { headers } : {}) },
			);
			const shareUrl =
				(typeof result.shareUrl === "string" && result.shareUrl.trim()) ||
				(typeof result.url === "string" && result.url.trim()) ||
				(typeof result.link === "string" && result.link.trim()) ||
				"";
			if (!shareUrl) {
				showToast("Ссылка создана, но сервер не вернул адрес для копирования.", "warning");
				return;
			}
			const copied = await copyToClinicClipboard(shareUrl);
			showToast(
				copied
					? "Ссылка на подписание согласия скопирована в буфер."
					: `Ссылка готова: ${shareUrl}`,
				copied ? "success" : "info",
			);
		} catch (e: unknown) {
			logger.error("[comm-consents] create share-link failed", e);
			const detail = operatorReadableErrorDetailFromUnknown(e);
			const msg = detail ?? actionFailureToast("Ссылка на согласие не создана", getErrorStatus(e));
			setError(msg);
			showToast(msg, "error");
		} finally {
			setCreatingShareLink(false);
		}
	}, [creatingShareLink, patientId]);

	return {
		loading,
		saving,
		creatingShareLink,
		error,
		matrix,
		loaded,
		dirty,
		load,
		save,
		toggle,
		copyConsentShareLink,
	};
}
