import { equal } from "node:assert/strict";
import { escapeAngleBrackets } from "./util.ts";

Deno.test("escapes every placeholder in prose", () => {
  equal(
    escapeAngleBrackets(
      "The domain bot<bot_id>, where <bot_id> is the identifier of the bot.",
    ),
    "The domain bot\\<bot_id>, where \\<bot_id> is the identifier of the bot.",
  );
});

Deno.test("links URLs with placeholders", () => {
  equal(
    escapeAngleBrackets(
      "via the link https://api.telegram.org/file/bot<token>/<file_path>, where <file_path> is taken",
    ),
    "via the link [https://api.telegram.org/file/bot\\<token>/\\<file_path>](https://api.telegram.org/file/bot%3Ctoken%3E/%3Cfile_path%3E), where \\<file_path> is taken",
  );
  equal(
    escapeAngleBrackets("pressing the link https://t.me/botinvite/<name>."),
    "pressing the link [https://t.me/botinvite/\\<name>](https://t.me/botinvite/%3Cname%3E).",
  );
});

Deno.test("does not link URLs that linkify ignores", () => {
  equal(
    escapeAngleBrackets("Links tg://user?id=<user_id> can be used"),
    "Links tg://user?id=\\<user_id> can be used",
  );
});

Deno.test("keeps plain URLs and autolinks", () => {
  const text = "See https://grammy.dev/guide and <https://core.telegram.org>.";

  equal(escapeAngleBrackets(text), text);
});

Deno.test("keeps already escaped brackets", () => {
  const text = "corresponding to the HTML tags \\<ul> or \\<ol> with \\<li>.";

  equal(escapeAngleBrackets(text), text);
});

Deno.test("keeps blockquotes", () => {
  const text = "> This method returns a `Promise` that will never resolve";

  equal(escapeAngleBrackets(text), text);
});

Deno.test("keeps code spans and fenced code blocks", () => {
  const text = [
    "Use `https://t.me/<bot_username>/<message_thread_id>` or `<`.",
    "Nested ``a ` <b>`` span.",
    "```ts",
    "const x: Array<string> = [];",
    "```",
  ].join("\n");

  equal(escapeAngleBrackets(text), text);
});

Deno.test("escapes after an unmatched backtick", () => {
  equal(escapeAngleBrackets("a ` <b>"), "a ` \\<b>");
});
