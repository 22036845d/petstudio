import { z } from "zod";
import { emailKey } from "@petstudio/domain";

const mail = z.email().transform(emailKey);
const bindingSchema = z
  .object({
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
  })
  .refine((b) => b.account !== b.sender && b.account.endsWith("@gmail.com"));

export type GmailBinding = z.infer<typeof bindingSchema>;
export function gmailBinding(workspace: string): GmailBinding | null {
  if (workspace !== "gmail-test" || !process.env.GMAIL_TEST_BINDING) return null;
  try {
    return bindingSchema.parse(JSON.parse(process.env.GMAIL_TEST_BINDING));
  } catch {
    throw Error("Gmail 测试订单的服务端配置无效");
  }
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
