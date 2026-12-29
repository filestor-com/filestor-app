---
order: 53
path: /docs/cookbook/api/check-billing
navTitle: Check Billing
title: Check billing and the subscription
description: Monitor the workspace's subscription and invoices from a script, change or cancel the plan, and hand the steps that need a browser to a person.
---

Watch the workspace's subscription from a script, such as a daily job that warns before the workspace stops working, and make the plan changes that don't need a browser. Payments run through Stripe: a script can read everything and change or cancel the plan, but entering a card or confirming a payment is always done by a person in the browser. In the app, this is **Settings → Billing**, with the cards **Plan**, **Billing** and **Transactions**.

## Decide first

**What a script can finish.**

| Task | From a script | Needs a person in the browser |
| --- | --- | --- |
| Read the plan, status, period end, scheduled cancellation or downgrade | Yes | |
| List invoices, with links to Stripe's invoice pages | Yes | Opening the links |
| Cancel at the end of the period, or undo that | Yes | |
| Downgrade to Individual at the end of the period, or undo that | Yes | |
| Upgrade to Team | Yes, when the card on file pays the invoice | When the payment needs action, such as confirming the card: the answer carries a `portalUrl` |
| Update the payment method, see Stripe's billing history | Gets a link | Opening it: the Stripe billing portal |
| Start a new subscription after the old one ended | No: checkout returns a client secret for Filestor's own payment page, not a link | In the app, **Settings → Billing** |

**Read before you retry.** Billing calls take no `Idempotency-Key`. If a plan change, cancellation or reactivation times out, read the subscription (step 1) to see whether it happened before you send it again.

**Which permissions.** `billing:read` for a monitor; `billing:manage` to change anything. Both need an admin or owner. They keep working while the subscription has lapsed, so a token can see and fix it.

## Before you start

- A token with `billing:read`, plus `billing:manage` for steps 4 to 7. See [Create an API token](/docs/cookbook/api/create-a-token).
- An admin or owner role in the workspace.
- Stripe billing set up on the server. Without it, the reads answer `{ "enabled": false }` and the changes answer `503`.
- `curl` and `jq`.

## Steps

1. **Read the subscription.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/stripe/subscription"
   ```

   This read can also write: if Filestor hasn't recorded the workspace's subscription yet, it looks it up in Stripe and saves it first. Calling it again is fine, but the [`filestor` CLI](/docs/api/cli) asks for `--confirm` on it for that reason ([Get the subscription](/docs/api/billing#get-subscription)).

   A successful answer is `HTTP 200` with a [Subscription](/docs/api/billing#object-subscription):

   ```json
   {
     "enabled": true,
     "plan": "team",
     "hasCustomer": true,
     "hasSubscription": true,
     "subscriptionStatus": "active",
     "currentPeriodEnd": "2026-12-18T09:00:00.000Z",
     "cancelAtPeriodEnd": false,
     "scheduledDowngrade": false,
     "scheduledDowngradeEffectiveAt": null,
     "memberCount": 4
   }
   ```

   How to read it:

   | You see | It means |
   | --- | --- |
   | `subscriptionStatus` `active` or `trialing` | The workspace works normally. |
   | `subscriptionStatus` `past_due`, `unpaid`, `canceled` or `incomplete_expired`, or no subscription | The subscription has lapsed: file, board and other workspace requests answer `402 SUBSCRIPTION_REQUIRED` until it's fixed. |
   | `cancelAtPeriodEnd: true` | The subscription ends at `currentPeriodEnd`. The workspace works until then. The app shows **canceling** and **Access ends**. |
   | `scheduledDowngrade: true` | The workspace moves to Individual at `scheduledDowngradeEffectiveAt`; Team features stay until then. |
   | `memberCount` above 1 | Downgrading to Individual is refused until the other members are removed. |

2. **Run it as a monitor.** This prints a summary and exits with status 1 when the subscription has lapsed or will end, so a cron job or CI step can alert on it:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/stripe/subscription" > subscription.json
   jq -r '
     if .error then "Billing read failed: \(.error)"
     elif .enabled == false then "Billing is not set up on this server."
     else
       "Plan \(.plan), status \(.subscriptionStatus // "none"), period ends \(.currentPeriodEnd // "-")",
       (if .cancelAtPeriodEnd then "WARNING: the subscription ends at \(.currentPeriodEnd)" else empty end),
       (if .scheduledDowngrade then "NOTE: moves to Individual at \(.scheduledDowngradeEffectiveAt)" else empty end)
     end' subscription.json
   jq -e '.enabled == true and (.subscriptionStatus | IN("active", "trialing")) and .cancelAtPeriodEnd == false' \
     subscription.json > /dev/null
   ```

   The last command's exit status is the monitor's result: 0 while the subscription is in good standing and not ending.

