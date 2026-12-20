# Designed views ("Design your own view")

A Hylo Pro feature, stacked on group themes. A steward describes a page in a chat, an AI model builds it from Hylo building blocks, and the page is saved to the group's menu where every member can open it.

This is the first slice. Read `docs/group-themes-mvp.md` first; the AI plumbing (child process, cost summary, Pro gate) follows the same patterns.

## How it works

The assistant is called **Axl**. It greets the steward when the designer opens and offers to look at the group; "Make some suggestions" sits just above the message box until a design is started.

1. In the group menu's edit mode, Add to Menu > Add View opens the Add View dialog. It now leads with **Design your own view**, then **Your designed views**, then the common and custom views.
2. The designer is at `/groups/:slug/design/new` (or `/design/:viewId` to edit). The **chat column takes the place of the group menu**: a Back button, a small pill with the running AI cost (starting at $0.00, detail on hover), the conversation with Axl, and a message box with a "+" for adding images that grows with a long message, up to 12 lines. The **main column shows the page**, redrawn after every message; before the first design it asks "What do you want to build?".
   - **The header** of the main column holds the view's name, a status pill (Draft, Unsaved changes or Published) and, at the right, "Add to menu" ("Save changes" for a saved view).
   - **The name** is in the main column's header. Clicking it renames the view. The AI suggests a name with the first design, and leaves it alone once the steward has a name of their own (typed, or from a suggestion they picked).
3. Saving creates a `GroupView` of type `designed`. Members open it at `/groups/:slug/designed/:viewId`. Stewards see an "Edit design" link there.

## The format

A designed view is data, never HTML, CSS or code. It is stored in the view's existing `settings` column as `settings.design` (the chat and unsaved drafts are kept elsewhere, see Stored sessions):

```json
{
  "version": 1,
  "blocks": [
    { "type": "heading", "text": "Welcome", "level": 1 },
    { "type": "text", "text": "What this group is about." },
    { "type": "columns", "columns": [
      [{ "type": "posts", "title": "Latest", "postTypes": ["discussion"], "limit": 4, "layout": "list" }],
      [{ "type": "events", "title": "Coming up", "limit": 3 }]
    ] }
  ]
}
```

Blocks: `hero`, `heading`, `text`, `image`, `callout`, `posts`, `events`, `members`, `button`, `divider`, `chart`, `canvas`, and `columns` (2 or 3 columns of the others; no nesting). The `posts`, `events` and `members` blocks load the group's live content when the page is shown. A `button` leads to a named place in the group or an `https://` address. Posts and events in the live lists open in the post dialog over the page, as in other views.

The definition is `packages/shared/src/DesignedViewHelpers.js`: `validateDesignedView` (strict, used on save), `sanitizeDesignedView` (lenient, used when showing a page, so one bad block cannot blank it) and `designedViewJsonSchema` (what the model fills in). To add a block type, add it to `DESIGNED_VIEW_BLOCKS` there, draw it in `apps/web/src/components/DesignedView/DesignedView.js`, and describe it in the system prompt in `apps/backend/lib/designedViewDesign.js`.

## Canvas

`canvas` is an infinite canvas: a surface larger than the screen that people drag to pan and zoom (buttons, pinch, or Ctrl-scroll; arrow keys when focused). It holds 2 to 16 regions, each a titled card with an optional note, a tone and 1 to 6 blocks, placed on a 6 by 6 grid with `col` and `row`. A page can have one canvas and it cannot go inside columns. A page with a canvas gives it the whole main column, edge to edge and down to the bottom of the window, and the AI is told such a page is normally the canvas alone. Two regions given the same cell are moved apart rather than rejected.

**The AI decides when to use it.** The system prompt tells it to use a canvas for many parallel groups with no reading order (a map of everything in the group, a board per theme, a wall of resources), or whenever the steward asks for a canvas, board, map or overview, and to use an ordinary page for anything read in order. When unsure it uses the ordinary page.

The `posts` block has an optional `search` field (words the posts mention), which is how the AI groups posts by theme: it picks the words from the group's recent post titles. This uses the same search as the rest of Hylo, so it matches words, not meaning.

Drawn by `apps/web/src/components/DesignedView/DesignedCanvas.js`. The regions sit in an ordinary CSS grid, so each takes the height its content needs, and panning and zooming transform the grid as a whole.

