# Project memory

## Product intent & audience

- App is a research-oriented site ("hashibot.app") with research pages/panels presenting findings, including "Download evidence" links to gzipped data files.
- Audience appears to be users seeking research/evidence content; publication target is production at the existing domain.

## Brand personality & voice

- Evidence-focused, factual; user-facing copy includes direct download affordances for supporting data ("Download evidence").

## Visual design & UX direction

- Multi-panel research layout: distinct pages/panels, each backed by data files.
- Large asset files in the bundle; a couple of files exceed typical size budgets (build warnings noted, acceptable).

## Decisions, constraints & rationale

- Framework: Vite + React (JSX, Tailwind, lucide-react only — per `.bolt/prompt` global instructions; not restated here).
- Panels were refactored to tolerate missing data files: `?url` imports for absent `.gz` data files were removed so the production build passes.
- Data files (`.gz`) referenced by research pages are still absent from the workspace; the GitHub repo wasn't reachable to restore them. Evidence download links are currently unavailable until files are re-added.
- Publishing flow: user clicks Bolt's Publish button; live domain is https://hashibot.app and is already wired up.
- Production build verified passing (only non-blocking size warnings).

## Open questions & assumptions

- Will the missing `.gz` research data files be restored (via reachable repo or manual upload) so "Download evidence" links can be re-enabled?
- Panels that previously imported data may need graceful empty states if data is never restored.
- Assumption: hashibot.app domain remains the sole publication target.