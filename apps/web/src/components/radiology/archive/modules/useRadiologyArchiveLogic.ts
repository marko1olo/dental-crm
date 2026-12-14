/**
 * useRadiologyArchiveLogic.ts — Логика фильтрации, автопривязки и загрузки картотеки снимков из PostgreSQL 18 (Мандат 8b/8be).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ImagingStudy } from "@dental/shared";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { DEMO_ARCHIVE_STUDIES } from "../demoArchiveStudies";
import type { ArchiveBindingFilter, ArchiveModalityFilter } from "./RadiologyArchiveTypes";

function isImagingStudyRecord(val: unknown): val is ImagingStudy {
	return isPlainRecord(val) && typeof val.id === "string" && typeof val.kind === "string";
}

function parseStudiesResponsePayload(rawJson: unknown): ImagingStudy[] | null {
	const unwrapped = unwrapApiEnvelope(rawJson);
	const list = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.items)
			? unwrapped.items
			: null;
	if (!list) return null;
	return list.filter(isImagingStudyRecord);
}

export function useRadiologyArchiveLogic(initialStudies?: ImagingStudy[], initialLoading?: boolean) {
	const [studies, setStudies] = useState<ImagingStudy[]>(() =>
		initialStudies ?? (isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []),
	);
	const [isLoading, setIsLoading] = useState<boolean>(() => initialLoading ?? false);
	const [searchQuery, setSearchQuery] = useState<string>("");
	const [modalityFilter, setModalityFilter] = useState<ArchiveModalityFilter>("all");
	const [bindingFilter, setBindingFilter] = useState<ArchiveBindingFilter>("all");
	const [activeControlStudy, setActiveControlStudy] = useState<ImagingStudy | null>(null);
	const [page, setPage] = useState<number>(1);
	const [pageSize, setPageSize] = useState<number>(50);

	const refetchAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		return () => {
			refetchAbortRef.current?.abort();
		};
	}, []);

	const refetchStudies = useCallback(async () => {
		if (initialStudies !== undefined) {
			setStudies(initialStudies);
			return;
		}

		refetchAbortRef.current?.abort();
		const controller = new AbortController();
		refetchAbortRef.current = controller;

		setIsLoading(true);
		try {
			const params = new URLSearchParams();
			params.set("limit", String(pageSize));
			params.set("offset", String((page - 1) * pageSize));

			if (searchQuery.trim()) {
				params.set("search", searchQuery.trim());
			}

			if (modalityFilter === "cbct") {
				params.set("modality", "CT");
			} else if (modalityFilter === "opg") {
				params.set("modality", "DX");
			} else if (modalityFilter === "periapical") {
				params.set("modality", "IO");
			}

			if (bindingFilter === "bound") {
				params.set("bindingStatus", "manual_bound");
			} else if (bindingFilter === "unassigned") {
				params.set("bindingStatus", "unassigned");
			} else if (bindingFilter === "pending_review") {
				params.set("bindingStatus", "pending_review");
			}

			const headers = denteClinicalReadHeaders({ Accept: "application/json" });
			let response = await fetch(`/api/imaging/studies?${params.toString()}`, {
				signal: controller.signal,
				headers,
			});

			if (!response.ok) {
				response = await fetch(`/api/radiology/studies?${params.toString()}`, {
					signal: controller.signal,
					headers,
				});
			}

			if (response.ok) {
				const json: unknown = await response.json();
				const parsed = parseStudiesResponsePayload(json);
				if (parsed) {
					const cleanStudies = isDemoShowcaseMode()
						? (parsed.length > 0 ? parsed : DEMO_ARCHIVE_STUDIES)
						: parsed.filter((s) => s.organizationId !== DEMO_SHOWCASE_ORG_ID);
					setStudies(cleanStudies);
				} else {
					setStudies(isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []);
				}
			} else {
				setStudies(isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []);
			}
		} catch (err: unknown) {
			if (err instanceof Error && err.name === "AbortError") return;
			clientLogger.warn("[useRadiologyArchiveLogic] Failed to refetch imaging studies", err, {
				module: "useRadiologyArchiveLogic",
			});
			setStudies(isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []);
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [initialStudies, pageSize, page, searchQuery, modalityFilter, bindingFilter]);

	useEffect(() => {
		if (initialStudies !== undefined) {
			setStudies(initialStudies);
			return;
		}

		let isMounted = true;
		const controller = new AbortController();

		async function load() {
			setIsLoading(true);
			try {
				const params = new URLSearchParams();
				params.set("limit", String(pageSize));
				params.set("offset", String((page - 1) * pageSize));

				if (searchQuery.trim()) {
					params.set("search", searchQuery.trim());
				}
				if (modalityFilter === "cbct") {
					params.set("modality", "CT");
				} else if (modalityFilter === "opg") {
					params.set("modality", "DX");
				} else if (modalityFilter === "periapical") {
					params.set("modality", "IO");
				}

				if (bindingFilter === "bound") {
					params.set("bindingStatus", "manual_bound");
				} else if (bindingFilter === "unassigned") {
					params.set("bindingStatus", "unassigned");
				} else if (bindingFilter === "pending_review") {
					params.set("bindingStatus", "pending_review");
				}

				const headers = denteClinicalReadHeaders({ Accept: "application/json" });
				let res = await fetch(`/api/imaging/studies?${params.toString()}`, {
					signal: controller.signal,
					headers,
				});

				if (!res.ok) {
					res = await fetch(`/api/radiology/studies?${params.toString()}`, {
						signal: controller.signal,
						headers,
					});
				}

				if (res.ok) {
					const json: unknown = await res.json();
					if (isMounted) {
						const parsed = parseStudiesResponsePayload(json);
						if (parsed) {
							const cleanStudies = isDemoShowcaseMode()
								? (parsed.length > 0 ? parsed : DEMO_ARCHIVE_STUDIES)
								: parsed.filter((s) => s.organizationId !== DEMO_SHOWCASE_ORG_ID);
							setStudies(cleanStudies);
						} else {
							setStudies(isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []);
						}
					}
				} else if (isMounted) {
					setStudies(isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []);
				}
			} catch (err: unknown) {
				const isAborted = err instanceof Error && err.name === "AbortError";
				if (isMounted && !isAborted) {
					clientLogger.warn("[useRadiologyArchiveLogic] Failed to load imaging studies", err, {
						module: "useRadiologyArchiveLogic",
					});
					setStudies(isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []);
				}
			} finally {
				if (isMounted) {
					setIsLoading(false);
				}
			}
		}

		void load();

		return () => {
			isMounted = false;
			controller.abort();
		};
	}, [initialStudies, searchQuery, modalityFilter, bindingFilter, page, pageSize]);

	const filteredStudies = useMemo(() => {
		return studies.filter((study) => {
			if (searchQuery.trim()) {
				const q = searchQuery.toLowerCase();
				const patientName = study.patientFullName || study.dicomPatientName || "";
				const matchName = patientName.toLowerCase().includes(q);
				const matchId = study.id.toLowerCase().includes(q);
				if (!matchName && !matchId) return false;
			}
			if (modalityFilter === "cbct" && study.modality !== "CT") return false;
			if (modalityFilter === "opg" && study.modality !== "DX" && study.modality !== "PX") return false;
			if (modalityFilter === "periapical" && study.modality !== "IO") return false;
			if (modalityFilter === "ceph" && study.modality !== "CR") return false;
			if (modalityFilter === "photo" && study.modality !== "XC") return false;
			if (bindingFilter === "bound" && !study.patientId) return false;
			if (bindingFilter === "unassigned" && study.patientId) return false;
			if (bindingFilter === "pending_review" && study.bindingStatus !== "pending_review") return false;
			return true;
		});
	}, [studies, searchQuery, modalityFilter, bindingFilter]);

	return {
		studies,
		setStudies,
		isLoading,
		setIsLoading,
		searchQuery,
		setSearchQuery,
		modalityFilter,
		setModalityFilter,
		bindingFilter,
		setBindingFilter,
		activeControlStudy,
		setActiveControlStudy,
		filteredStudies,
		page,
		setPage,
		pageSize,
		setPageSize,
		refetchStudies,
	};
}
