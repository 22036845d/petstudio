# Running the Gmail test workflow

The temporary Gmail integration reads a single known message in a dedicated `gmail-test` workspace. The operator first checks the original Outlook sender against the Shopify customer and verifies the store, order ID and display number. The copied mail contains the drawing request and reference photos. Its envelope points from the operator's test sender to the designated Gmail mailbox. The signed-in operator can select and send a candidate back to that test sender.

## Private credentials

On macOS or Linux, run `pnpm setup:keys` after setting up the local Convex backend. Paste the project key after `OPENAI_API_KEY=` in `~/.config/petstudio/runtime.env`. For the temporary IMAP/SMTP connection, enter the Google-issued application password after `GMAIL_APP_PASSWORD=` in `~/.config/petstudio/gmail.env`. Save and run `pnpm setup:keys` again. The command transfers values to local Convex over stdin and reports their names. Both files are outside the checkout with mode 0600. Google requires two-step verification to issue an app password. [Google app passwords](https://support.google.com/mail/answer/185833)

## Register one sample

Save the following fields as `~/.config/petstudio/staging/binding.json` (mode 0600). Use the canonical shop domain, actual order GID, original Outlook message ID, and the Gmail copy's RFC Message-ID including angle brackets. Only the deployment owner can configure it. This file and the raw message are private.

```json
{
  "workspace": "gmail-test",
  "shop": "example.myshopify.com",
  "orderGid": "gid://shopify/Order/123456",
  "number": "#1001",
  "account": "your-test-inbox@gmail.com",
  "sender": "your-forwarding-mailbox@example.com",
  "subject": "[PetStudio Test] Order #1001",
  "rfcMessageId": "<unique-message-id@example.com>",
  "originalOutlookId": "original-message-id"
}
```

Run `pnpm setup:keys`. From `packages/backend`, run:

```sh
pnpm exec convex run connections:bootstrap '{"workspace":"gmail-test","provider":"shopify"}'
pnpm exec convex run gmailTest:connect '{"workspace":"gmail-test"}'
```

The connection check opens Gmail over TLS, reads the registered message and verifies SMTP authentication. Use `node scripts/gmail-operator.mjs` from the repository root for a private local test login. On the web or phone, **同步订单** now reads the actual Shopify purchase and Gmail message, stores photos and schedules A/B/C automatically. Repeating sync reuses the same batch. A different sender, order, source ID, mailbox or Reply-To stops the test.

The deployment owner can also verify a Gmail message exported as EML without waiting for mailbox credentials. With the same binding in place, run `pnpm test:gmail-replay /private/path/to/message.eml`. This imports the exact MIME and uses the same Shopify lookup, message parser, photo storage and paid generation path as direct Gmail sync. Identical inputs reuse the initial batch. EML import does not grant send access.

## Verify the reply

Select a finished image, edit the reply, check the on-screen test recipient, and click **发送**. The server rereads the registered source and sends one MIME message with the exact text, selected JPEG, In-Reply-To and References. An SMTP acceptance is displayed as submitted. Reconciliation finds the deterministic Message-ID in Gmail's Sent folder and compares the source, recipient, text and attachment bytes before marking it confirmed. An ambiguous timeout does not trigger a second send. [Gmail IMAP and SMTP](https://developers.google.com/workspace/gmail/imap/imap-smtp)

For a cloud deployment, set `GMAIL_TEST_BINDING`, `GMAIL_APP_PASSWORD` and the OpenAI/Shopify variables on that Convex deployment. The normal Outlook workspace still uses Microsoft Graph and its separate delegated grant. Keep public demos and live mailbox connections in separate workspaces.
