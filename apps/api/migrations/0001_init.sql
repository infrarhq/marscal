-- marscal schema. One marscal instance is one organisation.

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE team_role AS ENUM ('owner', 'admin', 'member');
CREATE TYPE membership_source AS ENUM ('manual', 'idp', 'scim');
CREATE TYPE scheduling_type AS ENUM ('personal', 'collective', 'round_robin');
CREATE TYPE host_role AS ENUM ('fixed', 'pooled');
CREATE TYPE booking_status AS ENUM ('pending', 'accepted', 'cancelled', 'rejected');
CREATE TYPE calendar_provider AS ENUM ('caldav', 'google', 'microsoft');

-- ── Identity ────────────────────────────────────────────────────────────────

CREATE TABLE users (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Null until the first OIDC login of a user pre-provisioned through SCIM.
  oidc_issuer              text,
  oidc_subject             text,
  scim_external_id         text UNIQUE,
  email                    citext NOT NULL UNIQUE,
  name                     text NOT NULL,
  username                 citext NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9-]{1,38}$'),
  timezone                 text NOT NULL DEFAULT 'UTC',
  time_format              smallint NOT NULL DEFAULT 24 CHECK (time_format IN (12, 24)),
  bio                      text NOT NULL DEFAULT '',
  is_admin                 boolean NOT NULL DEFAULT false,
  idp_groups               text[] NOT NULL DEFAULT '{}',
  -- Calendar that receives new bookings (FK added below, after calendars).
  destination_calendar_id  uuid,
  disabled_at              timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (oidc_issuer, oidc_subject),
  CHECK ((oidc_issuer IS NULL) = (oidc_subject IS NULL))
);

CREATE TABLE sessions (
  token_hash  bytea PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  -- Sent back as id_token_hint for RP-initiated logout.
  id_token    text,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE api_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name          text NOT NULL,
  -- First characters of the key, shown in the UI to tell keys apart.
  prefix        text NOT NULL,
  key_hash      bytea NOT NULL UNIQUE,
  last_used_at  timestamptz,
  expires_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ── Teams and IdP groups ────────────────────────────────────────────────────

CREATE TABLE teams (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         citext NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE team_members (
  team_id     uuid NOT NULL REFERENCES teams ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role        team_role NOT NULL DEFAULT 'member',
  -- 'idp' and 'scim' rows are owned by group mappings and rewritten on sync.
  source      membership_source NOT NULL DEFAULT 'manual',
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user_idx ON team_members (user_id);

CREATE TABLE group_mappings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idp_group   text NOT NULL,
  team_id     uuid NOT NULL REFERENCES teams ON DELETE CASCADE,
  role        team_role NOT NULL DEFAULT 'member',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idp_group, team_id)
);

-- SCIM groups pushed by the IdP; members feed users.idp_groups.
CREATE TABLE scim_groups (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id   text UNIQUE,
  display_name  text NOT NULL UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE scim_group_members (
  group_id  uuid NOT NULL REFERENCES scim_groups ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);

-- ── Availability ────────────────────────────────────────────────────────────

CREATE TABLE schedules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name        text NOT NULL,
  timezone    text NOT NULL,
  rules       jsonb NOT NULL DEFAULT '[]',
  overrides   jsonb NOT NULL DEFAULT '[]',
  is_default  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX schedules_user_idx ON schedules (user_id);
CREATE UNIQUE INDEX schedules_one_default ON schedules (user_id) WHERE is_default;

CREATE TABLE out_of_office (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  period            tstzrange NOT NULL,
  reason            text NOT NULL DEFAULT '',
  -- Guests landing on the user's pages are pointed to this colleague.
  redirect_user_id  uuid REFERENCES users ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT isempty(period))
);
CREATE INDEX out_of_office_user_idx ON out_of_office USING gist (user_id, period);

-- ── Calendars ───────────────────────────────────────────────────────────────

CREATE TABLE calendar_connections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  provider        calendar_provider NOT NULL,
  account         text NOT NULL,
  -- AES-256-GCM sealed JSON: CalDAV URL + credentials, or OAuth tokens.
  credentials     bytea NOT NULL,
  status          text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'error')),
  last_error      text,
  last_synced_at  timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calendar_connections_user_idx ON calendar_connections (user_id);

CREATE TABLE calendars (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id    uuid NOT NULL REFERENCES calendar_connections ON DELETE CASCADE,
  external_id      text NOT NULL,
  name             text NOT NULL,
  color            text,
  read_only        boolean NOT NULL DEFAULT false,
  check_conflicts  boolean NOT NULL DEFAULT true,
  UNIQUE (connection_id, external_id)
);

ALTER TABLE users ADD CONSTRAINT users_destination_calendar_fk
  FOREIGN KEY (destination_calendar_id) REFERENCES calendars ON DELETE SET NULL;

