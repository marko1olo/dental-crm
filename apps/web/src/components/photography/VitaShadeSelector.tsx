import React, { useState, useMemo } from 'react';
import { ArrowRight, Send } from 'lucide-react';
import {
	VitaSystemType,
	VITA_CLASSICAL_SHADES,
	VITA_3D_MASTER_SHADES,
	calculateShadeDelta,
	getVitaShadeByCode,
} from './vitaShadesCatalog';
import { getStratificationPreset } from '../lab/labShadesData';
import { VitaStratificationPanel } from './VitaStratificationPanel';
import { VitaShadeSwatches } from './VitaShadeSwatches';
import { showToast } from '../GlobalToast';
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { DenteButton } from '../ui/DenteButton';
import { DenteInput } from '../ui/DenteInput';

export interface VitaStratificationState {
	cervical: string;
	body: string;
	incisal: string;
	stump?: string;
}

export interface VitaShadeSelectorProps {
	beforeShadeCode?: string;
	afterShadeCode?: string;
	onBeforeShadeChange: (code: string) => void;
	onAfterShadeChange: (code: string) => void;
	compact?: boolean;
	beforeStratification?: VitaStratificationState;
	afterStratification?: VitaStratificationState;
	onBeforeStratificationChange?: (strat: VitaStratificationState) => void;
	onAfterStratificationChange?: (strat: VitaStratificationState) => void;
}

export interface LabShadePresetPayload {
	readonly beforeShade: string;
	readonly afterShade: string;
	readonly stratification: VitaStratificationState;
	readonly date: string;
}

export function transferVitaShadeToLab({
	beforeShadeCode,
	afterShadeCode,
	stratification,
}: {
	beforeShadeCode: string;
	afterShadeCode: string;
	stratification: VitaStratificationState;
}): LabShadePresetPayload {
	const payload: LabShadePresetPayload = {
		beforeShade: beforeShadeCode,
		afterShade: afterShadeCode,
		stratification,
		date: new Date().toISOString(),
	};
	if (typeof localStorage !== "undefined") {
		localStorage.setItem("dente_active_lab_shade_preset", JSON.stringify(payload));
	}
	emitClinicEvent("lab:apply-shade", payload);
	showToast(
		afterShadeCode
			? `Оттенок VITA ${afterShadeCode} передан в заказ ЗТЛ`
			: "Оттенок VITA передан в заказ ЗТЛ",
		"success",
		3000,
	);
	return payload;
}

