import { parseCreateUserBody } from '../../src/lib/createUserInput';

describe('parseCreateUserBody (POST /api/user whitelist)', () => {
  it('takes authId from the session and ignores privileged body fields', () => {
    const result = parseCreateUserBody({
      username: 'alice',
      name: ' Alice A ',
      bio: 'hi',
      authId: 'bs_someone-else',
      platformPermission: 'ADMIN',
      verified: true,
      legacyAuthId: 'x',
      id: 1,
      accountType: 'ORG',
      private: { create: { email: 'evil@example.com' } },
    }, 'bs_session-subject');
    expect(result).toEqual({ authId: 'bs_session-subject', username: 'alice', name: 'Alice A', bio: 'hi' });
  });

  it('ignores even a valid client UUID', () => {
    const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(parseCreateUserBody({ username: 'bob', name: 'Bob', uuid }, 'bs_1')).not.toHaveProperty('uuid');
    expect(parseCreateUserBody({ username: 'bob', name: 'Bob', uuid: 'not-a-uuid' }, 'bs_1')).not.toHaveProperty('uuid');
  });

  it('requires a username and display name', () => {
    expect(parseCreateUserBody({ name: 'x' }, 'bs_1')).toHaveProperty('error');
    expect(parseCreateUserBody({ username: 'bob' }, 'bs_1')).toHaveProperty('error');
    expect(parseCreateUserBody(null, 'bs_1')).toHaveProperty('error');
  });
});
