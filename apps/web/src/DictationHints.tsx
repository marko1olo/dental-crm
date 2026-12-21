interface DictationHintsProps {
	isVisible: boolean;
	type: "schedule" | "patient" | "visit" | "payment";
}

export function DictationHints({ isVisible, type }: DictationHintsProps) {
	if (!isVisible) return null;

	return (
		<div className="smart-ai-hints-popup">
			<p>Примеры команд голосом</p>

			{type === "schedule" && (
				<ul>
					<li>
						<strong>Записать:</strong> «Запиши Иванова к Смирнову завтра в 14:30 на чистку»
					</li>
					<li>
						<strong>Отменить:</strong> «Отмени запись Петрова на завтра»
					</li>
					<li>
						<strong>Заметка:</strong> «Заметка: пациент переживает перед уколом»
					</li>
				</ul>
			)}

			{type === "patient" && (
				<ul>
					<li>
						<strong>Новая карта:</strong> «Новый пациент Иванов Иван, 12 мая 1990, телефон 8 999 123 45 67»
					</li>
					<li>
						<strong>Пометка:</strong> «Пометка: аллергия на лидокаин»
					</li>
				</ul>
			)}

			{type === "visit" && (
				<ul>
					<li>Называйте номера зубов: «45 зуб», «восьмёрки снизу».</li>
					<li>
						Начинайте разделы со слов{" "}
						<strong>Жалобы, Объективно, Диагноз, Лечение</strong>.
					</li>
					<li>
						Пример: «Жалобы на боль в 45 зубе. Диагноз: средний кариес».
					</li>
				</ul>
			)}

			{type === "payment" && (
				<ul>
					<li>
						<strong>Сумма:</strong> «Оплата 15 000»
					</li>
					<li>
						<strong>Способ:</strong> «картой», «наличными» или «СБП»
					</li>
					<li>
						<strong>Вычет:</strong> «оформи вычет», «код 1»
					</li>
				</ul>
			)}
		</div>
	);
}
