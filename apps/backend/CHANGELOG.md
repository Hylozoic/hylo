# Changelog
All notable changes to Hylo Node (the Hylo server) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Added
- Administrators get an email when someone subscribes to a paid offering. It is not sent until its SendWithUs template exists.
- Paid checkouts that expire without payment are recorded, without any customer details
- `removeMember` takes `block`, which stops the person from joining the group or its spaces again by any route. `Group.blockedMembers` and `unblockMember` need the Remove Members responsibility.
- Blocking someone cancels their paid subscriptions to the group at Stripe, without a refund. If Stripe keeps failing, the group's Administrators get a message.
- Two emails in a new person's first week: "Find a group to join on Hylo" on day 2 and "Introduce yourself" on day 3. Neither is sent until its SendWithUs template exists and its id is set.
- Bulk email has a `List-Unsubscribe` header. Digests, posts, announcements, event invitations and comment and message digests can be stopped with one click.
- Hylo learns from SendGrid which addresses bounce and skips non-essential email to them. A spam complaint switches off that kind of email.
- `Group.setupChecklist` tells a group's Administrators what the founder has done to set the group up. Membership settings accept `setupChecklistDismissedAt` and `setupChecklistInvitedAt`.
- New accounts created by email or with Google on the web keep where the person first came from, in `users.settings.acquisition_source` and on the `signup_completed` event. It is saved once, at creation.

### Changed
- Chat emails stop when a group's digest is set to Never.
- Profile taglines can be up to 120 characters, and skills and interests up to 60. The API now enforces the tagline limit, and both limits are shared with the web app through `@hylo/shared`.
- Password reset, verification, purchase, renewal and refund emails are no longer marked as bulk mail, so they are less likely to land in spam or Promotions.
- The person who sent an email invitation gets an in-app and push notification when it is accepted, instead of the general one about new members. `checkInvitation` returns `invitedBy` for email invitations.
- RSVP, export and comment digest emails use the reader's language.
- "Introduce yourself" in the join-approved email opens the post composer.
- `Me` has four new fields for the My Home menu: `hasTracks`, `hasFundingRounds`, `hasTransactions` and `hasSavedSearches`.

### Fixed
- Completing a purchase no longer reports success when the buyer couldn't be added to the group or space
- Reactions with flags and a few other emoji are saved instead of failing, and some emoji no longer get the wrong label
- Submitting the same proposal vote twice keeps one vote and no longer returns a database error
- The check for whether a URL is taken accepts long space URLs, which include the parent group's URL
- Loading a group's posts without a logged-in user returns only that group's own public posts instead of failing
- Looking up a post or person with a malformed id returns nothing instead of a database error
- Emails and push notifications that fail to send are retried instead of being marked as sent
- One failed recipient no longer stops a comment, message or group digest run, or makes comment and message digests go out twice
- Subscription and payment links in payment emails go to My Transactions instead of a page that doesn't exist
- Full refunds made in the Stripe dashboard for one-time purchases now update the purchase in Hylo and email the buyer
- The email for refunds made with Hylo's own Refund button is now sent
- Keep underlined text when posts, comments and pages are shown
- Administrators now get the email about a cancelled subscription, once per cancellation, and its links go to pages that exist
- Sorting a group's members by `location` uses the distance from the logged-in user instead of the alphabetical order of the location text. Without a location on their profile, members are sorted by name.

## [7.2.0] - 2026-12-22 - Tasks

### Added
- **Tasks**: A new post type, with a kanban board for each group or space that accepts it. A new board starts with To do, In progress, and Complete columns/task statuses. A task posted to several groups has one place per board. Completing a task sets the posts to fulfilled and completes it on every board. To Do versus In Progress is only which column it is in on that board. Notifications are sent when someone is assigned to a task, its status changes, or a task you are on is due tomorrow or today. Tasks are not included in All Activity itself but show in a Task Activity summary card.
- GraphQL to manage columns, move and assign tasks, choose the starting column on each board (`taskPlacements`), filter by whether a task has a due date, search a board, page a long column, and undo your own completion or reopening. Undo puts the task back in its earlier column and place on every board, including boards of groups you are not in.
- Adding a Tasks view makes that group accept task posts. A new "project" space template starts with tasks on and opens on its Tasks board. Taking a task in a project space joins the space.
- Added a self-serve developer portal for personal API keys and Sign in with Hylo setup. People can create their own API keys and OAuth apps from /developer. Keys act as the user who created them, and the old client-credentials super path is removed.

### Changed
- New groups and space can no longer add the project post type. Existing groups and spaces that accept project posts can still use them. Existing project posts can still be read and edited, and their creator can convert one into a project space. Converted projects appear under a Projects heading in the group menu.
- Projects views are removed from groups and spaces that have no active project posts, except where that view is the home view, and project posts are turned off for those groups. Removed rows are kept in `group_views_removed_projects`.
- A post stays public only when at least one of its groups is in the Commons (a space counts when its parent group is) and none of its groups is hidden or a space of a hidden group. `@hylo/shared` has the same rule for the web editor.
- The calendar window includes a post that has only a start or only an end, such as a task with a due date, when that time falls inside the window.

### Fixed
- Funding round phase changes each run in their own transaction and re-check the phase under a lock, so one failing round no longer blocks the others. Voting does not open when nobody holds a voter role. A vote in flight can no longer spend the same tokens twice, or land after the voter left, self-voting was turned off, or voting had closed.
- Fix various funding round issues: Min and max token allocations is back. Joining a group while voting with correct setting gives you votes again. Submissions view uses correct unit term.
- Two security holes

## [7.1.16] - 2026-12-12

### Changed
- Support larger and more complex GeoJSON for group boundaries.
- Security fixes

## [7.1.15] - 2026-12-01

### Added
- Contribution type site banner type and a Preview button for site banners.

### Changed
- Update the active user metrics to reflect all people who looked at Hylo at all that day. Import old active data from Mixpanel.

## [7.1.14] - 2026-11-27

### Fixed
- Logging in on mobile
- Tell the user when a remote site refuses an upload by URL

## [7.1.13] - 2026-11-25

### Added
- Replaced the old profile website URL, Facebook, X and LinkedIn links with the ability to add any number of links to your profile. Links from known platforms use the platform's icon.
- Default to sorting the Group Explorer by new "Recently active"

### Changed
- Improve detection of auto responder emails. To prevent them appearing as comments on posts.
- Searches prioritize What I'm learning below current skills and interests
- Track more details analytics

### Fixed
- Delete chat activity notices that become empty when a chat is deleted
- Take a failed chat message out of the stream's chat activity notice
- The unfollow link in post emails actually now unfollows the post
- Fixed the manage notifications page linked to from email footers
- Keep project members in the project when they unfollow it

## [7.1.12] - 2026-11-11

