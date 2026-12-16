/** @jest-environment node */
import { postInclude, publicPost, readablePost } from '../../src/lib/postAccess';

test('channel reads scope the allowed roles to the signed-in member', () => {
  const conditions = readablePost('viewer').OR;
  expect(conditions).toContainEqual({ messageId: null, profileId: { not: null } });
  for (const [readPermission, roles] of [
    ['SUBSCRIBER', ['SUBSCRIBER', 'MODERATOR', 'ADMIN', 'OWNER']],
    ['MODERATOR', ['MODERATOR', 'ADMIN', 'OWNER']],
  ]) {
    expect(conditions).toContainEqual({
      message: { channel: { readPermission, community: {
        archivedAt: null,
        members: { some: { user: { authId: 'viewer' }, role: { in: roles } } },
      } } },
    });
  }
  expect(conditions).toContainEqual({
    message: { channel: { readPermission: 'EVERYONE', community: {
      archivedAt: null,
      members: { none: { user: { authId: 'viewer' }, role: 'BLOCKED' } },
    } } },
  });
});

test('post responses project all user relations and hide private accuracy', () => {
  const include = postInclude('viewer');
  for (const user of [include.author, include.profile, include.message.include.author]) {
    expect(user.select.username).toBe(true);
    expect(Object.keys(user.select).sort()).toEqual(
      ['id', 'uuid', 'username', 'name', 'verified', 'accountType', 'createdAt', 'avatar',
        ...(user === include.author ? ['publicAccuracy', 'accuracy'] : [])].sort(),
    );
  }
  const post = publicPost({ author: { publicAccuracy: false, accuracy: { rankingScore: 5 } } });
  expect(post.author.accuracy).toBeNull();
});
