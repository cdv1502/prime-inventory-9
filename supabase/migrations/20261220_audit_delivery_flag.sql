-- Applied 2026-12-20 via Supabase MCP (migration audit_delivery_flag).
-- audit.doc_flags(kind, doc_id, delivery). audit_write op 'delivery' {kind, doc_id, on}.
-- audit_read: 'despachos' rows and 'documento' return boolean "delivery".
create table if not exists audit.doc_flags (
  kind text not null, doc_id text not null, delivery boolean not null default false,
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  primary key (kind, doc_id));