### Changed
- Improved link previews for public Hylo groups when shared on social media, and within Hylo
- Send the welcome email in the recipient's language
- Clean up the management menu, and use our standard menu system for it

### Fixed
- Converting a child group to a space when it had an old deactivated parent
- Get chat digest sending again we hope

## [7.1.11] - 2026-11-09

### Added
- As a group admin or moderator you can make a post editable by other admins or moderators of the group.
- The ability to follow or unfollow a post directly from the post three dot menu
- Platform health metrics, only visible to super admins for now
- When RSVPing to an event, you can now add it to your calendar instantly

### Changed
- Put an event's video link in standard ICS conference fields so it shows correctly in calendar apps.

### Fixed
- Skip people/group name search when the term has no usable words

## [7.1.10] - 2026-11-04

### Added
- Administrators can convert a chat room (a chat-only space) into a discussion post. Each chat message becomes a comment, with attachments, reactions and replies kept. The discussion is dated today; comments keep the original message times. Other posts are left in place. The chat room is removed, so it no longer blocks turning its parent group into a space. No notifications are sent.
- System for generating demo groups. Generation happens locally and creates .json files which can then be used to create the group in local database, staging or prod
-  Profile hover card on person avatars

## [7.1.9] - 2026-10-28

### Added
- New group setting to allow any member of a group to invite others to join the group, instead of just stewards being able to invite. This means that any member can see the Invite form and invite by link, email or direct Hylo notification.
- In-app system for managing requets for a Group to be visible in the Hylo Commons group explorer. Replaces a google form and manual system.

### Changed
- Many changes to how group join links work. They are now called Invite Links and you can have multiple of them. You can also name them and specify that certain ones assign a role to people who join through it. Groups that are restricted and Protected or Hidden also have View Links that allow someone to see the group and request to join, as opposed to an invite link that gives direct access.

### Fixed
- Ensure post filters work in all views

## [7.1.8] - 2026-10-27

### Added
- Ability to pin spaces to global navigation. This is accomplished from the About page of the space

### Changed
- Verify a new account email before it replaces the old one
- Don't send new group email to hylo team for new spaces

### Fixed
- Display of posts in collections
- Removing responsibilities from custom roles

## [7.1.7] - 2026-10-20

### Added
- Can add geo boundaries to spaces. Edit geo boundaries in space and group creation and settings.

### Changed
- People who leave a group they paid for access to can rejoin without paying again

### Fixed
- Fix bug where all searches leaked outside of current group

## [7.1.6] - 2026-10-15

### Added
- Search will now surface groups that match the search terms alongside posts, comments and people.
- Filter to calendar view mode to only show events you RSVPed to, or not.
- Public Profiles: you can turn this on in your profile settings. When set, the user's profile will be visible to everyone on the internet, not just people who are members of Hylo.

### Changed
- New post emails in spaces show group name > space name instead of just space name in email subject
- Fix crash in sentry when backend server is timing out

### Fixed
- Fix home route for groups when set to a post or member view

## [7.1.5] - 2026-10-08

### Added
- Allow for a user to make their profile public in their profile settings. When set, the user's profile will be visible to everyone on the internet, not just people who are members of Hylo.

### Fixed
- Post notifications display the post correctly when the group's home view is a page view or welcome page. Open a post in a modal over the home view when that view is a stream, chat or map. When home view is a page, welcome, or other static view then open posts in a standalone post URL.

## [7.1.4] - 2026-10-07

### Added
- Add 'silent' parameter to createPost to enable stewards to create posts without sending notifications. Only used for importing a lot of posts via zapier for now.

### Changed
- Flatten imageUrls on postinput to support nested array formats coming from zapier
- Performance improvements:
- Don't wait on db update of user.last_active_at on every query. Only update database every 5 minutes. Don't await on the query.
- Improve compression of data sent by the server to the browser. Use brotli instead of gzip when the client accepts it
- Add some additional database indexes for common reads

### Fixed
- Ensure that when someone leaves a group, the roles associated with their membership are deleted. So if they rejoin, they dont have those roles already. Also fixes a bug where deactivated stewards were getting join notifications.


## [7.1.2] - 2026-10-01

### Added
- Add option to show all submissions to members during the submissions phase in funding round settings

### Changed
- In daily digest dont show X comments in post rows for new posts that day. Also dont show comments from blocked users or comments on posts from blocked users

## [7.1.1] - 2026-09-29

### Added
- Add option for unified email digests. When turned on in the user settings, all email digests will be sent as a single email instead of separate emails for each group. Daily digests will be sent together as will weekly digests.

### Fixed
- When auto adding people to a space give them same notification settings as they have in parent group
- Crash when using older Hylo app

## [7.1.0] - 2026-09-25

### Changed
- Refine role-gated space invite dialog

### Fixed
- Many security related fixes and updates. Details to come soon.
- Fix notifications when accepting a group to group invite. Before it was not sending the notification to the invited user.

### Cleanup
- Dropped leftover spaces-and-views tables (`tracks_posts`, `tracks_users`, `funding_rounds_posts`, `funding_rounds_users`, `context_widgets`, `custom_views`, `custom_view_topics`, `collections`, `groups_tracks`, `networks`, `networks_users`) and the explore-page `widgets` / `group_widgets` tables
- Dropped display columns on `tracks` and `funding_rounds`. Names, banners, and descriptions live on the space group
- Removed the `Widget` and `GroupWidget` models, the `group.widgets` field, and the `updateWidget` mutation. New groups no longer seed explore widgets

## [7.0.8] - 2026-09-23

### Added
- Reactions support to Direct Messages, at last!

### Changed
- Keep loading member activity at bottom of member profile as you scroll down. Also fix Recent Activity to show correct posts alongside comments as you scroll

## [7.0.7] - 2026-09-20

### Fixed
- Post notification emails now name a group the recipient is a member of, not another group the post was also shared to
- Collection views sorted by manual order no longer add a second ambiguous `ORDER BY "order"` after joining `collections_posts`
- Only allowing posting of accepted post types in a group
- Display sibling spaces in To field when creating a post in a space

## [7.0.6] - 2026-09-13

### Changed
- Coordinator system role has been renamed to Administrator

## [7.0.5] - 2026-09-11

### Added
- Site banner setting `showToNewUsers` (default off, including existing banners) so people who join Hylo after a banner is published do not see it unless the setting is turned on
- Support unlisted vimeo videos in posts

### Fixed
- Occasional out of memory errors when loading post stream on production

## [7.0.4] - 2026-09-10

### Changed
- Unread badge counts for spaces now show the number of unread chats, plus the number of unread typed views inside it.
- Group nav menu badges now appear as long as any view or space has a notification badge in it.
- Toggle welcome page setting on in group settings adds welcome view to the menu if its not there

### Fixed
- Unread badge counts for spaces
- Fix event RSVP emails
- Fix sender name of emails from activity in spaces to include parent group name. "Parent Group > Space Name (view Hylo)"

