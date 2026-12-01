# Three-minute demonstration

## Real-service demonstration — pending authorization

Use a dedicated test workspace, one authorized pet reference sample and a genuine incoming email from the explicitly approved test mailbox. Confirm the runtime credentials and test destination first. Do not send development mail to real customers.

- **0:00–0:30** — Log in. Show Shopify, Microsoft and model connection status. Click **同步订单** once. Show the imported purchased size, separate pet/person counts and matched incoming message. No requirements approval button is used.
- **0:30–1:10** — Watch A/B/C progress independently. Real image latency is variable: prepare a previous real batch if needed and show the new batch's truthful pending state. Never label a queued or mocked image complete.
- **1:10–1:40** — Open a completed candidate and compare reference photos. Below the three results, show original customer requirements, Chinese organization, subject/photo references and the chosen assumptions. Explain any recorded upgrade request while showing unchanged purchased specifications.
- **1:40–2:15** — Select a candidate. Edit the English reply, preserving a line break and emoji. Point to the actual Reply-To recipient, original subject and selected thumbnail. Click Send once. Show the submitted status followed by confirmed Sent Items record; then verify the test mailbox received the correct image and exact edited text in the same conversation.
- **2:15–2:45** — Sign into Expo Go with the same backend. Open the order, enlarge/choose another completed result and show the selection update on Web. Keep an edited local draft on the other client to demonstrate that realtime changes do not overwrite it.
- **2:45–3:00** — Show send history, unchanged customer-approval state, test results and the actual hosted GitHub CI run. State current limits without inventing business metrics.

## Currently executable local evidence

`pnpm test:integration` checks real Better Auth sessions, authenticated bytes and live Convex subscriptions. `pnpm test:e2e` drives Web and Expo Web with prominently labelled synthetic illustrations, checks selection/draft persistence, and verifies safe failure with a deliberately unusable mailbox credential. It never sends external email and does not validate the image supplier, Microsoft production authorization or a physical phone.

Screenshots and test reports are written to ignored `test-results/`. They are development evidence, not proof of the pending real-service demonstration.

The authorized two-dog comparison at [Reference / A / B / C](demo-media/composition-example.jpg) came from a real automatic batch. The private Gmail rehearsal uses the source binding in [Gmail test setup](GMAIL-TEST.md). Show the test recipient from the send panel.
