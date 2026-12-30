# Changelog
All notable changes to the Hylo Web app (the Hylo front-end) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Added
- In Android browsers, a card offers to open the page in the Hylo app or install it. On iPhones, Safari shows its own banner for the app.
- A page to unsubscribe from one kind of email, opened from the link in the email. It works without logging in.
- A banner when Hylo can't deliver email to your address.
- Underline button in the editor toolbar. Ctrl/Cmd-U also works.
- A "Get your group started" card in the menu of a new group. It helps the founder invite people, write a welcome post and add a first event, and goes away once someone else joins or posts.
- On phones, a dot on the navigation button shows when you have new activity.
- When you remove a member from a group, you can also block them from rejoining. Blocked people are listed on the Members page, where you can unblock them.
- All My Groups marks where the posts from before your last visit begin, if you are in 3 or more groups.
- "Join Building Hylo" in the ? menu and in the "Support Chat Disabled" dialog, and a "Need help?" link on the login, signup, error and stuck loading screens. All go to the Building Hylo group's About page.
- Sign-up sends where you first came from: the linking site's host, the link's campaign tags, and whether you started from an invitation or the demo. Nothing is kept or sent if you reject analytics.

### Changed
- Hylo opens on All My Groups if you are in 3 or more groups, and on the Group Explorer if you are in none. With 1 or 2 groups it still opens the group you viewed last.
- The feed of posts from all your groups is called All My Groups everywhere.
- In My Home, Tracks, Funding Rounds, My Transactions and Saved Searches are faint while you have nothing in them. You can still open them.
- Profile taglines can be up to 120 characters, and skills and interests up to 60. Both limits are double what they were in the editor.
- In list view on phones and in narrow columns, the post title gets its own space, with the creator, post type and comment count below it. The post type is now translated.
- Invitation links open the group's About page, with who invited you and a Sign up button. After signing up you go straight back to join, and Hylo asks for a photo and location once, after your first post.
- If a reaction can't be saved, a message says so and only that reaction is removed.
- Analytics and support cookies are off until you turn them on. The cookie banner explains each one separately, and its two buttons now look the same. Choices you already saved are kept.
- Unread badges refresh when you come back to a tab or the connection returns.
- The ? menu has the same links in the top bar as in the side rail.
- Global Navigation, Group Nav Stacking and Group Menu Style are now under "Advanced", closed at first, in Appearance settings and in the settings menu.
- Better keyboard and screen reader support: the global navigation works from the keyboard, post titles are links, the page declares its language, and animations respect the Reduce motion setting.
- On a phone, or any window too narrow to show the menu and the view together, opening or refreshing Hylo shows the last group's context menu. Once the app is already loaded, navigation stays on the view.

### Fixed
- The page after a purchase only says access was granted once it has been. Otherwise it says access is still being set up, and you can try again.
- Reactions with flags and a few other emoji no longer disappear right after you add them
- Line breaks and paragraphs show in the Description and Purpose on group and space About pages
- Custom views with a topic filter no longer show posts without that topic, and saving a view's settings no longer clears its topics
- New posts with a matching topic show up in custom views without a refresh
- An open message thread no longer marks itself read every few seconds, which could also clear the unread count for other threads
- The page no longer reloads endlessly when a file keeps failing to load
- Crash when checking whether a group or space URL is available, and spaces with long URLs now get that check
- Clicking twice quickly on a proposal option no longer submits the vote twice
- Crash when a scrolling list closes while you scroll
- Authorized apps and funding round submissions pages crashing in the sandbox
- Stop reporting routine socket disconnects and logged-out visits as errors in Sentry
- When Hylo can't start, show a Reload button instead of an endless loading screen
- A short outage while Hylo starts shows "Can't reach Hylo. Retrying…" instead of the login page
- Rejecting analytics or support cookies now also stops Mixpanel profiles and Intercom
- Broken placeholders in the Spanish and Hindi translations, and some untranslated comment actions
- Old "Manage Subscription" email links open My Transactions
- The Distance sort in the Member Directory lists the nearest members first instead of sorting their location text alphabetically. It is offered only if you have a location on your profile.

## [7.2.0] - 2026-12-22 - Tasks

### Added
- **Tasks**: A new post type. Any group or space can add a Tasks view, a kanban board, which also lets people post tasks there.
- Boards start with To do, In progress, and Complete. You can add, rename, reorder, and delete columns, and drag cards between them.
- Add a task from a column. The field grows as you type, and Enter adds the task. A plus button opens the full editor in that column with what you typed. Text longer than a title opens the editor split into a title and the rest as details.
- When a task goes to more than one group, pick the column it starts in on each board. Task lists can be filtered by whether they have a due date.
- Assign people from the task or from a card. Completing or reopening a task, from the card, by dragging it into or out of a done column, or from the post, shows a toast with Undo. Undo puts it back in the column and place it came from.
- Search a board as you type, from three characters. Long columns have a Load more button. Boards update live while you have them open.
- A "Today in Tasks" card in All Activity. A new task shows up there rather than as its own card in the stream.
- A Project space for a larger piece of work. It starts with its own board and opens on that board. Existing project posts stay as they are, and the creator can turn one into a project space. Those spaces appear under Projects in the group menu.
- Tasks with a location show on the map. Tasks with a due date show on the calendar in the same orange as projects.
- The All Activity calendar shows every kind of post that has a date, not only events.
- Added a self-serve developer portal for personal API keys and Sign in with Hylo setup. People can create their own API keys and OAuth apps from /developer which can be found in the ? menu. Keys act as the user who created them.

### Changed
- Post titles can be up to 144 characters, for every post type.
- Make Public stays off, and says why, unless the post is in a group in the Commons (or a space of one) and in no hidden group.
- If you have a saved draft of a new task, the editor loads that draft. Text you had typed in a board column stays in the column.

### Fixed
- On a funding round that shows votes as they come in, other people see the new total without reloading, and your own update is not counted twice.
- A post with only a start time or only a due date appears on the calendar at that time.

## [7.1.16] - 2026-12-12

### Changed
- Support larger and more complex GeoJSON for group boundaries.

## [7.1.15] - 2026-12-01

### Added
- Contribution type site banner type and a Preview button for site banners.
- Detect new app versions and tell users to refresh the app to get the latest version.

### Changed
- Update the active user metrics to reflect all people who looked at Hylo at all that day. Import old active data from Mixpanel.

### Fixed
- Crash when a mention suggestion closes while a reposition is pending
- Crash when editing a post that hadn't fully saved yet

## [7.1.14] - 2026-11-27

### Fixed
- Logging in on mobile
- Don't crash chat posts when a reaction has no user (blocked or deleted user)
- Tell the user when a remote site refuses an upload by URL
- Member profile crash when switching tabs in other languages
- Show save and expired-link messages on the emailed notification settings page
- Browser crash when geolocating on browser that doesn't support geolocation
- Overlapping elements on login form on shorter phones

## [7.1.13] - 2026-11-25

### Added
- Replaced the old profile website URL, Facebook, X and LinkedIn links with the ability to add any number of links to your profile. Links from known platforms use the platform's icon.
- Default to sorting the Group Explorer by new "Recently active"
- Post type descriptions when creating a post
- Point people who are in no groups to exploring or creating one

### Changed
- Name the web app Hylo in its manifest, so saved Home Screen shortcuts work correctly

### Fixed
- Broken back loop when going straight to a post link over search results
- Delete chat activity notices that become empty when a chat is deleted
- Uploading various file type attachments on iOS devices
- Get video attachment uploads working again
- Let proposal authors record an outcome once voting completes on its own
- Take a failed chat message out of the stream's chat activity notice
- The unfollow link in post emails actually now unfollows the post
- Fixed the manage notifications page linked to from email footers

## [7.1.12] - 2026-11-11

### Changed
- Improved link previews for public Hylo groups when shared on social media, and within Hylo
- Clean up the management menu, and use our standard menu system for it
- Add platform health widget for MAUs, WAUs and DAUs
- Indicate which posts are in which child groups and spaces in map drawer

### Fixed
- UI of adding and deleting of affiliations on user profiles
- Don't keep showing cookie consent after logging in as user who already closed it
- Posts not opening from space map drawer
- Make sure map zoom buttons appear when drawer is open

## [7.1.11] - 2026-11-09

### Added
- As a group admin or moderator you can make a post editable by other admins or moderators of the group.
- Attach images and files by drag and drop or paste onto post, chat, DM or comment editors.
- When RSVPing to an event, you can now add it to your calendar instantly
- The ability to follow or unfollow a post from the post three dot menu
- Platform health metrics, only visible to super admins for now

### Changed
- Made calendar subscribe button more visible on event pages.
- Show post notices in chat with the current users timezone, not timezone of of the post's local time

### Fixed
- Show new posts immediately in every post list they belong in.
- Clicking on related group goes to that group
- Don't copy invites when duplicating an event
- Event invites dialog appears again

## [7.1.10] - 2026-11-04

### Added
- Profile hover card on person avatars
- Emoji button in text editor toolbar to insert emojis
- Formatting toolbar for comments
- Administrators can convert a chat room into a discussion post from an Advanced menu in space settings, or from Related Groups when chat rooms are blocking a group from becoming a space. The chat-room action is only shown for chat-only spaces, and the room is removed as part of the conversion. The new discussion is dated today.

### Changed
- Make the role/badge emoji box explain itself better
- Add X buttons to clear a start or end time on a post
- Split requests and offers as post type options in custom post stream view filters

### Fixed
- Stop mobile WebView session recovery stalling on Android
- Clicking on group in search results correctly goes to group
- Wrap long unbroken text in post detail and comments

## [7.1.9] - 2026-10-28

### Added
- New group setting to allow any member of a group to invite others to join the group, instead of just stewards being able to invite. This means that any member can see the Invite form and invite by link, email or direct Hylo notification.
- In-app system for managing requets for a Group to be visible in the Hylo Commons group explorer. Replaces a google form and manual system.
- On mobile, long press on reactions to show a drawer with all reactions and who has reacted to the post.

### Changed
- Many changes to how group join links work. They are now called Invite Links and you can have multiple of them. You can also name them and specify that certain ones assign a role to people who join through it. Groups that are restricted and Protected or Hidden also have View Links that allow someone to see the group and request to join, as opposed to an invite link that gives direct access.

### Fixed
- Ensure post filters work in all views
- Align naming of view modes in Custom View creation modal and in the view filters.
- Non event posts that ended now show that correctly.
- Refresh open DM thread and inbox when returning to the app

## [7.1.8] - 2026-10-27

### Added
- Ability to pin spaces to global navigation. This is accomplished from the About page of the space

### Changed
- Use native date/time pickers on touch devices for time pickers
- Improved display of date/time fields for posts on mobile
- Space boundaries appear on top of parent group on map
- Center map on a space or group boundary when it has no location address set
- Switch the Welcome icon from the waving hand to HeartHandshake
- Verify a new account email before it replaces the old one
- Show post times in user's timezone first, then local time zone second

### Fixed
- Show space avatars in the map drawer
- Make sure new posts load as you scroll in map drawer
- Several errors reported to Sentry
- Stop reporting browser failing to hit our backend errors in Sentry
- Removing responsibilities from custom roles
- Allow for posts to link to hylo landing page static pages

## [7.1.7] - 2026-10-20

### Added
- Can add geo boundaries to spaces. Edit geo boundaries in space and group creation and settings.
- Keep formatting in track action text responses

### Changed
- Clicking an active member in group menu goes to memberlist, not to individual profile
- Never show members with blank names
- Show a confirmation toast after saving profile edits
- Sandbox demo: sign-up prompts after changes and after 100 seconds, generic group names, the demo user is now an administrator of Community Hub with working group settings, and all Appearance settings apply live

### Fixed
- Make sure all group avatars are circular
- Map tooltips are over other map features

## [7.1.6] - 2026-10-15

### Added
- Search will now surface groups that match the search terms alongside posts, comments and people.
- Filter to calendar view mode to only show events you RSVPed to, or not.
- Public Profiles: you can turn this on in your profile settings. When set, the user's profile will be visible to everyone on the internet, not just people who are members of Hylo.

### Fixed
- Fix off by 1 error on calendar dates in certain locales

## [7.1.5] - 2026-10-08

### Added
- Allow for a user to make their profile public in their profile settings. When set, the user's profile will be visible to everyone on the internet, not just people who are members of Hylo.

