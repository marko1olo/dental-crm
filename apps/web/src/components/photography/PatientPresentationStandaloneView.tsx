import React, { useEffect } from 'react';
import { Camera, CheckCircle2, Clock, Sparkles, Upload } from 'lucide-react';
import { ClinicBrandingProvider } from '../../providers/ClinicBrandingProvider';
import { PatientShowcaseStudio } from '../../features/treatment-plans/showcase';
import type { PatientShowcasePayload } from '../../features/treatment-plans/showcase/types';
import { DenteButton } from '../ui/DenteButton';
import { logger } from '../../utils/logger';
import { PresentationClinicalStage, PresentationComparisonMode } from './presentationSyncProtocol';
import { usePresentationState } from './presentation/usePresentationState';
import { PresentationHeader } from './presentation/PresentationHeader';
import { PresentationSubBar } from './presentation/PresentationSubBar';
import { PresentationSplitViewport } from './presentation/PresentationSplitViewport';
import { PresentationSideBySideViewport } from './presentation/PresentationSideBySideViewport';
import { PresentationBlendViewport } from './presentation/PresentationBlendViewport';

export interface PatientPresentationStandaloneViewProps {
	initialBeforeImageUrl?: string; initialAfterImageUrl?: string;
	initialBeforeLabel?: string; initialAfterLabel?: string;
	initialBeforeShade?: string; initialAfterShade?: string;
	initialClinicName?: string; initialPatientName?: string;
	initialClinicalStages?: readonly PresentationClinicalStage[];
	initialShowcasePayload?: PatientShowcasePayload | undefined;
	initialMode?: PresentationComparisonMode;
	onClose?: () => void;
	onOpenPhotoProtocol?: (() => void) | undefined;
}

function resolvePresentationPatientId(): string | null {
	if (typeof window === 'undefined') return null;
	const searchParams = new URLSearchParams(window.location.search || '');
	const rawHash = window.location.hash || '';
	const hashQuery = rawHash.includes('?') ? rawHash.slice(rawHash.indexOf('?') + 1) : '';
	const hashParams = new URLSearchParams(hashQuery);
	const patientId = hashParams.get('patientId') || searchParams.get('patientId');
	return patientId && patientId.trim().length > 0 ? patientId.trim() : null;
}

