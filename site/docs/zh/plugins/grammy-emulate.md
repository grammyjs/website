---
prev: false
next: false
---

# 使用 grammy-emulate 进行端到端测试 (`grammy-emulate`)

对 grammY 机器人进行端到端测试一直很别扭。
你要么得逐个方法地模拟 `bot.api.config.use`，要么为 `bot.handleUpdate` 手工构造 `Update` 对象，要么 [通过 Telethon 使用第二个 Telegram 账号](https://dev.to/shallowdepth/end-to-end-testing-for-telegram-bots-18d4) 来驱动真实的机器人。
这些方法都无法测试完整的传输格式，也无法在不手动伪造状态的情况下，对多轮交互流程（编辑、回调、后续消息）进行断言。

[`grammy-emulate`](https://github.com/serejke/telegram-emulator/tree/main/packages/grammy-emulate) 插件填补了这一空白。
它会启动一个有状态的进程内 Telegram Bot API 模拟器，通过 `apiRoot` 选项将你的 grammY 机器人指向该模拟器，并提供一套链式接口，用于预置测试夹具、模拟用户操作以及检查机器人输出。
无需真实的机器人 Token，无需网络连接，也无需第二个 Telegram 账号。

::: tip 基于 @serejke/telegram-emulator 构建
底层的 Bot API 模拟器是 [`@serejke/telegram-emulator`](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator)。
它是一个与框架无关的 HTTP 服务器，遵循真实的 Bot API 协议——本插件只是将 grammY 的 `Bot` 生命周期接入其中，并添加了一套面向测试的易用接口。
:::

## 安装

```bash
npm install --save-dev grammy-emulate
```

对等依赖：`grammy ^1.40`，以及可选的 `vitest ^1`（用于自定义匹配器）。

## 快速开始

下面是一个完整的 Vitest 文件，它会启动模拟器、预置一个机器人和一位用户、将 grammY 机器人挂载到模拟器上、发送一条消息并对回复进行断言。

::: code-group

```ts [TypeScript]
import { describe, expect, test } from "vitest";
import { Bot } from "grammy";
import { emulator } from "grammy-emulate";
import { emuVitest } from "grammy-emulate/vitest";

const emu = emulator();
emuVitest(emu);

describe("my bot", () => {
  test("replies to /start", async () => {
    const bot = await emu.seed.bot({ username: "my_bot" });
    const alice = await emu.seed.user({ first_name: "Alice" });
    const dm = await emu.seed.privateChat(bot, alice);

    await emu.mount(bot, (token, apiRoot) => {
      const b = new Bot(token, { client: { apiRoot } });
      b.command("start", (ctx) => ctx.reply("hello"));
      return b;
    });

    await emu.as(alice).in(dm).send("/start");
    const reply = await emu.in(dm).waitForReply();
    expect(reply).toMatchReply("hello");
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

describe("my bot", () => {
  test("replies to /start", async () => {
    const bot = await emu.seed.bot({ username: "my_bot" });
    const alice = await emu.seed.user({ first_name: "Alice" });
    const dm = await emu.seed.privateChat(bot, alice);

    await emu.mount(bot, (token, apiRoot) => {
      const b = new Bot(token, { client: { apiRoot } });
      b.command("start", (ctx) => ctx.reply("hello"));
      return b;
    });

    await emu.as(alice).in(dm).send("/start");
    const reply = await emu.in(dm).waitForReply();
    expect(reply).toMatchReply("hello");
  });
});
```

:::

`emuVitest` 将模拟器接入 `beforeAll`（启动）、`afterEach`（重置）和 `afterAll`（停止）钩子中，因此每个测试都会从一个全新的存储状态开始。

## 预置测试夹具

`emu.seed.*` 为真实 Telegram 支持的每一种聊天形态都返回了带类型的夹具构建器。

```ts
const bot = await emu.seed.bot({
  username: "trip_bot",
  commands: [{ command: "start", description: "Start" }],
});
const alice = await emu.seed.user({ first_name: "Alice", username: "alice" });
const bob = await emu.seed.user({ first_name: "Bob" });

const dm = await emu.seed.privateChat(bot, alice);
const group = await emu.seed.group({
  title: "Test Group",
  users: [alice, bob],
  bots: [bot],
});
const sg = await emu.seed.supergroup({
  title: "Community",
  users: [alice, bob],
  bots: [bot],
});
const topic = await emu.seed.forumTopic(sg, "general");
const channel = await emu.seed.channel({ title: "News", bots: [bot] });
```

私聊、群组、超级群组（含论坛话题）以及频道聊天均已建模——包括 `channel_post` / `edited_channel_post` 语义。

## 挂载 grammY 机器人

`emu.mount(bot, factory)` 是你真实的 grammY `Bot` 与模拟器对接的唯一入口。
工厂函数会接收由模拟器签发的 `token` 和 `apiRoot`；你只需构造 `Bot`、注册其处理程序并将其返回即可。
该辅助方法会调用 `bot.init()`，在后台启动长轮询，并在轮询准备好接收流量后开始解析。

```ts
const mounted = await emu.mount(bot, (token, apiRoot) => {
  const b = new Bot(token, { client: { apiRoot } });
  b.command("start", (ctx) => ctx.reply("welcome"));
  b.command("echo", (ctx) => ctx.reply(ctx.match?.toString() ?? ""));
  return b;
});

// mounted.bot 就是你构建的 grammY Bot 实例。
// mounted.stop() 用于停止轮询；emuVitest() 也会在测试之间停止它。
```

### 轮询或 Webhook

传入 `mode: "webhook"` 即可测试与生产环境机器人相同的消息投递路径。
插件会在一个随机空闲端口上启动接收器，在模拟器上调用 `setWebhook(url, { secret_token })`，并依托 grammY 的 `webhookCallback` 对每个传入的 POST 请求校验 `X-Telegram-Bot-Api-Secret-Token` 请求头。

```ts
await emu.mount(bot, factory, {
  mode: "webhook",
  allowedUpdates: ["message", "callback_query"],
});
```

默认模式为轮询。
两种模式均支持 `allowedUpdates` 参数。

## 模拟用户操作

`emu.as(user).in(chat)` 返回一个链式构建器，涵盖真实 Telegram 用户可以对你的机器人执行的所有操作。

```ts
await emu.as(alice).in(dm).send("/start");
await emu.as(alice).in(dm).sendPhoto(photoBytes, { caption: "look" });
await emu.as(alice).in(dm).sendVideo(videoBytes, { duration: 10 });
await emu.as(alice).in(dm).sendAudio(audioBytes, { mimeType: "audio/mpeg" });
await emu.as(alice).in(dm).sendVoice(voiceBytes, { duration: 3 });
await emu.as(alice).in(dm).sendAnimation(gifBytes);
await emu.as(alice).in(dm).sendSticker(stickerBytes);
await emu.as(alice).in(dm).sendDocument(docBytes, { fileName: "notes.txt" });
await emu.as(alice).in(dm).edit(messageId, "edited text");
await emu.as(alice).in(dm).click(messageId, "menu:about");
await emu.as(alice).in(dm).react(messageId, "👍");
await emu.as(alice).in(dm).reply(otherMessageId, "on it");
```

每次调用都会通过模拟器的分发器向你挂载的 grammY 机器人派发一个真实的 `Update`。

## 检查机器人输出

`emu.in(chat)` 返回一个针对该聊天消息流的检查器。

```ts
await emu.in(dm).replies(); // 仅机器人发送的消息
await emu.in(dm).messages(); // 所有消息（用户 + 机器人）
await emu.in(dm).lastReply();
await emu
  .in(dm)
  .waitForReply({ matcher: (m) => /welcome/i.test(m.text ?? "") });
await emu.in(dm).waitForReplyCount(3);
await emu.in(dm).drafts(draftId); // sendMessageDraft 快照

await emu.inspect.callbackAnswer(callbackQueryId);
```

`waitForReply` 会轮询模拟器的存储，直到匹配的回复到达或超时为止，因此你再也不必手动与 grammY 的轮询循环抢时间了。

## 注入故障

测试错误处理路径——例如重试逻辑、限流处理、“机器人被用户拉黑”等分支——正是基于 mock 的方案力不从心的地方。
模拟器暴露了一个带类型的故障注入原语，在插件中表现为 `emu.faults.*`。

```ts
await emu.faults.inject({
  bot,
  method: "sendMessage",
  code: 429,
  retryAfter: 2,
  count: 1,
});

await emu.as(alice).in(dm).send("/start");
// 机器人的 ctx.reply() 会抛出 GrammyError(429)；你的 bot.catch 处理程序将被触发。
```

带作用域的语法糖 `during()` 会在退出时自动清除故障注入，即使被包裹的代码块抛出异常也是如此。

```ts
await emu.faults.during(
  async () => {
    await emu.as(alice).in(dm).send("/start");
    // 断言
  },
  { bot, method: "sendMessage", code: 403 },
);
```

支持的状态码包括 `400`、`401`、`403`、`404` 和 `429`。
`count` 默认为 `1`——仅紧接着的下一次调用会失败。

## Vitest 匹配器

导入 `grammy-emulate/vitest` 会为 `expect` 扩展专用于机器人的匹配器。

```ts
expect(reply).toMatchReply("hello");
expect(reply).toMatchReply(/welcome/i);
expect(reply).toMatchReply({ text: "hello", reply_markup: undefined });

await expect(emu.in(dm)).toHaveReplied(/welcome/i);
await expect(emu.in(dm)).toHaveReplyCount(2);
await expect(answer).toHaveAnsweredCallback();
```

传递给 `emu.in(chat).replies()` 的同一个检查器目标也可以直接交给这些匹配器使用。

## 模拟器覆盖的功能

继承自 [`@serejke/telegram-emulator`](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator)：

- **收取消息**：带 `offset` 确认的 `getUpdates`、长轮询接管 409 错误、带 `secret_token` 和 5xx 重试的 `setWebhook`、`deleteWebhook`、`getWebhookInfo`。
- **发送消息**：`sendMessage`、`sendPhoto`、`sendDocument`、`sendVideo`、`sendAudio`、`sendVoice`、`sendAnimation`、`sendSticker`、`editMessageText`、`editMessageReplyMarkup`、`deleteMessage`、`sendChatAction`。
- **解析模式**：MarkdownV2、HTML 以及传统 Markdown，支持 UTF-16 实体偏移量，以及在出现未转义保留字符时返回真实 Telegram 风格的报错文案。
- **回调与内联键盘**：`answerCallbackQuery` 往返支持 `text` / `show_alert` / `url` / `cache_time`。
- **消息反应**：`setMessageReaction`，支持按用户和匿名聚合计数。
- **聊天类型**：私聊、群组、超级群组（含论坛话题和 `message_thread_id`）、频道（含 `channel_post` 和 `edited_channel_post`）。
- **论坛话题**：创建、编辑、关闭、重新打开、删除。
- **隐私模式**：群组会丢弃裸 `/cmd` 命令；`@bot_username` 和 `/cmd@bot_username` 则会放行通过。
- **文件**：`getFile` 以及 `/file/bot<token>/...` 下载；在多次重发之间保持稳定的 `file_id`。
- **故障注入**：401 / 403 / 404 / 429（带 `retry_after`），用于测试适配器的重试路径。

以下内容明确不在底层模拟器的支持目标范围内：支付、游戏、Business API、Passport、内联模式、媒体组（`sendMediaGroup`）、投票，以及旧版的 stories / web-apps 接口。
完整列表请参阅模拟器的 [非支持目标说明](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator#non-goals)。

## 示例展示

插件仓库的 [`examples/echo-bot`](https://github.com/serejke/telegram-emulator/tree/main/examples/echo-bot) 目录中提供了一个具有生产级形态的 grammY 机器人，内含 22 个端到端测试。
在 [`bot.before.test.ts`](https://github.com/serejke/telegram-emulator/blob/main/examples/echo-bot/src/bot.before.test.ts) 中也用经典的转换器 mock（transformer-mock）风格编写了同样的 `/echo hello` 测试，方便你并排对比这两种方式。

## 相关资源

- [源代码与问题追踪](https://github.com/serejke/telegram-emulator)
- [底层 Bot API 模拟器（`@serejke/telegram-emulator`）](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator)
- [如果发现遗漏的功能，欢迎发起讨论](https://github.com/serejke/telegram-emulator/issues)
