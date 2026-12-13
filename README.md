# Сайт «Код счастливой жизни»

Статический сайт тренингов Марины Степановой (флагманская программа — «Колесо успеха»). Репозиторий и адрес пока называются `koleso-uspeha` — их можно переименовать позже (Settings → Repository name), но тогда изменятся все ссылки в роликах.

Единственный контакт для покупки — Марина, Telegram @MarinaNew. Каждая кнопка «Купить» открывает `https://t.me/MarinaNew?text=…` с готовым текстом под конкретный продукт (с ценой, если она указана, и источником из UTM-метки); текст дополнительно копируется в буфер обмена. Хостинг — GitHub Pages (ветка `main`, корень).

## Как менять цены, даты, контакты
Всё — в одном файле **`assets/config.js`** (редактируется прямо на GitHub: открыть файл → ✏️ → Commit). Пустое значение = заглушка «Цена уточняется» / «Дата уточняется».

### Что нужно заполнить
| Поле в config.js | Что это |
|---|---|
| `prices.koleso-full`, `koleso-part1`, `koleso-part2` | Цены программы: 6 мес., Часть 1, Часть 2 |
| `prices.module`, `prices.training`, `prices.mini` | Цена модуля, одного тренинга, одного мини-тренинга (можно задать и индивидуально по коду, напр. `trening-ya-vizhu-dengi`) |
| `upgradeNote` | Условия перехода Часть 1 → полная программа |
| `dates.*` | Ближайшие даты групп по коду продукта |
| `defaultTrainingDuration` | Длительность трансформационного тренинга |
| `paymentLinks.*` | Ссылки на оплату (если есть) |
| `contacts.whatsapp` | WhatsApp Марины (необязательно, появится в подвале) |
| `contacts.channelUrl` | Публичный (бесплатный) Telegram-канал |
| `club.name`, `club.price`, `club.priceYear`, `club.features`, `club.memberDiscount`, `paymentLinks.club` | Закрытый клуб по подписке: название, цена, годовой тариф, что внутри, скидка участникам, ссылка на оплату |
| `photos.marina` + файл в `assets/img/` | Фото Марины |
| `bios.marina` | Образование, опыт, сертификаты |
| `yandexMetrikaId` | Номер счётчика Метрики |
| `prices.individ-sessiya`, `individ-paket3`, `individ-paket5`, `individ-povtor` | Индивидуальная сессия, пакеты 3 и 5 сессий, повторная сессия |
| `prices.diagnostika` | Полная индивидуальная диагностика (1 на 1, 30 мин) |
| `individual.format` | Формат сессий |
| `diagnostics.duration`, `format`, `creditTowardPurchase`, `creditNote` | Длительность и формат диагностики, зачёт стоимости при покупке |
| `earlyPrices`, `priceNotes` | Ранние цены и пояснения под ценой |

Уже заполнено из материалов: Telegram Марины @MarinaNew; цены «Самопринятие» 3 500 ₽, «Самоценность» 7 000 ₽, «Движение к цели» 2 500 ₽, «Лила» 3 500 ₽, «Архитектор продукта» 80–150 тыс. ₽.

### Коды продуктов
`koleso-full`, `koleso-part1`, `koleso-part2`, `modul-1`…`modul-6`, `trening-<адрес>` (напр. `trening-dengi-iz-detstva`), `mini-<адрес>` (напр. `mini-samozvanets`), `marafon-samoprinyatie`, `marafon-dvizhenie`, `igra-lila`, `trening-samotsennost`, `arhitektor-produkta`, `psy-obuchenie`, `individ-sessiya`, `individ-paket3`, `individ-paket5`, `individ-povtor`, `diagnostika`, `club`.

## Тексты и отзывы
Страницы генерируются скриптом: `python3 _src/gen.py` (тексты — `_src/data.py`, отзывы — `_src/reviews.py`). Результат — готовые HTML, сборка на хостинге не нужна.

Стратегия, цены и план продвижения — в закрытом репозитории `koleso-uspeha-docs`.

