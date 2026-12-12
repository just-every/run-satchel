import {recoverDocumentUploads} from './satchel/document-uploads'
import {satchelDoor} from './satchel/door/index.ts'
import {businessSettings} from './satchel/door/business.ts'
import {runCollections} from './satchel/collections';
import {runPaymentPlans} from './satchel/payment-plans';
import {runAgentJobs,runOvernightReviews} from './satchel/agent-jobs';
import {runMatterUpdates} from './satchel/matter-update-delivery';
import {runClientReminders} from './satchel/client-reminders';
import { withDemo } from './modules/demo/index.mjs'
import {scheduledFees} from './satchel/fee-scheduler'
import {recoverIntakeUploads} from './satchel/intake-files'
import {dispatchWebhooks} from './satchel/webhooks'
import {purgeIntakeSecurity} from './satchel/intake-submissions'
import {runReminders} from './satchel/reminder-scheduler'
import {runFollowups} from './satchel/followup-worker'
import {runReportSchedules} from './satchel/report-schedules'
import { seedDemo } from './demo'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { api } from './satchel/api'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { authResponse, operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'
import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import firstRun from './first-run.json'

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

const worker = withDemo({
  async scheduled(controller,env) {
    const bindings=runtimeBindings(env), at=controller.scheduledTime, iso=new Date(at).toISOString()
    await Promise.all([
      recoverDocumentUploads(bindings,iso), runCollections(bindings,at), runAgentJobs(bindings.DB,at),
      runOvernightReviews(bindings.DB,at), runPaymentPlans(bindings,at), runMatterUpdates(bindings,at),
      runClientReminders(bindings,at), scheduledFees(bindings.DB,at), dispatchWebhooks(bindings),
      runReminders(bindings,at), runFollowups(bindings,at), runReportSchedules(bindings,at),
      purgeIntakeSecurity(bindings.DB,iso), recoverIntakeUploads(bindings,iso),
    ])
  },
  async fetch(request, env, execution) {
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const business = await businessSettings(runtimeBindings(env)).handle(request)
    if (business) return business
    const door = await satchelDoor(env).handle(request)
    if (door) return door
    const auth = await authResponse(request, env)
    if (auth) return auth
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const bindings = runtimeBindings(env)
    const lobby = await lobbyResponse(request, bindings, identity, undefined, req => operatorAuth(bindings).getSession(req))
    if (lobby) return lobby
    const response=await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request)))
    if(/^\/(intake|book|consultation|followup)\//.test(new URL(request.url).pathname)){response.headers.set('referrer-policy','strict-origin');response.headers.set('cache-control','no-store, no-transform');response.headers.set('x-content-type-options','nosniff');}
    return rejectedResponse(request,response)
  },
} satisfies ExportedHandler<Bindings>, { seed: seedDemo })

export default withFirstRun<Bindings, typeof worker>(worker, { starter: firstRun.starter })
