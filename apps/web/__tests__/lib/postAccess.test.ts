/** @jest-environment node */
import { postInclude, publicPost, readablePost } from '../../src/lib/postAccess';
import { publicUserSelect } from '../../src/api2/publicSelects';

const viewer = { authId: 'viewer' };

test('channel reads scope the allowed roles to the signed-in member', () => {
  const conditions = readablePost('viewer').OR;
  expect(conditions).toContainEqual({ messageId: null, profileId: { not: null } });
  for (const [readPermission, roles] of [
    ['MEMBER', ['MEMBER', 'SUBSCRIBER', 'MODERATOR', 'ADMIN']],
    ['SUBSCRIBER', ['SUBSCRIBER', 'MODERATOR', 'ADMIN']],
    ['MODERATOR', ['MODERATOR', 'ADMIN']],
    ['ADMIN', ['ADMIN']],
  ]) {
    expect(conditions).toContainEqual({
      message: { channel: { readPermission, community: {
        archivedAt: null,
        members: { some: { user: viewer, role: { in: roles } } },
      } } },
    });
  }
  expect(conditions).toContainEqual({
    message: { channel: { readPermission: 'EVERYONE', community: {
      archivedAt: null,
      members: { none: { user: viewer, role: 'BLOCKED' } },
    } } },
  });
});

test('only Community.ownerId proves ownership', () => {
  const conditions = readablePost('viewer').OR ?? [];
  // Real owners read every channel of their community, with or without a Member row.
  expect(conditions).toContainEqual({
    message: { channel: { community: { archivedAt: null, owner: viewer } } },
  });
  // Legacy OWNER member rows never grant access on their own.
  const json = JSON.stringify(conditions.filter(c => JSON.stringify(c).includes('"members"')));
  expect(json).not.toContain('"OWNER"');
});

test('post responses project only public user fields and hide private accuracy', () => {
  const include = postInclude('viewer');
  const publicKeys = Object.keys(publicUserSelect).sort();
  for (const user of [include.author, include.profile, include.message.include.author]) {
    const keys = Object.keys(user.select);
    for (const key of publicKeys) expect(keys).toContain(key);
    for (const secret of ['authId', 'legacyAuthId', 'email', 'dob', 'primaryTradingWalletAddress']) {
      expect(keys).not.toContain(secret);
    }
    expect(keys.filter(key => !publicKeys.includes(key)))
      .toEqual(user === include.author ? ['accuracy'] : []);
  }
  const post = publicPost({ author: { publicAccuracy: false, accuracy: { rankingScore: 5 } } });
  expect(post.author.accuracy).toBeNull();
  const shown = publicPost({ author: { publicAccuracy: true, accuracy: { rankingScore: 5 } } });
  expect(shown.author.accuracy).toEqual({ rankingScore: 5 });
});
