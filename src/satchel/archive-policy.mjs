// Complete native data, small-file originals, import provenance and review history.
// Version-bound text derivatives follow originals through the native archive
// and the same erasure epoch fence; current access is checked after restore.
// Identity, sessions, outboxes and private configuration stay in Base's exclusions.
const restoredChaseReason = 'Restored archive requires fresh counsel authorization';

export default {
 product: 'legal/satchel',
 // Reminder policy and delivery history travel; local consent to send does not.
 // Keep outstanding Business token denials across backup and restore.
 includeTables: ['agent_door_access_revocations'],
 excludeTables: ['s_document_upload_batches','s_document_uploads','s_document_upload_parts','s_document_upload_gc','s_proposal_sponsor_links','bs_settings','bs_overrides','bs_logo','bs_team','bs_audit','bs_assert','agent_door_state','agent_door_agents','agent_door_audit','agent_door_calls','agent_door_approvals','agent_door_reviews','agent_door_events','s_agent_decision_bindings','agent_door_usage','s_mfa','s_mfa_sessions','s_microsoft_connector','s_microsoft_jobs','s_settlement_authority','s_retainer_requests','s_trust_statement_releases','s_production_shares','s_production_delivery_receipts','s_agent_keys','s_guard','s_intake_tokens','s_intake_rate_limits','s_intake_uploads','s_integrations','s_integration_requests','s_integration_events','s_webhook_deliveries','s_webhook_attempts','s_consult_rate_limits','s_staff_reminder_mail_authority','s_write_actor'],
 buckets: { matterOriginals: { prefix: 'matter/', objectReferences: { table: 's_document_r2_versions', keyColumn: 'object_key' } }, originals: { prefix: 'intake/', objectReferences: { table: 's_intake_files', keyColumn: 'object_key' } } },
 replaceableTables: ['s_meta','s_number_settings','s_trust_transfer_policy'],
 acceptedSchemas: {
  // Migration 0135 introduced chases before escalation could link a task.
  '74f0c1164475b3528a906cc85e357b10fdc45fe19e4c413dae01e9ec7b498156': {
   upgradeRow: (table, row) => table === 's_portal_evidence_chases' ? {...row, escalation_task_id: null} : row,
  },
  // Through migration 0136 the same tables and columns used the earlier upload trigger.
  '510c0f46eeb864dbb5eac4533a6a0279a14eac93d3e7fe8971e5e02339318d65': {upgradeRow: (_table, row) => row},
 },
 importSafety: {
  s_portal_evidence_chases: {status: ['stopped'], stop_reason: [restoredChaseReason]},
  s_request_uploads: {content_base64: ['']},
 },
 importRow(table, row) {
  if (table === 's_portal_evidence_chases' && row.status === 'active') {
   return {...row, status: 'stopped', stop_reason: restoredChaseReason};
  }
  if (table === 's_request_uploads' && row.review === 'accepted' && row.document_id !== null) {
   return {...row, content_base64: ''};
  }
  return row;
 },
 requiredConfiguration: ['OWNER_EMAIL','SESSION_SECRET','SETUP_TOKEN','AUTH_ORIGIN','MAIL_PROVIDER','MAIL_FROM'],
};
