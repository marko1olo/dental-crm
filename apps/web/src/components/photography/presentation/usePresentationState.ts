/**
 * Patient Presentation BroadcastChannel & Interactive State Hook
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { generateUuidV7, isValidUuid } from '@dental/shared';
import {
	DENTE_PATIENT_DISPLAY_CHANNEL,
	DENTE_PRESENTATION_SYNC_CHANNEL,
	DENTE_PRESENTATION_STORAGE_KEY,
	PresentationClinicalStage,
	PresentationComparisonMode,
	PresentationSplitDirection,
	PresentationSyncMessage,
	PresentationSyncPayload,
} from '../presentationSyncProtocol';
import { clamp } from '../photoProtocolMath';
import { PatientPresentationStandaloneViewProps } from '../PatientPresentationStandaloneView';
import { logger } from '../../../utils/logger';
import { unwrapApiEnvelope } from '../../../lib/apiResponseHandler';
import { denteClinicalReadHeaders } from '../../../lib/denteRequestHeaders';
import { resolveApiUrl } from '../../../lib/resolveApiUrl';
import { useAppStore } from '../../../store/appStore';
import type { PatientShowcasePayload } from '../../../features/treatment-plans/showcase/types';
import { PatientPresentationState, PresentationColors } from './types';

function readUrlParam(key: string): string | null {
	if (typeof window === 'undefined') return null;
	const searchParams = new URLSearchParams(window.location.search || '');
	const rawHash = window.location.hash || '';
	const hashQuery = rawHash.includes('?') ? rawHash.slice(rawHash.indexOf('?') + 1) : '';
	const hashParams = new URLSearchParams(hashQuery);
	const val = hashParams.get(key) || searchParams.get(key);
	return val && val.trim().length > 0 ? val.trim() : null;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isComparisonMode(value: unknown): value is PresentationComparisonMode {
	return value === 'split' || value === 'side_by_side' || value === 'blend';
}

function isSplitDirection(value: unknown): value is PresentationSplitDirection {
	return value === 'vertical' || value === 'horizontal';
}

function isPresentationClinicalStage(value: unknown): value is PresentationClinicalStage {
	return (
		isObjectRecord(value) &&
		typeof value.id === 'string' &&
		typeof value.title === 'string' &&
		(value.status === 'done' || value.status === 'active' || value.status === 'planned') &&
		(value.durationLabel === undefined || typeof value.durationLabel === 'string')
	);
}

function isPatientShowcasePayload(value: unknown): value is PatientShowcasePayload {
	return (
		isObjectRecord(value) &&
		Array.isArray(value.beforeAfterPhotos) &&
		Array.isArray(value.timelineVisits) &&
		typeof value.timelineSummaryText === 'string' &&
		Array.isArray(value.tiers) &&
		(value.selectedTierId === 'economy' || value.selectedTierId === 'optimum' || value.selectedTierId === 'premium') &&
		Array.isArray(value.items) &&
		Array.isArray(value.guarantees)
	);
}

function isPresentationSyncMessage(value: unknown): value is PresentationSyncMessage {
	if (!isObjectRecord(value)) return false;
	return value.type === 'UPDATE_STATE' || value.type === 'REQUEST_SYNC' || value.type === 'SYNC_RESPONSE';
}

export function usePresentationState(props: PatientPresentationStandaloneViewProps) {
	const [beforeImageUrl, setBeforeImageUrl] = useState(props.initialBeforeImageUrl || '');
	const [afterImageUrl, setAfterImageUrl] = useState(props.initialAfterImageUrl || '');
	const [beforeLabel, setBeforeLabel] = useState(props.initialBeforeLabel || 'До лечения');
	const [afterLabel, setAfterLabel] = useState(props.initialAfterLabel || 'После лечения');
	const [beforeShade, setBeforeShade] = useState(props.initialBeforeShade);
	const [afterShade, setAfterShade] = useState(props.initialAfterShade);
	const [clinicName, setClinicName] = useState(props.initialClinicName?.trim() || '');
	const [patientName, setPatientName] = useState(() => {
		if (props.initialPatientName?.trim()) return props.initialPatientName.trim();
		const fromUrl = readUrlParam('patientName');
		if (fromUrl) return fromUrl;
		const patientId = readUrlParam('patientId');
		if (patientId) {
			const match = useAppStore.getState().dashboard?.patients?.find((p) => p.id === patientId);
			if (match?.fullName?.trim()) return match.fullName.trim();
		}
		return '';
	});
	const [clinicalStages, setClinicalStages] = useState<readonly PresentationClinicalStage[]>(props.initialClinicalStages ?? []);
	const [showcasePayload, setShowcasePayload] = useState<PatientShowcasePayload | undefined>(props.initialShowcasePayload);
	const [mode, setMode] = useState<PresentationComparisonMode>(props.initialMode || 'split');
	const [splitDirection, setSplitDirection] = useState<PresentationSplitDirection>('vertical');
	const [splitPercent, setSplitPercent] = useState<number>(50);
	const [blendOpacity, setBlendOpacity] = useState<number>(0.5);
	const [isFullscreen, setIsFullscreen] = useState(false);
	const [theme, setTheme] = useState<'dark' | 'light'>(() => {
		if (typeof window === 'undefined') return 'dark';
		const q = new URLSearchParams(window.location.search).get('theme');
		return q === 'light' || q === 'dark' ? q : window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
	});

	useEffect(() => {
		if (typeof document === 'undefined') return;
		const root = document.documentElement;
		root.classList.remove(theme === 'dark' ? 'light' : 'dark');
		root.classList.add(theme);
		root.setAttribute('data-theme', theme);
		root.style.colorScheme = theme;
	}, [theme]);

	useEffect(() => {
		if (patientName.trim().length > 0) return;
		const patientId = readUrlParam('patientId');
		if (!patientId || !isValidUuid(patientId)) return;
		const storeMatch = useAppStore.getState().dashboard?.patients?.find((p) => p.id === patientId);
		if (storeMatch?.fullName?.trim()) {
			setPatientName(storeMatch.fullName.trim());
			return;
		}
		const controller = new AbortController();
		void fetch(resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}`), {
			method: 'GET',
			credentials: 'include',
			headers: denteClinicalReadHeaders({ Accept: 'application/json' }),
			signal: controller.signal,
		})
			.then(async (res) => {
				if (!res.ok) {
					logger.debug('[usePresentationState] Patient lookup returned non-OK', { status: res.status });
					return;
				}
				const payload: unknown = unwrapApiEnvelope(await res.json());
				if (controller.signal.aborted || !isObjectRecord(payload)) return;
				const rawName =
					typeof payload.fullName === 'string'
						? payload.fullName
						: typeof payload.full_name === 'string'
							? payload.full_name
							: '';
				if (rawName.trim().length > 0) {
					setPatientName(rawName.trim());
				}
			})
			.catch((err: unknown) => {
				if (err instanceof DOMException && err.name === 'AbortError') return;
				logger.warn('[usePresentationState] Failed to resolve patient name for presentation header', err);
			});
		return () => controller.abort();
	}, [patientName]);

	const channelsRef = useRef<BroadcastChannel[]>([]);
	const senderIdRef = useRef<string>(`disp-${generateUuidV7()}`);
	const latestSnapshotRef = useRef<PresentationSyncPayload>({});
	const sliderContainerRef = useRef<HTMLDivElement | null>(null);
	const isDraggingRef = useRef(false);

	latestSnapshotRef.current = {
		beforeImageUrl,
		afterImageUrl,
		beforeLabel,
		afterLabel,
		beforeShade,
		afterShade,
		clinicName,
		patientName,
		clinicalStages,
		showcasePayload,
		mode,
		splitDirection,
		splitPercent,
		blendOpacity,
		theme,
	};

	const broadcastLocalState = useCallback((updates: Partial<PresentationSyncPayload>) => {
		const msg: PresentationSyncMessage = {
			type: 'UPDATE_STATE',
			payload: { ...updates, timestamp: Date.now(), senderId: senderIdRef.current },
			senderId: senderIdRef.current,
		};
		for (const ch of channelsRef.current) {
			try {
				ch.postMessage(msg);
			} catch (err) {
				logger.warn('[usePresentationState] BroadcastChannel postMessage failed:', err);
			}
		}
		try {
			const merged = { ...latestSnapshotRef.current, ...updates };
			sessionStorage.setItem(DENTE_PRESENTATION_STORAGE_KEY, JSON.stringify(merged));
		} catch (err) {
			logger.debug('[usePresentationState] sessionStorage persist skipped:', err);
		}
	}, []);

	useEffect(() => {
		try {
			const saved = sessionStorage.getItem(DENTE_PRESENTATION_STORAGE_KEY);
			if (saved) {
				const parsedRaw: unknown = JSON.parse(saved);
				if (!isObjectRecord(parsedRaw)) return;
				if (typeof parsedRaw.beforeImageUrl === 'string' && parsedRaw.beforeImageUrl) setBeforeImageUrl(parsedRaw.beforeImageUrl);
				if (typeof parsedRaw.afterImageUrl === 'string' && parsedRaw.afterImageUrl) setAfterImageUrl(parsedRaw.afterImageUrl);
				if (typeof parsedRaw.beforeLabel === 'string' && parsedRaw.beforeLabel) setBeforeLabel(parsedRaw.beforeLabel);
				if (typeof parsedRaw.afterLabel === 'string' && parsedRaw.afterLabel) setAfterLabel(parsedRaw.afterLabel);
				if (typeof parsedRaw.beforeShade === 'string' && parsedRaw.beforeShade) setBeforeShade(parsedRaw.beforeShade);
				if (typeof parsedRaw.afterShade === 'string' && parsedRaw.afterShade) setAfterShade(parsedRaw.afterShade);
				if (typeof parsedRaw.clinicName === 'string' && parsedRaw.clinicName.trim()) setClinicName(parsedRaw.clinicName.trim());
				if (typeof parsedRaw.patientName === 'string' && parsedRaw.patientName) setPatientName(parsedRaw.patientName);
				if (Array.isArray(parsedRaw.clinicalStages)) {
					setClinicalStages(parsedRaw.clinicalStages.filter(isPresentationClinicalStage));
				}
				if (isPatientShowcasePayload(parsedRaw.showcasePayload)) setShowcasePayload(parsedRaw.showcasePayload);
				if (isComparisonMode(parsedRaw.mode)) setMode(parsedRaw.mode);
				if (isSplitDirection(parsedRaw.splitDirection)) setSplitDirection(parsedRaw.splitDirection);
				if (parsedRaw.theme === 'light' || parsedRaw.theme === 'dark') setTheme(parsedRaw.theme);
				if (typeof parsedRaw.splitPercent === 'number') setSplitPercent(parsedRaw.splitPercent);
				if (typeof parsedRaw.blendOpacity === 'number') setBlendOpacity(parsedRaw.blendOpacity);
			}
		} catch (err) {
			logger.warn('[usePresentationState] Failed to restore presentation session state', err);
		}
	}, []);

	useEffect(() => {
		if (typeof BroadcastChannel === 'undefined') return;
		const selfId = senderIdRef.current;
		const channels = [DENTE_PATIENT_DISPLAY_CHANNEL, DENTE_PRESENTATION_SYNC_CHANNEL].map(
			(name) => new BroadcastChannel(name),
		);
		channelsRef.current = channels;

		const applyPayload = (p: PresentationSyncPayload) => {
			if (p.beforeImageUrl !== undefined) setBeforeImageUrl(p.beforeImageUrl);
			if (p.afterImageUrl !== undefined) setAfterImageUrl(p.afterImageUrl);
			if (p.beforeLabel !== undefined) setBeforeLabel(p.beforeLabel);
			if (p.afterLabel !== undefined) setAfterLabel(p.afterLabel);
			if (p.beforeShade !== undefined) setBeforeShade(p.beforeShade);
			if (p.afterShade !== undefined) setAfterShade(p.afterShade);
			if (p.clinicName !== undefined) setClinicName(p.clinicName.trim());
			if (p.patientName !== undefined) setPatientName(p.patientName);
			if (Array.isArray(p.clinicalStages)) setClinicalStages(p.clinicalStages);
			if (p.showcasePayload !== undefined) setShowcasePayload(p.showcasePayload);
			if (p.mode !== undefined) setMode(p.mode);
			if (p.splitDirection !== undefined) setSplitDirection(p.splitDirection);
			if (p.theme === 'light' || p.theme === 'dark') setTheme(p.theme);
			if (typeof p.splitPercent === 'number') setSplitPercent(p.splitPercent);
			if (typeof p.blendOpacity === 'number') setBlendOpacity(p.blendOpacity);
		};

		const handleMessage = (sourceChannel: BroadcastChannel) => (e: MessageEvent<unknown>) => {
			const msg = e.data;
			if (!isPresentationSyncMessage(msg)) return;
			const msgSender = msg.senderId ?? (msg.type !== 'REQUEST_SYNC' ? msg.payload.senderId : undefined);
			if (msgSender && msgSender === selfId) return;

			if (msg.type === 'REQUEST_SYNC') {
				try {
					sourceChannel.postMessage({
						type: 'SYNC_RESPONSE',
						payload: { ...latestSnapshotRef.current, senderId: selfId },
						senderId: selfId,
					} satisfies PresentationSyncMessage);
				} catch (err) {
					logger.debug('[usePresentationState] SYNC_RESPONSE failed:', err);
				}
				return;
			}

			applyPayload(msg.payload);
		};

		for (const ch of channels) {
			ch.addEventListener('message', handleMessage(ch));
			ch.postMessage({ type: 'REQUEST_SYNC', senderId: selfId } satisfies PresentationSyncMessage);
		}
		return () => {
			for (const ch of channels) {
				ch.close();
			}
			channelsRef.current = [];
		};
	}, []);

	const updateSplit = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
		if (!sliderContainerRef.current) return;
		const r = sliderContainerRef.current.getBoundingClientRect();
		const pct = splitDirection === 'vertical' ? ((e.clientX - r.left) / r.width) * 100 : ((e.clientY - r.top) / r.height) * 100;
		const clamped = clamp(Math.round(pct), 1, 99);
		setSplitPercent(clamped);
		broadcastLocalState({ splitPercent: clamped });
	}, [splitDirection, broadcastLocalState]);

	const isLight = theme === 'light';
	const colors: PresentationColors = {
		bg: isLight ? '#f4f7f6' : '#0b1110', cardBg: isLight ? '#ffffff' : '#111918',
		viewportBg: isLight ? '#e6ecea' : '#0b1110', text: isLight ? '#111918' : '#f3f6f5',
		titleColor: isLight ? '#111918' : '#ffffff', mutedText: isLight ? '#4b5563' : '#9eb3ad',
		headerBg: isLight ? 'rgba(255, 255, 255, 0.96)' : '#111918',
		headerBorder: isLight ? 'rgba(15, 30, 27, 0.1)' : 'rgba(233, 242, 239, 0.12)',
		subBarBg: isLight ? '#f6faf8' : '#15211f',
		subBarBorder: isLight ? 'rgba(15, 30, 27, 0.08)' : 'rgba(233, 242, 239, 0.1)',
		controlsBg: isLight ? '#eef4f2' : '#15211f',
		controlsBorder: isLight ? 'rgba(15, 30, 27, 0.1)' : 'rgba(233, 242, 239, 0.12)',
		ghostBg: isLight ? '#f1f5f4' : '#172220',
		ghostBorder: isLight ? 'rgba(15, 30, 27, 0.12)' : 'rgba(233, 242, 239, 0.14)',
		ghostColor: isLight ? '#3f544f' : '#b9c9c4', frameBorder: isLight ? 'rgba(15, 30, 27, 0.12)' : 'rgba(233, 242, 239, 0.14)',
	};

	const state: PatientPresentationState = {
		beforeImageUrl, afterImageUrl, beforeLabel, afterLabel, beforeShade, afterShade,
		clinicName, patientName, clinicalStages, theme, mode, splitDirection, splitPercent, blendOpacity, isFullscreen, colors, showcasePayload,
	};

	return {
		state, setMode, setSplitDirection, setSplitPercent, setBlendOpacity, setTheme,
		setIsFullscreen, sliderContainerRef, isDraggingRef, broadcastLocalState, updateSplit,
	};
}
