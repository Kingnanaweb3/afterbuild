-- Afterbuild core schema. Every row is scoped by founder_id.

CREATE TABLE founders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text,
  stated_goal text,
  stated_goal_set_at timestamptz,
  -- The period the founder looks back on. Presets are resolved to fixed dates when chosen.
  period_start date NOT NULL,
  period_end date NOT NULL,
  period_preset text NOT NULL DEFAULT 'this_year'
    CHECK (period_preset IN ('this_year','last_year','this_quarter','last_quarter','last_30_days','last_90_days','custom')),
  -- Fixed "today" for the review. Used by the sample founder so its yearbook never drifts.
  review_as_of date,
  is_sample boolean NOT NULL DEFAULT false,
  is_sample_template boolean NOT NULL DEFAULT false,
  session_token_hash text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('chatgpt','claude','github','mcp')),
  status text NOT NULL DEFAULT 'imported' CHECK (status IN ('imported','failed')),
  label text,
  item_count int NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sources_founder_idx ON sources (founder_id);

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  repo text,
  on_goal boolean,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('shipped','stalled','dropped','active')),
  stage_reached text,
  first_seen timestamptz,
  last_seen timestamptz,
  first_shipped_at timestamptz,
  renamed_by_user boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (founder_id, slug)
);

CREATE TABLE activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (source IN ('chatgpt','claude','github','mcp')),
  actor_type text NOT NULL CHECK (actor_type IN ('human','agent')),
  actor_name text,
  occurred_at timestamptz NOT NULL,
  project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  activity_type text NOT NULL DEFAULT 'conversation' CHECK (activity_type IN
    ('conversation','decision','research','code','commit','release','task','tool_call','error')),
  title text NOT NULL,
  summary text,
  outcome text NOT NULL DEFAULT 'unknown' CHECK (outcome IN ('completed','abandoned','in_progress','failed','unknown')),
  evidence_ref text,
  stage text CHECK (stage IN ('idea','research','planning','building','testing','deploying','launched')),
  blocker_tag text,
  ai_tool text,
  ai_role text CHECK (ai_role IN ('research','coding','writing','planning','automation','design','other')),
  is_decision boolean NOT NULL DEFAULT false,
  is_idea boolean NOT NULL DEFAULT false,
  is_shipped_signal boolean NOT NULL DEFAULT false,
  -- Name the classifier (or importer) proposed for this event's project, before clustering.
  project_hint text,
  classified boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (founder_id, source, evidence_ref)
);
CREATE INDEX events_founder_time_idx ON activity_events (founder_id, occurred_at);
CREATE INDEX events_founder_project_idx ON activity_events (founder_id, project_id);
CREATE INDEX events_unclassified_idx ON activity_events (founder_id) WHERE classified = false;

CREATE TABLE ai_tools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  name text NOT NULL,
  category text,
  is_paid boolean NOT NULL DEFAULT false,
  monthly_cost numeric(10,2),
  UNIQUE (founder_id, name)
);

CREATE TABLE insights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('built','decisions','discovery','stall_pattern','goal_drift',
    'blockers','pace','ai_workforce','buried_ideas','ai_followthrough','agent_record','ai_overlap','skills',
    'recommendation')),
  card_key text NOT NULL,
  chapter int NOT NULL,
  title text NOT NULL,
  body text,
  numbers jsonb NOT NULL DEFAULT '{}'::jsonb,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence_event_ids uuid[] NOT NULL DEFAULT '{}',
  is_private boolean NOT NULL DEFAULT false,
  enough_data boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (founder_id, card_key)
);

CREATE TABLE recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  based_on_insight_ids uuid[] NOT NULL DEFAULT '{}',
  sort int NOT NULL DEFAULT 0
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES founders(id) ON DELETE CASCADE,
  -- The period this report was built for (a copy of the founder's period when the build was queued).
  period_start date NOT NULL,
  period_end date NOT NULL,
  status text NOT NULL DEFAULT 'building' CHECK (status IN ('building','ready')),
  -- Ordered list of build steps still to run, for the step-by-step builder.
  pending_steps text[] NOT NULL DEFAULT '{}',
  theme text,
  summary text,
  generated jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_status jsonb NOT NULL DEFAULT '{}'::jsonb,
  share_slug text UNIQUE,
  share_settings jsonb NOT NULL DEFAULT '{"enabled": false, "show_private": false, "highlights": []}'::jsonb,
  generated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (founder_id)
);