### Fixed
- Post notifications display the post correctly when the group's home view is a page view or welcome page. Open a post in a modal over the home view when that view is a stream, chat or map. When home view is a page, welcome, or other static view then open posts in a standalone post URL.
- Make context menu edit draggable on mobile

## [7.1.4] - 2026-10-01

### Changed
- **Performance improvements:**
- Long cache headers for content hashed build files, so browser caches the files until next deploy
- Load lucide icons dynamically in its own chunk
- Speed up filtering/loading of posts on the front-end

## [7.1.3] - 2026-10-04

### Fixed
- Editing a chat post from the post details doesn't convert it to a discussion
- Don't let people post to a space they have not joined
- Fix occasional stuck on add location during welcome flow on android
- Don't save a post draft until there is title or body content
- Calendar view more flicker on month view

## [7.1.2] - 2026-10-01

### Added
- Add option to show all submissions to members during the submissions phase in funding round settings

### Fixed
- Fix submission posts not getting created correctly when other post types are on in the funding round space
- Fix issue where multi day events would only show last day on the calendar
- Add some top and bottom margin around link preview in the PostCard
- Space location always displays correctly in space settings if set
- Long space URL slugs don't shrink space name field to very small. In space settings modal.

## [7.1.1] - 2026-09-29

### Added
- Add option for unified email digests. When turned on in the user settings, all email digests will be sent as a single email instead of separate emails for each group. Daily digests will be sent together as will weekly digests.

## [7.1.0] - 2026-09-25

### Changed
- Don't enable Create Account button until email field is valid
- The people selector in the invite form allows you to invite anyone that is visible to you on hylo. Before it was only allowing you to invite people you had messaged or interacted with.
- Remove the Farms tab in the Group Explorer for now. It's not being used yet.
- Refine role-gated space invite dialog

### Fixed
- Many security related fixes and updates. Details to come soon.
- Fix display of video embeds in page type views that have little text. Ensure width is wide enough to see the video.
- Fix searching for emojis on mobile

### Cleanup
- Removed the old group Explore landing page. `/groups/:slug/explore` redirects to the group home
- Farm profiles still use the remaining Widget components. The explore-only widgets and the steward visibility editor are gone
- Sandbox track and funding-round display fields now come from the space group, matching the API

## [7.0.8] - 2026-09-23

### Added
- Reactions support to Direct Messages, at last!
- Auto-fill event meeting link from a Zoom/Meet/Jitsi/Microsoft Teams URL in the description

### Changed
- Keep loading member activity at bottom of member profile as you scroll down. Also fix Recent Activity to show correct posts alongside comments as you scroll
- Completed post notices appear grayed out with check mark in Chat
- Don't show search on member profile if looking at own profile. It was conflicting with Edit Profile button
- Only bundle reactions when there are more than 2 types, not when there are 2.
- Move affiliations editing from My Groups to Edit Profile

### Fixed
- Map menus being behind map content
- Wrap comment cards on mobile, so the header doesnt overflow the container. For user profiles and search results.
- Stuck loop when opening a post from a member profile and trying to go back
- Some chat messages were being cut off on the last line
- Don't flash post: undefined when loading post as individual view

## [7.0.7] - 2026-09-20

### Fixed
- Collection and custom views no longer inherit a leftover post-type or "active only" filter from Discussions/Events/etc., which made curated posts look missing ("Nothing here yet") until a refresh or logout
- Only allowing posting of accepted post types in a group
- Display sibling spaces in To field when creating a post in a space
- UI blocked on wide screens
- Link editor in page view type editor
- Post editor readding current path group/space too often and erasing choices in the To field
- Move AAPA to .well-known

## [7.0.6] - 2026-09-13

### Added
- Stewards can now Remove a Member from the profile page of that member in the three-dot menu
- Created at timestamp now visible on join requests

### Changed
- Coordinator system role has been renamed to Administrator
- Tweaked copy of chat activity cards from "Recently In" to "Recent chats in"

### Fixed
- Fix close/back buttons in DMs on mobile

## [7.0.5] - 2026-09-11

### Added
- Site banner setting to show the banner to people who join Hylo while it is published (off by default)
- Support unlisted vimeo videos in posts

### Fixed
- Loading more map data on zoom and pan

## [7.0.4] - 2026-09-10

### Changed
- Unread badge counts for spaces now show the number of unread chats, plus the number of unread typed views inside it.
- Group nav menu badges now appear as long as any view or space has a notification badge in it.
- Toggle welcome page setting on in group settings adds welcome view to the menu if its not there

### Fixed
- Unread badge counts for spaces
- Editing welcome page settings in group settings
- Clicking on post in moderation view now goes to the post

## [7.0.3] - 2026-09-09

### Added
- Space setting to automatically add all current group members, and anyone who joins the group later. People who leave the space are not added again if the setting is turned off and then on.
- Add new "Page" view type for static HTML content

### Changed
- Use query param create=post instead of adding /create/post to any route to open create post modal
- Use better lightbox for image display in chat

### Fixed
- Scrolling to load more (older) notifications
- Display of blocked users list in dark mode
- Display of All Activity and Map views and icons in the sandbox

## [7.0.2] - 2026-09-08

### Added
- Ability to grant access to a paid space to all current members of the parent group
- Can include imageUrls in createPost that get uploaded to AWS and attached to the post (if not already in AWS), for use by APIs and Zapier.

### Fixed
- More Spaces appears in the group menu on first load, using a cached off-menu space count so the spaces list is only fetched when you open that page
- You can click on a steward's pill in the group about page to view their profile
- Stop extra calendar reloads

## [7.0.1] - 2026-09-04

### Fixed
- Added confirmation dialog when canceling out of group or space creation, to make sure entered information is not lost.
- Converting a child group to a space removes it from GlobalNav immediately, including when it was pinned
- Don't allow converting a group to a space if it has spaces of its own
- Make site banner scrollable when long on a small device, and add dismiss button to bottom

## [7.0.0] - 2026-09-03 - Spaces and Views!

### Added
- Groups can now contain **Spaces**, which are fully nested child groups accessible directly from the group menu. Tracks and Funding Rounds are now types of space and can have custom menus. If a space has a single view in it then clicking on it in the group menu directly opens that view. If it has more than one then the group menu is replaced by the space menu, with a header showing the parent group at the top to go back to the parent group.
- Spaces can be Open to all, Request to Invite, Invite Only, only visible to certain roles, or accessible only by paying for access.
- You can convert a regular space to a child group from space settings, and a child group with one parent to a space from Related Groups.
- There's a new More Spaces page for spaces that are not currently in the group's menu. This replaces the previous All Views, Tracks, and Funding Rounds pages. You can also find draft spaces here (not yet visible to group members), and archived spaces that the group is no longer actively using.
- The group and space About page has much more information, with tabs for group details, members, related groups, moderation, and notifications settings. You can also leave the group or space from here. About and Related Groups no longer appears as a menu items.
- If a group or space has pending Join Requests then a menu item appears for group stewards with a badge indicating how many are waiting a response.
- If a group or space has flagged posts waiting a moderation decision then a menu item appears for group stewards with a badge indicating how many are waiting a response.
- If a person is invited to a space but is not a member of the parent group they will first be invited to join the parent group, and once they join they will also be added to the space.
- You can invite Hylo members to a group or space by searching for them by name.
- Space collections: A new type of view that enables steward-curated lists of spaces in the menu. People with Manage Content can add spaces, and drag-reorder spaces in the collection.
- Post Collections are much more flexible and allow for adding/removing posts from the three dot menu on a post, and reordering them by drag and drop from the collection view.
- The Stream view has been renamed All Activity and now contains chat cards that show chat activity that occurred within any given hour. Clicking on it will take you to those chats in the chat room.
- You can now pin posts to any specific view and they will appear at the top of that view. You can pin up to three posts to a view at a time.
- Redesign active members view widget appears in the menu. Active members also shown in the chat room along with who is currently typing.
- Spaces with a location appear on the group map.
- New Skill map on the members directory shows who has what skills in the group.
- Join and activity dates on member cards
- When viewing the member directory in a track type space you can see which members completed or did not yet complete the track.
- When viewing the a Funding round space type member directory you can see and filter by who can vote, who can submit, who cannot submit and who cannot vote.
- New funding round settings to allow people who join during voting to get tokens and vote, to hide or show the budget field, and to show real-time vote totals during the voting phase.
- Draft and archived statuses for all spaces
- Draft funding rounds show a Draft step on Manage Round with Publish Round. After publishing, that step is gone and Round has not begun is current.
- You can now turn off post types when creating/editing a group or space. When off you can no longer post those types of posts in that group or space, and the views associated with those post types are hidden from the menu.
- Begin button on a track welcome page that goes to Actions
- Show funding round details on the Welcome view for the space always. ALso in a tab in the About page for the space.
- Animated Hylo loading screen on boot
- Attachments on direct messages
- Editing direct messages
- Dedicated meeting link field on events
- Support for setting a timezone on posts.
- Public posts include Open Graph and Twitter meta tags for title, body text, and the first attached image
- Guided tours for group creators and new members (menu, stream, chat, map, settings, space creation, post editor, track and funding-round setup). Help menu lists the tour catalog
- New group menu layout style optionsd: Side menu is the current style with the group's menu on the left and the current view content on the right. Card Menu style (also called one-column layout) means you see the group menu taking up the whole screen, with views as cards. Clicking on a view takes you to the content in full width. Then you click the back button in the header to go back to the group's menu. Clicking on a space will take you to the space's menu where you can further drill into a view in the space. A group can set this menu style as its default, which can be overriden by the user in their appearance settings if they want to always use one style or the other.in Edi
- New appearance setting Group Nav Stacking -> Stacking, shows a parent group with all its child groups nested in the global nav menu. Clicking on the parent shows a menu to let you jump directly to a child group.
- New appearance setting Global Navigation -> Topbar shows the global nav menu as tabs at the top of the screen instead of on the left.
- New ability for Hylo stewards to send one-time announcements to all hylo users that appear as a banner at the top of the site.
- Creating an event in a specific calendar context adds the selected date from the calender
- More options to filter/sort members in the memberlist

