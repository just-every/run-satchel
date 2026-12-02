import type { FirstRunContent } from '@runeditrun/rer/modules/first-run';
import type { Bindings } from '../auth.server';
import { admitted } from '../base/setup-state';
import branding from '../branding.json';
import { auditQuery } from './audit-record';
import { activeIntakeAssigneeSql, type IntakeQuestion } from './intake-forms';
import { starterIntakeId, starterIntakePath } from './intake-link';
import { id, now, stmt } from './model';

const installer = { id: 'system:first-run', email: 'system:first-run', role: 'system', channel: 'system' };

export async function applyFirstRun(env: Bindings, content: FirstRunContent) {
 const name = typeof content.name === 'string' ? content.name.trim() : '';
 if (!name) return;

 const db = env.DB;
 const owner = await stmt(db, "SELECT email FROM oa_operators WHERE role='owner' AND status='active' ORDER BY created_at,id LIMIT 1").first<{email:string}>();
 // Setup may check Worker health before Base claims the configured principal.
 const assignedEmail = (owner?.email ?? env.OWNER_EMAIL).trim().toLowerCase();
 const offers = Array.isArray(content.offers) ? content.offers : [];
 const choices = [...new Set(offers.map(offer => typeof offer?.name === 'string' ? offer.name.trim() : '').filter(name => name && name !== 'Other'))].slice(0, 29);
 const questions: IntakeQuestion[] = choices.length
  ? [{ key: 'practice', label: 'What can we help you with?', type: 'select', required: false, options: [...choices, 'Other'] }]
  : [];
 const snapshot = {
  title: 'New client inquiry',
  practice: 'Legal inquiries',
  practiceCode: null,
  firmName: branding.name,
  logoDataUrl: '',
  assignedEmail,
  consentText: 'I consent to this firm receiving and reviewing my inquiry. Submitting an inquiry does not create an attorney-client relationship. Please share only non-confidential information.',
  questions
 };
 const revision = id(), at = now(), encoded = JSON.stringify(snapshot);
 const audit = auditQuery(installer, 'intake.form_seeded', starterIntakeId, JSON.stringify({ revision, version: 1 }));
 // The form, immutable version and audit all commit together. Only the winning
 // revision writes the last two rows, including when another isolate runs first.
 await db.batch([
  stmt(db, `INSERT INTO s_intake_forms(id,revision,version,published,assigned_email,snapshot,updated_by,updated_at)
   SELECT ?,?,1,1,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM s_intake_forms)`,
  starterIntakeId, revision, assignedEmail, encoded, installer.email, at),
  stmt(db, `INSERT INTO s_intake_form_versions(form_id,version,revision,snapshot,created_by,created_at)
   SELECT id,version,revision,snapshot,updated_by,updated_at FROM s_intake_forms WHERE id=? AND revision=?`, starterIntakeId, revision),
  stmt(db, audit.sql + ' WHERE EXISTS(SELECT 1 FROM s_intake_forms WHERE id=? AND revision=?)', ...audit.params, starterIntakeId, revision)
 ]);
}

export async function starterIntakeOpen(db: D1Database) {
 const form = await stmt(db, 'SELECT assigned_email FROM s_intake_forms WHERE id=? AND published=1', starterIntakeId).first<{assigned_email:string}>();
 return !!form && !!await stmt(db, `SELECT 1 WHERE ${activeIntakeAssigneeSql}`, form.assigned_email, form.assigned_email).first();
}

export async function starterIntakeHome(request: Request, env: Bindings): Promise<Response | null> {
 if (new URL(request.url).pathname !== '/' || !['GET', 'HEAD'].includes(request.method) || !admitted(request, env.AUTH_ORIGIN)) return null;
 if (!await starterIntakeOpen(env.DB)) return null;
 return new Response(null, { status: 302, headers: { location: starterIntakePath, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
