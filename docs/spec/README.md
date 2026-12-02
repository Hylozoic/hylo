# Hylo spec

One file per product area that says how Hylo behaves on `dev`. A spec changes in the same PR as the code it describes, so the two never drift, and reviewers check both in one place. Decisions that aren't built yet stay in the Brief (the issue body). See [`docs/process/product-engineering-flow.md`](../process/product-engineering-flow.md).

## Writing a spec file

- Start from [`_template.md`](_template.md) and name the file after the area, such as `events.md` or `hylo-pro.md`.
- Describe behavior in the present tense, as it is. Leave plans to the Brief.
- Cite decisions by ID (`#1234/Q2`) so anyone can find the discussion behind a rule.
- Where code and spec disagree, find out which is wrong. Fix the code, or update the spec and note it in the PR.
- User-facing how-to belongs in `docs/guide/` (GitBook). The spec can be more exact and include edge cases and engineering notes.

## Areas

| Area | File |
| --- | --- |
| Spaces and views | [`../spaces-and-views-engineering-spec.md`](../spaces-and-views-engineering-spec.md) (not yet moved here) |

Add a row when you add a file.
