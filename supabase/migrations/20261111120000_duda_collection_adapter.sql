-- Remaining-bodies Phase C: the Duda document-collection adapter (lib/adapters/dudaCollection.ts),
-- used for eight Harris County ESDs. Additive only: widens the check on sources.adapter.
-- Apply after 20261110120000_wp_document_library_adapter.sql.

alter table public.sources drop constraint if exists sources_adapter_check;
alter table public.sources
  add constraint sources_adapter_check
  check (adapter in ('legistar', 'boardbook', 'primegov', 'llm_extract', 'manual', 'diligent', 'boarddocs', 'utilitytaxservice', 'wp_document_library', 'duda_collection'));
