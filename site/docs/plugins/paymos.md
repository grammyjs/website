---
prev: false
next: false
---

# Paymos Crypto Payments (`grammy-paymos`)

::: warning Telegram Stars Policy for Digital Goods and Services
Digital goods and services sold through Telegram bots or Mini Apps must be paid for exclusively using **Telegram Stars**, even when checkout takes place on an external website. For purchases initiated through Telegram, Paymos should therefore only be used for **physical goods and services**. See [Telegram's official FAQ on this requirement](https://core.telegram.org/bots/payments-stars#q-can-i-accept-payment-in-cryptocurrency-instead-of-telegram-stars).
:::

This third-party plugin integrates [Paymos](https://paymos.io/) crypto payments into your grammY Telegram bot with zero runtime dependencies.
It attaches a `ctx.paymos` context flavor for creating and managing crypto invoices, Payment Channels, refunds, and balances, builds validated Hosted Checkout inline keyboards, and includes a constant-time HMAC-SHA256 webhook handler for notifying Telegram chats on payment events.

## Features

- **Context flavor (`PaymosFlavor`) & middleware (`paymosPlugin`)**: Access `ctx.paymos.createInvoice`, `ctx.paymos.getInvoice`, `ctx.paymos.cancelInvoice`, `ctx.paymos.listInvoices`, `ctx.paymos.createPaymentChannel`, `ctx.paymos.listPaymentChannelDeposits`, `ctx.paymos.createRefund`, `ctx.paymos.getBalances` (Payout key), and `ctx.paymos.getTime`.
- **Validated inline keyboards (`createPaymosCheckoutKeyboard`)**: Builds Telegram `InlineKeyboardMarkup` buttons strictly allowlisted to Paymos Hosted Checkout URLs bound to `invoice_id`.
- **Webhook handler (`createPaymosWebhookHandler`)**: Verifies dual-secret `X-Webhook-Signature` HMAC-SHA256 signatures, prevents replays, enforces monotonic 9-state invoice reconciliation, and triggers bot callbacks such as `onInvoicePaid` and `onInvoicePaidLate`.
- **Zero runtime dependencies**: Uses Node.js built-in crypto and HTTPS modules with SSRF IP pinning and secret redaction for logs and user-facing summaries.

## Installation

```sh
npm install github:Paymos-labs/grammy-paymos#v1.0.0
```

## Usage

### Attaching the Middleware and Sending a Checkout Button

::: code-group

```ts [TypeScript]
import { Bot, Context } from "grammy";
import {
  createPaymosCheckoutKeyboard,
  type PaymosFlavor,
  paymosPlugin,
} from "grammy-paymos";

type MyContext = PaymosFlavor<Context>;

const bot = new Bot<MyContext>(process.env.BOT_TOKEN!);

bot.use(
  paymosPlugin({
    apiKey: process.env.PAYMOS_API_KEY!,
    apiSecret: process.env.PAYMOS_API_SECRET!,
    environment: "live",
  }),
);

bot.command("buy", async (ctx) => {
  const invoice = await ctx.paymos.createInvoice({
    project_id: process.env.PAYMOS_PROJECT_ID!,
    external_order_id: `tg-${ctx.from?.id}-${Date.now()}`,
    amount: "25.00",
    currency: "USDT",
    network: "TON",
  });

  await ctx.reply(ctx.paymos.formatInvoiceSummary(invoice), {
    reply_markup: createPaymosCheckoutKeyboard(invoice, {
      buttonText: "Pay 25.00 USDT",
    }),
  });
});

bot.start();
```

```js [JavaScript]
const { Bot } = require("grammy");
const {
  createPaymosCheckoutKeyboard,
  paymosPlugin,
} = require("grammy-paymos");

const bot = new Bot(process.env.BOT_TOKEN);

bot.use(
  paymosPlugin({
    apiKey: process.env.PAYMOS_API_KEY,
    apiSecret: process.env.PAYMOS_API_SECRET,
    environment: "live",
  }),
);

bot.command("buy", async (ctx) => {
  const invoice = await ctx.paymos.createInvoice({
    project_id: process.env.PAYMOS_PROJECT_ID,
    external_order_id: `tg-${ctx.from?.id}-${Date.now()}`,
    amount: "25.00",
    currency: "USDT",
    network: "TON",
  });

  await ctx.reply(ctx.paymos.formatInvoiceSummary(invoice), {
    reply_markup: createPaymosCheckoutKeyboard(invoice, {
      buttonText: "Pay 25.00 USDT",
    }),
  });
});

bot.start();
```

:::

### Receiving Verified Payment Webhooks

```ts
import http from "node:http";
import { createPaymosWebhookHandler } from "grammy-paymos";

const webhookHandler = createPaymosWebhookHandler({
  webhookSecret: process.env.PAYMOS_WEBHOOK_SECRET!,
  expectedEnvironment: "live",
  async onInvoicePaid(event) {
    // Notify the customer or fulfill the order via bot.api.sendMessage(...)
    console.log("Paid invoice:", event.data.invoice_id);
  },
});

http.createServer((req, res) => {
  if (req.url === "/webhooks/paymos") {
    void webhookHandler.nodeListener(req, res);
    return;
  }
  res.writeHead(404).end();
}).listen(3000);
```

## Plugin Summary

- Name: Paymos Crypto Payments (`grammy-paymos`)
- [Source](https://github.com/Paymos-labs/grammy-paymos)
- [Paymos Documentation](https://paymos.io/docs/overview)
- [Webhook Verification Guide](https://paymos.io/docs/webhooks/verify)