## Charts

`chart` is a bar, line or pie chart of figures the steward supplied, typed in the chat or read from an attached PDF or image. The block is data only: `kind` (`bar`, `line` or `pie`), a `title` (with any unit in brackets, "Harvest by month (lbs)"), an optional `source` shown under the chart, and 2 to 24 `points`, each `{ label, value }` with a label of up to 40 characters and a finite number. A pie has at most 8 slices, none negative. Charts can go anywhere other leaf blocks can: the page, columns and canvas regions.

```json
{ "type": "chart", "kind": "bar", "title": "Harvest by month (lbs)", "source": "From your message",
  "points": [{ "label": "June", "value": 120 }, { "label": "July", "value": 310 }] }
```

- **Hylo draws it.** `apps/web/src/components/DesignedView/DesignedChart.js` renders SVG in React, using D3 only for scales and shapes, in the theme's accent, selected and foreground colours. It measures its width, so it fits a phone or a canvas region; bar charts switch to one row per bar when labels would not fit side by side. The value axis always starts at zero. Each chart has an `aria-label` listing its figures and a "Show the figures" table.
- **The model writes points as text.** Any list inside the chart block made the response schema too large for structured output ("compiled grammar is too large"), and so did more than four chart fields. The schema therefore gives `points` as a string, one `label | value` per line, and the model is shown the current design the same way. `designedViewFromModel` (in `DesignedViewHelpers.js`) parses it back into points before validation; a value that is not a plain number (`120`, `1,200`, `-3.5`) fails the turn. For the same reason there are no separate axis or unit fields.
- **Only real figures.** Axl is told to chart only numbers the steward gave or that appear in an attachment, never to invent or estimate any, to copy them exactly, and to say in its reply which figures it used and where they came from.
- **A snapshot.** A chart does not update and cannot show the group's live activity.

**The schema is at its size limit.** With the chart block, a four-field leaf block is roughly all the room left: a fifth chart field was rejected. A new block type, or a new field on an existing one, will probably need the schema slimmed first (for example sending fewer optional fields to the model, or a smaller anyOf).

## Attachments Axl can read

The "+" in the message box adds an image or a PDF. Axl is shown both, so a steward can attach a flyer, poster or schedule and say "turn this into a page": dates, times, places and wording come from the attachment instead of placeholders.

- Images can be read and placed on the page; PDFs (up to 3, `groupViewFile` upload type) can only be read.
- Each message shows the model the attached PDFs and the 8 most recently added images, by address, so they must be on Hylo's own storage (`isHyloHostedUrl`). An image elsewhere can still be placed but is not shown to the model; a document elsewhere is refused.
- **Attached files are sent to the AI provider.** The "+" menu says so.
- Each image adds roughly a cent to every message it is shown in, and a PDF more with its length.

## Images

Stewards add images in the designer with "Add image" and tell the AI where to use them ("use image 1 as the banner"). `hero` is a banner image with a title and subtitle over it; `image` is a picture with alt text and a caption.

- Uploads use the `groupViewImage` upload type (`apps/backend/lib/uploader/types.js`), which needs the Administration responsibility like the group banner.
- **The AI can only place images the steward added.** The browser sends the list with each message, and `removeUnlistedImages` drops any image block whose address is not on the list or already on the page. Saving accepts any `https://` image address.

## What the AI knows about the group

Every design and suggestion turn gets a short summary of the group, built by `apps/backend/lib/groupDigest.js`: its name, purpose, description, location and member count; how many posts of each type it has, in total and in the last 90 days; how many requests and offers are open; the titles of its 25 most recent posts and 8 next events; and the views already in its menu.

**This is sent to the AI provider.** It holds titles and counts only: no post bodies, no comments, nothing about individual members, and no chats.

## Suggest views

Before the first message the designer offers **Make some suggestions**: `suggestGroupViews(groupId: ID!): AiJob` returns a background job whose result is three to five ideas `{ name, why, prompt }` tied to what the summary shows (a post type that has gone quiet, requests outnumbering offers, no starting point for newcomers). "Design this" sends the idea's prompt as the first message and fills in the name. A suggestion call costs about $0.03 and counts toward the hourly limit.

## Where things are

