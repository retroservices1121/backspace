import { Permissions, Prisma } from '@prisma/client';

import prisma from '@src/api2/prisma';
import createHandler from '@src/lib/nextconnect';
import { readablePost } from '@src/lib/postAccess';
import { ensureGatePostReference } from '@src/lib/markets/gatePostReference';
import { matchConversationToMarket } from '@src/lib/markets/matchConversation';
import { gateCatalogAdapter, GatePredictionAdapter, type VenueMarket } from '@backspace/markets';
import { parseGateProduct, productsFor } from '@src/lib/gate/product';

function plainText(value: string): string {
  try {
    const nodes = JSON.parse(value);
    const walk = (node: any): string => {
      if (typeof node === 'string') return node;
      if (typeof node?.text === 'string') return node.text;
      if (Array.isArray(node)) return node.map(walk).join(' ');
      if (Array.isArray(node?.children)) return node.children.map(walk).join(' ');
      return '';
    };
    return walk(nodes).replace(/\s+/g, ' ').trim();
  } catch {
    return value.replace(/\s+/g, ' ').trim();
  }
}

// Same visibility as the feed/post routes: profile posts plus public-channel
// posts outside archived communities; a signed-in caller additionally goes
// through readablePost (hides communities where they are BLOCKED, and adds
// channels their role can read).
function visiblePosts(authId: string | undefined): Prisma.PostWhereInput {
  const isPublic: Prisma.PostWhereInput = {
    OR: [
      { messageId: null, profileId: { not: null } },
      { message: { channel: { readPermission: Permissions.EVERYONE, community: { archivedAt: null } } } },
    ],
  };
  return authId ? { AND: [isPublic, readablePost(authId)] } : isPublic;
}

const handler = createHandler({ logRequestBody: false });

handler.get(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  await ensureGatePostReference();

  // `?marketId=` (optional `product`): posts about one market, Prediction or
  // Event Contracts. Attached posts are looked up directly so they are not
  // limited to the recent window or to the Prediction catalog.
  const rawMarketId = Array.isArray(req.query.marketId) ? req.query.marketId[0] : req.query.marketId;
  let target: VenueMarket | null = null;
  let lookupFailed = false;
  if (rawMarketId) {
    for (const product of productsFor(parseGateProduct(req.query.product, 'all'))) {
      try {
        // eslint-disable-next-line no-await-in-loop
        target = await gateCatalogAdapter(product, process.env.GATE_DEXBUILDER_API_URL)
          .getMarket({ venue: 'GATE', externalId: rawMarketId });
      } catch {
        lookupFailed = true;
      }
      if (target) break;
    }
    if (!target) {
      res.status(lookupFailed ? 502 : 404).json({
        error: lookupFailed ? 'Market lookup unavailable' : 'Market not found',
      });
      return;
    }
  }

  // Prediction markets compete for text matches only in the Prediction feed.
  const liveMarkets = target?.product === 'event_contracts'
    ? []
    : (await new GatePredictionAdapter().listMarkets({ limit: 100 })).markets.filter(
      (market) => market.status === 'ACTIVE' && market.acceptingOrders !== false,
    );

  const select = {
    uuid: true,
    text: true,
    createdAt: true,
    gateMarketId: true,
    author: { select: { username: true, name: true, verified: true } },
    _count: { select: { likes: true, comments: true, reposts: true } },
  };
  const visible = visiblePosts(req.authId);
  const recent = await (prisma.post as any).findMany({
    where: target ? { AND: [visible, { gateMarketId: null }] } : visible,
    orderBy: { createdAt: 'desc' },
    take: 60,
    select,
  });
  const attachedPosts = target
    ? await (prisma.post as any).findMany({
      where: { AND: [visible, { gateMarketId: target.externalId }] },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select,
    })
    : [];
  const candidates = target
    ? liveMarkets.some((market) => market.externalId === target.externalId) ? liveMarkets : [target, ...liveMarkets]
    : liveMarkets;
  const posts = [...attachedPosts, ...recent]
    .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const matches = posts.flatMap((post: any) => {
    const text = plainText(post.text);
    let market: any;
    if (target && post.gateMarketId === target.externalId) market = target;
    else {
      const attached = post.gateMarketId
        ? candidates.find((item) => item.externalId === post.gateMarketId)
        : null;
      market = attached || matchConversationToMarket(text, candidates);
      if (target && market?.externalId !== target.externalId) market = null;
    }
    if (!market) return [];
    return {
      uuid: post.uuid,
      text: plainText(post.text).slice(0, 220),
      createdAt: post.createdAt,
      author: post.author,
      engagement: post._count,
      marketId: market.externalId,
      market: {
        question: market.question,
        imageUrl: market.imageUrl,
        status: market.status,
      },
    };
  }).slice(0, 12);

  res.json(matches);
});

export default handler;
