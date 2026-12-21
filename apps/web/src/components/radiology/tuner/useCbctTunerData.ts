/**
 * DENTE CRM — CBCT Tuner Patient Dataset Loader Hook
 * Loads real clinic CBCT studies from `/api/cbct-tuner/patients` and binary volumes from
 * `/api/cbct-tuner/volume-binary` using `staffToken || clinicToken`.
 * Demo datasets are strictly isolated behind `isDemoShowcaseMode()`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { DentalArchCurve } from "../dentalCurveEngine";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	autoDetectDentalArch,
	buildDentalArchCurve,
	findOcclusalZPlane,
} from "../dentalCurveEngine";

interface CbctWindowDemoExtension {
	__cbctDemoVolume?: CbctVoxelVolume | undefined;
}

export interface TunerPatientOption {
	readonly id: string;
	readonly name: string;
	readonly badge: string;
	readonly description: string;
	readonly type?: "series" | "single" | undefined;
	readonly available?: boolean | undefined;
}

const cbctTunerPatientSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	badge: z.string().default("CBCT"),
	type: z.enum(["series", "single"]).optional(),
	description: z.string().default(""),
	available: z.boolean().optional(),
});

const cbctTunerPatientsResponseSchema = z.object({
	ok: z.boolean().optional(),
	patients: z.array(cbctTunerPatientSchema),
});

export const DEMO_TUNER_PATIENTS: readonly TunerPatientOption[] = [
	{
		id: "zakharov",
		name: "Захаров Иван Дмитриевич",
		badge: "312 срезов (демо)",
		description: "600x600x312, концевой дефект 26/27, пневматизация верхнечелюстной пазухи",
		type: "series",
		available: true,
	},
	{
		id: "bulyakov",
		name: "Буляков Н.З.",
		badge: "мультифрейм 560x560",
		description: "Мультифрейм КЛКТ 560x560x311, интактный прикус, плотная кортикальная кость",
		type: "series",
		available: true,
	},
	{
		id: "barabash",
		name: "Барабаш С.В.",
		badge: "800x800 (400 срезов)",
		description: "400 срезов 640x640, широкая брахицефалическая челюсть, моляры 17/18",
		type: "series",
		available: true,
	},
	{
		id: "sumarokova",
		name: "Сумарокова И.О.",
		badge: "сектор 24-26 (344 среза)",
		description: "344 среза 277x333, FOV 41.5x49.9 мм, сектор 24-26",
		type: "series",
		available: true,
	},
	{
		id: "amirova",
		name: "Амирова Н.Н.",
		badge: "ультра-HD (547 срезов)",
		description: "547 срезов 512x512, металлокерамика, артефакты в 1 сегменте",
		type: "series",
		available: true,
	},
];

const PATIENTS_LOAD_ERROR_MESSAGE =
	"Не удалось загрузить список КТ — проверьте подключение и нажмите «Повторить».";
const VOLUME_LOAD_ERROR_MESSAGE =
	"Не удалось загрузить КТ — проверьте подключение и нажмите «Повторить».";

function isAbortError(err: unknown): boolean {
	return (
		(typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError") ||
		(err instanceof Error && err.name === "AbortError")
	);
}

/**
 * Loads the clinic's CBCT/OPG studies list from `/api/cbct-tuner/patients`.
 * Throws on non-OK HTTP responses or malformed payloads instead of falling back to mock data.
 */
export async function fetchCbctTunerPatients(
	signal?: AbortSignal,
): Promise<TunerPatientOption[]> {
	const init: RequestInit = {
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal !== undefined ? { signal } : {}),
	};
	const res = await fetch("/api/cbct-tuner/patients", init);
	if (!res.ok) {
		clientLogger.warn("[CbctTunerData] Failed to load CBCT patients list", {
			status: res.status,
		});
		throw new Error(PATIENTS_LOAD_ERROR_MESSAGE);
	}
	const rawPayload: unknown = unwrapApiEnvelope(await res.json());
	const parsed = cbctTunerPatientsResponseSchema.safeParse(rawPayload);
	if (!parsed.success || parsed.data.ok === false) {
		clientLogger.warn("[CbctTunerData] Invalid CBCT patients response shape", {
			ok: parsed.success ? parsed.data.ok : undefined,
		});
		throw new Error(PATIENTS_LOAD_ERROR_MESSAGE);
	}
	return parsed.data.patients.map((item) => ({
		id: item.id,
		name: item.name,
		badge: item.badge,
		description: item.description,
		...(item.type !== undefined ? { type: item.type } : {}),
		...(item.available !== undefined ? { available: item.available } : {}),
	}));
}

function readCachedDemoVolume(): CbctVoxelVolume | null {
	if (typeof window === "undefined" || !isDemoShowcaseMode()) {
		return null;
	}
	const win = window as typeof window & CbctWindowDemoExtension;
	const vol = win.__cbctDemoVolume;
	if (!vol || vol.isDisposed || vol.data === null) {
		return null;
	}
	return vol;
}

