// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History


import { sendJson } from '@src/lib/sendJson';
import { ownsPostPath } from '@src/lib/postMedia';
import { canViewPost, getCallerId, getChannelAccess, parseBigIntId } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { Mention, MentionSource, NotificationType, Prisma } from '@prisma/client';
import { ChannelTypeProperties } from '@src/types/channel';
import { findMentions } from '@src/lib/mention';
import { findTokenSymbols } from '@src/lib/tokenMention';
import { ensureGatePostReference } from '@src/lib/markets/gatePostReference';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { PostFormState } from '@src/types/post';
import { postInclude, publicPost, readablePost } from '@src/lib/postAccess';

export type PostBody = PostFormState & {
  title?: string,
  id?: bigint, //needed for updates
  mediaId?: bigint
};

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const {
      query: { id, uuid },
      authId,
    } = req;
    if (!id && !uuid) return res.status(400).end('id or uuid is required');
    const postId = id ? parseBigIntId(id) : undefined;
    if (postId === null) return res.status(400).end('invalid id');
    const post = await prisma.post.findFirst({
      where: {
        AND: readablePost(authId),
        id: postId,
        uuid: uuid ? uuid as string : undefined,
      },
      include: postInclude(authId),
    });
    // Same visibility rule as the feeds (api2/access.ts visiblePostWhere),
    // so anything that appears in a feed can be opened. Hidden posts look
    // like missing ones (null).
    if (post && !(await canViewPost(post.id, await getCallerId(authId)))) {
      return sendJson(res, null);
    }
    sendJson(res, post && publicPost(post));
  })
  .post(async (req, res) => {
    await ensureGatePostReference();
    const {
      authId,
      body,
    } = req;
    const typedBody : PostBody = body;

    // Community posts: the caller must be allowed to write in the target
    // channel, and the community is taken from the channel (the client's
    // community id is not trusted). Archived communities are read-only.
    let target: { channelId: bigint; communityId: bigint } | null = null;
    if (!typedBody.profile) {
      const channelId = parseBigIntId(typedBody.channel?.value?.id);
      if (channelId === null) return res.status(400).end('channel is required');
      const meId = await getCallerId(authId);
      if (meId === null) return res.status(403).end('forbidden');
      const access = await getChannelAccess({ id: channelId }, meId);
      if (!access) return res.status(404).end('channel not found');
      if (!access.canWrite || !ChannelTypeProperties[access.channel.type].allowPosts) return res.status(403).end('forbidden');
      const active = await prisma.community.count({
        where: { id: access.channel.communityId, archivedAt: null },
      });
      if (!active) return res.status(403).end('forbidden');
      target = { channelId: access.channel.id, communityId: access.channel.communityId };
    }

    let attachment: Prisma.MediaWhereInput | undefined;
    if (typedBody.mediaId != null) {
      const id = typedBody.mediaId;
      if (!['string', 'number', 'bigint'].includes(typeof id) || !/^[1-9]\d{0,18}$/.test(String(id))
        || BigInt(id) > BigInt('9223372036854775807')) return res.status(400).end();
      const [owner, media] = await Promise.all([
        prisma.user.findUnique({ where: { authId }, select: { uuid: true } }),
        prisma.media.findUnique({ where: { id: BigInt(id) }, select: { host: true, path: true } }),
      ]);
      if (!owner || !media || !ownsPostPath(owner.uuid, media.host, media.path)) return res.status(403).end();
      attachment = {
        id: BigInt(id), type: 'POST', host: media.host, path: media.path,
        postId: null, messageId: null, directMessageId: null, avatarUserId: null,
        bannerUserId: null, avatarCommunityId: null, bannerCommunityId: null,
      };
      if (!await prisma.media.findFirst({ where: attachment, select: { id: true } })) return res.status(403).end();
    }

    // Auto-attach a Token from $SYMBOL mentions in the body when the
    // composer didn't explicitly pick one via TokenPicker. Resolves
    // the FIRST symbol mentioned against the catalog (case-insensitive,
    // active only) — multiple-token embeds aren't supported in the UI
    // and "first mention wins" matches how reading works.
    // marketId still beats tokenId (mutual exclusion in the composer
    // means both shouldn't be set, but be defensive).
    let resolvedTokenId: string | null = typedBody.tokenId ?? null;
    if (!resolvedTokenId && !typedBody.marketId) {
      const symbols = findTokenSymbols(typedBody.text ?? '');
      if (symbols.length > 0) {
        const matches = await prisma.token.findMany({
          where: {
            isActive: true,
            symbol: { in: symbols, mode: 'insensitive' },
          },
          select: { id: true, symbol: true },
        });
        // "First symbol in text wins" — walk symbols in author order
        // and pick the first one that has a catalog hit. Ambiguous
        // symbols (multiple tokens with the same ticker — uncommon
        // in the verified-only catalog but possible) take the first
        // DB row, which is deterministic enough for v1.
        const bySymbol = new Map(
          matches.map((m) => [m.symbol.toUpperCase(), m]),
        );
        for (const s of symbols) {
          const hit = bySymbol.get(s.toUpperCase());
          if (hit) {
            resolvedTokenId = hit.id.toString();
            break;
          }
        }
      }
    }

    //Try to create mentions
    const mentionUsernames = findMentions(typedBody.text);
    const newMentions : Array<{ id: bigint }> = [];
    for (const username of mentionUsernames) {
      const temp : Prisma.MentionCreateInput = {
        type: MentionSource.POST,
        user: {
          connect: {
            username,
          },
        },
        author: {
          connect: {
            authId,
          },
        },
        notification: {
          create: {
            type: NotificationType.MENTION,
            user: {
              connect: {
                username: username,
              },
            },  
          },
        },
      };
      let result : Mention | null = null;
      try { //If one fails to connect, keep going
        result = await prisma.mention.create({ data: temp });
      } catch (error) {
        console.warn(error);
      }
      if (result?.id) {
        newMentions.push({ id: result.id });
      }
    }

    const newPost : Prisma.PostCreateInput & { gateMarketId?: string } = {
      // Posts no longer have a title in the UI (X-style composer);
      // the column is still NOT NULL in the schema, so default it.
      title: typedBody.title ?? '',
      text: typedBody.text,
      enableComments: typedBody.commentsEnabled,
      mentions: {
        connect: newMentions,
      },
      author: {
        connect: {
          authId,
        },
      },
      profile: typedBody.profile ? 
        {
          connect: {
            authId: authId,
          },
        }
        : undefined,
      message: target ?
        {
          create: {
            text: typedBody.text,
            author: {
              connect: {
                authId: authId,
              },
            },
            community: {
              connect: {
                id: target.communityId,
              },
            },
            channel: {
              connect: {
                id: target.channelId,
              },
            },
          },
        } : undefined, 
      // Store only Gate's stable market identifier. Market metadata and
      // prices are fetched live when the post is rendered.
      gateMarketId: typedBody.marketId || undefined,
      // Optional Solana spot Token attachment. Either the composer
      // explicitly picked one (TokenPicker) OR the body text contains
      // a $SYMBOL we resolved against the catalog above. When set,
      // MediaPost/ContentContainer renders <PostTokenCard /> (Dflow
      // swap widget) under the post text. Mutually exclusive with
      // marketId (enforced both in the composer and in the auto-
      // resolver above).
      token: resolvedTokenId ? {
        connect: {
          id: BigInt(resolvedTokenId),
        },
      } : undefined,
    };
    if (!attachment) {
      // Return the full Post payload (author/avatar/message/community/
      // channel/media) so the client can drop the row into the feed
      // without a follow-up GET.
      const post = await prisma.post.create({ data: newPost, include: postInclude(authId) });
      return sendJson(res, publicPost(post));
    }

    // Repeat the conditions in the write so a concurrent claim rolls back the post.
    const conflict = new Error('Media already attached');
    try {
      const post = await prisma.$transaction(async tx => {
        const created = await tx.post.create({ data: newPost, select: { id: true } });
        const claimed = await tx.media.updateMany({ where: attachment, data: { postId: created.id } });
        if (claimed.count !== 1) throw conflict;
        return tx.post.findUniqueOrThrow({ where: { id: created.id }, include: postInclude(authId) });
      });
      sendJson(res, publicPost(post));
    } catch (error) {
      if (error === conflict) return res.status(409).end();
      throw error;
    }
  })
  .put(async (req, res) => {
    await ensureGatePostReference();
    const {
      authId,
      body,
    } = req;
    const typedBody : PostBody = body;
    // Only the author may edit a post. (This used to update any post id
    // and re-connect its author to the caller.)
    const postId = parseBigIntId(typedBody.id);
    if (postId === null) return res.status(400).end('invalid id');
    const meId = await getCallerId(authId);
    const existing = await prisma.post.findFirst({
      where: { AND: readablePost(authId), id: postId },
      select: { authorId: true, message: { select: { channelId: true } } },
    });
    if (!existing) return res.status(404).end('post not found');
    if (meId === null || existing.authorId !== meId) return res.status(403).end('forbidden');

    // Check the stored channel, since permissions can change after publication.
    if (existing.message) {
      const access = await getChannelAccess({ id: existing.message.channelId }, meId);
      if (!access?.canWrite || !ChannelTypeProperties[access.channel.type].allowPosts) return res.status(403).end('forbidden');
    }

    const update : Prisma.PostUpdateInput & { gateMarketId?: string | null } = {
      text: typedBody.text,
      enableComments: typedBody.commentsEnabled,
      edited: true,
      message: existing.message ? { update: { text: typedBody.text } } : undefined,
      gateMarketId: typedBody.marketId || null,
    };
    const post = await prisma.post.update({
      where: {
        id: postId,
      },
      data: update,
      include: postInclude(authId),
    });
    sendJson(res, publicPost(post));
  })
  .delete(async (req, res) => {
    const {
      query: { id },
      authId,
    } = req;
    const postId = parseBigIntId(id);
    if (postId === null) return res.status(400).end('invalid id');
    const meId = await getCallerId(authId);
    if (meId === null) return res.status(403).end('forbidden');

    const deleted = await prisma.$transaction(async tx => {
      const post = await tx.post.findUnique({
        where: { id: postId },
        select: { authorId: true },
      });
      if (post?.authorId !== meId) return false;

      const { messageId } = await tx.post.delete({
        where: { id: postId },
        select: { messageId: true },
      });
      if (messageId !== null) await tx.message.delete({ where: { id: messageId } });
      return true;
    });
    if (!deleted) return res.status(404).end('post not found');
    res.end('Post Deleted');
  });

export default handler;
