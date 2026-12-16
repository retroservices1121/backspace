# Phase H community administration audit

Compared native src/app/community/[uuid] and features/communities with web Community/ChannelBar, ChannelItem, MemberList, CreateChannel, modals/CommunitySettings, hooks/entities/useCommunities, store/community and pages/api.

Before phase H, native supported GET /communities (including the owner, membership roles, images, rooms and order), public GET /community/:uuid previews, room history via /channels/:id and /messages, community creation, join, leave, a sorted read-only directory and room access checks. It lacked settings navigation, editable info and images, room creation/editing and role changes.

* ChannelBar opens settings generally. Notifications has no persisted controls and leave already exists. CommunityInfo and RolesAndPermissions are owner/admin tabs. Use the admin entry only for those roles. PremiumTiers and Channels tabs are commented out.
* CommunityInfo edits name (1–250), description and both images. PUT /community/:numericId accepts allowJoin too, though the modal lacks a toggle. No archive UI. POST /media/upload-url with community id and COMMUNITY_AVATAR or COMMUNITY_BANNER, PUT bytes to R2, then PUT /media?relationId=id. Refresh after partial success.
* Add Room is owner-only in ChannelBar. ChannelItem shows edit from moderator up, and native now allows moderators to edit visible rooms. POST /channel and PUT /channel/:numericId take communityId and channel. CreateChannelForm defaults to CHAT, EVERYONE read, MEMBER write. POST, DISCUSSION and LIBRARY also active. LIVESTREAM inactive. Type fixed on edit. Name 1–50, description up to 500. Independent permissions exclude BLOCKED. Delete Room is a placeholder with no DELETE handler. Reorder is commented out and Redux derives channelOrder from returned rooms.
* MemberList groups roles. Permissions uses PUT /member/:communityId with target userId and role. Only owner or admin may change others. Protect self and owner, never assign OWNER, only owner may change or grant ADMIN. BLOCKED bans, MEMBER restores, EVERYONE is Non-Member, SUBSCRIBER and MODERATOR also selectable. DELETE is self-leave only and refuses bans. No kick endpoint.
* Legacy channel handlers compare string enums lexically. Channel edit trusts the supplied community rather than checking the target. These checks are unsafe as a model for UI permissions. Use authoritative ownerId and explicit ADMIN.

## Review follow-up

Native now includes community settings, room creation and editing, and role management. Moderators can edit visible rooms. Only owners can create rooms in native. Owners and admins can manage community details and roles. Community image uploads use unique R2 keys so replacements appear after refresh. Metadata and media updates share the authenticated owner/admin check, including owners without a membership row.
