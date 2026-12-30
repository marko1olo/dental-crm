/**
 * DENTE CRM — CBCT Tuner Patient Dataset Loader Hook
 * Loads real clinic CBCT studies from `/api/cbct-tuner/patients` and binary volumes from
 * `/api/cbct-tuner/volume-binary` using `staffToken || clinicToken`.
 * Demo datasets are strictly isolated behind `isDemoShowcaseMode()`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { isAbortError } from "../../../lib/abortError";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { DentalArchCurve } from "../dentalCurveEngine";
import {
	ResponseSizeLimitError,
	cancelResponseBodyQuietly,
	formatByteLimitExceededRu,
	readResponseArrayBufferWithProgress,
} from "../dicomLoader/realDicomTypes";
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
const VOLUME_DIMENSIONS_ERROR_MESSAGE =
	"Сервер вернул некорректные параметры объёма КЛКТ. Нажмите «Повторить».";
const VOLUME_SIZE_MISMATCH_ERROR_MESSAGE =
	"Получен повреждённый объём КЛКТ — размер данных не совпадает с параметрами исследования. Нажмите «Повторить».";

/**
 * Max binary Int16 CBCT volume size (512 MB): accommodates large studies (e.g. 640x640x400 ~328 MB)
 * while protecting 4 GB RAM hosts from unbounded OOM allocations.
 */
export const MAX_CBCT_TUNER_VOLUME_BYTES = 512 * 1024 * 1024;

export class CbctTunerVolumeFormatError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "CbctTunerVolumeFormatError";
	}
}

export interface CbctTunerVolumeMetadata {
	readonly dimX: number;
	readonly dimY: number;
	readonly dimZ: number;
	readonly spX: number;
	readonly spY: number;
	readonly spZ: number;
	readonly minHU: number;
	readonly maxHU: number;
	readonly expectedBytes: number;
}

export interface CbctTunerVolumePayload extends CbctTunerVolumeMetadata {
	readonly data: Int16Array;
}

function parseStrictPositiveIntHeader(headers: Headers, name: string): number | null {
	const raw = headers.get(name);
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) return null;
	const parsed = Number(trimmed);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePositiveFloatHeader(headers: Headers, name: string, fallback: number): number {
	const raw = headers.get(name);
	if (!raw) return fallback;
	const parsed = Number(raw.trim());
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseFiniteNumberHeader(headers: Headers, name: string, fallback: number): number {
	const raw = headers.get(name);
	if (!raw) return fallback;
	const parsed = Number(raw.trim());
	return Number.isFinite(parsed) ? parsed : fallback;
}

/** Parses and validates `/api/cbct-tuner/volume-binary` dimension headers before reading any body bytes. */
export function parseCbctTunerVolumeHeaders(
	headers: Headers,
	maxBytes: number = MAX_CBCT_TUNER_VOLUME_BYTES,
): CbctTunerVolumeMetadata {
	const dimX = parseStrictPositiveIntHeader(headers, "x-cbct-dim-x");
	const dimY = parseStrictPositiveIntHeader(headers, "x-cbct-dim-y");
	const dimZ = parseStrictPositiveIntHeader(headers, "x-cbct-dim-z");
	if (dimX === null || dimY === null || dimZ === null) {
		throw new CbctTunerVolumeFormatError(VOLUME_DIMENSIONS_ERROR_MESSAGE);
	}
	const expectedBytes = dimX * dimY * dimZ * 2;
	if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) {
		throw new CbctTunerVolumeFormatError(VOLUME_DIMENSIONS_ERROR_MESSAGE);
	}
	if (expectedBytes > maxBytes) {
		throw new ResponseSizeLimitError(
			formatByteLimitExceededRu(expectedBytes, maxBytes, "Объём КЛКТ"),
		);
	}
	return {
		dimX,
		dimY,
		dimZ,
		spX: parsePositiveFloatHeader(headers, "x-cbct-sp-x", 0.25),
		spY: parsePositiveFloatHeader(headers, "x-cbct-sp-y", 0.25),
		spZ: parsePositiveFloatHeader(headers, "x-cbct-sp-z", 0.25),
		minHU: parseFiniteNumberHeader(headers, "x-cbct-min-hu", -1000),
		maxHU: parseFiniteNumberHeader(headers, "x-cbct-max-hu", 3000),
		expectedBytes,
	};
}

