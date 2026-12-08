# AGENTS.md (Frontend: React / Next.js)

Applies on top of the global AGENTS.md. Priority when instructions conflict: DESIGN.md, then API.md, then this file, then skills. Skills and MCPs supply parts, never design decisions.

## Workflow (in order, no skipping)
1. Read DESIGN.md, API.md, existing components, and installed versions in package.json.
2. Write a design plan before any code: the subject, audience, and primary job of the page; 4-6 named OKLCH colors with semantic roles (bg, surface, text, muted, accent, danger); 1-2 typefaces with a fluid type scale; radius, spacing, and elevation scales; motion durations and easings; ASCII wireframes per breakpoint; the ONE signature moment. If DESIGN.md already specifies these, follow it exactly. If it is vague, fill gaps with specific choices and state them.
3. Review the plan against generic defaults. If it reads like what you'd produce for any similar site, revise it and say what changed.
4. Build bottom-up: tokens (CSS variables + Tailwind theme), then primitives, then sections, then pages. No hardcoded colors, sizes, or durations in components.
5. Visual loop: screenshot with Playwright at 390, 768, and 1440 px. Critique what you see (hierarchy, spacing, alignment, contrast, overflow, motion). Fix, then re-shoot. At least 2 passes, at most 4.
6. Never call the result "beautiful" or "modern". Report screenshot paths and remaining flaws.

## Design rules
- Spend boldness in one place. One memorable element; everything around it stays quiet. Remove one decoration before finishing.
- Typography carries personality: choose fonts deliberately for this brief (not Inter, Geist, or Space Grotesk by habit). Contrast in scale and weight. Tight tracking on display text, line length under 75ch, tabular numerals for data.
- Layout: strong grid, scale contrast, asymmetry, generous whitespace. Vary section structure; never stack identical card grids. Radius, border, and shadow encode hierarchy and are not one value on everything.
- Banned AI tells: purple/blue gradient washes and blobs, identical rounded cards with the same soft shadow, fade-up on every section, hover-scale on every card, emoji as icons, tracked all-caps eyebrow above every heading, 01/02/03 markers on non-sequences, one accented word in a headline, glass or blur everywhere, lorem ipsum, fake logos, fake testimonials, invented stats.
- Copy is real and specific, in sentence case. Buttons say what happens ("Save changes"). Errors say what failed and how to fix it. Empty states offer the next action.
- Accessibility floor: contrast 4.5:1 body and 3:1 large text and UI, visible focus, semantic landmarks, alt text, 44px touch targets, keyboard-operable widgets, dark and light themes via tokens.

## Motion
- Motion has a purpose: one orchestrated entrance, scroll moments tied to the content, and feedback for every user action (press, expand, confirm, error). Not scattered decoration.
- Animate `transform` and `opacity` only. Micro-interactions 150-250 ms, entrances 400-800 ms, stagger at most 80 ms, custom easings (e.g. `cubic-bezier(0.22, 1, 0.36, 1)`).
- GSAP: client components only. Register plugins once. Use `useGSAP` from `@gsap/react` for scoping and cleanup. Kill ScrollTriggers on unmount.
- Lenis: one provider at the root, driven by `gsap.ticker` (`autoRaf: false`), with `ScrollTrigger.update` on Lenis scroll and `lagSmoothing(0)`. Verify against installed docs.
- One animation system per project. Don't add a second without approval.
- Respect `prefers-reduced-motion`. Heavy effects are reduced or off on mobile and low-power devices.
- 3D (vgpu, three, R3F): lazy-load client-only (`next/dynamic` with `ssr: false` inside a client component), one canvas per page, DPR capped at 2, paused when off-screen, a static poster fallback, and no blocking of first paint or text.

## Next.js and React
- Server Components by default. `"use client"` only on the smallest interactive leaves. No GSAP, Lenis, or 3D in server files.
- `next/font` and `next/image`, no layout shift. Marketing routes render all content and metadata server-side (crawlers must see it without JS).
- shadcn/ui: use it as the primitive layer, then restyle through tokens and variants (`cva`, `cn`) so it doesn't look stock. Check the registry or docs for a component before writing your own. Don't invent props.
- Strict TypeScript, no `any`. API calls go through a typed client built from API.md, with runtime validation (zod) at the boundary. Never invent endpoints or fields; if missing, ask.
- Every data view has loading (skeletons matching layout), empty, error (cause plus retry), and partial states.
- Performance budget: LCP at most 2.5 s, CLS at most 0.1, INP at most 200 ms on mobile throttling. Code-split heavy libraries. Report the bundle size and measured numbers, or say "not measured".

## Dashboards
- One primary action per view. Clear KPI, then table or chart hierarchy. 4/8 spacing scale, sticky headers, keyboard shortcuts or a command palette for power users.
- Charts: few series, labeled axes, tabular numerals, accessible colors, never color alone.
- Design against realistic data volume: 0, 1, 100, and 10,000 rows. No fake metrics; use API.md shapes.

## Anti-hallucination
- Before using any GSAP, Lenis, vgpu, shadcn, or Next API, read the installed version's types or docs. Don't guess option names.
- Don't add libraries without need. Reuse what exists.
- Run `tsc --noEmit`, lint, and `next build` and fix failures before reporting.
- Don't touch API contracts, state logic, or routes during a UI-only pass.

## Done means
Screenshots at 3 breakpoints reviewed, build and types passing, reduced-motion checked, performance numbers reported or marked not measured, and a Verified / Not exercised list. If a screenshot looks generic, the task is not done.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