export const PatientPresentationStandaloneView: React.FC<PatientPresentationStandaloneViewProps> = (props) => {
	const {
		state, setMode, setSplitDirection, setBlendOpacity, setTheme,
		setIsFullscreen, sliderContainerRef, isDraggingRef, broadcastLocalState, updateSplit,
	} = usePresentationState(props);

	useEffect(() => {
		const handleFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
		document.addEventListener('fullscreenchange', handleFs);
		return () => document.removeEventListener('fullscreenchange', handleFs);
	}, [setIsFullscreen]);

	const effectiveState = state;
	const isEmpty = !state.beforeImageUrl && !state.afterImageUrl;

	const onOpenPhotoProtocol = () => {
		if (props.onOpenPhotoProtocol) {
			props.onOpenPhotoProtocol();
			return;
		}
		if (typeof window === 'undefined') return;
		const patientId = resolvePresentationPatientId();
		const nextQuery = `?photo-protocol=1${patientId ? `&patientId=${encodeURIComponent(patientId)}` : ''}`;
		const nextUrl = `${window.location.origin}/${nextQuery}#visit`;
		window.location.assign(nextUrl);
	};

	const onToggleFs = () => {
		if (!document.fullscreenElement) {
			document.documentElement.requestFullscreen().catch((err: unknown) => {
				logger.warn('[PatientPresentation] Fullscreen enter failed', err);
			});
			setIsFullscreen(true);
		} else {
			document.exitFullscreen().catch((err: unknown) => {
				logger.warn('[PatientPresentation] Fullscreen exit failed', err);
			});
			setIsFullscreen(false);
		}
	};

	if (state.showcasePayload) {
		return (
			<ClinicBrandingProvider
				initialBranding={
					state.showcasePayload.branding ??
					(state.clinicName ? { clinicName: state.clinicName } : undefined)
				}
				mode="standalone"
				scopeToContainer
			>
				<div
					data-testid="patient-presentation-view"
					data-fullscreen-backdrop="true"
					className="dente-patient-presentation-root fixed inset-0 z-[100] overflow-y-auto p-4 sm:p-6"
					style={{
						backgroundColor: state.colors.bg,
						color: state.colors.text,
					}}
				>
					<PatientShowcaseStudio
						payload={state.showcasePayload}
						showSecondDisplayControl={false}
					/>
				</div>
			</ClinicBrandingProvider>
		);
	}

	return (
		<ClinicBrandingProvider
			initialBranding={state.clinicName ? { clinicName: state.clinicName } : undefined}
			mode="standalone"
			scopeToContainer
		>
		<div
			data-testid="patient-presentation-view"
			data-fullscreen-backdrop="true"
			className="dente-patient-presentation-root fixed inset-0 z-[100] flex flex-col overflow-hidden select-none"
			style={{
				backgroundColor: state.colors.bg,
				color: state.colors.text,
				fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
			}}
		>
			<PresentationHeader
				state={effectiveState}
				isEmpty={isEmpty}
				onModeChange={(m) => { setMode(m); broadcastLocalState({ mode: m }); }}
				onThemeToggle={() => {
					const nextTheme = state.theme === 'light' ? 'dark' : 'light';
					setTheme(nextTheme);
					broadcastLocalState({ theme: nextTheme });
				}}
				onFullscreenToggle={onToggleFs}
				onClose={() => (props.onClose ? props.onClose() : window.close())}
			/>
			{!isEmpty ? (
				<PresentationSubBar
					state={effectiveState}
					onSplitDirectionToggle={() => {
						const next = state.splitDirection === 'vertical' ? 'horizontal' : 'vertical';
						setSplitDirection(next);
						broadcastLocalState({ splitDirection: next });
					}}
					onBlendOpacityChange={(val) => { setBlendOpacity(val); broadcastLocalState({ blendOpacity: val }); }}
				/>
			) : null}
			<main
				className="flex-1 relative flex flex-col items-center justify-center overflow-hidden p-4 sm:p-8 gap-3"
				style={{ backgroundColor: state.colors.viewportBg }}
			>
				{isEmpty ? (
					<div
						data-testid="presentation-empty-state"
						className="flex flex-col w-full max-w-[920px] h-full md:h-auto justify-between md:justify-center gap-5"
					>
						<div
							aria-hidden="true"
							className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-5 w-full mt-2 md:mt-0"
						>
							<div
								className="h-44 sm:h-72 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 p-6"
								style={{
									backgroundColor: state.colors.cardBg,
									borderColor: state.colors.frameBorder,
								}}
							>
								<Camera size={28} style={{ color: state.colors.mutedText }} className="opacity-60" />
								<span className="text-sm font-semibold" style={{ color: state.colors.mutedText }}>
									До лечения
								</span>
							</div>
							<div
								className="hidden sm:flex h-72 rounded-2xl border-2 border-dashed flex-col items-center justify-center gap-2 p-6"
								style={{
									backgroundColor: state.colors.cardBg,
									borderColor: state.colors.frameBorder,
								}}
							>
								<Camera size={28} style={{ color: state.colors.mutedText }} className="opacity-60" />
								<span className="text-sm font-semibold" style={{ color: state.colors.mutedText }}>
									После лечения
								</span>
							</div>
						</div>

						<div
							className="flex flex-col items-center text-center gap-3 p-5 sm:p-6 rounded-2xl border w-full max-w-[600px] mx-auto shadow-xs mt-auto md:mt-0 mb-[max(8px,env(safe-area-inset-bottom))] md:mb-0"
							style={{
								backgroundColor: state.colors.cardBg,
								borderColor: state.colors.frameBorder,
							}}
						>
							<div className="space-y-1">
								<h2 className="text-lg font-bold m-0 leading-snug" style={{ color: state.colors.text }}>
									Снимков для показа пока нет
								</h2>
								<p className="text-sm m-0 leading-relaxed" style={{ color: state.colors.mutedText }}>
									Добавьте кадры «до» и «после» в фотопротокол — они сразу появятся здесь для сравнения.
								</p>
							</div>
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={onOpenPhotoProtocol}
								leftIcon={<Upload size={16} className="shrink-0" />}
								className="max-md:w-full max-md:min-h-[48px] max-md:h-12 mt-1"
								data-testid="btn-presentation-open-photo-protocol"
							>
								Открыть фотопротокол
							</DenteButton>
							<p className="text-xs m-0" style={{ color: state.colors.mutedText }}>
								Подойдут файлы с компьютера или съёмка с камеры телефона.
							</p>
						</div>
					</div>
				) : (
					<>
						<div style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
							{state.mode === 'split' && (
								<PresentationSplitViewport
									state={effectiveState} sliderContainerRef={sliderContainerRef}
									onPointerDown={(e) => {
										isDraggingRef.current = true;
										if (e.currentTarget instanceof Element) {
											try {
												e.currentTarget.setPointerCapture(e.pointerId);
											} catch (err) {
												logger.debug('[PatientPresentation] setPointerCapture warning', err);
											}
										}
										updateSplit(e);
									}}
									onPointerMove={(e) => { if (isDraggingRef.current) updateSplit(e); }}
									onPointerUp={(e) => {
										isDraggingRef.current = false;
										if (e.currentTarget instanceof Element) {
											try {
												if (e.currentTarget.hasPointerCapture(e.pointerId)) {
													e.currentTarget.releasePointerCapture(e.pointerId);
												}
											} catch (err) {
												logger.debug('[PatientPresentation] releasePointerCapture warning', err);
											}
										}
									}}
								/>
							)}
							{state.mode === 'side_by_side' && <PresentationSideBySideViewport state={effectiveState} />}
							{state.mode === 'blend' && <PresentationBlendViewport state={effectiveState} />}
						</div>
						{state.clinicalStages.length > 0 && (
							<section
								aria-label="Этапы преображения улыбки"
								data-testid="presentation-clinical-stages"
								className="w-full max-w-[1360px] grid grid-cols-1 md:grid-cols-3 gap-2.5 shrink-0"
							>
								{state.clinicalStages.map((stage) => {
									const isActive = stage.status === 'active';
									const isDone = stage.status === 'done';
									return (
										<div
											key={stage.id}
											style={{
												backgroundColor: state.colors.cardBg,
												borderColor: isActive ? 'var(--primary)' : state.colors.frameBorder,
												color: state.colors.text,
											}}
											className="rounded-xl border px-3.5 py-2.5 flex items-start gap-2.5 shadow-xs"
										>
											<span
												style={{
													color: isDone || isActive ? 'var(--primary-text)' : state.colors.mutedText,
												}}
												className="mt-0.5 shrink-0"
											>
												{isDone ? <CheckCircle2 size={16} /> : isActive ? <Sparkles size={16} /> : <Clock size={16} />}
											</span>
											<div className="min-w-0">
												{stage.durationLabel && (
													<div style={{ color: isActive ? 'var(--primary-text)' : state.colors.mutedText }} className="text-[11px] font-semibold">
														{stage.durationLabel}
													</div>
												)}
												<div className="text-xs font-semibold leading-snug">{stage.title}</div>
											</div>
										</div>
									);
								})}
							</section>
						)}
					</>
				)}
			</main>
		</div>
		</ClinicBrandingProvider>
	);
};

export default PatientPresentationStandaloneView;