| File | What it does |
| --- | --- |
| `packages/shared/src/DesignedViewHelpers.js` | The block format, validation and JSON Schema |
| `apps/backend/lib/designedViewDesign.js` | The design turn and the suggestion turn with Claude, run in a child process |
| `apps/backend/lib/groupDigest.js` | The summary of a group the AI is given |
| `apps/backend/api/graphql/mutations/group_views.js` | `designGroupViewTurn` and `suggestGroupViews` (checks, then a background job); `createGroupView` / `updateGroupView` validate `settings.design` for `designed` views |
| `apps/backend/lib/aiJobHandlers/designViewTurn.js`, `suggestGroupViews.js` | The background jobs that run a turn or suggestions on the worker (see `lib/aiJobs.js`) |
| `apps/web/src/components/DesignedView/` | Draws a designed view; loads each live block's list |
| `apps/web/src/routes/GroupViewDesigner/` | The designer: chat column, canvas and the session they share |
| `apps/web/src/routes/GroupDesignedView/` | The saved page, as members see it |
| `apps/web/src/routes/AuthLayoutRouter/AuthLayoutRouter.js` | Routes; the `design/:viewId` route in the menu column swaps the group menu for the chat |
| `AddGroupViewDialog.jsx` | The "Design your own view" entry and the list of designed views |

## The AI turn

- Mutation: `designGroupViewTurn(groupId: ID!, messages: JSON!, currentView: JSON, images: JSON): AiJob`. It saves nothing. A turn takes longer than Heroku lets a web request run (30 s), so the mutation checks the request and returns a background job at once; the `worker` dyno runs it, and the designer asks for it with the `aiJob` query every 2 seconds until its result, `{ reply, name, view, usage }`, is ready. The wait carries on if the steward leaves the designer, so the answer is there when they come back to it in the same tab.
- The browser sends the newest 40 messages and the current design with each message. The model always returns the whole page, which is validated before it reaches the browser.
- A turn costs about $0.03 and takes about 10 seconds with Claude Opus 5.5. Much of the input is the block schema, which defines leaf blocks once and refers to them: listed twice (top level and inside columns) it is too large for structured output. `GROUP_VIEW_DESIGN_MODEL` on the backend picks another model; `CLAUDE_API_KEY` is required, on the web and worker processes, and the worker must be running.
- The designer shows tokens and estimated cost for the last message and for the whole design.

## Phones

The AI's instructions always include designing for a phone as well as a wide screen: columns stack left column first, headings and button labels stay short, two columns are preferred to three, a canvas puts what matters most in its first region, and copy never refers to position on the page. This is in the system prompt in `apps/backend/lib/designedViewDesign.js`.

The designer works on phones too (decision Q-27). On a phone, or in a window narrower than 640px, the group menu is a drawer, so the chat and the page share the main column as two tabs, **Chat** and **Page**; the Page tab opens when Axl answers. On wider screens the chat sits in place of the menu as before, and a **Preview mobile** toggle above the page shows it in a 390px phone frame.

Blocks lay out by the width the page is given, not the window's (`DesignedView` measures itself), so the preview matches a phone: posts in cards go two across from 640px, columns side by side from 720px (three from 900px), and the hero title grows from 640px. Before the page is measured it falls back to the same layout keyed to the window.

## Stored sessions: chat and drafts

The chat with Axl and the page not saved yet are kept on the server (decision Q-27), so they survive a reload and can be picked up on another device. They are shared by the group's stewards (decision V-05): every steward sees the same conversation for a view and can carry it on, and nobody else can read it. Table `group_view_design_sessions`, one row per designed view (unique on `group_id, COALESCE(view_id, 0)`), with `view_id` null for the page not added to the menu yet, so a group has one shared new page:

- `messages`: the conversation, `[{ role: 'user', text, userId } | { role: 'assistant', text }]`, up to 200 kept. `userId` is the steward who asked, shown with their name and avatar in the chat. The browser sends the whole conversation back, so the server keeps a message's `userId` only if that steward is already in the stored conversation, and otherwise sets it to the steward storing it. The conversation stays after the page is saved, so reopening a saved view shows the conversation that made it.
- `draft`: the page as it stands, its name, the images, PDFs and posts added for it, Axl's suggestions and the running cost; `null` once saved.
- `version`: goes up by one with every change, and `updated_by_id` is the steward who made it.

