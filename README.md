# HubSpot Data Dictionary &amp; Impact Analysis

> An internal, read-only web app that maps every HubSpot field to the automations that depend on it — so RevOps can answer **“what breaks if I change or delete this field?”** *before* they touch it.

**🔗 Live demo:** https://hubspot-data-dictionary.lovable.app &nbsp;·&nbsp; *(access-restricted — requires internal Google SSO; see [Notes](#notes))*

**Stack:** TypeScript · React (TanStack Start) · PostgreSQL (Supabase) · React Flow · HubSpot REST API

---

> **About this repository**
> This is a **sanitized, public extract** of an internal tool. The README, architecture, database schema, and code samples are **representative** of the real implementation; all internal data, credentials, customer records, private object IDs, and the running deployment are intentionally omitted. Nothing here contains secrets or proprietary data.

---

## Screenshots

**Impact analysis — “what breaks if I change this field?”**
Pick a field, get a severity-scored report of every workflow, list, form, and calculated property that reads or writes it.

![Impact analysis view](docs/impact.png)

**Dependency graph — fields, workflows, and directional “feeds into” links**
Traverse `field → workflow` connections one neighborhood at a time; arrows show when one workflow writes a field another workflow reads.

![Dependency graph view](docs/graph.png)

<sub>UI shown with placeholder data.</sub>

## The problem

A HubSpot portal accumulates **thousands of custom fields** that quietly feed workflows, active lists, forms, and calculated properties. Editing or deleting one field can silently break automations no one remembers building. HubSpot’s native UI gives no consolidated “where is this field used?” view, so changes become guesswork.

This tool ingests the entire portal and turns it into a searchable **data dictionary with impact analysis**.

At the scale it was built against:

| Metric | Value |
| --- | --- |
| Objects catalogued | **6** (Contacts, Companies, Deals + 3 custom) |
| Fields catalogued | **~1,900** |
| Workflows parsed | **280** |
| Dependency links mapped | **~1,300** (workflows, lists, forms, calculated properties) |
| Documentation coverage surfaced | **~68%** (with the undocumented, high-usage gaps flagged) |

## Key features

- **Data dictionary** — every field per object with type, description, owner, and documentation status; full-text search.
- **Impact analysis (“blast radius”)** — pick a field, get a severity-scored report of everything that reads or writes it, so risk is obvious before a change.
- **Dependency graph** — an interactive React Flow view to traverse `field → workflow / list / form / calculation` one neighborhood at a time.
- **Workflow → workflow “feeds into”** — directional links showing when one workflow *writes* a field that another workflow *reads/enrolls on* (see [Technical highlights](#technical-highlights)).
- **Cleanup view** — deterministically flags **used-but-undocumented** fields (documentation debt) and **unused** fields (safe to delete).
- **Data-model ERD** — object-relationship overview.
- **Incremental sync** — pulls fields + automations from the HubSpot API on a schedule; idempotent upserts.

## Architecture

```mermaid
flowchart LR
    HS[HubSpot REST API<br/>properties · flows · lists · forms] -->|scheduled sync| SYNC[Sync service<br/>server-side, parses flow JSON]
    SYNC -->|idempotent upserts| DB[(PostgreSQL / Supabase<br/>fields · dependencies · views)]
    DB --> API[Typed queries + SQL views]
    API --> UI[React / TanStack Start UI<br/>Dictionary · Impact · Graph · Cleanup]
```

The source of truth is a small, normalized Postgres schema. Field↔dependency relationships are stored as JSON arrays and exposed as a flat **edge view** so the impact report and the graph both read from one query surface. See [`sql/schema.sql`](sql/schema.sql).

## Technical highlights

### 1. Deterministic workflow write-detection (parser bug → correct causality)

HubSpot “flows” return a JSON tree of enrollment criteria and actions. Property references show up in two very different roles:

- **Reads** — enrollment/branch filters, under keys named `property` / `propertyName`.
- **Writes** — *set-property* actions (`actionTypeId: "0-5"`), where the target field is nested under **`fields.property_name`**.

The original parser only collected `property` / `propertyName`, so it **missed every write** — 100% of ~850 workflow→field references were mislabeled as reads (0 writes). Fixing the parser to treat `property_name` as a write recovered **223 write edges** and, critically, restored *causality* to the graph. See [`src/lib/hubspot-sync.ts`](src/lib/hubspot-sync.ts).

### 2. Directional “workflow-A-feeds-into-workflow-B”, derived in SQL

Once writes vs. reads were correct, a single Postgres view derives the workflow dependency graph:

> Workflow **A writes** field X **and** workflow **B reads/enrolls on** field X ⇒ **A feeds into B.**

This produced **337 meaningful directional links** across 73 upstream / 70 downstream workflows.

A naïve “two workflows are connected if they touch the same field” approach was explicitly rejected — it generated **14,697 edges (~98% noise)**, because common system fields (e.g. *last-modified date*) are read by dozens of workflows and collapse into giant meaningless cliques. The write→read model keeps only the edges that represent real cause-and-effect.

### 3. One edge model for both impact reports and the graph

Field↔dependency links live as JSON arrays on the field rows, unnested into a flat `v_field_dependency_edges` view. The impact “blast-radius” report and the React Flow graph query the same view, keeping the read model consistent and cheap. Severity is scored from dependency count + whether any dependency *writes* the field. See [`src/lib/impact.ts`](src/lib/impact.ts).

## Data model

```mermaid
erDiagram
    OBJECTS ||--o{ FIELDS : "has"
    FIELDS ||--o{ FIELD_DEPENDENCY : "referenced by"
    DEPENDENCIES ||--o{ FIELD_DEPENDENCY : "references"
    OBJECTS {
      text object_type PK
      text label
      bigint record_count
    }
    FIELDS {
      uuid id PK
      text object_type FK
      text internal_name
      text description
      jsonb dependencies
    }
    DEPENDENCIES {
      uuid id PK
      text type "workflow|form|list|calculation"
      text name
    }
```

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript |
| Frontend | React, TanStack Start (Router + Query) |
| Visualization | React Flow (`@xyflow/react`) |
| Database | PostgreSQL (Supabase), SQL views, row-level security |
| Integration | HubSpot REST API (CRM properties, Automation v4 flows, lists, forms) |

## Notes

- The **live deployment is access-restricted** to an internal Google Workspace (SSO). The link is included for completeness; it will present a sign-in wall to external visitors.
- This repo is a **portfolio extract**, not a runnable clone — it omits environment config, credentials, and the ingested data by design.

## About

This project was built during my Software Engineering internship at **[Lovable](https://lovable.dev)**, as an internal data-governance tool for the GTM / RevOps team.

## License

[MIT](LICENSE)