/** Validates exact even Int16 byte size BEFORE calling `new Int16Array(arrayBuffer)` to prevent RangeError. */
export function validateCbctTunerVolumeBuffer(
	arrayBuffer: ArrayBuffer,
	dims: { readonly dimX: number; readonly dimY: number; readonly dimZ: number },
	maxBytes: number = MAX_CBCT_TUNER_VOLUME_BYTES,
): Int16Array {
	const { dimX, dimY, dimZ } = dims;
	if (
		!Number.isSafeInteger(dimX) || dimX <= 0 ||
		!Number.isSafeInteger(dimY) || dimY <= 0 ||
		!Number.isSafeInteger(dimZ) || dimZ <= 0
	) {
		throw new CbctTunerVolumeFormatError(VOLUME_DIMENSIONS_ERROR_MESSAGE);
	}
	const expectedBytes = dimX * dimY * dimZ * 2;
	if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) {
		throw new CbctTunerVolumeFormatError(VOLUME_DIMENSIONS_ERROR_MESSAGE);
	}
	if (expectedBytes > maxBytes || arrayBuffer.byteLength > maxBytes) {
		throw new ResponseSizeLimitError(
			formatByteLimitExceededRu(
				Math.max(expectedBytes, arrayBuffer.byteLength),
				maxBytes,
				"Объём КЛКТ",
			),
		);
	}
	if (
		arrayBuffer.byteLength <= 0 ||
		arrayBuffer.byteLength % 2 !== 0 ||
		arrayBuffer.byteLength !== expectedBytes
	) {
		throw new CbctTunerVolumeFormatError(VOLUME_SIZE_MISMATCH_ERROR_MESSAGE);
	}
	return new Int16Array(arrayBuffer);
}

/** Streams and validates a `/api/cbct-tuner/volume-binary` HTTP response with bounded memory and exact size checks. */
export async function readCbctTunerVolumeResponse(
	res: Response,
	options?: {
		readonly signal?: AbortSignal | undefined;
		readonly maxBytes?: number | undefined;
	},
): Promise<CbctTunerVolumePayload> {
	if (!res.ok) {
		await cancelResponseBodyQuietly(res, `cbct-tuner HTTP ${res.status}`, "CbctTunerData");
		throw new Error(VOLUME_LOAD_ERROR_MESSAGE);
	}
	const effectiveMaxBytes =
		typeof options?.maxBytes === "number" &&
		Number.isFinite(options.maxBytes) &&
		options.maxBytes > 0
			? Math.floor(options.maxBytes)
			: MAX_CBCT_TUNER_VOLUME_BYTES;

	let meta: CbctTunerVolumeMetadata;
	try {
		meta = parseCbctTunerVolumeHeaders(res.headers, effectiveMaxBytes);
	} catch (err: unknown) {
		await cancelResponseBodyQuietly(res, "invalid cbct-tuner headers", "CbctTunerData");
		throw err;
	}

	const arrayBuffer = await readResponseArrayBufferWithProgress(res, {
		...(options?.signal !== undefined ? { signal: options.signal } : {}),
		maxBytes: meta.expectedBytes,
		limitLabel: "Объём КЛКТ",
	});
	const data = validateCbctTunerVolumeBuffer(arrayBuffer, meta, effectiveMaxBytes);
	return { ...meta, data };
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
			if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) {
				await cancelResponseBodyQuietly(res, "aborted", "CbctTunerData");
				return;
			}

			if (res.ok) {
				setLoadStatus("Открываем объём КЛКТ");
				const { dimX, dimY, dimZ, spX, spY, spZ, minHU, maxHU, data } =
					await readCbctTunerVolumeResponse(res, {
						signal: controller.signal,
					});
				if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) return;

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

			await cancelResponseBodyQuietly(res, `cbct-tuner HTTP ${res.status}`, "CbctTunerData");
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
				if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) {
					await cancelResponseBodyQuietly(manifestRes, "demo manifest aborted", "CbctTunerData");
					return;
				}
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
						if (currentLoadId !== activeLoadIdRef.current || controller.signal.aborted) {
							await cancelResponseBodyQuietly(midRes, "demo mid slice aborted", "CbctTunerData");
							return;
						}
						if (midRes.ok) {
							await cancelResponseBodyQuietly(midRes, "demo mid slice probe", "CbctTunerData");
							setLoadStatus(null);
							return;
						}
						await cancelResponseBodyQuietly(midRes, `demo mid slice HTTP ${midRes.status}`, "CbctTunerData");
						clientLogger.warn("[CbctTunerData] Demo CBCT mid slice request failed", {
							status: midRes.status,
							slice: midSliceName,
						});
					}
				} else {
					await cancelResponseBodyQuietly(manifestRes, `demo manifest HTTP ${manifestRes.status}`, "CbctTunerData");
					clientLogger.warn("[CbctTunerData] Demo CBCT manifest request failed", {
						status: manifestRes.status,
					});
				}
			}

			setVolume(null);
			setVolumeError(VOLUME_LOAD_ERROR_MESSAGE);
			setLoadStatus(null);
		} catch (err: unknown) {
			if (isAbortError(err, controller.signal) || currentLoadId !== activeLoadIdRef.current) return;
			clientLogger.error("[CbctTunerData] Failed to load volume", err, { module: "CbctTunerData" });
			setVolume(null);
			setVolumeError(
				err instanceof ResponseSizeLimitError || err instanceof CbctTunerVolumeFormatError
					? err.message
					: VOLUME_LOAD_ERROR_MESSAGE,
			);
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
