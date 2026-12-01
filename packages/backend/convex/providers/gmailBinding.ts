import { z } from "zod";
import { emailKey } from "@petstudio/domain";

const mail = z.email().transform(emailKey);
const bindingFields = z.object({
  workspace: z.literal("gmail-test"),
  shop: z.string().regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/),
  orderGid: z.string().regex(/^gid:\/\/shopify\/Order\/\d+$/),
  number: z.string().min(1).max(100),
  account: mail,
  sender: mail,
  subject: z
    .string()
    .min(1)
    .max(250)
    .regex(/^[^\r\n]+$/),
  rfcMessageId: z
    .string()
    .regex(/^<[^<>\s]+@[^<>\s]+>$/)
    .max(998),
  originalOutlookId: z.string().min(1),
});
const bindingSchema = bindingFields.refine(
  (b) => b.account !== b.sender && b.account.endsWith("@gmail.com"),
);

export type GmailBinding = z.infer<typeof bindingSchema>;
// Replays are deliberately self-addressed. They inherit the workspace, store and actual
// mailbox from its verified anchor. A registry entry cannot introduce a delivery address.
const replaySchema = bindingFields
  .pick({
    orderGid: true,
    number: true,
    subject: true,
    rfcMessageId: true,
    originalOutlookId: true,
  })
  .strict();
export function gmailBindings(workspace: string): GmailBinding[] {
  if (workspace !== "gmail-test" || !process.env.GMAIL_TEST_BINDING) return [];
  try {
    const base = bindingSchema.parse(JSON.parse(process.env.GMAIL_TEST_BINDING));
    const extras = z
      .array(replaySchema)
      .max(20)
      .parse(JSON.parse(process.env.GMAIL_TEST_REPLAYS ?? "[]"));
    const bindings = [base, ...extras.map((x) => ({ ...base, ...x, sender: base.account }))];
    if (
      new Set(bindings.map((b) => b.rfcMessageId)).size !== bindings.length ||
      new Set(bindings.map((b) => b.orderGid)).size !== bindings.length
    )
      throw Error("duplicate");
    return bindings;
  } catch {
    throw Error("Gmail 测试订单的服务端配置无效");
  }
}
export function gmailBinding(workspace: string, messageId?: string): GmailBinding | null {
  const entries = gmailBindings(workspace);
  return (
    (messageId === undefined ? entries[0] : entries.find((b) => b.rfcMessageId === messageId)) ??
    null
  );
}

export type RelayHeaders = {
  externalId: string;
  internetMessageId: string;
  from: string;
  to: string[];
  replyTo: string[];
  account: string;
  subject: string;
};
export function matchesRelay(
  b: GmailBinding | null,
  order: { workspace: string; shop: string; externalId: string; number: string },
  m: RelayHeaders,
) {
  return Boolean(
    b &&
    b.workspace === order.workspace &&
    b.shop === order.shop &&
    b.orderGid === order.externalId &&
    b.number === order.number &&
    m.subject === b.subject &&
    b.rfcMessageId === m.internetMessageId &&
    m.externalId === b.rfcMessageId &&
    b.account === emailKey(m.account) &&
    b.sender === emailKey(m.from) &&
    m.to.length === 1 &&
    emailKey(m.to[0]!) === b.account &&
    (m.replyTo.length === 0 || (m.replyTo.length === 1 && emailKey(m.replyTo[0]!) === b.sender)),
  );
}

type DirectOrder = {
  workspace: string;
  shop: string;
  externalId: string;
  number: string;
  customerEmail: string;
};
type StoredMail = RelayHeaders & {
  workspace: string;
  originalOutlookId?: string;
  gmailDirect?: boolean;
  gmailDeliveredTo?: string;
};
export type DeliveryTarget =
  | GmailBinding
  | {
      direct: true;
      account: string;
      sender: string;
      subject: string;
      rfcMessageId: string;
      recipients: string[];
      redirectAddress?: string;
    };
export function gmailDeliveryTarget(order: DirectOrder, source: StoredMail): DeliveryTarget | null {
  if (order.workspace !== source.workspace) return null;
  if (!source.gmailDirect) {
    const pinned = gmailBinding(source.workspace, source.internetMessageId);
    return matchesRelay(pinned, order, source) ? pinned : null;
  }
  const from = emailKey(source.from),
    account = emailKey(source.account);
  const redirectAddress = emailKey(process.env.GMAIL_REDIRECT_MAILBOX ?? "");
  const redirected = Boolean(
    redirectAddress &&
    source.gmailDeliveredTo === account &&
    source.to.some((x) => emailKey(x) === redirectAddress),
  );
  if (
    source.originalOutlookId ||
    !from ||
    from === account ||
    from !== emailKey(order.customerEmail) ||
    /(?:^|[.@_-])(?:no-?reply|shopify)(?:[.@_-]|$)/i.test(from) ||
    (!redirected && !source.to.some((x) => emailKey(x) === account)) ||
    source.externalId !== source.internetMessageId ||
    !/^<[^<>\s]+@[^<>\s]+>$/.test(source.internetMessageId)
  )
    return null;
  const recipients = (source.replyTo.length ? source.replyTo : [from]).map(emailKey);
  if (!recipients.every((x) => z.email().safeParse(x).success)) return null;
  return {
    direct: true,
    ...(redirected ? { redirectAddress } : {}),
    account,
    sender: from,
    subject: source.subject,
    rfcMessageId: source.internetMessageId,
    recipients,
  };
}