export const VitaShadeSelector: React.FC<VitaShadeSelectorProps> = ({
	beforeShadeCode = '',
	afterShadeCode = '',
	onBeforeShadeChange,
	onAfterShadeChange,
	compact = false,
	beforeStratification,
	afterStratification,
	onBeforeStratificationChange,
	onAfterStratificationChange,
}) => {
	const [activeSystem, setActiveSystem] = useState<VitaSystemType>('classical');
	const [activeTarget, setActiveTarget] = useState<'before' | 'after'>('after');
	const [searchQuery, setSearchQuery] = useState('');
	const [showStrat, setShowStrat] = useState(false);

	const [localBeforeStrat, setLocalBeforeStrat] = useState<VitaStratificationState>(() =>
		beforeStratification ||
		(beforeShadeCode
			? { ...getStratificationPreset(beforeShadeCode, 'natural'), stump: '' }
			: { cervical: '', body: '', incisal: '', stump: '' }),
	);
	const [localAfterStrat, setLocalAfterStrat] = useState<VitaStratificationState>(() =>
		afterStratification ||
		(afterShadeCode
			? { ...getStratificationPreset(afterShadeCode, 'natural'), stump: '' }
			: { cervical: '', body: '', incisal: '', stump: '' }),
	);

	const currentBefore = useMemo(() => (beforeShadeCode ? getVitaShadeByCode(beforeShadeCode) ?? null : null), [beforeShadeCode]);
	const currentAfter = useMemo(() => (afterShadeCode ? getVitaShadeByCode(afterShadeCode) ?? null : null), [afterShadeCode]);
	const delta = useMemo(
		() => (currentBefore && currentAfter ? calculateShadeDelta(currentBefore, currentAfter) : null),
		[currentBefore, currentAfter],
	);

	const shades = activeSystem === 'classical' ? VITA_CLASSICAL_SHADES : VITA_3D_MASTER_SHADES;
	const selectedCode = activeTarget === 'before' ? beforeShadeCode : afterShadeCode;
	const activeStrat = activeTarget === 'before' ? (beforeStratification || localBeforeStrat) : (afterStratification || localAfterStrat);

	const updateStrat = (updates: Partial<VitaStratificationState>) => {
		if (activeTarget === 'before') {
			const next = { ...(beforeStratification || localBeforeStrat), ...updates };
			setLocalBeforeStrat(next);
			onBeforeStratificationChange?.(next);
		} else {
			const next = { ...(afterStratification || localAfterStrat), ...updates };
			setLocalAfterStrat(next);
			onAfterStratificationChange?.(next);
		}
	};

	const handleTransferToLab = () => {
		transferVitaShadeToLab({
			beforeShadeCode,
			afterShadeCode,
			stratification: activeStrat,
		});
	};

	return (
		<div className="vita-shade-selector-root" style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
			<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
				<div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
					<DenteButton type="button" variant="secondary" size="sm" className={`photo-touch-btn min-w-[44px] text-xs ${activeTarget === 'before' ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : ''}`} onClick={() => setActiveTarget('before')}>До: {beforeShadeCode || '—'}</DenteButton>
					<ArrowRight size={14} />
					<DenteButton type="button" variant="secondary" size="sm" className={`photo-touch-btn min-w-[44px] text-xs ${activeTarget === 'after' ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : ''}`} onClick={() => setActiveTarget('after')}>После: {afterShadeCode || '—'}</DenteButton>
					<span style={{ fontSize: '11px', padding: '2px 6px', borderRadius: '4px', background: 'var(--surface, #f1f5f9)', fontWeight: 700 }}>ΔE: {delta ? delta.deltaE00.toFixed(1) : '—'}</span>
				</div>
				<div style={{ display: 'flex', gap: '4px' }}>
					<DenteButton type="button" variant="secondary" size="sm" className={`photo-touch-btn min-w-[44px] text-xs ${activeSystem === 'classical' ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : ''}`} onClick={() => setActiveSystem('classical')}>Classical</DenteButton>
					<DenteButton type="button" variant="secondary" size="sm" className={`photo-touch-btn min-w-[44px] text-xs ${activeSystem === '3d_master' ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : ''}`} onClick={() => setActiveSystem('3d_master')}>3D-Master</DenteButton>
					<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn min-w-[44px] text-xs font-bold" data-testid="btn-transfer-vita-to-lab" onClick={handleTransferToLab} leftIcon={<Send size={13} />}>В ЗТЛ</DenteButton>
				</div>
			</div>

			<div className="flex gap-2 items-center">
				<DenteInput
					placeholder="Поиск оттенка (A2, 2M2, BL2)..."
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					className="flex-1"
				/>
				<DenteButton type="button" variant="secondary" size="sm" className={`photo-touch-btn min-w-[44px] text-xs ${showStrat ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : ''}`} onClick={() => setShowStrat(!showStrat)}>Стратификация</DenteButton>
			</div>

			{showStrat && <VitaStratificationPanel strat={activeStrat} onChange={updateStrat} />}

			<VitaShadeSwatches shades={shades} selectedCode={selectedCode} onSelect={(c) => (activeTarget === 'before' ? onBeforeShadeChange(c) : onAfterShadeChange(c))} searchQuery={searchQuery} />
		</div>
	);
};

export default VitaShadeSelector;
