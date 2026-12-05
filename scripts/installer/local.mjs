import { operatorInstaller, developmentTarget, previewTarget } from '@runeditrun/rer/operator-installer';
import { selectLocalState } from '@runeditrun/rer/local/state';
import { commandAdapter as createCommandAdapter } from '@runeditrun/rer/adapter';
import { ownerDeploy } from '@runeditrun/rer/deploy';
import { localPortability } from '@runeditrun/rer/portability';
import * as model from './ui/seed.mjs';
import { readBranding, writeBranding } from './branding.mjs';

export { selectLocalState };
const lifecycle = operatorInstaller({
 database: 'foundation', features: model.features,
 async prepare({ root, input, store }) {
  // export and import run prepare without answers; the saved branding stays.
  if (input.APP_NAME === undefined && input.PRIMARY_COLOR === undefined) return;
  const branding = await readBranding(root);
  // Saved setup answers can predate a profile applied to this checkout.
  if (branding.source === 'profile') return;
  await store.step('Saving application branding');
  await writeBranding(root, { ...branding, name: input.APP_NAME ?? branding.name, primaryColor: input.PRIMARY_COLOR ?? branding.primaryColor });
 },
});
export const adapter = lifecycle;
export const { install } = lifecycle;
export const commandAdapter = createCommandAdapter(lifecycle, {
 // Hosted setup posts the setup token here. The signed claim has its own manifest route.
 hooks: { ...lifecycle.hooks, owner: { path: '/auth/bootstrap', returnTo: '/', existingOwnerViaSignIn: true } },
 dev: developmentTarget, preview: previewTarget, verify: ['pnpm', ['run', 'verify:app']], deploy: ownerDeploy('deploy.json', lifecycle),
 mailOffSignIn: 'rer signin',
 portability: localPortability({ database: 'foundation', policyModule: 'src/satchel/archive-policy.mjs', buckets: { originals: 'ORIGINALS' }, transient: ['local runtime caches and logs'] }),
 site: { entry: 'src/site/pages.tsx', output: 'dist/site', declaration: 'deploy-site.json', config: 'vite.site.config.ts' },
 setup: { manifestFile: 'rer-setup.json' }, browserModule: 'scripts/installer/ui/seed.mjs',
 // Local dev identity: the local-only Worker entry, the build output rer build
 // scans for the dev layer, and the kept end-to-end email-link test.
 devIdentity: { entry: 'src/server.dev.ts', output: ['dist'], emailLinkTest: 'tests/email-link.mjs' },
 localOnlyKeys: ['RER_DEV_ORIGIN', 'RER_DEV_IDENTITY'],
 product: model.product.name, input: { names: { email: 'OWNER_EMAIL', name: 'displayName' }, async defaults(root) { const branding = await readBranding(root); return { APP_NAME: branding.name, PRIMARY_COLOR: branding.primaryColor }; } },
});
