# SWENA frontend redesign handoff

## Project and baseline

- Repository `SGOD-pro/travel-agent`. This is the travel planner, separate from KRE.
- Last reviewed backend candidate `237b0f746c0285ef5140b1448e931308d91cbd4e` on `review/0007-p0-p1-7-verify`. Fetch and verify the current branch and actual SHA before editing. Preserve uncommitted work.
- Local evidence covers persisted jobs, task coordination, cursor replay, traveler pause/resume, partial proposals, itinerary publication, and controlled replanning. Existing dashboard and Your Journeys flows already have browser acceptance evidence. These flows supply behavior for the redesign.
- Five backend staging artifact builds passed locally, including the Obscura browser ZIP and isolated JavaScript render. AWS staging deployment, deployed SQS/Lambda acceptance, and cloud Obscura render remain blocked on authorized access and staging infrastructure. A positive live advisory trigger remains pending. Controlled replan acceptance is separate.
- Current frontend handoff uses authenticated FastAPI, generated `frontend/schema.ts`, `frontend/API.md`, and the cursor-based JSON polling in `frontend/job-timeline.ts`. SSE, token deltas, and provider-call streaming are outside the currently shipped contract.
- Design source is `frontend/ui-pages` or the supplied `travel_agent.zip`. The archive has 18 light-mode reference screens with HTML and PNG. Trip Brief is `plan_a_trip_brief_constraints/{screen.png,code.html}`. The design guide is `modern_calm_travel_intelligence_swena/DESIGN.md`. The guide exists in the archive. It has conflicting light canvas values; record the canonical choice and add distinct dark semantic tokens. Review rating was 8/10 based on the design references.

## Current status

A prior attempt was reported to have refactored or restyled the old dashboard. The visual rebuild is still open. Completion requires reference-matched screenshots from the normal application route and a functional browser walkthrough. No new visual acceptance run is recorded in this handoff.

## Copy into the next chat

```text
/develop 0007 SWENA frontend redesign, one page at a time

Repo SGOD-pro/travel-agent. Start with the Trip Brief page.
The supplied UI is the visual spec. Build its structure on the normal traveler
route. Keep the existing auth, API and durable job behavior under the new UI.
A refactor or restyle of the old dashboard does not complete this task.

1. Record current Git branch, SHA, and dirty files. Fetch the backend review
   branch and inspect the current frontend diff before choosing a base.
   Read applicable AGENTS.md, frontend/API.md, schema.ts, job-timeline.ts,
   and existing acceptance specs. Work on a dedicated frontend review branch.
2. Open the exact Trip Brief screen.png and inspect its code.html and DESIGN.md
   in frontend/ui-pages or travel_agent.zip. Record the paths. If the files
   are missing, report the specific missing references instead of inventing
   the layout. Capture the old traveler-facing route with Playwright MCP.
3. Rebuild the real route in React from the reference. Match navigation,
   section order, card hierarchy, form grid, typography, spacing, and action
   placement. Use a shared theme with distinct light/dark tokens. Compare
   desktop at the reference viewport, then check responsive layout and dark
   mode. Keep the brief usable with labels, keyboard focus, and clear errors.
4. Map each enabled control to its actual schema field and API. Check the
   mounted OpenAPI alongside API.md. Keep hard constraints separate from
   preferences. Preserve blank date inputs for HITL. Keep coordinates tied
   to the correct place. Clearly mark unsupported design controls. Preserve
   authenticated draft creation/edit, idempotent planning start, and resume.
5. Use Playwright MCP to capture a side-by-side reference comparison, then
   correct visible mismatches. Test with the real local frontend, FastAPI,
   TRAVEL worker, and isolated PostgreSQL. Create a trip without dates, start
   planning, observe WAITING_USER, reload, and recover the same date question
   and job. Check invalid input, double submit, and failed-start retry.
   Save screenshots and traces, and record trip/job IDs and provider modes.
   Run the Playwright regressions, TypeScript, lint, and production build.
   Report MCP as unverified if unavailable and label any CLI fallback.
6. Run /check verify, /check review, and /sync. Report exact commands and
   pass/fail/skip counts. Report visual and functional verdicts separately.
   Commit and push the verified slice to the frontend review branch and
   confirm the remote SHA. Leave main and AWS deployment untouched. Stop
   after Trip Brief and wait for review before moving to the next page.
```

## Subsequent slices

1. Progress and HITL. Show real worker events and states, answer supported question types, handle stale context, recover by cursor, and avoid duplicate events.
2. Itinerary. Bind the schedule, geometry, budget, weather, evidence, food, lodging and hidden-place cards to response fields. Handle unknown cost and partial routing honestly.
3. Your Journeys. Test pagination, owner isolation, published access, and cross-device job resume.
4. Route optimizer and replanning. Verify solve, completed stop continuity, versioned replans, approval, and infeasible routing.
5. Home, About, Contact, and remaining screens. Wire only supported actions. Upload and media analysis await API contracts.

For each slice, require the real route, reference comparison, per-control API mapping, manual Playwright MCP walkthrough, repeatable tests, and pushed revision. Live AWS staging stays a separate release gate.