3. **List the invoices.** The 20 most recent, newest first:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/stripe/transactions" \
     | jq -r '.transactions[] | [.date[0:10], .status, .amountPaid, .amountRefunded, .currency, .description, (.hostedInvoiceUrl // "")] | @tsv'
   ```

   A successful answer is `HTTP 200` with:

   ```json
   {
     "enabled": true,
     "transactions": [
       { "id": "in_…", "date": "2026-11-18T09:00:04.000Z", "amountPaid": 1100, "amountRefunded": 0, "currency": "usd", "status": "paid", "description": "…", "hostedInvoiceUrl": "https://…", "invoicePdfUrl": "https://…" }
     ]
   }
   ```

   Amounts are in the currency's smallest unit, such as cents. Refunds are looked up only for the five most recent paid invoices; older ones show `0`.

4. **Hand off to the billing portal** when a person needs to update the card or see Stripe's history:

   ```sh
   curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/stripe/portal-session" | jq -r '.url'
   ```

   A successful answer is `HTTP 200` with `{ "url": "https://billing.stripe.com/…" }`. Send no body. Give the link to the person, who opens it in a browser; the portal returns them to **Settings → Billing**. A workspace that never had a Stripe customer answers `400`.

5. **Change the plan.** Send the plan you want:

   ```sh
   curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H 'Content-Type: application/json' -d '{"plan":"individual"}' \
     "$FILESTOR_BASE_URL/api/stripe/change-plan"
   ```

   A successful answer is `HTTP 200`, and what it means depends on the direction:

   | Change | Answer | What happens |
   | --- | --- | --- |
   | Downgrade to `individual` | `"ok": true, "scheduledDowngrade": true, "effectiveAt": "…"` | Nothing changes until the end of the period. The workspace must have no other members. Filestor emails you the date. |
   | Upgrade to `team`, paid | `"ok": true, "immediateInvoice": true, "invoiceId": "in_…", "paymentStatus": "paid"` | Team now; the prorated upgrade is invoiced at once. |
   | Upgrade to `team`, payment needs action | `"ok": false, "paymentActionRequired": true, "portalUrl": "https://billing.stripe.com/…"` | A person opens `portalUrl` to complete the payment. Read the subscription afterwards. |

   ```json
   { "ok": true, "plan": "individual", "immediateInvoice": false, "scheduledDowngrade": true, "effectiveAt": "2026-12-18T09:00:00.000Z", "invoiceId": null, "paymentStatus": "unknown" }
   ```

   An `HTTP 200` is never proof that a payment completed: read the subscription again.

   To keep the current plan instead of a scheduled downgrade:

   ```sh
   curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/stripe/cancel-scheduled-downgrade"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true, "scheduledDowngrade": false }`.

6. **Cancel the subscription** at the end of the current period:

   ```sh
   curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/stripe/cancel-subscription"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true, "cancelAtPeriodEnd": true }`. The workspace keeps working until `currentPeriodEnd`.

7. **Undo a cancellation** before the period ends:

   ```sh
   curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/stripe/reactivate-subscription"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true, "plan": "team", "requiresCheckout": false }`: the subscription continues with no new charge. With `"requiresCheckout": true`, the subscription has already ended (or Stripe couldn't confirm its state) and nothing changed: a person starts a new subscription in the app, in **Settings → Billing** with **Reactivate Plan**.

## Check that it worked

Read the subscription as in step 1. After a cancellation, `cancelAtPeriodEnd` is `true`; after undoing it, `false`. After a downgrade, `scheduledDowngrade` is `true` with its date; after an upgrade, `plan` is `team`. **Settings → Billing** shows the same, and the audit log records `billing.cancel`, `billing.reactivate`, `billing.plan_change` and `billing.portal_open` ([Export the audit log](/docs/cookbook/api/export-the-audit-log)).

## If something goes wrong

Errors from Stripe and from the billing rules carry only a message in `error`, with no `code`; match on the status and the message.

| Answer | What it means | What to do |
| --- | --- | --- |
| `{ "enabled": false }` or `503` `Stripe is not configured on this server` | Billing isn't set up on this server | Nothing to monitor |
| `409` `Remove all teammates before downgrading to Individual.` | The workspace has other members | Remove them in **Settings → Organization** first |
| `400` `This workspace has no active subscription to change.` or `This workspace doesn't have an active subscription to cancel.` | There's no subscription to change or cancel | Start one in the app |
| `400` `This workspace doesn't have a Stripe customer yet. Start a subscription first.` | Reactivating a workspace that never subscribed | Start a subscription in the app |
| `409` `No downgrade is scheduled for this workspace.` | Nothing to undo | Nothing to do |
| `502` on cancel-scheduled-downgrade | Stripe couldn't confirm the schedule | Try again |
| `400` `This workspace doesn't have an active subscription yet` | The billing portal needs a Stripe customer | Start a subscription in the app |
| `500` `Couldn't load transactions` | Stripe couldn't be reached | Try again later |
| `400 INVALID_BODY` or `INVALID_QUERY` | A body or query where none is taken, or a plan body other than `{ "plan": "individual" }` or `{ "plan": "team" }` | Fix the request |
| `403 FORBIDDEN` | Your role isn't admin or owner | Ask an admin or owner |
| `403 INSUFFICIENT_SCOPE` | The token lacks `billing:read` or `billing:manage` | Create a token with it |

## Next

- User Guide: [Billing](/docs/billing).
- [API reference: Billing](/docs/api/billing).