-- ── Event types ─────────────────────────────────────────────────────────────

CREATE TABLE event_types (
  id                             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                        uuid REFERENCES users ON DELETE CASCADE,
  team_id                        uuid REFERENCES teams ON DELETE CASCADE,
  slug                           citext NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  title                          text NOT NULL,
  description                    text NOT NULL DEFAULT '',
  position                       integer NOT NULL DEFAULT 0,
  color                          text,
  scheduling_type                scheduling_type NOT NULL DEFAULT 'personal',
  duration_minutes               integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 720),
  -- Extra lengths the guest may choose; the default length is always offered.
  duration_options               integer[] NOT NULL DEFAULT '{}',
  slot_interval_minutes          integer CHECK (slot_interval_minutes BETWEEN 5 AND 720),
  buffer_before_minutes          integer NOT NULL DEFAULT 0 CHECK (buffer_before_minutes BETWEEN 0 AND 240),
  buffer_after_minutes           integer NOT NULL DEFAULT 0 CHECK (buffer_after_minutes BETWEEN 0 AND 240),
  minimum_notice_minutes         integer NOT NULL DEFAULT 120 CHECK (minimum_notice_minutes >= 0),
  booking_window_days            integer DEFAULT 60 CHECK (booking_window_days > 0),
  max_bookings_per_day           integer CHECK (max_bookings_per_day > 0),
  max_bookings_per_week          integer CHECK (max_bookings_per_week > 0),
  minimum_cancel_notice_minutes  integer NOT NULL DEFAULT 0 CHECK (minimum_cancel_notice_minutes >= 0),
  -- Group events: several attendees share one booking.
  seats_per_slot                 integer CHECK (seats_per_slot BETWEEN 2 AND 1000),
  seats_show_attendees           boolean NOT NULL DEFAULT false,
  -- {"interval": "week" | "month", "maxCount": n}: guests book a series.
  recurrence                     jsonb,
  requires_confirmation          boolean NOT NULL DEFAULT false,
  hidden                         boolean NOT NULL DEFAULT false,
  locked_timezone                text,
  success_redirect_url           text,
  location                       jsonb NOT NULL DEFAULT '{"kind":"video"}',
  -- [{id, type, label, required, options?, placeholder?}]
  questions                      jsonb NOT NULL DEFAULT '[]',
  schedule_id                    uuid REFERENCES schedules ON DELETE SET NULL,
  created_at                     timestamptz NOT NULL DEFAULT now(),
  updated_at                     timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) <> (team_id IS NULL)),
  CHECK ((team_id IS NULL) = (scheduling_type = 'personal'))
);
CREATE UNIQUE INDEX event_types_user_slug ON event_types (user_id, slug) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX event_types_team_slug ON event_types (team_id, slug) WHERE team_id IS NOT NULL;

CREATE TABLE event_type_hosts (
  event_type_id  uuid NOT NULL REFERENCES event_types ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role           host_role NOT NULL,
  priority       integer NOT NULL DEFAULT 2 CHECK (priority BETWEEN 0 AND 4),
  weight         integer NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 100),
  PRIMARY KEY (event_type_id, user_id)
);

-- ── Bookings ────────────────────────────────────────────────────────────────

