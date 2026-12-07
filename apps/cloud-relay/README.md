# `@dental/cloud-relay` — WebSocket-ретранслятор и шлюз гибридных филиалов

Лёгкий серверный пакет (`ws`, `zod`) для безопасного маршрутизированного обмена между локальными узлами клиник и публичным контуром (онлайн-запись, ретрансляция событий филиалов без прямого открытия локальной БД в интернет).

---

## Команды

Запуск из корня монорепозитория:

```bash
# Сборка
npm run build -w @dental/cloud-relay

# Проверка типов (исходники и тесты)
npm run typecheck -w @dental/cloud-relay
npm run typecheck:tests -w @dental/cloud-relay

# Запуск собранного релея
npm run start -w @dental/cloud-relay

# Тесты
npm run test -w @dental/cloud-relay
```

---

## Развёртывание

Описание VPS-стека с `caddy`, `cloud-relay`, `booking-server` и `redis` находится в [`deploy/README.md`](../../deploy/README.md) и [`deploy/docker-compose.prod.yml`](../../deploy/docker-compose.prod.yml).