## [7.0.3] - 2026-09-09

### Added
- Space setting **Automatically add group members**: when on, current group members are added in the background (except people who previously left the space), and new members are added when they join the group. Leaving a space deactivates membership so they are not re-added if the setting is toggled off and on. Leaving and rejoining the parent group re-adds people to auto-add spaces.
- Add new "Page" view type for static HTML content

## [7.0.2] - 2026-09-08

### Added
- Remote `imageUrls` on create/update post (e.g. Airtable attachments via Zapier) are copied to S3 in a background job instead of storing expiring URLs
- `groups.more_spaces_count`: cached count of child spaces not on the group menu, so the More Spaces row and badge can render without loading the spaces list
- Ability to grant access to a paid space to all current members of the parent group
- Backend tracks errors through Sentry.

### Fixed
- Adding link previews for posts coming from Zapier

## [7.0.1] - 2026-09-04

### Fixed
- `convertGroupToSpace` rejects groups that have spaces of their own
- Converting a child group to a space unpins it from every user's global nav and compact remaining pin order
- Sanitize search query terms to avoid syntax errors when using special characters
- For all old posts that had tags added to them that are not in the body, add those tags to the body. So people can see the tags again.

## [7.0.0] - 2026-09-03 - Spaces and Views!

### Added
- Groups can now contain **Spaces**, which are fully nested child groups accessible directly from the group menu. They are tracked in the database by having type = 'space' and parent_id = group_id. Tracks and Funding Rounds are now types of space and can have custom menus. If a space has a single view in it then clicking on it in the group menu directly opens that view. If it has more than one then the group menu is replaced by the space menu, with a header showing the parent group at the top to go back to the parent group.
- Groups can use a Lucide Icon instead of an avatar image. Used for spaces.
- Roles in a space are inherited from the parent group at lookup time (`Group.roleScopeId`)
- GraphQL for views and spaces: create / update / delete / reorder views, hide a space from the menu, set home view, create / update / archive / delete spaces, join a space, mark a view or group as read
- Joining a parent group with a space invite also joins the space (including per-view unread rows)
- Track and funding round enrollment via space membership (`enrolledAt` / `completedAt` / `tokensRemaining` on membership settings)
- Member directory filters: `trackCompleted`, `fundingRoundCapability`
- Per-view unread increment on post create and decrement on post delete
- Chat activity notice posts so All Activity can show hourly "Recently in …" cards
- Group digest includes posts from child spaces (spaces have no digest of their own); each post is labeled `in {space}`
- New Funding round setting `allowLateJoiners` to allow people who join during voting to get tokens and vote. Only for funding rounds that have a token allocation constant.
- New Funding round setting `showRealtimeVotes` to expose running vote totals during voting
- Per-view pinned posts
- Ability to turn on/off post types for a group or space
- Cached `posts.tag_names` and `groups.num_open_join_requests`
- Paid spaces: track paywalls reminted onto the space (`groups.paywall`, Stripe `access_grants.groupIds`)
- `space-collection` view type (`settings.spaceIds`)
- `yarn rollback:specific <filename>` to roll back one recorded migration
- `groups.menu_view_count`: cached on-menu view count so a parent menu can tell single-view vs multi-view spaces without loading nested views
- Generate a link preview on the backend when a post is created without one but contains a URL (e.g. via Zapier)
- `skipLinkPreview` on post create so a manually removed editor preview is not auto-generated
- Link previews for public Hylo post URLs use the post title, body text, and first attached image
- `groups.status`: draft / published / archived for all spaces (funding-round phases live here too). Replaces `tracks.published_at` and `funding_rounds.published_at`
- `toursSeen` user setting for new user guided tours
- `openModerationActionCount` so the group menu can badge unresolved moderation flags
- Convert a regular space to a child group, and a child group with one parent to a space (`convertSpaceToChildGroup`, `convertGroupToSpace`)
- New ability for Hylo stewards to send one-time announcements to all hylo users that appear as a banner at the top of the site.
- Editing direct messages

### Changed
- Tracks and funding rounds are spaces. Display name, banner, and description live on the space group (creates still dual-write leftover NOT NULL columns until those drop)
- Group search includes child spaces; explore / public group search and profile memberships exclude spaces
- Searching inside a group does not return public posts
- Join-request approved email no longer tells people to introduce themselves in the chat
- Chat digest email is now hourly instead of every 10 minutes
- Allow admins to fulfill/unfulfill posts

### Removed
- `ContextWidget`, `CustomView`, `Collection`, and `CollectionsPost` GraphQL types and mutations
- `leaveSpace` mutation
- The `#general` tag (posts_tags, comments_tags, groups_tags, tag_follows, and `posts.tag_names`)
- `Manage Tracks` and `Manage Funding Rounds` responsibilities (folded into Administration)
- `about` and `related-groups` view types

### Fixed
- @mentions in comments only resolve people in the group
- Space invitation notifications and accept URLs (accepting a space invite goes to the nested space, not a top-level remount)
- Related-group streams do not include peer-group posts
- Weekly group digest fires on every Wednesday instead of once a month
- Open join request counts stay in sync and broadcast over the socket
- GraphQL no longer rebuilds a full executable schema on every request. Relation DataLoaders no longer retain every SQL result
- Approving a join request now records that agreements and join questions were already completed, so the welcome modal does not ask for them again
- Offering descriptions are stored and sent to Stripe as plain text, so empty editor HTML like `<p></p>` does not appear on Checkout
- Paying for a space grants membership from the success page (not only the Stripe webhook), including spaces listed in the offering's access grants
- en locale split into en-US and en-GB locales to respect date formats

## [6.5.5] - 2026-07-21

### Fixed
- Chat paths more reliably handle query params, avoiding instances of bad chat queries
- Ensure all participants of a message thread can see each other, before their first message

## [6.5.4] - 2026-07-14

### Changed
- Using the search feature in a post view like the Stream now also searches by post creator name alongside post content

## [6.5.3] - 2026-07-02

### Added
- Muting of message threads - they will no longer appear in the messages inbox or be notified about in the notifications tab.

### Changed
- Got rid of common roles, separate from group roles. Now system roles get separately assigned to each group. Nothing changes in the experience right now, but this paves the way for future abilities for groups to customze their system roles, and should improve performance.

## [6.5.2] - 2026-06-23

### Fixed
- Account deletion

## [6.5.1] - 2026-06-16

### Changed
- Search performance: concurrent materialized view refresh, `sort_ts` baked into `search_index`, semi-join group access filter, `limit + 1` pagination via `hasMore`, and `statement_timeout` on search queries

### Fixed
- Security issues

## [6.5.0] - 2026-06-15

### Added
- 'Paid Content' released.
- Groups can now raise funds via their membership, or pay-gate group membership, tracks or group roles.
- DM search is now a full-history search.
- DMs can be read/unread.

