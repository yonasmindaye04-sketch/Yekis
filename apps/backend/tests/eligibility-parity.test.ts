// The activity signal must mean "the member did something", and the two
// questions that decide it must agree:
//
//   * the pure predicate and the SQL filter have to classify every account
//     the same way, or a member is counted on one surface and dropped on
//     another;
//   * a placeholder address (a Telegram sign-up has no mailbox) must not
//     silently remove a real person from the event log, the retention
//     cohorts and the proof figures.
//
// Real Postgres, no Prisma mocks: the SQL filter is only meaningful if it is
// actually executed by the database.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  eligibleMemberWhere,
  isEligibleMember,
} from "../src/lib/engagement/eligibility.js";

const STAMP = Date.now();
const createdIds: string[] = [];

afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0, createdIds.length);
  await prisma.engagementEvent.deleteMany({ where: { userId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

interface EligibilityCase {
  label: string;
  email: string;
  staffRole: string | null;
  isGuestContact: boolean;
  isSuspended: boolean;
  expected: boolean;
}

async function createCase(fixture: EligibilityCase) {
  const user = await prisma.user.create({
    data: {
      email: fixture.email,
      phone: `+2519${String(1000000 + (createdIds.length + 1) * 7919).slice(0, 7)}`,
      passwordHash: "eligibility-parity-not-a-password-hash",
      role: "CLIENT",
      staffRole: fixture.staffRole as never,
      isGuestContact: fixture.isGuestContact,
      isSuspended: fixture.isSuspended,
      wallet: { create: { balanceMinor: 0 } },
    } as never,
  });
  createdIds.push(user.id);
  return user;
}

describe("member eligibility parity", () => {
  it("agrees with the SQL filter over every shape of account", async () => {
    const cases: EligibilityCase[] = [
      {
        label: "an ordinary member",
        email: `member-${STAMP}@example.et`,
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
        expected: true,
      },
      {
        // The seeded demo world, stored with capitals: the in-code predicate
        // lowercases the address, the SQL filter used to compare it verbatim.
        label: "a seeded demo identity in mixed case",
        email: "Seller@Yekis.et",
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
        expected: false,
      },
      {
        label: "the protected administrator in mixed case",
        email: "Admin@Yekis.et",
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
        expected: false,
      },
      {
        label: "an automated test address",
        email: `probe-${STAMP}@example.com`,
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
        expected: false,
      },
      {
        // A real member whose address is a placeholder: a Telegram sign-up has
        // no mailbox. The account is a member; only the email channel is
        // unavailable.
        label: "a Telegram member behind a placeholder address",
        email: `telegram+${STAMP}@yekis.local`,
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
        expected: true,
      },
      {
        label: "an erased tombstone",
        email: `erased-${STAMP}@erased.invalid`,
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
        expected: false,
      },
      {
        label: "a guest contact",
        email: `guest+${STAMP}@guest.invalid`,
        staffRole: null,
        isGuestContact: true,
        isSuspended: false,
        expected: false,
      },
      {
        label: "a staff account",
        email: `staff-${STAMP}@example.et`,
        staffRole: "ADMIN",
        isGuestContact: false,
        isSuspended: false,
        expected: false,
      },
      {
        label: "a suspended account",
        email: `suspended-${STAMP}@example.et`,
        staffRole: null,
        isGuestContact: false,
        isSuspended: true,
        expected: false,
      },
    ];

    const disagreements: string[] = [];

    for (const fixture of cases) {
      const user = await createCase(fixture);

      const inCode = isEligibleMember({
        email: user.email,
        staffRole: user.staffRole ?? null,
        isGuestContact: user.isGuestContact,
        isSuspended: user.isSuspended,
      });

      const sqlCount = await prisma.user.count({
        where: { AND: [{ id: user.id }, eligibleMemberWhere()] },
      });
      const inSql = sqlCount > 0;

      if (inCode !== inSql) {
        disagreements.push(
          `${fixture.label}: predicate=${inCode} sql=${inSql}`,
        );
      }
      expect(inCode, fixture.label).toBe(fixture.expected);
      expect(inSql, fixture.label).toBe(fixture.expected);
    }

    expect(disagreements).toEqual([]);
  });

  it("keeps the erased tombstone out of the member set", async () => {
    const erased = await createCase({
      label: "erased",
      email: `erased-parity-${STAMP}@erased.invalid`,
      staffRole: null,
      isGuestContact: false,
      isSuspended: false,
      expected: false,
    });

    const count = await prisma.user.count({
      where: { AND: [{ id: erased.id }, eligibleMemberWhere()] },
    });

    expect(count).toBe(0);
    expect(
      isEligibleMember({
        email: erased.email,
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
      }),
    ).toBe(false);
  });

  it("cannot drop a member whose address is null, because the column is NOT NULL", async () => {
    // `NOT (email ILIKE ...)` is NULL for a NULL address, so a filter of this
    // shape would drop such a row. The column does not allow it, and this
    // test is what says so: if the column ever becomes nullable, the filter
    // has to grow an explicit "email IS NULL" branch in the same change.
    const columns = await prisma.$queryRaw<
      Array<{ isNullable: string; dataType: string }>
    >`
      SELECT is_nullable AS "isNullable", data_type AS "dataType"
      FROM information_schema.columns
      WHERE table_name = 'User' AND column_name = 'email'
    `;

    expect(columns).toHaveLength(1);
    expect(columns[0]?.isNullable).toBe("NO");

    // The predicate is null-safe all the same: a member without an address is
    // a member, they are simply not reachable by email.
    expect(
      isEligibleMember({
        email: null,
        staffRole: null,
        isGuestContact: false,
        isSuspended: false,
      }),
    ).toBe(true);
  });
});