### Changed
- Group menu rebuilt around views and spaces. A multi-view space drills into its own menu; a single-view space links straight to that view. Views are either in the menu or deleted. Only spaces can live off-menu, in More Spaces
- You can no longer nest menu items inside of containers. Instead you can add text header items or separator items to the menu. This simplifies drag and drop reordering of the menu items.
- Welcome Page is a view. Joining a group or space with a welcome page goes there first, though you can turn this off in the Welcome view settings.
- Chat Rooms no longer show full post cards of non-chat post types. Instead they show a smaller notice. You can also turn off post notices completely in the chat view settings.
- My Home has been tweaked to show All My Groups Activity, Map, and Events at the top of the menu; My Tracks and My Funding Rounds as card grids of spaces you belong to. Announcements has been removed from the menu.
- Post editor "To" field nests spaces under their parent group and filters by accepted post types
- Posts in My, All, and Public streams, and in search results, show which group or space they belong to.
- Clicking a #tag searches by it instead of going to a topic stream
- Paid tracks become paid spaces
- Use the Heart icon for Request posts
- Active members are marked with a green avatar dot (the member-count pill's green dot means more people are online than fit in the strip)
- Help menu includes a tour catalog which you can rerun tours from
- New Group creation flow gives more advanced options for initial setup of your group.
- Post editor link preview is full width and uses the same card colors as the post card
- Long chat posts now show a small Read More link at the bottom to expand the post.
- New unified map drawer shows posts, groups and members intermingled, though you can still filter to show only certain types of content.
- Allow admins to fulfill/unfulfill posts

### Removed
- All Views, Tracks, and Funding Rounds as group pages (those URLs redirect to More Spaces)
- Custom Views, Welcome Page, Tracks, and Topics tabs in Group Settings
- Announcements from the My Home menu (the `/my/announcements` route still works)
- About, Moderation, and Related Groups as separate menu views (they are About page tabs)
- The `#general` topic
- Manage Tracks and Manage Funding Rounds responsibilities (Administration covers management of spaces)
- The ability to customize email invite message, to prevent spam

### Fixed
- @mentions in comments only suggest people in the group
- Creating a post by clicking the map
- Searching in a group no longer shows public posts; comment search results no longer show raw HTML
- When viewing child posts in an activity stream, no longer show peer-group posts.
- Date/time picker stays on screen in Safari at any size
- Nested user settings menu on mobile
- Featured YouTube/Vimeo link previews play as embedded videos again
- Removing a link preview in the editor no longer regenerates it on save.
- Opening a space on a phone starts at the top of the space menu
- Links to a different Hylo environment (e.g. staging.hylo.com while on hylo.com) open in a new tab instead of being rewritten as in-app routes
- After a join request is approved, the group welcome modal no longer re-shows agreements and join questions that were already completed
- Offering descriptions are saved and shown as plain text, so Stripe Checkout no longer displays HTML tags
- en locale split into en-US and en-GB locales to respect date formats
- Removing someone from a group also removes other group related permissions
- All base-map layers now available in dark mode

## [6.5.6] - 2026-08-04

### Changed
- If a role has more than 20 people associated, scroll the list and load more at the bottom

### Fixed
- Allow group settings to scroll once more
- Fix post creation timeouts on production
- 1386 android back button
- Editing date fields on mobile

## [6.5.5] - 2026-07-21

### Added
- Create post dialog can now open when in the messages view
- Made mobile web view auth more robust

### Fixed
- Chat paths more reliably handle query params, avoiding instances of bad chat queries
- Ensure all participants of a message thread can see each other, before their first message
- Avoid double posting from post editor

## [6.5.4] - 2026-07-14

### Changed
- When on a common view like Discussions, Events or Requests and Offers, the post create modal only allows you to create posts of the type(s) displayed in that view

### Fixed
- Fix filtering of post stream by type for views other than the main Stream

## [6.5.3] - 2026-07-02

### Added
- Muting of message threads - they will no longer appear in the messages inbox or send notifications.

### Changed
- Only show mute/unread buttons when hovering over a message row in the messages inbox

### Fixed
- Delete Account functionality
- Prevent accidental double posting
- Text selection on mobile
- Nested comment reply unclickable on android

## [6.5.2] - 2026-06-23

### Fixed
- Ensure users with the appropriate join or invite link can join CLOSED groups

## [6.5.1] - 2026-06-16

### Addded
- Green check box button saves changes when editing a chat or a comment

### Changed
- Improve speed of loading search results.
- Hover menu doesn't appear while editing a chat or a comment
- Disable pull to close post modal on mobile while editing a comment

### Fixed
- Fix occasional mobile app WebView infinite reload loop
- Editing long comments on ipad/mobile. Don't close the keyboard when scrolling inside the comment form.
- ipad UI should look/work better when using the app now
- Scrolling in comment edit box on ipad now works
- When saving a chat edit dont flash briefly back to the old content before updating.

## [6.5.0] - 2026-06-15

### Added
- 'Paid Content' released, integrating with Stripe.
- Groups can now raise funds via their membership, or pay-gate group membership, tracks or group roles.
- Calendar settings are now integrated into navigation, providing better user experience when navigating.
- Search: Better error and no-result user experience.
- Direct Message threads can be marked as read/unread.

### Fixed
- Calendar event creation streamlined.
- Search query streamlined.
- Group menu editing streamlined

## [6.4.11] - 2026-06-11

### Changed
- Many improvements to editing of Group Menu, and All Views in general
- Container type widgets/views show a Container icon
- Tooltips over views that explain what type of widget they are (except for unique ones like About or Tracks right now)
- Show all the views in the All Views while editing, even ones alreadt in the menu, to remove confusion. Except don't show containers that are already in the Group Menu.
- Change Trash icon to X icon to remove widgets from the GroupMenu so as not to confuse with the trash icon that deletes a widget from AllViews
- Allow better event creation when on the calendar view of the stream component
- Post view uses post type and title in the view header
- Show role badges in the Stewards section of the group About page

### Fixed
- Text styling in about page steward list
- Calendar data loading; fix some infinite loading loops

## [6.4.10] - 2026-06-10

### Changed
- In-app notifications for non-chat posts open them over the home view. Instead of as an individual post view.

### Fixed
- Tracking whether group location is set in the Group Setup widget in the group menu
- Make sure post notifications show the post over the correct home view
- Non-chat posts being opened in a group with a chat home view now use /post/:id as a path segment (opens the full post modal overlaid above the chat) rather than ?postId= (which was going to the the inline-chat-message highlight pattern reserved for chat-type posts), so you can see the full post and comments.
- If a non-chat post has no topics on it (which can happen if it was created by Zapier for example) and the home view is a chat room, open the post on its own at the fall through url of /group/:slug/post/:postId, because if we try to open it in the chat based home then the post isn't there and can't be viewed.
- Using a join link when already a member takes you to correct home view
- Make sure new posts created in requests and offers view appear immediately
- Fix issue where after creating a post the saved draft was not removed

## [6.4.9] - 2026-05-27

### Fixed
- Don't show child post label incorrectly on all Stream posts
- Mobile: Notification URLs should always go to the right place

## [6.4.8] - 2026-05-27

### Added
- Add group join date to the member export CSV

### Changed
- Show post type and icon in view header when viewing standalone post route
- Remove X to close button when viewing a standalone Post Detail route

### Fixed
- Mobile: Issue where closing a post open from a chat room would take you to the stream
- Adding a custom view directly to the bottom of the Context Menu
- Toggling of Make Public toggle
- Child post label being on top of post card three dot menu
- Weird reordering of custom views when editing
- Avoid infinity scroll query trigger for calendar view

## [6.4.7] - 2026-05-20

### Added
- Drafts! When creating or editing a post, chat, comment or direct message, we auto save drafts as you go and reload them when you come back to that same page/field. If you try to leave a post while editing it you will be asked if you want to save your draft or discard it. All saved drafts can be found in the new My Home -> My Drafts page.

### Changed
- When viewing a post outisde of a group context, closing it now goes back to last viewed group instead of opening up global nav menu in confusing way.
- Refine what hylo links open in the android app
- If the mobile app receives OIDC urls, redirect them to the browser

### Fixed
- Correctly load data when directly loading the Custom Views setting tab.
- Wrapping of long links in post location field on post cards.
- Display of DMs on iPad
- Direct Messages with long strings overflowing the screen and causing horizontal scrollbars
- Always scroll down to bottom of messages list when focusing on messages box on mobile

## [6.4.6] - 2026-05-07

### Added
- Button on about page to copy a link to jump to the Agreements section of the about page
- More sophisticated Link editing to post editor. Remove link becomes Edit Link. You can edit the text and link URL separately now.

### Changed
- Improve styling of the about page
- About Widget only displays a group's purpose, not its full description in the group menu.
- Change how we wrap text in posts so we now display full links instead of shortening them

### Fixed
- Use custom Action label everywhere in a track
- Make calender picker easier to use on mobile
- Avoid PostEditor autofocus on mobile web
- iPad issues with keyboard covering comment input
- Join questions were not always required when joining a group
- Role badge not saving correctly in group settings
- Make sure links like google.com (without https://) used in posts open correctly. They were opening up as internal Hylo posts

## [6.4.5] - 2026-04-15

### Changed
- Better loading skeletons for non post based views like the map and calendar

### Fixed
- Issue where new posts wouldn't appear on some devices
- Track actions temporarily appearing in chat rooms

## [6.4.4] - 2026-04-14

### Added
- The ability to subscribe to a calendar of all the events you have RSVPed to across Hylo in any calendar app. Access the URL from the All My Groups Events page.
- The ability to subscribe to a calendar of all the events for a Group in any calendar app. Access the URL from the Group's Events page.

### Changed
- Load funding rounds faster
- When loading post editor always show current group and #chatroom even before chat rooms have been loaded
- Attempt to have better error pages when things go wrong

### Fixed
- Scrolling issues in Funding Rounds
- Display of header text of featured groups in Group Explorer
- Hard to read text when viewing group in group explorer in light mode
- UI of funding rounds list on mobile

## [6.4.3] - 2026-04-12

### Added
- Add groupUpdated socket push which reloads the group when its context menu has been updated
- Notice then a new version of Hylo has been deployed, with a button to refresh the page

### Changed
- Tweak scroll to position in chat room to make sure latest post is visible

### Fixed
- Don't jump focus to location input when opening group settings
- Allow for selecting text in chat room posts
- Don't do swipe to close post when dragging to select text on mobile
- Don't open nav menu on mobile when long pressing and dragging to select text
- Make sure we always load new posts when visiting a chat room even when it has cached data
- Try to fix blank screen when loading hylo tab after new deploy
- Groups appearing in public map when allow_in_public is false
- Unecessary calls to update last read post in a chat room after creating a new post

## [6.4.2] - 2026-04-02

### Added
- Skeleton imagery when loading app to make it look better as it loads
- Add Playwright E2E testing and Claude Code workflow for faster and safer agent based development

### Changed
- Initial load time performance improvements

### Fixed
- Issue loading correct data when switching between chat rooms
- Bug when creating a group and choosing chat as the home route it would redirect to /stream instead
- Bug when joining a group it would join then immediately jump to a 404
- Copy confirmation on wrong section in Invite Settings
- Tooltip z-index behind images in posts

## [6.4.1] - 2026-04-02

### Changed
- Performance improvements when loading Hylo
- Loading spinner doesnt jump around so much when loading Hylo
- Apply theme-aware styling to Upcoming Events and Projects cards on user profile

### Fixed
- Fix scrolling search results

## [6.4.0] - 2026-03-11

### Added
- Many improvements to the UI/UX of Hylo in a mobile web browser. This supports our brand new upcoming Hylo mobile app that is fully wrapping the Hylo web app and this has all the features of the web app.
- On mobile you can dismiss a post by pulling it down
- On mobile you can open the nav drawer by swiping in from the left and close it by swiping in from the right

### Changed
- Change copy link action button to edit when hovering over post card in a chat room

### Fixed
- Scrolling of the member list in the map drawer

## [6.3.3] - 2026-02-25

### Change
- Change copy link action button to edit post when hovering over full post card in a chat room

### Fixed
- Issue loading the posts the first time a group is loaded when the home view is set to Stream
- Adding topic filters to custom views
- Show correct roles in user profile memberships list
- Loading of recent activity on user profiles
- Various issues related to scrolling up and loading old DMs in a thread
- Warning when loading comments

## [6.3.2] - 2026-01-27

### Added
- Ability to choose the home view when creating a group, with information about why you might want to choose each view.

### Changed
- Fulfilled posts show a checkmark by the title and are somewhat grayed out to make it more clear that they are fulfilled.
- Improved UI/UX for un/fulfilling request and offer posts. Also improved language around asking people if posts are fulfilled or not.
- Delete associated group menu widgets when deleting a custom view
- Improved resolution of the Hylo favicon

### Fixed
- Accurately track show/hide active posts toggle in various Stream views.
- Immediately hide fulfilled posts from views where we are only showing active posts.

## [6.3.1] - 2026-01-27

### Added
- Translations for 4 new languages: French, German, Hindi, and Portuguese.

### Changed
- All new posts default to being sent to the group's #general chat room, unless it is being created from a different chat room. You can still post to other groups and chat rooms by selecting them in the post editor To field.
- All the current group's chat rooms appear first at the top of the dropdown in the To field, with other groups appearing afterwards still in alphabetical order.

### Fixed
- Ability to click on comment box to move cursor location
- All new posts instantly appear in stream and events calendar again, even ones with topics
- Styling of "people typing" text indicator in DMs and comment form

## [6.3.0] - 2026-01-16

### Added
- New Color Schemes! You can now customize the color scheme of Hylo with 9 options to choose from.
- New settings menu to easily access all your settings from the global nav, including changing your color scheme and language.

### Changed
- Remove Terms and Conditions from My Home menu, since you can find it easily in the ? menu
- Improved styling of List view mode in the Stream
- So many little UI tweaks and improvements

### Fixed
- Show track name correctly when there is no track banner image
- Positioning of Join banner at bottom of both tracks and funding rounds
- Enable scrolling from outside the center column of a track and funding round
- Display of hovered chat posts in funding rounds
- Double create modal in funding rounds

## [6.2.7] - 2026-01-12

### Changed
- Scope @ mentions and # topic selections to current group, or set of groups in the post editor

### Fixed
- Fix About View to go to the right place when clicked on

## [6.2.6] - 2026-01-08

### Added
- Add funding round setting to control whether people can vote on their own submissions. Default it to false
- Add funding round setting to hide final voting results from participants

### Fixed
- Bug where creating a post when outside the chat room would not show you the new post in the chat room because it didn't think there were any new posts to show

## [6.2.5] - 2025-12-31

### Added
- Ability to embed Youtube and Vimeo videos in Funding round and Track descriptions as well as the Welcome page content.
- When using the search functionality it now initially searched only witin the current group. You can then decide whether to search across all your groups.
- MVP of being able to subscribe to a calendar of all the events you have RSVPed to across Hylo in any calendar app. Access the URL for this in the Account settings page.

### Changed
- Better mobile display of events calendar.
- Clicking on a post in search results opens it up in a modal above the search results.
- Make it more clear that you need an explanation when flagging a post. And allow for any explanation of any length to avoid confusion.
- Add scrolling to group settings menu if to long for screen.
- During voting phase of a funding round sort posts differently for each user to remove bias. Randomize, but stay consistent for the user.

### Fixed
- Mobile display of funding rounds.

## [6.2.4] - 2025-12-05

### Changed
- Only show vote results on funding rounds to stewards
- When funding round is complete sort submissions by total votes descending

### Fixed
- Fix display issues of funding round has min of 0 votes

## [6.2.3] - 2025-11-20

### Added
- The map now displays groups using their group avatar image if one exists

### Changed
- During funding round voting phase Submissions tab becomes Vote tab
- Don't show Track and Funding Round in create menu when clicking on the map

### Fixed
- Infinite spinner in chat rooms that have no posts
- Fix height of nav and context menu in Desktop app
- Positioning of layers and create buttons on the map
- Native lands map layer tooltip location

## [6.2.2] - 2025-11-10

### Added
- Ability to fully delete user created group Context Widgets (views)
- Long pressing on an emoji on mobile shows the tooltip of all the people who reacted with that emoji

### Changed
- Update to the latest filestack library
- When uploading multiple images to a post the order of the images matches the order of the files
- Fully remove orange dot from Activity Bell after it is clicked on, even if there are unread notifications

### Fixed
- Fix reordering of image attachments in posts and comments

### Changed

## [6.2.1] - 2025-11-07

### Changed
- Sort funding round submissions by most recent at the top
- Use option-enter to submit comments instead of enter
- Faster loading of chat rooms that have already been loaded
- Activity bell shows blank orange dot insyead of ! which was kind of stressful
- Group icons show blank orange dots for notifications instead of numbers which were not very accurate or helpful
- When Hylo tab becomes visible again check for new notifications

### Fixed
- Creating track actions
- Bug saving a draft of a funding round
- Bug where Stream would get re-added to context menu after being removed when a post is created
- Fix datetime picker from closing when changing anything in funding round editor
- Reset chat room new post count when at the latest post but orange dot still showing new posts
- When a post is deleted decrement the new post count (orange dot) of associated chat rooms that have not seen the post yet
- Comment form doesn't overlap comments above it anymore as it grows
- Fix duplicate post issue that could happen when switching between chat rooms
- Fix bug that was not resetting the new notifications count when you click on the activity bell
- Correctly update orange dot on chat room when new post is received
- Fix/improve UI for creating new messages on web mobile
- Fix bug that would briefly show an orange dot on a DM thread after you posted a new message

## [6.2.0] - 2025-11-04

### Added
- New feature: Funding Rounds! Group stewards can now create funding rounds that allows members to submit project proposals and vote on them to decide how to allocate funding. Funding rounds can be created for any group, and are visible to all members of the group. You can control who can submit proposals and vote by role.
- External links in context menu show icon indicating they go to external webpage

### Changed
- Strip out pasted in images in post editor, because we don't support them yet and they were breaking post saving.

## [6.1.23] - 2025-10-13

### Added
- Saving of posts! You can now save posts in the three dot menu on a post and view them in the My Home -> Saved Posts page

### Changed
- Update to latest version oaf apple-app-site-association format for ios app linking
- Allow for declining group agreements, which leaves the group
- Show spinner on Tracks page while tracks are loading

### Fixed
- Show confirm dialog when editing any field of a proposal, so people will know they are resetting the votes
- Fix height of global nav and context menus in mobile browser. So ? button appears always and Logout button too
- Opening group details of a group you are not a member of from the Group view of another group.

## [6.1.22] - 2025-09-19

### Fixed
- Don't remove chat post from chat room when editing it

## [6.1.21] - 2025-09-18

### Changed
- Allow for clicking on URLs in the post location field. For opening zoom links in events mostly
- Don't show geocoder suggestions when putting a URL in the location field
- Tweak styling of map drawer, to take up less horizontal space

### Fixed
- Android mobile webview: Location input box causing horizontal scroll jump when focused
- Missed a spot where #home should be #general. When joining a new group
- Fix display of post location in map drawer

## [6.1.20] - 2025-09-15

### Fixed
- Scrolling search results to load more
- Viewing public posts that have comment reactions when not logged in
- Importing posts from a CSV file

## [6.1.19] - 2025-09-12

### Fixed
- Don't show create post popup when clicking on public map while not logged in
- Searching members in event invite and attending dialogs. Also improve styling of event invite dialog.
- Display of post datetimepicker in chatroom webview on android
- Display of post people dialog in dark mode - for event attendees and project members
- Adding location to chat post on Android.
- In chat post editor have location results appear above input box so they dont go below the screen.

## [6.1.18] - 2025-09-05

### Added
- Support for peer to peer group relationships. You can invite/add these in the Related Groups tab and they will appear on the Groups view. Each peer relationship can have a description of what the relationship is.
- Tooltips to menu items on context widgets when editing menu.

### Changed
- Allow spaces and other special characterswhen searching in post To field
- Default map base layer is now satellite with streets
- Prevent create post popup from appearing when dragging on the map
- Regularly check if sockets are connected and reconnect if they are not. Should help with old browser tabs no longer updating after a while.

### Fixed
- Accidental creation of empty chats when pressing option-enter after creating a post
- Errors causing incorrect rows to appear while filtering the groups in the post To field
- Fix issue when joining a new group with a welcome page where you would get bounced back to the welcome page when a notification came in.
- Handle long context widget names better. Dont overflow, show ellipsis, make sure action menu still appears.
- Prevent trying to create chat room with > 40 characters in topic which was breaking silently.
- Fix text overflow for proposal status at small widths
- Public map crashing for non logged in users
- Fix display of posts and groups layers of the map at far out zooms

## [6.1.17] - 2025-08-27

### Added
- Explicit consent to platform agreements while signing up

### Changed
- Tweak spacing of comments. Mainly so that when a comment is highlighted it looks better. Also in general make them a little tighter together.

### Fixed
- Display of current day sticky header in chat rooms
- Fix announcements showing public posts that are not in any of your groups

## [6.1.16] - 2025-08-23

### Added
- Allow users to export their profile and content. This actually, truly, completes GDPR support!

### Changed
- Make text bold for current view in group menu

### Fixed
- Display of parent groups in related groups view
- Make sure as you move between chat rooms that new chat posts dont get added to multiple chat rooms at the same time. They should only appear in the current chat room.
- Make sure new chat posts get added optimistically to the chat room even as you navigate around. They were disappearing when you navigated to a new chat room.
- Fix jump to bottom button appearing when at bottom in chat rooms
- Fix bug where you see no posts when viewing a chat room you have not followed
- UI issues in blocked users tab. Show no blocked users instead of empty page for people who have no blocked users. Show loading spinner correctly
- UI of flagged posts in grid views
- Double display of login errors

## [6.1.15] - 2025-08-21

### Changed
- Update chat posts in real time when they are edited in the post editor, or when reactions or comments are added.
- Display group names as you scroll global nav menu on mobile browser.
- Center track title on track home page

### Fixed
- Hover state of global nav menu no longer lingers on mobile browser.
- Correct display of enrolled and completed dates for tracks
- Growing comment box in android app
- Map going below the bottom of the screen on mobile
- Don't double update last read post when creating a new chat
- Make sure New Posts text always appears with new posts line in chat room
- Fix extra scroll bar when a chat room has no posts
- Display of emoji button on comments
- Adding text to flagging of group content dialog

## [6.1.14] - 2025-08-14

### Changed
- Line up emojis and replies with chat post content
- Tweak padding of chat posts
- Use newPostCount to determine how many past and future posts we actually need to load - improving performance.
- When loading chat room the new posts now start at the top of the screen instead of below the bottom of the screen.
- Load less posts at a time as you scroll so that should be faster
- Loading spinner in the middle of the chat room.
- Add "New posts" text to new post line in chat room
- Don't need to load group location when loading posts

### Fixed
- UI fixes to display of post groups in post details. Width not overlapping. Don't show multiple Public groups sometimes. Spacing improved.
- Scroll jumping while scrolling up in chat room
- Emoji picker doesnt jump around when hovering over it for chat post
- Clicking to right of emoji or replies row opens post as expected.
- Button to jump to latest post in chat room actually does so when there are lots of new posts
- Small spacing fix of post datetimes in post details header, don't overlap post content
- Focusing on the chat box in chat room doesn't do a big scroll jump and add a bunch of extra whitespace below it in safari on ios. This does require a change where trying to scroll while the chat box will now remove focus from it.

## [6.1.13] - 2025-08-08

### Changed
- Performance improvements
- Remove focus from post editor when scrolling on a mobile device. This may fix issue of extra whitespace below chat box in safari on ios.

### Fixed
- Make sure comment notifications link to the right group
- Copying post link from a post page
- Don't change desktop app title on new notification
- Display of Track action completion responses
- Display of enrolled members of a track
- Scroll events in notifications dropdown when a post dialog is open
- Inviting people to events from an open post details dialog

## [6.1.12] - 2025-07-31

### Aded
- Tweaks to get notifications working for the desktop app

## [6.1.11] - 2025-07-25

### Added
- Completed GDPR support! You can now fully opt out of non-essentia cookies (which are Mixpanel for analytics and Intercom for support), and this is now tracked and stored on your device and in the database. You can update your GDPR settings in the Account Settings page.

### Changed
- Only fetch all your group's chat rooms when opening up post editor for a a non chat post This will remove a ton of extra database queries from loading chat rooms.

### Fixed
- Issue where new group members couldn't navigate away from welcome page to the #general chat room

## [6.1.10] - 2025-07-15

### Added
- Add ability to pin groups to the top of the global nav. Pinned groups can be reordered by dragging and dropping.

## [6.1.9] - 2025-07-08

### Changed
- Removed some data loading on initial group load, to improve performance

### Fixed
- Content flagging/moderation in dark mode

## [6.1.8] - 2025-07-05

### Fixed
- Inability to scroll post editor when creating a post from the chat box when the post gets too tall for the screen.
- Joining groups from the group card in the group explorer

## [6.1.7] - 2025-07-04

### Changed
- Can now interact with the nav menus while a post is open
- Added a nicer UI when a group has no posts

### Fixed
- Viewing action completion responses for a long action that requires scrolling down
- Stacking of event RSVP dropdown
- Project post UI in dark mode

## [6.1.6] - 2025-07-02

### Changed
- Group Welcome Page is now centered and has a max width

### Fixed
- Filtering by topics in map drawer
- Map drawer styling in dark mode
- #topic links in Group Welcome Page
- Setting up prerequisite groups that must be joined before your group can be joined
- Fix flash of [Object] in page titles
- Remove action as a post type option for custom views
- Remove extra weird star on proposal options
- Topic selector text color in dark mode
- OAuth login and consent flow
- Ability to view posts at URL of /post/:postId when logged in
- Bug when viewing track action of Select One type
- Text color of featured groups in group explorer
- Scrolling of long public posts when not logged in

## [6.1.5] - 2025-07-01

### Changed
- Many improvements to UI/UX of the Group Explorer. Added featured groups to the top of it.
- Many improvements to styling of the My Home pages, including My Groups, My Invites, Account and more
- Many improvements to UI/UX when using Hylo in a mobile browser
- Many improvements to styling of welcome modals
- Topics load much faster when typing a # in the post editor

### Fixed
- Display of login/signup flow in dark mode
- Display of dropdowns at the top of the stream

## [6.1.4] - 2025-06-25

### Fixed
- Editing posts that have link previews
- Once again can close map drawer on mobile browser
- Many other issues when using Hylo in mobile browser
- Missing translations

## [6.1.3] - 2025-06-16

### Added
- Display join question answers in the member directory, when toggled on

### Changed
- Re-add timezone display to datetimes throughout the app

### Fixed
- Issue where people would be asked to answer join questions after joining even if they already had
- Issue where the chat room wouldn't scroll down to show new posts created by the current user when created through the plus button
- Width of multiple image attachments in safari
- Correctly navigate to first message when going to /messages

## [6.1.2] - 2025-06-12

### Changed
- Faster closing of post modal after creating a non chat post

### Fixed
- Immediate editing of a new chat post no longer removes that post
- Fix location of post dialog in stream when scrolled down.
- Add missing translations for proposal posts

## [6.1.1] - 2025-06-11

### Added
- Missing translation for unpublished tracks

### Changed
- Remove the new Hylo alert that was shown to users who signed up before the redesign

### Fixed
- Display of send announcement modal
- Display of disabled post button in post editor

## [6.1.0] - 2025-06-10

### Added
- __Tracks!__ Tracks are a way to offer a series of actions/modules/lessons to a group. They can be used for courses, workshops, or any other kind of learning experience, as well as for certain kinds of projects or any other kind of sequential group activity offered to members. Tracks are made of actions, which can have different types of completion requirements, like a text response, an uploaded file, or choosing from a list of options.

## [6.0.8] - 2025-06-05

### Added
- Information about and a link to the form for applying for a group to join The Commons, in the Privacy & Access group settings page.
- Tweaked language when toggling a post to Public in the post editor that says whether the post will display in The Commons or not based on whether any of the selected groups have been allow in The Commons.

### Changed
- More quickly clear the chat box for the next post after creating a post
- Improvements to spacing of post editor fields

### Fixed
- Make sure link preview clears from chat box after creating a post

## [6.0.7] - 2025-05-25

### Fixed
- Blank screen when some users sign up and join a group
- Extraneous borders around some dropdowns
- Invisible text in custom views and roles settings in dark mode

## [6.0.6] - 2025-05-05

### Changed
- Switch back from "home" as the name of the default chat room for groups to "general". To reduce confusion between home chat and the hpme view for your group
- Use the # icon for chat rooms instead of a message bubble icon

### Fixed
- Ensure that chat rooms for groups are always displaying in the To field in the post editor so you can easily send a post to a specific chat room / topic.

## [6.0.5] - 2025-04-30

### Changed
- Better UX on groups page when a group has no related groups

### Fixed
- Issue preventing clicking on links in post details and comments
- Emoji reactions are now displayed correctly in the post list
- Display of pending invite timing
- Issue where clicking stream view child post toggle would go to last view you were on
- Fix display of lists in comments
- Fix bold text color in comments
- Fix dropdowns in custom views settings and everywhere. And remove the unecessary x that appears when they are open
- Editing posts from custom views

## [6.0.4] - 2025-04-21

### Fixed
- New posts immediately appear at the top of the Stream and Events views after being created again.
- Display of flagging post dialog in dark mode
- Display of quoted text in posts in dark mode
- Setting proposal summary once voting is completed

## [6.0.3] - 2025-04-08

### Fixed
- Duplicate votes on proposals
- Votes now appear immediately when cast on a proposal in a chat room

## [6.0.2] - 2025-04-02

### Added
- Allow in-app notifications to be cmd/ctrl clicked

### Changed
- Many tweaks and improvements to the post editor
- Improved the UI of the Roles and Responsibilites group settings page
- Fixed and simplified styling of heading tags in global styles
- Improved padding of chat room and chat posts

### Fixed
- Added the correct color to the heading tags in hyloeditor
- Flagging of public content
- Remove file attachments from post editor after creating a post
- Fix display of badge names and resonsibilities in member directory
- If there is already a valid linkPreview, dont flicker the loading spinner for previews
- Fix display of posts in map drawer
- Once again reload them after map filters change (like post types)
- Fix zoom level when jumping to a location on the map

## [6.0.0] - 2025-03-14

Major Hylo redesign! After 6 months of work, we've redesigned the entire app more reliable, more functional,and easier to use.
There are many improvements across the board. You can see the summary of the big changes here: [https://hylozoic.gitbook.io/hylo/product/hylo-redesign-product-updates](https://hylozoic.gitbook.io/hylo/product/hylo-redesign-product-updates)

### Added
- A new look for Hylo! The Hylo interface colors are now warmer and lots of details have been updated and refined. There is also now ~dark mode~ in addition to light mode. For now, these will correspond to your device's settings (you will see the light or dark version according to your device preferences).
- New chat-centered focus that puts conversations at the heart of collaboration, making it easier to communicate and coordinate with your community in real-time. Every group now defaults to its home page being a #home chat room.
- New global navigation menus always visible on the left to easily jump between groups, your personal My space, your Messages, and the public Commons. You will also find your notifications here, and buttons to create a post and to get support.
- New customizable Group Menu that contains links to all the important views in your group. This menu can be fully edited by group stewards. The home view can be changed to any existing view. The views can be rearranged and hidden, and any existing view, member or post can be added to the menu. You can also group views into container widgets in the menu with a header. The menu also automatically updates as your group grows. Initially it starts with just the #home chat room. As posts are added new views are automatically added to the menu for the post types that are used.
- New Requests & Offers view, Resources view, and Discussions view, for these post types.
- Calendar view mode! The Events view will use this by default, and you can switch any other view to use the calendar interface.
- New notification when a member joins your group which includes answers to any join questions that were set.
- New welcome email for all new Hylo users
- Easily invite new members or copy an invite link from the Add Members link in the group Context Menu.
- New Welcome Page that be setup as the landing page for new members first joining your group. This is configured in the group settings.
- Upcoming events are now displayed with an Upcoming tag
- New toggle to show or hide "active" posts in the stream. For example this can hide completed asks and offers.
- New Link button in the post editor to add a link to the post.
- Ability to create full posts from the chat box in chat room
- New URL field for groups to link to the group's website.
- Support for publishing Murmurations profiles for public groups

### Changed
- New layout which removes the right side bar
- We updated all notifications and email messages to improve the content and make them look much nicer
- We have made significant backend updates to improve performance, speed, and reliability across the web and mobile apps.
- The experience of adding topics to posts has changed. We no longer have a separate section dedicated to it. When you are deciding where to send your post to you will see all the chat room topics as options in the “To” field. This adds that topic to the post and makes it easy to send your post to multiple chat rooms, in multiple groups. You can still use any other topic you want in a post, by typing the # symbol followed by the keyword.
- Hylo will no longer create a chat channel for every Topic. Chat rooms are now created manually by a group steward. Chat rooms are still connected to a topic and any posts that use that topic in that group will appear in the chat room if it exists.
- When joining a new group, by default you will get a notification for each chat in the home chat room. For chats in other topics you only get notified if mentioned in them. To control your notifications, click the bell icon at the top of the chatroom to adjust settings.
- Hylo still has a separate user setting for each group about whether to get a notification for every non-chat post in the group. This is on by default. When turned off, then the user only gets notifications for posts in chat rooms to which they have subscribed. If a member participates in a chat for the first time, we consider that “subscribing” to the chat/topic and we turn on notifications for them for every post in that channel. Afterwards, this setting can be manually changed per chat room to mute/unsubscribe from the channel, or re-subscribe to it.
- Redesigned & Improved Email Digest:  The email digest will be streamlined to remove top links and highlight more useful information. The number of new posts in each chat room. New comments on posts in the group. New reminders, such as: Upcoming events in the next week, proposals closing this week, requests or offers that are closing this week, and highlighting currently open requests and offers. The digest will no longer show you chats and posts you created, and will also filter out chats you have already seen.
- Access Group Settings by clicking the gear icon in the group header.
- The hylo tour has been removed for now.
- Pinning posts to the stream has been removed for now. You can pin posts to the group menu instead.
- New group creation flow.
- Moderation actions has been moved to its own view. THe decisions view is now called Proposals and only shows proposals.
- Moved most of our icons to use the Lucide icons library.
- Support longer filenames for attachments
- Removed the Explore page
- The Public space is now called The Commons.
- Improved Datetime picker for posts
- Setting a start time for an event automatically adds a default end time an hour later
- Start using Tailwind CSS for styling
- Start using Shadcn UI components throughout the app
- Update to React 18
- Pressing enter in a chat box creates a newline, press option/alt-enter to send the chat or post
- Chat post email notifications are sent in a digest every 10 minutes instead of instantly for every post

### Fixed
- When clicking on a notification for a chat, scroll to that post in the chat room
- Fix receiving real time posts after switching chat rooms

## [5.11.4] - 2024-01-14

### Fixed

- Bug causing blank posts. It would happen which clicking on a notification about a comment on a post, then closing the post. This wouldn't clear out the /comments part of the URL. So then clicking on the next post would create a weird URL with /comments stuck in the middle

## [5.11.3] - 2024-01-12

### Fixed
- Clicking on a mention or topic in a post
- Tooltips on proposal votes
- Remove random 0 at the bottom of proposal options
- Flagging of public posts

## [5.11.2] - 2024-01-06

### Fixed
- Commenting on a comment in the mobile app

## [5.11.1] - 2024-01-03

### Fixed
- Viewing public group explorer when not logged in

## [5.11.0] - 2024-12-17

### Changed
- Improved peformance and reliability of Chat Rooms. It more accurately tracks the last post you read, and scrolls to it when you come back. New posts appear more quickly. There should be less bugs.
- Improve our @mentions significantly: Works with spaces in names! Loads more people as you scroll down! Slightly improves search results coming from the backend.
- Improved blurring of flagged posts in various views, and include images in the blurring
- Use satellite with streets map view for group boundary map
- Avoid rendering proposal options in the map drawer
- Now developing and deploying from a new hylo monorepo!

### Fixed
- Fix bug where people are asked to answer join questions even after having answered them when requesting to join
- Fix bug where reactions view on user profile was not working
- Moderation action notifications are working now
- Fix incorrect child post indicator in public events stream
- Fix adding default topics to a group

## [5.10.0] - 2024-10-02

### Added
- Community Moderation version 1: When flagging an innapropriate post or comment, you are now required to say why you flagged it, and connect it with one or more group or platfom agreements that it violates. Moderated posts are blurred out in the stream. Moderators are notified and can decide whether to clear the flag or delete the post, or leave it blurred. Moderation decisions are logged under Decisions -> Moderation.

### Fixed
- Blank screen when viewing the RSVPs to an event

## [5.9.2] - 2024-09-19

### Added
- Display a message when a post or comment has been edited that includes the time of the edit
- Mousing over a post created or edited timestamp shows you the exact time the post was created or edited

### Changed
- Events show the summary of the event in the card, like other posts
- prevent ImageCarousel opening from PostCard view

### Fixed
- Squished avatars in @ mention list
- Move image carousel prev arrow into visible area

## [5.9.1] - 2024-07-31

### Fixed
- Bug that prevented editing chat posts
- Invalid post warning when changing post types
- Sometimes after requesting to join a group and being accepted in you would have to answer the join questions a second time
- Bug when clicking on a post from a notification
- Bug that prevented viewing public group landing page

## [5.9.0] - 2024-07-23

### Added
- __More powerful Roles & Responsibilities__: Groups can now have roles that have specific responsibilities, and members can have multiple roles in a group. Roles can be assigned to members by group Coordinators (described below). There are 4 built in System responsibilities: Administration (super admin that can do everything and change all group settings), Manage Content (can remove posts from the group, and edit the Explore page), Remove Members (boot members from the group), and Add Members (full access to the invite and join request functionality for the group).  There are also 3 built in Common Roles that all groups have: Coordinators have full Administration powers, Moderators can Manage Content and Remove Members, and Hosts can Add Members. Groups can also add custom roles with custom responsibilities defined by the group, or custom roles that include the system responsibilities.

## [5.8.0] - 2024-07-03

### Added
- New post type: Proposals! Proposals are an easy, flexible way to suggest a change or idea to a group, ask for advice, run a poll, or make any kind of group decision. Proposals can be created by anyone in the group, in the same way as other posts, and can be edited and deleted by the creator. Proposals can be voted on by group members, and everyone can see who has voted and how they voted (except on anonymous proposals). The creator can also close the proposal, which will prevent any more votes from being cast, and share the outcome. There are different proposal templates built in for decision processes like Consent, Consensus, Polls, etc. but you can also customize them fully.

## [5.7.6] - 2024-06-04

### Added
- Post images now open in a carousel, instead of in a separate window

## [5.7.5] - 2024-03-18

### Fixed
- Hard to read bold text on Safari
- A potential crash when posting a chat in topic based chat room

## [5.7.4] - 2024-03-16

### Added
- New post menu item to duplicate a post

### Changed
- Improved error messages in post editor

### Fixed
- Deleting images from a post

## [5.7.3] - 2024-03-04

### Added
- Notifications displayed on desktop when Hylo is run through the new Electron based Desktop app! Only tested on a mac so far. Dock badge count also updated as notifications come in or are read.

## [5.7.2] - 2024-02-20

### Added
- New setting to receive a notification for every post in your groups. This is set to only receive "important" post notifications by default, which includes Announcement posts, and posts you are mentioned in. You can change the setting to All posts or None in the Notifications settings page. Also improved the text of various notifications.
- Internationalization/language support of the Signup/Login page

## [5.7.1] - 2024-02-14

### Changed
- Maximum post title length increased from 50 characters to 80 characters

### Fixed
- Stuck on Jump In modal when trying to join a group that doesn't have join questions set

## [5.7.0] - 2024-02-05

### Added
- Group Agreements: Groups can now have agreements that members must agree to when joining the group. Each agreement has a title and description, and newly joining members must agree to them before they are let in. If agreements change then the member will be asked to agree to the newly changed agreeements.
- You can now require Join Questions for Groups that are set to Accessibility = Closed or Open, no longer just for Restricted groups. Join questions are asked after someone joins the group and before they are let in.
- About Us panel now accessible on every view of the group, not just the Explore page

### Changed
- When inviting someone to a group that has Join Questions new members are now asked to answer the join questions before being let in to the group even when invited by join link or email address.

## [5.6.2] - 2023-11-27

### Added
- New support menu which opens Intercom for Feedback & Support, links to our user guide, and has other support related links.

### Changed
- Set max file/image attachment size to 50 MB and enforce limit in file picker and tell user about the limit there too
- Move locale menu into the use menu under the user avatar.
- Removed Facebook login

### Fixed
- Greencheck script tag

## [5.6.1] - 2023-11-11

### Added
- Instructional tooltips in several places explaining things like why you can't create a post if you havent filled out the title or added a group.
- Script tag when logged in to Hylo that can be used to add your profile to Greencheck via their bookmarklet.
- You can now format and add links to your user profile bio using Markdown!

### Changed
- Notifications for new chats take you to the chat room on mobile, scrolled to that post, instead of opening the post itself.
- The placeholder text for the title field when creating a post is now "Add a title". Also changed the text at the top of the stream in the create post box from "What's on your Mind?"" to "click here to start a post".
- Optimization: When loading post topics don't load topic.postsTotal and followersTotal. This will speed up loading of posts in chat rooms, and across the app.

### Fixed
- Positioning of Groups input in the create post modal when no groups are selected.
- Don't show blank box on group details if purpose and description both empty.

## [5.6.0] - 2023-09-23

### Added
- A purpose field to Groups. This is a free form text field that can be used to describe the group's purpose, mission, vision, etc.

## [5.5.6] - 2023-09-19

### Added
- Ability to change notification settings and unsubscribe from all notifications from links in emails that still work even when not logged in.

## [5.5.5] - 2023-08-09

### Added
- MVP of timezone support for posts, for now just always use the current user's timezone when creating a post

### Fixed
- Crashing error (blank screen) after using the person suggestion autocomplete feature and then changing views
- Crashing error when loading projects page
- Crash when changing post type in post creation model when a non-english language is selected

## [5.5.4] - 2023-06-15

### Fixed
- Editing a post was causing a blank screen

## [5.5.3] - 2023-05-27

### Fixed
- Mispelling of Discussion in create modal
- Fix display of member posts on user profile
- Group Details page:
  - Always show privacy settings in main body, instead of ugly, random text describing accessibility setting
  - Hide Posts and members in body for now since we never show anything there
  - Move member count to header
  - Add header text asking people to answer join questions
- Fix closing about info pane from Explore page

## [5.5.2] - 2023-05-27

### Fixed
- Don't lose map filter when closing a post in the map drawer
- Fix display of map when not logged in and hideNav is on

## [5.5.1] - 2023-05-18

### Fixed
- Correct routing for public posts when viewing while not logged in. All post URLs will now redirect to https://hylo.com/post/:postId
- Remove all ways one could try to interact with a public post when not logged in
- Fix close button when viewing a post at https://hylo.com/post/:postId
- Fix viewing member profile of currently logged in user outside of a group context, i.e. at url https://hylo.com/members/:id

## [5.5.0] - 2023-05-12

### Added
- Beta of Internationalization support! First pass of translation into Spanish. Users can select their language using a new menu item, and that will be saved for the future.

### Fixed
- Fix close button when viewing posts or groups when not logged in and looking at the public map or group explorer

## [5.4.2] - 2023-05-04

### Added
- Show badges next to moderators in group sidebar
- Send button to all comment forms

### Changed
- Tweaked styling of group cards so they are not too big and show first two lines of description

## [5.4.1] - 2023-04-13

### Fixed
- Duplicate topics appearing in topic selector.
- Order of topics in topic selector now correctly showing more popular ones at the top
- Get Hylo working in iframes in Safari (requires using Storage Access API)

## [5.4.0] - 2023-03-15

### Added
- New group Roles and Badges! Admins can add roles/badges which are an emoji and a name, and then attach them to group members. These appear next to the member's name everywhere in the group.

### Changed
- Stop showing group topic pills in group explorer for now
- Hide childPost toggle when appropriate, in mapExplorer

### Fixed
- Posts with images have link to the first image covering the whole post, so you can't click on links in the post
- When not logged in and viewing a /groups/* page either show the public groups page for public groups, or redirect to login, instead of redirecting to the public map
- When redirecting to /login for non public group or post make sure to include correct returnToUrl

## [5.3.5] - 2023-03-04

### Added
- New product categories for farms: grains, other_row_crops

### Changed
- Small styling tweaks to notifications, selected comments, and post details

## [5.3.4] - 2023-02-15

### Added
- New Mixpanel events to track full Signup funnel, Event RSVPs and Post opens
- Track the group(s) associated with every user and every event in Mixpanel. This paves the way for group admins to have access to group analytics through Mixpanel

## [5.3.3] - 2023-02-14

### Fixed
- Double chat creation when enter is hit twice quickly
- Editing a chat post would cause it to disappear

## [5.3.2] - 2023-02-08

### Changed
- Allow for Skills & Interests with spaces and up to 30 characters

### Fixed
- Bug viewing direct messages when there's one from a deleted user
- Don't show location twice on event cards

## [5.3.1] - 2023-02-03

### Changed
- More improvements to <title> tags for various pages in Hylo
- Post cards appear with a max width in chat rooms so they dont take up the whole screen

## [5.3.0] - 2023-01-30

### Added
- Support for oAuth Authorization Code flow!
 - Skip login screen for already logged in users, but still get new auth code from the server.
 - If prompt = consent always show the Consent screen even when already have given consent previously.
 - Display previous auth message if person has previously authed with Hylo
 - Display when an app is asking for offline_access

## [5.2.0] - 2023-01-20

### Added
- My Home context with 4 new views: __My Posts__ to see all posts you created, __Interactions__ to see all posts you have commented on or reacted to, __Mentions__ to see all posts you have been mentioned in, and __Announcements__ to see all announcements made in all groups you are a member of.
- A toggle to turn on or off the aggregated display of posts from child groups, that you are a member of, in the stream of the parent group
- Visual display to indicate which posts appearing in the stream are being aggregated from child groups (that you are a member of)
- Link to our Open Collective called Contribute to Hylo added to top nav menu

### Changed
- Mentions of the current logged in user now display as a different (yellow/orange) color than other mentions
- Update farm product categories ontology list to include "Other"
- Improved styling and user experience for notifications settings page

### Fixed
- Display of public map for non logged in users
- As a non-logged in person, navigating to a link for a public post that includes the group context now correctly displays the post

## [5.1.2] - 2022-12-29

### Changed
- Prevent changing user name to blank in the user settings

### Fixed
- Infinite attempts to load more comments when viewing a post
- Inability to scroll down in navigation drawer when a post is open

## [5.1.1]

### Added
- First pass at more descriptive meta tags for various Hylo pages. New page titles will appear in browser tabs, search engines and link previews in other platforms.

### Changed
- Clicking on a "new post in #topic" notification takes you to the topic room
- Don't allow for showing chat posts in custom views

### Fixed
- Minor fixes to comment interface
- Don't show Chat as a post type option in create post modal
- Don't add new chat posts to the Stream

## [5.1.0]

### Added
- Topic streams are now Slack like chat rooms! You can do quick posts without a title, and scrolling happens from the bottom up, and it tracks the last post you read and takes you to that location when you come back.
- Emoji reactions on comments
- Clicking on a comment notification takes you to that comment in the post and highlights it
- Public group pages can now be viewed by non-logged-in users

### Changed
- Emoji reactions replace votes on posts
- Show custom create post prompt when filtering stream by Resource

## [5.0.6]

### Changed
- Adds Android AppLinking config file to `public/.well-known/assetlinks.json`
- Updated favicon

## [5.0.5] - 2022-11-23

### Fixed
- Newly created posts appear immediately in stream, as well as projects view and upcoming events view if appropriate
- Show post details when opening one from a topic stream in the /all context
- Make sure collection posts appear in Custom View settings

## [5.0.4] - 2022-11-23

### Fixed
- `CommentEditor` in HyloApp not expanding height after selecting Mention or Topic (HyloReactNative #614)

## [5.0.3] - 2022-11-16

### Added
- `groupDescription` is now "autolinked" making external links added in the markdown clickable, including proper handling of Hylo links, mention, and topic links (via application of `ClickCatcher`)
- Terms and Privacy Policy links added to Signup page

### Fixed
- Styling of `groupDescription` to eliminate extra vertical space between paragraphs
- Back button behavior in the case of `LandingPage` > "About Us"
- Unexpected underline appearing in some links in mobile
- Sticking hover state color on MapExplorer buttons in mobile

### Changed
- Added default of `all` to `groupSlug` prop of `ClickCatcher`, doesn't change current behavior
- Removes now unused `navigation#removeGroupFromUrl`

## [5.0.2] - 2022-10-27

### Changed
- Navigating from one group to another no longer stays on the same view you were looking at (explore, map, member directory...) it instead always goes to the new group's home page which is the Stream. This is a response to feedback from many folks that it was confusing to change groups and stay on the same view.

### Fixed
- Bold text in a post now actually looks bold
- We now currectly show the current context in the navigation drawer

## [5.0.1] - 2022-10-24

### Fixed
- Update `hylo-shared` to fix bug in Mention HTML generation

## [5.0.0] - 2022-10-24

### Added
- "Featured" feature such that link previews which are a video can optionally (by default) be presented atop a Post as a embedded playable video
- `HyloEditorMobile`, a WebView-targetted version of `HyloEditor` now used in the Post and Comment editors in HyloApp
- Refactors `TopicSelector` to be less confusing and ready to support filtering across multiple `groupsIds`
- `react-icons` allowing ad hoc use of common open source icon packs (using some FontAwesome icons for editor, etc)
- `*.css` files now recognized by WebPack and processed through CSSLoader, but not the SASS or PostCSS loaders
- Minimal TypeScript support (WIP)
- Post "Collections" to enable CustomViews that are curated sets of posts. Admins can add Collection CustomViews in the new Custom Views section of the Group Settings. Collections can be set to be "manually" sorted and then posts can be reordered by drag and drop.
- CustomViews of type 'post stream' can now specify a default view mode and sort but these can be changed by the user when looking at the Custom View.
- Add post stream search/filter feature. Click on the magnifying glass to enter a search term and filter any view of posts by that text.
- Add 'Abusive' as reason to flag a post

### Changed
- `HyloEditor` moves to being TipTap-based from draft-js and adds full-suite of rich text editing features
- Improves general Link Preview retrieval and display
- Link/`a` navigation handling within content is now now more consistent throughout
- Consolidates and normalizes ad hoc HTML parsing and presentation of `Post#details` and `Comment#details` (etc) and moves to backend
- Uses `HyloHTML` wrapper component for all cases where `dangerouslySetInnerHTML` was used previously
- BrowserList config changes to "default" (ref. https://github.com/Hylozoic/hylo-evo/pull/1258/files#r991717480)
- Patch and minor npm module dependency updates
- Topics stream and Projects view all use the same Stream component so they now have full Stream controls like sort and view mode
- Updated react-dnd to latest version and update AttachmentManager to use latest react-dnd.

### Fixed
- Fix display of group search menu so it isn't half covered
- Clicking on # people commented in post card opens the post details
- Fix error message when trying to create an invalid Affiliation

## [4.1.2] - 2022-09-15

### Fixed
- Bug that prevented editing a Project with an empty donation link or project management link
- Styling of donation and project management links for unknown websites
- Viewing of /post/:id URLs while logged in

## [4.1.1] - 2022-09-07

### Fixed
- Breakage when a farm has an unknown certification, instead just display it as its user entered data
- Styling of comments in activity section of user profile
- Remove group to group join request upon accepting it

## [4.1.0] - 2022-08-19

### Added
- Add Custom Views to the navigation bar for groups. These can either be a link to an external URL or a filtered view of posts in the group.
- Add a Project Management Link and Donations Link to Projects which display uniquely on Project posts. These use custom icons for certain websites like Trello, Asana, GitHub, PayPal, Open Collective and more.
- You can now view public posts even if not logged in to Hylo.
- Small and large Grid views for the Stream.
- Link to resend verification code on the verify email interface in case the first one did't come through or expired.
- New item in post menu to copy the post's current URL to the clipboard.

### Changed
- Many style improvements to posts to make them easier to read and interact with. Reorganized various information to make it easier to find
- Cleaned up style of search page
- Change the icon for the button to message someone from their profile to match the chat icon used elsewhere in the app
- Better handling of broken invite links for logged in users
- Increased visibility, readability, content density throughout the app
- Left navigation menu scroll behavior change, now the whole menu scrolls instead of just the topics
- Updated post cards to have better visual hierarchy, and to make it easier to see the content. Reorganized the header and footer.
- Updated the members page styles to bring it in line with other new styles, including updating the search input and giving the cards a shadow.

### Fixed
- Bug that could unset a location or group area polygon when saving group settings
- Setting of prerequisite groups
- Editing of welcome message on Explore view.

## [4.0.3] - 2022-07-05

### Added
- Ability to draw a region/area for a group to define its boundary. This region will display on the map when inside a group (not the publc map).
- Extended Collaboration options for farm groups

## [4.0.2] - 2022-06-11

### Added
- Hylo App WebView events/interface to `GroupDetail` and related components

### Changed
- Behaviour of "Opportunies to Connect" on Group Detail to create a New Message via Moderator personIds

## [4.0.1] - 2022-06-08

### Changed
- Mixpanel instance is moved out of Redux and Mixpanel identification is move into a `useEffect` on `AuthLayoutRouter`
- Hide showMore if not needed for farm details
- Redirect /public/groups to login screen

### Fixed
- Fixes: hylo.com takes users to static landing page, even if they are logged #1207
- Border radius on post type button on post editor

## [4.0.0] - 2022-05-24

### Added
- Our first custom group type - Farms! Right now farms can only be created through our API integration with OpenTEAM, by onboarding a farm through a SurveyStack survey using the Common Onboarding question set developed in relationship with OpenTEAM.
-- Display unique farm data from these common onboarding questions in a farm group's About/Details page
-- Add farm specific searching and filtering to the Group Explorer
- Add a widget for messaging all the moderators of a group you are not a member of so you can reach out about collaborating with that group. This also pre-fills a message based on the type of collaboration the person is looking for.
- Add a widget to display a group's location and posts on a map on the group details page
- UI supporting the oAuth 2.0 flow for Sign in With Hylo functionality
- Group setting to hide the custom "extension" data for custom group types like farm from the public.
- Ability to change the base layer of the map to several options including satellite and street view. This selection will be remembered across page loads.
- Ability to display indigenous territories as a layer on the map using data from native-land.ca
- New group setting to obfuscate a group's location on the map. Options are precise (show exact location), near (show location offset by a slight amount and display a location string that only shows city, region & country) or region (don't show a location on the map at all, and the location string shows only city, region & country). Group moderators always see the precise location and location display string.
- Add a group setting for an About Video which if it is a YouTube or Vimeo link displays the video embed above the group description in the about/details page/panel
- New group settings to change the word (and plural word) used to describe a Moderator within the group.
- New group setting to change the word used to describe the group type in the app. This cannot actually be set manually yet, only via the API.
- Added top level menu items to navigation drawer for Public Groups (Group Explorer) and Public Map and changed Public Groups & Posts to be Public Stream
- Click to create post from map now works in Mobile app

## Changed
- All Privacy & Access related group settings moved into their own Settings tab.
- Clicking add item to map a second time deactivates the add mode.

## Fixed
- Show all child groups when looking at the map within a group

## [3.6.0] - 2022-04-28

### Changed
- Major refactor of authorized vs non-authorized routing, see `RootRouter`, `AuthLayoutRouter`, and `NonAuthLayoutRouter`
- React Testing Library (RTL) setup simplified and notated

### Added
- Changes to authorization and authentication flow to accomodate related API changes
- Adds new RTL-based tests for new and existing components
- You can now click on the map to create posts at that location. Either click and hold for a couple seconds, or click the (+) button and then click on the map to add a post at that lat,lng on the map.
- Discussion posts now can have a location and appear on the map

### Fixed
- Date/time selector in posts always visible, never disappears below the screen

## [3.5.2] - 2022-03-28

### Fixed
- Display of member counts on groups in the create post modal
- Correctly display notification settings for new groups that have just been created

### Changed
- Update License to be GNU AGPLv3
- Sort groups alphabetically on notifications settings page

## [3.5.1] - 2022-03-15

### Fixed
- Can once again select suggested skills when joining a group that has that feature turned on

## [3.5.0] - 2022-03-08

### Added
- Bold and Italic inline formatting pop-up to Post Editor
- Make PostEditor in CreateModal cancellable with Escape key
- Adds minimal optional chaining support through `@babel/plugin-proposal-optional-chaining` (e.g. `thing1?.thing2` replacement for `lodash.get('thing2', thing1)`)

### Changed
- Updates PostEditor to automatically open a new `<p>` after an empty linebreak and always a `<br>` on entry of a Shift-Enter
- Move to re-written `hylo-shared` from `hylo-utils`
- Major version updates to `draft-js`, `draft-js-plugin-editor`, and related plugins
- Removal of extraneous and destructive input HTML sanitization (santization should on retrieval of content from API)
- Minor version updates to `babel`, `eslint`, and related dependencies including some relate configuration updates
- Handling of text preview in Messages and Notification dropdowns
- Treat Message.text as HTML (Comment#text is a backend sanitized HTML field)
- Code formatting: component returns and optionals (`(thing && ... <SomeComponent />))`) wrapped in `()` with linebreaks and related indentation on most components touched

### Fixed
- Linebreak handling between post editor and display for posts, comments, and messages
- Position of Mention and Topic selectors to low within PostEditor
- Numererous small text and links-in-text handling bugs

## [3.4.0] - 2022-02-23

### Added
- Tabs in the map drawer to see Groups and Members on the map separately from Posts.
- Ability to hide/show Groups on the map.
- Can sort map drawer posts by post date.
- Map parameters, including the center location and zoom, are now added to the URL as they change so you can copy and share an exact map URL with someone.

### Changed
- Load more posts on the map, more quickly.
- Searching on the map filters groups and members as well as posts.
- When adding people to a message, pressing enter without entering text first will jump straight to the message box.
- Searching on the map now ignores case.

### Fixed
- Searching for and jumping to a point location (like an address) on the map.
- When you have data in the create post modal and close it or click off of it, we now ask if you are sure whether you want to closed the modal or not before you lose the entered data.
- When creating a post in a topic stream add that topic to the post by default and stay in the current group/context.
- Allow for editing/deleting sub-comments on other people's comments.

## [3.3.0] - 2022-02-03

### Added
- Many improvements to Messages experience:
-- Render names of people in a message groups as links to user profiles
-- Only show people selector when focus is on the Add Person box
-- Make it more obvious when focus is on the Write Something box
-- Allow for using arrow keys to select a person without having to first type something
-- Add hover styling in thread list
-- Make it more obvious which current thread is being viewed
-- Names in the messages header are links to their profiles
-- Filter deleted users out of message contact lists and mentions suggest
- Added GraphQL config files for dev tools

### Changed
- When clicking on a group on the Groups page go to that group's Home, instead of going to that group's Groups page
- Switched to Node 16

### Fixed
- While loading messages view show Messages header immediately instead of weird All Groups context header

## [3.2.9] - 2022-01-25

### Fixed
- Crash when going to /settings/notifications and trying to change the setting for a group

## [3.2.8] - 2022-01-23

### Added
- WebPack bundle analyzer. To analyze bundle `yarn build` and once complete `yarn analyze`

### Changed
- Lazy load Messages and Notifications top menu items to improve initial load time and rendering
- Replaced deprecated node-sass dependency with sass (Dart SASS)
- Move to Node 16
- Change faker dependency used in tests, and remove deprecated feature that was causing it to be included in production bundle
- Clean-up package.json
- Minor WebPack optimization config changes

## [3.2.7] - 2022-01-22

### Fixed
- Remove extra whitespace on right side of Map on full browser windows

## [3.2.6] - 2022-01-21

### Changed
- Improve initial app load time: remove extra fields from current user query and parallel load current user alongside current group

## [3.2.5] - 2022-01-18

### Changed
- Minor tidy and refactor of mobile device checking code

### Fixed
- MapExplorer drawer hide mobile check corrected so that drawer shows again in web

## [3.2.4] - 2022-01-17

### Changed
- Hide MapExplorer drawer by default on mobile browsers and in Hylo App embed
- Allow MapExplorer Saved Searches navigation to happen when in Hylo App embed
- Fix hover state for MapExplorer on touch-based devices

## [3.2.3] - 2022-01-14

### Fixed
- Map styling fixes related to nav-less layout used in the embedded Hylo App WebView
- Changes login text entry field to "email" from "text" to keep auto-capitalization off in some browsers

## [3.2.2] - 2022-01-13

### Changed
- Added needed mobile app layout modifications to MapExplorer
- Added route interception to MapExplorer when in mobile app context
- Added HTTPS to MapBox API URL

## [3.2.1] - 2021-12-29

### Changed
- Cleanup display of post start and end times to be easier to read - don't uppercase text, better syntax.
- If a post was "completed" before it ended show the end date as the date it was completed
- Improve copy for comment box placeholder

### Fixed
- Fix issue where posts without a start/end time would always show as ENDED
- Make sure you can see the dropdown to block a member

## [3.2.0] - 2021-12-17

### Added
- New signup/registration flow that includes email verification, password confirmation and in general better security practices.
- You can now deactivate or delete your account from the Settings -> Account page.
- You can now use Markdown when editing the welcome message on the explore page for your group. This means links will work as well.

### Changed
- Attachments on posts now display in a list instead of a row so you can see any number of attachments. Previously you could see only the first 6 or so.

### Fixed
- Editing welcome message on explore page updates the widget instantly.

## [3.1.11] - 2021-12-3
### Fixed
- Display of map icons on latest safari
- Inviting people to public events

## [3.1.10] - 2021-12-2
### Added
- Display timezone for datetimes in requests, offers and resources
- You can now specify locations for people, groups and posts as coordinates
- Scrolling will now show more suggested event invites

### Fixed
- Saving your individual or group settings could erase your location from the map
- Hylo URLs in posts that dont have www at the front will correctly load in the same tab instead of opening a new one

## [3.1.9] - 2021-11-2
### Fixed
- Only most recent 2 child comments appearing in a comment thread

## [3.1.8] - 2021-11-1
### Added
- Add Layout Flags context to capture the `layoutFlags` query param and make it available in React context as `<layoutFlag>Layout`
- Switch on/off site header and footer for `mobileSettingsLayout`
- Update and normalize Group Settings area UI, optimizing for small/mobile screens

## [3.1.7] - 2021-10-26
### Added
- Contributor guide and code of conduct to the repo

### Changed
- Clicking on link to a Hylo post from a post loads in same tab not new one
- Update user Affiliations settings tab to say Groups & Affiliations

### Fixed
- Resetting of unread counts when viewing a group and a topic
- Scrolling list of people who have responded to an event

## [3.1.6] - 2021-08-31
### Added
- Ability to pass in a group name and slug as URL parameters to group creation modal

### Fixed
- Signup with social logins works again
- You can now export data from large groups. The exported CSV file will be sent in an email.
- Hylo links in posts now load that link in the same tab not in a new tab
- Bug loading posts on member profile page
- About button on Explore page stays on Explore page instead of going to Stream

## [3.1.5] - 2021-08-04
### Changed
- Events view now show Upcoming events in start time order and has an option to show Past events in descending start time order.

### Fixed
- (Un)subscribing to a topic from a topic feed banner

## [3.1.4] - 2021-07-08
### Added
- Show timezone for an event's start and end time
- Support local development with SSL

### Changed
- Switch back to the stream being the home page for groups. Show Explore page on the first time viewing a group.

### Fixed
- Editing a post deleting its images

## [3.1.3] - 2021-05-06
## Changed
- Longer group names on mobile

### Fixed
- Fixed editing posts on mobile web
- Fix bugs related to navigation menu on mobile

## [3.1.2] - 2021-04-30
## Changed
- You can now start typing a topic with a # and it will correctly create the topic or autocomplete existing topics
- Make join questions required before you can join a group

### Fixed
- Bug that prevented clicking on a comment to edit it at that locaion
- Broken links to posts in emails
- Bug when landing on a group page as a brand new user
- Placeholder text scrolling on top of post header

## [3.1.1] - 2021-04-21
## Added
- GDPR cookie notice when signing up for Hylo.

## Changed
- Allow for group names up to 60 characters.
- Show moderators on group about panel.
- Improved default group welcome message on landing page.

### Fixed
- Immediately navigate away from a post after deleting it.
- Immediately update the landing page when editing a post, deleting a post, or removing a post from the group.
- Correctly enable/disable ask join question form in group settings.
- Sometimes crashing bug when creating a new message.
- Style tweaks on group landing page.
- Show correct welcome tour steps on mobile and desktop.
- Show group welcome modal before showing tour.
- Dont show welcome modal twice if closed quickly.

## [3.1.0] - 2021-04-16
### Added
- __New group home page__: Groups now have a landing page that shows customizable widgets displaying recent announcements, recent posts, open requests and offers, upcoming events, recently active projects, recenty active members, sub-groups, and a customizable welcome message. Moderators can hide widgets for their group if desired.
- __Customizable post stream__: The post stream is now a separate view and has a compact list view on top of the current card view. Also the sort and post type filter settings will be remembered across groups and refreshes.
- __Prerequisite group__: If a moderator adds these to a group that means the prerequisite groups have to be joined by a user before they can join the original group.
- __Suggested skills__: A moderator can now add suggested skills & interests in a group's settings. These will be displayed on the group join form - when a user is requesting to join a group they will be shown the suggested skills and can select which ones are relevant to them. If a user is invited to a group then this join form with suggested skills will popup when they first land on the group.
- __Group to Group Join Questions__: Moderators can add join questions in the group settings that get asked when another group is requesting to join it as a child group. The answers appear in the Related Groups page for incoming group join requests.
- Add Group Network Map Visualization to Groups View
- Group moderators can now export the member directory for a Group to a CSV from a new Export Data group settings tab.

### Changed
- Added a new menu button in the top nav to open the navigation drawer. Now clicking on the current context/group icon or name in the top nav will go back to the Home page for the current context.
- Better style for Group Settings link in the group sidebar.
- When changing contexts or views we scroll back to the top of the page.
- Added group banner image to navigation drawer.
- Increased contrast between read and unread notifications.

### Fixed
- Issue that sometimes caused group join button to not be visible on group details on small screens.
- RSVPing to events on mobile web.
- Ability to add Facebook, Twitter and LinkedIn URLs to profile

## [3.0.2] - 2021-04-08
### Fixed
- Fixed issues saving and viewing Saved Searches on the map
- Fixed viewing join requests settings page
- You can edit comments once again
- Closed groups don't show request to join button

## [3.0.1] - 2021-04-07
### Fixed
- Issues on the Groups page where we would incorrectly show a person having requested membership in a group or not show that they had requested membership
- Make sure new posts appear in the stream immediately
- Join questions now correctly appearing when trying to join a group that has them specified

## [3.0.0] - 2021-04-02
### Added
- __Holonic Architecture!__ You can now add infinitely nested groups within groups within groups. And groups can have multiple "parent groups" too. This is the beginning of truly enabling us to map and connect complex organizations and ecosystems and how groups of all kinds work together.
- Added a new Groups page in the group nav menu that shows all the "parent" groups and "child" groups of the current group.
- Looking at a group's stream will show you all the posts to that group + all the posts to any descendant groups that you are also a member of
- When looking at the map for a group you will see the group itself on the map plus all descendant groups.
- __Group relationship invites/requests:__ Groups can request to join other groups or invite a group to join them, and these invites/requests can be canceled, accepted or rejected by moderators of the other group. This all happens from the new group settings page "Related Groups".
- __Group Join Questions:__ groups can now have questions that must be answered when a person is requesting to join the group. These are set up in the group settings page, and the form with the questions to answer shows up anywhere we show a Request to Join button to a user (when they are looking at a group they are not a member of that they are allowed to join because the accessibility setting is Restricted.)
- __Manage Invites & Requests__: New user settings page for Invites & Requests where you can see any current invites and requests to join a group and cancel, accept or reject them.
- __Inline Comments:__ Comments can be nested undearneath other comments.
- __Create Button:__ New button in the group navigation menu to create a post or a group within the current group.
- __Tour__: A tour for new users to introduce the basics of Hylo when you first join

### Changed
- Upgraded Projects to have location and times, appear on map, and show completion.
- Networks with communities in them have been converted into Groups with sub-groups inside them.
- The navigation drawer now shows a flat alphabetical lst of all Groups you are a part of.
- New group creation modal replaces the old community creation wizard. It now allows you to set the visibility and accessibility of the group as well as select one or more parent groups for the new group.
- Almost all of Hylo's routes have changed, in part to reflect the switch from communities and networks to groups, but also to make them more clear.
- Everywhere we show a list of groups we now sort them alphabetically. This includes in the group selector when creating a post, and in the affiliations lists on user profiles and in the user settings.
- The save button on the user and group settings pages now sticks to the bottom of the viewport so it is always visible and more clear when something needs to be saved.
- You can now create a Project or Event from the regular post creation modal instead of having to go to the Projects or Events section to do so.
- Much nicer signup wizard with welcome dialog that directs you to different things you can do
- Many small fixes and improvements to the UI on mobile web.

### Fixes
- Show posts in the public stream for users that dont have any groups yet.
- The notification when you are invited to an event now correctly links to that event

## [2.2.5] - 2021-02-01
### Added
- Link to Terms of Service and Privacy policy in the account menu
- React Testing Library (internal)

### Changed
- Upgrade Redux 3.x < 4.x (internal)
- Upgrade React Router 4.x > 5.x (internal)
- Upgrade Jest v23 > v26 (including enzyme, etc) (internal)
- Upgrade Node v12 > v15 (internal)
- Applies latest heroku-buildpack-nodejs (internal)
- Community Leaders now called Community Moderators in the community sidebar

### Fixed
- Not being able to turn on or off notifications for communities
- Initial load of Member Profile Edit takes too long #706
- Navigating to a topic from All Topics goes nowhere #747
- Navigating to a topic that doesn't exists goes into infinite loading state #744
- Avatar images not appearing for communities in the navigation drawer
- Error when trying to view profile of member you aren't allowed to see

### Added
- Removed Skills slide from account signup wizard.
- Added Terms & Privacy link to menu.

## [2.2.4] - 2021-01-12
### Fixed
- Don't allow posting of an empty comment.
- Not being able to turn on or off notifications for communities

### Added
- Add sections for a person's Hylo communities and other custom affiliations on their member profile
- Update settings page Affiliations to allow listing custom org affiliations

## [2.2.3] - 2020-12-16
### Fixed
- Adjusted signup wizard Skills slide so styles work on mobile web.

### Added
- Add events section to member profile, showing upcoming events the person is attending

## [2.2.2] - 2020-12-09
### Added
- Added Skills to Learn to user profiles

### Fixed
- Couldnt click Edit Profile button
- Bug with routing when clicking on a project from a user profile and then trying to close it

## [2.2.1] - 2020-12-05
### Added
- Projects section to member profile

### Fixed
- Adjusted signup wizard css to show Onwards button when creating an account on Hylo (web) while using a mobile device.

## [2.2.0] - 2020-11-22
### Added
- Add SavedSearches menu on MapExplorer and SavedSearchesTab in UserSettings. Users can view a list of their saved searches and delete a saved search from either of these locations. Users can create a saved search from the MapExplorer view.

### Changed
- Updates required for 1.4.0 hylo-node update and heroku stack-18
- Update Facebook and Google login and sign-up buttons to brand compliance #700
- Notification opt-in prompt covers saved searches too (in addition to communities)
- Fix editing of values on user sign-up and community create review screens (fixes #685)
- Remove editing of user name and email from Community Creation flow (fixes #579, #582)

## [2.1.9] - 2020-10-23
## Fixed
- Member Profile Action icons remaining in hover state after hover is gone
- Member Profile copy links copying object, not plain text
- Member Profile bio without tagline formatting

## [2.1.8] - 2020-10-23
### Changed
- New Member Profile layout including contact phone and email

## Fixed
- User profile changes being overwriten while editing

## [2.1.7] - 2020-10-14
## Fixed
- Fixes issue with returning signing-up users getting stuck on blank screen
- Pinned posts with Pin icon at top of feeds show once again

## [2.1.6] - 2020-10-10
### Added
- Adds contactEmail and contactPhone to Person

### Changed
- Improves Member Profile formatting
- Re-organizes Profile and Account settings and related menus items

### Fixed
- Returns to sign-up wizard on page reload if incomplete

## [2.1.6] - 2020-10-10
### Added
- Adds contactEmail and contactPhone to Person

### Changed
- Improves Member Profile formatting
- Re-organizes Profile and Account settings and related menus items

### Fixed
- Returns to sign-up wizard on page reload if incomplete

## [2.1.5] - 2020-09-28
### Changed
- Make it more obvious how to change avatar in settings, can now click on entire image to change it
- Improve text on toggle to make a post public to make it more clear what is happening

## [2.1.4] - 2020-09-12
### Added
When zoomed in enough show a label for features on the map

### Fixed
Make sure map drawer updates as viewport changes

## [2.1.3] - 2020-08-30
### Added
- Show a spinner while posts are loading on the map

### Changed
- Default to showing map drawer
- Don't show not working Members link in All Communities or Public contexts
- Make many less queries to the server while moving around the map

### Fixed
- Clicking on a post in the All Communities map view works now
- Opening map drawer shrinks map visible portion so it doesnt show posts that are not visible on the map
- When clicking to zoom in on a cluster on the map don't zoom to a location where you cant see the posts in the cluster
- Safari: Fixed gradient on about text for a community in the sidebar
- Extra whitespace in posts and comments everywhere
- Remove duplicate topics showing at network level in nav drawer

## [2.1.2] - 2020-08-19
### Added
- Beta verison of CSV post importing

### Fixed
- Bring upvoting back

## [2.1.1] - 2020-08-17
### Added
- Allow for viewing public map when not logged in to Hylo at https://hylo.com/public/map/. Can also filter the map by one or more network with the ?network=XXX query parameter

## [2.1.0] - 2020-08-14
### Added
- Show topics in Network and All Communities views
- Community Topic Management: admins can add default/suggested topics for their community which new members will be auto subscribed to and all users will see first when creating a new post. THey can also add pinned topics which appear at the top of the topic nav list and can hide topics from the all topics list for the community.
- Public community join requests. Users looking at a public community on the map can request to join it. This notifies the community admin and they can accept or reject the request. When a request is accepted the user is notified.
- Comment attachments: Images and files can added to comments.
- Can now jump to a location on the map through a new location search box.

### Changed
- Resources no longer require a location.
- Community members can no longer add a new topic to the community except by creating a post with that new topic.
