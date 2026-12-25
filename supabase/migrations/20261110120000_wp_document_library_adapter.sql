-- Remaining-bodies Phase A: the WordPress Document Library Pro adapter (lib/adapters/wpDocumentLibrary.ts),
-- used for the Port Commission's own agendas. Additive only: widens the check on sources.adapter.

alter table public.sources drop constraint if exists sources_adapter_check;
alter table public.sources
  add constraint sources_adapter_check
  check (adapter in ('legistar', 'boardbook', 'primegov', 'llm_extract', 'manual', 'diligent', 'boarddocs', 'utilitytaxservice', 'wp_document_library'));
