// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History


import { canViewPost, getCallerId, getChannelAccess, parseBigIntId } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { Mention, MentionSource, NotificationType, Prisma } from '@prisma/client';
import { findMentions } from '@src/lib/mention';
import { findTokenSymbols } from '@src/lib/tokenMention';
import { ensureGatePostReference } from '@src/lib/markets/gatePostReference';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { PostFormState } from '@src/types/post';
import { publicPostInclude, redactPostAccuracy } from '@src/api2/publicSelects';

export type PostBody = PostFormState & {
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
    const post = await prisma.post.findUnique({
      where: {
        id: id ? BigInt(id as string) : undefined,
        uuid: uuid ? uuid as string : undefined,
      },
      include: {
        ...publicPostInclude,
        likes:     { where: { user: { authId } } },
        reposts:   { where: { user: { authId } } },
        bookmarks: { where: { user: { authId } } },
      },
    });
    // Same visibility rule as the feeds (api2/access.ts visiblePostWhere),
    // so anything that appears in a feed can be opened. Hidden posts look
    // like missing ones (null).
    if (post && !(await canViewPost(post.id, await getCallerId(authId)))) {
      return res.json(null);
    }
    res.json(redactPostAccuracy(post));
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
    // community id is not trusted).
    let target: { channelId: bigint; communityId: bigint } | null = null;
    if (!typedBody.profile) {
      const channelId = parseBigIntId(typedBody.channel?.value?.id);
      if (channelId === null) return res.status(400).end('channel is required');
      const meId = await getCallerId(authId);
      if (meId === null) return res.status(403).end('forbidden');
      const access = await getChannelAccess({ id: channelId }, meId);
      if (!access) return res.status(404).end('channel not found');
      if (!access.canWrite) return res.status(403).end('forbidden');
      target = { channelId: access.channel.id, communityId: access.channel.communityId };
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
      media: typedBody.mediaId ? {
        connect: {
          id: BigInt(typedBody.mediaId),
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
    const post = await prisma.post.create({
      data: newPost,
      // Return the full Post payload (author/avatar/message/community/
      // channel/media) so the client can drop the row into the feed
      // without a follow-up GET.
      include: {
        ...publicPostInclude,
        likes:     { where: { user: { authId } } },
        reposts:   { where: { user: { authId } } },
        bookmarks: { where: { user: { authId } } },
      },
    });
    res.json(redactPostAccuracy(post));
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
    const existing = await prisma.post.findUnique({
      where: { id: postId },
      select: { authorId: true, message: { select: { channelId: true } } },
    });
    if (!existing) return res.status(404).end('post not found');
    if (meId === null || existing.authorId !== meId) return res.status(403).end('forbidden');

    // Check the stored channel, since permissions can change after publication.
    if (existing.message) {
      const access = await getChannelAccess({ id: existing.message.channelId }, meId);
      if (!access?.canWrite) return res.status(403).end('forbidden');
    }

    const update : Prisma.PostUpdateInput & { gateMarketId?: string | null } = {
      text: typedBody.text,
      enableComments: typedBody.commentsEnabled,
      gateMarketId: typedBody.marketId || null,
    };
    const post = await prisma.post.update({
      where: {
        id: postId,
      },
      data: update,
      include: {
        ...publicPostInclude,
        likes:     { where: { user: { authId } } },
        reposts:   { where: { user: { authId } } },
        bookmarks: { where: { user: { authId } } },
      },
    });
    res.json(redactPostAccuracy(post));
  })
  .delete(async (req, res) => {
    const {
      query: { id },
      authId,
    } = req;
    const post = await prisma.post.findUnique({
      where: {
        id: BigInt(id as string),
      },
      include: {
        author: true,
      },
    });
    //@ts-ignore idk why authId is showing an error here
    if (authId && post?.author?.authId  === authId) {
      await prisma.post.delete({
        where: {
          id: BigInt(id as string),
        },
      });
      res.end('Post Deleted');
    } else {
      throw new Error('Author does not match authId');
    }
  });

export default handler;
