import { useEffect, useRef, useState } from "react";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import {
	getLastActivePatient,
	saveLastActivePatient,
	type LastActivePatientData,
	type RecentPatientItem,
} from "./recentPatientStorage";

function isRecentPatientItem(value: unknown): value is RecentPatientItem {
	return (
		isPlainRecord(value) &&
		(typeof value.patientId === "string" || typeof value.id === "string")
	);
}

function hasAuthorizationHeader(headers: Record<string, string>): boolean {
	const value = headers.Authorization ?? headers.authorization;
	return typeof value === "string" && value.trim().length > 0;
}

function isAbortError(err: unknown): boolean {
	return err instanceof Error && (err.name === "AbortError" || err.name === "CanceledError");
}

export interface RecentPatientsHeaderSource {
	readonly denteClinicalReadHeaders: () => Record<string, string>;
}

export function resolveRecentPatientsAuthHeaders(
	headerSource: RecentPatientsHeaderSource | null | undefined,
): Record<string, string> | null {
	const headers = headerSource
		? headerSource.denteClinicalReadHeaders()
		: denteClinicalReadHeaders();
	return hasAuthorizationHeader(headers) ? headers : null;
}

export interface LoadRecentPatientsResult {
	readonly status: "skipped_unauth" | "aborted" | "ok" | "error";
	readonly patients: readonly RecentPatientItem[];
	readonly httpStatus?: number | undefined;
}

export async function loadRecentPatientsRequest(options: {
	readonly headers: Record<string, string> | null;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}): Promise<LoadRecentPatientsResult> {
	if (!options.headers || !hasAuthorizationHeader(options.headers)) {
		return { status: "skipped_unauth", patients: [] };
	}
	const fetchFn = options.fetchImpl ?? globalThis.fetch;
	try {
		const response = await fetchFn("/api/hr/recent-patients", {
			headers: options.headers,
			...(options.signal ? { signal: options.signal } : {}),
		});
		if (!response.ok) {
			clientLogger.warn("[useRecentPatients] Recent patients request failed", {
				status: response.status,
			});
			return { status: "error", patients: [], httpStatus: response.status };
		}
		const data: unknown = unwrapApiEnvelope(await response.json());
		const list = Array.isArray(data) ? data.filter(isRecentPatientItem) : [];
		return { status: "ok", patients: list };
	} catch (err: unknown) {
		if (options.signal?.aborted || isAbortError(err)) {
			return { status: "aborted", patients: [] };
		}
		clientLogger.warn("[useRecentPatients] Failed to load recent patients", err);
		return { status: "error", patients: [] };
	}
}

export function useRecentPatients() {
	const context = useAppLogicContext();
	const auth = context?.auth;
	const selectPatientById = context?.setSelectedPatientId;

	const [patients, setPatients] = useState<RecentPatientItem[]>([]);
	const [loading, setLoading] = useState<boolean>(false);
	const [failed, setFailed] = useState<boolean>(false);
	const [isOpen, setIsOpen] = useState<boolean>(false);
	const [authVersion, setAuthVersion] = useState<number>(0);
	const [lastPatient, setLastPatient] = useState<LastActivePatientData | null>(
		() => getLastActivePatient(),
	);

	const authRef = useRef(auth);
	authRef.current = auth;

	const hasAuth = Boolean(resolveRecentPatientsAuthHeaders(auth));

	useEffect(() => {
		if (typeof window === "undefined") return;
		const handleAuthChange = () => {
			setAuthVersion((version) => version + 1);
		};
		window.addEventListener("dente:auth-updated", handleAuthChange);
		window.addEventListener("storage", handleAuthChange);
		return () => {
			window.removeEventListener("dente:auth-updated", handleAuthChange);
			window.removeEventListener("storage", handleAuthChange);
		};
	}, []);

	useEffect(() => {
		const headers = resolveRecentPatientsAuthHeaders(authRef.current);
		if (!headers) {
			setPatients([]);
			setFailed(false);
			setLoading(false);
			return;
		}

		let active = true;
		const controller = new AbortController();
		setLoading(true);
		setFailed(false);

		void loadRecentPatientsRequest({
			headers,
			signal: controller.signal,
		}).then((result) => {
			if (!active || controller.signal.aborted || result.status === "aborted") {
				return;
			}
			if (result.status === "skipped_unauth") {
				setPatients([]);
				setFailed(false);
				setLoading(false);
				return;
			}
			if (result.status === "error") {
				setFailed(true);
				setLoading(false);
				return;
			}
			const list = [...result.patients];
			setPatients(list);
			if (list.length > 0 && list[0]) {
				const first = list[0];
				const firstData: LastActivePatientData = {
					patientId: first.patientId || first.id,
					patientName: first.patientName,
					phone: first.phone,
					timestamp: Date.now(),
				};
				if (!getLastActivePatient()) {
					saveLastActivePatient(firstData);
					setLastPatient(firstData);
				}
			}
			setFailed(false);
			setLoading(false);
		});

		return () => {
			active = false;
			controller.abort();
		};
	}, [hasAuth, authVersion]);

	const handleOpenPatient = (patId: string, patName?: string, phone?: string) => {
		if (patName) {
			const activeData: LastActivePatientData = {
				patientId: patId,
				patientName: patName,
				phone,
				timestamp: Date.now(),
			};
			saveLastActivePatient(activeData);
			setLastPatient(activeData);
		}
		selectPatientById?.(patId);
		navigateClinicHash({
			view: "patients",
			patientId: patId,
			preserveParams: true,
		});
		setIsOpen(false);
	};

	const firstPatient = patients.length > 0 ? patients[0] : undefined;
	const activeLastPatient: LastActivePatientData | null =
		lastPatient ??
		(firstPatient
			? {
					patientId: firstPatient.patientId || firstPatient.id,
					patientName: firstPatient.patientName,
					phone: firstPatient.phone,
					timestamp: Date.now(),
				}
			: null);

	return {
		patients,
		loading,
		failed,
		isOpen,
		setIsOpen,
		activeLastPatient,
		handleOpenPatient,
	};
}
