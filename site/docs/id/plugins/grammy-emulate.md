---
prev: false
next: false
---

# Pengujian End-to-End dengan grammy-emulate (`grammy-emulate`)

Menguji bot grammY secara menyeluruh selalu terasa merepotkan.
Kamu bisa memakai `bot.api.config.use` satu metode demi satu metode, membuat objek `Update` secara manual untuk `bot.handleUpdate`, atau mengendalikan bot sungguhan melalui [akun Telegram kedua dengan Telethon](https://dev.to/shallowdepth/end-to-end-testing-for-telegram-bots-18d4).
Tidak satu pun dari cara tersebut menerapkan format wire secara penuh, dan tidak ada yang memungkinkan kamu memeriksa alur multi-putaran (pengeditan, callback, pesan lanjutan) tanpa membuat state-nya sendiri secara manual.

Plugin [`grammy-emulate`](https://github.com/serejke/telegram-emulator/tree/main/packages/grammy-emulate) hadir untuk menutup celah tersebut.
Plugin ini menjalankan emulator Telegram Bot API yang stateful dan berjalan di dalam proses yang sama, mengarahkan bot grammY kamu ke emulator itu melalui opsi `apiRoot`, serta menyediakan antarmuka yang nyaman untuk menyiapkan data uji, mensimulasikan aksi pengguna, dan memeriksa keluaran bot.
Tanpa token bot asli, tanpa koneksi jaringan, dan tanpa akun Telegram kedua.

::: tip Dibangun di atas @serejke/telegram-emulator
Emulator Bot API di baliknya adalah [`@serejke/telegram-emulator`](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator).
Ini adalah server HTTP yang tidak terikat pada framework tertentu dan mendukung Bot API yang sebenarnya. Plugin ini hanya menyambungkan siklus hidup `Bot` grammY ke server tersebut dan menambahkan antarmuka yang ergonomis untuk keperluan pengujian.
:::

## Instalasi

```bash
npm install --save-dev grammy-emulate
```

Peer dependency: grammy ^1.40 dan, secara opsional, vitest ^1 untuk matcher khusus.

## Panduan Cepat

Berikut berkas Vitest lengkap yang menjalankan emulator, membuat bot dan pengguna, menyambungkan bot grammY ke emulator, mengirim pesan, lalu memeriksa balasannya.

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

`emuVitest` memasang emulator ke `beforeAll` (menyalakan), `afterEach` (mereset), dan `afterAll` (menghentikan), sehingga setiap tes dimulai dengan store yang bersih.

## Menyiapkan Fixture (Seeding)

`emu.seed.*` mengembalikan builder fixture bertipe untuk setiap bentuk chat yang didukung Telegram sungguhan.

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

Chat privat, grup, supergrup (dengan topik forum), dan kanal semuanya dimodelkan, termasuk semantik `channel_post` / `edited_channel_post`.

## Memasang Bot grammY (Mounting)

`emu.mount(bot, factory)` adalah satu-satunya titik tempat `Bot` grammY asli kamu bertemu dengan emulator.
Factory menerima `token` dan `apiRoot` yang diterbitkan emulator; kamu membuat `Bot`, mendaftarkan handler-nya, lalu mengembalikannya.
Helper ini memanggil `bot.init()`, menjalankan long-polling di latar belakang, dan selesai (resolve) begitu polling siap menerima lalu lintas.

```ts
const mounted = await emu.mount(bot, (token, apiRoot) => {
  const b = new Bot(token, { client: { apiRoot } });
  b.command("start", (ctx) => ctx.reply("welcome"));
  b.command("echo", (ctx) => ctx.reply(ctx.match?.toString() ?? ""));
  return b;
});

// mounted.bot adalah Bot grammY yang kamu buat.
// mounted.stop() menghentikan polling; emuVitest() juga menghentikannya di antara tes.
```

### Polling atau Webhook

Berikan `mode: "webhook"` untuk menjalankan jalur pengiriman yang sama dengan bot produksi kamu.
Plugin akan menyiapkan receiver pada port bebas acak, memanggil `setWebhook(url, { secret_token })` pada emulator, dan mengandalkan `webhookCallback` milik grammY untuk memverifikasi header `X-Telegram-Bot-Api-Secret-Token` pada setiap POST yang masuk.

```ts
await emu.mount(bot, factory, {
  mode: "webhook",
  allowedUpdates: ["message", "callback_query"],
});
```

Polling adalah mode bawaan.
Kedua mode menerima `allowedUpdates`.

## Mensimulasikan Aksi Pengguna

`emu.as(user).in(chat)` mengembalikan fluent builder untuk setiap aksi yang bisa dilakukan pengguna Telegram sungguhan terhadap bot kamu.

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

Setiap pemanggilan mengirimkan `Update` sungguhan melalui dispatcher emulator ke bot grammY yang sudah terpasang.

## Memeriksa Keluaran Bot

`emu.in(chat)` mengembalikan inspector atas aliran pesan di chat tersebut.

```ts
await emu.in(dm).replies(); // hanya pesan yang dikirim bot
await emu.in(dm).messages(); // semua pesan (pengguna + bot)
await emu.in(dm).lastReply();
await emu
  .in(dm)
  .waitForReply({ matcher: (m) => /welcome/i.test(m.text ?? "") });
await emu.in(dm).waitForReplyCount(3);
await emu.in(dm).drafts(draftId); // snapshot sendMessageDraft

await emu.inspect.callbackAnswer(callbackQueryId);
```

`waitForReply` melakukan polling pada store emulator sampai balasan yang cocok masuk atau waktu habis, sehingga kamu tidak perlu berpacu dengan loop polling grammY secara manual.

## Menyuntikkan Kegagalan (Fault Injection)

Menguji jalur error, seperti logika retry, penanganan rate limit, dan cabang "bot diblokir pengguna", adalah titik lemah pendekatan berbasis mock.
Emulator menyediakan primitif fault injection bertipe yang di plugin ini muncul sebagai `emu.faults.*`.

```ts
await emu.faults.inject({
  bot,
  method: "sendMessage",
  code: 429,
  retryAfter: 2,
  count: 1,
});

await emu.as(alice).in(dm).send("/start");
// ctx.reply() milik bot melempar GrammyError(429); handler bot.catch kamu akan terpicu.
```

Sugar `during()` yang bercakupan terbatas akan dibersihkan secara otomatis saat keluar, bahkan ketika blok yang dibungkusnya melempar error.

```ts
await emu.faults.during(
  async () => {
    await emu.as(alice).in(dm).send("/start");
    // asersi
  },
  { bot, method: "sendMessage", code: 403 },
);
```

Kode yang didukung adalah `400`, `401`, `403`, `404`, dan `429`.
Nilai bawaan `count` adalah `1`, artinya hanya panggilan berikutnya yang gagal.

## Matcher Vitest

Mengimpor `grammy-emulate/vitest` akan memperluas `expect` dengan matcher khusus bot.

```ts
expect(reply).toMatchReply("hello");
expect(reply).toMatchReply(/welcome/i);
expect(reply).toMatchReply({ text: "hello", reply_markup: undefined });

await expect(emu.in(dm)).toHaveReplied(/welcome/i);
await expect(emu.in(dm)).toHaveReplyCount(2);
await expect(answer).toHaveAnsweredCallback();
```

Target inspector yang sama dengan yang dipakai pada `emu.in(chat).replies()` bisa langsung diberikan ke matcher.

## Cakupan Emulator

Diwarisi dari [`@serejke/telegram-emulator`](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator):

- **Pengiriman**: `getUpdates` dengan konfirmasi `offset`, pengambilalihan long-poll 409, `setWebhook` dengan `secret_token` dan retry 5xx, `deleteWebhook`, `getWebhookInfo`.
- **Pesan**: `sendMessage`, `sendPhoto`, `sendDocument`, `sendVideo`, `sendAudio`, `sendVoice`, `sendAnimation`, `sendSticker`, `editMessageText`, `editMessageReplyMarkup`, `deleteMessage`, `sendChatAction`.
- **Parse mode**: MarkdownV2, HTML, dan Markdown lama, dengan offset entitas UTF-16 serta pesan error ala Telegram asli saat karakter terlarang tidak di-escape.
- **Callback dan inline keyboard**: `answerCallbackQuery` dengan round-trip `text` / `show_alert` / `url` / `cache_time`.
- **Reaksi**: `setMessageReaction`, dengan hitungan per pengguna maupun agregat anonim.
- **Tipe chat**: privat, grup, supergrup (dengan topik forum dan `message_thread_id`), kanal (dengan `channel_post` dan `edited_channel_post`).
- **Topik forum**: buat, edit, tutup, buka kembali, hapus.
- **Privacy Mode**: grup mengabaikan `/cmd` polos; `@bot_username` dan `/cmd@bot_username` tetap diteruskan.
- **File**: `getFile` beserta unduhan `/file/bot<token>/...`; `file_id` tetap stabil saat dikirim ulang.
- **Fault injection**: 401 / 403 / 404 / 429 dengan `retry_after` untuk menguji jalur retry adapter.

Hal-hal berikut secara eksplisit bukan tujuan (non-goals) dari emulator dasarnya: pembayaran, game, Business API, Passport, inline mode, media group (`sendMediaGroup`), polling, serta permukaan lama seperti stories dan web-apps.
Lihat [non-goals](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator#non-goals) emulator untuk daftar lengkapnya.

## Showcase

Bot grammY dengan bentuk produksi beserta 22 tes end-to-end tersedia di direktori [`examples/echo-bot`](https://github.com/serejke/telegram-emulator/tree/main/examples/echo-bot) pada repositori plugin.
Tes `/echo hello` yang sama juga ditulis dengan gaya transformer-mock klasik di [`bot.before.test.ts`](https://github.com/serejke/telegram-emulator/blob/main/examples/echo-bot/src/bot.before.test.ts), sehingga kamu bisa membandingkan kedua pendekatan secara berdampingan.

## Sumber Daya

- [Kode sumber dan issue tracker](https://github.com/serejke/telegram-emulator)
- [Emulator Bot API dasar (`@serejke/telegram-emulator`)](https://github.com/serejke/telegram-emulator/tree/main/packages/telegram-emulator)
- [Buka diskusi jika ada yang kurang](https://github.com/serejke/telegram-emulator/issues)
