-- A single dedicated organisation owns its Stripe binding. Never persist hosted
-- checkout URLs, card details, API keys, or the contents of incoming events.
ALTER TABLE cloud_settings
  ADD COLUMN stripe_account text,
  ADD COLUMN stripe_customer text,
  ADD COLUMN stripe_order uuid,
  ADD COLUMN stripe_checkout text,
  ADD COLUMN stripe_checkout_expires timestamptz,
  ADD COLUMN stripe_subscription text,
  ADD COLUMN stripe_price text,
  ADD COLUMN stripe_quantity integer CHECK (stripe_quantity BETWEEN 1 AND 1000),
  ADD COLUMN stripe_status text CHECK (stripe_status IN
    ('checkout','pending','active','past_due','canceled','expired')),
  ADD COLUMN stripe_paid_until timestamptz,
  ADD COLUMN stripe_cancel_at_end boolean NOT NULL DEFAULT false;

CREATE TABLE stripe_events (
  id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);