## Страницы
| Страница | Адрес |
|---|---|
| Код счастливой жизни — трансформационные тренинги Марины Степановой | https://avtomaster24bot-lab.github.io/koleso-uspeha/ |
| Каталог тренингов | https://avtomaster24bot-lab.github.io/koleso-uspeha/katalog/ |
| Программа «Колесо успеха» — 6 модулей, 24 тренинга | https://avtomaster24bot-lab.github.io/koleso-uspeha/koleso-uspeha/ |
| Для психологов и коучей | https://avtomaster24bot-lab.github.io/koleso-uspeha/dlya-psihologov/ |
| Индивидуальная работа | https://avtomaster24bot-lab.github.io/koleso-uspeha/individualno/ |
| Диагностика | https://avtomaster24bot-lab.github.io/koleso-uspeha/diagnostika/ |
| Ведущая: Марина Степанова | https://avtomaster24bot-lab.github.io/koleso-uspeha/vedushchie/ |
| Отзывы участников | https://avtomaster24bot-lab.github.io/koleso-uspeha/otzyvy/ |
| Вопросы и ответы | https://avtomaster24bot-lab.github.io/koleso-uspeha/faq/ |
| Закрытый клуб «Код счастливой жизни» | https://avtomaster24bot-lab.github.io/koleso-uspeha/klub/ |
| Марафон «Самопринятие» — 5 недель | https://avtomaster24bot-lab.github.io/koleso-uspeha/marafon/samoprinyatie/ |
| Марафон «Движение к цели» — 14 дней | https://avtomaster24bot-lab.github.io/koleso-uspeha/marafon/dvizhenie-k-celi/ |
| Игра «Лила» — авторская трансформационная игра | https://avtomaster24bot-lab.github.io/koleso-uspeha/igra/lila/ |
| Модуль 1 «Танго с деньгами!» | https://avtomaster24bot-lab.github.io/koleso-uspeha/modul/1-tango-s-dengami/ |
| Модуль 2 «Сквозь страхи и сомнения!» | https://avtomaster24bot-lab.github.io/koleso-uspeha/modul/2-skvoz-strahi/ |
| Модуль 3 «Выход из замкнутого круга внутренних ограничений» | https://avtomaster24bot-lab.github.io/koleso-uspeha/modul/3-vyhod-iz-zamknutogo-kruga/ |
| Модуль 4 «Мой продукт — моя гордость» | https://avtomaster24bot-lab.github.io/koleso-uspeha/modul/4-moj-produkt/ |
| Модуль 5 «В ритме успеха: мастерство успевать важное без стресса» | https://avtomaster24bot-lab.github.io/koleso-uspeha/modul/5-v-ritme-uspeha/ |
| Модуль 6 «Квантовый скачок от мечты к цели» | https://avtomaster24bot-lab.github.io/koleso-uspeha/modul/6-kvantovyj-skachok/ |
| Я вижу деньги — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/ya-vizhu-dengi/ |
| Деньги из детства — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/dengi-iz-detstva/ |
| Финансовый потолок: как прорваться к новым доходам — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/finansovyj-potolok/ |
| Моя богатая жизнь — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/moya-bogataya-zhizn/ |
| Самозванец! Страх разоблачения — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/samozvanets-strah-razoblacheniya/ |
| Страх успеха: побег от достижений — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/strah-uspeha/ |
| Финансовый страх. Освобождение — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/finansovyj-strah-osvobozhdenie/ |
| Базовый страх: из неизвестности в радость жизни — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/bazovyj-strah/ |
| Всё под контролем! — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/vsyo-pod-kontrolem/ |
| Лидер, а не нянька! — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/lider-a-ne-nyanka/ |
| Не дай собой манипулировать! Вальс в треугольнике Карпмана — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/ne-daj-soboj-manipulirovat/ |
| Как конфликты превращаются в рост — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/konflikty-v-rost/ |
| Проявляйся легко — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/proyavlyajsya-legko/ |
| Мой продукт крутой! — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/moj-produkt-krutoj/ |
| Определение стоимости своей услуги — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/stoimost-uslugi/ |
| Как озвучивать цену и брать деньги за свои услуги — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/kak-ozvuchivat-cenu/ |
| Перфекционизм — дружить, нельзя избавляться — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/perfekcionizm/ |
| Короли прокрастинации! — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/koroli-prokrastinacii/ |
| Самооценка. Зачем тебе ценник? — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/samoocenka/ |
| Действуй как… Баланс мужского и женского — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/dejstvuj-kak/ |
| Всё начинается с мечты! — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/vsyo-nachinaetsya-s-mechty/ |
| Твой фундамент успешного старта к цели — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/fundament-starta/ |
| Проверка истинности цели — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/istinnost-celi/ |
| Конкретные шаги к цели — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/konkretnye-shagi/ |
| Самоценность. Нужный, полезный, хороший, ценный сам для себя! — тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/trening/samotsennost/ |
| Самозванец. Кто у руля? — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/samozvanets/ |
| Страх успеха. Кто жмёт на тормоза? — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/strah-uspeha/ |
| Финансовый страх. Денежная броня — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/finansovyj-strah/ |
| Базовый страх — скелет в шкафу успеха — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/bazovyj-strah/ |
| Зачем мне всё контролировать? — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/kontrol/ |
| Без меня никто не справится! — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/bez-menya/ |
| Истоки конфликтов в команде (бизнес, партнёрство, семья) — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/istoki-konfliktov/ |
| Как не терять связь в конфликтах (бизнес, партнёрство, семья) — мини-тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/mini/svyaz-v-konfliktah/ |


## Закрытая база, админка, оплата и онлайн-запись
- **baza.html** — закрытая база записей (модули «Колеса успеха», мини-тренинги, марафоны, «Лила», клуб, 48 аудио). Каталог зашифрован (AES-GCM 256, ключи — PBKDF2) в data/access.json; без ключа ссылок в коде нет. Вход по ключу или по ссылке baza.html?key=... Ключ может открывать всё или только выбранные галочками материалы — остальные видны с 🔒 и кнопкой «Запросить доступ».
- **admin.html** — вход по мастер-ключу (в репозитории его нет). Вкладки: ключи (срок, галочки, готовые наборы по тарифам, ссылка и сообщение клиенту, отзыв), «Видео и база знаний» (кнопка «💾 Сохранить видео в базу», предпросмотр плеера, локальный файл), контент-план, генератор постов (9 форматов) и очередь автопостинга, Stories 1080×1920 (5 шаблонов × 3 палитры), обработка видео (заставка/финал, scripts/process_video.sh), публикация (GitHub API или скачать access.json), смена мастер-ключа.
- Главная: блок «Оплата и доступ — 3 шага» (#dostup) и «Онлайн-запись» (#zapis). Настройки — **assets/kb/config.js** (реквизиты, платёжные ссылки, notifyEndpoint, booking.googleCalendarUrl, график).
- bot/notify-worker.js — мгновенные заявки в Telegram (Cloudflare Worker); bot/poster.py + .github/workflows/kb-poster.yml — публикует только одобренные посты из content/queue.json, без секрета TELEGRAM_BOT_TOKEN ничего не делает.
- scripts/access-cli.mjs — ключи из командной строки (нужен MASTER_KEY в окружении).
