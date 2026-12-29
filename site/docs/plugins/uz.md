---
prev: false
next: false
---

# Uzbek Phone Numbers, Amounts, and Dates (`grammy-uz`)

This plugin helps you build bots for users in Uzbekistan.
It reads `+998` phone numbers, and it reads and formats amounts in so'm.
It also formats dates in Uzbek.

## Installation

```sh:no-line-numbers
npm install grammy-uz
```

## Phone Numbers

The `uzPhone` filter matches messages that contain an Uzbek phone number.
The number can be typed as text or shared as a contact.
You can then access it as `ctx.uzPhone`, always in the same format.

```ts
import { Bot } from "grammy";
import { uzPhone } from "grammy-uz";

const bot = new Bot("");

bot.filter(uzPhone, async (ctx) => {
  await ctx.reply(`Raqamingiz: ${ctx.uzPhone}`); // +998901234567
});

bot.start();
```

Shared contacts only match if they belong to the sender.

::: warning Typed Numbers Are Not Verified
Users can type any phone number.
If you need to be sure that a number belongs to the user, only accept shared contacts.
:::

You can also work with phone numbers outside of a filter.

```ts
import { formatPhone, normalizePhone } from "grammy-uz";

normalizePhone("90 123-45-67"); // "+998901234567"
normalizePhone("+7 900 123 45 67"); // undefined
formatPhone("901234567"); // "+998 90 123 45 67"
```

## Amounts

`parseSom` understands the common ways to write amounts, and returns `undefined` for everything else.

```ts
import { formatSom, parseSom } from "grammy-uz";

formatSom(1250000); // "1 250 000 so'm"
parseSom("150 ming"); // 150000
parseSom("1,5 mln"); // 1500000
parseSom("salom"); // undefined
```

## Dates

Dates use the `Asia/Tashkent` time zone by default.

```ts
import { formatDate } from "grammy-uz";

const date = new Date("2026-12-29T09:05:00Z");

formatDate(date); // "29-dekabr, seshanba"
formatDate(date, { year: true, time: true }); // "2026-yil 29-dekabr, seshanba, 14:05"
formatDate(date, { timeZone: "UTC", time: true }); // "29-dekabr, seshanba, 09:05"
```

## Plugin Summary

- Name: `grammy-uz`
- [Source](https://github.com/Rustambek0800/grammy-uz)
- [Package](https://www.npmjs.com/package/grammy-uz)
