/**
 * DENTE Dental CRM — Patient Presentation Screen & Multi-Display Sync Protocol
 *
 * Mandate Compliance:
 * - Mandate 8e: Doctor Autonomy (0 disabled buttons, non-blocking flow)
 * - Mandate 8k: Anti-Simulator Law (Rapid Before/After Comparison & Presentation)
 * - Clinical Isolation: 0 prices, 0 clinical notes, 0 CRM toolbars on patient display
 * - Real-time synchronization via BroadcastChannel across browser tabs and secondary monitors
 */

import type { PatientShowcasePayload } from '../../features/treatment-plans/showcase/types';
import { clientLogger } from '../../services/logging/clientLogger';

export const DENTE_PATIENT_DISPLAY_CHANNEL = 'dente-patient-display';
export const DENTE_PRESENTATION_SYNC_CHANNEL = 'dente_presentation_sync';
export const DENTE_PRESENTATION_STORAGE_KEY = 'dente_presentation_cached_state';

export type PresentationComparisonMode = 'split' | 'side_by_side' | 'blend';
export type PresentationSplitDirection = 'vertical' | 'horizontal';

export interface PresentationClinicalStage {
	readonly id: string;
	readonly title: string;
	readonly status: 'done' | 'active' | 'planned';
	readonly durationLabel?: string | undefined;
}

export interface PresentationSyncPayload {
	beforeImageUrl?: string | undefined;
	afterImageUrl?: string | undefined;
	beforeLabel?: string | undefined;
	afterLabel?: string | undefined;
	beforeShade?: string | undefined;
	afterShade?: string | undefined;
	splitPercent?: number | undefined;
	blendOpacity?: number | undefined;
	mode?: PresentationComparisonMode | undefined;
	splitDirection?: PresentationSplitDirection | undefined;
	theme?: 'dark' | 'light' | undefined;
	clinicName?: string | undefined;
	patientName?: string | undefined;
	clinicalStages?: readonly PresentationClinicalStage[] | undefined;
	zoomScale?: number | undefined;
	showcasePayload?: PatientShowcasePayload | undefined;
	timestamp?: number | undefined;
	senderId?: string | undefined;
}

export type PresentationSyncMessage =
	| { type: 'UPDATE_STATE'; payload: PresentationSyncPayload; senderId?: string | undefined }
	| { type: 'REQUEST_SYNC'; senderId?: string | undefined }
	| { type: 'SYNC_RESPONSE'; payload: PresentationSyncPayload; senderId?: string | undefined };

export function broadcastPatientDisplayPayload(
	payload: Partial<PresentationSyncPayload>,
	senderId?: string,
): void {
	if (typeof BroadcastChannel === 'undefined') return;
	const message: PresentationSyncMessage = {
		type: 'UPDATE_STATE',
		payload: { ...payload, timestamp: payload.timestamp ?? Date.now(), ...(senderId ? { senderId } : {}) },
		...(senderId ? { senderId } : {}),
	};
	for (const channelName of [DENTE_PATIENT_DISPLAY_CHANNEL, DENTE_PRESENTATION_SYNC_CHANNEL]) {
		try {
			const channel = new BroadcastChannel(channelName);
			channel.postMessage(message);
			channel.close();
		} catch (err: unknown) {
			clientLogger.debug('BroadcastChannel unavailable in current browser context', err, { module: 'presentationSyncProtocol' });
		}
	}
}

/**
 * Checks whether current URL is requesting the patient presentation screen.
 */
export function isPatientPresentationRoute(): boolean {
	if (typeof window === 'undefined') return false;
	const search = window.location.search || '';
	const hash = window.location.hash || '';
	const pathname = window.location.pathname || '';

	return (
		pathname === '/chairside/patient-presentation' ||
		pathname === '/patient-presentation' ||
		search.includes('view=patient-presentation') ||
		search.includes('presentation=1') ||
		search.includes('presentation=patient') ||
		hash.includes('patient-presentation') ||
		hash.includes('presentation')
	);
}

/**
 * Opens the standalone patient presentation window on a secondary monitor or TV.
 */
export function openPatientPresentationWindow(
	initialState?: Partial<PresentationSyncPayload>,
): Window | null {
	if (typeof window === 'undefined') return null;

	if (initialState) {
		try {
			sessionStorage.setItem(
				DENTE_PRESENTATION_STORAGE_KEY,
				JSON.stringify(initialState),
			);
		} catch (err: unknown) {
			clientLogger.warn('Failed persisting presentation state to localStorage', err, { module: 'presentationSyncProtocol' });
		}
	}

	const url = `${window.location.origin}${window.location.pathname}?view=patient-presentation#presentation`;
	const win = window.open(
		url,
		'dente_patient_display',
		'width=1440,height=900,menubar=no,toolbar=no,location=no,status=no,resizable=yes',
	);

	// Broadcast across both canonical "dente-patient-display" and legacy "dente_presentation_sync" channels
	if (initialState && typeof BroadcastChannel !== 'undefined') {
		broadcastPatientDisplayPayload(initialState);
	}

	return win;
}
