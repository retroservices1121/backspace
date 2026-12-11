// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Prisma, Private } from '@prisma/client';
import memoize from 'utils/memo';

import prisma from './prisma';

//Internal memoized private instance
const memoizedGetPrivate = memoize(getPrivate);

/**
 * Get a private table from the database. This function often is wrapped with a simplified call
 * @param  uniqueField unique criteria that identifies a user
 * @param  include optional relational fields to grab
 * @return unique matching user if one exists. Else null is returned
 */
export async function getPrivate(
  uniqueField: Prisma.PrivateWhereUniqueInput, 
  include : Prisma.PrivateInclude = undefined) : Promise<Private | null> {
  const request : Prisma.PrivateFindUniqueArgs = { where: uniqueField, include };
  const matchedUser = await prisma.private.findUnique(request);
  return matchedUser ;
}

/**
 * Find a private by id
 * @param  userId unique id of private
 * @param  useCache whether a cached version of the request is okay
 * @return unique matching private if one exists. Else null is returned
 */
export async function getPrivateByUserId(userId: bigint, useCache: boolean = false): Promise<Private | null> {
  const includes : Prisma.PrivateInclude = {};
  if (!useCache) { //Clear memoized user using arguments
    memoizedGetPrivate.clear({ userId }, includes); 
  }
  return memoizedGetPrivate({ userId }, includes);
}

/**
 * Create a new private
 * @param  data data required to create a private
 * @return returns newly created private.
 */
export async function createPrivate(data : Prisma.PrivateCreateInput) {
  const newPrivate = await prisma.private.create({
    data: data,
  }).catch(() => console.error(`Failed to create new private ${data.user.connect.id || data.user.connect.authId}`));
  return newPrivate;
}

/**
 * Updates a new private
 * @param  userId id of private to update
 * @param  update data required to update private
 * @return returns newly updated private.
 */
export async function updatePrivate(userId: bigint, update: Prisma.PrivateUpdateInput) {
  const updated = await prisma.private.update({
    where: { userId },
    data: update,
  }).catch(() => console.error(`Failed to update private ${userId}`));
  return updated;
}

/**
 * Upcerts a new private
 * @param  createData data required to create a new private
 * @param  update data required to update private
 * @return returns newly updated private.
 */
export async function upcertPrivate(createData: Prisma.PrivateCreateInput) {
  const update = await prisma.private.upsert({
    where: { userId: createData.user.connect.id },
    update: createData,
    create: createData,
  }).catch(() => console.error(`Failed to upcert private ${createData.user.connect.id}`));
  return update;
}

/**
 * Remove a private entry by id
 * @param  userId id of private to update
 * @return removed private
 */
export async function deletePrivate(userId: bigint) {
  throw new Error('You should be cascading this delete from the user down');
  // return prisma.private.delete({ where: { userId } });
}
/** Oldest accepted birth year. */
export const DOB_MIN_YEAR = 1900;

/** A calendar date with a 1-based month, as stored in the Private dob columns. */
export type DateOfBirth = { year: number; month: number; day: number };

/**
 * Whether `dob` is a complete, real date of birth: integer parts forming an actual calendar date (no
 * 30 February), year >= DOB_MIN_YEAR, not after today, and not 1900-01-01 (the dob column defaults, which
 * a row created without a date of birth holds). "Today" is the UTC date: a client west or east of UTC
 * that only accepts dates before its own local today never picks anything later than that.
 * Shared by the /api/private writes and the `hasDateOfBirth` flag on /api/user/self.
 */
export function isValidDateOfBirth(dob: Partial<DateOfBirth>, now: Date = new Date()): boolean {
  if (![dob.year, dob.month, dob.day].every(Number.isInteger)) return false;
  const { year, month, day } = dob as DateOfBirth;
  if (year < DOB_MIN_YEAR || (year === DOB_MIN_YEAR && month === 1 && day === 1)) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC rolls 31 February, month 13 and the like over into a different date.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  return date.getTime() <= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/**
 * Reads the date-of-birth fields of an /api/private request body.
 * @return null when none were sent, 'invalid' when only some were sent or they do not form a valid date
 *         of birth (see isValidDateOfBirth), else the three columns to write
 */
export function parseDateOfBirthFields(body: unknown): Pick<Private, 'dobYear' | 'dobMonth' | 'dobDay'> | null | 'invalid' {
  const { dobYear, dobMonth, dobDay } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (dobYear === undefined && dobMonth === undefined && dobDay === undefined) return null;
  const dob = { year: dobYear, month: dobMonth, day: dobDay } as Partial<DateOfBirth>;
  if (!isValidDateOfBirth(dob)) return 'invalid';
  const { year, month, day } = dob as DateOfBirth;
  return { dobYear: year, dobMonth: month, dobDay: day };
}

/**
 * Whether a Private row holds a complete, valid date of birth (see isValidDateOfBirth). The 1900-01-01
 * column default, which web onboarding leaves when the date is skipped, counts as "not provided".
 * @param  priv private row, or null when the user has none
 * @return true when a date of birth was saved
 */
export function hasDateOfBirth(priv: Pick<Private, 'dobYear' | 'dobMonth' | 'dobDay'> | null | undefined): boolean {
  if (!priv) return false;
  return isValidDateOfBirth({ year: priv.dobYear, month: priv.dobMonth, day: priv.dobDay });
}
