-- Data dictionary schema (representative extract).
-- Field↔dependency relationships are stored as JSON arrays on the field rows and
-- exposed as flat views so the impact report and the graph share one query surface.
-- Sanitized: no seed data, credentials, or private object identifiers.

-- HubSpot objects we catalogue (contacts = "0-1", companies = "0-2", deals = "0-3",
-- custom objects = "2-XXXXXXXX").
create table objects (
  object_type   text primary key,      -- HubSpot objectTypeId
  api_name      text not null,
  label         text,
  record_count  bigint,
  is_custom     boolean default false,
  last_synced_at timestamptz
);

create table fields (
  id            uuid primary key default gen_random_uuid(),
  object_type   text not null references objects(object_type) on delete cascade,
  internal_name text not null,         -- HubSpot internal property name
  label         text,
  type          text,
  description   text,
  created_by    text,
  -- [{ "id": <dependency uuid>, "read_only": <bool> }]  (read_only=false => a workflow writes it)
  dependencies  jsonb not null default '[]'::jsonb,
  unique (object_type, internal_name)
);

-- Workflows, forms, lists, calculated properties — anything that references a field.
create table dependencies (
  id            uuid primary key default gen_random_uuid(),
  type          text not null check (type in ('workflow','form','list','calculation','report')),
  name          text,
  internal_name text,                  -- external id (flow id, form guid, list id)
  object_type   text,
  unique (type, internal_name)
);

-- Flat edge view: unnest each field's dependency array into one row per link.
-- Both the impact "blast-radius" report and the React Flow graph read from this.
create or replace view v_field_dependency_edges as
select
  f.id                                      as field_id,
  f.object_type,
  f.internal_name                           as field_internal_name,
  (d ->> 'id')::uuid                        as dependency_id,
  coalesce((d ->> 'read_only')::boolean, true) as read_only,
  dep.type                                  as dependency_type,
  dep.name                                  as dependency_name
from fields f
cross join lateral jsonb_array_elements(coalesce(f.dependencies, '[]'::jsonb)) as d
left join dependencies dep on dep.id = (d ->> 'id')::uuid;

-- Directional "workflow A feeds into workflow B": A writes a field that B reads/enrolls on.
-- This is the meaningful causal graph. A naive "share any field" join produces ~98% noise,
-- because common system fields are read by dozens of workflows.
create or replace view v_workflow_connections as
select distinct
  w.dependency_id   as from_workflow_id,   -- A (writes the field)
  w.dependency_name as from_workflow_name,
  r.dependency_id   as to_workflow_id,     -- B (reads / enrolls on it)
  r.dependency_name as to_workflow_name
from v_field_dependency_edges w
join v_field_dependency_edges r
  on w.field_id = r.field_id
 and w.dependency_id <> r.dependency_id
where w.dependency_type = 'workflow' and r.dependency_type = 'workflow'
  and w.read_only = false   -- A writes
  and r.read_only = true;   -- B reads
