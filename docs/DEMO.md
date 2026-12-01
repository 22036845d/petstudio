# Three-minute PetStudio demonstration

The [public gallery](https://petstudio-lyart.vercel.app/demo) shows a real two-dog reference and the three generated compositions. Anyone can open, enlarge and compare them. A [30-second recording](https://petstudio-lyart.vercel.app/demo-media/public-gallery.webm) shows all three comparisons in the deployed public gallery. The [signed-in workspace](https://petstudio-lyart.vercel.app) runs the order and reply flow below. Its Gmail test recipient is the studio mailbox.

| Time      | What to show                                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:25 | Sign into the provisioned Gmail test workspace. Click **同步订单**. The backend reads the bound Gmail message and purchased Shopify item. Replaying the existing sample returns the previous batch without another model charge.                                |
| 0:25–0:55 | Open the order. A, B and C appear first. The original import scheduled every image automatically, and the cards track their individual states. A fresh version with genuinely changed requirements can be shown separately when needed.                         |
| 0:55–1:25 | Enlarge B beside the original photo, then compare C’s additional space. Below the candidates, show the purchased square canvas, two subjects, the original background-removal request, the Chinese summary and the photo mapping.                               |
| 1:25–2:00 | Choose one candidate. Edit the English reply with a line break and emoji. Show the original subject, actual test recipient and selected image. Selection and editing leave send history unchanged.                                                              |
| 2:00–2:35 | For an authorized test, click **发送回复与所选图片** once. Show the recorded submission and wait for reconciliation. Open the studio test inbox to check the exact body and attached JPEG when the reply arrives. Label pending or unknown states as displayed. |
| 2:35–3:00 | In Expo Go open the same order. Show the synchronized selection and send history. Customer approval remains pending. End on the [hosted CI run list](https://github.com/22036845d/petstudio/actions).                                                           |

The three independent image calls already finished. Capture a new batch’s waiting time honestly if demonstrating live generation. Only the operator’s chosen send action begins a test reply. A physical phone is required to demonstrate the native Expo Go sequence.

## Repeatable local checks

`pnpm test:integration` verifies real Better Auth sessions, authenticated image bytes and live Convex subscriptions. `pnpm test:e2e` drives Web and Expo Web with visibly synthetic fixtures, exercising selection, editable drafts and a safe mailbox failure. Screenshots and reports stay in ignored `test-results/`. The [provider verification record](VERIFICATION.md) and [Gmail setup](GMAIL-TEST.md) distinguish those checks from the real sample.

For the signed-in square headshot demonstration, open the private studio sample. Compare A, B and C, check the primary photo and original Christmas design below the candidates, and try editing while switching candidates. A studio sample without a verified incoming message has no recipient. Use the explicitly bound test-mail order for the reply-and-attachment step.
