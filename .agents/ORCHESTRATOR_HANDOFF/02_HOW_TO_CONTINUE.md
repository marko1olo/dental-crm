# Как продолжить работу наследнику (пошагово)

0. Прочитай `00_PHILOSOPHY.md`, затем `01_STATE_2026-12-16.md` (снапшот может устареть — сверь с живым состоянием). Прочитай дерево задач: `obvious tasks list --status=pending/in_progress` под корнем `todo_Jf7IT02d`.
1. Сверь голову: `git fetch origin main release/audit-fix-waves && git log --oneline -3` обоих. Всё, что слито в release после `399a06e5`, догони в main merge-коммитом (правило владельца: «всё в мейн»).
2. Пройди таблицу «Хвосты» из снапшота: каждый пункт — живая задача в дереве. Открытые PR (#760, #765 и появившиеся новые): убедись, что репродюсеры зелёные в PR-боди → `gh pr ready <n>` → `gh pr merge <n> --squash --admin`. Если pending-проверки — жди терминала, потом мерж.
3. Конфликт `sanitary-baseline.json` при ребейзах — бери min(limits)/max(floors), это чинит за минуту (см. 00_PHILOSOPHY.md §4).
4. Пустые воркеры (воркер ответил needs_input/умер) — `tasks.steer` с конкретикой, а не новый тикет. Стейдж-задачи снимай явным `tasks start` после мержа блокера.
5. Новые находки от воркеров — отдельный тикет с правилами OD-1 из брифа C-кластера (ветка, запретные файлы, репродюсер, футер PR). Футер PR обязателен в каждом PR:
   `🔗 [Obvious Project](https://app.obvious.ai/p/dente-crm-b4t66jzo) · 🧵 [Obvious Thread](https://app.obvious.ai/p/dente-crm-b4t66jzo?thread=th_JaWBxddh) · 🔀 [Obvious PR Artifact](https://app.obvious.ai/prs?prRef=dente-crm-s1s23-task:todo_Jf7IT02d)`
6. Когда ВСЕ PR волн слиты: закрой финальную задачу `todo_K721uNmG` — зачистка слитых веток (git branch -r --merged → gh api -X DELETE), проверка main. Никогда не удаляй незалитые ветки.
7. Не трогай: S23-08 (калькулятор анестезии — до вердикта Создателя), KNOWN_DEAD_ROUTES+, `deploy/rf-prod/.env.prod.example`, `bun.lock`.
8. Операционные грабли: /tmp tmpfs мал (клоны в /home/user/work); push rejected → merge origin/main и повтор; таймеры реконсиляции ставь, если уходишь в ожидание (wake-сигналы CI тоже будят).