Two stewards can have the designer open at once. Each change sends the `version` the browser last saw, and the server refuses a change made against any other version (`extensions.code` `DESIGN_SESSION_CHANGED`), checked and written under a row lock. The web then loads the session and the group's views again and says another steward changed the design. A steward's question is stored before Axl is asked, so two stewards can't both spend a turn on the same page, and Save stores the session before saving the view, so a stale tab can't overwrite another steward's saved page.

A table rather than the view's `settings`: settings are sent to every member who opens the view, a new page has no view row yet, and its writes would need the same version check. Not the `drafts` table either: those rows are one composer's text, listed under My Drafts and deleted on submit, while a design conversation outlives the save. Nor a hidden chat room (like a funding round's `‡` topic): Axl would need a poster identity, the room a stewards-only rule, and every stream, notification and search a filter for it, and the draft would still need a home. Rows go with their group or view (`ON DELETE CASCADE`); a deleted steward's `updated_by_id` becomes null.

- Query `groupViewDesignSession(groupId: ID!, viewId: ID): JSON` returns `{ messages, draft, version, updatedAt, updatedById, authors }` or null, where `authors` are the stewards who asked something, `[{ id, name, avatarUrl }]`. Needs the Administration responsibility only, so a lapsed group can still read its conversation.
- `saveGroupViewDesignSession(groupId: ID!, viewId: ID, messages: JSON, draft: JSON, version: Int): JSON` replaces the row if `version` is still current (empty when the browser saw no session); also needs the `designedViews` feature. Only known fields of the expected shape are kept (`apps/backend/lib/designedViewSessions.js`), up to 512 KB per session.
- `deleteGroupViewDesignSession(groupId: ID!, viewId: ID, version: Int): GenericResult`; with `version`, only that version is forgotten.
- On the web, `useStoredDesignerSession` loads the row when the designer opens and stores changes 0.8 seconds after the last one, through `storeDesignerSession`, which sends one store at a time per session with the version last seen. A saved view opens on its saved page unless the stored page has unsaved changes. Saving the page moves the conversation to the view and clears the draft.

## Limits and gating

- Web flag `DESIGNED_VIEWS` (on outside production) shows the entry in the Add View dialog.
- Designing, creating and changing a designed view need the Administration responsibility and the `designedViews` Hylo Pro feature (decision Q-82): `HyloProService.requireProFeature(group, 'designedViews')` on the server, `useProFeature(group, 'designedViews')` on the web, which reads the group's `proFeatures`. Without Pro the error's `extensions.code` is `HYLO_PRO_REQUIRED`; with a plan that leaves the feature out it is `HYLO_PRO_FEATURE_REQUIRED`.
- Once the feature lapses a designed view keeps showing and can still be renamed, moved or deleted, but its design can't be changed (decision Q-25). The designer then shows the saved page with a note, the chat is closed, and Save only sends a new name.
- 60 design turns per group per hour; the model is sent the newest 40 messages; 30 blocks per page.
- No monthly cost cap (decision Q-26). The per-group token limit coming in #1795 plugs in beside `withinDesignTurnLimit` in `apps/backend/api/graphql/mutations/group_views.js`: checked before the model call, with each turn's `usage` (input and output tokens) counted against it afterwards.
- Spaces cannot have Hylo Pro, so they cannot have designed views.

## Not done yet

- **Pinch zoom on the canvas.** The canvas works with touch dragging but has no pinch zoom of its own beyond what the browser sends.
- **Canvas regions are placed by the AI only.** A steward cannot drag a region to a new spot; they ask Axl to move it.
- **Editing by hand.** A page can only be changed through the chat. There is no way to edit one block's text directly.
- **Images** can be placed but not cropped or positioned, and an uploaded image cannot be removed from the list.
- **Creating posts.** Buttons only navigate; a page cannot open the post editor or publish anything.
- **Live updates.** Another steward's change shows when the designer is opened again, or when this tab stores something and is refused; it is not pushed live.
- **Stewards talking to each other.** The conversation is with Axl; stewards can't reply to each other there.
- **The sandbox demo** refuses design turns.
- **Live lists are not cached in the store.** Each block asks the server for its own short list.
- Every save broadcasts a group update, like other view changes.
