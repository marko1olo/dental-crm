import React from "react";
import { DenteEmptyState } from "../ui/DenteEmptyState";

export const PendingOnlineBookingsEmptyState: React.FC = () => (
	<DenteEmptyState
		illustration="schedule"
		title="Все онлайн-заявки подтверждены"
		description="Ожидающих подтверждения записей нет. Новые заявки с сайта появятся здесь автоматически."
	/>
);
