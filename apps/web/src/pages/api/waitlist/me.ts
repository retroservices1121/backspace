// Returns the caller's waitlist row, if any. Email comes from the
// verified sign-in server-side — never the client — so a logged-in
// user cannot read another email's reservation.
import { principalEmail } from '@src/lib/auth/store';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export type WaitlistMeResponse =
  | { found: false }
  | {
    found: true;
    email: string;
    username: string | null;
    claimed: boolean;
    referralCode: string;
  };

const handler = createHandler();

handler.use(requireAuthMiddleware).get(async (req, res) => {
  // req.authId is guaranteed by requireAuthMiddleware. The email is the
  // principal's verified sign-in email, never a client-supplied value.
  const email = await principalEmail(req.authId).catch((err) => {
    console.error('Email lookup failed during waitlist/me', err);
    return null;
  });
  if (!email) {
    const body: WaitlistMeResponse = { found: false };
    res.json(body);
    return;
  }

  const entry = await prisma.waitlistEntry.findUnique({
    where: { email: email.toLowerCase() },
    select: {
      email: true,
      usernameLower: true,
      usernameDisplay: true,
      claimedAt: true,
      referralCode: true,
    },
  });
  if (!entry) {
    const body: WaitlistMeResponse = { found: false };
    res.json(body);
    return;
  }

  const body: WaitlistMeResponse = {
    found: true,
    email: entry.email,
    username: entry.usernameDisplay ?? entry.usernameLower,
    claimed: entry.claimedAt !== null,
    referralCode: entry.referralCode,
  };
  res.json(body);
});

export default handler;
