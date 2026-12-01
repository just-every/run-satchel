import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import { fontLinks } from '../base/font-head'
import { introCss, introGuardScript } from '../base/hydration/intro-guard'
import { ink } from '../base/theme-frame'
import { identity } from '../identity'

const accent = identity.accentColor
const accentCss = accent && /^#[a-f0-9]{6}$/i.test(accent) && accent.toLowerCase() !== '#0f5c66'
  ? `:root{--satchel-primary:${accent};--satchel-on-primary:${ink(accent)}}`
  : ''

// Hydration units (src/base/hydration/README.md): every page section and any
// root chrome sits in a HydrationUnit. Never set shellComponent, wrapInSuspense
// or pendingComponent on this root route.
export const Route = createRootRoute({
  head: () => ({ meta: [{ title: identity.deployment }, { charSet: 'utf-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1' }] }),
  notFoundComponent: () => <h1>Not found</h1>,
  component: () => <html lang="en"><head>
    {fontLinks.map(link => <link key={link.href} {...link} />)}
    <link rel="stylesheet" href="/rer-theme.css" />
    <link rel="stylesheet" href="/satchel.css" /><HeadContent />
    <script dangerouslySetInnerHTML={{ __html: introGuardScript }} />
    <style>{introCss + accentCss}</style>
  </head><body><Outlet /><Scripts /></body></html>,
})