### Fixed
- Search query streamlined.

## [6.4.6] - 2026-06-11

### Changed
- Backend changed required to allow mobile to log in via Open ID Connect and oAuth. To fix always asking users to log in when they open the mobile app.

### Fixed
- Don't error out trying to delete a draft that doesnt exist
- Correct URL to event posts in RSVP emails
- Links to posts from email notifications should now work more consistently on mobile
- Deleting of unused container widgets

## [6.4.5] - 2026-06-10

### Fixed
- Make sure post notifications show the post over the correct home view
- Non-chat posts being opened in a group with a chat home view now use /post/:id as a path segment (opens the full post modal overlaid above the chat) rather than ?postId= (which was going to the the inline-chat-message highlight pattern reserved for chat-type posts), so you can see the full post and comments.
- If a non-chat post has no topics on it (which can happen if it was created by Zapier for example) and the home view is a chat room, open the post on its own at the fall through url of /group/:slug/post/:postId, because if we try to open it in the chat based home then the post isn't there and can't be viewed.
- Tweaks to auth handling for mobile web, including consistent domain labeling
- Clean up generation of certain notification links

## [6.4.4] - 2026-05-27

### Fixed
- Mobile: Notification URLs should always go to the right place

## [6.4.3] - 2026-05-27

### Added
- Member CSV export includes a `joined_at` column which has the date time of when the member joined the group.

### Fixed
- Weird reordering of custom views when editing

## [6.4.2] - 2026-05-20

### Changed
- When viewing a post outisde of a group context, closing it now goes back to last viewed group instead of opening up global nav menu in confusing way.

## [6.4.1] - 2026-05-07

### Changed
- Added (via Hylo) to the Sender of all email notifications that were missing it

### Fixed
- Don't include actions and submissions in new post counts for topics/chat rooms

## [6.4.0] - 2026-04-14

### Added
- The ability to subscribe to a calendar of all the events you have RSVPed to across Hylo in any calendar app. Access the URL from the All My Groups Events page.
- The ability to subscribe to a calendar of all the events for a Group in any calendar app. Access the URL from the Group's Events page.

## [6.3.4] - 2026-04-12

### Added
- groupUpdated socket push which reloads the group when its context menu has been updated

### Fixed
- Unnecessary calls to update last read post in a chat room after creating a new post

## [6.3.3] - 2026-04-10

### Added
- API call to load a custom view on demand

## [6.3.2] - 2026-04-02

### Fixed
- Bug viewing recent activity on a profile

## [6.3.1] - 2026-03-11

### Added
- New email to group stewards when creating a group
- Translation of all our emails in Portugese, French, German, Hindi, and Spanish

## [6.3.0] - 2026-01-27

### Added
- Ability to subscribe to a group's calendar