function writeCachedDemoVolume(vol: CbctVoxelVolume): void {
	if (typeof window === "undefined" || !isDemoShowcaseMode()) {
		return;
	}
	(window as typeof window & CbctWindowDemoExtension).__cbctDemoVolume = vol;
}

function computeRecommendedOcclusalIndex(vol: CbctVoxelVolume): number {
	const dimZ = vol.dimensions.depth;
	try {
		const occZMm = findOcclusalZPlane(vol, "mandible");
		const originZ = vol.originMm?.z ?? 0;
		const spZ = vol.spacingMm?.z || 0.25;
		return Math.max(0, Math.min(dimZ - 1, Math.round((occZMm - originZ) / spZ)));
	} catch (err: unknown) {
		clientLogger.warn("[CbctTunerData] Occlusal plane auto-detection failed; using mid-slice", err, {
			module: "CbctTunerData",
		});
		return Math.floor(dimZ / 2);
	}
}

export function useCbctTunerData(initialPatientId = "", enabled = true) {
	const [patients, setPatients] = useState<readonly TunerPatientOption[]>(() =>
		isDemoShowcaseMode() ? DEMO_TUNER_PATIENTS : [],
	);
	const [isPatientsLoading, setIsPatientsLoading] = useState<boolean>(false);
	const [patientsError, setPatientsError] = useState<string | null>(null);
	const [selectedPatientId, setSelectedPatientId] = useState<string>(() => {
		if (initialPatientId.trim().length > 0) return initialPatientId;
		return isDemoShowcaseMode() ? (DEMO_TUNER_PATIENTS[0]?.id ?? "") : "";
	});
	const [volume, setVolume] = useState<CbctVoxelVolume | null>(() => readCachedDemoVolume());
	const [archCurve, setArchCurve] = useState<DentalArchCurve>(() =>
		buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
	);
	const [recommendedZIndex, setRecommendedZIndex] = useState<number>(156);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [loadStatus, setLoadStatus] = useState<string | null>(null);
	const [volumeError, setVolumeError] = useState<string | null>(null);

	const activePatientsReqRef = useRef<number>(0);
	const patientsAbortRef = useRef<AbortController | null>(null);
	const activeLoadIdRef = useRef<number>(0);
	const volumeAbortRef = useRef<AbortController | null>(null);

	const loadPatientsList = useCallback(async () => {
		patientsAbortRef.current?.abort();
		const controller = new AbortController();
		patientsAbortRef.current = controller;
		const reqId = ++activePatientsReqRef.current;

		if (isDemoShowcaseMode()) {
			setPatients(DEMO_TUNER_PATIENTS);
			setPatientsError(null);
			setIsPatientsLoading(false);
			setSelectedPatientId((prev) =>
				prev.trim().length > 0 ? prev : (DEMO_TUNER_PATIENTS[0]?.id ?? ""),
			);
			return;
		}

		setIsPatientsLoading(true);
		setPatientsError(null);
		try {
			const list = await fetchCbctTunerPatients(controller.signal);
			if (reqId !== activePatientsReqRef.current || controller.signal.aborted) return;
			setPatients(list);
			setSelectedPatientId((prev) => {
				if (prev.trim().length > 0 && list.some((item) => item.id === prev)) {
					return prev;
				}
				const preferred = list.find((item) => item.available !== false) ?? list[0];
				return preferred?.id ?? "";
			});
		} catch (err: unknown) {
			if (isAbortError(err) || reqId !== activePatientsReqRef.current) return;
			clientLogger.error("[CbctTunerData] Failed to load CBCT patients", err, {
				module: "CbctTunerData",
			});
			setPatients([]);
			setPatientsError(PATIENTS_LOAD_ERROR_MESSAGE);
		} finally {
			if (reqId === activePatientsReqRef.current) {
				setIsPatientsLoading(false);
			}
		}
	}, []);

	const loadPatientVolume = useCallback(async (patientId: string) => {
		volumeAbortRef.current?.abort();
		const trimmedId = patientId.trim();
		if (!trimmedId) {
			activeLoadIdRef.current += 1;
			setVolume(null);
			setVolumeError(null);
			setLoadStatus(null);
			setIsLoading(false);
			return;
		}

		const controller = new AbortController();
		volumeAbortRef.current = controller;
		const currentLoadId = ++activeLoadIdRef.current;
		const demoMode = isDemoShowcaseMode();

		setIsLoading(true);
		setVolumeError(null);
		setLoadStatus("Загружаем КЛКТ");

		try {
			if (demoMode && trimmedId === "zakharov") {
				const demoVol = readCachedDemoVolume();
				if (demoVol) {
					setVolume({
						...demoVol,
						defaultWindowWidth: 4025,
						defaultWindowLevel: 525,
					});
					setArchCurve(autoDetectDentalArch(demoVol, "mandible"));
					setRecommendedZIndex(computeRecommendedOcclusalIndex(demoVol));
					setIsLoading(false);
					setLoadStatus(null);
					return;
				}
			}

			const queryParams = new URLSearchParams({ id: trimmedId });
			if (demoMode) {
				queryParams.set("demo", "true");
			}
			const res = await fetch(`/api/cbct-tuner/volume-binary?${queryParams.toString()}`, {
				headers: denteClinicalReadHeaders(),
				signal: controller.signal,
			});
			if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) return;

			if (res.ok) {
				setLoadStatus("Открываем объём КЛКТ");
				const dimX = Number(res.headers.get("x-cbct-dim-x")) || 512;
				const dimY = Number(res.headers.get("x-cbct-dim-y")) || 512;
				const dimZ = Number(res.headers.get("x-cbct-dim-z")) || 300;
				const spX = Number(res.headers.get("x-cbct-sp-x")) || 0.25;
				const spY = Number(res.headers.get("x-cbct-sp-y")) || 0.25;
				const spZ = Number(res.headers.get("x-cbct-sp-z")) || 0.25;
				const minHU = Number(res.headers.get("x-cbct-min-hu")) || -1000;
				const maxHU = Number(res.headers.get("x-cbct-max-hu")) || 3000;

				const arrayBuffer = await res.arrayBuffer();
				if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) return;

				const data = new Int16Array(arrayBuffer);
				const vol: CbctVoxelVolume = {
					id: `cbct-${trimmedId}-${Date.now()}`,
					dimensions: { width: dimX, height: dimY, depth: dimZ },
					spacingMm: { x: spX, y: spY, z: spZ },
					originMm: {
						x: -(dimX * spX) / 2,
						y: -(dimY * spY) / 2,
						z: -(dimZ * spZ) / 2,
					},
					minHU,
					maxHU,
					data,
					physicalSizeMm: {
						x: dimX * spX,
						y: dimY * spY,
						z: dimZ * spZ,
					},
					isDisposed: false,
					defaultWindowWidth: 4025,
					defaultWindowLevel: 525,
				};

				if (demoMode && trimmedId === "zakharov") {
					writeCachedDemoVolume(vol);
				}

				setVolume(vol);
				setArchCurve(autoDetectDentalArch(vol, "mandible"));
				setRecommendedZIndex(computeRecommendedOcclusalIndex(vol));
				setVolumeError(null);
				setLoadStatus(null);
				return;
			}

			clientLogger.warn("[CbctTunerData] Binary CBCT endpoint returned non-OK status", {
				patientId: trimmedId,
				status: res.status,
				demoMode,
			});

			// Strictly isolate demo manifest fallback behind isDemoShowcaseMode()
			if (demoMode) {
				setLoadStatus("Загружаем демонстрационный набор КТ");
				const manifestRes = await fetch("/radiology/demo_cbct/manifest.json", {
					signal: controller.signal,
				});
				if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) return;
				if (manifestRes.ok) {
					const manifest: unknown = unwrapApiEnvelope(await manifestRes.json());
					const sliceNames =
						isPlainRecord(manifest) && Array.isArray(manifest.slices)
							? manifest.slices.filter((name): name is string => typeof name === "string" && name.length > 0)
							: [];
					const midSliceName = sliceNames[Math.floor(sliceNames.length / 2)];
					if (midSliceName) {
						const midRes = await fetch(`/radiology/demo_cbct/${midSliceName}`, {
							signal: controller.signal,
						});
						if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) return;
						if (midRes.ok) {
							setLoadStatus(null);
							return;
						}
						clientLogger.warn("[CbctTunerData] Demo CBCT mid slice request failed", {
							status: midRes.status,
							slice: midSliceName,
						});
					}
				} else {
					clientLogger.warn("[CbctTunerData] Demo CBCT manifest request failed", {
						status: manifestRes.status,
					});
				}
			}

			setVolume(null);
			setVolumeError(VOLUME_LOAD_ERROR_MESSAGE);
			setLoadStatus(null);
		} catch (err: unknown) {
			if (isAbortError(err) || currentLoadId !== activeLoadIdRef.current) return;
			clientLogger.error("[CbctTunerData] Failed to load volume", err, { module: "CbctTunerData" });
			setVolume(null);
			setVolumeError(VOLUME_LOAD_ERROR_MESSAGE);
			setLoadStatus(null);
		} finally {
			if (currentLoadId === activeLoadIdRef.current) {
				setIsLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		if (!enabled) return;
		void loadPatientsList();
		return () => {
			patientsAbortRef.current?.abort();
		};
	}, [enabled, loadPatientsList]);

	useEffect(() => {
		if (!enabled) return;
		if (!selectedPatientId.trim()) {
			volumeAbortRef.current?.abort();
			activeLoadIdRef.current += 1;
			setVolume(null);
			setVolumeError(null);
			setLoadStatus(null);
			setIsLoading(false);
			return;
		}
		void loadPatientVolume(selectedPatientId);
		return () => {
			volumeAbortRef.current?.abort();
		};
	}, [selectedPatientId, loadPatientVolume, enabled]);

	return {
		patients,
		isPatientsLoading,
		patientsError,
		selectedPatientId,
		setSelectedPatientId,
		volume,
		archCurve,
		recommendedZIndex,
		isLoading,
		loadStatus,
		volumeError,
		reloadPatients: loadPatientsList,
		reloadPatient: () => loadPatientVolume(selectedPatientId),
	};
}
