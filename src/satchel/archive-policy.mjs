// Complete native data, small-file originals, import provenance and review history.
// Version-bound text derivatives follow originals through the native archive
// and the same erasure epoch fence; current access is checked after restore.
// Identity, sessions, outboxes and private configuration stay in Base's exclusions.
const restoredChaseReason = 'Restored archive requires fresh counsel authorization';

export default {
 product: 'legal/satchel',
 excludeTables: ['s_document_upload_batches','s_document_uploads','s_document_upload_parts','s_document_upload_gc','s_proposal_sponsor_links','bs_settings','bs_overrides','bs_logo','bs_team','bs_audit','bs_assert','agent_door_state','agent_door_agents','agent_door_audit','agent_door_calls','agent_door_approvals','agent_door_reviews','agent_door_events','agent_door_usage','s_mfa','s_mfa_sessions','s_microsoft_connector','s_microsoft_jobs','s_settlement_authority','s_retainer_requests','s_trust_statement_releases','s_production_shares','s_production_delivery_receipts','s_agent_keys','s_guard','s_intake_tokens','s_intake_rate_limits','s_intake_uploads','s_integrations','s_integration_requests','s_integration_events','s_webhook_deliveries','s_webhook_attempts','s_consult_rate_limits'],
 buckets: { matterOriginals: { prefix: 'matter/', objectReferences: { table: 's_document_r2_versions', keyColumn: 'object_key' } }, originals: { prefix: 'intake/', objectReferences: { table: 's_intake_files', keyColumn: 'object_key' } } },
 replaceableTables: ['s_meta','s_number_settings','s_trust_transfer_policy'],
 importSafety: {s_portal_evidence_chases: {status: ['stopped'], stop_reason: [restoredChaseReason]}},
 importRow(table, row) {
  if (table === 's_portal_evidence_chases' && row.status === 'active') {
   return {...row, status: 'stopped', stop_reason: restoredChaseReason};
  }
  return row;
 },
 requiredConfiguration: ['OWNER_EMAIL','SESSION_SECRET','SETUP_TOKEN','AUTH_ORIGIN','MAIL_PROVIDER','MAIL_FROM'],
};
