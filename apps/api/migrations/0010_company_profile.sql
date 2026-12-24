-- Private invoicing data belongs to the organisation, separate from public branding.
CREATE TABLE company_profile (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO company_profile (id) VALUES (true);
