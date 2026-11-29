---
prev: false
next: false
---

# Наскрізне тестування з grammy-emulate (`grammy-emulate`)

Наскрізне тестування ботів на grammY завжди було незручним.
Доводилося або по одному підміняти методи через `bot.api.config.use`, або вручну створювати обʼєкти `Update` для `bot.handleUpdate`, або керувати справжнім ботом через [другий обліковий запис Telegram за допомогою Telethon](https://dev.to/shallowdepth/end-to-end-testing-for-telegram-bots-18d4).
Жоден із цих підходів не перевіряє повний формат даних, що передаються мережею, і жоден не дозволяє перевіряти багатокрокові сценарії (редагування, запити зворотного виклику, наступні повідомлення) без штучного створення стану вручну.

Плагін [`grammy-emulate`](https://github.com/serejke/telegram-emulator/tree/main/packages/grammy-emulate) заповнює цю прогалину.
Він запускає емулятор Telegram Bot API зі збереженням стану в тому самому процесі, спрямовує на нього вашого бота grammY через параметр `apiRoot` і надає зручний ланцюжковий API для створення тестових даних, імітації дій користувачів і перевірки результатів роботи бота.
Не потрібні ні справжній токен бота, ні мережа, ні другий обліковий запис Telegram.

::: tip Створено на основі @serejke/telegram-emulator
В основі плагіна лежить емулятор Bot API [`@serejke/telegram-emulator`](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator).
Це незалежний від фреймворків HTTP-сервер, який працює за справжнім протоколом Bot API, --- цей плагін лише привʼязує до нього життєвий цикл `Bot` із grammY і додає зручний інтерфейс для тестів.
:::

## Встановлення

```bash
npm install --save-dev grammy-emulate
```

Однорангові залежності: `grammy ^1.40` та, за бажанням, `vitest ^1` для власних зіставлень.

## Швидкий старт

Ось повний файл Vitest, який запускає емулятор, створює бота та користувача, підключає до емулятора бота grammY, надсилає повідомлення та перевіряє відповідь.

::: code-group

```ts [TypeScript]
import { describe, expect, test } from "vitest";
import { Bot } from "grammy";
import { emulator } from "grammy-emulate";
import { emuVitest } from "grammy-emulate/vitest";

const emu = emulator();
emuVitest(emu);

describe("мій бот", () => {
  test("відповідає на /start", async () => {
    const bot = await emu.seed.bot({ username: "my_bot" });
    const alice = await emu.seed.user({ first_name: "Аліса" });
    const dm = await emu.seed.privateChat(bot, alice);

    await emu.mount(bot, (token, apiRoot) => {
      const b = new Bot(token, { client: { apiRoot } });
      b.command("start", (ctx) => ctx.reply("привіт"));
      return b;
    });

    await emu.as(alice).in(dm).send("/start");
    const reply = await emu.in(dm).waitForReply();
    expect(reply).toMatchReply("привіт");
  });
});
```

```js [JavaScript]
const { describe, test, expect } = require("vitest");
const { Bot } = require("grammy");
const { emulator } = require("grammy-emulate");
const { emuVitest } = require("grammy-emulate/vitest");

const emu = emulator();
emuVitest(emu);

describe("мій бот", () => {
  test("відповідає на /start", async () => {
    const bot = await emu.seed.bot({ username: "my_bot" });
    const alice = await emu.seed.user({ first_name: "Аліса" });
    const dm = await emu.seed.privateChat(bot, alice);

    await emu.mount(bot, (token, apiRoot) => {
      const b = new Bot(token, { client: { apiRoot } });
      b.command("start", (ctx) => ctx.reply("привіт"));
      return b;
    });

    await emu.as(alice).in(dm).send("/start");
    const reply = await emu.in(dm).waitForReply();
    expect(reply).toMatchReply("привіт");
  });
});
```

:::

`emuVitest` підключає емулятор до `beforeAll` (запуск), `afterEach` (скидання) та `afterAll` (зупинка), тож кожен тест починається з чистого сховища.

## Створення тестових даних

`emu.seed.*` надає типізовані конструктори тестових даних для кожного типу чату, який підтримує справжній Telegram.

```ts
const bot = await emu.seed.bot({
  username: "trip_bot",
  commands: [{ command: "start", description: "Почати" }],
});
const alice = await emu.seed.user({ first_name: "Аліса", username: "alice" });
const bob = await emu.seed.user({ first_name: "Боб" });

const dm = await emu.seed.privateChat(bot, alice);
const group = await emu.seed.group({
  title: "Тестова група",
  users: [alice, bob],
  bots: [bot],
});
const sg = await emu.seed.supergroup({
  title: "Спільнота",
  users: [alice, bob],
  bots: [bot],
});
const topic = await emu.seed.forumTopic(sg, "загальне");
const channel = await emu.seed.channel({ title: "Новини", bots: [bot] });
```

Змодельовано всі типи чатів: приватні чати, групи, супергрупи (з темами форуму) та канали --- включно із семантикою `channel_post` / `edited_channel_post`.

## Підключення бота grammY

`emu.mount(bot, factory)` --- це єдине місце, де ваш справжній `Bot` із grammY зустрічається з емулятором.
Фабрика отримує виданий емулятором `token` та `apiRoot`; ви створюєте `Bot`, реєструєте його обробники й повертаєте його.
Допоміжна функція викликає `bot.init()`, запускає тривале опитування у фоні та завершується, щойно опитування готове приймати трафік.

```ts
const mounted = await emu.mount(bot, (token, apiRoot) => {
  const b = new Bot(token, { client: { apiRoot } });
  b.command("start", (ctx) => ctx.reply("ласкаво просимо"));
  b.command("echo", (ctx) => ctx.reply(ctx.match?.toString() ?? ""));
  return b;
});

// mounted.bot — це бот grammY, який ви створили.
// mounted.stop() зупиняє опитування; emuVitest() також зупиняє його між тестами.
```

### Опитування чи вебхук

Передайте `mode: "webhook"`, щоб перевірити той самий шлях доставки оновлень, який використовує ваш бот у продакшені.
Плагін запускає приймач на випадковому вільному порту, викликає `setWebhook(url, { secret_token })` в емуляторі та покладається на `webhookCallback` із grammY для перевірки заголовка `X-Telegram-Bot-Api-Secret-Token` у кожному вхідному POST-запиті.

```ts
await emu.mount(bot, factory, {
  mode: "webhook",
  allowedUpdates: ["message", "callback_query"],
});
```

За замовчуванням використовується опитування.
Обидва режими приймають `allowedUpdates`.

## Імітація дій користувача

`emu.as(user).in(chat)` повертає ланцюжковий конструктор для кожної дії, яку справжній користувач Telegram може виконати щодо вашого бота.

```ts
await emu.as(alice).in(dm).send("/start");
await emu.as(alice).in(dm).sendPhoto(photoBytes, { caption: "дивись" });
await emu.as(alice).in(dm).sendVideo(videoBytes, { duration: 10 });
await emu.as(alice).in(dm).sendAudio(audioBytes, { mimeType: "audio/mpeg" });
await emu.as(alice).in(dm).sendVoice(voiceBytes, { duration: 3 });
await emu.as(alice).in(dm).sendAnimation(gifBytes);
await emu.as(alice).in(dm).sendSticker(stickerBytes);
await emu.as(alice).in(dm).sendDocument(docBytes, { fileName: "notes.txt" });
await emu.as(alice).in(dm).edit(messageId, "відредагований текст");
await emu.as(alice).in(dm).click(messageId, "menu:about");
await emu.as(alice).in(dm).react(messageId, "👍");
await emu.as(alice).in(dm).reply(otherMessageId, "вже роблю");
```

Кожен виклик надсилає справжній `Update` через диспетчер емулятора до вашого підключеного бота grammY.

## Перевірка результатів роботи бота

`emu.in(chat)` повертає інспектор потоку повідомлень чату.

```ts
await emu.in(dm).replies(); // лише повідомлення, надіслані ботом
await emu.in(dm).messages(); // усі повідомлення (користувача та бота)
await emu.in(dm).lastReply();
await emu
  .in(dm)
  .waitForReply({ matcher: (m) => /ласкаво просимо/i.test(m.text ?? "") });
await emu.in(dm).waitForReplyCount(3);
await emu.in(dm).drafts(draftId); // знімки sendMessageDraft

await emu.inspect.callbackAnswer(callbackQueryId);
```

`waitForReply` опитує сховище емулятора, доки не зʼявиться відповідь, яка задовольняє умову, або не сплине час очікування, тож вам ніколи не доведеться вручну синхронізуватися з циклом опитування grammY.

## Імітація збоїв

Тестування сценаріїв помилок --- логіки повторних спроб, обробки обмежень частоти запитів, гілок «бота заблоковано користувачем» --- саме те місце, де підходи на основі моків дають збій.
Емулятор надає типізований примітив для імітації збоїв, який у плагіні доступний як `emu.faults.*`.

```ts
await emu.faults.inject({
  bot,
  method: "sendMessage",
  code: 429,
  retryAfter: 2,
  count: 1,
});

await emu.as(alice).in(dm).send("/start");
// ctx.reply() бота викидає GrammyError(429); спрацьовує ваш обробник bot.catch.
```

Збій, заданий через синтаксичний цукор `during()`, діє лише в межах переданого блоку й автоматично скидається після виходу з нього, навіть якщо блок викидає помилку.

```ts
await emu.faults.during(
  async () => {
    await emu.as(alice).in(dm).send("/start");
    // перевірки
  },
  { bot, method: "sendMessage", code: 403 },
);
```

Підтримуються коди `400`, `401`, `403`, `404` та `429`.
За замовчуванням `count` дорівнює `1` --- збій станеться лише під час наступного виклику.

## Функції зіставлення Vitest

Імпорт `grammy-emulate/vitest` додає до `expect` функції зіставлення для перевірки ботів.

```ts
expect(reply).toMatchReply("привіт");
expect(reply).toMatchReply(/ласкаво просимо/i);
expect(reply).toMatchReply({ text: "привіт", reply_markup: undefined });

await expect(emu.in(dm)).toHaveReplied(/ласкаво просимо/i);
await expect(emu.in(dm)).toHaveReplyCount(2);
await expect(answer).toHaveAnsweredCallback();
```

Функціям зіставлення можна передавати безпосередньо той самий інспектор, що й у `emu.in(chat).replies()`.

## Що охоплює емулятор

Успадковано від [`@serejke/telegram-emulator`](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator):

- **Доставка**: `getUpdates` з підтвердженням через `offset`, помилка 409 у разі перехоплення тривалого опитування, `setWebhook` із `secret_token` і повторними спробами після відповідей 5xx, `deleteWebhook`, `getWebhookInfo`.
- **Повідомлення**: `sendMessage`, `sendPhoto`, `sendDocument`, `sendVideo`, `sendAudio`, `sendVoice`, `sendAnimation`, `sendSticker`, `editMessageText`, `editMessageReplyMarkup`, `deleteMessage`, `sendChatAction`.
- **Режими форматування**: MarkdownV2, HTML і застарілий Markdown зі зміщеннями сутностей в UTF-16 та текстами помилок, як у справжньому Telegram, для неекранованих зарезервованих символів.
- **Запити зворотного виклику та вбудовані клавіатури**: `answerCallbackQuery` з повним циклом передачі `text` / `show_alert` / `url` / `cache_time`.
- **Реакції**: `setMessageReaction`, лічильники для кожного користувача та сукупні анонімні лічильники.
- **Типи чатів**: приватний чат, група, супергрупа (з темами форуму та `message_thread_id`), канал (з `channel_post` та `edited_channel_post`).
- **Теми форуму**: створення, редагування, закриття, повторне відкриття, видалення.
- **Режим конфіденційності**: у групах звичайні `/cmd` відкидаються; `@bot_username` та `/cmd@bot_username` проходять.
- **Файли**: `getFile` і завантаження через `/file/bot<token>/...`; стабільний `file_id` під час повторного надсилання.
- **Імітація збоїв**: 401 / 403 / 404 / 429 з `retry_after` для перевірки логіки повторних спроб в адаптерах.

Базовий емулятор свідомо не підтримує: платежі, ігри, Business API, Passport, inline-режим, медіагрупи (`sendMediaGroup`), опитування, а також застарілі інтерфейси історій / вебзастосунків.
Повний список наведено в розділі емулятора [non-goals](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator#non-goals).

## Демонстрація

Наближений до продакшену бот на grammY із 22 наскрізними тестами знаходиться в каталозі [`examples/echo-bot`](https://github.com/serejke/telegram-emulator/tree/main/examples/echo-bot) репозиторію плагіна.
Той самий тест `/echo hello` також написано в класичному стилі з моками через перетворювачі у файлі [`bot.before.test.ts`](https://github.com/serejke/telegram-emulator/blob/main/examples/echo-bot/src/bot.before.test.ts), щоб ви могли порівняти обидва підходи пліч-о-пліч.

## Ресурси

- [Вихідний код і трекер задач](https://github.com/serejke/telegram-emulator)
- [Базовий емулятор Bot API (`@serejke/telegram-emulator`)](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator)
- [Створіть обговорення, якщо чогось бракує](https://github.com/serejke/telegram-emulator/issues)
