import { RefreshCw } from "lucide-react";
import React from "react";

export const MobileAiAnalyzingModal: React.FC<{
	isAnalyzingAI?: boolean | undefined;
}> = ({ isAnalyzingAI }) => {
	if (!isAnalyzingAI) return null;
	return (
		<div
			className="absolute inset-0 bg-black/75 backdrop-blur-xs flex flex-col items-center justify-center text-center p-4 z-40"
			data-testid="mobile-ai-analyzing-modal"
		>
			<div className="w-12 h-12 rounded-2xl bg-[rgba(94,234,212,0.18)] border border-[rgba(94,234,212,0.40)] flex items-center justify-center text-[var(--palette-teal-200)] animate-spin mb-3">
				<RefreshCw size={24} />
			</div>
			<div className="text-sm font-bold text-white mb-1">
				Анализ рентгеновского снимка...
			</div>
			<div className="text-xs text-slate-400">
				Выявление кариеса дентина, периапикальных очагов и резорбции
			</div>
		</div>
	);
};