CREATE TABLE bookings (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uid                  text NOT NULL UNIQUE,
  event_type_id        uuid REFERENCES event_types ON DELETE SET NULL,
  title                text NOT NULL,
  start_at             timestamptz NOT NULL,
  end_at               timestamptz NOT NULL,
  status               booking_status NOT NULL,
  location             jsonb NOT NULL,
  -- iCalendar UID, kept across reschedules so calendar clients update in place.
  ical_uid             text NOT NULL,
  -- Seat capacity captured at booking time; null for one-to-one bookings.
  seats_total          integer,
  -- Bookings created together as a recurring series share this id.
  recurrence_id        uuid,
  ical_sequence        integer NOT NULL DEFAULT 0,
  rescheduled_from     uuid REFERENCES bookings ON DELETE SET NULL,
  cancellation_reason  text,
  cancelled_by         text CHECK (cancelled_by IN ('attendee', 'host', 'system')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (end_at > start_at)
);
CREATE INDEX bookings_event_type_idx ON bookings (event_type_id, start_at);
CREATE INDEX bookings_recurrence_idx ON bookings (recurrence_id) WHERE recurrence_id IS NOT NULL;

CREATE TABLE booking_attendees (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id         uuid NOT NULL REFERENCES bookings ON DELETE CASCADE,
  name               text NOT NULL,
  email              citext NOT NULL,
  timezone           text NOT NULL,
  notes              text NOT NULL DEFAULT '',
  responses          jsonb NOT NULL DEFAULT '{}',
  -- sha256 of the attendee's private cancel/reschedule token.
  manage_token_hash  bytea NOT NULL UNIQUE,
  cancelled_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_attendees_booking_idx ON booking_attendees (booking_id);
CREATE UNIQUE INDEX booking_attendees_one_seat ON booking_attendees (booking_id, email) WHERE cancelled_at IS NULL;

-- One row per host. The exclusion constraint makes double booking impossible
-- even when two guests race for the same slot.
CREATE TABLE booking_hosts (
  booking_id    uuid NOT NULL REFERENCES bookings ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  period        tstzrange NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  is_organizer  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (booking_id, user_id),
  CONSTRAINT booking_hosts_no_overlap EXCLUDE USING gist (user_id WITH =, period WITH &&) WHERE (active)
);

-- Events marscal wrote into external calendars, to update or delete them later.
CREATE TABLE booking_references (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid NOT NULL REFERENCES bookings ON DELETE CASCADE,
  calendar_id    uuid REFERENCES calendars ON DELETE SET NULL,
  external_id    text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_references_booking_idx ON booking_references (booking_id);

-- ── Automation ──────────────────────────────────────────────────────────────

CREATE TABLE workflows (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid REFERENCES users ON DELETE CASCADE,
  team_id         uuid REFERENCES teams ON DELETE CASCADE,
  name            text NOT NULL,
  trigger         text NOT NULL CHECK (trigger IN ('booked', 'cancelled', 'rescheduled', 'before_start', 'after_end')),
  offset_minutes  integer NOT NULL DEFAULT 0 CHECK (offset_minutes BETWEEN 0 AND 43200),
  action          text NOT NULL CHECK (action IN ('email_attendees', 'email_hosts', 'email_address')),
  email_to        text,
  subject         text NOT NULL,
  body            text NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) <> (team_id IS NULL))
);

CREATE TABLE workflow_event_types (
  workflow_id    uuid NOT NULL REFERENCES workflows ON DELETE CASCADE,
  event_type_id  uuid NOT NULL REFERENCES event_types ON DELETE CASCADE,
  PRIMARY KEY (workflow_id, event_type_id)
);

CREATE TABLE webhooks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES users ON DELETE CASCADE,
  team_id     uuid REFERENCES teams ON DELETE CASCADE,
  url         text NOT NULL,
  -- AES-256-GCM sealed signing secret.
  secret      bytea NOT NULL,
  events      text[] NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) <> (team_id IS NULL))
);

CREATE TABLE webhook_deliveries (
  id           bigserial PRIMARY KEY,
  webhook_id   uuid NOT NULL REFERENCES webhooks ON DELETE CASCADE,
  event        text NOT NULL,
  status_code  integer,
  success      boolean NOT NULL,
  error        text,
  duration_ms  integer,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_deliveries_webhook_idx ON webhook_deliveries (webhook_id, created_at DESC);

CREATE TABLE routing_forms (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid REFERENCES users ON DELETE CASCADE,
  team_id      uuid REFERENCES teams ON DELETE CASCADE,
  slug         citext NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  fields       jsonb NOT NULL DEFAULT '[]',
  -- [{conditions: [{fieldId, op, value}], action: {type, eventTypeId?, url?, message?}}]
  routes       jsonb NOT NULL DEFAULT '[]',
  fallback     jsonb NOT NULL DEFAULT '{"type":"message","message":"Thank you, we will get back to you."}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) <> (team_id IS NULL))
);

CREATE TABLE routing_form_responses (
  id          bigserial PRIMARY KEY,
  form_id     uuid NOT NULL REFERENCES routing_forms ON DELETE CASCADE,
  response    jsonb NOT NULL,
  routed_to   jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX routing_form_responses_form_idx ON routing_form_responses (form_id, created_at DESC);

-- ── Platform ────────────────────────────────────────────────────────────────

-- Durable job queue (transactional outbox): emails, calendar writes, webhooks,
-- reminders. Workers claim rows with FOR UPDATE SKIP LOCKED.
CREATE TABLE jobs (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL,
  payload       jsonb NOT NULL,
  run_at        timestamptz NOT NULL DEFAULT now(),
  attempts      integer NOT NULL DEFAULT 0,
  max_attempts  integer NOT NULL DEFAULT 8,
  locked_until  timestamptz,
  last_error    text,
  done_at       timestamptz,
  failed_at     timestamptz,
  -- Lets a booking replace its pending reminders on reschedule or cancel.
  group_key     text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_due_idx ON jobs (run_at) WHERE done_at IS NULL AND failed_at IS NULL;
CREATE INDEX jobs_group_idx ON jobs (group_key) WHERE group_key IS NOT NULL AND done_at IS NULL;

CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  actor_id     uuid REFERENCES users ON DELETE SET NULL,
  action       text NOT NULL,
  target_type  text,
  target_id    text,
  data         jsonb NOT NULL DEFAULT '{}',
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);

CREATE TABLE instance_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
