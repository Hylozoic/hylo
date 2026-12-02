# Product and engineering flow

Talk anywhere, decide in one place, build in the PR, and know from the spec. This guide is for everyone on the team. Agents follow the condensed rules in [`AGENTS.md`](../../AGENTS.md).

## The four places

| Job | Where | Who writes | Lifetime |
| --- | --- | --- | --- |
| **Talk** | Google Doc comments, the [Decision Inbox](https://claude.ai/artifact/51k9k4BSWMZ7Uqy8LR4DUA), GitHub comments, Hylo, calls | Anyone | Throwaway |
| **Decide** | The GitHub issue body, called the **Brief** | Only through `/ask` and `/decide` comments | Until shipped |
| **Build** | The PR: code, spec and user docs change together | Agents and engineers | Until merged |
| **Know** | `docs/spec/` (what's built), then `docs/guide/` on GitBook (what users read) | Updated in the PR | Permanent |

Two rules:

- **If it isn't in the Brief, it isn't decided.**
- **If it isn't in the spec, it isn't built.**

```mermaid
flowchart LR
  subgraph Talk
    GD[Google Doc]
    DI[Decision Inbox]
    GH[GitHub comments]
    CH[Cursor / Claude chat]
  end
  GD -- "DECIDED Q2: ..." --> SC[Decision scribe]
  DI -- "Status: Decided" --> SC
  SC -- "/decide" --> B
  GH -- "/ask, /decide" --> B
  CH -- "/decide, Source: chat" --> B
  B["Brief (issue body)"] --> PR["PR: code + docs/spec + docs/guide"]
  PR -- "questions: /ask" --> B
  PR -- "manual merge" --> DEV[dev]
  DEV -- "manual deploy + web@v tag" --> LIVE[docs-live branch]
  LIVE --> GB[GitBook]
```

## 1. Start with a Brief

Open an issue with the **Feature brief** template. It gets the `shaping` label. The body is a living document with these sections:

- **Problem / goal**
- **Decider**: one named person who makes the final call. Most async stalls are a question nobody owns.
- **Discussion**: links to the Google Doc, the Decision Inbox section, or a Hylo thread.
- **Questions & decisions**: managed by `/ask` and `/decide` (below).
- **Acceptance criteria**, **Out of scope**, and **Spec and docs**: edit these by hand.

Big features get a parent Brief with sub-issues, each one a reviewable PR (see "Splitting into several PRs" in CLAUDE.md).

## 2. Ask and decide with comments

Comment on the issue (or on a PR, for questions about that PR). A GitHub Action rewrites the `## Questions & decisions` section within seconds and reacts with 👍. If it can't apply a command, it reacts with 😕 and replies with the reason.

| You write | What happens |
| --- | --- |
| `/ask Who can see RSVPs?` | Adds `Q<next>` as `[open]` |
| `/ask blocking Who can see RSVPs?` plus optional `Options:`, `Default:` and `Decide by:` lines | Adds an `[open, blocking]` question with those details |
| `/ask S-15 ...` | Uses your own ID instead of the next `Q` number |
| `/decide Q2 Members only, for privacy.` | Marks Q2 `[decided <date>]`, replaces its options, default and deadline with the decision, and links your comment |
| `/decide Q2 ...` again | The newer decision replaces the older one. The old comment stays in the thread as history. |
| `/decide Events use the group timezone` | Records a decision nobody asked yet, as the next `Q` number |
| `/decide S-02 ...` with a `Question: ...` line | Records a decision under an ID that isn't in the Brief yet |
| Any command with a `Source: <link>` line | Credits where the decision was made, such as a Google Doc or the inbox |

Only people with write access to the repo can use the commands. Every run replays all the commands on the issue, so nothing is lost if two people comment at once. You can fix the wording of a decision by hand as long as you keep its link.

**Defaults keep work moving.** Every question has a recommended default. If a non-blocking question has no answer by its decide-by date, the default stands and agents build it, listing it under "Defaults used" in the PR. Mark a question `blocking` only when building the wrong thing would be expensive to undo.

## 3. Discuss wherever suits the people involved

- **GitHub comments** suit engineers and quick calls.
- **Google Docs** suit long-form shaping with people who don't live in GitHub. Link the doc in the Brief's Discussion section. When a thread is settled, write a line anywhere in the doc body, such as `DECIDED #1234/Q2: Members only`. The scribe posts it as a `/decide` and writes `RECORDED` after it.
- **The [Decision Inbox](https://claude.ai/artifact/51k9k4BSWMZ7Uqy8LR4DUA)** suits product reviews across many features at once. The scribe adds every open question from every Brief, one table per Brief. Type the answer in the Answer column, discuss in comments, and set Status to **Decided** when it's settled. The scribe posts the `/decide`, sets the row to **Recorded**, and later to **Actioned** with the PR number once a PR lists the decision.
- **Cursor or Claude sessions** are scratch space. If you decide something while planning with an agent, the agent posts the `/decide` with `Source: chat with <your name>` before it pushes code.

## 4. Build: one PR carries code, spec and docs

Once no blocking questions are open, move the Brief from `shaping` to `agent-ready`, or pick it up yourself.

| Label | Who acts next |
| --- | --- |
| `shaping` | Product and the Decider |
| `agent-ready` | A loop agent |
| `agent:in-progress` | The agent building it |
| `agent:blocked` | The Decider: an open blocking question needs an answer |
| `agent:pr-open` | CI and reviewers. The loop addresses review comments and new decisions. |
| `agent:needs-test` | A person tests the PR |
| `agent:merged-to-staging` | A person tests it on staging, then approves and merges |

Each PR:

- updates `docs/spec/<area>.md` to describe what the code now does, citing decision IDs (`#1234/Q2`),
- updates `docs/guide/` when users will notice,
- lists `Decisions:` and `Defaults used:` in its body.

So the spec on `dev` always matches the code on `dev`, and reviewers check both in one place. See [`docs/spec/README.md`](../spec/README.md).

## 5. Deploy: the docs follow the code

Merging and deploying stay manual. When you deploy, push the `web@vX.Y.Z` tag as usual. The **Docs live** workflow then fast-forwards the `docs-live` branch to that tag, and GitBook syncs from `docs-live`. You can also run the workflow by hand from the Actions tab with any tag or commit.

The workflow never overwrites anything:

- It skips the move if the target has no `docs/guide/SUMMARY.md`.
- It stops if `docs-live` has commits the target lacks. Those would be edits made in the GitBook editor. Bring them into `dev` with a PR, then rerun it.

## The decision scribe

The scribe is a Claude Code skill (`.claude/skills/decision-scribe/SKILL.md`) that keeps the Decision Inbox, the linked Google Docs and the Briefs in step. It reads docs and posts `/ask` and `/decide` comments. It never edits Briefs directly, and it never turns an undecided answer into a decision. Run it from a Claude Code session that has the Claude Docs and Google Docs connectors:

```
/decision-scribe
```

To keep it running, loop it, for example every 30 minutes:

```
/loop 30m /decision-scribe
```

## One-time setup

1. **Labels.** Create `shaping` next to the existing `agent-ready`, `agent:blocked`, `agent:in-progress` and `agent:pr-open` labels.
2. **GitBook** (once, by someone with GitBook admin access):
   1. Create the branch: `git push origin origin/dev:refs/heads/docs-live`.
   2. In GitBook, open the space's Git Sync settings, connect GitHub, pick `Hylozoic/hylo`, branch `docs-live`, and set the project directory to `docs/guide`.
   3. For the first sync, choose **GitBook to GitHub**. GitBook commits the current docs to `docs/guide/` on `docs-live`, including `SUMMARY.md`.
   4. Open a PR from `docs-live` into `dev` and merge it, so `dev` holds the guide from now on.
   5. From then on, change docs through PRs to `dev`. Lock editing in GitBook if you can. Otherwise, edits made there land on `docs-live` and the workflow will ask for them to be brought into `dev`.
3. **Loop supervisor.** The supervisor's protocol lives outside this repo. Give it two rules:
   - Post each line of a worker's `questions:` field as an `/ask` comment on the issue, then set `agent:blocked`.
   - Resume an `agent:blocked` issue once its Brief has no `[open, blocking]` questions left.
