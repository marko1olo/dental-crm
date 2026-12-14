import React, { useEffect } from 'react';
import { Camera, CheckCircle2, Clock, Sparkles } from 'lucide-react';
import { ClinicBrandingProvider } from '../../providers/ClinicBrandingProvider';
import { PatientShowcaseStudio } from '../../features/treatment-plans/showcase';
import type { PatientShowcasePayload } from '../../features/treatment-plans/showcase/types';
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
	initialMode?: PresentationComparisonMode; onClose?: () => void;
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
				onModeChange={(m) => { setMode(m); broadcastLocalState({ mode: m }); }}
				onThemeToggle={() => {
					const nextTheme = state.theme === 'light' ? 'dark' : 'light';
					setTheme(nextTheme);
					broadcastLocalState({ theme: nextTheme });
				}}
				onFullscreenToggle={onToggleFs}
				onClose={() => (props.onClose ? props.onClose() : window.close())}
			/>
			<PresentationSubBar
				state={effectiveState}
				onSplitDirectionToggle={() => {
					const next = state.splitDirection === 'vertical' ? 'horizontal' : 'vertical';
					setSplitDirection(next);
					broadcastLocalState({ splitDirection: next });
				}}
				onBlendOpacityChange={(val) => { setBlendOpacity(val); broadcastLocalState({ blendOpacity: val }); }}
			/>
			<main style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: state.colors.viewportBg, padding: '12px 16px', gap: '12px' }}>
				{isEmpty ? (
					<div
						data-testid="presentation-empty-state"
						style={{
							display: 'flex',
							flexDirection: 'column',
							alignItems: 'center',
							justifyContent: 'center',
							gap: '16px',
							padding: '32px',
							textAlign: 'center',
							borderRadius: '16px',
							border: `2px dashed ${state.colors.frameBorder}`,
							maxWidth: '480px',
						}}
					>
						<div
							style={{
								width: '64px',
								height: '64px',
								borderRadius: '50%',
								backgroundColor: 'var(--primary-soft, rgba(13, 148, 136, 0.15))',
								color: 'var(--primary, #0d9488)',
								display: 'flex',
								alignItems: 'center',
								justifyContent: 'center',
							}}
						>
							<Camera size={32} />
						</div>
						<h3 style={{ fontSize: '18px', fontWeight: 700, margin: 0, color: state.colors.text }}>
							Снимки для презентации пациенту не загружены
						</h3>
						<p style={{ fontSize: '13px', margin: 0, color: state.colors.mutedText, lineHeight: '1.6' }}>
							Загрузите фотографии в клинический фотопротокол карточки пациента для демонстрации результатов До / После на внешнем экране.
						</p>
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
												borderColor: isActive ? 'var(--primary, #0d9488)' : state.colors.frameBorder,
												color: state.colors.text,
											}}
											className="rounded-xl border px-3.5 py-2.5 flex items-start gap-2.5 shadow-xs"
										>
											<span
												style={{
													color: isDone || isActive ? 'var(--primary, #0d9488)' : state.colors.mutedText,
												}}
												className="mt-0.5 shrink-0"
											>
												{isDone ? <CheckCircle2 size={16} /> : isActive ? <Sparkles size={16} /> : <Clock size={16} />}
											</span>
											<div className="min-w-0">
												{stage.durationLabel && (
													<div style={{ color: isActive ? 'var(--accent-text, #0d9488)' : state.colors.mutedText }} className="text-[11px] font-semibold">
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
