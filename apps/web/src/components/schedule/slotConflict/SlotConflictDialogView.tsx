import React from "react";
import { Zap } from "lucide-react";
import { DenteButton, ResponsiveModalSurface } from "../../ui";

export interface SlotConflictDialogViewProps {
	readonly modalRef: React.RefObject<HTMLDivElement | null>;
	readonly isDoctorConflict: boolean;
	readonly isChairConflict: boolean;
	readonly onClose: () => void;
	readonly onOverbook?: (() => void) | undefined;
	readonly children: React.ReactNode;
}

export const SlotConflictDialogView: React.FC<SlotConflictDialogViewProps> = ({
	modalRef,
	isDoctorConflict,
	isChairConflict,
	onClose,
	onOverbook,
	children,
}) => {
	const title = isDoctorConflict
		? "Врач занят в это время"
		: isChairConflict
			? "Кресло занято в это время"
			: "Выбранное время уже занято";

	return (
		<ResponsiveModalSurface
			open
			onClose={onClose}
			title={title}
			subtitle="Сдвиньте время, перенесите на свободное кресло или запишите внахлёст (острая боль)"
			size="md"
			mobilePresentation="bottom-sheet"
			testId="slot-conflict-modal"
			footer={
				<div className="flex flex-wrap items-center justify-between gap-3 w-full">
					<div className="flex items-center gap-2">
						<DenteButton variant="secondary" size="md" onClick={onClose}>
							Отмена
						</DenteButton>
						<span className="text-[11px] text-[var(--ink-muted)] hidden sm:inline">
							Выберите действие для разрешения
						</span>
					</div>

					{onOverbook && (
						<DenteButton
							variant="primary"
							size="md"
							clinicalAutonomy
							data-testid="slot-conflict-overbook-btn"
							onClick={() => {
								onOverbook();
								onClose();
							}}
							title="Записать в это же время (совмещение слотов для острой боли)"
							leftIcon={<Zap />}
						>
							Записать всё равно (острая боль)
						</DenteButton>
					)}
				</div>
			}
		>
			<div ref={modalRef}>{children}</div>
		</ResponsiveModalSurface>
	);
};