### Fixed
- Cross site scripting security hole related to javascript being embedded in DMs and then executed when the DM is viewed. Thank you to [Shivam Pandit](https://www.linkedin.com/in/pandit-shivam) for finding and reporting this vulnerability.

## [6.2.7] - 2026-01-13

### Changed
- Make chat digests come from DoNotReply@hylo.com so they bounce back instead of us receiving them

## [6.2.6] - 2026-01-08

### Added
- Add funding round setting to control whether people can vote on their own submissions. Default it to false
- Add funding round setting to hide final voting results from participants

### Fixed
- Bug where creating a post when outside the chat room would not show you the new post in the chat room because it didn't think there were any new posts to show

## [6.2.5] - 2025-12-31

### Added
- MVP of a calendar subscription URL for all event RSVPs.
- Ability to search within a specific group

### Fixed
- Access to admin view of kue jobs

## [6.2.4] - 2025-12-05

### Fixed
- Bug where updating notification settings for all groups at the same time was not working

## [6.2.3] - 2025-11-20

### Added
- The map now displays groups using their group avatar image if one exists

## [6.2.2] - 2025-11-10

### Added
- Ability to fully delete user created group Context Widgets (views)

### Changed
- When sending comment digest emails, use the group name as the sender name, instead of the team at Hylo

### Fixed
- Fix broken commenting on new posts

## [6.2.1] - 2025-11-07

### Changed
- A number of fixes to try and address memory leaks:
- Redis: Added cleanup handlers for Redis clients on process exit.
  - Clients are now properly closed on SIGTERM, SIGINT, and exit.
  - Uses connection pool with unique keys ('pubsub-publish', 'pubsub-subscribe')
  - Implemented connection pooling to reuse connections
  - Connections are tracked and cleaned up on process exit
  - Dead connections are automatically removed from pool
  - Added connection health checks
- Websockets: Added cleanup handlers for socket.io-emitter Redis connection. Connection is properly closed on process exit. Cleanup handlers registered to prevent leaks
- QueryMonitor: Added periodic cleanup (every 10 seconds) to remove stale queries. Maximum query age limit (30 seconds). Maximum queries tracked (1000) with automatic cleanup of oldest. Cleanup interval properly cleaned up on process exit
- worker.js: Added uncaught exception handler to ensure queue cleanup. Added unhandled rejection logging
- GraphQL Subscriptions:
  - Added proper cleanup for async iterators in `allUpdates` subscription
  - Iterators are now properly closed using `return()` method when subscription ends
  - Added try/finally blocks to ensure cleanup even if errors occur
  - Promises array is cleared on cleanup
  - All 5 subscription iterators are properly closed when client disconnects
  - Added development logging for cleanup tracking

### Fixed
- Bug where Stream would get re-added to context menu after being removed when a post is created
- Fix bug that was not resetting the new notifications count when you click on the activity bell
- Fix bug creating funding round drafts

## [6.2.0] - 2025-11-04

### Added
- New feature: Funding Rounds! Group stewards can now create funding rounds that allows members to submit project proposals and vote on them to decide how to allocate funding. Funding rounds can be created for any group, and are visible to all members of the group. You can control who can submit proposals and vote by role.

### Changed
- Create a singleton socket io emitter to prevent memory leaks
- Create a singleton kue queue to prevent memory leaks
- Remove expired OIDC payloads in cron, not in every call to DBAdapter For performance reasons.

## [6.1.23] - 2025-10-13

### Added
- Saving of posts! You can now save posts in the three dot menu on a post and view them in the My Home -> Saved Posts page

### Changed
- How we do some caching to improve performance, see if this fixes memory leaks

### Fixed
- Group member count issue when someone leaves and then rejoins a group
- URL for chat rooms in digest emails

## [6.1.21] - 2025-09-19

### Changed
- Add support for Node concurrency. Shoud improve performance on production

## [6.1.20] - 2025-09-16

### Fixed
- Creating a peer group relationship when formerly the groups had a parent-child relationship.

## [6.1.19] - 2025-09-15

### Changed
- Search results now load more recent posts and comments first higher up in the list.

## [6.1.18] - 2025-09-05

### Added
- Support for peer to peer group relationships.

## [6.1.17] - 2025-08-27

### Changed
- If somehow trying to log in as a different user while already logged in, log out as current user andlog in as the new user
- Much improved dummy data when setting up new dev/test environment

### Fixed
- Correct time for user's timezone in display of individual chats in chat digest emails
- Fix group names in push notifications for group to group join requests/invites

## [6.1.16] - 2025-08-23

### Added
- Send an email with event changes to folks RSVP'd to an event. Also updates the calendar attachement with the new event details.
- Allow users to export their profile and content

### Fixed
- Not all chat rooms were appearing in the post editor's list.
- Subscribing to chat rooms was not always working

## [6.1.15] - 2025-08-21

### Fixed
- Display of times for upcoming events in digest emails
- Times for event RSPV ical attachements
- Bug where deleting a comment would remove the tag froms the parent post!

## [6.1.14] - 2025-08-14

### Fixed
- Push notifications get sent right away after a post is created
- Fixed bugs that were preventing some digest emails and comment digest emails from being sent

## [6.1.13] - 2025-08-08

### Changed
- Chat digest emails come from the group name, instead of the Team from Hylo

## [6.1.12] - 2025-07-31

### Added
- Tweaks to get notifications working in the desktop app

## [6.1.11] - 2025-07-23

### Added
- Show last active at date in exported member data
- Support tracking cookie consent for GDPR compliance

## [6.1.10] - 2025-07-15

### Added
- Ability to pin groups to the top of the global nav with an ordering.

## [6.1.6] - 2025-07-08

### Changed
- New database indexes to improve performance when loading posts and other data

### Fixed
- When creating a group set creator's lastViewedAt correctly, so that when trying to create a new post in a new group doesn't redirect to home view

## [6.1.5] - 2025-07-04

### Changed
- Only send RSVP email when switching event RSVP from not going to interested/going or visa versa. Also send a correct update or cancel ical attachement when changing RSVP.

## [6.1.4] - 2025-06-26

### Fixed
- Push notifications should be working again with mobile app v6.1.3
- Don't send chat digest email notifications if they are disabled (for staging)

## [6.1.3] - 2025-06-16

### Added
- New email when RSVPing to an event that includes an event attachment to add the event to your calendar
- Display join question answers in the member directory

### Changed
- Performance improvement to loading posts by caching the number of commenters

### Fixed
- Make sure track completion message appears even in tracks where actions have been removed

## [6.1.1] - 2025-06-11

### Added
- Attempt to prevent auto responder email replies from being posted as comments

### Fixed
- Removing a comment from a post as a steward
- Detection of quoted text in email replies

## [6.1.0] - 2025-06-10

### Added
- __Tracks!__ Tracks are a way to offer a series of actions/modules/lessons to a group. They can be used for courses, workshops, or any other kind of learning experience, as well as for certain kinds of projects or any other kind of sequential group activity offered to members. Tracks are made of actions, which can have different types of completion requirements, like a text response, an uploaded file, or choosing from a list of options.

## [6.0.5] - 2025-05-05

### Changed
- Switch back from "home" as the name of the default chat room for groups to "general". To reduce confusion between home chat and the hpme view for your group

## [6.0.4] - 2025-04-17

### Fixed
- Issue where posts that hadn't yet started were showing up as ending soon in digests

## [6.0.3] - 2025-04-09

### Fixed
- Duplicate votes on proposals

## [6.0.2] - 2025-04-03

### Added
- Email settings URL to chat digest and comment digest notification emails

## [6.0.0] - 2025-03-14

Major Hylo redesign! After 6 months of work, we've redesigned the entire app more reliable, more functional,and easier to use.
There are many improvements across the board. You can see the summary of the big changes here: [https://hylozoic.gitbook.io/hylo/product/hylo-redesign-product-updates](https://hylozoic.gitbook.io/hylo/product/hylo-redesign-product-updates)

### Added
- New chat-centered focus that puts conversations at the heart of collaboration, making it easier to communicate and coordinate with your community in real-time. Every group now defaults to its home page being a #home chat room.
- New global navigation menus always visible on the left to easily jump between groups, your personal My space, your Messages, and the public Commons. You will also find your notifications here, and buttons to create a post and to get support.
- New customizable Group Menu that contains links to all the important views in your group. This menu can be fully edited by group stewards. The home view can be changed to any existing view. The views can be rearranged and hidden, and any existing view, member or post can be added to the menu. You can also group views into container widgets in the menu with a header. The menu also automatically updates as your group grows. Initially it starts with just the #home chat room. As posts are added new views are automatically added to the menu for the post types that are used.
- New Requests & Offers view, Resources view, and Discussions view, for these post types.
- New notification when a member joins your group which includes answers to any join questions that were set.
- New welcome email for all new Hylo users
- New Welcome Page that be setup as the landing page for new members first joining your group. This is configured in the group settings.
- New URL field for groups to link to the group's website.
- Support for publishing Murmurations profiles for public groups

### Changed
- We updated all notifications and email messages to improve the content and make them look much nicer
- We have made significant backend updates to improve performance, speed, and reliability across the web and mobile apps.
- Hylo will no longer create a chat channel for every Topic. Chat rooms are now created manually by a group steward. Chat rooms are still connected to a topic and any posts that use that topic in that group will appear in the chat room if it exists.
- When joining a new group, by default you will get a notification for each chat in the home chat room. For chats in other topics you only get notified if mentioned in them. To control your notifications, click the bell icon at the top of the chatroom to adjust settings.
- Hylo still has a separate user setting for each group about whether to get a notification for every non-chat post in the group. This is on by default. When turned off, then the user only gets notifications for posts in chat rooms to which they have subscribed. If a member participates in a chat for the first time, we consider that “subscribing” to the chat/topic and we turn on notifications for them for every post in that channel. Afterwards, this setting can be manually changed per chat room to mute/unsubscribe from the channel, or re-subscribe to it.
- Redesigned & Improved Email Digest:  The email digest will be streamlined to remove top links and highlight more useful information. The number of new posts in each chat room. New comments on posts in the group. New reminders, such as: Upcoming events in the next week, proposals closing this week, requests or offers that are closing this week, and highlighting currently open requests and offers. The digest will no longer show you chats and posts you created, and will also filter out chats you have already seen.
- Pinning posts to the stream has been removed for now. You can pin posts to the group menu instead.
- Support longer filenames for attachments
- Chat post email notifications are sent in a digest every 10 minutes instead of instantly for every post

### Fixed
- Fix receiving real time posts after switching chat rooms

## [5.11.2] - 2025-01-12

### Fixed
- Don't allow someone to edit a post and add post in Public, unless at least one of the post's groups has allow_in_public set to true

## [5.11.1] - 2024-12-24

### Fixed
- Switch inbound email parsing from Mailgun to Sendgrid
- Fix bug where replies to emails were not being cut off at the divider line

## [5.11.0] - 2024-12-17

### Added
- Support passing a localId for optimistically created posts, to make post creation faster in chat rooms especially

### Changed
- Improve our @mentions significantly: Works with spaces in names! Loads more people as you scroll down! Slightly improves search results coming from the backend.
- Updated database seed data for groups and users
- Now developing and deploying from a new hylo monorepo!

### Fixed
- Fix bug where people are asked to answer join questions even after having answered them when requesting to join
- Fix bug where reactions view on user profile was not working
- Moderation action notifications are working now

## [5.10.1] - 2024-10-28

### Fixed
- Exporting members from a large group

## [5.10.0] - 2024-10-02

### Added
- Community Moderation version 1: When flagging an innapropriate post or comment, you are now required to say why you flagged it, and connect it with one or more group or platfom agreements that it violates. Moderated posts are blurred out in the stream. Moderators are notified and can decide whether to clear the flag or delete the post, or leave it blurred. Moderation decisions are logged under Decisions -> Moderation.

## [5.9.1] - 2024-09-19

### Added
- Track editedAt timestamp for posts and comments

### Changed
- New users have the default notification setting of all posts, meaning they will now receive notifications for all posts in groups they are a member of, instead of just important ones.

## [5.9.0] - 2024-07-23

### Added
- __More powerful Roles & Responsibilities__: Groups can now have roles that have specific responsibilities, and members can have multiple roles in a group. Roles can be assigned to members by group Coordinators (described below). There are 4 built in System responsibilities: Administration (super admin that can do everything and change all group settings), Manage Content (can remove posts from the group, and edit the Explore page), Remove Members (boot members from the group), and Add Members (full access to the invite and join request functionality for the group).  There are also 3 built in Common Roles that all groups have: Coordinators have full Administration powers, Moderators can Manage Content and Remove Members, and Hosts can Add Members. Groups can also add custom roles with custom responsibilities defined by the group, or custom roles that include the system responsibilities.

## [5.8.0] - 2024-07-03

### Added
- New post type: Proposals! Use these to propose ideas, projects, decisions, or anything else to your group. Proposals can be voted on, and have a status that can be updated by the proposer.

### Fixed
- Deleting user accounts

## [5.7.1] - 2024-02-20

## Added
- New setting to receive a notification for every post in your groups. This is set to only receive "important" post notifications by default, which includes Announcement posts, and posts you are mentioned in. You can change the setting to All posts or None in the Notifications settings page.

## [5.7.0] - 2024-02-05

### Added
- Group Agreements: Groups can now have agreements that members must agree to when joining the group. Each agreement has a title and description, and newly joining members must agree to them before they are let in. If agreements change then the member will be asked to agree to the newly changed agreeements.
- You can now require Join Questions for Groups that are set to Accessibility = Closed or Open, no longer just for Restricted groups

### Changed
- When inviting someone to a group that has Join Questions new members are now asked to answer the join questions before being let in to the group even when invited by join link or email address.

### Fixed
- Bug that allowed people to message someone they don't share a group with.

## [5.6.2] - 2023-12-29

### Changed
- oAuth refresh tokens last 180 days instead of 14 days

### Fixed
- Bug that was preventing direct message email notifications from going out

## [5.6.1] - 2023-11-11

### Changed
- Notifications for new chats take you to the chat room on mobile, scrolled to that post, instead of opening the post itself
- Turn off ability for new groups to to be able to post in public and appear in the Group Explorer. In the future groups will have to apply to be able to post in public. This is a temporary measure to prevent spam.
- Improve performance by loading event invites only for events and post members only for projects
- For post related Zapier triggers set the post URL to be the post in the first group it is in, instead of in the "all" groups context. Normally this is what people will want, to see the post in its group context.

### Fixed
- Fix bug that broke notifications when dealing with a post that somehow doesn't have a group (still have to figure out why that can happen)
- "Null" post time in notification emails for posts that dont have a start time.
- Don't sort pinned posts first when getting posts for chat rooms

## [5.6.0] - 2023-09-23

### Added
- Purpose field for groups. This is a free form text field that can be used to describe the group's purpose, mission, vision, etc.

## [5.5.4] - 2023-09-19

### Added
- Ability to change notification settings and unsubscribe from all notifications from links in emails that still work even when not logged in. Uses special JWT tokens for this that only allow for fetching and updating the user's notification settings.

### Fixed
- Person query to return the right user when searching by email

## [5.5.3] - 2023-08-09

### Fixed
- Show timezone for events in digest emails and announcement emails, for now always display in the time zone of the event creator
- Ensure you can't double upvote on posts with the same reaction
- Notifications related to groups joining other groups

## [5.5.2] - 2023-06-12

### Fixed
- Pinned posts from child groups appearing at the top of streams when viewing parent groups

## [5.5.1] - 2023-05-23

### Added
- Mixpanel tracking when a new member joins a group any which way

### Fixed
- Filtering of public map by a specific group

## [5.5.0] - 2023-05-12

### Added
- Initial internationalization support, and translations of emails and notifications into Spanish

## [5.4.1] - 2023-04-11

### Added
- Track locale in user settings

### Changed
- Improved API docs

## [5.4.0] - 2023-03-15

### Changed
- Finished backend and APIs for group roles and badges

## [5.3.6] - 2023-03-04

### Added
- New product categories for farms: grains, other_row_crops

## [5.3.5] - 2023-02-26

### Added
- Zapier trigger when new posts are created

### Changed
- Zapier triggers can now be setup to track (work with) more than one group at a time
- Send more data with all zapier triggers, like group URLs and profile URLs

## [5.3.4] - 2023-02-14

### Changed
- Pinned posts now appear first in every context they are visible and regardless of the sort

## [5.3.3] - 2023-02-09

### Added
- sortby and offset parameters to me.groups queries

### Changed
- me.groups returns Group objects now, not Memberships
- Change name of zapier trigger leaves_group to member_leaves

## [5.3.2] - 2023-02-05

### Changed
- Tweak fields sent to zapier triggers for users/members

### Fixed
- Fix oAuth authorization code flow

## [5.3.1] - 2023-02-01

### Fixed
- Link previews for unlisted youtube videos without descriptions
- Creating posts on mobile app

## [5.3.0] - 2023-01-30

### Added
- Support for oAuth Authorization Code flow, to enable full API integrations with other apps!
- Initial Zapier triggers: When a member is added to a group, when a member leaves or is removed from a group, when a member of a group updates their profile information.
- Database tables for GroupRole and MemberRole to support adding roles or badges to group members.

## [5.2.1] - 2023-01-20

### Changed
- Links from comment notification emails go to the first group of the post
- Adds extra CSS class for mentioned current user

### Fixed
- All notifications work with chat posts - showing chat content instead of trying to show empty post title
- Comment digest emails now link to the right comment

## [5.2.0] - 2023-01-11

### Added
- Queries for My Home views - my posts, mentions, announcements, posts I've interacted with

### Changed
- Update product categories for farms to have Other option
- Improved Saved Search email digests
- Push notifications now should jump directly to the comment they refer to

### Fixed
- Bug preventing email digests from going out

## [5.1.2] - 2022-12-29

### Fixed
- Comment notification emails for comments on chat posts (posts without a title). This hopefully also fixes issue where people were seeing duplicate comment notification emails about the same comments.

## [5.1.1] - 2022-12-23

### Fixed
- Display of public group pages to non logged in users

## [5.1.0] - 2022-12-21

### Added
- New 'chat' type posts for topic based chat rooms.
- Track the last read post in a topic for each user so we can show new posts in the new topic based chat rooms.
- Switch from votes to emoji based reactions on posts (votes APIs still in place to support mobile app).
- Add reactions to comments.
- Add a #general topic to all groups which is set to be a suggested/default topic and pinned as well. Subscribe all users to the #general topic in every group they are a part of.
- APIs to decide whether to show child posts in the stream when looking at a group or not.
- New comment URL that allows for going directly to a comment in a post from a notification.

### Changed
- Updated digest emails to show chats and improve Sender and Subject. Also switch reply-to email to donotreply@hylo.com.
- Allow for posts without a title, for chat posts only for now.

## [5.0.3] - 2022-11-23

### Fixed
- Don't send emails or push notifications for Announcements when notifications are turned off in a group
- Bug that prevented saving group settings sometimes

## [5.0.2] - 2022-11-13

### Added
- New allow_in_public flag on groups that determines whether the group appears in the Group Explorer and whether posts from that group are allowed in the public stream. This flag is turned off for new groups by default while we figure out our strategy for deciding whether it should be on or off for any given group.
- Every new group has a #general topic added to it as a default topic. This will be more important/useful when topic based chat rooms are released soon!

### Fixed
- Update `hylo-shared` to fix bug in Mention HTMl generation
- Autolinking (links being turned into clickable links) in Group descriptions is turned back on
- Can set group settings when creating a group via API. This fixes an issue where the group's locationDisplayPrecision was not being set correctly.

## [5.0.1] - 2022-10-24

### Fixed
- Update `hylo-shared` to fix bug in Mention HTMl generation

## [5.0.0] - 2022-10-24

### Added
- `Post#LinkPreviewFeatured` to indicate if a `LinkPreview` should be given precedence in the UI when displaying post
- All parsing of `Post#details` and `Comment#text` HTML is now handled here and nowhere else, moving and refactoring `presentHTML` from `hylo-shared` to support new TipTap editor formatting, and consolidating similar functions from `hylo-evo` all and here all into `RichText`
- Support for Post "Collections" which are a curated set of posts. New `collections` and `collections_posts` tables.
- CustomViews can now be of type 'collection' and point to a collection_id. When this is the case the Collection name will always be the same as the CustomView.
- CustomViews can now have a default sort specified.
- Much better inline documentation of our GraphQL APIs using Graphiql or other graphql doc viewers.

### Changed
- Updates `LinkPreview` scrapping to be more rich and somewhat more reliable
- Updates all notification email and push notifications to work with new `RichText` handling, fixing/improving some results
- Deprecates use of `linkifyjs` for `autolinker` for link recognition in HTML, and `cheerio` for `jsdom` for parsing
- Replace 'express-graphql' library with 'graphql-yoga'. Back-end errors are now returned to the front-end with generic text of 'Unknown Error', except when explicitly specified in the back-end by throwing a GraphQLYogaError object.

## [4.2.1] - 2022-08-25

### Added
- If a group is created with a parent group that it can't join then send a request to join

### Fixed
- Bug that was preventing email notifications going out for requests to join a child to a parent group.

## [4.2.0] - 2022-08-19

### Added
- Add, delete and update Custom Views for groups that can either be a link to an external URL or a filtered view of posts in a group
- Project management link and Donations link added to posts (only used for projects right now)
- Query for non-logged in users to be able to look up public posts

### Fixed
- Bugs that could unset a location or area polygon when saving settings

## [4.1.5] - 2022-07-05

### Fixed
- Saving of groups with empty group shapes

## [4.1.4] - 2022-06-20

### Fixed
- Groups not displaying when they don't have a location but location obfuscation is set to something other than Precise

## [4.1.3] - 2022-06-15

### Added
-  Can update groupExtenions when updating a group

### Changed
- New collaboration for farms

## [4.1.2] - 2022-06-08

### Added
- Add user id to member export CSV
- Add role parameter to createUser api call
- New API call addMember to add person to a group
- Group type can be set when creating a group

### Fixed
- Return groups that match a bounding box if they have a geoShape but no location
- Geocoding of locations when only a location string is passed in to create a group

## [4.1.1] - 2022-05-26

### Added
- Script to seed demo farm data

## [4.1.0] - 2022-05-24
### Added
- Location obfuscation setting for groups that can be set to precise (return exact location), near (return location offset by a slight amount and location string only shows city, region, country) or region (don't return a location object at all, and location string shows only city, region, country). Group moderators always see the precise location and location display string.
- New field on group to store an About Video URI
- New API calls for querying a group or a user and updating a group
- User setting to track which map base a layer a user has most recently used
- When a group has a location string set without a location_id we geocode the location string on the back-end and create a location object. This is primarily for groups created via API.

## [4.0.0] - 2022-04-28
### Added
- Hylo is now an OAuth 2.0 / OpenID Connect provider! This means you can add Sign in With Hylo to your website.
- Methods for adding users and groups via OAuth based API.
- Graphql endpoints for login and other auth-related features
- Login by JWT route POST route without redirect for XHR requests
- moderator_descriptor and type_descriptor columns (and plural version) to Group to customize the name of "moderators" and of how the group is described.
- Group setting to hide "extension data", meaning the extra JSON data stored for a custom group type like farm.

## [3.2.0] - 2022-03-28
### Added
- Setup for group types
- Back-end for farm type groups
- Widgets to group profile/about pages

### Fixed
- Make sure notifications are turned on for creator of a new group

### Changed
- Update group num_members in 10 minute cron job so it stays up to date and can be used by the front-end as Group.memberCount again

## [3.1.4] - 2022-03-08

### Changed
- Move HTML sanitization exclusively of posts.details and comments.text to model getters (`Post#details()` and `Comment.text()`) which should be used EXCLUSIVELY for any output through API
- Removes extraneous and destructive HTML sanitization on plain text fields (entity decoding and protection from related React text renders)
- Adopts graphql-tools default getters for Post model to reduce duplication of code and make model results canonical for sanitization
- Move from deprecated `hylo-utils` to new `hylo-shared` library

## [3.1.3] - 2022-02-22

### Added
- Location to group search fields
- Ability to search for groups by distance from a coordinate
- Ability to query posts by whether they are fulfilled or not
- Ability to query posts by multiple types or topics at once

### Changed
- Saved search finds last post id on creation so front-end doesn't need to pass it in

## [3.1.2] - 2022-01-24
### Changed
- Update to node 16 and Heroku-20

## [3.1.1] - 2022-01-04
### Fixed
- Issue with deleting when user has used mobile app

## [3.1.0] - 2021-12-17
### Added
- New signup/registration flow that includes email verification, password confirmation and in general better security practices
- Make it possible for people to deactivate or delete their account

## [3.0.8] - 2021-10-26
### Added
- Display dates for events in email notifications

### Changed
- When someone changes their password log out all other sessions for that user
- When someone logs in or signs up reset their session token to address session fixation

### Fixed
- Resetting of unread counts when viewing a group and a topic

## [3.0.7] - 2021-10-20
### Added
- Add additional valid hosts for sockets config to accomodate mobile

## [3.0.6] - 2021-10-11
### Added
- Handle image EXIF rotation data

### Fixed
- Redis connection errors

## [3.0.5] - 2021-08-31
### Changed
- Exporting group data now happens in a background worker and is sent to user by email.
- Exported group data now breaks out join questions into individual columns in the CSV.

### Fixed
- Fixed export of Twitter Name in group data export
- When looking up a chat thread with multiple people make sure to find any existing thread with those same people. So that when creating a group chat we pull up the previous chats with that same group instead of creating a new chat thread.
- Correctly track unread message count on chat threads.
- Correcly track new unread post counts/bubbles for groups in navigation drawer.

## [3.0.4] - 2021-08-04
### Changed
- Replaced isFuture filter on posts with afterTime and beforeTime

## [3.0.3] - 2021-07-08
### Added
- Enable cookies to work when Hylo is embedded in an iFrame
- Support local development with SSL
- Support isFuture parameter when loading a group's viewPosts which includes posts from child groups

## [3.0.2] - 2021-04-30
### Fixed
- Post URLs in emails

## [3.0.1] - 2021-04-21
### Fixed
- For open requests and offers widget on grop landing page don't show posts past their end time

## [3.0.0] - 2021-04-16
### Added
- __New group home page__: Add queries to support new group landing page with customizable widgets that show announcements, recent posts, open requests and offers, upcoming events, recently active projects, recenty active members, sub-groups, and a customizable welcome message.
- __Prerequisite group__: Adding these to a group means the prerequisite groups have to be joined by a user before they can join the original group.
- __Group to Group Join Questions__: Groups can have join questions for when a group is requesting to join it.
- Remember the current user's settings for the stream across sessions.
- Export member directory for a Group to a CSV.
- Suggested skills & interests for a group that can be setup by a group moderator.
- Setting to track whether a user has seen a group's join form or not, when they come through an invitation they have not.
- Tracking when users were last active on the platform.

## [2.0.2] - 2021-04-08
### Fixed
- Fixed issues saving and viewing Saved Searches on the map
- Fixed daily email digests

## [2.0.1] - 2021-04-07
### Fixed
- Loading of current user's pending join requests

## [2.0.0] - 2021-04-02
### Added
- __Holonic Architecture__: You can now add infinitely nested groups within groups within groups. And groups can have multiple "parent groups" too.
- People can see groups that they are a member of, or that are public, or that are a parent group of a group they are a member of, or are a child group of a group they are a member of unless the child group has set itself as "Hidden"
- Looking at a group's stream will show you all the posts to that group + all the posts to any descendant groups that you are also a member of (this feature temporarily disabled)
- When looking at the map for a group you will see the group itself on the map plus all descendant groups
- __Group relationship invites/requests__: Groups can request to join other groups or invigte a group to join them, and these invites/requests can be canceled, accepted or rejected by moderators of the other group.
- __Join questions__: groups can now have questions that must be answered when a person is requesting to join the group
- People can cancel their request to join a group
- Comments can be nested undearneath other comments

### Changed
- Networks with communities in them have been converted into Groups with Sub-groups inside them

### Fixes
- Show posts in the public stream for new users that have no groups
- Fix comment count on posts
- All My Groups post stream no longer shows public posts from groups you are a not a member of

## [1.4.7] - 2021-02-01
### Fixes
- People incorrectly showing as a moderator when viewing a community

## [1.4.6] - 2021-01-31
### Fixes
- Redirect URL corrected for password reset

## [1.4.5] - 2021-01-12
### Added
- URL is not required for affiliations
- Docker environment setup option and instructions

## [1.4.4]
### Added
- Add eventsAttending to the User model and Person type
- Add user_affiliations table, model for Affiliation, and mutation resolvers to createAffiliation and deleteAffiliation

## [1.4.3]
### Added
- Add Skills to learn to users

## [1.4.2]
### Fixed
- Fixed bug that prevented daily email digests from being sent

### Added
- Add projects to the User model and Person type

## [1.4.1]
### Fixed
- Fixed bug that broke the Community invite page pending invites and the invite link

## [1.4.0]
### Changed
- Catch-up tests
- Upgrade knex and bookshelf to latest versions including required updates to other dependencies
- Update code for breaking API changes in knex and bookshelf upgrades

### Fixed
- CircleCI test running
- Uploading images and don't destroy them when editing a comment

## [1.3.8]
### Added
- Ability to sort posts by created_at date

### Fixed
- Correct URL for access to user avatar images from Facebook
- Try increasing knex connection pool size to fix server timeouts

## [1.3.7]
### Added
- Add migrations, models, resolvers, and GraphQL schema changes for creating, deleting, and viewing saved searches
- Add digest for saved searches

## Fixed
- Member Profile > Recent Activity feed loading fixed

## [1.3.6]
### Added
- Adds contactEmail and contactPhone to User and related graphql

### Fixed
- Updates Passport Google Auth scheme to latest

## [1.3.5] - 2020-09-12
### Changed
- Do less database queries when loading posts to speed things up

## [1.3.4] - 2020-08-27
### Fixed
- Anyone can see comments on public posts

## [1.3.3] - 2020-08-25
### Added
- Session endpoint for support of "Sign in with Apple"

## [1.3.2] - 2020-08-19
### Added
- Beta version of importing posts by CSV

## [1.3.1] - 2020-08-17
### Added
- Allow for querying for public posts and communities without being an authenticated user

## [1.3.0] - 2020-08-14
### Added
- Join Requests: Ability to create a join request, and for admins to accept or reject join requests. Notify admins about incoming join requests and users when their request was accepted.
- Topics: Support for default, pinned and hiding CommunityTopics. Can show topics for networks and all communities.
- Comment Attachments: images and files can now be attached to comments.

### Changed
- Remove location requirement for resource posts.
