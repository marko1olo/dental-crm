/**
 * Emergency Tabs Bar (Layer 4)
 * Two canonical tabs: Dispatcher cheat sheet and First-line emergency kit.
 */

import React from 'react';
import { PhoneCall, Syringe } from 'lucide-react';
import { DenteButton } from '../../ui';

interface EmergencyTabsBarProps {
	activeTab: 'cheatsheet' | 'kit';
	setActiveTab: (tab: 'cheatsheet' | 'kit') => void;
}

export function EmergencyTabsBar({ activeTab, setActiveTab }: EmergencyTabsBarProps) {
	return (
		<div className="emergency-tabs-bar" role="tablist" aria-label="Вкладки экстренной помощи">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				role="tab"
				aria-selected={activeTab === 'cheatsheet'}
				className={`emergency-tab-btn ${activeTab === 'cheatsheet' ? 'active-cheatsheet' : ''}`}
				onClick={() => setActiveTab('cheatsheet')}
				data-testid="emergency-tab-cheatsheet"
				leftIcon={<PhoneCall size={18} />}
			>
				<span className="max-sm:hidden">Шпаргалка для диспетчера 112 / 103</span>
				<span className="sm:hidden">Диспетчер 112/103</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				role="tab"
				aria-selected={activeTab === 'kit'}
				className={`emergency-tab-btn ${activeTab === 'kit' ? 'active-kit' : ''}`}
				onClick={() => setActiveTab('kit')}
				data-testid="emergency-tab-kit"
				leftIcon={<Syringe size={18} />}
			>
				<span className="max-sm:hidden">Состав аптечки и дозировки 1-й линии</span>
				<span className="sm:hidden">Аптечка 1-й линии</span>
			</DenteButton>
		</div>
	);
}
