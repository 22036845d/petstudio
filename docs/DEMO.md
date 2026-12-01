# Three-minute PetStudio demonstration

The [public gallery](https://petstudio-lyart.vercel.app/demo) shows a real two-dog reference and the three generated compositions. Anyone can open, enlarge and compare them. A [30-second recording](https://petstudio-lyart.vercel.app/demo-media/public-gallery.webm) shows all three comparisons in the deployed public gallery. The [signed-in workspace](https://petstudio-lyart.vercel.app) runs the order and reply flow below. Use a registered studio copy for the email demonstration and check its displayed destination.

| Time      | What to show                                                                                                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:25 | Open the workspace. Show the latest unattended inbox check in Settings. Use **同步订单** to refresh on demand. Replaying an existing message reuses the same batch.                                                               |
| 0:25–0:55 | Open an order with a completed batch. Compare A/B/C and the actual primary photo beside the customer brief. Click **复制订单资料** to copy the specification and customer requests.                                               |
| 0:55–1:25 | Enlarge B beside the original photo, then compare C’s additional space. Below the candidates, show the purchased square canvas, two subjects, the original background-removal request, the Chinese summary and the photo mapping. |
| 1:25–2:00 | Choose one candidate. Edit the English reply with a line break and emoji. Show the original subject, actual test recipient and selected image. Selection and editing leave send history unchanged.                                |
| 2:00–2:35 | For a studio copy approved for sending, click **选择并发送** once. Show the submitted or confirmed record as displayed. An already-confirmed reply can also be demonstrated from history without sending again.                   |
| 2:35–3:00 | In Expo Go open the same order. Show the synchronized selection and send history. Customer approval remains pending. End on the [hosted CI run list](https://github.com/22036845d/petstudio/actions).                             |

The three independent image calls already finished. Capture a new batch’s waiting time honestly if demonstrating live generation. Only the operator’s chosen send action begins a test reply. A physical phone is required to demonstrate the native Expo Go sequence.

## Repeatable local checks

`pnpm test:integration` verifies real Better Auth sessions, authenticated image bytes and live Convex subscriptions. `pnpm test:e2e` drives Web and Expo Web with visibly synthetic fixtures, exercising selection, editable drafts and a safe mailbox failure. Screenshots and reports stay in ignored `test-results/`. The [provider verification record](VERIFICATION.md) and [Gmail setup](GMAIL-TEST.md) distinguish those checks from the real sample.

For the signed-in square headshot demonstration, open the private studio sample. Compare A, B and C, check the primary photo and original Christmas design below the candidates, and try editing while switching candidates. A studio sample without a verified incoming message has no recipient. Use the explicitly bound test-mail order for the reply-and-attachment step.
